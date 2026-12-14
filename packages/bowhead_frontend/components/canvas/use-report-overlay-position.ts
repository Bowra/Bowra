/**
 * useReportOverlayPosition: fixed placement for the report's AI rewrite overlays (feedback-0713 #8).
 *
 * Background: floating-ui anchored the instruction bar to the block and the result bar to the rewritten
 * text, and flip() moved them above or below paragraphs, so one operation showed its dialogs in
 * alternating places. Both overlays therefore use fixed positions computed from the visible part of the
 * report (.canvas-report-shell, clipped by its scroll containers and the viewport), never from the text.
 * Without a report container they fall back to the viewport.
 *
 * - "center": the block instruction bar opens centered in that area. Its top edge then stays where it
 *   opened, so content that changes the bar's height (choosing a paragraph removes the "choose a
 *   paragraph" notice) no longer moves the whole bar.
 * - "bottom": the rewrite progress, result and error bar docks at the bottom of that area. Centered,
 *   it covered the middle of the report, which is usually where the passage under review is.
 */

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, RefCallback } from "react";
import type { Editor } from "@tiptap/react";

export type ReportOverlayPlacement = "center" | "bottom";

/** Space between the docked bar and the bottom edge of the visible report. */
const BOTTOM_GAP = 12;
/** A pinned bar's top edge stays at least this far inside the viewport. */
const MIN_TOP = 8;

type VisibleArea = { x: number; top: number; bottom: number; bottomInset: number };

/** The report container's visible part: clipped by every scrolling or clipping ancestor and by the viewport. */
function visibleReportArea(shell: Element): VisibleArea {
  const rect = shell.getBoundingClientRect();
  let top = Math.max(rect.top, 0);
  let bottom = Math.min(rect.bottom, window.innerHeight);
  for (let node = shell.parentElement; node && node !== document.body; node = node.parentElement) {
    if (getComputedStyle(node).overflowY === "visible") continue;
    const clip = node.getBoundingClientRect();
    top = Math.max(top, clip.top);
    bottom = Math.min(bottom, clip.bottom);
  }
  bottom = Math.max(top, bottom);
  return { x: rect.left + rect.width / 2, top, bottom, bottomInset: window.innerHeight - bottom };
}

export function useReportOverlayPosition(
  editor: Editor | null,
  open: boolean,
  placement: ReportOverlayPlacement,
): { style: CSSProperties; measureRef: RefCallback<HTMLElement> } {
  const [area, setArea] = useState<VisibleArea | null>(null);
  // "center" only: the bar's height when it first rendered; fixes its top edge while it stays open.
  const [openingHeight, setOpeningHeight] = useState<number | null>(null);
  // Callers pass inline ref callbacks that run on every render; measure (and force layout) once per opening.
  const measuredRef = useRef(false);

  const recompute = useCallback(() => {
    let shell: Element | null = null;
    if (editor && !editor.isDestroyed) {
      try {
        shell = editor.view.dom.closest(".canvas-report-shell");
      } catch {
        // editor.view may throw while unmounted/destroyed; fall back to the viewport
      }
    }
    setArea(shell ? visibleReportArea(shell) : null);
  }, [editor]);

  useEffect(() => {
    if (!open) {
      measuredRef.current = false;
      setOpeningHeight(null);
      return;
    }
    recompute();
    window.addEventListener("resize", recompute);
    // Capture scroll events from inner scroll containers (the report area itself scrolls)
    window.addEventListener("scroll", recompute, true);
    return () => {
      window.removeEventListener("resize", recompute);
      window.removeEventListener("scroll", recompute, true);
    };
  }, [open, recompute]);

  const measureRef = useCallback<RefCallback<HTMLElement>>(
    (node) => {
      if (!node || placement !== "center" || measuredRef.current) return;
      const height = node.getBoundingClientRect().height;
      if (height <= 0) return;
      measuredRef.current = true;
      setOpeningHeight(height);
    },
    [placement],
  );

  let style: CSSProperties;
  if (placement === "bottom") {
    style = {
      position: "fixed",
      left: area ? area.x : "50%",
      bottom: (area ? area.bottomInset : 0) + BOTTOM_GAP,
      transform: "translateX(-50%)",
    };
  } else {
    const centerY = area ? area.top + (area.bottom - area.top) / 2 : null;
    style =
      openingHeight === null
        ? {
            position: "fixed",
            left: area ? area.x : "50%",
            top: centerY ?? "50%",
            transform: "translate(-50%, -50%)",
          }
        : {
            position: "fixed",
            left: area ? area.x : "50%",
            top: Math.max(MIN_TOP, (centerY ?? window.innerHeight / 2) - openingHeight / 2),
            transform: "translateX(-50%)",
          };
  }
  return { style, measureRef };
}
