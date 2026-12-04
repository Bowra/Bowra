/**
 * The Results list at the workbench seam (results pane redesign): the sectioned list is the pane's home; an object
 * opens one level below it in a new history entry, and ‹ Results goes back to where the list was left; a conversation
 * without a report shows the list (D3); list and viewer share one query, so going back does not reload the list.
 */
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ResultItemDTO, ResultsQueryRequest, ResultsQueryResponse } from "@/lib/results-api";

const canvasState = {
  sections: [] as unknown[],
  pyCells: [] as unknown[],
  sessionId: null as string | null,
  canvasId: null as string | null,
  streamingSectionIds: new Set<string>(),
  bufferedLeadSectionIds: new Set<string>(),
  turnPatched: null,
};
const resultsCapabilities = {
  workspace: true,
  completeList: true,
  scaleNav: true,
  resolved: true,
  error: null as null | "unavailable" | "timeout" | "auth",
};
const session = { me: { id: "u_1" } };

function entry(id: string, title: string, primary: ResultItemDTO["primary_group"], secondary: ResultItemDTO["secondary_group"] = null): ResultItemDTO {
  return {
    key: `artifact:${id}`,
    object_type: "artifact",
    title,
    primary_group: primary,
    secondary_group: secondary,
    viewer_profile: "table",
    status: "ready",
    route: { type: "artifact", artifact_id: id, default_mode: "preview" },
    capabilities: ["download"],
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
      size: 2048,
      source: "sandbox",
      kind: "deliverable",
      origin: "compute",
      trust: "verified",
      created_at: "2026-11-29T10:00:00Z",
      producer_kind: null,
    },
  };
}

const ITEMS = [
  entry("art_stores", "门店结构.csv", "deliverables"),
  entry("art_detail", "门店明细.csv", "evidence", "data"),
];
const queries: ResultsQueryRequest[] = [];

function response(items: ResultItemDTO[]): ResultsQueryResponse {
  return {
    dto_version: 1,
    capability: { complete_list: true, scale_nav: true },
    snapshot_token: "snap_1",
    items: items.map((item, index) => ({ ...item, position: index + 1 })),
    authorized_total: ITEMS.length,
    matched_total: items.length,
    group_counts: { deliverables: 1, evidence: 1, data: 1, code: 0, input: 0 },
    loaded_count: items.length,
    page_start: 0,
    next_cursor: null,
    previous_cursor: null,
    has_more: false,
    projection_status: { report_relations: "ready", execution_relations: "ready", export_relations: "ready" },
    projection_revision: "rev_1",
    new_results: { count: 0, projection_changed: false },
    resolved_current_key: null,
  };
}

vi.mock("@/lib/results-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  queryResults: vi.fn(async ({ request }: { request: ResultsQueryRequest }) => {
    queries.push(request);
    const items = request.filters?.secondary === "data"
      ? ITEMS.filter((item) => item.secondary_group === "data")
      : ITEMS;
    return response(items);
  }),
}));
vi.mock("@/lib/canvas-store", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    subscribeCanvas: () => () => {},
    getCanvasSnapshot: () => canvasState,
    selectReportSurfaceSections: () => canvasState.sections,
    selectVisibleSections: () => canvasState.sections,
  };
});
vi.mock("@/lib/use-results-capabilities", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useResultsCapabilities: () => resultsCapabilities,
  useResultsCapabilitiesSnapshot: () => resultsCapabilities,
}));
vi.mock("@/lib/auth/auth-session-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/auth-session-context")>()),
  useOptionalAuthSession: () => session,
}));
vi.mock("@/lib/use-media-query", () => ({ useMediaQuery: (query: string) => !query.includes("max-width") }));
vi.mock("./canvas/data-tab-files", () => ({
  DataTabFiles: ({ focusArtifactId, headerHost, onViewerModeChange }: {
    focusArtifactId?: string | null;
    headerHost?: HTMLElement | null;
    onViewerModeChange?: (mode: "preview" | "raw" | "details") => void;
  }) => (
    <div data-testid="data-tab-files" data-focus={focusArtifactId ?? ""} data-header-host={headerHost ? "yes" : "no"}>
      <button type="button" onClick={() => onViewerModeChange?.("details")}>mock-details</button>
    </div>
  ),
  useArtifactItems: () => ({ items: [], error: null, loading: false, retry: vi.fn(), refresh: vi.fn(async () => []) }),
}));
vi.mock("./canvas/report-view", async () => {
  const { forwardRef } = await import("react");
  return { ReportView: forwardRef(function MockReportView() { return <div data-testid="report-view" />; }) };
});

import { NextIntlClientProvider } from "next-intl";

