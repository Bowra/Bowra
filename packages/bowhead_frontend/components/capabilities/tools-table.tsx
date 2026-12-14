"use client";

/**
 * The Tools page (`/capabilities/tools/`) as one table: built-in Tools in one group per built-in Plugin (like the
 * Agent editor), then 其他, the always-on system capabilities, then external Tools grouped by their source. Design:
 * docs/sprints/capabilities-center-2026-11-29/tech-design.md (S3), docs/sprints/agent-resource-ia-2026-11-30/
 * p1-tech-design.md §2.5 and the shared list rules: the header appears once, a row shows only what it has (risk, a
 * Team-off or setup state, a locked reason follow the name), the kind goes in the group title, every row is named.
 * Owners and administrators also get "In use" and the Team switch, for each Tool and for a built-in Plugin's group;
 * members get neither column. Row states, the grouped state filter and the one details drawer: Tools page S4 tech
 * design (docs/sprints/tools-page-gaps-2026-12-05/s4-tech-design.md); the viewer's own connections come last (S5).
 */
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { ChevronRight } from "lucide-react";

import { LucideGlyph } from "@/components/icon-refresh";
import { ActiveFilterChips } from "@/components/ui/active-filter-chips";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { AppLink } from "@/components/ui/button-link";
import { Button } from "@/components/ui/button";
import { FilterMenuButton, type FilterMenuGroup } from "@/components/ui/filter-menu-button";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { OTHER_TOOL_GROUP, toolGroupOrder, toolGroups } from "@/components/ui/resource-picker";
import { SearchField } from "@/components/ui/search-field";
import { Switch } from "@/components/ui/switch";
import { Table, TableActionsCell, TableGroupRow, TableRow } from "@/components/ui/table";
import type { MeUser } from "@/lib/auth-api";
import { fetchUsageSummary, type BuiltinPluginState, type BuiltinToolState, type UsageCounts, type UsageSummary } from "@/lib/builtin-resources-api";
import type { CapabilityDiscoveryCatalog, DiscoveryTool } from "@/lib/capability-catalog-api";
import { currentToolsReturn, myConnectionHref, teamConnectionHref, type ConnectionAction } from "@/lib/connections-paths";
import type { PersonalMcpConnection, PersonalMcpTool } from "@/lib/personal-mcp-api";
import type { Locale } from "@/lib/locale";
import { withoutNextRouterHistoryMarkers } from "@/lib/url-session-nav";
import { listSources, type TeamToolSourcePublic } from "@/lib/team-tool-sources-api";
import { localizedToolText, systemCapabilities } from "@/lib/tool-display";
import { toolDescriptionText } from "@/lib/tool-labels";
import { CapabilityManagementLink } from "./capability-management-link";
import {
  ATTENTION_STATES,
  ReadinessNote,
  RiskTag,
  SwitchFailureNotice,
  TOOL_STATES,
  builtinToolRows,
  lockedReason,
  readinessFix,
  useBuiltinGroupToggle,
  useBuiltinToolToggle,
  type ToolGroupSwitch,
  type ToolRow,
  type ToolState,
} from "./tool-state-list";
import type { PersonalConnectionsRead } from "./capability-catalog-page";
import { ToolDrawer, personalAttention, type PersonalAttention } from "./tool-drawer";
import styles from "./capability-center.module.css";

/** Team Plugin templates whose copies of a connection's Tools the page names (`tools_table.plugin_template_*`). */
const PLUGIN_TEMPLATES = new Set(["notion_knowledge"]);
const RISKS = ["read", "compute", "artifact_write", "external_write", "destructive", "unknown"] as const;
/** `state` values an address may carry: 需要处理 as a whole, or one state. */
const STATES = ["attention", ...TOOL_STATES] as const;
type StateFilter = (typeof STATES)[number];
/** The 按设计如此 section of the state menu: states that work as designed and need nobody's action. */
const BY_DESIGN_STATES = ["confirm_each_call", "helper_only"] as const;
/** The query parameters the page keeps its filters in (Tools management design §6); `tool` opens a drawer. */
const FILTER_PARAMS = ["q", "source", "risk", "state"] as const;

/** The filters an address asks for; an unknown risk or state reads as 全部 (an unknown source is resolved later). */
function filtersFrom(params: URLSearchParams | null) {
  const pick = (key: string, allowed: readonly string[]) => {
    const value = params?.get(key) ?? "";
    return allowed.includes(value) ? value : "all";
  };
  return { query: params?.get("q") ?? "", source: params?.get("source") || "all", risk: pick("risk", RISKS), state: pick("state", STATES) };
}

/** The filter part of an address, to tell the page's own address writes apart from navigation. */
function filterKey(params: URLSearchParams | null): string {
  return FILTER_PARAMS.map((key) => `${key}=${params?.get(key) ?? ""}`).join("&");
}
type RowState = ToolState;

/** Whether a row is in a state filter; system capabilities count as 可用. */
function inState(rowState: RowState, filter: string): boolean {
  if (filter === "all") return true;
  if (filter === "attention") return ATTENTION_STATES.has(rowState);
  if (filter === "ready") return rowState === "ready" || rowState === "always_on";
  return rowState === filter;
}

/** One state per built-in row, in the design's order: team off › needs setup › waits for the requester › helpers only. */
function builtinState(tool: ToolRow, stateKnown: boolean): RowState {
  if (stateKnown && !tool.enabled) return "team_off";
  if (stateKnown && readinessFix(tool.readiness, true)) return "needs_setup";
  if (tool.requester_confirms) return "confirm_each_call";
  return tool.agent_selectable === false ? "helper_only" : "ready";
}

