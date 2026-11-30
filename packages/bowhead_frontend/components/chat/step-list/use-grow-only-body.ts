"use client";

/**
 * The running card's body only grows during a Turn, up to its CSS `max-height` (2026-11-29 dogfood, user decision).
 *
 * The body lists what the agents do, so its rows come and go: a step adds a line, a helper that hands back its
 * result folds into one line, Lead's delivery check adds a row and drops it again. On 116 (1.7.96) one Turn's card
 * went 109 → 257 → 157 → 210 px, and the check row came and went three times in 0.1 s. Everything below the card
 * moved with it, including the answer being written.
 *
 * - The body keeps the tallest height it has had (its floor): fewer rows leave space at the bottom instead of
 *   shrinking the card. More rows grow it, until the CSS `max-height`.
 * - Past that cap the body is clipped at the top: the newest rows stay in view and `data-clipped` lets CSS fade the
 *   top edge. The expanded trace shows every row.
 * - The floor starts again for a new Turn and when the reader picks another style (`resetKey`); the card stays
 *   mounted between Turns. When the Turn ends the card gives way to the summary row, the one shrink left.
 */
import { useLayoutEffect, useRef } from "react";

/** The body's next floor: never lower than before, never above the cap. */
export function nextBodyFloor(floor: number, natural: number, cap: number): number {
  const bounded = Number.isFinite(cap) ? Math.min(natural, cap) : natural;
  return Math.max(floor, bounded);
}

export function useGrowOnlyBody<Outer extends HTMLElement, Inner extends HTMLElement>(resetKey: string) {
  const outerRef = useRef<Outer | null>(null);
  const innerRef = useRef<Inner | null>(null);

  useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    let floor = 0;
    outer.style.minHeight = "";
    const apply = () => {
      const css = window.getComputedStyle(outer);
      // `box-sizing: border-box` (global reset): the body's heights include its padding.
      const padding = (parseFloat(css.paddingTop) || 0) + (parseFloat(css.paddingBottom) || 0);
      const natural = inner.offsetHeight + padding;
      // `none` parses as NaN: no cap.
      floor = nextBodyFloor(floor, natural, parseFloat(css.maxHeight));
      outer.style.minHeight = `${floor}px`;
      const clipped = natural > floor + 0.5;
      if (clipped) outer.setAttribute("data-clipped", "");
      else outer.removeAttribute("data-clipped");
      // Clip at the top, never at the bottom: the newest rows are last.
      outer.scrollTop = clipped ? outer.scrollHeight : 0;
    };
    apply();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(apply);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [resetKey]);

  return { outerRef, innerRef };
}