import zhMessages from "@/messages/zh-CN.json";
import { requestCanvasDataFocus } from "@/lib/canvas-workspace-focus";
import { resetRecentResultsForTests } from "@/lib/results-recent";

import { ChatWorkbench } from "./chat-workbench";

const runner = {
  turnId: "t_1",
  sessionId: "s_1",
  started: true,
  running: false,
  messages: [],
  traceSteps: [],
  citations: [],
  steerAcks: [],
  artifacts: [],
  status: "done",
};

function wrap(ui: ReactElement) {
  return <NextIntlClientProvider locale="zh-CN" messages={zhMessages} timeZone="Asia/Shanghai">{ui}</NextIntlClientProvider>;
}

function workbench() {
  return wrap(<ChatWorkbench runner={runner as never} onSend={vi.fn()} onCancel={vi.fn()} readOnly={false} />);
}

let store: Map<string, string>;
beforeEach(() => {
  queries.length = 0;
  // Recently viewed is kept per tab in memory; each test starts without it.
  resetRecentResultsForTests();
  window.history.replaceState(null, "", "/?session=s_1");
  store = new Map<string, string>([["bowhead.results_open.v1", JSON.stringify({ s_1: { state: "open", at: 1 } })]]);
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
      key: () => null,
      length: 0,
    },
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      matches: !query.includes("max-width"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    }),
  });
});
afterEach(() => cleanup());

