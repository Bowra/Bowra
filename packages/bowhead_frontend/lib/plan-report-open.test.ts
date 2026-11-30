/**
 * 116, 1.7.97: a completed plan card's 查看报告 reloaded the report but left a closed Results pane closed, so the
 * click looked like it did nothing.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
vi.mock("@/lib/api", () => ({
  fetchCanvasBySession: vi.fn(async () => {
    calls.push("fetch");
    return { canvas: { id: "cv_1", sessionId: "s_1", title: "季度报告" }, sections: [{ id: "sec_1" }] };
  }),
}));
vi.mock("@/lib/canvas-store", () => ({
  hydrateCanvas: vi.fn(() => {
    calls.push("hydrate");
  }),
}));

import { CANVAS_OPEN_RESULT_EVENT, type CanvasOpenResultDetail } from "@/lib/canvas-workspace-focus";

import { openPlanReport } from "./plan-report-open";

afterEach(() => {
  calls.length = 0;
});

describe("openPlanReport", () => {
  it("opens the loaded report in Results", async () => {
    const opened: CanvasOpenResultDetail[] = [];
    const listener = (event: Event) => {
      calls.push("open");
      opened.push((event as CustomEvent<CanvasOpenResultDetail>).detail);
    };
    window.addEventListener(CANVAS_OPEN_RESULT_EVENT, listener);
    try {
      await openPlanReport("s_1");
    } finally {
      window.removeEventListener(CANVAS_OPEN_RESULT_EVENT, listener);
    }
    expect(calls).toEqual(["fetch", "hydrate", "open"]);
    expect(opened).toEqual([{ target: { type: "report" }, entryPoint: "chat" }]);
  });

  it("opens nothing when the report cannot be loaded, and lets the caller report it", async () => {
    const { fetchCanvasBySession } = await import("@/lib/api");
    vi.mocked(fetchCanvasBySession).mockRejectedValueOnce(new Error("HTTP 503"));
    const listener = vi.fn();
    window.addEventListener(CANVAS_OPEN_RESULT_EVENT, listener);
    try {
      await expect(openPlanReport("s_1")).rejects.toThrow("HTTP 503");
    } finally {
      window.removeEventListener(CANVAS_OPEN_RESULT_EVENT, listener);
    }
    expect(listener).not.toHaveBeenCalled();
  });
});
