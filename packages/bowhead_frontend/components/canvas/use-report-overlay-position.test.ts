import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Editor } from "@tiptap/react";
import { useReportOverlayPosition } from "./use-report-overlay-position";

const rect = (top: number, bottom: number, left = 0, width = 800) =>
  ({ top, bottom, left, right: left + width, width, height: bottom - top, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

/** A scrolling results pane (100–700) holding a long report (shell 40–3000, x 200–1000). */
function reportEditor() {
  const scroller = document.body.appendChild(document.createElement("div"));
  scroller.style.overflowY = "auto";
  const shell = scroller.appendChild(document.createElement("div"));
  shell.className = "canvas-report-shell";
  const dom = shell.appendChild(document.createElement("div"));
  scroller.getBoundingClientRect = () => rect(100, 700, 150, 900);
  shell.getBoundingClientRect = () => rect(40, 3000, 200, 800);
  return { isDestroyed: false, view: { dom } } as unknown as Editor;
}

function bar(height: number) {
  const node = document.createElement("div");
  node.getBoundingClientRect = () => rect(0, height);
  return node;
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("useReportOverlayPosition", () => {
  it("docks the bottom bar above the visible bottom edge of the report, centered on it", () => {
    const editor = reportEditor();
    const { result } = renderHook(() => useReportOverlayPosition(editor, true, "bottom"));
    // jsdom viewport is 768 high; the pane clips the report at 700.
    expect(result.current.style).toMatchObject({ position: "fixed", left: 600, bottom: 768 - 700 + 12, transform: "translateX(-50%)" });
  });

  it("opens the center bar in the middle of the visible report and keeps its top edge when it shrinks", () => {
    const editor = reportEditor();
    const { result, rerender } = renderHook(({ open }) => useReportOverlayPosition(editor, open, "center"), {
      initialProps: { open: true },
    });
    // Visible report 100–700: center 400.
    expect(result.current.style).toMatchObject({ top: 400, transform: "translate(-50%, -50%)" });
    act(() => result.current.measureRef(bar(300)));
    expect(result.current.style).toMatchObject({ top: 250, transform: "translateX(-50%)" });
    // Choosing a paragraph removes a notice line; the top edge stays where the bar opened.
    act(() => result.current.measureRef(bar(276)));
    expect(result.current.style).toMatchObject({ top: 250 });

    // A new opening measures again.
    rerender({ open: false });
    rerender({ open: true });
    act(() => result.current.measureRef(bar(200)));
    expect(result.current.style).toMatchObject({ top: 300 });
  });
});
