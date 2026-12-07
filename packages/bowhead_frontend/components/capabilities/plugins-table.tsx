"use client";

/**
 * The Plugins page (`/capabilities/plugins/`): one table for every role, with Team Plugins and built-in Plugins in two
 * groups (plugins page S4, docs/sprints/plugins-page-2026-12-05/s4-detailed-design.md). A row opens the Plugin's page.
 * Owners and team administrators also get who uses each Plugin, its team switch and, on Team Plugin rows, ⋯ 编辑 /
 * 删除…; members see the team's active Team Plugins and every built-in Plugin, read-only. Search and filters live in
 * the address, so `?source=team` (where the former 团队插件 addresses redirect) opens the Team group alone.
 *
 * A built-in Plugin's switch is the Tools page's group switch: it turns all of the Plugin's Tools on or off for the
 * team. The settings assistant's Plugins are switched on the configuration Agent's page (S5), so they are not listed
 * here; administrators get a line under the table that links there.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { ChevronRight } from "lucide-react";

import { LucideGlyph } from "@/components/icon-refresh";
import { useBuiltinAgentLabel } from "@/components/chat/step-list/agent-meta";
import { ActiveFilterChips } from "@/components/ui/active-filter-chips";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AppLink } from "@/components/ui/button-link";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { FilterMenuButton } from "@/components/ui/filter-menu-button";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { SearchField } from "@/components/ui/search-field";
import { EmptyState } from "@/components/ui/state-block";
import { Switch } from "@/components/ui/switch";
import { Table, TableActionsCell, TableGroupRow, TableRow } from "@/components/ui/table";
import { builtinAgentHref } from "@/lib/agent-navigation";
import type { MeUser } from "@/lib/auth-api";
import { appPath } from "@/lib/base-path";
import {
  fetchBuiltinPlugins,
  fetchBuiltinTools,
  fetchDisableImpact,
  fetchUsageSummary,
  type BuiltinPluginState,
  type BuiltinToolState,
  type UsageCounts,
  type UsageSummary,
} from "@/lib/builtin-resources-api";
import type { Locale } from "@/lib/locale";
import { shouldHandleMenuLinkSelect } from "@/lib/navigation-click";
import { builtinPluginListing, builtinPluginTeamState, builtinPluginTools } from "@/lib/plugin-detail";
import { builtinPluginRef, pluginDetailHref, pluginEditHref, pluginNewHref } from "@/lib/plugins-paths";
import { canManageTeamPlugins } from "@/lib/team-plugin-access";
import { deleteTeamPlugin, listTeamPlugins, setTeamPluginEnabled, type TeamPlugin } from "@/lib/team-plugins-api";
import { withoutNextRouterHistoryMarkers } from "@/lib/url-session-nav";
import { useAppRouter } from "@/lib/use-app-router";
import { toast } from "@/lib/use-toast";
import { codedErrorMessage } from "@/lib/user-facing-error";
import { CapabilityLink } from "./capability-link";
import { confirmTeamPluginDelete, confirmTeamPluginStatus } from "./team-plugin-confirms";
import { useBuiltinGroupToggle, type ToolRow } from "./tool-state-list";
import styles from "./capability-center.module.css";

const SOURCES = ["team", "builtin"] as const;
const STATES = ["on", "off"] as const;
type Source = (typeof SOURCES)[number];
type RowState = (typeof STATES)[number];
const FILTER_PARAMS = ["q", "source", "state"] as const;
const PLUGIN_ERROR_CODES = ["capability_"] as const;

/** The filters an address asks for; unknown values read as 全部. */
function filtersFrom(params: URLSearchParams | null) {
  const pick = <T extends string>(key: string, allowed: readonly T[]): T | "all" => {
    const value = params?.get(key) ?? "";
    return (allowed as readonly string[]).includes(value) ? (value as T) : "all";
  };
  return { query: params?.get("q") ?? "", source: pick("source", SOURCES), state: pick("state", STATES) };
}

/** The filter part of an address, to tell the page's own address writes apart from navigation. */
function filterKey(params: URLSearchParams | null): string {
  return FILTER_PARAMS.map((key) => `${key}=${params?.get(key) ?? ""}`).join("&");
}

