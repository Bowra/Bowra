"use client";

/**
 * Global Toast data layer (module subscription, rendered by ToastContainer).
 *
 * Duration (docs/design/组件统一-技术设计.md “动效”):
 * - Default disappears after 4 seconds;
 * - With a button (Undo, Retry) or a link, at least 8 seconds;
 * - Errors (kind: "error") never auto-dismiss; users close manually;
 * - While `progress` is set (a running task), never auto-dismiss;
 * - `durationMs <= 0` is persistent; pause timers on hover or focus inside Toast (pause/resume).
 *
 * Persistent errors must not stack indefinitely: identical visible error text merges with count (only plain errors:
 * not with buttons, a link, a description, progress, diagnostics, a task or `onDismiss`, whose content and individual
 * callbacks must survive); at most `MAX_ERROR_TOASTS` visible errors, dismissing oldest on overflow. Task toasts
 * (`task: true`) are not counted and never evicted, so a failed task keeps its Retry. Other kinds neither merge nor have
 * a limit.
 *
 * A background task the user started drives one toast by id (audit README §7 “Global toast”, spike C17):
 * `toast({ task: true, progress: "indeterminate", … })` on start, then `updateToast(id, …)` on completion or failure.
 * The update keeps the same id, React key and DOM node, so only changed lines are announced; progress is a decorative
 * bar and never changes announced text.
 */

import { useEffect, useState, type MouseEvent, type ReactNode } from "react";

import type { ErrorSurface } from "@/lib/error-presentation";

export type ToastKind = "info" | "warning" | "error" | "success";

export interface ToastAction {
  label: string;
  onAction: () => void | Promise<void>;
}

export interface ToastLink {
  label: string;
  /** Internal, unprefixed route (`/reports/`) or an absolute URL. */
  href: string;
  /** Opens in a new tab. Defaults to true for anything that is not an internal route (as `ButtonLink`). */
  external?: boolean;
  /**
   * Runs on click, with the click event, before the toast closes; the toast then closes without `onDismiss`. Call
   * `event.preventDefault()` to cancel the navigation and open something in place instead (the export history drawer
   * on the page that started the export).
   */
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
}

/** A failure whose diagnostics can be copied, rendered in the button row outside the title and description. */
export interface ToastDiagnostics {
  error: unknown;
  surface: ErrorSurface;
}

/** A percentage (0–100) or an unknown total. */
export type ToastProgress = number | "indeterminate";

export interface Toast {
  id: string;
  kind: ToastKind;
  /** The title line (announced). */
  text: ReactNode;
  /** A second announced line: what happened, the file, the reason. */
  description?: ReactNode;
  durationMs?: number;
  action?: ToastAction;
  /** Extra buttons. With `action`, at most `MAX_TOAST_BUTTONS` render in total, `action` first. */
  actions?: ToastAction[];
  /** One link (Download, Open export history). Clicking it closes the toast without `onDismiss`. */
  link?: ToastLink;
  /** A decorative 4 px bar. While set, the toast never auto-dismisses. Never put the percentage in the text. */
  progress?: ToastProgress;
  /** Replaces the state marker (decorative): a 16 px glyph or a node up to 20 px (an export's format badge). */
  icon?: ReactNode;
  diagnostics?: ToastDiagnostics;
  /**
   * A background task the user started: never merged, never counted or evicted by the error limit, and its buttons do
   * not close it (the task owner updates the toast, for example Retry restarts the task).
   */
  task?: boolean;
  /**
   * Called on Toast dismissal without successful action (timeout/manual close). Deferred-commit operations
   * (hide first, actually delete after Undo window) commit here, persisting exactly when Undo disappears.
   */
  onDismiss?: () => void;
  /** Number of identical merged errors (present only when ≥ 2). Written only by this module. */
  count?: number;
  /**
   * Undo Toast (behavior batch B, Menus Spec §5): completed undoable operation. Rendered as
   * Deleted “name” Undo, without status marker. These Toasts also carry `action` (Undo).
   */
  undo?: boolean;
}

export type ToastInput = Omit<Toast, "id" | "count">;
/** Fields to replace; a field passed as `undefined` is removed. */
export type ToastPatch = Partial<ToastInput>;

export const DEFAULT_TOAST_DURATION_MS = 4000;
export const ACTION_TOAST_MIN_DURATION_MS = 8000;
/** Maximum concurrently displayed error Toasts (task toasts are not counted). */
export const MAX_ERROR_TOASTS = 3;
/** Maximum buttons on one Toast, `action` included. */
export const MAX_TOAST_BUTTONS = 2;

