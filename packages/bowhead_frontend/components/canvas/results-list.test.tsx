/**
 * Results pane redesign §5: one sectioned list is the Results pane's home. Rows read "format · size · time"; "Show
 * all" and the Type menu write the same filters; the keyboard moves between rows; empty and error states say what
 * happened and offer the way out.
 */
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import zhMessages from "@/messages/zh-CN.json";
import type { ResultItemDTO } from "@/lib/results-api";
import { RESULTS_LIST_DEFAULT_FILTERS } from "@/lib/results-list-model";

import { ResultsList } from "./results-list";

function item(
  key: string,
  title: string,
  primary: ResultItemDTO["primary_group"],
  secondary: ResultItemDTO["secondary_group"] = null,
  extra: Partial<ResultItemDTO> = {},
): ResultItemDTO {
  return {
    key,
    object_type: "artifact",
    title,
    primary_group: primary,
    secondary_group: secondary,
    viewer_profile: "table",
    status: "ready",
    route: { type: "artifact", artifact_id: key.replace(/^artifact:/, ""), default_mode: "preview" },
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
    artifact_metadata: {
      mime: "text/csv",
      size: 1229,
      source: "sandbox",
      kind: "deliverable",
      origin: "compute",
      trust: "verified",
      created_at: "2026-11-29T10:00:00Z",
      producer_kind: null,
    },
    ...extra,
  };
}

const REPORT: ResultItemDTO = {
  ...item("report:cv_1", "季度经营分析", "deliverables"),
  object_type: "report",
  viewer_profile: "report",
  route: { type: "report" },
  capabilities: ["read_report", "edit_report"],
  artifact_metadata: null,
};
const STORES = item("artifact:art_stores", "门店结构.csv", "deliverables", null, { relation_roles: ["report_chart_data"] });
const PROVINCES = item("artifact:art_prov", "省份结构.csv", "deliverables");
const DATA = Array.from({ length: 7 }, (_, index) => item(`artifact:art_d${index}`, `明细_${index}.csv`, "evidence", "data"));
const COUNTS = { deliverables: 3, evidence: 9, data: 7, code: 1, input: 1 };

function props(overrides: Partial<ComponentProps<typeof ResultsList>> = {}): ComponentProps<typeof ResultsList> {
  return {
    anchor: null,
    checkingChanges: false,
    completedView: { query: "", filters: RESULTS_LIST_DEFAULT_FILTERS },
    currentKey: null,
    entryId: "results_entry_1",
    error: null,
    errorDirection: null,
    expandedGroups: [],
    filters: RESULTS_LIST_DEFAULT_FILTERS,
    focusKey: null,
    groupCounts: COUNTS,
    hasMore: true,
    hasPrevious: false,
    hasReport: false,
    items: [REPORT, STORES, PROVINCES, ...DATA],
    loading: false,
    loadingMore: false,
    loadingPrevious: false,
    newResultsCount: null,
    projectionChanged: false,
    projectionStatus: { report_relations: "ready", execution_relations: "unavailable", export_relations: "ready" },
    query: "",
    recentItems: [],
    onAcceptChanges: vi.fn(),
    onAnchorChange: vi.fn(),
    onExpandedGroupsChange: vi.fn(),
    onFiltersChange: vi.fn(),
    onFocusKeyChange: vi.fn(),
    onLoadNext: vi.fn(),
    onLoadPrevious: vi.fn(),
    onQueryChange: vi.fn(),
    onRetry: vi.fn(),
    onSelect: vi.fn(),
    ...overrides,
  };
}

function view(overrides: Partial<ComponentProps<typeof ResultsList>> = {}) {
  const all = props(overrides);
  const result = render(
    <NextIntlClientProvider locale="zh-CN" messages={zhMessages} timeZone="Asia/Shanghai">
      <ResultsList {...all} />
    </NextIntlClientProvider>,
  );
  return { ...result, props: all };
}

afterEach(() => cleanup());

