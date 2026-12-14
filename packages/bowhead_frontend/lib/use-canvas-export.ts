/**
 * Canvas export as a background task (WP1 design D5; audit README §7 "Global toast"; spike C17).
 *
 * One task per canvas lives in a module-level registry, outside the page that started it: it starts the job, polls it
 * and drives one global toast by id, so the export keeps running and reports its result after the user leaves the
 * page. Starting again for the same canvas restarts its task and updates the same toast instead of adding one.
 *
 * Toast states (spike C17 findings, branch table):
 * - running: info, format icon, `running_title` / `running_sub`, indeterminate progress (never auto-dismisses);
 * - done: success, `ready_title`, "file · size" (+ `legacy_notice`), Download link; a legacy contract adds Regenerate;
 * - failed job: error, `failed_title`, the job's reason (`exportJobFailureText`) or `failed_generic`, Retry; a PPTX with a template adds
 *   "retry with default theme";
 * - failed to start: as failed, with `exportStartErrorInfo` copy, Retry only when retryable, and copyable diagnostics;
 * - timed out (polling gives up after ~60 s; the job may still finish): warning, `timeout_title` / `timeout_sub`, and
 *   a link back to the page that started the export with `?exports=<canvasId>`, which opens its export history; on
 *   that page itself the link opens the history in place.
 *
 * Closing the toast stops following the export; the job keeps running on the server and stays in export history.
 *
 * Copy comes from the `export_ui` translator captured from the component that started the export, which stays usable
 * after that component unmounts. `useCanvasExport()` keeps the page API (state, busy, start, retry,
 * retryWithDefaultTheme, dismiss) as a subscriber of the registry.
 */

"use client";

import { createElement, useCallback, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import {
  exportJobDownloadUrl,
  fetchExportJob,
  fetchExportJobV2,
  startExportJob,
  startExportJobV2,
  type CanvasExportFmt,
  type ExportJobDTO,
  type StartExportJobV2Input,
} from "@/lib/api";
import {
  ExportTaskIcon,
  exportJobFailureText,
  exportReadyDescription,
  exportStartErrorInfo,
  openExportHistoryHere,
} from "@/components/canvas/export-ui";
import { shouldHandleAppLinkClick } from "@/lib/navigation-click";
import { exportHistoryHref, exportOriginRoute } from "@/lib/report-share";
import { dismissToast, toast, updateToast, type ToastAction, type ToastPatch } from "@/lib/use-toast";
import { randomUuid } from "./random-id";

export type ExportFmt = CanvasExportFmt;

export interface ExportState {
  job: ExportJobDTO | null;
  /** Poll timeout (job may still run in background): guide users to recover it in drawer. */
  timedOut: boolean;
  /** Start failure (HTTP error, no job): raw failure object; UI explains status in localized copy, with status code only in "复制诊断". */
  startError: unknown;
  /** Arguments of latest start (Retry / retry with default theme after failure). */
  lastArgs: {
    canvasId: string;
    fmt: ExportFmt;
    opts?: Parameters<typeof startExportJob>[2];
    v2Request?: StartExportJobV2Input;
    idempotencyKey?: string;
  } | null;
}

/** An `export_ui` translator (next-intl's `useTranslations("export_ui")` or an equivalent `createTranslator`). */
export type ExportTranslator = (key: string, values?: Record<string, string | number>) => string;

type ExportArgs = NonNullable<ExportState["lastArgs"]>;

interface ExportTask {
  canvasId: string;
  state: ExportState;
  /** Bumped by every start and by stopping, so an older run stops at its next step. */
  generation: number;
  toastId: string | null;
  translate: ExportTranslator;
  /** Unprefixed route (path and query) of the page that started the export, for the export history link. */
  originRoute: string;
}

export const EXPORT_POLL_INTERVAL_MS = 800;
export const EXPORT_POLL_MAX = 75; // ~60s

const EMPTY_STATE: ExportState = { job: null, timedOut: false, startError: null, lastArgs: null };

const tasks = new Map<string, ExportTask>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setTaskState(task: ExportTask, patch: Partial<ExportState>): void {
  task.state = { ...task.state, ...patch };
  emit();
}

/** The current export state of a canvas (empty when nothing is followed). */
export function canvasExportState(canvasId: string | null | undefined): ExportState {
  return (canvasId ? tasks.get(canvasId)?.state : undefined) ?? EMPTY_STATE;
}

function isCurrent(task: ExportTask, generation: number): boolean {
  return tasks.get(task.canvasId) === task && task.generation === generation;
}

/** Stop following a canvas export (closing its toast, a download, `dismiss`); the server job is not cancelled. */
function forgetTask(task: ExportTask): void {
  task.generation += 1;
  task.toastId = null;
  if (tasks.get(task.canvasId) === task) {
    tasks.delete(task.canvasId);
    emit();
  }
}

function isTerminal(job: ExportJobDTO): boolean {
  return job.status === "done" || job.status === "failed" || job.status === "canceled";
}

/**
 * Start (or restart) the export of a canvas. Resolves when this run reaches a result, times out or is superseded.
 * `context` carries the starting page's translator and route; a retry reuses the task's own.
 */
export async function startCanvasExport(
  args: Omit<ExportArgs, "idempotencyKey"> & { idempotencyKey?: string },
  context?: { translate: ExportTranslator; originRoute?: string },
): Promise<void> {
  let task = tasks.get(args.canvasId);
  if (!task) {
    if (!context) return;
    task = {
      canvasId: args.canvasId,
      state: EMPTY_STATE,
      generation: 0,
      toastId: null,
      translate: context.translate,
      originRoute: context.originRoute ?? currentOriginRoute(),
    };
    tasks.set(args.canvasId, task);
  } else if (context) {
    task.translate = context.translate;
    task.originRoute = context.originRoute ?? currentOriginRoute();
  }
  const generation = ++task.generation;
  const idempotencyKey = args.v2Request ? args.idempotencyKey ?? newExportIdempotencyKey() : undefined;
  setTaskState(task, {
    job: null,
    timedOut: false,
    startError: null,
    lastArgs: { canvasId: args.canvasId, fmt: args.fmt, opts: args.opts, v2Request: args.v2Request, idempotencyKey },
  });
  showTaskToast(task);

  let job: ExportJobDTO;
  try {
    job = args.v2Request
      ? await startExportJobV2(args.canvasId, args.v2Request, idempotencyKey as string)
      : await startExportJob(args.canvasId, args.fmt, args.opts);
  } catch (error) {
    if (!isCurrent(task, generation)) return;
    setTaskState(task, { startError: error ?? new Error("start export failed") });
    showTaskToast(task);
    return;
  }
  if (!isCurrent(task, generation)) return;
  setTaskState(task, { job });
  if (isTerminal(job)) {
    showTaskToast(task);
    return;
  }

  for (let attempt = 0; attempt < EXPORT_POLL_MAX; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, EXPORT_POLL_INTERVAL_MS));
    if (!isCurrent(task, generation)) return;
    try {
      job = job.contractVersion === 2
        ? await fetchExportJobV2(args.canvasId, job.jobId)
        : await fetchExportJob(args.canvasId, job.jobId);
    } catch {
      continue; // Tolerate one poll failure (network jitter); retry next tick
    }
    if (!isCurrent(task, generation)) return;
    setTaskState(task, { job });
    if (isTerminal(job)) {
      showTaskToast(task);
      return;
    }
  }
  if (!isCurrent(task, generation)) return;
  setTaskState(task, { timedOut: true });
  showTaskToast(task);
}