/** One state per connection row: cannot be added › connection needs attention › needs reconfirmation › waits for the requester. */
function externalState(tool: DiscoveryTool): RowState {
  if (!tool.selectable) return "locked";
  if (tool.connection?.attention) return "connection";
  if (tool.category_needs_reconfirmation) return "reconfirm";
  return tool.requester_confirms ? "confirm_each_call" : "ready";
}

interface Row {
  key: string;
  groupKey: string;
  name: string;
  description: string;
  /** External Tool names are identifiers, shown in the code face. */
  mono: boolean;
  risk: string;
  source: "builtin" | "system" | `external:${string}` | `personal:${string}`;
  state: RowState;
  builtin?: ToolRow;
  external?: DiscoveryTool;
  /** The external Tool's source id (`teammcp.<source>.<operation>`). */
  sourceId?: string;
  /** A Team Plugin template added this copy of the connection's Tool (`notion_knowledge`); listed in a sub-group. */
  pluginTemplate?: string;
  /** A Tool the viewer selected on one of their own connections (S5); `sourceId` is the connection's id. */
  personal?: { tool: PersonalMcpTool; connection: PersonalMcpConnection };
}

/** A personal Tool's stored category in the page's words; discovery stores `unknown` for every Tool. */
const PERSONAL_RISKS: Record<string, string> = { read: "read", write: "external_write", unknown: "unknown" };

interface Group {
  key: string;
  title: string;
  note?: string;
  rows: Row[];
  /** A built-in Plugin's group, switched as a whole by owners and administrators. */
  plugin?: { name: string; label: string; skillCount: number };
  /** A team connection's group: its id, for 管理连接. */
  connectionId?: string;
  /** The connection's sign-in ended: every call fails until an administrator authorizes again. */
  connectionAttention?: boolean;
  /** One of the viewer's own connections: its id, what needs attention, and whether signing in again fixes it. */
  personal?: { id: string; attention: PersonalAttention | null; signIn: boolean };
}

/** Admin-only counts for the "In use" column: undefined while loading, null when they cannot be read. */
function useUsage(admin: boolean, retry: number) {
  const [summary, setSummary] = useState<UsageSummary | null | undefined>(admin ? undefined : null);
  const [sources, setSources] = useState<TeamToolSourcePublic[] | null>(null);
  useEffect(() => {
    if (!admin) return;
    let cancelled = false;
    setSummary(undefined);
    void fetchUsageSummary()
      .catch(() => null)
      .then((value) => {
        if (!cancelled) setSummary(value);
      });
    void listSources()
      .catch(() => null)
      .then((value) => {
        if (!cancelled) setSources(value);
      });
    return () => {
      cancelled = true;
    };
  }, [admin, retry]);
  return { summary, sources };
}

