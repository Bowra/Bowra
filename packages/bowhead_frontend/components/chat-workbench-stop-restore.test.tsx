/**
 * Stop puts the stopped question back in the composer with the references it carried, as a replay restore does
 * (116, 1.8.35: 「按批注修改」 came back without its comment batch, so a resend asked for nothing).
 */

import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const canvasState = {
  sections: [] as unknown[],
  pyCells: [] as unknown[],
  sessionId: "s_1" as string | null,
  canvasId: "cv_1" as string | null,
  title: null as string | null,
  streamingSectionIds: new Set<string>(),
  bufferedLeadSectionIds: new Set<string>(),
  turnPatched: null,
};

vi.mock("@/lib/canvas-store", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  subscribeCanvas: () => () => {},
  getCanvasSnapshot: () => canvasState,
  selectReportSurfaceSections: () => canvasState.sections,
  selectVisibleSections: () => canvasState.sections,
}));
vi.mock("@/lib/use-media-query", () => ({ useMediaQuery: () => true }));
vi.mock("@/lib/use-results-capabilities", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useResultsCapabilities: () => ({
    workspace: false,
    completeList: false,
    scaleNav: false,
    resolved: true,
    error: null,
  }),
}));
vi.mock("./canvas/data-tab-files", () => ({
  DataTabFiles: () => <div data-testid="data-tab-files" />,
  useArtifactItems: () => ({ items: [], error: null, loading: false, retry: vi.fn() }),
}));
vi.mock("./canvas/report-view", async () => {
  const { forwardRef } = await import("react");
  return {
    ReportView: forwardRef(function MockReportView() {
      return <div data-testid="report-view" />;
    }),
  };
});

import { renderIntl } from "@/__tests__/intl-render";

import { ChatWorkbench } from "./chat-workbench";

const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const BATCH_REF = {
  fileId: "art_deck",
  filename: "季度复盘-v2.pptx",
  size: 100,
  mime: PPTX,
  referenceKind: "result" as const,
  presentationSelection: {
    version: 3 as const,
    artifactId: "art_deck",
    comments: [{ n: 1, slideIndex: 1, slideId: 256, anchor: "element" as const, elementKey: "256:2", elementName: "标题", elementKind: "text" as const, note: "标题加上年份" }],
  },
};

function runningRunner() {
  return {
    turnId: "t_1",
    executionGeneration: 1,
    sessionId: "s_1",
    started: true,
    running: true,
    user: "按批注修改",
    userAttachments: [BATCH_REF],
    messages: [{ role: "user", content: "按批注修改" }],
    traceSteps: [],
    citations: [],
    steerAcks: [],
    artifacts: [],
    status: "running",
  };
}

beforeEach(() => {
  const store = new Map<string, string>();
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
      matches: true,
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

/** The composer's own chips (the transcript shows the sent message's chip too). */
function composerChips(container: HTMLElement): string {
  return container.querySelector(".v2-composer-attachments")?.textContent ?? "";
}

describe("ChatWorkbench Stop", () => {
  it("puts the question back with the comment batch it carried", async () => {
    const onCancel = vi.fn(async () => true);
    const { container } = renderIntl(
      <ChatWorkbench runner={runningRunner() as never} onSend={vi.fn()} onCancel={onCancel} readOnly={false} />,
    );
    const stop = container.querySelector<HTMLButtonElement>("button.v2-send-btn--cancel");
    expect(stop).not.toBeNull();
    fireEvent.click(stop!);
    await waitFor(() => expect(container.querySelector("textarea")?.value).toBe("按批注修改"));
    // Mutation: restore only the text → the batch's chip is not back in the composer.
    await waitFor(() => expect(composerChips(container)).toContain("季度复盘-v2.pptx"));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("restores nothing when the Stop was not accepted", async () => {
    const { container } = renderIntl(
      <ChatWorkbench runner={runningRunner() as never} onSend={vi.fn()} onCancel={vi.fn(async () => false)} readOnly={false} />,
    );
    fireEvent.click(container.querySelector<HTMLButtonElement>("button.v2-send-btn--cancel")!);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(container.querySelector("textarea")?.value ?? "").toBe("");
    expect(composerChips(container)).not.toContain("季度复盘-v2.pptx");
  });
});