/** Start the same export again; after a start failure it reuses the idempotency key, so the server can deduplicate. */
export function retryCanvasExport(canvasId: string): Promise<void> {
  const task = tasks.get(canvasId);
  const last = task?.state.lastArgs;
  if (!task || !last) return Promise.resolve();
  return startCanvasExport({ ...last, idempotencyKey: task.state.startError ? last.idempotencyKey : undefined });
}

/** Recover from a PPTX template-render failure: export the same canvas with the default theme. */
export function retryCanvasExportWithDefaultTheme(canvasId: string): Promise<void> {
  if (!tasks.get(canvasId)?.state.lastArgs) return Promise.resolve();
  return startCanvasExport({ canvasId, fmt: "pptx", opts: { mode: "default" } });
}

/** Stop following a canvas export and close its toast. */
export function dismissCanvasExport(canvasId: string): void {
  const task = tasks.get(canvasId);
  if (!task) return;
  const { toastId } = task;
  forgetTask(task);
  if (toastId) dismissToast(toastId, "action");
}

/** Clear every followed export (tests). */
export function _resetCanvasExports(): void {
  for (const task of [...tasks.values()]) forgetTask(task);
}

/** Show the task's current state in its toast: update it in place, or add it when it was closed or never shown. */
function showTaskToast(task: ExportTask): void {
  const fields = taskToastFields(task);
  if (task.toastId && updateToast(task.toastId, fields)) return;
  const toastId = toast({
    ...fields,
    kind: fields.kind ?? "info",
    text: fields.text ?? "",
    task: true,
    // Closing the toast (✕, swipe, timeout) stops following, as ExportToast's ✕ did; the job keeps running.
    onDismiss: () => {
      if (task.toastId === toastId) forgetTask(task);
    },
  });
  task.toastId = toastId;
}

