"use client";

/**
 * The Plugins page (`/capabilities/plugins/`) as one table. Design: docs/sprints/capabilities-center-2026-11-29/
 * tech-design.md (S4), docs/sprints/agent-resource-ia-2026-11-30/p1-tech-design.md §2.6 and the shared list rules:
 * column names appear once in the header, a row shows only the states it has (after the name), team and
 * settings-assistant Plugins are groups, and one row at a time opens to list what it brings and, for administrators,
 * who uses it. Built-in Tool groups live on the Tools page with their switches; a line under the table says so.
 *
 * Team Plugins are turned on and off on the management page; administrators get the "In use" column. Only the
 * settings assistant's Plugins keep switches here: a Team switch for administrators and a personal one for everyone,
 * locked while the team has the Plugin off. They only decide which settings forms the assistant may open
 * (`form_plugin_disabled`), so their group starts collapsed. A team-level change, on or off, previews who is affected
 * first; a personal turn-off applies at once with Undo.
 */
import { useEffect, useId, useState, type MouseEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronDown, ChevronRight } from "lucide-react";

import { LucideGlyph } from "@/components/icon-refresh";
import { ActiveFilterChips } from "@/components/ui/active-filter-chips";
import { Badge } from "@/components/ui/badge";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { FilterMenuButton } from "@/components/ui/filter-menu-button";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { SearchField } from "@/components/ui/search-field";
import { Switch } from "@/components/ui/switch";
import { Table, TableActionsCell, TableRow } from "@/components/ui/table";
import type { MeUser } from "@/lib/auth-api";
import {
  fetchDisableImpact,
  fetchUsageSummary,
  setBuiltinPluginMyState,
  setBuiltinPluginTeamState,
  type BuiltinPluginState,
  type UsageCounts,
  type UsageSummary,
} from "@/lib/builtin-resources-api";
import type { DiscoveryPlugin } from "@/lib/capability-catalog-api";
import type { Locale } from "@/lib/locale";
import { toolDisplay } from "@/lib/tool-display";
import { toast } from "@/lib/use-toast";
import { CapabilityLink } from "./capability-link";
import { CapabilityManagementLink } from "./capability-management-link";
import { ImpactBody, ImpactSection, countAgents } from "./impact-body";
import styles from "./capability-center.module.css";

type Family = "team" | "settings";
const STATES = ["ok", "off"] as const;
type RowState = (typeof STATES)[number];

interface Row {
  key: string;
  id: string;
  family: Family;
  name: string;
  version: number | null;
  description: string;
  toolCount: number;
  skillCount: number;
  /** Built-in Tool names it brings (settings Plugins bring none; team Plugins list theirs on the management page). */
  tools: string[];
  teamDisabled: boolean;
  myDisabled: boolean;
  state: RowState;
}

function stateOf(row: Omit<Row, "state">): RowState {
  return row.teamDisabled || row.myDisabled ? "off" : "ok";
}