/** Resolve actual duration from rules; 0 means no automatic dismissal. */
export function resolveToastDuration(
  input: Pick<Toast, "kind" | "durationMs" | "action" | "actions" | "link" | "progress">,
): number {
  if (input.kind === "error" || input.progress != null) return 0;
  const requested = input.durationMs ?? DEFAULT_TOAST_DURATION_MS;
  if (requested <= 0) return 0;
  return input.action || input.actions?.length || input.link
    ? Math.max(requested, ACTION_TOAST_MIN_DURATION_MS)
    : requested;
}

/** The buttons a Toast renders: `action` first, then `actions`, at most `MAX_TOAST_BUTTONS`. */
export function toastButtons(input: Pick<Toast, "action" | "actions">): ToastAction[] {
  const buttons = input.action ? [input.action, ...(input.actions ?? [])] : (input.actions ?? []);
  return buttons.slice(0, MAX_TOAST_BUTTONS);
}

/**
 * Whether the Toast uses any field beyond the single-line form (`text` with optional `action`, `undo` or `count`).
 * Single-line Toasts keep their original markup.
 */
export function isRichToast(input: ToastInput): boolean {
  return (
    hasContent(input.description) ||
    Boolean(input.actions?.length) ||
    Boolean(input.link) ||
    input.progress != null ||
    hasContent(input.icon) ||
    Boolean(input.diagnostics) ||
    Boolean(input.task)
  );
}

type Listener = (toasts: Toast[]) => void;

const _toasts: Toast[] = [];
const _listeners: Set<Listener> = new Set();
let _seq = 0;
const _timers = new Map<
  string,
  {
    handle: number | null;
    remainingMs: number;
    startedAt: number;
  }
>();
/** The duration each caller asked for, re-resolved when `updateToast` changes the fields that affect it. */
const _requested = new Map<string, number | undefined>();
/** Toasts paused by hover, focus or a running button: a timer restarted by `updateToast` waits for `resumeToast`. */
const _held = new Set<string>();

function _notify(): void {
  // Snapshot avoids mutation during iteration (autodismiss timer may fire mid-render).
  const snapshot = _toasts.slice();
  for (const l of _listeners) {
    try { l(snapshot); } catch { /* noop */ }
  }
}

function _mkId(): string {
  _seq += 1;
  // Date.now()+counter — stable across React strict-mode double-render.
  return `t_${Date.now()}_${_seq}`;
}

function hasContent(node: ReactNode): boolean {
  return node !== undefined && node !== null && node !== false && node !== "";
}

function mergeableError(input: ToastInput): input is ToastInput & { text: string | number } {
  return (
    input.kind === "error" &&
    !input.action &&
    !input.actions?.length &&
    !input.link &&
    !hasContent(input.description) &&
    input.progress == null &&
    !input.diagnostics &&
    !input.task &&
    !input.onDismiss &&
    (typeof input.text === "string" || typeof input.text === "number")
  );
}

function countsTowardErrorLimit(item: Toast): boolean {
  return item.kind === "error" && !item.task;
}

/**
 * Dismiss the oldest counted errors above `MAX_ERROR_TOASTS` (evicted Toasts still invoke onDismiss normally).
 * `keepId` is never evicted: an update that just turned it into an error is the newest failure. True when any was evicted.
 */
function enforceErrorLimit(keepId: string): boolean {
  const counted = _toasts.filter(countsTowardErrorLimit);
  const overflow = counted.length - MAX_ERROR_TOASTS;
  if (overflow <= 0) return false;
  for (const dropped of counted.filter((item) => item.id !== keepId).slice(0, overflow)) dismissToast(dropped.id);
  return true;
}

/** (Re)start the auto-dismiss countdown; 0 clears it. A held Toast starts counting when it is resumed. */
function startToastTimer(id: string, durationMs: number): void {
  clearToastTimer(id);
  if (typeof window === "undefined" || durationMs <= 0) return;
  _timers.set(id, { handle: null, remainingMs: durationMs, startedAt: 0 });
  if (!_held.has(id)) scheduleToast(id);
}

