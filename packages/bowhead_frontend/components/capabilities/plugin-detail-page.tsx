"use client";

/**
 * One Plugin's page (`/capabilities/plugins/detail/?id=`, plugins page S2, FR11–FR16): what it is, its state and version,
 * the Tools and Skills it brings with their team state, and for owners and team administrators its switch, delete, who
 * uses it and its change history. Members read the same page without the administrator parts.
 * Design: docs/sprints/plugins-page-2026-12-05/s2-detailed-design.md §3.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";

import { ErrorDiagnosticsInline } from "@/components/error-notice";
import { PageFrame, PageHeader } from "@/components/shell/page-frame";
import { BackLink } from "@/components/ui/back-link";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button-link";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { useListDate } from "@/components/ui/list-time";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { SectionHeading } from "@/components/ui/section-heading";
import { StatTiles, type StatTile } from "@/components/ui/stat-tiles";
import { EmptyState } from "@/components/ui/state-block";
import { Switch } from "@/components/ui/switch";
import { Table } from "@/components/ui/table";
import { getAgentAuthoringCatalog, type AgentAuthoringCatalog } from "@/lib/agents-api";
import { ApiError } from "@/lib/api-client";
import type { MeUser } from "@/lib/auth-api";
import {
  fetchBuiltinPlugins,
  fetchBuiltinTools,
  fetchDisableImpact,
  fetchUsageDetail,
  fetchUsageSummary,
  type BuiltinPluginState,
  type BuiltinToolState,
  type UsageCounts,
  type UsageSummary,
} from "@/lib/builtin-resources-api";
import { teamConnectionHref, toolsPageHref } from "@/lib/connections-paths";
import type { Locale } from "@/lib/locale";
import { canManageTeamPlugins } from "@/lib/team-plugin-access";
import { builtinPluginListing, builtinPluginTeamState, builtinPluginTools, pluginNames, pluginSkillRows, pluginToolRows, type PluginSkillRow, type PluginToolRow } from "@/lib/plugin-detail";
import { PLUGINS_PATH, builtinPluginRef, parsePluginRef, pluginDetailHref, pluginEditHref, type PluginRef } from "@/lib/plugins-paths";
import { deleteTeamPlugin, getTeamPlugin, setTeamPluginEnabled, type TeamPlugin } from "@/lib/team-plugins-api";
import { toolGroups } from "@/components/ui/resource-picker";
import { useAppRouter } from "@/lib/use-app-router";
import { toast } from "@/lib/use-toast";
import { codedErrorMessage } from "@/lib/user-facing-error";
import { CapabilityLink } from "./capability-link";
import { CapabilityMeGate } from "./capability-me";
import { PluginHistorySection } from "./plugin-history-section";
import { PluginUsageSection, type UsageRead } from "./plugin-usage-section";
import { confirmTeamPluginDelete, confirmTeamPluginStatus } from "./team-plugin-confirms";
import { ReadinessNote, RiskTag, lockedReason, useBuiltinGroupToggle, useBuiltinToolToggle, type ToolRow } from "./tool-state-list";
import styles from "./capability-center.module.css";

const PLUGIN_ERROR_CODES = ["capability_"] as const;

type Subject = { kind: "team"; plugin: TeamPlugin } | { kind: "builtin"; plugin: BuiltinPluginState };

type SubjectRead =
  | { state: "loading" }
  | { state: "ready"; subject: Subject; plugins: BuiltinPluginState[] | null }
  | { state: "missing" }
  | { state: "failed"; error: unknown };

type CatalogRead = { state: "loading" } | { state: "ready"; catalog: AgentAuthoringCatalog } | { state: "failed"; error: unknown };

function notFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404 && !error.nonApiResponse;
}

/**
 * The Plugin and the general built-in Plugins (for the Tools' source column). A settings assistant Plugin is switched
 * on the configuration Agent's page (FR27) and has no page here, so it reads as not found like an unknown name.
 */