describe("ResultsList sections", () => {
  it("says which run and when on the Code and runs row, instead of repeating its title", () => {
    const base = item("code:run_1", "代码与运行", "evidence", "code");
    const code: ResultItemDTO = {
      ...base,
      object_type: "code",
      viewer_profile: "code",
      route: { type: "code" },
      artifact_metadata: null,
      execution: { key: "run_1", kind: "code_run", label: "数据清洗", sequence: 1 },
      display_context: { ...base.display_context, occurred_at: "2026-11-29T10:00:00Z" },
    };
    const { container } = view({ items: [code], groupCounts: { deliverables: 0, evidence: 1, data: 0, code: 1, input: 0 } });
    const meta = Array.from(container.querySelectorAll("button [class*='meta']"))
      .find((node) => node.closest("button")?.textContent?.includes("数据清洗"));
    expect(meta?.textContent).toMatch(/^数据清洗 · /);
    expect(meta?.textContent).not.toContain("代码与运行");
  });
  it("shows the report, the deliverables and five data rows, with each section's total", () => {
    view();
    expect(screen.getByRole("heading", { name: "报告" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /交付内容/, expanded: true })).toHaveTextContent("2");
    expect(screen.getByRole("button", { name: /分析依据/, expanded: true })).toHaveTextContent("9");
    expect(screen.getByRole("button", { name: /季度经营分析/ })).toHaveTextContent("可编辑报告");
    // One meta line: format · size; the report-use badge replaces the old role text.
    const stores = screen.getByRole("button", { name: /门店结构\.csv/ });
    expect(stores).toHaveTextContent("CSV · 1 KB");
    expect(within(stores).getByText("报告引用")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /明细_/ })).toHaveLength(5);
    // The F8 bar stays away: the sections offer their own filters instead of a list-wide Load more.
    expect(screen.queryByRole("button", { name: "加载更多" })).toBeNull();
  });

  it("applies the type filter from a section's Show all", () => {
    const { props: all } = view();
    fireEvent.click(screen.getByRole("button", { name: "显示全部 7 个" }));
    expect(all.onFiltersChange).toHaveBeenCalledWith({
      ...RESULTS_LIST_DEFAULT_FILTERS,
      primary: "evidence",
      secondary: "data",
    });
  });

  it("starts Evidence closed with a report and records the reader's toggle (D4)", () => {
    const { props: all } = view({ hasReport: true });
    const evidence = screen.getByRole("button", { name: /分析依据/ });
    expect(evidence).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /明细_0/ })).toBeNull();
    fireEvent.click(evidence);
    expect(all.onExpandedGroupsChange).toHaveBeenCalledWith(["list:evidence:open"]);
  });

  it("lists recently viewed objects and tells the caller which row opened", () => {
    const { props: all } = view({ recentItems: [PROVINCES, STORES], currentKey: PROVINCES.key });
    const recent = screen.getByRole("button", { name: /最近查看/ });
    expect(recent).toHaveTextContent("2");
    const rows = screen.getAllByRole("button", { name: /省份结构\.csv/ });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveAttribute("aria-current", "true");
    fireEvent.click(rows[0]!);
    expect(all.onSelect).toHaveBeenCalledWith(PROVINCES, `recent:${PROVINCES.key}`);
  });

  it("moves between rows with the arrow keys and Home/End", async () => {
    view();
    const report = screen.getByRole("button", { name: /季度经营分析/ });
    report.focus();
    fireEvent.keyDown(report, { key: "ArrowDown" });
    expect(screen.getByRole("button", { name: /交付内容/ })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(screen.getByRole("button", { name: /门店结构\.csv/ })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    await waitFor(() => expect(report).toHaveFocus());
  });
});

describe("ResultsList filters and states", () => {
  it("writes the Type menu choice into the filters", async () => {
    const { props: all } = view();
    fireEvent.click(screen.getByRole("button", { name: /类型：全部/ }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "交付内容" }));
    expect(all.onFiltersChange).toHaveBeenCalledWith({ ...RESULTS_LIST_DEFAULT_FILTERS, primary: "deliverables" });
  });

  it("offers Used in this report only in a conversation with a report", () => {
    view();
    expect(screen.queryByRole("button", { name: /范围：/ })).toBeNull();
    cleanup();
    view({ hasReport: true });
    expect(screen.getByRole("button", { name: /范围：全部/ })).toBeInTheDocument();
  });

  it("is one flat list under a filter, with Load more and the Turn chip", () => {
    const filters = { ...RESULTS_LIST_DEFAULT_FILTERS, turn_id: "t_1" };
    const { props: all } = view({ filters, completedView: { query: "", filters }, items: DATA.slice(0, 3) });
    expect(screen.queryByRole("heading", { name: "报告" })).toBeNull();
    expect(screen.getAllByRole("button", { name: /明细_/ })).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "加载更多" }));
    expect(all.onLoadNext).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "取消只看这一轮，显示全部成果" }));
    expect(all.onFiltersChange).toHaveBeenCalledWith({ ...filters, turn_id: null });
  });

  it("says what found nothing and clears the search", () => {
    const { props: all } = view({
      query: "门店",
      completedView: { query: "门店", filters: RESULTS_LIST_DEFAULT_FILTERS },
      items: [],
      hasMore: false,
    });
    expect(screen.getByText("没有与“门店”匹配的成果")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "清除搜索" }));
    expect(all.onQueryChange).toHaveBeenCalledWith("");
  });

  it("explains an empty conversation", () => {
    view({ items: [], groupCounts: { deliverables: 0, evidence: 0, data: 0, code: 0, input: 0 }, hasMore: false });
    expect(screen.getByText("当前没有可浏览的成果")).toBeInTheDocument();
    expect(screen.getByText(/会显示在这里/)).toBeInTheDocument();
  });

  it("keeps the specific error with Retry", () => {
    const { props: all } = view({ items: [], error: "results_request_failed", errorDirection: "base" });
    expect(screen.getByRole("alert")).toHaveTextContent("暂时无法加载成果");
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(all.onRetry).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "复制诊断信息" })).toBeInTheDocument();
  });

  it("offers new results as one row", () => {
    const { props: all } = view({ newResultsCount: 3 });
    fireEvent.click(screen.getByRole("button", { name: "查看更新" }));
    expect(all.onAcceptChanges).toHaveBeenCalled();
    expect(screen.getByText("有 3 个新成果")).toBeInTheDocument();
  });
});