/** Push a toast. Returns its id (so caller may update or dismiss it). */
export function toast(input: ToastInput): string {
  if (mergeableError(input)) {
    const index = _toasts.findIndex(
      (existing) => mergeableError(existing) && existing.text === input.text,
    );
    if (index >= 0) {
      const existing = _toasts[index];
      _toasts[index] = { ...existing, count: (existing.count ?? 1) + 1 };
      _notify();
      return existing.id;
    }
  }
  const id = _mkId();
  _requested.set(id, input.durationMs);
  const t: Toast = { ...input, id, durationMs: resolveToastDuration(input) };
  _toasts.push(t);
  // Eviction notifies once per removed Toast, the new one included.
  if (countsTowardErrorLimit(t) && enforceErrorLimit(id)) return id;
  _notify();
  startToastTimer(id, t.durationMs ?? 0);
  return id;
}

/**
 * Change a Toast in place: the same id, React key and DOM node, so only changed lines are announced (a `kind` change to
 * or from "error" moves it between the live regions). The duration is re-resolved from the requested one; when the
 * resolved duration or the kind changes, the countdown restarts (a running task that finishes starts its normal
 * countdown; a failure stays). Turning a Toast into a counted error applies the error limit to older errors.
 * Returns false when the Toast is gone (closed, expired or evicted).
 */
export function updateToast(id: string, patch: ToastPatch): boolean {
  const index = _toasts.findIndex((t) => t.id === id);
  if (index < 0) return false;
  const previous = _toasts[index];
  if ("durationMs" in patch) _requested.set(id, patch.durationMs);
  const merged: Toast = { ...previous, ...patch, id, count: previous.count };
  const next: Toast = {
    ...merged,
    durationMs: resolveToastDuration({ ...merged, durationMs: _requested.get(id) }),
  };
  _toasts[index] = next;
  _notify();
  if (countsTowardErrorLimit(next) && !countsTowardErrorLimit(previous)) enforceErrorLimit(id);
  if (next.durationMs !== previous.durationMs || next.kind !== previous.kind) {
    startToastTimer(id, next.durationMs ?? 0);
  }
  return true;
}

/** Kind/text-only notifications, for components accepting `(kind, text)` callbacks. */
export type NotifyFn = (kind: ToastKind, text: ReactNode) => void;

export const notify: NotifyFn = (kind, text) => {
  toast({ kind, text });
};

/**
 * Remove a toast by id (no-op if already removed). `reason: "action"` means the
 * toast's action completed, so `onDismiss` is not called.
 */
export function dismissToast(
  id: string,
  reason: "dismiss" | "action" = "dismiss",
): void {
  clearToastTimer(id);
  const i = _toasts.findIndex((t) => t.id === id);
  if (i < 0) return;
  const [removed] = _toasts.splice(i, 1);
  _requested.delete(id);
  _held.delete(id);
  _notify();
  if (reason !== "action") {
    try { removed.onDismiss?.(); } catch { /* noop */ }
  }
}

export function pauseToast(id: string): void {
  if (_toasts.some((t) => t.id === id)) _held.add(id);
  const timer = _timers.get(id);
  if (!timer || timer.handle === null) return;
  window.clearTimeout(timer.handle);
  timer.handle = null;
  timer.remainingMs = Math.max(
    0,
    timer.remainingMs - (Date.now() - timer.startedAt),
  );
}

export function resumeToast(id: string): void {
  _held.delete(id);
  const timer = _timers.get(id);
  if (!timer || timer.handle !== null) return;
  if (timer.remainingMs <= 0) {
    dismissToast(id);
    return;
  }
  scheduleToast(id);
}

/** Clear all toasts without running `onDismiss` (used by tests). */
export function _clearAllToasts(): void {
  for (const id of [..._timers.keys()]) clearToastTimer(id);
  _toasts.length = 0;
  _requested.clear();
  _held.clear();
  _notify();
}

/** Subscribe React component to the toast store. */
export function useToasts(): Toast[] {
  const [items, setItems] = useState<Toast[]>(() => _toasts.slice());
  useEffect(() => {
    const cb: Listener = (snapshot) => setItems(snapshot);
    _listeners.add(cb);
    // initial sync — toasts pushed before mount must show
    setItems(_toasts.slice());
    return () => {
      _listeners.delete(cb);
    };
  }, []);
  return items;
}

function scheduleToast(id: string): void {
  const timer = _timers.get(id);
  if (!timer || timer.handle !== null) return;
  timer.startedAt = Date.now();
  timer.handle = window.setTimeout(
    () => dismissToast(id),
    timer.remainingMs,
  );
}

function clearToastTimer(id: string): void {
  const timer = _timers.get(id);
  if (!timer) return;
  if (timer.handle !== null) window.clearTimeout(timer.handle);
  _timers.delete(id);
}
