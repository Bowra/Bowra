"use client";

/**
 * The Tools page (`/capabilities/tools/`) as one table: built-in Tools in one group per built-in Plugin (like the
 * Agent editor), then 其他, the always-on system capabilities, then external Tools grouped by their source. Design:
 * docs/sprints/capabilities-center-2026-11-29/tech-design.md (S3), docs/sprints/agent-resource-ia-2026-11-30/
 * p1-tech-design.md §2.5 and the shared list rules: the header appears once, a row shows only what it has (risk, a
 * Team-off or setup state, a locked reason follow the name), the kind goes in the group title, every row is named.
 * Owners and administrators also get "In use" and the Team switch, for each Tool and for a built-in Plugin's group;
 * members get neither column.
 */
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronRight } from "lucide-react";

import { LucideGlyph } from "@/components/icon-refresh";
import { ActiveFilterChips } from "@/components/ui/active-filter-chips";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { FilterMenuButton } from "@/components/ui/filter-menu-button";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { OTHER_TOOL_GROUP, toolGroupOrder, toolGroups } from "@/components/ui/resource-picker";
import { SearchField } from "@/components/ui/search-field";
import { Switch } from "@/components/ui/switch";
import { Table, TableActionsCell, TableRow } from "@/components/ui/table";
import type { MeUser } from "@/lib/auth-api";
import { fetchUsageSummary, type BuiltinPluginState, type BuiltinToolState, type UsageCounts, type UsageSummary } from "@/lib/builtin-resources-api";
import type { CapabilityDiscoveryCatalog, DiscoveryTool } from "@/lib/capability-catalog-api";
import type { Locale } from "@/lib/locale";
import { listSources, type TeamToolSourcePublic } from "@/lib/team-tool-sources-api";
import { localizedToolText, systemCapabilities } from "@/lib/tool-display";
import { CapabilityManagementLink } from "./capability-management-link";
import {
  ReadinessNote,
  RiskTag,
  ToolDetails,
  builtinToolRows,
  readinessFix,
  useBuiltinGroupToggle,
  useBuiltinToolToggle,
  type ToolGroupSwitch,
  type ToolRow,
} from "./tool-state-list";
import styles from "./capability-center.module.css";

const LOCKED_REASONS = new Set(["approval_executor_unavailable", "risk_metadata_unknown", "mcp_feature_unlicensed"]);
/** Team Plugin templates whose copies of a connection's Tools the page names (`tools_table.plugin_template_*`). */
const PLUGIN_TEMPLATES = new Set(["notion_knowledge"]);
const RISKS = ["read", "compute", "artifact_write", "external_write", "destructive", "unknown"] as const;
const STATES = ["ok", "needs_setup", "team_off", "locked", "helper_only"] as const;
type RowState = (typeof STATES)[number] | "always_on";

interface Row {
  key: string;
  groupKey: string;
  name: string;
  description: string;
  /** External Tool names are identifiers, shown in the code face. */
  mono: boolean;
  risk: string;
  source: "builtin" | "system" | `external:${string}`;
  state: RowState;
  builtin?: ToolRow;
  external?: DiscoveryTool;
  /** The external Tool's source id (`teammcp.<source>.<operation>`). */
  sourceId?: string;
  /** A Team Plugin template added this copy of the connection's Tool (`notion_knowledge`); listed in a sub-group. */
  pluginTemplate?: string;
}

