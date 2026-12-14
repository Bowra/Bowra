"use client";

import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

/** Maximum composer-toolbar overlay-menu height (models, planning mode), in px; shrink further when less space is available. */
export const COMPOSER_MENU_MAX_HEIGHT = 320;

/**
 * After composer overlays (toolbar menus, including Add) close, the trigger may be disabled (sending, read-only)
 * or unmounted with the toolbar, dropping focus to body. Fall back in order: caller-specified element → composer
 * input (textarea or reference editor) / status row / explicitly marked fallback → composer root.
 */
export function composerFocusFallbackTarget(
  composerRoot: Element | null,
  ...preferred: Array<HTMLElement | null | undefined>
): HTMLElement | null {
  // Query the input on its own: one selector list returns the first match in document order, and the
  // attachment row's screen-reader status sits before the input once a file is attached.
  const fallback =
    composerRoot?.querySelector<HTMLElement>("textarea, [contenteditable]") ??
    composerRoot?.querySelector<HTMLElement>('[role="status"], [data-composer-focus-fallback]') ??
    null;
  return (
    [...preferred.filter((candidate) => candidate !== composerRoot), fallback, composerRoot].find(
      (candidate): candidate is HTMLElement =>
        candidate instanceof HTMLElement &&
        candidate.isConnected &&
        !candidate.matches(":disabled, [inert], [aria-hidden='true']"),
    ) ?? null
  );
}

export function focusComposerFallback(
  composerRoot: Element | null,
  ...preferred: Array<HTMLElement | null | undefined>
): void {
  composerFocusFallbackTarget(composerRoot, ...preferred)?.focus();
}

/**
 * Puts the cursor in the composer and keeps it there while the page settles. After a client navigation the App
 * Router focuses the new page's first element (`<main>` here) once the segment commits, which can come after the
 * composer has taken focus. While `ms` lasts, focus that lands on the page or that container goes back to the
 * composer; a control the person moved to keeps it, and their first key or pointer press ends the hold. Returns
 * the function that ends it early (an effect's cleanup).
 */
export function holdComposerFocus(target: () => HTMLElement | null, ms = 1500): () => void {
  let done = false;
  const frames = new Set<number>();
  const settled = () => {
    const active = document.activeElement;
    return !active || active === document.body || (active instanceof HTMLElement && active.matches("main"));
  };
  const place = () => {
    const frame = requestAnimationFrame(() => {
      frames.delete(frame);
      if (!done && settled()) target()?.focus();
    });
    frames.add(frame);
  };
  const stop = () => {
    done = true;
    frames.forEach((frame) => cancelAnimationFrame(frame));
    clearTimeout(timer);
    document.removeEventListener("focusin", place, true);
    document.removeEventListener("focusout", place, true);
    window.removeEventListener("pointerdown", stop, true);
    window.removeEventListener("keydown", stop, true);
  };
  const timer = setTimeout(stop, ms);
  document.addEventListener("focusin", place, true);
  document.addEventListener("focusout", place, true);
  window.addEventListener("pointerdown", stop, true);
  window.addEventListener("keydown", stop, true);
  place();
  return stop;
}

/**
 * `returnFocusFallback` for `useMenu`. Record the composer root after every commit: when menu and toolbar
 * unmount, the ref is already cleared, but we still need to know which composer to return to.
 */
export function useComposerFocusFallback(
  anchorRef: RefObject<HTMLElement | null>,
  fallbackFocusRef?: RefObject<HTMLElement | null>,
): () => HTMLElement | null {
  const rootRef = useRef<Element | null>(null);
  useLayoutEffect(() => {
    rootRef.current = anchorRef.current?.closest("[data-composer-surface]") ?? null;
  });
  return useCallback(
    () => composerFocusFallbackTarget(rootRef.current, fallbackFocusRef?.current),
    [fallbackFocusRef],
  );
}