describe("the Results list (results pane redesign)", () => {
  it("is the pane's home in a conversation without a report, with its count", async () => {
    render(workbench());
    expect(await screen.findByRole("button", { name: /门店结构\.csv/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "成果" })).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.queryByText("选择成果")).toBeNull();
  });

  it("opens a row one level below the list and ‹ Results goes back to it without reloading", async () => {
    render(workbench());
    const before = window.history.length;
    fireEvent.click(await screen.findByRole("button", { name: /门店结构\.csv/ }));
    await waitFor(() => expect(window.location.search).toContain("result=art_stores"));
    expect(window.location.search).not.toContain("results=");
    expect(window.history.length).toBe(before + 1);
    expect(screen.getByTestId("data-tab-files")).toHaveAttribute("data-focus", "art_stores");
    const loaded = queries.length;
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {
      window.history.replaceState(null, "", "/?session=s_1");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    try {
      fireEvent.click(screen.getByRole("button", { name: "返回成果列表" }));
      expect(back).toHaveBeenCalledTimes(1);
    } finally {
      back.mockRestore();
    }
    expect(await screen.findByRole("heading", { name: "成果" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /门店结构\.csv/ })).toBeInTheDocument();
    expect(queries.length).toBe(loaded);
  });

  it("replaces a file opened from the chat with the list on ‹ Results", async () => {
    render(workbench());
    await screen.findByRole("button", { name: /门店结构\.csv/ });
    act(() => {
      requestCanvasDataFocus("art_detail", { entryPoint: "chat" });
    });
    await waitFor(() => expect(window.location.search).toContain("result=art_detail"));
    const before = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: "返回成果列表" }));
    await waitFor(() => expect(window.location.search).toContain("results=all"));
    expect(window.location.search).not.toContain("result=art_detail");
    expect(window.history.length).toBe(before);
    expect(await screen.findByRole("heading", { name: "成果" })).toBeInTheDocument();
  });

  it("lists Recently viewed once two objects were viewed (D2)", async () => {
    render(workbench());
    for (const name of [/门店结构\.csv/, /门店明细\.csv/]) {
      fireEvent.click(await screen.findByRole("button", { name }));
      await screen.findByTestId("data-tab-files");
      fireEvent.click(screen.getByRole("button", { name: "返回成果列表" }));
      await screen.findByRole("heading", { name: "成果" });
    }
    const recent = await screen.findByRole("button", { name: /最近查看/ });
    expect(recent).toHaveTextContent("2");
    expect(screen.getAllByRole("button", { name: /门店明细\.csv/ })).toHaveLength(2);
  });

  it("gives an open file the header row and switches its view without a history entry (slice 3)", async () => {
    render(workbench());
    fireEvent.click(await screen.findByRole("button", { name: /门店结构\.csv/ }));
    await waitFor(() => expect(screen.getByTestId("data-tab-files")).toHaveAttribute("data-header-host", "yes"));
    // The pane header does not repeat the file's title: the file's own header renders into it.
    expect(document.querySelector(".v2-ws-right-head strong")).toBeNull();
    const before = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: "mock-details" }));
    await waitFor(() => expect(window.location.search).toContain("mode=details"));
    expect(window.history.length).toBe(before);
  });

  it("leads ‹ back to the report a file was opened from (slice 3)", async () => {
    canvasState.canvasId = "cv_1";
    canvasState.sessionId = "s_1";
    canvasState.sections = [{ id: "sec_a", kind: "narrative", text: "A" }];
    try {
      render(workbench());
      expect(await screen.findByTestId("report-view")).toBeInTheDocument();
      act(() => {
        requestCanvasDataFocus("art_stores", { entryPoint: "report", reportContext: { sectionId: "sec_a", label: "第一节" } });
      });
      await waitFor(() => expect(window.location.search).toContain("result=art_stores"));
      // No separate "Back to report" row: ‹ in the header says where it leads.
      expect(document.querySelector(".results-return-context")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "返回报告" }));
      // Back to the entry the file was opened from: the report, at the default location.
      await waitFor(() => expect(window.location.search).not.toContain("art_stores"));
      expect(await screen.findByTestId("report-view")).toBeInTheDocument();
    } finally {
      canvasState.canvasId = null;
      canvasState.sessionId = null;
      canvasState.sections = [];
    }
  });

  it("opens a chat file without a Back to chat row; ‹ leads to the list", async () => {
    render(workbench());
    await screen.findByRole("button", { name: /门店结构\.csv/ });
    act(() => {
      requestCanvasDataFocus("art_detail", { entryPoint: "chat" });
    });
    await waitFor(() => expect(window.location.search).toContain("result=art_detail"));
    expect(screen.queryByRole("button", { name: "返回对话" })).toBeNull();
    expect(screen.getByRole("button", { name: "返回成果列表" })).toBeInTheDocument();
  });

  it("keeps the list beside an object in the maximized view, and remembers hiding it (D5, slice 4)", async () => {
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function rect(this: HTMLElement) {
      const width = this.classList.contains("v2-ws-right") ? 1200 : 0;
      return { width, height: 800, top: 0, left: 0, right: width, bottom: 800, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    try {
      render(workbench());
      fireEvent.click(await screen.findByRole("button", { name: /门店结构\.csv/ }));
      await screen.findByTestId("data-tab-files");
      expect(screen.queryByRole("complementary", { name: "成果导航" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /^放大/ }));
      const column = await screen.findByRole("complementary", { name: "成果导航" });
      // The column lists the results with the open file marked; ‹ to the list is not needed beside it.
      expect(within(column).getByRole("button", { name: /门店结构\.csv/ })).toHaveAttribute("aria-current", "true");
      expect(screen.queryByRole("button", { name: "返回成果列表" })).toBeNull();
      // A row in the column opens its object beside the column.
      fireEvent.click(within(column).getByRole("button", { name: /门店明细\.csv/ }));
      await waitFor(() => expect(window.location.search).toContain("result=art_detail"));
      expect(screen.getByRole("complementary", { name: "成果导航" })).toBeInTheDocument();
      // Hiding it is kept for the next time.
      fireEvent.click(within(column).getByRole("button", { name: "收起成果列表" }));
      expect(screen.queryByRole("complementary", { name: "成果导航" })).toBeNull();
      expect(store.get("bowhead.results_list_column.v1")).toBe("hidden");
      expect(screen.getByRole("button", { name: "返回成果列表" })).toBeInTheDocument();
      // Each toggle hands focus to the button that replaces it.
      await waitFor(() => expect(screen.getByRole("button", { name: "显示成果列表" })).toHaveFocus());
      fireEvent.click(screen.getByRole("button", { name: "显示成果列表" }));
      const shown = await screen.findByRole("complementary", { name: "成果导航" });
      await waitFor(() => expect(within(shown).getByRole("button", { name: "收起成果列表" })).toHaveFocus());
    } finally {
      rect.mockRestore();
    }
  });

  it("opens an old list+detail link in the viewer", async () => {
    window.history.replaceState(null, "", "/?session=s_1&results=all&result=art_stores&mode=preview");
    render(workbench());
    await waitFor(() => expect(window.location.search).not.toContain("results="));
    expect(window.location.search).toContain("result=art_stores");
    expect(await screen.findByRole("button", { name: "返回成果列表" })).toBeInTheDocument();
  });

  it("filters from a section's Show all and keeps the filter in the list's history entry", async () => {
    ITEMS.push(...Array.from({ length: 6 }, (_, index) => entry(`art_more${index}`, `更多明细_${index}.csv`, "evidence", "data")));
    try {
      render(workbench());
      fireEvent.click(await screen.findByRole("button", { name: /显示全部/ }));
      await waitFor(() => expect(queries.at(-1)?.filters?.secondary).toBe("data"));
      expect(JSON.stringify(window.history.state)).toContain('"secondary":"data"');
      expect(await screen.findByRole("button", { name: /类型：数据/ })).toBeInTheDocument();
    } finally {
      ITEMS.splice(2);
    }
  });
});