interface Group {
  key: string;
  title: string;
  note?: string;
  rows: Row[];
  /** A built-in Plugin's group, switched as a whole by owners and administrators. */
  plugin?: { name: string; label: string; skillCount: number };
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
  admin,
  onChanged,
}: {
  me: MeUser;
  catalog: CapabilityDiscoveryCatalog;
  /** Team state of the built-in Tools; null when it could not be read (read-only list, no switches). */
  states: BuiltinToolState[] | null;
  plugins: BuiltinPluginState[] | null;
  admin: boolean;
  onChanged: () => void;
}) {
  const t = useTranslations("sidebar.centers");
  const r = useTranslations("sidebar.centers.resources");
  const tt = useTranslations("sidebar.centers.tools_table");
  const usageText = useTranslations("resource_usage");
  const locale = useLocale() as Locale;
  const phone = useListRowsLayout();
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("all");
  const [risk, setRisk] = useState("all");
  const [state, setState] = useState("all");
  const [details, setDetails] = useState<string | null>(null);
  const [usageRetry, setUsageRetry] = useState(0);
  const { summary, sources } = useUsage(admin, usageRetry);
  const { busy, toggle, dialog } = useBuiltinToolToggle(onChanged);
  const groupToggle = useBuiltinGroupToggle(onChanged);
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
      // One state per row; 仅内置助手使用 comes last, after every state someone has to act on.
      state:
        stateKnown && !tool.enabled
          ? "team_off"
          : stateKnown && readinessFix(tool.readiness, true)
            ? "needs_setup"
            : tool.agent_selectable === false
              ? "helper_only"
              : "ok",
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
            state: tool.selectable ? "ok" : "locked",
            external: tool,
            sourceId: tool.stable_ref.split(".")[1],
            pluginTemplate: tool.plugin_template ?? undefined,
          };
        }),
      });
    }
    return result.filter((group) => group.rows.length > 0);
  }, [admin, catalog.tools, googleWorkspace, locale, plugins, r, stateKnown, states, t, tt]);

  const all = groups.flatMap((group) => group.rows);
  const needle = query.trim().toLocaleLowerCase();
  const matches = (row: Row) =>
    (!needle || `${row.name} ${row.description} ${row.source.replace(/^external:/, "")}`.toLocaleLowerCase().includes(needle)) &&
    (source === "all" || row.source === source) &&
    (risk === "all" || row.risk === risk) &&
    (state === "all" || row.state === state);
  const shownGroups = groups.map((group) => ({ ...group, rows: group.rows.filter(matches) })).filter((group) => group.rows.length > 0);
  const shown = shownGroups.reduce((sum, group) => sum + group.rows.length, 0);
  const filtering = Boolean(needle) || source !== "all" || risk !== "all" || state !== "all";
  // The unfiltered count says what it counts; its parts add up to the total.
  const external = all.filter((row) => row.external);
  const pluginAdded = external.filter((row) => row.pluginTemplate).length;
  const countParts = [
    ...(all.some((row) => row.source === "builtin") ? [tt("count_part_builtin", { count: all.filter((row) => row.source === "builtin").length })] : []),
    ...(all.some((row) => row.source === "system") ? [tt("count_part_system", { count: all.filter((row) => row.source === "system").length })] : []),
    ...(external.length
      ? [pluginAdded ? tt("count_part_team_plugins", { count: external.length, plugins: pluginAdded }) : tt("count_part_team", { count: external.length })]
      : []),
  ];

  const sourceOptions = [
    { value: "all", label: tt("option_all") },
    { value: "builtin", label: tt("option_builtin") },
    { value: "system", label: r("system_capabilities") },
    ...groups.filter((group) => group.key.startsWith("external:")).map((group) => ({ value: group.key, label: group.key.slice("external:".length) })),
  ];
  const riskOptions = [{ value: "all", label: tt("option_all") }, ...RISKS.filter((value) => all.some((row) => row.risk === value)).map((value) => ({ value, label: tt(`risk_${value}`) }))];
  const stateOptions = [{ value: "all", label: tt("option_all") }, ...STATES.map((value) => ({ value, label: tt(`state_${value}`) }))];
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

  const usageCell = (row: Row): ReactNode => {
    if (row.state === "always_on") return null;
    const counts: UsageCounts | undefined = row.builtin
      ? summary?.builtin_tools[row.builtin.name]
      : row.external
        ? summary?.external_tools[row.external.stable_ref]
        : undefined;
    const helpers = row.sourceId ? sources?.find((item) => item.id === row.sourceId)?.usage_summary?.builtin_helpers === "can_use" : false;
    const extra = [
      ...(counts && counts.system_agents ? [tt(counts.team_agents ? "usage_also_helpers" : "usage_helpers", { count: counts.system_agents })] : []),
      ...(helpers ? [usageText("summary_builtin_helpers")] : []),
      ...(counts && counts.scheduled_tasks ? [tt("usage_schedules", { count: counts.scheduled_tasks })] : []),
    ];
    if (!counts?.team_agents && !extra.length) return null;
    return (
      <>
        {counts?.team_agents ? <span className={styles.cellMain}>{tt("usage_agents", { count: counts.team_agents })}</span> : null}
        {extra.length ? <span className={styles.cellSub}>{extra.join(" · ")}</span> : null}
      </>
    );
  };

  const badges = (row: Row): ReactNode => (
    <>
      <RiskTag risk={row.risk} />
      {row.state === "team_off" ? (
        <Badge tone="neutral" size="sm" className={styles.badge}>
          {r("team_off")}
        </Badge>
      ) : row.state === "needs_setup" ? (
        <Badge tone="warning" size="sm" className={styles.badge}>
          {tt("state_needs_setup")}
        </Badge>
      ) : row.state === "locked" ? (
        <Badge tone="neutral" size="sm" className={styles.badge}>
          {tt("state_locked")}
        </Badge>
      ) : row.state === "helper_only" ? (
        <Badge tone="outline" size="sm" className={styles.badge}>
          {tt("state_helper_only")}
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
  const detailsButton = (row: Row): ReactNode => (
    <button type="button" className="v2-icon-btn" aria-label={r("details_label", { name: row.name })} onClick={() => setDetails(row.key)}>
      <LucideGlyph icon={ChevronRight} size={16} aria-hidden="true" />
    </button>
  );

  const detailsRow = details ? (all.find((row) => row.key === details) ?? null) : null;
  const usageColumn = admin && summary !== null;
  const columnCount = 2 + (usageColumn ? 1 : 0) + (admin ? 1 : 0);
  const offSources = admin && sources ? sources.filter((item) => item.status !== "enabled").length : 0;

  return (
    <section aria-label={t("tools_catalog")} data-testid="tools-table">
      <div className={styles.toolbar} role="search">
        <SearchField type="search" label={t("tools_search")} value={query} onChange={setQuery} />
        <FilterMenuButton
          value={source}
          options={sourceOptions}
          onChange={setSource}
          format={(value) => tt("filter_source", { value })}
          menuLabel={tt("menu_source")}
          active={source !== "all"}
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
          value={state}
          options={stateOptions}
          onChange={setState}
          format={(value) => tt("filter_state", { value })}
          menuLabel={tt("menu_state")}
          active={state !== "all"}
          testId="tools-state-filter"
        />
        <span className={`${styles.toolbarCount} ${styles.toolbarCountLong}`} aria-live="polite">
          {filtering ? tt("count_filtered", { shown, total: all.length }) : tt("count_breakdown", { count: all.length, parts: countParts.join(" · ") })}
        </span>
      </div>
      <ActiveFilterChips
        filters={[
          ...(needle ? [{ key: "q", label: tt("chip_search", { value: query.trim() }), onRemove: () => setQuery("") }] : []),
          ...(source !== "all" ? [{ key: "source", label: tt("filter_source", { value: labelOf(sourceOptions, source) }), onRemove: () => setSource("all") }] : []),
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
            {group.note ? <p className={styles.groupNote}>{group.note}</p> : null}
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
                      onOpen={() => setDetails(row.key)}
                      openLabel={r("details_label", { name: row.name })}
                      muted={row.state === "team_off"}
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
              <TableRow className={styles.groupRow}>
                {admin && group.plugin && !filtering ? (
                  <>
                    <th scope="rowgroup" colSpan={columnCount - 2}>
                      {group.title} <span className={styles.headingCount}>{group.rows.length}</span>
                      {group.note ? <span className={styles.groupNoteInline}>{group.note}</span> : null}
                    </th>
                    <td>{groupSwitch(group)}</td>
                    <td />
                  </>
                ) : (
                  <th scope="rowgroup" colSpan={columnCount}>
                    {group.title} <span className={styles.headingCount}>{group.rows.length}</span>
                    {group.note ? <span className={styles.groupNoteInline}>{group.note}</span> : null}
                  </th>
                )}
              </TableRow>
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
                    <TableRow key={row.key} onOpen={() => setDetails(row.key)} className={row.state === "team_off" ? styles.rowOff : undefined}>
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
      {admin && summary === null ? (
        <p className={styles.emptyNote} role="status">
          {tt("usage_failed")}{" "}
          <button type="button" className="ui-btn" onClick={() => setUsageRetry((value) => value + 1)}>
            {t("retry")}
          </button>
        </p>
      ) : null}
      {!filtering && offSources > 0 ? (
        <div className={styles.sourcesNote} role="note">
          <span>{r("external_sources_off", { count: offSources })}</span>
          <CapabilityManagementLink resource="tools" me={me} />
        </div>
      ) : null}
      {detailsRow?.builtin ? (
        <ToolDetails
          tool={detailsRow.builtin}
          admin={admin && stateKnown}
          busy={busy === detailsRow.builtin.name}
          onToggle={(enabled) => void toggle(detailsRow.builtin as ToolRow, enabled)}
          onClose={() => setDetails(null)}
        />
      ) : detailsRow ? (
        <Dialog title={detailsRow.name} onClose={() => setDetails(null)} variant="drawer">
          <div className={styles.details}>
            <p>{detailsRow.description}</p>
            {detailsRow.external ? (
              <>
                <p>{tt("details_source", { source: detailsRow.source.slice("external:".length) })}</p>
                {detailsRow.risk === "external_write" || detailsRow.risk === "destructive" || detailsRow.risk === "unknown" ? (
                  <p>
                    <RiskTag risk={detailsRow.risk} />
                  </p>
                ) : null}
                {detailsRow.state === "locked" ? <p className={styles.lockedReason}>{lockedReason(r, detailsRow.external)}</p> : null}
                <p className={styles.hint}>{tt("group_external_note")}</p>
                <CapabilityManagementLink resource="tools" me={me} />
              </>
            ) : (
              <small>{r("always_on")}</small>
            )}
          </div>
        </Dialog>
      ) : null}
      {dialog}
      {groupToggle.dialog}
    </section>
  );
}

function lockedReason(r: ReturnType<typeof useTranslations>, tool: DiscoveryTool): string {
  const code = tool.locked_reason ?? "";
  return LOCKED_REASONS.has(code) ? r(`locked.${code}`) : r("locked.other", { code: code || "unavailable" });
}