function taskToastFields(task: ExportTask): ToastPatch {
  const t = task.translate;
  const { canvasId } = task;
  const { job, timedOut, startError, lastArgs } = task.state;
  const fmt = lastArgs?.fmt ?? job?.fmt ?? "pdf";
  const fmtLabel = fmt.toUpperCase();
  // Every field is listed, so an update from another state clears what that state showed.
  const cleared: ToastPatch = {
    icon: undefined,
    description: undefined,
    progress: undefined,
    actions: undefined,
    link: undefined,
    diagnostics: undefined,
  };
  const retry: ToastAction = { label: t("retry"), onAction: () => void retryCanvasExport(canvasId) };

  // A canceled job (or an unknown status, normalized to failed) has no result either: the same failure and Retry.
  if (startError || job?.status === "failed" || job?.status === "canceled") {
    const startInfo = startError ? exportStartErrorInfo(startError) : null;
    const actions: ToastAction[] = [];
    // Without a job, a server that says retrying cannot help (or an out-of-date version) gets no Retry.
    if (!startInfo || startInfo.retryable) actions.push(retry);
    if (fmt === "pptx" && lastArgs?.opts?.template_artifact_id) {
      actions.push({ label: t("retry_default_theme"), onAction: () => void retryCanvasExportWithDefaultTheme(canvasId) });
    }
    return {
      ...cleared,
      kind: "error",
      text: t("failed_title", { fmt: fmtLabel }),
      description: startInfo
        ? (startInfo.retryable ? `${t(startInfo.key)} ${t("start_retry_hint")}` : t(startInfo.key))
        : (job ? exportJobFailureText(job, t) : null) ?? t("failed_generic"),
      actions: actions.length ? actions : undefined,
      diagnostics: startError ? { error: startError, surface: "export" } : undefined,
    };
  }
  if (job?.status === "done") {
    const legacy = job.contractVersion !== 3;
    const downloadUrl = exportJobDownloadUrl(job);
    return {
      ...cleared,
      kind: "success",
      text: t("ready_title", { fmt: fmtLabel }),
      description: exportReadyDescription(job, legacy ? t("legacy_notice") : null),
      actions: legacy ? [{ label: t("regenerate"), onAction: () => void retryCanvasExport(canvasId) }] : undefined,
      link: downloadUrl
        ? { label: t("download"), href: downloadUrl, external: true, onClick: () => forgetTask(task) }
        : undefined,
    };
  }
  if (timedOut) {
    return {
      ...cleared,
      kind: "warning",
      text: t("timeout_title"),
      description: t("timeout_sub"),
      link: {
        label: t("open_history"),
        href: exportHistoryHref(task.originRoute, canvasId),
        onClick: (event) => {
          forgetTask(task);
          // On the page that started the export, open its history in place instead of navigating to the same page.
          if (shouldHandleAppLinkClick(event) && openExportHistoryHere(task.originRoute, canvasId)) event.preventDefault();
        },
      },
    };
  }
  return {
    ...cleared,
    kind: "info",
    icon: createElement(ExportTaskIcon, { fmt }),
    text: t("running_title", { fmt: fmtLabel }),
    description: t("running_sub"),
    progress: "indeterminate",
  };
}

function currentOriginRoute(): string {
  return typeof window === "undefined" ? "/" : exportOriginRoute(new URL(window.location.href));
}

/**
 * The page API over the export registry. `canvasId` selects the canvas whose export `state` and `busy` describe (the
 * report on screen); without it they describe the canvas this page last started. A task started by an earlier visit
 * is picked up again.
 */
export function useCanvasExport(canvasId?: string | null) {
  const translate = useTranslations("export_ui") as unknown as ExportTranslator;
  const [startedCanvasId, setStartedCanvasId] = useState<string | null>(null);
  const followed = canvasId === undefined ? startedCanvasId : canvasId;
  const state = useSyncExternalStore(
    subscribe,
    () => canvasExportState(followed),
    () => EMPTY_STATE,
  );

  const start = useCallback(
    (
      startCanvasId: string,
      fmt: ExportFmt,
      opts?: Parameters<typeof startExportJob>[2],
      v2Request?: StartExportJobV2Input,
      suppliedIdempotencyKey?: string,
    ) => {
      setStartedCanvasId(startCanvasId);
      return startCanvasExport(
        { canvasId: startCanvasId, fmt, opts, v2Request, idempotencyKey: suppliedIdempotencyKey },
        { translate },
      );
    },
    [translate],
  );

  const retry = useCallback(() => {
    if (followed) void retryCanvasExport(followed);
  }, [followed]);

  /** Recover from PPTX template-render failure: re-export same canvas with default theme. */
  const retryWithDefaultTheme = useCallback(() => {
    if (followed) void retryCanvasExportWithDefaultTheme(followed);
  }, [followed]);

  const dismiss = useCallback(() => {
    if (followed) dismissCanvasExport(followed);
  }, [followed]);

  const busy =
    !state.timedOut &&
    (state.job?.status === "queued" || state.job?.status === "running");

  return { state, busy, start, retry, retryWithDefaultTheme, dismiss };
}

function newExportIdempotencyKey(): string {
  return `canvas-export-${randomUuid()}`;
}
