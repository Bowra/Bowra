/**
 * A chat card naming a file version that was pruned or deleted (critique D1): the workbench asks the owner's version
 * list whether the file lives on, offers its latest version without opening it, and keeps a way back. When nothing
 * of the file remains it says so instead of offering only Retry.
 */
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
const versions = {
  art_v1: [
    { artifact_id: "art_v3", version_no: 3, filename: "门店结构.csv", mime: "text/csv", size: 10, created_at: "2026-11-30T00:00:00Z", latest: true },
    { artifact_id: "art_v2", version_no: 2, filename: "门店结构.csv", mime: "text/csv", size: 10, created_at: "2026-11-29T00:00:00Z", latest: false },
  ],
} as Record<string, unknown[]>;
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

vi.mock("@/lib/results-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/results-api")>();
  return {
    ...actual,
    queryResults: vi.fn(async ({ request }: { request: ResultsQueryRequest }) => {
      queries.push(request);
      // Removed versions are outside every Results snapshot.
      if (["artifact:art_v1", "artifact:art_gone", "artifact:art_cleaned"].includes(request.anchor_key ?? "")) {
        throw new actual.ResultsApiError("results_anchor_not_in_view", 409);
      }
      return response(ITEMS);
    }),
    listResultVersions: vi.fn(async ({ artifactId }: { artifactId: string }) => {
      const rows = versions[artifactId];
      if (!rows) throw new actual.ResultsApiError("results_scope_unavailable", 404);
      return rows;
    }),
  };
});
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  const { ApiError } = await import("@/lib/api-client");
  return {
    ...actual,
    // The Files API tells only the owner that cleanup removed a process file (410 with its facts).
    fetchFileUsages: vi.fn(async (fileId: string) => {
      if (fileId === "art_cleaned") {
        throw new ApiError(410, "UNTRUSTED", {
          code: "file_cleaned_up",
          body: { detail: { error: { code: "file_cleaned_up", filename: "draft.html", cleaned_at: "2026-12-08T10:00:00+00:00", result_artifact_id: "art_v3", result_filename: "final.html" } } },
        });
      }
      throw new ApiError(404, "UNTRUSTED", { code: "file_not_found" });
    }),
  };
});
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
  DataTabFiles: ({ focusArtifactId, focusedMissing, missingBackAction }: {
    focusArtifactId?: string | null;
    focusedMissing?: {
      latestVersion: { number: number; onOpen: () => void } | null;
      cleaned?: { message: string; resultFile: { filename: string; onOpen: () => void } | null } | null;
    } | null;
    missingBackAction?: { label: string; onSelect: () => void } | null;
  }) => (
    <div
      data-testid="data-tab-files"
      data-focus={focusArtifactId ?? ""}
      data-missing={focusedMissing ? String(focusedMissing.latestVersion?.number ?? (focusedMissing.cleaned ? "cleaned" : "gone")) : ""}
      data-cleaned={focusedMissing?.cleaned?.message ?? ""}
      data-back={missingBackAction?.label ?? ""}
    >
      <button type="button" onClick={() => focusedMissing?.latestVersion?.onOpen()}>mock-open-latest</button>
      <button type="button" onClick={() => focusedMissing?.cleaned?.resultFile?.onOpen()}>mock-open-result</button>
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
import { listResultVersions } from "@/lib/results-api";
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

describe("a chat card naming a removed file version (critique D1)", () => {
  it("offers the file's latest version without opening it, and opens it in place on request", async () => {
    render(workbench());
    await screen.findByRole("button", { name: /门店结构\.csv/ });
    act(() => {
      requestCanvasDataFocus("art_v1", { entryPoint: "chat" });
    });
    const viewer = await screen.findByTestId("data-tab-files");
    await waitFor(() => expect(viewer).toHaveAttribute("data-missing", "3"));
    expect(listResultVersions).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "s_1", artifactId: "art_v1" }));
    // Nothing else opened by itself, and the way back to the chat stays.
    expect(viewer).toHaveAttribute("data-focus", "art_v1");
    expect(window.location.search).toContain("result=art_v1");
    expect(viewer).toHaveAttribute("data-back", "返回对话");

    const before = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: "mock-open-latest" }));
    await waitFor(() => expect(window.location.search).toContain("result=art_v3"));
    expect(window.history.length).toBe(before);
    expect(screen.getByTestId("data-tab-files")).toHaveAttribute("data-focus", "art_v3");
  });

  it("says the file is gone when no version of it remains", async () => {
    render(workbench());
    await screen.findByRole("button", { name: /门店结构\.csv/ });
    act(() => {
      requestCanvasDataFocus("art_gone", { entryPoint: "chat" });
    });
    const viewer = await screen.findByTestId("data-tab-files");
    await waitFor(() => expect(viewer).toHaveAttribute("data-missing", "gone"));
    expect(viewer).toHaveAttribute("data-focus", "art_gone");
    expect(viewer).toHaveAttribute("data-cleaned", "");
  });

  it("tells the owner a cleaned process file was removed and opens the Turn's final file on request", async () => {
    render(workbench());
    await screen.findByRole("button", { name: /门店结构\.csv/ });
    act(() => {
      requestCanvasDataFocus("art_cleaned", { entryPoint: "chat" });
    });
    const viewer = await screen.findByTestId("data-tab-files");
    await waitFor(() => expect(viewer).toHaveAttribute("data-missing", "cleaned"));
    expect(viewer).toHaveAttribute(
      "data-cleaned",
      "无法打开 draft.html：这是任务过程中的中间文件，已在任务结束 24 小时后清理。请打开这次任务的最终文件 final.html。",
    );
    fireEvent.click(screen.getByRole("button", { name: "mock-open-result" }));
    await waitFor(() => expect(window.location.search).toContain("result=art_v3"));
  });
});
