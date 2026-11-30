import type { ResultItemDTO, ResultsFiltersDTO, ResultsQueryResponse } from "@/lib/results-api";

/*
 * The Results list's sections and filters (results pane redesign §5). Without search or filters the list is cut into
 * sections from the explorer query's group-major order (report, recently viewed, document drafts, deliverables,
 * evidence → data, code and runs, input files), each with its total from `group_counts`; a section's "Show all"
 * applies its type filter. Any search or filter shows one flat, paged list.
 */

/** One value of the Type menu; it writes `primary`, `secondary` and `technical_only` of the filters. */
export type ResultsListType = "all" | "deliverables" | "evidence" | "data" | "code" | "input" | "technical";
/** One value of the Scope menu (`lens`); a Turn filter shows as its own chip. */
export type ResultsListScope = "all" | "current_report";
export type ResultsListSection = "report" | "recent" | "deliverables" | "evidence";
export type ResultsListEvidenceGroup = "data" | "code" | "input";

export type ResultsListRow =
  | {
      kind: "heading";
      key: string;
      section: ResultsListSection;
      count: number | null;
      collapsible: boolean;
      expanded: boolean;
    }
  | { kind: "subheading"; key: string; group: ResultsListEvidenceGroup; count: number }
  | { kind: "item"; key: string; item: ResultItemDTO }
  | { kind: "show-all"; key: string; type: ResultsListType; total: number; shown: number }
  | { kind: "drafts"; key: "drafts" };

/** Data rows shown under Evidence before "Show all" (the other evidence groups are short). */
export const RESULTS_LIST_DATA_PREVIEW = 5;
/** Recently viewed appears once two objects were viewed (decision D2). */
export const RESULTS_LIST_RECENT_MINIMUM = 2;
export const RESULTS_LIST_DEFAULT_FILTERS: ResultsFiltersDTO = {
  lens: "all",
  primary: "all",
  secondary: "all",
  technical_only: false,
};

export function resultsListType(filters: ResultsFiltersDTO): ResultsListType {
  if (filters.technical_only) return "technical";
  if (filters.secondary !== "all") return filters.secondary;
  return filters.primary;
}

export function withResultsListType(filters: ResultsFiltersDTO, type: ResultsListType): ResultsFiltersDTO {
  const base = { ...filters, technical_only: false };
  switch (type) {
    case "all": return { ...base, primary: "all", secondary: "all" };
    case "deliverables": return { ...base, primary: "deliverables", secondary: "all" };
    case "evidence": return { ...base, primary: "evidence", secondary: "all" };
    case "technical": return { ...base, primary: "all", secondary: "all", technical_only: true };
    default: return { ...base, primary: "evidence", secondary: type };
  }
}

/** Search, a type, a scope or a Turn: the list is then one flat, paged list. */
export function resultsListConditionsActive(query: string, filters: ResultsFiltersDTO): boolean {
  return Boolean(
    query.trim()
    || filters.lens !== "all"
    || filters.primary !== "all"
    || filters.secondary !== "all"
    || filters.technical_only
    || filters.turn_id,
  );
}

/**
 * Whether a section is open. The reader's choice is kept as a `list:<section>:open|closed` token in the explorer
 * history state's `expanded_groups`; without one, Evidence starts closed in a conversation with a report (D4).
 */
export function resultsListSectionOpen(
  expandedGroups: readonly string[],
  section: "recent" | "deliverables" | "evidence",
  hasReport: boolean,
): boolean {
  if (expandedGroups.includes(`list:${section}:closed`)) return false;
  if (expandedGroups.includes(`list:${section}:open`)) return true;
  return section === "evidence" ? !hasReport : true;
}

export function toggleResultsListSection(
  expandedGroups: readonly string[],
  section: "recent" | "deliverables" | "evidence",
  open: boolean,
): string[] {
  return [
    ...expandedGroups.filter((token) => token !== `list:${section}:open` && token !== `list:${section}:closed`),
    `list:${section}:${open ? "open" : "closed"}`,
  ];
}

export function buildResultsListRows({
  expandedGroups,
  flat,
  groupCounts,
  hasDrafts,
  hasReport,
  items,
  recentItems,
}: {
  expandedGroups: readonly string[];
  flat: boolean;
  groupCounts: ResultsQueryResponse["group_counts"] | null;
  hasDrafts: boolean;
  hasReport: boolean;
  items: readonly ResultItemDTO[];
  recentItems: readonly ResultItemDTO[];
}): ResultsListRow[] {
  if (flat) return items.map((item) => ({ kind: "item", key: item.key, item }));
  const rows: ResultsListRow[] = [];
  const report = items.find((item) => item.object_type === "report");
  if (report) {
    rows.push({ kind: "heading", key: "heading:report", section: "report", count: null, collapsible: false, expanded: true });
    rows.push({ kind: "item", key: report.key, item: report });
  }
  if (recentItems.length >= RESULTS_LIST_RECENT_MINIMUM) {
    const expanded = resultsListSectionOpen(expandedGroups, "recent", hasReport);
    rows.push({ kind: "heading", key: "heading:recent", section: "recent", count: recentItems.length, collapsible: true, expanded });
    if (expanded) {
      rows.push(...recentItems.map((item) => ({ kind: "item" as const, key: `recent:${item.key}`, item })));
    }
  }
  // The document drafts list brings its own heading and paging.
  if (hasDrafts) rows.push({ kind: "drafts", key: "drafts" });
  // The report is counted with the deliverables; it has its own section here.
  const deliverables = items.filter((item) => item.primary_group === "deliverables" && item.object_type !== "report");
  const deliverableTotal = Math.max(
    deliverables.length,
    (groupCounts?.deliverables ?? 0) - (report?.primary_group === "deliverables" ? 1 : 0),
  );
  if (deliverableTotal > 0) {
    const expanded = resultsListSectionOpen(expandedGroups, "deliverables", hasReport);
    rows.push({ kind: "heading", key: "heading:deliverables", section: "deliverables", count: deliverableTotal, collapsible: true, expanded });
    if (expanded) {
      rows.push(...deliverables.map((item) => ({ kind: "item" as const, key: item.key, item })));
      if (deliverableTotal > deliverables.length) {
        rows.push({ kind: "show-all", key: "show-all:deliverables", type: "deliverables", total: deliverableTotal, shown: deliverables.length });
      }
    }
  }
  const evidence = items.filter((item) => item.primary_group === "evidence" && item.object_type !== "report");
  const evidenceTotal = Math.max(evidence.length, groupCounts?.evidence ?? 0);
  if (evidenceTotal > 0) {
    const expanded = resultsListSectionOpen(expandedGroups, "evidence", hasReport);
    rows.push({ kind: "heading", key: "heading:evidence", section: "evidence", count: evidenceTotal, collapsible: true, expanded });
    if (expanded) {
      for (const group of ["data", "code", "input"] as const) {
        const groupItems = evidence.filter((item) => (item.secondary_group ?? "data") === group);
        const total = Math.max(groupItems.length, groupCounts?.[group] ?? 0);
        if (total === 0) continue;
        rows.push({ kind: "subheading", key: `subheading:${group}`, group, count: total });
        const shown = group === "data" ? groupItems.slice(0, RESULTS_LIST_DATA_PREVIEW) : groupItems;
        rows.push(...shown.map((item) => ({ kind: "item" as const, key: item.key, item })));
        if (total > shown.length) {
          rows.push({ kind: "show-all", key: `show-all:${group}`, type: group, total, shown: shown.length });
        }
      }
    }
  }
  return rows;
}
