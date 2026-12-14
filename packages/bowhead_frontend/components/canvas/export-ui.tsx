/**
 * Export UI (WP1 complete export flow, design D5 verbatim):
 *   <ExportMenu>         — report export formats and export history
 *   <ExportsDrawer>      — export history (SQLite persistence, recover downloads after restart/timeout)
 *   <ExportHistoryParam> — opens that history from the export toast's link (`?exports=<canvasId>`)
 * Progress, results and failures show in the global toast, driven by the export task in lib/use-canvas-export.ts
 * (audit README §7 "Global toast"); this file supplies its start-failure copy, icon and ready description.
 *
 * Design deviations (p1-review mode): D5's three-stage "Preparing→Rendering→Ready" requires
 * backend stage field (job only has queued/running/done/failed) — downgraded to two states + indeterminate bar;
 * remove "kept for 90 days" copy (backend has no retention policy).
 */

"use client";

import { formatDateTime } from "@/lib/locale";
import { isNetworkFailure } from "@/lib/transport-error";
import { Suspense, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import {
  exportJobDownloadUrl,
  listExportJobs,
  type ExportJobDTO,
} from "@/lib/api";
import type { ExportFmt } from "@/lib/use-canvas-export";
import { EXPORT_HISTORY_PARAM, exportOriginRoute } from "@/lib/report-share";
import { withoutNextRouterHistoryMarkers } from "@/lib/url-session-nav";
import { DialogShell } from "@/components/ui/dialog";
import {
  MENU_DESCRIPTION_ATTR,
  MenuFloating,
  MenuItemReason,
  useMenuItem,
  type MenuApi,
} from "@/components/ui/menu";
import { CharIcon } from "@/components/char-icon";
import { Download } from "lucide-react";

/* ───────────── Format icons (D5 FmtIcon colors verbatim) ───────────── */

const FMT_STYLE: Record<string, { label: string; bg: string; fg: string }> = {
  pdf: { label: "PDF", bg: "var(--c-accent-soft)", fg: "var(--c-accent)" },
  docx: { label: "DOC", bg: "#dfe6f0", fg: "#3c5a86" },
  pptx: { label: "PPT", bg: "#e8e0d2", fg: "#7a5a3f" },
  xlsx: { label: "XLS", bg: "#e3e9e0", fg: "var(--c-pos)" },
};

export function FmtIcon({ fmt, size = 30 }: { fmt: string; size?: number }) {
  const m = FMT_STYLE[fmt] ?? FMT_STYLE.pdf;
  return (
    <span
      className="rc-fmt-ico"
      style={{
        width: size,
        height: size,
        background: m.bg,
        color: m.fg,
        fontSize: size * 0.3,
      }}
      aria-hidden
    >
      {m.label}
    </span>
  );
}

function fmtSize(bytes: number | null): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/* ───────────── Export menu (D5Menu) ───────────── */

type ExportPick = (fmt: ExportFmt) => void;

/**
 * Export-format menu overlay. Caller renders trigger and holds `menu = useMenu(...)`:
 * useMenu handles keyboard, Esc, outside clicks, focus return, and positioning. Selecting an item returns focus to trigger
 * before closing menu and performing action (shared component step 4).
 */
export function ExportMenu({
  menu,
  busy,
  onPick,
  onOpenHistory,
}: {
  menu: MenuApi;
  busy: boolean;
  onPick: ExportPick;
  onOpenHistory: () => void;
}) {
  return (
    <MenuFloating menu={menu}>
      <div
        ref={menu.refs.setFloating}
        {...menu.getFloatingProps({ className: "ws-menu rc-export-menu" })}
      >
        <ExportMenuItems busy={busy} onPick={onPick} onOpenHistory={onOpenHistory} />
      </div>
    </MenuFloating>
  );
}

/** The same report-export actions serve the toolbar and its narrow submenu. */
export function ExportMenuItems({
  busy,
  onPick,
  onOpenHistory,
}: {
  busy: boolean;
  onPick: ExportPick;
  onOpenHistory: () => void;
}) {
  const t = useTranslations("export_ui");

  return (
    <>
      <ExportRow fmt="pdf" name={t("pdf_name")} desc={t("pdf_desc")} busy={busy} onSelect={() => onPick("pdf")} />
      <ExportRow fmt="docx" name={t("docx_name")} desc={t("docx_desc")} busy={busy} onSelect={() => onPick("docx")} />
      <ExportRow
        fmt="pptx"
        name={t("pptx_name")}
        desc={t("pptx_desc")}
        busy={busy}
        onSelect={() => onPick("pptx")}
      />
      <ExportRow fmt="xlsx" name={t("xlsx_name")} desc={t("xlsx_desc")} busy={busy} onSelect={() => onPick("xlsx")} />
      <ExportHistoryItem onSelect={onOpenHistory}>{t("past_exports")} <CharIcon ch="›" /></ExportHistoryItem>
    </>
  );
}

function ExportRow({
  fmt,
  name,
  desc,
  busy,
  onSelect,
}: {
  fmt: ExportFmt;
  name: string;
  desc: string;
  busy: boolean;
  onSelect: () => void;
}) {
  const itemProps = useMenuItem({ onSelect, disabled: busy, label: name });
  // Behavior batch A: exporting format rows omit native disabled (still keyboard-highlightable), with reason always on second line;
  // description uses data-menu-description; narrow screens switch to bottom sheet at threshold.
  const t = useTranslations("export_ui");
  const reasonId = useId();
  const reason = busy ? t("busy_reason") : null;
  return (
    <div className="rc-export-row" role="presentation">
      <button
        type="button"
        className="rc-export-row-btn"
        aria-describedby={reason ? reasonId : undefined}
        {...itemProps}
      >
        <FmtIcon fmt={fmt} />
        <span className="rc-export-row-body">
          <span className="rc-export-row-name">{name}</span>
          <span className="rc-export-row-desc" {...{ [MENU_DESCRIPTION_ATTR]: "" }}>
            {desc}
          </span>
        </span>
      </button>
      {reason ? <MenuItemReason id={reasonId}>{reason}</MenuItemReason> : null}
    </div>
  );
}

function ExportHistoryItem({ onSelect, children }: { onSelect: () => void; children: React.ReactNode }) {
  const itemProps = useMenuItem({ onSelect });
  return (
    <button type="button" className="rc-export-history" {...itemProps}>
      {children}
    </button>
  );
}

/* ───────────── Export toast content (the global toast, lib/use-canvas-export.ts) ───────────── */

/** The running export's toast icon: the format's badge, as the export menu and history show it (the toast icon slot
 *  takes 20 px). */
export function ExportTaskIcon({ fmt }: { fmt: string }) {
  return <FmtIcon fmt={fmt} size={20} />;
}

/** A finished export's description: "file · size", and the legacy-contract warning on its own line. */
export function exportReadyDescription(job: ExportJobDTO, legacyNotice: string | null): ReactNode {
  const file = `${job.filename ?? ""}${job.size ? ` · ${fmtSize(job.size)}` : ""}`;
  if (!legacyNotice) return file;
  return (
    <>
      {file ? <span>{file}</span> : null}
      <span className="rc-export-legacy">{legacyNotice}</span>
    </>
  );
}

export type ExportStartErrorKey =
  | "start_failed_asset_missing"
  | "start_failed_not_owner"
  | "start_failed_too_large"
  | "start_failed_quarantined"
  | "start_failed_unsupported"
  | "start_failed_changed"
  | "start_failed_page_stale"
  | "start_failed_capacity"
  | "start_failed_forbidden"
  | "start_failed_too_frequent"
  | "start_failed_network"
  | "start_failed";

const EXPORT_START_CODE_KEYS: Readonly<Record<string, ExportStartErrorKey>> = {
  // Referenced report file deleted, moved, or unreadable to current account — not an export-permission denial.
  asset_missing_or_forbidden: "start_failed_asset_missing",
  canvas_not_owned: "start_failed_not_owner",
  asset_too_large: "start_failed_too_large",
  snapshot_assets_too_large: "start_failed_too_large",
  snapshot_too_large: "start_failed_too_large",
  quarantined_sections: "start_failed_quarantined",
  unsupported_required_capability: "start_failed_unsupported",
  // Pre-export checked version expired: retrying unchanged sends old version again; user must initiate export anew.
  projection_conflict: "start_failed_changed",
  // What the page shows no longer matches the saved report: an edit still saving, or the report, theme or chart
  // style changed elsewhere. The page keeps showing the old one, so exporting again from it fails the same way
  // until it is refreshed.
  surface_projection_conflict: "start_failed_page_stale",
  export_capacity_exceeded: "start_failed_capacity",
};

/**
 * User-facing message when export cannot start, and whether to offer Retry.
 * Select by error code, then fall back by status; retryability follows server `detail.retryable`.
 * Do not display raw messages such as "start export: 500".
 */
export function exportStartErrorInfo(error: unknown): { key: ExportStartErrorKey; retryable: boolean } {
  const record = error && typeof error === "object"
    ? (error as { status?: unknown; code?: unknown; body?: unknown })
    : {};
  const status = typeof record.status === "number" ? record.status : undefined;
  const detail = record.body && typeof record.body === "object"
    ? (record.body as { detail?: unknown }).detail
    : undefined;
  const published = detail && typeof detail === "object"
    ? (detail as { retryable?: unknown }).retryable
    : undefined;
  const codeKey = typeof record.code === "string" ? EXPORT_START_CODE_KEYS[record.code] : undefined;
  let key: ExportStartErrorKey;
  if (codeKey) key = codeKey;
  else if (status === 403) key = "start_failed_forbidden";
  else if (status === 409 || status === 412) key = "start_failed_changed";
  else if (status === 429) key = "start_failed_too_frequent";
  else if (status === undefined && isNetworkFailure(error)) key = "start_failed_network";
  else key = "start_failed";
  // Expired-version conflicts cannot retry unchanged (old version sent); without other server conclusions, network loss, rate limits, and 5xx are retryable.
  const retryable = key === "start_failed_changed" || key === "start_failed_page_stale"
    ? false
    : typeof published === "boolean"
      ? published
      : status === undefined || status === 429 || status >= 500;
  return { key, retryable };
}

export type ExportJobFailureKey =
  | "job_failed_unavailable"
  | "job_failed_interrupted"
  | "job_failed_snapshot"
  | "job_failed_check"
  | "job_failed_environment"
  | "job_failed_options"
  | "job_failed_timeout"
  | "job_failed_report_missing"
  | "job_failed_empty"
  | "job_failed_template"
  | "start_failed_unsupported"
  | "start_failed_too_large"
  | "start_failed_quarantined";

/** Failure codes of durable export jobs. Codes without a specific cause (renderer_failed, …) use `failed_generic`. */
const EXPORT_JOB_CODE_KEYS: Readonly<Record<string, ExportJobFailureKey>> = {
  export_runner_unavailable: "job_failed_unavailable",
  worker_lost: "job_failed_interrupted",
  snapshot_unavailable: "job_failed_snapshot",
  export_validation_rejected: "job_failed_check",
  export_manifest_invalid: "job_failed_check",
  export_manifest_too_large: "start_failed_too_large",
  export_staging_invalid: "job_failed_environment",
  export_staging_conflict: "job_failed_environment",
  invalid_options: "job_failed_options",
  unsupported_required_capability: "start_failed_unsupported",
  // Legacy (contract 1) jobs store these codes since the English run audit follow-up; earlier ones keep their text.
  export_timed_out: "job_failed_timeout",
  export_runner_failed: "job_failed_unavailable",
  export_output_missing: "job_failed_check",
  report_not_found: "job_failed_report_missing",
  report_empty: "job_failed_empty",
  template_unavailable: "job_failed_template",
  quarantined_sections: "start_failed_quarantined",
};

/**
 * Why an export job failed, in the reader's language, or null when there is no specific cause. A job that failed
 * before codes replaced stored text keeps showing that text; a newer job is worded from its `errorCode`.
 */
export function exportJobFailureText(
  job: Pick<ExportJobDTO, "error" | "errorCode">,
  t: (key: ExportJobFailureKey) => string,
): string | null {
  if (job.error) return job.error;
  const key = job.errorCode ? EXPORT_JOB_CODE_KEYS[job.errorCode] : undefined;
  return key ? t(key) : null;
}

/* ───────────── Export history link (`?exports=<canvasId>`) ───────────── */

/** The export history openers of the mounted pages, newest last (one page shows at a time). */
const historyOpeners: Array<(canvasId: string) => void> = [];

/**
 * Opens the export history in place when the page that started the export (`originRoute`, unprefixed path and query)
 * is the one on screen and shows the history. True when it did; the export toast's link then skips its navigation, so
 * the page keeps its state and gets no extra history entry or leave-guard question.
 */
export function openExportHistoryHere(originRoute: string, canvasId: string): boolean {
  const open = historyOpeners.at(-1);
  if (!open || typeof window === "undefined") return false;
  if (exportOriginRoute(new URL(window.location.href)) !== originRoute) return false;
  open(canvasId);
  return true;
}

/**
 * Opens this page's export history when asked: the export toast's "Open export history" link goes back to the page
 * that started the export with `?exports=<canvasId>`, and on that page itself it opens the history in place
 * (`openExportHistoryHere`). The parameter is removed at once with a page-owned history write, so refresh and back do
 * not reopen it (and leave guards are not asked again for the same page). `useSearchParams` needs its own Suspense
 * boundary in a static export.
 */
export function ExportHistoryParam({ onOpen }: { onOpen: (canvasId: string) => void }) {
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  useEffect(() => {
    const open = (canvasId: string) => onOpenRef.current(canvasId);
    historyOpeners.push(open);
    return () => {
      const index = historyOpeners.indexOf(open);
      if (index >= 0) historyOpeners.splice(index, 1);
    };
  }, []);
  return (
    <Suspense fallback={null}>
      <ExportHistoryParamReader onOpen={onOpen} />
    </Suspense>
  );
}

function ExportHistoryParamReader({ onOpen }: { onOpen: (canvasId: string) => void }) {
  const searchParams = useSearchParams();
  const requested = searchParams?.get(EXPORT_HISTORY_PARAM) || null;
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  useEffect(() => {
    if (!requested) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get(EXPORT_HISTORY_PARAM) !== requested) return;
    url.searchParams.delete(EXPORT_HISTORY_PARAM);
    window.history.replaceState(
      withoutNextRouterHistoryMarkers(window.history.state),
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
    onOpenRef.current(requested);
  }, [requested]);
  return null;
}

/* ───────────── Export history drawer (D5Drawer) ───────────── */

export function ExportsDrawer({
  canvasId,
  open,
  onClose,
  onRegenerate,
  returnFocusRef,
}: {
  canvasId: string | null;
  open: boolean;
  onClose: () => void;
  onRegenerate?: (fmt: ExportFmt) => void;
  /** Opening from export menu closes that menu; closing drawer returns focus to export button. */
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations("export_ui");
  const locale = useLocale();
  const [items, setItems] = useState<ExportJobDTO[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !canvasId) return;
    let cancelled = false;
    setLoading(true);
    listExportJobs(canvasId)
      .then((list) => {
        if (!cancelled) setItems(list);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, canvasId]);

  if (!open) return null;

  const failureText = (job: ExportJobDTO): string => {
    const reason = exportJobFailureText(job, (key) => t(key));
    return reason ? ` · ${reason}` : "";
  };

  return (
    <DialogShell
      presentation="center"
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      label={t("drawer_title")}
      backdropClassName="rc-drawer-scrim"
      panelClassName="rc-exports-drawer"
      panelProps={{ "data-testid": "exports-drawer" } as Record<string, string>}
    >
      <div className="rc-exports-head">
        <span className="rc-exports-title">{t("drawer_title")}</span>
        <span className="rc-exports-scope">{t("drawer_scope")}</span>
        <button
          type="button"
          className="rc-export-toast-x"
          onClick={onClose}
          aria-label={t("dismiss")}
        >
          <CharIcon ch="✕" />
        </button>
      </div>
      <div className="rc-exports-list bh-scroll">
        {loading && <div className="rc-exports-empty">…</div>}
        {!loading && items.length === 0 && (
          <div className="rc-exports-empty">{t("drawer_empty")}</div>
        )}
        {items.map((j) => {
          const url = exportJobDownloadUrl(j);
          return (
            <div
              key={j.jobId}
              className="rc-exports-item"
              data-status={j.status}
            >
              <FmtIcon fmt={j.fmt} size={28} />
              <div className="rc-exports-item-body">
                <div
                  className="rc-exports-item-name"
                  title={j.filename ?? j.jobId}
                >
                  {j.filename ??
                    `${j.fmt.toUpperCase()} · ${j.jobId.slice(-8)}`}
                </div>
                <div className="rc-exports-item-meta">
                  {j.status === "done" &&
                    `${fmtSize(j.size)}${j.size ? " · " : ""}${formatDateTime(j.createdAt, locale, { dateStyle: "medium" })}`}
                  {j.status === "failed" && (
                    <span className="rc-exports-item-err">
                      {t("status_failed")}
                      {failureText(j)}
                    </span>
                  )}
                  {j.status === "canceled" && t("status_canceled")}
                  {(j.status === "running" || j.status === "queued") &&
                    t("status_running")}
                  {j.status === "done" && j.contractVersion !== 3 ? (
                    <span className="rc-export-legacy">
                      {t("legacy_notice")}
                    </span>
                  ) : null}
                </div>
              </div>
              {j.status === "done"
              && j.contractVersion !== 3
              && onRegenerate
              && (j.fmt === "pdf" || j.fmt === "pptx" || j.fmt === "xlsx") ? (
                <button
                  type="button"
                  className="rc-pill-btn accept"
                  onClick={() => onRegenerate(j.fmt as ExportFmt)}
                >
                  {t("regenerate")}
                </button>
                ) : null}
              {j.status === "done" && url ? (
                <a
                  className="rc-exports-dl"
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={t("download")}
                >
                  <CharIcon ch="↓" icon={Download} />
                </a>
              ) : null}
            </div>
          );
        })}
      </div>
    </DialogShell>
  );
}