export function PluginsTable({
  me,
  builtin,
  team,
  admin,
  onChanged,
}: {
  me: MeUser;
  /** Built-in Plugins; only the settings assistant's are listed here. */
  builtin: BuiltinPluginState[];
  team: DiscoveryPlugin[];
  admin: boolean;
  onChanged: () => void;
}) {
  const t = useTranslations("sidebar.centers");
  const r = useTranslations("sidebar.centers.resources");
  const pt = useTranslations("sidebar.centers.plugins_table");
  const tt = useTranslations("sidebar.centers.tools_table");
  const locale = useLocale() as Locale;
  const phone = useListRowsLayout();
  const { confirm, dialog } = useConfirmDialog();
  const idBase = useId();
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<"all" | Family>("all");
  const [state, setState] = useState<"all" | RowState>("all");
  const [open, setOpen] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [usageRetry, setUsageRetry] = useState(0);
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
  }, [admin, usageRetry]);

  const settingsRow = (plugin: BuiltinPluginState): Row => {
    const row = {
      key: `builtin:${plugin.name}`,
      id: plugin.name,
      family: "settings" as const,
      name: plugin.listing[locale]?.name ?? (t.has(`system_plugins.${plugin.name}.name`) ? t(`system_plugins.${plugin.name}.name`) : plugin.name),
      version: plugin.version,
      description:
        plugin.listing[locale]?.description ?? (t.has(`system_plugins.${plugin.name}.description`) ? t(`system_plugins.${plugin.name}.description`) : ""),
      toolCount: plugin.tool_count,
      skillCount: plugin.skill_count,
      tools: plugin.tools,
      teamDisabled: plugin.team_disabled,
      myDisabled: plugin.my_disabled,
    };
    return { ...row, state: stateOf(row) };
  };
  // Registry order within each group, so rows never jump on state changes.
  const settingsRows = builtin.filter((plugin) => plugin.family === "settings").map(settingsRow);
  const teamRows: Row[] = team.map((plugin) => {
    const row = {
      key: `team:${plugin.id}`,
      id: plugin.id,
      family: "team" as const,
      name: plugin.name,
      version: null,
      description: plugin.description,
      toolCount: plugin.tool_count,
      skillCount: plugin.skill_count,
      tools: [],
      teamDisabled: plugin.status === "disabled",
      myDisabled: false,
    };
    return { ...row, state: stateOf(row) };
  });
  const groups: { family: Family; title: string; rows: Row[] }[] = [
    { family: "team", title: pt("group_team"), rows: teamRows },
    { family: "settings", title: pt("group_settings"), rows: settingsRows },
  ];
  const all = groups.flatMap((group) => group.rows);
  const needle = query.trim().toLocaleLowerCase();
  const matches = (row: Row) =>
    (!needle || `${row.name} ${row.description}`.toLocaleLowerCase().includes(needle)) &&
    (source === "all" || row.family === source) &&
    (state === "all" || row.state === state);
  const filtering = Boolean(needle) || source !== "all" || state !== "all";
  const shownGroups = groups.map((group) => ({ ...group, rows: group.rows.filter(matches) })).filter((group) => group.rows.length > 0);
  const shown = shownGroups.reduce((sum, group) => sum + group.rows.length, 0);

  /** Resolves true when the save succeeded; failures show the error toast and resolve false. */
  const run = async (key: string, action: () => Promise<void>): Promise<boolean> => {
    setBusy(key);
    try {
      await action();
      onChanged();
      return true;
    } catch {
      toast({ kind: "error", text: r("save_failed") });
      return false;
    } finally {
      setBusy(null);
    }
  };
  /** Both directions ask first with who includes it: turning on makes it available to the team's Agents again. */
  const setTeam = async (row: Row, enabled: boolean) => {
    const impact = await fetchDisableImpact("builtin_plugin", row.id).catch(() => null);
    const ok = enabled
      ? await confirm({
          title: r("enable_title", { name: row.name }),
          description: (
            <>
              <p>{r("enable_settings_effect")}</p>
              <ImpactBody impact={impact} effect="enable" />
            </>
          ),
          confirmLabel: r("enable"),
          tone: "primary",
        })
      : await confirm({
          title: impact && countAgents(impact) > 0 ? r("disable_impact_title", { name: row.name, count: countAgents(impact) }) : r("disable_title", { name: row.name }),
          description: <ImpactBody impact={impact} />,
          confirmLabel: r("disable"),
          tone: "danger",
        });
    if (!ok) return;
    await run(row.key, () => setBuiltinPluginTeamState(row.id, !enabled));
  };
  const setMine = async (row: Row, enabled: boolean) => {
    const save = (disabled: boolean) => setBuiltinPluginMyState(row.id, disabled);
    const saved = await run(row.key, () => save(!enabled));
    if (saved && !enabled) {
      toast({
        kind: "info",
        undo: true,
        text: r("disabled_for_you", { name: row.name }),
        action: { label: r("undo"), onAction: async () => void (await run(row.key, () => save(false))) },
      });
    }
  };

  const usageOf = (row: Row): UsageCounts | undefined =>
    row.family === "team" ? summary?.team_plugins[row.id] : summary?.builtin_plugins[row.id];
  const usageCell = (row: Row): ReactNode => {
    const counts = usageOf(row);
    if (!counts) return null;
    const extra = [
      ...(counts.system_agents ? [tt(counts.team_agents ? "usage_also_helpers" : "usage_helpers", { count: counts.system_agents })] : []),
      ...(counts.scheduled_tasks ? [tt("usage_schedules", { count: counts.scheduled_tasks })] : []),
    ];
    if (!counts.team_agents && !extra.length) return null;
    return (
      <>
        {counts.team_agents ? <span className={styles.cellMain}>{tt("usage_agents", { count: counts.team_agents })}</span> : null}
        {extra.length ? <span className={styles.cellSub}>{extra.join(" · ")}</span> : null}
      </>
    );
  };
  const badges = (row: Row): ReactNode => {
    const label = row.teamDisabled ? r("team_disabled") : row.myDisabled ? r("my_disabled") : null;
    return label ? (
      <Badge tone="neutral" size="sm" className={styles.badge}>
        {label}
      </Badge>
    ) : null;
  };
  const contents = (row: Row) => t("bundle_count", { tools: row.toolCount, skills: row.skillCount });
  // A switch that cannot be used stays focusable (aria-disabled) and is described by the visible reason under the
  // row's description (DESIGN.md principle 6): a team-level turn-off locks a settings Plugin's personal switch.
  const reasonId = (row: Row) => `${idBase}-reason-${row.family}-${row.id}`;
  const lockReason = (row: Row): string | null => (row.family === "settings" && row.teamDisabled ? r("team_locked") : null);
  const reasonLine = (row: Row): ReactNode => {
    const reason = lockReason(row);
    return reason ? (
      <span id={reasonId(row)} className={styles.cellSub} data-testid="plugin-lock-reason">
        {reason}
      </span>
    ) : null;
  };
  const ignoreLocked = (event: MouseEvent<HTMLButtonElement>) => event.preventDefault();
  const teamSwitch = (row: Row): ReactNode =>
    admin && row.family === "settings" ? (
      <Switch
        checked={!row.teamDisabled}
        busy={busy === row.key}
        aria-label={r("team_switch", { name: row.name })}
        onCheckedChange={(enabled) => void setTeam(row, enabled)}
      />
    ) : null;
  const meSwitch = (row: Row): ReactNode => {
    if (row.family !== "settings") return null;
    const locked = row.teamDisabled;
    return (
      <Switch
        checked={!locked && !row.myDisabled}
        busy={busy === row.key}
        aria-label={r("me_switch", { name: row.name })}
        aria-disabled={locked || undefined}
        aria-describedby={locked ? reasonId(row) : undefined}
        onClick={locked ? ignoreLocked : undefined}
        onCheckedChange={(enabled) => void setMine(row, enabled)}
      />
    );
  };
  const toggleOpen = (row: Row) => setOpen((current) => (current === row.key ? null : row.key));
  const expandButton = (row: Row): ReactNode => (
    <button
      type="button"
      className="v2-icon-btn"
      aria-expanded={open === row.key}
      aria-label={pt(open === row.key ? "collapse_label" : "expand_label", { name: row.name })}
      onClick={() => toggleOpen(row)}
    >
      <LucideGlyph icon={open === row.key ? ChevronDown : ChevronRight} size={16} aria-hidden="true" />
    </button>
  );
  const usageColumn = admin && summary !== null;
  const settingsVisible = (family: Family) => family !== "settings" || settingsOpen || filtering;
  // Only settings-assistant rows have switches, so their columns show only while such a row is on screen.
  const switchColumns = shownGroups.some((group) => group.family === "settings" && settingsVisible("settings"));
  const columnCount = 3 + (usageColumn ? 1 : 0) + (switchColumns ? (admin ? 2 : 1) : 0);

  const sourceOptions = [
    { value: "all" as const, label: tt("option_all") },
    { value: "team" as const, label: pt("group_team") },
    { value: "settings" as const, label: pt("group_settings") },
  ];
  const stateOptions = [{ value: "all" as const, label: tt("option_all") }, ...STATES.map((value) => ({ value, label: pt(`state_${value}`) }))];
  const labelOf = (options: { value: string; label: string }[], value: string) => options.find((option) => option.value === value)?.label ?? value;

  return (
    <section aria-label={t("capabilities_catalog")} data-testid="plugins-table">
      <div className={styles.toolbar} role="search">
        <SearchField type="search" label={t("catalog_search")} value={query} onChange={setQuery} />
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
          {filtering ? pt("count_filtered", { shown, total: all.length }) : pt("count", { count: all.length })}
        </span>
      </div>
      <ActiveFilterChips
        filters={[
          ...(needle ? [{ key: "q", label: tt("chip_search", { value: query.trim() }), onRemove: () => setQuery("") }] : []),
          ...(source !== "all" ? [{ key: "source", label: tt("filter_source", { value: labelOf(sourceOptions, source) }), onRemove: () => setSource("all") }] : []),
          ...(state !== "all" ? [{ key: "state", label: tt("filter_state", { value: labelOf(stateOptions, state) }), onRemove: () => setState("all") }] : []),
        ]}
        onClearAll={() => {
          setQuery("");
          setSource("all");
          setState("all");
        }}
      />
      {shown === 0 ? (
        // Without a filter the notes under the table say what is (not) here.
        filtering ? (
          <p role="status" className={styles.emptyNote}>
            {pt("no_results")}
          </p>
        ) : null
      ) : phone ? (
        shownGroups.map((group) => (
          <section key={group.family} aria-label={group.title} className={styles.phoneGroup}>
            <GroupTitle family={group.family} title={group.title} count={group.rows.length} open={settingsVisible(group.family)} onToggle={() => setSettingsOpen((value) => !value)} />
            {settingsVisible(group.family) ? (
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
                    subtitle={
                      row.description || lockReason(row) ? (
                        <>
                          {row.description}
                          {reasonLine(row)}
                        </>
                      ) : undefined
                    }
                    meta={contents(row)}
                    actions={
                      <>
                        {teamSwitch(row)}
                        {meSwitch(row)}
                      </>
                    }
                    onOpen={() => toggleOpen(row)}
                    openLabel={pt(open === row.key ? "collapse_label" : "expand_label", { name: row.name })}
                    expanded={open === row.key}
                    detail={open === row.key ? <PluginDetail row={row} admin={admin} me={me} usage={usageCell(row)} /> : undefined}
                    muted={row.state === "off"}
                  />
                ))}
              </ListRows>
            ) : null}
          </section>
        ))
      ) : (
        <Table label={t("capabilities_catalog")} className={styles.catalogTable}>
          <thead>
            <tr>
              <th scope="col">{pt("col_plugin")}</th>
              <th scope="col">{pt("col_contents")}</th>
              {usageColumn ? <th scope="col">{tt("col_usage")}</th> : null}
              {switchColumns && admin ? <th scope="col">{r("team")}</th> : null}
              {switchColumns ? <th scope="col">{r("me")}</th> : null}
              <th scope="col" className="ui-table-actions">
                <span className="sr-only">{pt("col_expand")}</span>
              </th>
            </tr>
          </thead>
          {shownGroups.map((group) => (
            <tbody key={group.family} aria-label={group.title}>
              <TableRow className={styles.groupRow}>
                <th scope="rowgroup" colSpan={columnCount}>
                  <GroupTitle
                    family={group.family}
                    title={group.title}
                    count={group.rows.length}
                    open={settingsVisible(group.family)}
                    onToggle={() => setSettingsOpen((value) => !value)}
                  />
                </th>
              </TableRow>
              {settingsVisible(group.family)
                ? group.rows.flatMap((row) => [
                    <TableRow
                      key={row.key}
                      onOpen={() => toggleOpen(row)}
                      selected={open === row.key}
                      className={row.state === "off" ? styles.rowOff : undefined}
                    >
                      <td>
                        <span className={styles.cellMain}>
                          {row.name}
                          {badges(row)}
                        </span>
                        {row.description ? (
                          <span className={`${styles.cellSub} ${styles.clampOne}`} title={row.description}>
                            {row.description}
                          </span>
                        ) : null}
                        {reasonLine(row)}
                      </td>
                      <td className={styles.nowrap}>{contents(row)}</td>
                      {usageColumn ? <td>{summary === undefined ? null : usageCell(row)}</td> : null}
                      {switchColumns && admin ? <td>{teamSwitch(row)}</td> : null}
                      {switchColumns ? <td>{meSwitch(row)}</td> : null}
                      <TableActionsCell>{expandButton(row)}</TableActionsCell>
                    </TableRow>,
                    ...(open === row.key
                      ? [
                          <TableRow key={`${row.key}:detail`} className={styles.detailRow}>
                            <td colSpan={columnCount}>
                              <PluginDetail row={row} admin={admin} me={me} />
                            </td>
                          </TableRow>,
                        ]
                      : []),
                  ])
                : null}
            </tbody>
          ))}
        </Table>
      )}
      {admin && summary === null ? (
        <p className={styles.emptyNote} role="status">
          {tt("usage_failed")}{" "}
          <button type="button" className="ui-btn" onClick={() => setUsageRetry((value) => value + 1)}>
            {t("retry")}
          </button>
        </p>
      ) : null}
      {/* Text only: administrators manage team Plugins from the page head's one management action. */}
      {!filtering && teamRows.length === 0 ? <p className={styles.cellSub}>{pt("team_empty")}</p> : null}
      <p className={styles.cellSub} data-testid="plugins-builtin-on-tools">
        {pt("builtin_on_tools")} <CapabilityLink href="/capabilities/tools/">{t("open", { name: t("tools_catalog") })}</CapabilityLink>
      </p>
      {dialog}
    </section>
  );
}

