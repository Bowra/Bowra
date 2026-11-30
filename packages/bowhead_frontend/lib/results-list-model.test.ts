// @vitest-environment node
/**
 * Results pane redesign §5: the list's sections are cut from the explorer query's group-major order and counted
 * from `group_counts`; "Show all" applies the section's type filter; Evidence starts closed with a report (D4).
 */
import { describe, expect, it } from "vitest";

import type { ResultItemDTO } from "@/lib/results-api";

import {
  RESULTS_LIST_DEFAULT_FILTERS,
  buildResultsListRows,
  resultsListConditionsActive,
  resultsListSectionOpen,
  resultsListType,
  toggleResultsListSection,
  withResultsListType,
  type ResultsListRow,
} from "./results-list-model";

function item(
  key: string,
  primary: ResultItemDTO["primary_group"],
  secondary: ResultItemDTO["secondary_group"] = null,
  objectType: ResultItemDTO["object_type"] = "artifact",
): ResultItemDTO {
  return {
    key,
    object_type: objectType,
    title: `${key}.csv`,
    primary_group: primary,
    secondary_group: secondary,
    viewer_profile: "table",
    status: "ready",
    route: objectType === "report" ? { type: "report" } : { type: "artifact", artifact_id: key, default_mode: "preview" },
    capabilities: [],
    relation_roles: [],
    execution: null,
    display_context: {
      source_role: "sandbox",
      output_role: null,
      execution_label: null,
      occurred_at: null,
      duplicate_ordinal: null,
      duplicate_count: null,
    },
    position: 0,
    version: null,
    artifact_metadata: null,
  };
}

const report = item("report:cv_1", "deliverables", null, "report");
const deliverables = [item("art_d1", "deliverables"), item("art_d2", "deliverables")];
const data = Array.from({ length: 7 }, (_, index) => item(`art_x${index}`, "evidence", "data"));

function shape(rows: ResultsListRow[]): string[] {
  return rows.map((row) => {
    if (row.kind === "heading") return `# ${row.section}${row.count === null ? "" : ` ${row.count}`}${row.collapsible && !row.expanded ? " (closed)" : ""}`;
    if (row.kind === "subheading") return `## ${row.group} ${row.count}`;
    if (row.kind === "show-all") return `show all ${row.type} ${row.total}`;
    if (row.kind === "drafts") return "drafts";
    return row.key;
  });
}

const counts = { deliverables: 3, evidence: 300, data: 298, code: 1, input: 1 };

describe("Results list sections", () => {
  it("splits the report from the deliverables it is counted with and previews five data rows", () => {
    const rows = buildResultsListRows({
      expandedGroups: [],
      flat: false,
      groupCounts: counts,
      hasDrafts: false,
      hasReport: false,
      items: [report, ...deliverables, ...data],
      recentItems: [],
    });
    expect(shape(rows)).toEqual([
      "# report",
      "report:cv_1",
      "# deliverables 2",
      "art_d1",
      "art_d2",
      "# evidence 300",
      "## data 298",
      "art_x0",
      "art_x1",
      "art_x2",
      "art_x3",
      "art_x4",
      "show all data 298",
      // Code and input rows sit behind 298 data files: not loaded, so the section offers its filter.
      "## code 1",
      "show all code 1",
      "## input 1",
      "show all input 1",
    ]);
  });

  it("starts Evidence closed in a conversation with a report and keeps the reader's choice (D4)", () => {
    const base = {
      flat: false,
      groupCounts: counts,
      hasDrafts: false,
      hasReport: true,
      items: [report, ...deliverables, ...data],
      recentItems: [],
    };
    expect(shape(buildResultsListRows({ ...base, expandedGroups: [] })).slice(-1)).toEqual(["# evidence 300 (closed)"]);
    const opened = toggleResultsListSection([], "evidence", true);
    expect(resultsListSectionOpen(opened, "evidence", true)).toBe(true);
    expect(shape(buildResultsListRows({ ...base, expandedGroups: opened }))).toContain("## data 298");
    const closed = toggleResultsListSection(opened, "evidence", false);
    expect(closed).toEqual(["list:evidence:closed"]);
    expect(resultsListSectionOpen([], "evidence", false)).toBe(true);
  });

  it("shows Recently viewed once two objects were viewed, and the drafts list after it", () => {
    const one = buildResultsListRows({
      expandedGroups: [],
      flat: false,
      groupCounts: { deliverables: 2, evidence: 0, data: 0, code: 0, input: 0 },
      hasDrafts: true,
      hasReport: false,
      items: deliverables,
      recentItems: [deliverables[0]!],
    });
    expect(shape(one)).toEqual(["drafts", "# deliverables 2", "art_d1", "art_d2"]);
    const two = buildResultsListRows({
      expandedGroups: [],
      flat: false,
      groupCounts: { deliverables: 2, evidence: 0, data: 0, code: 0, input: 0 },
      hasDrafts: false,
      hasReport: false,
      items: deliverables,
      recentItems: [deliverables[1]!, deliverables[0]!],
    });
    expect(shape(two)).toEqual([
      "# recent 2",
      "recent:art_d2",
      "recent:art_d1",
      "# deliverables 2",
      "art_d1",
      "art_d2",
    ]);
  });

  it("is one flat list under search or a filter", () => {
    const rows = buildResultsListRows({
      expandedGroups: [],
      flat: true,
      groupCounts: counts,
      hasDrafts: true,
      hasReport: true,
      items: data.slice(0, 2),
      recentItems: deliverables,
    });
    expect(shape(rows)).toEqual(["art_x0", "art_x1"]);
  });
});

describe("Results list filters", () => {
  it("maps each Type value onto the query filters and back", () => {
    for (const type of ["all", "deliverables", "evidence", "data", "code", "input", "technical"] as const) {
      const filters = withResultsListType(RESULTS_LIST_DEFAULT_FILTERS, type);
      expect(resultsListType(filters)).toBe(type);
    }
    expect(withResultsListType({ ...RESULTS_LIST_DEFAULT_FILTERS, lens: "current_report" }, "data")).toEqual({
      lens: "current_report",
      primary: "evidence",
      secondary: "data",
      technical_only: false,
    });
  });

  it("counts search, type, scope and Turn as conditions", () => {
    expect(resultsListConditionsActive("", RESULTS_LIST_DEFAULT_FILTERS)).toBe(false);
    expect(resultsListConditionsActive(" 门店 ", RESULTS_LIST_DEFAULT_FILTERS)).toBe(true);
    expect(resultsListConditionsActive("", { ...RESULTS_LIST_DEFAULT_FILTERS, turn_id: "t_1" })).toBe(true);
    expect(resultsListConditionsActive("", { ...RESULTS_LIST_DEFAULT_FILTERS, lens: "current_report" })).toBe(true);
  });
});