interface BuiltinRowState {
  plugin: BuiltinPluginState;
  /** Its switchable Tools with their team state (empty when the state could not be read). */
  tools: ToolRow[];
  on: number;
  total: number;
  teamOff: boolean;
  partlyOn: boolean;
}

interface Row {
  key: string;
  source: Source;
  name: string;
  description: string;
  toolCount: number;
  skillCount: number;
  state: RowState;
  href: string;
  team: TeamPlugin | null;
  builtin: BuiltinRowState | null;
}

/** Admin-only counts for 使用中: undefined while loading, null when they cannot be read. */
function useUsage(admin: boolean, round: number) {
  const [summary, setSummary] = useState<UsageSummary | null | undefined>(admin ? undefined : null);
  useEffect(() => {
    if (!admin) return;
    let cancelled = false;
    setSummary(undefined);
    void fetchUsageSummary()
      .catch(() => null)
      .then((value) => {
        if (!cancelled) setSummary(value);
      });
    return () => {
      cancelled = true;
    };
  }, [admin, round]);
  return summary;
}

/** The page body: reads the Team Plugins, the built-in Plugins and their Tools' team state, then draws the table. */
export function PluginsCatalog({ me }: { me: MeUser }) {
  const pt = useTranslations("sidebar.centers.plugins_table");
  const t = useTranslations("sidebar.centers");
  const admin = canManageTeamPlugins(me);
  const [team, setTeam] = useState<TeamPlugin[] | null>(null);
  const [plugins, setPlugins] = useState<BuiltinPluginState[]>([]);
  const [states, setStates] = useState<BuiltinToolState[] | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [retry, setRetry] = useState(0);
  const [usageRound, setUsageRound] = useState(0);
  const summary = useUsage(admin, usageRound);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    // Without the built-in Tools' state the built-in rows are still listed, without switches or state badges.
    void Promise.all([listTeamPlugins(), fetchBuiltinPlugins(), fetchBuiltinTools().catch(() => null)])
      .then(([teamPlugins, view, toolStates]) => {
        if (cancelled) return;
        setTeam(teamPlugins);
        setPlugins(view?.plugins ?? []);
        setStates(toolStates);
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setStatus("failed");
      });
    return () => {
      cancelled = true;
    };
  }, [retry]);

  // After a change the rows stay while they reload; a failed reload keeps them as they were.
  const reloadTeam = () => {
    void listTeamPlugins()
      .then(setTeam)
      .catch(() => undefined);
    setUsageRound((value) => value + 1);
  };
  const reloadStates = () => {
    void Promise.all([fetchBuiltinPlugins().catch(() => undefined), fetchBuiltinTools().catch(() => undefined)]).then(([view, toolStates]) => {
      if (view) setPlugins(view.plugins);
      if (toolStates) setStates(toolStates);
    });
    setUsageRound((value) => value + 1);
  };

  if (status === "failed") {
    return (
      <EmptyState
        kind="error"
        title={pt("load_failed_title")}
        body={pt("load_failed_body")}
        primaryAction={{ label: t("retry"), onClick: () => setRetry((value) => value + 1) }}
        data-testid="plugins-load-failed"
      />
    );
  }
  if (status === "loading" || !team) return <LoadingSkeleton rows={6} label={pt("loading")} />;
  return (
    <PluginsTable
      admin={admin}
      team={team}
      plugins={plugins}
      states={states}
      summary={summary}
      onTeamChanged={reloadTeam}
      onStateChanged={reloadStates}
      onUsageRetry={() => setUsageRound((value) => value + 1)}
    />
  );
}