async function readSubject(ref: PluginRef): Promise<{ subject: Subject | null; plugins: BuiltinPluginState[] | null }> {
  if (ref.kind === "team") {
    const [plugin, view] = await Promise.all([
      getTeamPlugin(ref.id).catch((error: unknown) => {
        if (notFound(error)) return null;
        throw error;
      }),
      fetchBuiltinPlugins().catch(() => null),
    ]);
    return { subject: plugin ? { kind: "team", plugin } : null, plugins: view?.plugins ?? null };
  }
  const view = await fetchBuiltinPlugins();
  const plugin = view?.plugins.find((item) => item.name === ref.name && item.family === "general");
  return { subject: plugin ? { kind: "builtin", plugin } : null, plugins: view?.plugins ?? null };
}

export function PluginDetailPage({ refRaw }: { refRaw: string | null }) {
  const t = useTranslations("sidebar.centers");
  return (
    <PageFrame title={t("capabilities_catalog")}>
      <CapabilityMeGate>{(me) => <PluginDetail me={me} refRaw={refRaw} />}</CapabilityMeGate>
    </PageFrame>
  );
}

function PluginDetail({ me, refRaw }: { me: MeUser; refRaw: string | null }) {
  const t = useTranslations("sidebar.centers");
  const pd = useTranslations("sidebar.centers.plugin_detail");
  const locale = useLocale() as Locale;
  const admin = canManageTeamPlugins(me);
  const ref = useMemo(() => parsePluginRef(refRaw), [refRaw]);
  const refKey = ref ? (ref.kind === "team" ? ref.id : builtinPluginRef(ref.name)) : "";

  const [attempt, setAttempt] = useState(0);
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((value) => value + 1), []);
  const [read, setRead] = useState<SubjectRead>({ state: "loading" });
  const shownKey = useRef("");
  useEffect(() => {
    if (!ref) {
      setRead({ state: "missing" });
      return;
    }
    // A change on this page reloads in place; another Plugin or a retry starts over.
    const key = `${refKey}|${attempt}`;
    if (shownKey.current !== key) {
      shownKey.current = key;
      setRead({ state: "loading" });
    }
    let cancelled = false;
    readSubject(ref).then(
      ({ subject, plugins }) => {
        if (!cancelled) setRead(subject ? { state: "ready", subject, plugins } : { state: "missing" });
      },
      (error: unknown) => {
        if (!cancelled) setRead((current) => (current.state === "ready" ? current : { state: "failed", error }));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [ref, refKey, attempt, version]);

  // Built-in Tool states; null when they could not be read (no states, no switches).
  const [states, setStates] = useState<BuiltinToolState[] | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    void fetchBuiltinTools()
      .catch(() => null)
      .then((value) => {
        if (!cancelled) setStates(value);
      });
    return () => {
      cancelled = true;
    };
  }, [version]);

  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [catalog, setCatalog] = useState<CatalogRead>({ state: "loading" });
  useEffect(() => {
    let cancelled = false;
    setCatalog({ state: "loading" });
    getAgentAuthoringCatalog().then(
      (value) => {
        if (!cancelled) setCatalog({ state: "ready", catalog: value });
      },
      (error: unknown) => {
        if (!cancelled) setCatalog({ state: "failed", error });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [catalogAttempt]);

  const subject = read.state === "ready" ? read.subject : null;
  const usageKind = subject ? (subject.kind === "team" ? "team_plugin" : "builtin_plugin") : null;
  const usageId = subject ? (subject.kind === "team" ? subject.plugin.id : subject.plugin.name) : null;
  const [usageAttempt, setUsageAttempt] = useState(0);
  const [usage, setUsage] = useState<UsageRead>({ state: "loading" });
  useEffect(() => {
    if (!admin || !usageKind || !usageId) return;
    let cancelled = false;
    setUsage((current) => (current.state === "ready" ? current : { state: "loading" }));
    fetchUsageDetail(usageKind, usageId).then(
      (value) => {
        if (!cancelled) setUsage(value ? { state: "ready", usage: value } : { state: "missing" });
      },
      (error: unknown) => {
        if (!cancelled) setUsage({ state: "failed", error });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [admin, usageKind, usageId, usageAttempt, version]);

  // The Tools page's 使用中 counts for a built-in Plugin's Tools; the column is left out when they cannot be read.
  const [summary, setSummary] = useState<UsageSummary | null | undefined>(undefined);
  useEffect(() => {
    if (!admin || usageKind !== "builtin_plugin") return;
    let cancelled = false;
    void fetchUsageSummary()
      .catch(() => null)
      .then((value) => {
        if (!cancelled) setSummary(value);
      });
    return () => {
      cancelled = true;
    };
  }, [admin, usageKind, version]);

  const back = <BackLink href={PLUGINS_PATH} label={t("capabilities_catalog")} />;

  if (read.state === "loading") {
    return (
      <section className={styles.content} aria-busy="true">
        <PageHeader crumb={back} phone="keep" />
        <LoadingSkeleton rows={4} label={t("loading")} />
      </section>
    );
  }
  if (read.state === "missing") {
    return (
      <section className={styles.content}>
        <PageHeader crumb={back} phone="keep" />
        <EmptyState
          kind="empty"
          layout="page"
          announce="off"
          title={pd("not_found_title")}
          body={pd("not_found_body")}
          primaryAction={{ label: pd("not_found_action"), href: PLUGINS_PATH }}
          data-testid="plugin-detail-missing"
        />
      </section>
    );
  }
  if (read.state === "failed") {
    return (
      <section className={styles.content}>
        <PageHeader crumb={back} phone="keep" />
        <EmptyState
          kind="error"
          layout="page"
          title={pd("load_failed_title")}
          body={pd(read.error instanceof ApiError ? "load_failed_body" : "load_failed_offline")}
          primaryAction={{ label: t("retry"), onClick: () => setAttempt((value) => value + 1) }}
          aside={<ErrorDiagnosticsInline error={read.error} surface="settings" />}
          data-testid="plugin-detail-failed"
        />
      </section>
    );
  }
  return (
    <PluginDetailReady
      subject={read.subject}
      plugins={read.plugins}
      states={states}
      catalog={catalog}
      usage={usage}
      summary={summary}
      admin={admin}
      locale={locale}
      back={back}
      onChanged={refresh}
      onCatalogRetry={() => setCatalogAttempt((value) => value + 1)}
      onUsageRetry={() => setUsageAttempt((value) => value + 1)}
    />
  );
}

function PluginDetailReady({
  subject,
  plugins,
  states,
  catalog,
  usage,
  summary,
  admin,
  locale,
  back,
  onChanged,
  onCatalogRetry,
  onUsageRetry,
}: {
  subject: Subject;
  plugins: BuiltinPluginState[] | null;
  states: BuiltinToolState[] | null | undefined;
  catalog: CatalogRead;
  usage: UsageRead;
  summary: UsageSummary | null | undefined;
  admin: boolean;
  locale: Locale;
  back: ReactNode;
  onChanged: () => void;
  onCatalogRetry: () => void;
  onUsageRetry: () => void;
}) {
  const t = useTranslations("sidebar.centers");
  const pd = useTranslations("sidebar.centers.plugin_detail");
  const r = useTranslations("sidebar.centers.resources");
  const tt = useTranslations("sidebar.centers.tools_table");
  const st = useTranslations("settings.team_capabilities");
  const router = useAppRouter();
  const listDate = useListDate();
  const { confirm, dialog } = useConfirmDialog();
  const toolToggle = useBuiltinToolToggle(onChanged);
  const groupToggle = useBuiltinGroupToggle(onChanged);
  // One Team Plugin action at a time; the head shows busy only while a change is saved, not while its confirmation is
  // open.
  const [busy, setBusy] = useState(false);
  const acting = useRef(false);

  const team = subject.kind === "team" ? subject.plugin : null;
  const builtin = subject.kind === "builtin" ? subject.plugin : null;
  const { name, description } = team ? { name: team.name, description: team.description } : builtinPluginListing(builtin as BuiltinPluginState, locale);
  const toolRefs = team ? team.tool_refs : (builtin as BuiltinPluginState).tools;
  const skillIds = team ? team.skill_grants.map((grant) => grant.skill_ref.id) : ((builtin as BuiltinPluginState).skill_ids ?? []);
  const skillCount = team ? team.skill_grants.length : (builtin?.skill_ids?.length ?? builtin?.skill_count ?? 0);
  const catalogValue = catalog.state === "ready" ? catalog.catalog : null;
  const names = useMemo(() => pluginNames(catalogValue, locale), [catalogValue, locale]);

  // The general built-in Plugins, as the Tools page groups built-in Tools.
  const general = useMemo(() => (plugins ?? []).filter((plugin) => plugin.family === "general"), [plugins]);
  const groupOf = useMemo(() => toolGroups(general.map((plugin) => ({ kind: "builtin" as const, id: plugin.name, tools: plugin.tools }))), [general]);
  const groupLabel = (key: string) => {
    const plugin = general.find((item) => item.name === key);
    return plugin ? builtinPluginListing(plugin, locale).name : key;
  };

  const toolRows = useMemo(
    () => (catalogValue ? pluginToolRows({ refs: toolRefs, catalog: catalogValue, states: states ?? null, groupOf, locale }) : []),
    [catalogValue, toolRefs, states, groupOf, locale],
  );
  const skillRows = useMemo(
    () =>
      catalogValue
        ? pluginSkillRows({
            ids: skillIds,
            kindOf: (id) => (team?.skill_grants.find((grant) => grant.skill_ref.id === id)?.skill_ref.kind === "team" ? "team" : "builtin"),
            catalog: catalogValue,
            toolRefs,
            locale,
          })
        : [],
    [catalogValue, skillIds, team, toolRefs, locale],
  );

  // A built-in Plugin's Tools with their team state, for its status, badges and group switch.
  const builtinTools: ToolRow[] = builtin
    ? builtinPluginTools(builtin, states ?? null).map((tool) => ({ ...tool, label: names.tool(tool.name), blurb: "" }))
    : [];
  const builtinState = builtin ? builtinPluginTeamState(builtin, builtinTools) : null;
  const builtinOn = builtinState?.on ?? 0;

  // —— Head ——
  const badges: ReactNode[] = [
    <Badge key="kind" tone="outline" size="sm">
      {pd(team ? "kind_team" : "kind_builtin")}
    </Badge>,
  ];
  if (team && team.status !== "active") {
    badges.push(<Badge key="off" tone="neutral" size="sm">{r("team_disabled")}</Badge>);
  }
  if (builtin) {
    if (builtin.not_in_deployment) {
      badges.push(<Badge key="absent" tone="neutral" size="sm">{pd("badge_not_in_deployment")}</Badge>);
    } else {
      if (builtinState?.teamOff) {
        badges.push(<Badge key="off" tone="neutral" size="sm">{r("team_disabled")}</Badge>);
      } else if (builtinState?.partlyOn) {
        badges.push(<Badge key="partly" tone="neutral" size="sm">{tt("group_partly_on", { on: builtinOn, total: builtinTools.length })}</Badge>);
      }
      if (builtin.ready === false) badges.push(<Badge key="ready" tone="warning" size="sm">{pd("badge_not_ready")}</Badge>);
    }
  }

  const changeTeamStatus = async (plugin: TeamPlugin) => {
    if (acting.current) return;
    acting.current = true;
    const enabling = plugin.status !== "active";
    try {
      const impact = await fetchDisableImpact("team_plugin", plugin.id).catch(() => null);
      if (!(await confirmTeamPluginStatus(confirm, r, plugin.name, enabling, impact))) return;
      setBusy(true);
      await setTeamPluginEnabled(plugin.id, plugin.row_version, enabling);
      onChanged();
    } catch (cause) {
      toast({ kind: "error", text: codedErrorMessage(cause, st("save_failed"), PLUGIN_ERROR_CODES) });
    } finally {
      acting.current = false;
      setBusy(false);
    }
  };
  const deleteTeam = async (plugin: TeamPlugin) => {
    if (acting.current) return;
    acting.current = true;
    try {
      const impact = await fetchDisableImpact("team_plugin", plugin.id).catch(() => null);
      if (!(await confirmTeamPluginDelete(confirm, st, plugin.name, impact))) return;
      setBusy(true);
      await deleteTeamPlugin(plugin.id, plugin.row_version);
      toast({ kind: "success", text: pd("deleted", { name: plugin.name }) });
      router.push(PLUGINS_PATH);
    } catch (cause) {
      toast({ kind: "error", text: codedErrorMessage(cause, st("delete_failed"), PLUGIN_ERROR_CODES) });
      onChanged();
    } finally {
      acting.current = false;
      setBusy(false);
    }
  };

  let secondary: ReactNode = null;
  let primary: ReactNode = null;
  let moreActions: ReactNode = null;
  if (admin && team) {
    secondary = (
      <label className={styles.switchLabel}>
        <Switch
          checked={team.status === "active"}
          busy={busy}
          aria-label={r("team_switch", { name })}
          onCheckedChange={() => void changeTeamStatus(team)}
        />
        <span>{team.status === "active" ? pd("status_on") : r("team_disabled")}</span>
      </label>
    );
    moreActions = (
      <RowActionsMenu
        label={pd("more_label", { name })}
        busy={busy}
        actions={[{ id: "delete", label: st("delete"), danger: true, onSelect: () => void deleteTeam(team) }]}
      />
    );
    primary = (
      <ButtonLink href={pluginEditHref(team.id)} variant="primary">
        {pd("edit")}
      </ButtonLink>
    );
  } else if (admin && builtin && builtinTools.length > 0) {
    secondary = (
      <label className={styles.switchLabel}>
        <Switch
          checked={builtinOn === builtinTools.length}
          busy={groupToggle.busy === builtin.name}
          aria-label={tt("group_switch", { name })}
          onCheckedChange={(enabled) =>
            void groupToggle.toggle({ plugin: builtin.name, label: name, tools: builtinTools, skillCount }, enabled)
          }
        />
        <span>{builtinOn === builtinTools.length ? pd("status_on") : builtinOn === 0 ? r("team_disabled") : tt("group_partly_on", { on: builtinOn, total: builtinTools.length })}</span>
      </label>
    );
  }

  // —— Tiles ——
  const statusTile: StatTile = (() => {
    if (team) {
      const on = team.status === "active";
      return { id: "status", label: pd("tile_status"), value: on ? 1 : 0, format: () => pd(on ? "status_on" : "status_off"), secondary: pd(on ? "status_on_note" : "status_off_note") };
    }
    if (!builtinTools.length) return { id: "status", label: pd("tile_status"), value: null };
    const total = builtinTools.length;
    const words = builtinOn === total ? pd("status_on") : builtinOn === 0 ? pd("status_off") : tt("group_partly_on", { on: builtinOn, total });
    const note = builtinOn === total ? pd("status_on_note") : builtinOn === 0 ? pd("status_off_note") : pd("status_partly_note", { count: total - builtinOn });
    return { id: "status", label: pd("tile_status"), value: builtinOn, format: () => words, secondary: note };
  })();
  const tiles: StatTile[] = [
    statusTile,
    { id: "contents", label: pd("tile_contents"), value: toolRefs.length + skillCount, secondary: t("bundle_count", { tools: toolRefs.length, skills: skillCount }) },
  ];
  if (admin) {
    const totals = usage.state === "ready" ? usage.usage.totals : null;
    const extra = totals
      ? [
          ...(totals.system_agents ? [pd("usage_note_helpers", { count: totals.system_agents })] : []),
          ...(totals.scheduled_tasks ? [pd("usage_note_schedules", { count: totals.scheduled_tasks })] : []),
        ]
      : [];
    const last = totals ? listDate(totals.last_run_at) : null;
    tiles.push(
      { id: "usage", label: pd("tile_usage"), value: totals ? totals.team_agents : null, secondary: totals ? [pd("usage_note_agents"), ...extra].join(" · ") : undefined },
      {
        id: "runs",
        label: pd("tile_runs"),
        value: totals ? totals.runs_30d : null,
        secondary: totals ? (last ? pd("runs_note_last", { time: last.label }) : pd("runs_note_never")) : undefined,
      },
    );
  }
  if (team) {
    const changed = listDate(team.revision_created_at ?? null);
    const author = team.revision_created_by_name;
    tiles.push({
      id: "revision",
      label: pd("tile_revision"),
      value: team.revision,
      format: (value) => pd("revision_n", { n: value }),
      secondary: changed ? (author ? pd("revision_note", { author, date: changed.label }) : pd("revision_note_no_author", { date: changed.label })) : undefined,
    });
  } else if (builtin) {
    tiles.push({ id: "version", label: pd("tile_version"), value: builtin.version, format: (value) => pd("revision_n", { n: value }), secondary: pd("version_note") });
  }

  return (
    <section className={styles.content} aria-label={name} data-testid="plugin-detail-page">
      <PageHeader
        crumb={back}
        title={name}
        description={description || undefined}
        meta={<span className={styles.headBadges}>{badges}</span>}
        secondary={secondary}
        primary={primary}
        moreActions={moreActions}
        phone="keep"
      />
      <StatTiles tiles={tiles} aria-label={pd("tiles_label")} busy={admin && usage.state === "loading"} className={styles.detailTiles} />
      {catalog.state === "loading" ? (
        <LoadingSkeleton rows={3} label={pd("contents_loading")} />
      ) : catalog.state === "failed" ? (
        <div className={styles.impactFailed}>
          <EmptyState
            kind="error"
            layout="inline"
            title={pd("contents_failed")}
            primaryAction={{ label: t("retry"), onClick: onCatalogRetry }}
            data-testid="plugin-contents-failed"
          />
          <ErrorDiagnosticsInline error={catalog.error} surface="settings" />
        </div>
      ) : (
        <>
          {toolRows.length ? (
            <PluginToolsTable
              rows={toolRows}
              team={Boolean(team)}
              admin={admin}
              states={states}
              summary={summary}
              groupLabel={groupLabel}
              toggle={toolToggle}
            />
          ) : null}
          {skillRows.length ? <PluginSkillsTable rows={skillRows} toolName={names.tool} /> : null}
        </>
      )}
      {admin ? <PluginUsageSection read={usage} builtin={Boolean(builtin)} toolName={names.tool} onRetry={onUsageRetry} /> : null}
      {admin && team ? <PluginHistorySection pluginId={team.id} revision={team.revision} names={names} /> : null}
      {dialog}
      {toolToggle.dialog}
      {groupToggle.dialog}
    </section>
  );
}

function usageText(tt: ReturnType<typeof useTranslations>, counts: UsageCounts | undefined): string {
  if (!counts) return "—";
  const parts = [
    ...(counts.team_agents ? [tt("usage_agents", { count: counts.team_agents })] : []),
    ...(counts.system_agents ? [tt(counts.team_agents ? "usage_also_helpers" : "usage_helpers", { count: counts.system_agents })] : []),
    ...(counts.scheduled_tasks ? [tt("usage_schedules", { count: counts.scheduled_tasks })] : []),
  ];
  return parts.length ? parts.join(" · ") : "—";
}

function PluginToolsTable({
  rows,
  team,
  admin,
  states,
  summary,
  groupLabel,
  toggle,
}: {
  rows: PluginToolRow[];
  team: boolean;
  admin: boolean;
  states: BuiltinToolState[] | null | undefined;
  summary: UsageSummary | null | undefined;
  groupLabel: (key: string) => string;
  toggle: ReturnType<typeof useBuiltinToolToggle>;
}) {
  const pd = useTranslations("sidebar.centers.plugin_detail");
  const tt = useTranslations("sidebar.centers.tools_table");
  const r = useTranslations("sidebar.centers.resources");
  const phone = useListRowsLayout();
  const label = pd("tools_title");
  const approvalColumn = rows.some((row) => row.approvalRequired);
  // A built-in Plugin's page lists the Tools page's 使用中 and switch; a Team Plugin's lists where each Tool comes from.
  const usageColumn = !team && admin && Boolean(summary);
  const switchColumn = !team && admin && Boolean(states);

  const nameCell = (row: PluginToolRow) => (
    <>
      <span className={row.mono ? `${styles.cellMain} ${styles.mono}` : styles.cellMain}>
        {row.name}
        <RiskTag risk={row.risk} />
      </span>
      {row.description ? <span className={`${styles.cellSub} ${styles.clampOne}`} title={row.description}>{row.description}</span> : null}
    </>
  );
  const sourceCell = (row: PluginToolRow): ReactNode => {
    const source = row.source;
    if (source.kind === "builtin_plugin") {
      return <CapabilityLink href={pluginDetailHref(builtinPluginRef(source.name))}>{tt("group_plugin", { plugin: groupLabel(source.name) })}</CapabilityLink>;
    }
    if (source.kind === "builtin_other") return <CapabilityLink href={toolsPageHref({ source: "builtin" })}>{pd("source_other")}</CapabilityLink>;
    const text = source.name ? pd("source_connection", { source: source.name }) : pd("source_connection_unknown");
    return source.id ? <CapabilityLink href={teamConnectionHref(source.id)}>{text}</CapabilityLink> : text;
  };
  const riskText = (row: PluginToolRow) => tt(`risk_${row.risk}` as never);
  const stateCell = (row: PluginToolRow): ReactNode => {
    switch (row.state) {
      case "missing":
        return pd("state_missing");
      case "not_in_deployment":
        return pd("state_not_in_deployment");
      case "team_off":
        return tt("state_team_off");
      case "needs_setup":
        return (
          <>
            {tt("state_needs_setup")}
            <ReadinessNote readiness={row.builtin?.readiness} admin={admin} />
          </>
        );
      case "locked":
        return (
          <>
            {tt("state_locked")}
            <span className={styles.cellSub}>{lockedReason(r, row.catalog ?? {})}</span>
          </>
        );
      default:
        return tt("state_ok");
    }
  };
  const switchCell = (row: PluginToolRow): ReactNode =>
    row.builtin ? (
      <Switch
        checked={row.builtin.enabled}
        busy={toggle.busy === row.ref}
        aria-label={r("tool_switch", { name: row.name })}
        onCheckedChange={(enabled) => void toggle.toggle({ ...(row.builtin as BuiltinToolState), label: row.name, blurb: row.description }, enabled)}
      />
    ) : null;

  return (
    <section className={styles.detailSection} aria-labelledby="plugin-tools-title" data-testid="plugin-tools">
      <SectionHeading level={2} id="plugin-tools-title" title={label} count={rows.length} />
      {phone ? (
        <ListRows label={label}>
          {rows.map((row) => (
            <ListRow
              key={row.ref}
              title={
                <>
                  {row.name}
                  <RiskTag risk={row.risk} />
                </>
              }
              subtitle={row.description || undefined}
              meta={[riskText(row), ...(row.approvalRequired ? [pd("approval_required")] : []), ...(usageColumn ? [usageText(tt, summary?.builtin_tools[row.ref])] : [])].join(" · ")}
              status={stateCell(row)}
              actions={switchColumn ? switchCell(row) : undefined}
              muted={row.state !== "ready" && row.state !== "needs_setup"}
            />
          ))}
        </ListRows>
      ) : (
        <Table
          label={label}
          className={styles.catalogTable}
          fixed
          columns={[
            null,
            ...(team ? ["10rem"] : []),
            "5.5rem",
            ...(approvalColumn ? ["9rem"] : []),
            "8rem",
            ...(usageColumn ? ["14rem"] : []),
            ...(switchColumn ? ["6rem"] : []),
          ]}
        >
          <thead>
            <tr>
              <th scope="col">{tt("col_tool")}</th>
              {team ? <th scope="col">{pd("col_source")}</th> : null}
              <th scope="col">{pd("col_risk")}</th>
              {approvalColumn ? <th scope="col">{pd("col_approval")}</th> : null}
              <th scope="col">{pd("col_state")}</th>
              {usageColumn ? <th scope="col">{tt("col_usage")}</th> : null}
              {switchColumn ? <th scope="col">{tt("col_switch")}</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.ref} className={row.state === "team_off" || row.state === "missing" ? styles.rowOff : undefined}>
                <td>{nameCell(row)}</td>
                {team ? <td>{sourceCell(row)}</td> : null}
                <td className={styles.nowrap}>{riskText(row)}</td>
                {approvalColumn ? <td>{row.approvalRequired ? pd("approval_required") : "—"}</td> : null}
                <td>{stateCell(row)}</td>
                {usageColumn ? <td>{usageText(tt, summary?.builtin_tools[row.ref])}</td> : null}
                {switchColumn ? <td>{switchCell(row)}</td> : null}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}

function PluginSkillsTable({ rows, toolName }: { rows: PluginSkillRow[]; toolName: (ref: string) => string }) {
  const pd = useTranslations("sidebar.centers.plugin_detail");
  const groups = useTranslations("skills_page.group");
  const listDate = useListDate();
  const phone = useListRowsLayout();
  const label = pd("skills_title");
  const categoryOf = (row: PluginSkillRow) => (row.category === "team" ? pd("category_team") : groups(row.category));
  const authorOf = (row: PluginSkillRow) => (row.kind === "builtin" ? pd("author_builtin") : row.author || "—");
  const versionOf = (row: PluginSkillRow): ReactNode => {
    if (row.kind === "builtin") return pd("skill_version_builtin");
    const approved = listDate(row.approvedAt);
    return approved ? <span title={approved.title}>{pd("skill_version_approved", { date: approved.label })}</span> : pd("skill_version_reviewed");
  };
  const linkedOf = (row: PluginSkillRow): ReactNode =>
    row.linkedTools.length ? (
      <ul className={styles.plainList}>
        {row.linkedTools.map((tool) => (
          <li key={tool.ref}>
            {toolName(tool.ref)}
            {tool.inPlugin ? null : <span className={styles.cellSub}>{pd("linked_tool_missing")}</span>}
          </li>
        ))}
      </ul>
    ) : (
      "—"
    );
  return (
    <section className={styles.detailSection} aria-labelledby="plugin-skills-title" data-testid="plugin-skills">
      <SectionHeading level={2} id="plugin-skills-title" title={label} count={rows.length} />
      {phone ? (
        <ListRows label={label}>
          {rows.map((row) => (
            <ListRow
              key={row.id}
              title={row.name}
              subtitle={row.description || undefined}
              meta={[categoryOf(row), authorOf(row)].join(" · ")}
              status={versionOf(row)}
              detail={row.linkedTools.length ? linkedOf(row) : undefined}
            />
          ))}
        </ListRows>
      ) : (
        <Table label={label} className={styles.catalogTable} fixed columns={[null, "7rem", "7rem", "9rem", "10rem"]}>
          <thead>
            <tr>
              <th scope="col">{pd("col_skill")}</th>
              <th scope="col">{pd("col_category")}</th>
              <th scope="col">{pd("col_author")}</th>
              <th scope="col">{pd("col_skill_version")}</th>
              <th scope="col">{pd("col_linked_tools")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>
                  <span className={row.missing ? `${styles.cellMain} ${styles.mono}` : styles.cellMain}>{row.name}</span>
                  {row.description ? <span className={`${styles.cellSub} ${styles.clampOne}`} title={row.description}>{row.description}</span> : null}
                </td>
                <td className={styles.nowrap}>{categoryOf(row)}</td>
                <td>{authorOf(row)}</td>
                <td>{versionOf(row)}</td>
                <td>{linkedOf(row)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}