export function ToolsTable({
  me,
  catalog,
  states,
  plugins,
  personal = null,
  onRetryPersonal,
  admin,
  onChanged,
}: {
  me: MeUser;
  catalog: CapabilityDiscoveryCatalog;
  /** Team state of the built-in Tools; null when it could not be read (read-only list, no switches). */
  states: BuiltinToolState[] | null;
  plugins: BuiltinPluginState[] | null;
  /** The viewer's own connections; null when the account has none to read, "failed" when the read failed. */
  personal?: PersonalConnectionsRead;
  onRetryPersonal?: () => void;
  admin: boolean;
  onChanged: () => void;
}) {
  const t = useTranslations("sidebar.centers");
  const r = useTranslations("sidebar.centers.resources");
  const tt = useTranslations("sidebar.centers.tools_table");
  const locale = useLocale() as Locale;
  const phone = useListRowsLayout();
  const searchParams = useSearchParams();
  const search = searchParams?.toString() ?? "";
  // Filters start from the address, so a shared or returned-to link shows the same list; unknown values read as 全部.
  const [query, setQuery] = useState(() => filtersFrom(searchParams).query);
  const [source, setSource] = useState(() => filtersFrom(searchParams).source);
  const [risk, setRisk] = useState(() => filtersFrom(searchParams).risk);
  const [state, setState] = useState(() => filtersFrom(searchParams).state);
  const requestedTool = searchParams?.get("tool") || null;
  // Filter addresses this page wrote and has not seen come back yet; any other address change (the sidebar's 工具
  // while filtered, Back or Forward across pages) sets the filters from the address.
  const ownWrites = useRef<string[]>([]);
  const [details, setDetails] = useState<string | null>(null);
  const [unknownDismissed, setUnknownDismissed] = useState(false);
  // Whether this page pushed the open drawer's history entry, so closing it goes Back instead of adding another.
  const drawerPushed = useRef(false);
  const [usageRetry, setUsageRetry] = useState(0);
  const { summary, sources } = useUsage(admin, usageRetry);
  const { busy, toggle, dialog, failure: toolFailure, clearFailure: clearToolFailure, savedVersion } = useBuiltinToolToggle(onChanged, { notice: true });
  const groupToggle = useBuiltinGroupToggle(onChanged, { notice: true });
  const stateKnown = states !== null;
  const canSwitch = admin && stateKnown;
  const googleWorkspace = Boolean(me.capabilities?.google_workspace);

  const groups = useMemo<Group[]>(() => {
    const general = (plugins ?? []).filter((plugin) => plugin.family === "general");
    const grouping = general.map((plugin) => ({ kind: "builtin" as const, id: plugin.name, tools: plugin.tools }));
    const groupOf = toolGroups(grouping);
    const builtin = builtinToolRows(states, googleWorkspace, locale, "").all;
    const builtinRows: Row[] = builtin.map((tool) => ({
      key: `builtin:${tool.name}`,
      groupKey: `builtin:${groupOf(tool.name)}`,
      name: tool.label,
      description: tool.blurb,
      mono: false,
      risk: tool.risk,
      source: "builtin",
      state: builtinState(tool, stateKnown),
      builtin: tool,
    }));
    const result: Group[] = toolGroupOrder(grouping).map((key) => {
      const plugin = general.find((item) => item.name === key);
      const rows = builtinRows.filter((row) => row.groupKey === `builtin:${key}`);
      if (!plugin || key === OTHER_TOOL_GROUP) return { key: `builtin:${key}`, title: r("groups.other"), note: tt("group_other_note"), rows };
      const label = plugin.listing[locale]?.name ?? plugin.listing["en-US"]?.name ?? plugin.name;
      return {
        key: `builtin:${key}`,
        title: tt("group_plugin", { plugin: label }),
        note: plugin.skill_count ? tt("group_plugin_note_skills", { count: plugin.skill_count }) : tt("group_plugin_note"),
        rows,
        plugin: { name: plugin.name, label, skillCount: plugin.skill_count },
      };
    });
    result.push({
      key: "system",
      title: r("system_capabilities"),
      rows: systemCapabilities(locale).map((tool) => ({
        key: `system:${tool.ref}`,
        groupKey: "system",
        name: tool.name,
        description: tool.blurb,
        mono: false,
        risk: "read",
        source: "system",
        state: "always_on",
      })),
    });
    const external = catalog.tools.filter((tool) => tool.source_kind !== "native");
    for (const sourceName of [...new Set(external.map((tool) => tool.source_display_name || t("team_source")))]) {
      // The connection's own Tools first, then the copies a Team Plugin added, listed as their own sub-group.
      const tools = external.filter((tool) => (tool.source_display_name || t("team_source")) === sourceName);
      const ordered = [...tools.filter((tool) => !tool.plugin_template), ...tools.filter((tool) => tool.plugin_template)];
      const added = tools.length - tools.filter((tool) => !tool.plugin_template).length;
      const note = [
        ...(added ? [tt("group_external_split", { service: tools.length - added, plugins: added })] : []),
        ...(admin ? [tt("group_external_note")] : []),
      ].join(" · ");
      result.push({
        key: `external:${sourceName}`,
        title: tt("group_external", { source: sourceName }),
        note: note || undefined,
        connectionId: tools[0]?.stable_ref.split(".")[1],
        connectionAttention: tools.some((tool) => tool.connection?.attention),
        rows: ordered.map((tool) => {
          const text = localizedToolText(tool, locale);
          return {
            key: `external:${tool.stable_ref}`,
            groupKey: `external:${sourceName}`,
            name: text.name,
            description: text.description,
            mono: !/\s/.test(text.name),
            risk: tool.risk ?? "unknown",
            source: `external:${sourceName}` as const,
            state: externalState(tool),
            external: tool,
            sourceId: tool.stable_ref.split(".")[1],
            pluginTemplate: tool.plugin_template ?? undefined,
          };
        }),
      });
    }
    // The viewer's own connections, after the team's: the Tools they selected on connections they have not turned off.
    for (const connection of Array.isArray(personal) ? personal : []) {
      if (connection.status === "disabled") continue;
      const attention = personalAttention(connection);
      result.push({
        key: `personal:${connection.id}`,
        title: tt("group_personal", { connection: connection.name }),
        note: tt("group_personal_note"),
        personal: { id: connection.id, attention, signIn: attention === "sign_in_ended" || attention === "sign_in_unfinished" },
        rows: connection.tools
          .filter((tool) => tool.selected)
          .map((tool) => ({
            key: `personal:${tool.id}`,
            groupKey: `personal:${connection.id}`,
            name: tool.remote_name,
            description: toolDescriptionText(tool, locale),
            mono: !/\s/.test(tool.remote_name),
            risk: PERSONAL_RISKS[tool.risk] ?? "unknown",
            source: `personal:${connection.name}` as const,
            // Every call to a remote Tool asks its owner, except a Tool stored as read-only.
            state: attention ? "connection" : tool.risk === "read" ? "ready" : "confirm_each_call",
            personal: { tool, connection },
            sourceId: connection.id,
          })),
      });
    }
    return result.filter((group) => group.rows.length > 0);
  }, [admin, catalog.tools, googleWorkspace, locale, personal, plugins, r, stateKnown, states, t, tt]);

  const all = groups.flatMap((group) => group.rows);
  const connectionGroups = groups.flatMap((group) => {
    const id = group.rows.find((row) => row.sourceId)?.sourceId;
    return id && group.key.startsWith("external:") ? [{ id, name: group.key.slice("external:".length) }] : [];
  });
  const ownGroups = groups.flatMap((group) => (group.personal ? [{ id: group.personal.id, name: group.title }] : []));
  // `source` is builtin, system, team, mine or one connection's id; an unknown one reads as 全部.
  const sourceValue = [
    "all",
    "builtin",
    "system",
    ...(connectionGroups.length ? ["team"] : []),
    ...(ownGroups.length ? ["mine"] : []),
    ...connectionGroups.map((item) => item.id),
    ...ownGroups.map((item) => item.id),
  ].includes(source)
    ? source
    : "all";
  const needle = query.trim().toLocaleLowerCase();
  // Every filter but the state, so the state menu can count what each state would show.
  const matchesOthers = (row: Row) =>
    (!needle || `${row.name} ${row.description} ${row.source.replace(/^(external|personal):/, "")}`.toLocaleLowerCase().includes(needle)) &&
    (sourceValue === "all" ||
      row.source === sourceValue ||
      (sourceValue === "team" && Boolean(row.external)) ||
      (sourceValue === "mine" && Boolean(row.personal)) ||
      row.sourceId === sourceValue) &&
    (risk === "all" || row.risk === risk);
  const matches = (row: Row) => matchesOthers(row) && inState(row.state, state);
  const shownGroups = groups.map((group) => ({ ...group, rows: group.rows.filter(matches) })).filter((group) => group.rows.length > 0);
  const shown = shownGroups.reduce((sum, group) => sum + group.rows.length, 0);
  const filtering = Boolean(needle) || sourceValue !== "all" || risk !== "all" || state !== "all";
  // The unfiltered count says what it counts; its parts add up to the total.
  const external = all.filter((row) => row.external);
  const pluginAdded = external.filter((row) => row.pluginTemplate).length;
  const countParts = [
    ...(all.some((row) => row.source === "builtin") ? [tt("count_part_builtin", { count: all.filter((row) => row.source === "builtin").length })] : []),
    ...(all.some((row) => row.source === "system") ? [tt("count_part_system", { count: all.filter((row) => row.source === "system").length })] : []),
    ...(external.length
      ? [pluginAdded ? tt("count_part_team_plugins", { count: external.length, plugins: pluginAdded }) : tt("count_part_team", { count: external.length })]
      : []),
    ...(all.some((row) => row.personal) ? [tt("count_part_mine", { count: all.filter((row) => row.personal).length })] : []),
  ];

  const sourceOptions = [
    { value: "all", label: tt("option_all") },
    { value: "builtin", label: tt("option_builtin") },
    { value: "system", label: r("system_capabilities") },
    ...(connectionGroups.length ? [{ value: "team", label: tt("option_team") }] : []),
    ...(ownGroups.length ? [{ value: "mine", label: tt("option_mine") }] : []),
    ...connectionGroups.map((item) => ({ value: item.id, label: item.name })),
    // Titled like their groups, so an own connection never reads as a team connection of the same name.
    ...ownGroups.map((item) => ({ value: item.id, label: item.name })),
  ];
  const riskOptions = [{ value: "all", label: tt("option_all") }, ...RISKS.filter((value) => all.some((row) => row.risk === value)).map((value) => ({ value, label: tt(`risk_${value}`) }))];
  // The state menu (S4 tech design 4.2): 需要处理 as a whole and each of its states, then the states that work as
  // designed, then 可用; each item counts what it would show with the other filters, empty sections are left out.
  const stateLabel = (value: string): string => (value === "attention" ? tt("state_attention") : value === "ready" ? tt("state_ok") : tt(`state_${value}` as never));
  const stateCount = (value: string) => all.filter((row) => matchesOthers(row) && inState(row.state, value)).length;
  const stateItem = (value: StateFilter, label = stateLabel(value)) => ({ value, label: tt("state_option", { label, count: stateCount(value) }) });
  const attentionPresent = TOOL_STATES.filter((value) => ATTENTION_STATES.has(value) && stateCount(value) > 0);
  const byDesignPresent = BY_DESIGN_STATES.filter((value) => stateCount(value) > 0);
  const stateGroups: FilterMenuGroup<StateFilter>[] = [
    ...(attentionPresent.length
      ? [{ label: tt("state_group_attention"), value: null, options: [stateItem("attention", tt("state_attention_all")), ...attentionPresent.map((value) => stateItem(value))], onChange: setState }]
      : []),
    ...(byDesignPresent.length ? [{ label: tt("state_group_by_design"), value: null, options: byDesignPresent.map((value) => stateItem(value)), onChange: setState }] : []),
    ...(stateCount("ready") > 0 ? [{ label: tt("state_group_ready"), value: null, options: [stateItem("ready")], onChange: setState }] : []),
  ].map((group) => ({ ...group, value: group.options.some((option) => option.value === state) ? (state as StateFilter) : null }));
  const stateOptions = [{ value: "all", label: tt("option_all") }, ...STATES.map((value) => ({ value, label: stateLabel(value) }))];
  const labelOf = (options: { value: string; label: string }[], value: string) => options.find((option) => option.value === value)?.label ?? value;
  /** A group's rows in runs: the connection's own Tools, then each Team Plugin's copies under their own label. */
  const segments = (rows: Row[]) =>
    rows.reduce<{ template?: string; rows: Row[] }[]>((runs, row) => {
      const last = runs[runs.length - 1];
      if (last && last.template === row.pluginTemplate) last.rows.push(row);
      else runs.push({ template: row.pluginTemplate, rows: [row] });
      return runs;
    }, []);
  const subgroupLabel = (template: string, count: number) =>
    tt("plugin_subgroup", { plugin: PLUGIN_TEMPLATES.has(template) ? tt(`plugin_template_${template}` as never) : template, count });

  // 使用中 (interaction design 3): enabled team Agents first; built-in helpers, scheduled tasks and disabled Agents
  // below. With no enabled Agent the disabled count stays, under "no enabled Agent".
  const countsCell = (counts: UsageCounts | undefined, locked = false): ReactNode => {
    const disabled = counts?.disabled_team_agents ?? 0;
    const extra = [
      ...(counts && counts.system_agents ? [tt(counts.team_agents ? "usage_also_helpers" : "usage_helpers", { count: counts.system_agents })] : []),
      ...(counts && counts.scheduled_tasks ? [tt("usage_schedules", { count: counts.scheduled_tasks })] : []),
      ...(disabled ? [tt("usage_disabled", { count: disabled })] : []),
    ];
    if (!counts?.team_agents && !extra.length) return locked ? <span className={styles.cellMuted}>—</span> : null;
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
  const usageCell = (row: Row): ReactNode => {
    // System capabilities and the viewer's own Tools have no 使用中.
    if (row.state === "always_on" || row.personal) return null;
    const counts: UsageCounts | undefined = row.builtin
      ? summary?.builtin_tools[row.builtin.name]
      : row.external
        ? summary?.external_tools[row.external.stable_ref]
        : undefined;
    return countsCell(counts, row.state === "locked");
  };
  // A connection's 使用中 is the union of its Tools; built-in helpers are said once, on the group.
  const connectionUsage = (group: Group): UsageCounts | undefined => (group.connectionId ? summary?.connections?.[group.connectionId] : undefined);
  const groupNote = (group: Group): string | undefined =>
    [group.note, ...(connectionUsage(group)?.builtin_helpers ? [tt("group_helpers_note")] : [])].filter(Boolean).join(" · ") || undefined;
  const pluginLabel = (name: string): string => {
    const plugin = plugins?.find((item) => item.name === name);
    return plugin ? (plugin.listing[locale]?.name ?? plugin.listing["en-US"]?.name ?? name) : name;
  };

  const badges = (row: Row): ReactNode => (
    <>
      <RiskTag risk={row.risk} />
      {row.state === "team_off" ? (
        <Badge tone="neutral" size="sm" className={styles.badge}>
          {r("team_off")}
        </Badge>
      ) : row.state === "needs_setup" || row.state === "connection" || row.state === "reconfirm" ? (
        <Badge tone="warning" size="sm" className={styles.badge}>
          {tt(`state_${row.state}`)}
        </Badge>
      ) : row.state === "locked" ? (
        <Badge tone="neutral" size="sm" className={styles.badge}>
          {tt("state_locked")}
        </Badge>
      ) : row.state === "helper_only" || row.state === "confirm_each_call" ? (
        <Badge tone="outline" size="sm" className={styles.badge}>
          {tt(`state_${row.state}`)}
        </Badge>
      ) : row.state === "always_on" && !admin ? (
        // Administrators read it in the switch column; members have no such column.
        <Badge tone="neutral" size="sm" className={styles.badge}>
          {r("always_on")}
        </Badge>
      ) : null}
    </>
  );
  const nameCell = (row: Row): ReactNode => (
    <div className={row.pluginTemplate ? styles.subgroupItem : undefined}>
      <span className={styles.cellMain}>
        <span className={row.mono ? styles.mono : undefined}>{row.name}</span>
        {badges(row)}
      </span>
      {row.description ? (
        <span className={`${styles.cellSub} ${styles.clampOne}`} title={row.description}>
          {row.description}
        </span>
      ) : null}
      {row.builtin && row.state === "needs_setup" ? <ReadinessNote readiness={row.builtin.readiness} admin={admin} /> : null}
      {row.external && row.state === "locked" ? <span className={styles.lockedReason}>{lockedReason(r, row.external)}</span> : null}
    </div>
  );
  const switchCell = (row: Row): ReactNode =>
    row.state === "always_on" ? (
      <span className={styles.cellSub}>{r("always_on")}</span>
    ) : row.builtin && canSwitch ? (
      <Switch
        checked={row.builtin.enabled}
        busy={busy === row.builtin.name}
        aria-label={r("tool_switch", { name: row.builtin.label })}
        onCheckedChange={(enabled) => void toggle(row.builtin as ToolRow, enabled)}
      />
    ) : null;
  const groupSwitch = (group: Group): ReactNode => {
    if (!group.plugin || !canSwitch) return null;
    const tools = group.rows.flatMap((row) => (row.builtin ? [row.builtin] : []));
    if (!tools.length) return null;
    const on = tools.filter((tool) => tool.enabled).length;
    const target: ToolGroupSwitch = { plugin: group.plugin.name, label: group.plugin.label, tools, skillCount: group.plugin.skillCount };
    return (
      <span className={styles.groupSwitch}>
        <Switch
          checked={on === tools.length}
          busy={groupToggle.busy === group.plugin.name}
          aria-label={tt("group_switch", { name: group.plugin.label })}
          onCheckedChange={(enabled) => void groupToggle.toggle(target, enabled)}
        />
        {on > 0 && on < tools.length ? <span className={styles.cellSub}>{tt("group_partly_on", { on, total: tools.length })}</span> : null}
      </span>
    );
  };
  // ── Address: filters replace the current entry; a drawer pushes one, so Back closes it and keeps the filters. ──
  /** The reference a link names a Tool by: its built-in name, its `teammcp.<connection>.<operation>` ref, or its system ref. */
  const refOf = (row: Row) => row.builtin?.name ?? row.external?.stable_ref ?? row.personal?.tool.id ?? row.key.replace(/^system:/, "");
  const rowByRef = (ref: string) => all.find((row) => refOf(row) === ref) ?? null;
  const writeAddress = (mutate: (params: URLSearchParams) => void, mode: "replace" | "push") => {
    const url = new URL(window.location.href);
    mutate(url.searchParams);
    if (url.href === window.location.href) return;
    ownWrites.current = [...ownWrites.current.slice(-19), filterKey(url.searchParams)];
    const historyState = withoutNextRouterHistoryMarkers(window.history.state);
    if (mode === "push") window.history.pushState(historyState, "", url);
    else window.history.replaceState(historyState, "", url);
  };
  useEffect(() => {
    const params = new URLSearchParams(search);
    const seen = ownWrites.current.indexOf(filterKey(params));
    if (seen >= 0) {
      // Our own write coming back (in order): drop it and any it superseded.
      ownWrites.current = ownWrites.current.slice(seen + 1);
      return;
    }
    const next = filtersFrom(params);
    setQuery((current) => (current.trim() === next.query.trim() ? current : next.query));
    setSource(next.source);
    setRisk(next.risk);
    setState(next.state);
  }, [search]);
  useEffect(() => {
    writeAddress((params) => {
      for (const key of FILTER_PARAMS) params.delete(key);
      if (query.trim()) params.set("q", query.trim());
      if (sourceValue !== "all") params.set("source", sourceValue);
      if (risk !== "all") params.set("risk", risk);
      if (state !== "all") params.set("state", state);
    }, "replace");
    // writeAddress only reads the live address; the filters are what change it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, sourceValue, risk, state]);
  // The drawer follows `tool`: on open, on Back and Forward, and for a link that names a Tool.
  useEffect(() => {
    setDetails(requestedTool ? (rowByRef(requestedTool)?.key ?? null) : null);
    if (!requestedTool) drawerPushed.current = false;
    // rowByRef reads the rows of this render; a changed `tool` is what reopens or closes the drawer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedTool]);
  const openDetails = (row: Row) => {
    setDetails(row.key);
    const replacing = details !== null || Boolean(requestedTool);
    writeAddress((params) => params.set("tool", refOf(row)), replacing ? "replace" : "push");
    if (!replacing) drawerPushed.current = true;
  };
  const closeDetails = () => {
    setDetails(null);
    if (drawerPushed.current) {
      drawerPushed.current = false;
      window.history.back();
      return;
    }
    writeAddress((params) => params.delete("tool"), "replace");
  };
  const unknownTool = requestedTool && !rowByRef(requestedTool) && !unknownDismissed ? requestedTool : null;
  const unknownConnection = unknownTool?.startsWith("teammcp.") ? (sources ?? []).find((item) => item.id === unknownTool.split(".")[1]) : undefined;
  /** For owners and team administrators: the connection on the team tab, with the way back to this list. */
  const connectionHref = (connectionId: string, action?: ConnectionAction) => teamConnectionHref(connectionId, { action, back: currentToolsReturn() });

  // A connection whose sign-in ended says so on its group, with 管理连接 for administrators.
  /** An own connection on 我的连接, to sign in again when that fixes it, with the way back to this list. */
  const ownConnectionHref = (connectionId: string, signIn = false) =>
    myConnectionHref(connectionId, { action: signIn ? "signin" : undefined, back: currentToolsReturn() });
  // Own connections: 只有你看得到 is the group note; a problem says what it is, then 去登录 or 管理.
  const connectionBadge = (group: Group): ReactNode =>
    (group.personal ? group.personal.attention : group.connectionAttention) ? (
      <Badge tone="warning" size="sm" className={styles.badge}>
        {tt("state_connection")}
      </Badge>
    ) : null;
  const connectionReason = (group: Group): string | undefined =>
    group.personal?.attention ? tt(`personal_attention_${group.personal.attention}`) : undefined;
  const connectionLink = (group: Group): ReactNode =>
    group.personal ? (
      <AppLink className={styles.groupLink} href={ownConnectionHref(group.personal.id, group.personal.signIn)}>
        {group.personal.signIn ? tt("personal_sign_in") : tt("personal_manage")}
      </AppLink>
    ) : admin && group.connectionId ? (
      <AppLink className={styles.groupLink} href={connectionHref(group.connectionId)}>
        {tt("manage_connection")}
      </AppLink>
    ) : null;
  const manageConnection = (group: Group): ReactNode => (
    <>
      {connectionBadge(group)}
      {connectionReason(group) ? <span className={styles.groupNoteInline}>{connectionReason(group)}</span> : null}
      {connectionLink(group)}
    </>
  );
  /** The table's group row: the band that starts each group, with the connection's problem after its title. */
  const groupRow = (group: Group, headerColumns: number, note: string | undefined, cells?: ReactNode): ReactNode => (
    <TableGroupRow
      colSpan={headerColumns}
      title={
        <>
          {group.title}
          {connectionBadge(group)}
        </>
      }
      count={group.rows.length}
      note={[connectionReason(group), note].filter(Boolean).join(" · ") || undefined}
      actions={connectionLink(group)}
      cells={cells}
    />
  );
  const detailsButton = (row: Row): ReactNode => (
    <button type="button" className="v2-icon-btn" aria-label={r("details_label", { name: row.name })} onClick={() => openDetails(row)}>
      <LucideGlyph icon={ChevronRight} size={16} aria-hidden="true" />
    </button>
  );

  const detailsRow = details ? (all.find((row) => row.key === details) ?? null) : null;
  /** Team-off rows, and rows of an own connection that cannot serve calls, are dimmed. */
  const dimmed = (row: Row) => row.state === "team_off" || (Boolean(row.personal) && row.state === "connection");
  /** Where a row comes from, for the drawer: its group, a built-in Plugin's other Tools, a connection. */
  const originOf = (row: Row) => {
    const group = groups.find((item) => item.key === row.groupKey);
    const template = row.pluginTemplate;
    return {
      title: group?.title ?? "",
      plugin: group?.plugin?.label ?? null,
      siblings: (group?.rows ?? []).filter((item) => item.key !== row.key).map((item) => item.name),
      connection: row.external ? { name: row.source.slice("external:".length), id: row.sourceId } : undefined,
      own: row.personal
        ? {
            name: row.personal.connection.name,
            manageHref: ownConnectionHref(row.personal.connection.id),
            signInHref: ownConnectionHref(row.personal.connection.id, true),
          }
        : undefined,
      addedBy: template ? (PLUGIN_TEMPLATES.has(template) ? tt(`plugin_template_${template}` as never) : template) : undefined,
    };
  };
  // A failed switch save shows where the switch was used: in the drawer of that Tool, else above the table.
  const drawerFailure = toolFailure && detailsRow?.builtin?.name === toolFailure.target ? toolFailure : null;
  const pageFailure = groupToggle.failure ?? (toolFailure && !drawerFailure ? toolFailure : null);
  const refreshAfterConflict = () => {
    clearToolFailure();
    groupToggle.clearFailure();
    onChanged();
  };
  const usageColumn = admin && summary !== null;
  const columnCount = 2 + (usageColumn ? 1 : 0) + (admin ? 1 : 0);
  const offSources = admin && sources ? sources.filter((item) => item.status !== "enabled").length : 0;

  return (
    <section aria-label={t("tools_catalog")} data-testid="tools-table">
      {unknownTool ? (
        <Banner
          tone="warning"
          title={tt("unknown_tool_title")}
          onDismiss={() => {
            setUnknownDismissed(true);
            writeAddress((params) => params.delete("tool"), "replace");
          }}
          actions={
            admin ? (
              <>
                {unknownConnection ? <AppLink href={connectionHref(unknownConnection.id)}>{tt("open_connection", { connection: unknownConnection.name })}</AppLink> : null}
                <CapabilityManagementLink resource="tools" me={me} />
              </>
            ) : undefined
          }
          data-testid="tools-unknown-tool"
        >
          {tt("unknown_tool_body", { ref: unknownTool })}
        </Banner>
      ) : null}
      <div className={styles.toolbar} role="search">
        <SearchField type="search" label={t("tools_search")} value={query} onChange={setQuery} />
        <FilterMenuButton
          value={sourceValue}
          options={sourceOptions}
          onChange={setSource}
          format={(value) => tt("filter_source", { value })}
          menuLabel={tt("menu_source")}
          active={sourceValue !== "all"}
          testId="tools-source-filter"
        />
        <FilterMenuButton
          value={risk}
          options={riskOptions}
          onChange={setRisk}
          format={(value) => tt("filter_risk", { value })}
          menuLabel={tt("menu_risk")}
          active={risk !== "all"}
          testId="tools-risk-filter"
        />
        <FilterMenuButton
          groups={stateGroups}
          valueText={state === "all" ? tt("option_all") : stateLabel(state)}
          format={(value) => tt("filter_state", { value })}
          menuLabel={tt("menu_state")}
          active={state !== "all"}
          action={state !== "all" ? { label: tt("state_show_all"), onSelect: () => setState("all") } : undefined}
          testId="tools-state-filter"
        />
        <span className={`${styles.toolbarCount} ${styles.toolbarCountLong}`} aria-live="polite">
          {state === "attention"
            ? tt("count_attention", { count: shown, total: all.length })
            : filtering
              ? tt("count_filtered", { shown, total: all.length })
              : tt("count_breakdown", { count: all.length, parts: countParts.join(" · ") })}
        </span>
      </div>
      <ActiveFilterChips
        filters={[
          ...(needle ? [{ key: "q", label: tt("chip_search", { value: query.trim() }), onRemove: () => setQuery("") }] : []),
          ...(sourceValue !== "all" ? [{ key: "source", label: tt("filter_source", { value: labelOf(sourceOptions, sourceValue) }), onRemove: () => setSource("all") }] : []),
          ...(risk !== "all" ? [{ key: "risk", label: tt("filter_risk", { value: labelOf(riskOptions, risk) }), onRemove: () => setRisk("all") }] : []),
          ...(state !== "all" ? [{ key: "state", label: tt("filter_state", { value: labelOf(stateOptions, state) }), onRemove: () => setState("all") }] : []),
        ]}
        onClearAll={() => {
          setQuery("");
          setSource("all");
          setRisk("all");
          setState("all");
        }}
      />
      {pageFailure ? <SwitchFailureNotice failure={pageFailure} onRefresh={refreshAfterConflict} /> : null}
      {shown === 0 ? (
        <p role="status" className={styles.emptyNote}>
          {t("tools_no_results")}
        </p>
      ) : phone ? (
        shownGroups.map((group) => (
          <section key={group.key} aria-label={group.title} className={styles.phoneGroup}>
            <h3 className={styles.groupTitle}>
              {group.title} <span className={styles.headingCount}>{group.rows.length}</span>
              {/* A filter shows part of a group; the group switch acts on all of it, so it waits for the whole list. */}
              {filtering ? null : groupSwitch(group)}
            </h3>
            {groupNote(group) || group.connectionId || group.connectionAttention || group.personal ? (
              <p className={styles.groupNote}>
                {groupNote(group)} {manageConnection(group)}
              </p>
            ) : null}
            {usageColumn && connectionUsage(group) ? <div className={styles.groupNote}>{countsCell(connectionUsage(group))}</div> : null}
            {segments(group.rows).map((segment) => (
              <Fragment key={segment.template ?? "own"}>
                {segment.template ? <p className={styles.groupNote}>{subgroupLabel(segment.template, segment.rows.length)}</p> : null}
                <ListRows label={segment.template ? subgroupLabel(segment.template, segment.rows.length) : group.title}>
                  {segment.rows.map((row) => (
                    <ListRow
                      key={row.key}
                      title={
                        <>
                          <span className={row.mono ? styles.mono : undefined}>{row.name}</span>
                          {badges(row)}
                        </>
                      }
                      subtitle={row.description}
                      meta={usageColumn ? usageCell(row) : undefined}
                      actions={admin ? switchCell(row) : undefined}
                      onOpen={() => openDetails(row)}
                      openLabel={r("details_label", { name: row.name })}
                      muted={dimmed(row)}
                    />
                  ))}
                </ListRows>
              </Fragment>
            ))}
          </section>
        ))
      ) : (
        <Table label={t("tools_catalog")} className={styles.catalogTable}>
          <thead>
            <tr>
              <th scope="col">{tt("col_tool")}</th>
              {usageColumn ? <th scope="col">{tt("col_usage")}</th> : null}
              {admin ? <th scope="col">{tt("col_switch")}</th> : null}
              <th scope="col" className="ui-table-actions">
                <span className="sr-only">{tt("col_details")}</span>
              </th>
            </tr>
          </thead>
          {shownGroups.map((group) => (
            <tbody key={group.key} aria-label={group.title}>
              {admin && group.plugin && !filtering
                ? groupRow(
                    group,
                    columnCount - 2,
                    group.note,
                    <>
                      <td>{groupSwitch(group)}</td>
                      <td />
                    </>,
                  )
                : usageColumn && group.connectionId
                  ? groupRow(
                      group,
                      1,
                      groupNote(group),
                      <>
                        <td>{summary === undefined ? null : countsCell(connectionUsage(group))}</td>
                        <td colSpan={columnCount - 2} />
                      </>,
                    )
                  : groupRow(group, columnCount, groupNote(group))}
              {segments(group.rows).map((segment) => (
                <Fragment key={segment.template ?? "own"}>
                  {segment.template ? (
                    <TableRow className={styles.subgroupRow}>
                      <td colSpan={columnCount}>
                        <div className={styles.subgroupItem}>{subgroupLabel(segment.template, segment.rows.length)}</div>
                      </td>
                    </TableRow>
                  ) : null}
                  {segment.rows.map((row) => (
                    <TableRow key={row.key} onOpen={() => openDetails(row)} className={dimmed(row) ? styles.rowOff : undefined}>
                      <td>{nameCell(row)}</td>
                      {usageColumn ? <td>{summary === undefined ? null : usageCell(row)}</td> : null}
                      {admin ? <td>{switchCell(row)}</td> : null}
                      <TableActionsCell>{detailsButton(row)}</TableActionsCell>
                    </TableRow>
                  ))}
                </Fragment>
              ))}
            </tbody>
          ))}
        </Table>
      )}
      {personal === "failed" ? (
        <p className={styles.emptyNote} role="status">
          {tt("personal_failed")}{" "}
          <Button size="sm" onClick={onRetryPersonal}>
            {t("retry")}
          </Button>
        </p>
      ) : null}
      {admin && summary === null ? (
        <p className={styles.emptyNote} role="status">
          {tt("usage_failed")}{" "}
          <Button size="sm" onClick={() => setUsageRetry((value) => value + 1)}>
            {t("retry")}
          </Button>
        </p>
      ) : null}
      {!filtering && offSources > 0 ? (
        <div className={styles.sourcesNote} role="note">
          <span>{r("external_sources_off", { count: offSources })}</span>
          <CapabilityManagementLink resource="tools" me={me} />
        </div>
      ) : null}
      {detailsRow ? (
        <ToolDrawer
          tool={{
            kind: detailsRow.builtin ? "builtin" : detailsRow.external ? "external" : detailsRow.personal ? "personal" : "system",
            name: detailsRow.name,
            description: detailsRow.description,
            risk: detailsRow.risk,
            state: detailsRow.state,
            builtin: detailsRow.builtin,
            external: detailsRow.external,
            personal: detailsRow.personal,
            ref: refOf(detailsRow),
          }}
          origin={originOf(detailsRow)}
          admin={admin}
          canSwitch={canSwitch}
          usageReadable={summary !== null}
          busy={Boolean(detailsRow.builtin) && busy === detailsRow.builtin?.name}
          failure={drawerFailure ? <SwitchFailureNotice failure={drawerFailure} onRefresh={refreshAfterConflict} /> : null}
          savedVersion={savedVersion}
          onToggle={(enabled) => void toggle(detailsRow.builtin as ToolRow, enabled)}
          onClose={closeDetails}
          pluginLabel={pluginLabel}
          connectionHref={connectionHref}
        />
      ) : null}
      {dialog}
      {groupToggle.dialog}
    </section>
  );
}
