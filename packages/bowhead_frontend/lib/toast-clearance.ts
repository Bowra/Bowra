"use client";

import { useEffect } from "react";

/**
 * The bottom edge (viewport px) of a row of controls that sits where toasts appear. The toast stack starts below it
 * (styles/ui-refresh.css) so a toast never covers those controls; without it the stack starts under the top bar.
 */
export const TOAST_CLEARANCE_VAR = "--toast-top-clearance";

/**
 * Publishes `element`'s bottom edge as {@link TOAST_CLEARANCE_VAR} while it is laid out, and clears it when the
 * element is hidden (no height), unmounts or is replaced. It follows size changes, window resizes and scrolling.
 */
export function useToastClearance(element: HTMLElement | null): void {
  useEffect(() => {
    if (!element) return;
    const root = document.documentElement;
    let frame = 0;
    const publish = () => {
      frame = 0;
      const rect = element.getBoundingClientRect();
      if (rect.height > 0) root.style.setProperty(TOAST_CLEARANCE_VAR, `${Math.ceil(rect.bottom)}px`);
      else root.style.removeProperty(TOAST_CLEARANCE_VAR);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(publish);
    };
    publish();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(element);
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, { capture: true });
      root.style.removeProperty(TOAST_CLEARANCE_VAR);
    };
  }, [element]);
}