function PluginsTable({
  admin,
  team,
  plugins,
  states,
  summary,
  onTeamChanged,
  onStateChanged,
  onUsageRetry,
}: {
  admin: boolean;
  team: TeamPlugin[];
  plugins: BuiltinPluginState[];
  /** Team state of the built-in Tools; null when it could not be read. */
  states: BuiltinToolState[] | null;
  summary: UsageSummary | null | undefined;
  onTeamChanged: () => void;
  onStateChanged: () => void;
  onUsageRetry: () => void;
}) {
  const t = useTranslations("sidebar.centers");
  const r = useTranslations("sidebar.centers.resources");
  const pt = useTranslations("sidebar.centers.plugins_table");
  const pd = useTranslations("sidebar.centers.plugin_detail");
  const tt = useTranslations("sidebar.centers.tools_table");
  const st = useTranslations("settings.team_capabilities");
  const locale = useLocale() as Locale;
  const agentLabels = useBuiltinAgentLabel();
  const router = useAppRouter();
  const phone = useListRowsLayout();
  const { confirm, dialog } = useConfirmDialog();
  const groupToggle = useBuiltinGroupToggle(onStateChanged);
  // One Team Plugin action at a time. The row shows busy only while a change is saved, as the Tools page's switches do,
  // not while its confirmation is open.
  const [busy, setBusy] = useState<string | null>(null);
  const acting = useRef(false);

  // —— Filters, kept in the address ——
  const searchParams = useSearchParams();
  const search = searchParams?.toString() ?? "";
  const [query, setQuery] = useState(() => filtersFrom(searchParams).query);
  const [source, setSource] = useState(() => filtersFrom(searchParams).source);
  const [state, setState] = useState(() => filtersFrom(searchParams).state);
  // Filter addresses this page wrote and has not seen come back yet; any other address change (the sidebar's 插件
  // while filtered, Back or Forward across pages) sets the filters from the address.
  const ownWrites = useRef<string[]>([]);
  useEffect(() => {
    const params = new URLSearchParams(search);
    const seen = ownWrites.current.indexOf(filterKey(params));
    if (seen >= 0) {
      ownWrites.current = ownWrites.current.slice(seen + 1);
      return;
    }
    const next = filtersFrom(params);
    setQuery((current) => (current.trim() === next.query.trim() ? current : next.query));
    setSource(next.source);
    setState(next.state);
  }, [search]);
  useEffect(() => {
    // Only the filter parameters change, each in its place, so an address that already says them is left as it is.
    const wanted: Record<(typeof FILTER_PARAMS)[number], string> = { q: query.trim(), source: source === "all" ? "" : source, state: state === "all" ? "" : state };
    const url = new URL(window.location.href);
    if (FILTER_PARAMS.every((key) => (url.searchParams.get(key) ?? "") === wanted[key])) return;
    for (const key of FILTER_PARAMS) {
      if (wanted[key]) url.searchParams.set(key, wanted[key]);
      else url.searchParams.delete(key);
    }
    ownWrites.current = [...ownWrites.current.slice(-19), filterKey(url.searchParams)];
    window.history.replaceState(withoutNextRouterHistoryMarkers(window.history.state), "", url);
  }, [query, source, state]);

  // —— Rows: Team Plugins in the server's order, then the general built-in Plugins in registry order ——
  const all = useMemo<Row[]>(() => {
    const teamRows: Row[] = team
      .filter((plugin) => admin || plugin.status === "active")
      .map((plugin) => ({
        key: `team:${plugin.id}`,
        source: "team",
        name: plugin.name,
        description: plugin.description,
        toolCount: plugin.tool_refs.length,
        skillCount: plugin.skill_grants.length,
        state: plugin.status === "active" ? "on" : "off",
        href: pluginDetailHref(plugin.id),
        team: plugin,
        builtin: null,
      }));
    const builtinRows: Row[] = plugins
      .filter((plugin) => plugin.family === "general")
      .map((plugin) => {
        const listing = builtinPluginListing(plugin, locale);
        const tools: ToolRow[] = builtinPluginTools(plugin, states).map((tool) => ({ ...tool, label: tool.name, blurb: "" }));
        const teamState = builtinPluginTeamState(plugin, tools);
        return {
          key: `builtin:${plugin.name}`,
          source: "builtin",
          name: listing.name,
          description: listing.description,
          toolCount: plugin.tools.length,
          skillCount: plugin.skill_ids?.length ?? plugin.skill_count,
          state: teamState.teamOff ? "off" : "on",
          href: pluginDetailHref(builtinPluginRef(plugin.name)),
          team: null,
          builtin: { plugin, tools, ...teamState },
        };
      });
    return [...teamRows, ...builtinRows];
  }, [team, plugins, states, admin, locale]);

  const needle = query.trim().toLocaleLowerCase();
  const filtering = Boolean(needle) || source !== "all" || state !== "all";
  const shown = all.filter(
    (row) =>
      (!needle || `${row.name} ${row.description}`.toLocaleLowerCase().includes(needle)) &&
      (source === "all" || row.source === source) &&
      (state === "all" || row.state === state),
  );
  const groups = SOURCES.map((key) => ({ key, title: pt(key === "team" ? "group_team" : "group_builtin"), rows: shown.filter((row) => row.source === key) })).filter(
    (group) => group.rows.length > 0,
  );
  const teamCount = all.filter((row) => row.source === "team").length;
  const clearFilters = () => {
    setQuery("");
    setSource("all");
    setState("all");
  };

  // —— Actions ——
  const changeTeamStatus = async (plugin: TeamPlugin) => {
    if (acting.current) return;
    acting.current = true;
    const enabling = plugin.status !== "active";
    try {
      const impact = await fetchDisableImpact("team_plugin", plugin.id).catch(() => null);
      if (!(await confirmTeamPluginStatus(confirm, r, plugin.name, enabling, impact))) return;
      setBusy(`team:${plugin.id}`);
      await setTeamPluginEnabled(plugin.id, plugin.row_version, enabling);
      onTeamChanged();
    } catch (cause) {
      toast({ kind: "error", text: codedErrorMessage(cause, st("save_failed"), PLUGIN_ERROR_CODES) });
      onTeamChanged();
    } finally {
      acting.current = false;
      setBusy(null);
    }
  };
  const deleteTeam = async (plugin: TeamPlugin) => {
    if (acting.current) return;
    acting.current = true;
    try {
      const impact = await fetchDisableImpact("team_plugin", plugin.id).catch(() => null);
      if (!(await confirmTeamPluginDelete(confirm, st, plugin.name, impact))) return;
      setBusy(`team:${plugin.id}`);
      await deleteTeamPlugin(plugin.id, plugin.row_version);
      toast({ kind: "success", text: pd("deleted", { name: plugin.name }) });
      onTeamChanged();
    } catch (cause) {
      toast({ kind: "error", text: codedErrorMessage(cause, st("delete_failed"), PLUGIN_ERROR_CODES) });
      onTeamChanged();
    } finally {
      acting.current = false;
      setBusy(null);
    }
  };

  // —— Cells ——
  const badges = (row: Row): ReactNode => {
    const items: ReactNode[] = [];
    if (row.team && row.team.status !== "active") items.push(<Badge key="off" tone="neutral" size="sm" className={styles.badge}>{r("team_disabled")}</Badge>);
    const builtin = row.builtin;
    if (builtin) {
      if (builtin.plugin.not_in_deployment) {
        items.push(<Badge key="absent" tone="neutral" size="sm" className={styles.badge}>{pd("badge_not_in_deployment")}</Badge>);
      } else {
        if (builtin.teamOff) items.push(<Badge key="off" tone="neutral" size="sm" className={styles.badge}>{r("team_disabled")}</Badge>);
        else if (builtin.partlyOn)
          items.push(
            <Badge key="partly" tone="outline" size="sm" className={styles.badge}>
              {tt("group_partly_on", { on: builtin.on, total: builtin.total })}
            </Badge>,
          );
        if (builtin.plugin.ready === false) items.push(<Badge key="ready" tone="warning" size="sm" className={styles.badge}>{pd("badge_not_ready")}</Badge>);
      }
    }
    return items.length ? items : null;
  };
  const contents = (row: Row) => t("bundle_count", { tools: row.toolCount, skills: row.skillCount });
  // While usage loads, the first cell is the status region and the rest are decorative.
  let usageStatusShown = false;
  const usageCell = (row: Row): ReactNode => {
    if (summary === undefined) {
      const decorative = usageStatusShown;
      usageStatusShown = true;
      return <LoadingSkeleton variant="line" label={pt("usage_loading")} decorative={decorative} />;
    }
    if (summary === null) return null;
    const counts: UsageCounts | undefined = row.team ? summary.team_plugins[row.team.id] : summary.builtin_plugins[row.builtin?.plugin.name ?? ""];
    const disabled = counts?.disabled_team_agents ?? 0;
    const extra = [
      ...(counts?.system_agents ? [tt(counts.team_agents ? "usage_also_helpers" : "usage_helpers", { count: counts.system_agents })] : []),
      ...(counts?.scheduled_tasks ? [tt("usage_schedules", { count: counts.scheduled_tasks })] : []),
      ...(disabled ? [tt("usage_disabled", { count: disabled })] : []),
    ];
    if (!counts?.team_agents && !extra.length) {
      return (
        <span className={styles.cellMuted}>
          <span aria-hidden="true">—</span>
          <span className="sr-only">{pt("usage_none")}</span>
        </span>
      );
    }
    return (
      <>
        {counts?.team_agents ? (
          <span className={styles.cellMain}>{tt("usage_agents", { count: counts.team_agents })}</span>
        ) : disabled ? (
          <span className={`${styles.cellMain} ${styles.cellMuted}`}>{tt("usage_none_enabled")}</span>
        ) : null}
        {extra.length ? <span className={styles.cellSub}>{extra.join(" · ")}</span> : null}
      </>
    );
  };
  const switchOf = (row: Row): ReactNode => {
    if (!admin) return null;
    if (row.team) {
      const plugin = row.team;
      return (
        <Switch
          checked={plugin.status === "active"}
          busy={busy === row.key}
          aria-label={r("team_switch", { name: row.name })}
          onCheckedChange={() => void changeTeamStatus(plugin)}
        />
      );
    }
    const builtin = row.builtin;
    if (!builtin || builtin.total === 0) return null;
    return (
      <Switch
        checked={builtin.on === builtin.total}
        busy={groupToggle.busy === builtin.plugin.name}
        aria-label={tt("group_switch", { name: row.name })}
        onCheckedChange={(enabled) =>
          void groupToggle.toggle({ plugin: builtin.plugin.name, label: row.name, tools: builtin.tools, skillCount: row.skillCount }, enabled)
        }
      />
    );
  };
  const menuOf = (row: Row): ReactNode => {
    if (!admin || !row.team) return null;
    const plugin = row.team;
    const editPath = pluginEditHref(plugin.id, "list");
    return (
      <RowActionsMenu
        label={pd("more_label", { name: row.name })}
        busy={busy === row.key}
        actions={[
          {
            id: "edit",
            label: pd("edit"),
            href: appPath(editPath),
            onSelect: (event) => {
              if (!shouldHandleMenuLinkSelect(event)) return;
              event.preventDefault();
              router.push(editPath);
            },
          },
          { id: "delete", label: st("delete"), danger: true, onSelect: () => void deleteTeam(plugin) },
        ]}
      />
    );
  };
  const nameCell = (row: Row) => (
    <>
      <span className={styles.cellMain}>
        <AppLink href={row.href} className={styles.rowLink}>
          {row.name}
        </AppLink>
        {badges(row)}
      </span>
      {row.description ? (
        <span className={`${styles.cellSub} ${styles.clampOne}`} title={row.description}>
          {row.description}
        </span>
      ) : null}
    </>
  );

  const columns = admin ? ([null, "11rem", "15rem", "6rem", "3rem", "3rem"] as const) : ([null, "13rem", "3rem"] as const);
  const sourceOptions = [
    { value: "all" as const, label: tt("option_all") },
    { value: "team" as const, label: pt("source_team") },
    { value: "builtin" as const, label: pt("source_builtin") },
  ];
  const stateOptions = [
    { value: "all" as const, label: tt("option_all") },
    { value: "on" as const, label: pt("state_on") },
    { value: "off" as const, label: pt("state_off") },
  ];
  const labelOf = (options: { value: string; label: string }[], value: string) => options.find((option) => option.value === value)?.label ?? value;

  let body: ReactNode;
  if (shown.length === 0 && source === "team" && !needle && state === "all" && teamCount === 0) {
    // Arriving at the Team group (a management link or an old address) before the team has any.
    body = (
      <EmptyState
        kind="empty"
        layout="inline"
        title={pt("team_empty_title")}
        body={pt(admin ? "team_empty_admin" : "team_empty_member")}
        primaryAction={admin ? { label: pt("new"), href: pluginNewHref("list") } : undefined}
        data-testid="plugins-team-empty"
      />
    );
  } else if (shown.length === 0) {
    body = (
      <EmptyState
        kind="no-match"
        layout="inline"
        title={pt("no_results")}
        primaryAction={{ label: pt("clear_filters"), onClick: clearFilters }}
        data-testid="plugins-no-match"
      />
    );
  } else if (phone) {
    body = groups.map((group) => (
      <section key={group.key} aria-label={group.title} className={styles.phoneGroup}>
        <h3 className={styles.groupTitle}>
          {group.title} <span className={styles.headingCount}>{group.rows.length}</span>
        </h3>
        <ListRows label={group.title}>
          {group.rows.map((row) => (
            <ListRow
              key={row.key}
              title={
                <>
                  {row.name}
                  {badges(row)}
                </>
              }
              subtitle={row.description || undefined}
              meta={contents(row)}
              status={switchOf(row) ?? undefined}
              actions={menuOf(row) ?? undefined}
              onOpen={() => router.push(row.href)}
              openLabel={pt("open_label", { name: row.name })}
              muted={row.state === "off"}
            />
          ))}
        </ListRows>
      </section>
    ));
  } else {
    body = (
      <Table label={t("capabilities_catalog")} className={styles.catalogTable} fixed columns={columns}>
        <thead>
          <tr>
            <th scope="col">{pt("col_plugin")}</th>
            <th scope="col">{pt("col_contents")}</th>
            {admin ? <th scope="col">{tt("col_usage")}</th> : null}
            {admin ? <th scope="col">{tt("col_switch")}</th> : null}
            {admin ? (
              <th scope="col" className="ui-table-actions">
                <span className="sr-only">{pt("col_more")}</span>
              </th>
            ) : null}
            <th scope="col" className="ui-table-actions">
              <span className="sr-only">{pt("col_open")}</span>
            </th>
          </tr>
        </thead>
        {groups.map((group) => (
          <tbody key={group.key} aria-label={group.title}>
            <TableGroupRow colSpan={columns.length} title={group.title} count={group.rows.length} />
            {group.rows.map((row) => (
              <TableRow key={row.key} href={row.href} className={row.state === "off" ? styles.rowOff : undefined}>
                <td>{nameCell(row)}</td>
                <td className={styles.nowrap}>{contents(row)}</td>
                {admin ? <td>{usageCell(row)}</td> : null}
                {admin ? <td>{switchOf(row)}</td> : null}
                {admin ? <TableActionsCell>{menuOf(row)}</TableActionsCell> : null}
                <td className={styles.openCell}>
                  <LucideGlyph icon={ChevronRight} size={16} aria-hidden="true" />
                </td>
              </TableRow>
            ))}
          </tbody>
        ))}
      </Table>
    );
  }

  return (
    <section aria-label={t("capabilities_catalog")} data-testid="plugins-table">
      <div className={styles.toolbar} role="search">
        <SearchField type="search" label={pt("search")} value={query} onChange={setQuery} />
        <FilterMenuButton
          value={source}
          options={sourceOptions}
          onChange={setSource}
          format={(value) => tt("filter_source", { value })}
          menuLabel={tt("menu_source")}
          active={source !== "all"}
          testId="plugins-source-filter"
        />
        <FilterMenuButton
          value={state}
          options={stateOptions}
          onChange={setState}
          format={(value) => tt("filter_state", { value })}
          menuLabel={tt("menu_state")}
          active={state !== "all"}
          testId="plugins-state-filter"
        />
        <span className={styles.toolbarCount} aria-live="polite">
          {filtering ? pt("count_filtered", { shown: shown.length, total: all.length }) : pt("count", { count: all.length })}
        </span>
      </div>
      <ActiveFilterChips
        filters={[
          ...(needle ? [{ key: "q", label: tt("chip_search", { value: query.trim() }), onRemove: () => setQuery("") }] : []),
          ...(source !== "all"
            ? [{ key: "source", label: tt("filter_source", { value: labelOf(sourceOptions, source) }), onRemove: () => setSource("all") }]
            : []),
          ...(state !== "all" ? [{ key: "state", label: tt("filter_state", { value: labelOf(stateOptions, state) }), onRemove: () => setState("all") }] : []),
        ]}
        onClearAll={clearFilters}
      />
      {body}
      {admin && summary === null ? (
        <p className={styles.listNote} role="status">
          {tt("usage_failed")}{" "}
          <Button variant="secondary" size="sm" onClick={onUsageRetry}>
            {t("retry")}
          </Button>
        </p>
      ) : null}
      {admin ? (
        <p className={styles.listNote} data-testid="plugins-settings-on-agent-page">
          {pt.rich("settings_on_agent_page", {
            name: agentLabels("configuration"),
            link: (chunks) => <CapabilityLink href={builtinAgentHref("configuration-agent")}>{chunks}</CapabilityLink>,
          })}
        </p>
      ) : null}
      {dialog}
      {groupToggle.dialog}
    </section>
  );
}