/** A group row's title; the settings-assistant group opens and closes with a chevron button. */
function GroupTitle({ family, title, count, open, onToggle }: { family: Family; title: string; count: number; open: boolean; onToggle: () => void }) {
  const t = useTranslations("sidebar.centers");
  if (family !== "settings")
    return (
      <>
        {title} <span className={styles.headingCount}>{count}</span>
      </>
    );
  return (
    <>
      <button type="button" className={styles.groupToggle} aria-expanded={open} onClick={onToggle}>
        <LucideGlyph icon={open ? ChevronDown : ChevronRight} size={14} aria-hidden="true" />
        {title} <span className={styles.headingCount}>{count}</span>
      </button>
      {open ? <span className={styles.groupNoteInline}>{t("settings_plugins_hint")}</span> : null}
    </>
  );
}

/** What an opened row shows: the Tools (and Skills) it brings, its version, and for administrators who uses it. */
function PluginDetail({ row, admin, me, usage }: { row: Row; admin: boolean; me: MeUser; usage?: ReactNode }) {
  const pt = useTranslations("sidebar.centers.plugins_table");
  const locale = useLocale() as Locale;
  return (
    <div className={styles.pluginDetail} data-testid="plugin-detail">
      {row.tools.length ? (
        <div className={styles.tagLine}>
          <span className={styles.tagLabel}>{pt("detail_tools")}</span>
          {row.tools.map((tool) => (
            <span key={tool} className={styles.tag}>
              {toolDisplay(tool, locale).label}
            </span>
          ))}
          {row.skillCount ? <span className={styles.tagLabel}>{pt("detail_skills", { count: row.skillCount })}</span> : null}
        </div>
      ) : row.family === "team" ? (
        <p className={styles.cellSub}>
          {pt("detail_team")} <CapabilityManagementLink resource="plugins" me={me} />
        </p>
      ) : null}
      {row.version !== null ? <p className={styles.cellSub}>{pt("detail_version", { version: row.version })}</p> : null}
      {usage ? <div>{usage}</div> : null}
      {admin ? (
        <div className={styles.detailUsage}>
          <h4>{pt("detail_usage")}</h4>
          <ImpactSection kind={row.family === "team" ? "team_plugin" : "builtin_plugin"} id={row.id} />
        </div>
      ) : null}
    </div>
  );
}
