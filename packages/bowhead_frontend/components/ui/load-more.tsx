"use client";

import { useEffect, useRef, type FocusEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { ChevronDown } from "@/components/icons";
import { ErrorDiagnosticsInline } from "@/components/error-notice";
import { Button } from "@/components/ui/button";

/** How many animation frames `focusFirstNew` is retried while a virtualized list renders the new row. */
const FOCUS_RETRY_FRAMES = 5;
/** The Load more button in either variant. */
const TRIGGER_SELECTOR = ".ui-load-more__row, .ui-load-more__button";

export interface LoadMoreProps {
  /** `footer`: progress and a secondary button under a list (reports). `row`: a quiet text row (sidebar sessions). */
  variant?: "footer" | "row";
  /**
   * Row variant only. `auto`: 32 high, 44 on coarse pointers. `touch`: always 44 high with larger text, for lists
   * whose rows are always touch-sized (the phone drawer).
   */
  size?: "auto" | "touch";
  /** "显示 N / 共 M 条" from the common copy; `progress` replaces it with the caller's wording. */
  shown?: number;
  total?: number;
  progress?: ReactNode;
  hasMore: boolean;
  /** The next batch is on its way: the same button shows it (aria-busy, aria-disabled), so focus stays. */
  loading: boolean;
  /**
   * The last batch failed: an alert line with Retry; loaded rows stay. An error object also gets its diagnostics;
   * `true` only says that it failed. Focus on the Load more button moves to Retry.
   */
  error?: unknown;
  /** Called once per press; ignored while loading. */
  onLoadMore: () => void | Promise<void>;
  /** Polite announcement after a batch ("已加载 50 份，显示 150 / 共 236 份"). */
  announcement?: string;
  /** Shown once everything is loaded; leave it out when there was only one batch, and nothing is drawn. */
  endLabel?: ReactNode;
  /** The caller's wording; defaults come from the common copy. */
  labels?: { more?: ReactNode; loading?: ReactNode; retry?: ReactNode; failed?: ReactNode };
  /**
   * After a batch arrives, the first new row to focus (sidebar sessions). Retried on the next few animation frames
   * until it returns an element, so a virtualized list can render the row first.
   */
  focusFirstNew?: () => HTMLElement | null;
  className?: string;
}

/**
 * The next batch of a list read over time (controls standard 列表 · 加载更多): reports, notifications, memory, older
 * sessions. It loads only when pressed, never on scroll, so whatever sits below the list stays reachable.
 */
export function LoadMore({
  variant = "footer",
  size = "auto",
  shown,
  total,
  progress,
  hasMore,
  loading,
  error,
  onLoadMore,
  announcement,
  endLabel,
  labels = {},
  focusFirstNew,
  className,
}: LoadMoreProps) {
  const t = useTranslations("common.load_more");
  const tc = useTranslations("common");
  const wasLoading = useRef(loading);
  const errorLine = useRef<HTMLDivElement | null>(null);
  // Whether the Load more button had focus when it was last left (it keeps focus while loading).
  const triggerFocused = useRef(false);
  useEffect(() => {
    const landed = wasLoading.current && !loading && !error;
    wasLoading.current = loading;
    if (!landed || !focusFirstNew) return;
    let frame = 0;
    let tries = 0;
    const attempt = () => {
      const row = focusFirstNew();
      if (row) {
        row.focus();
        return;
      }
      tries += 1;
      if (tries <= FOCUS_RETRY_FRAMES) frame = requestAnimationFrame(attempt);
    };
    attempt();
    return () => cancelAnimationFrame(frame);
  }, [loading, error, focusFirstNew]);
  // The error line replaces the button, and the focus it held falls to the page: move it to Retry. Focus that went
  // somewhere else in the meantime stays there.
  useEffect(() => {
    if (!error || !triggerFocused.current) return;
    triggerFocused.current = false;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    errorLine.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [error]);

  const status = (
    <span role="status" aria-live="polite" className="sr-only">
      {announcement}
    </span>
  );
  if (!hasMore && !endLabel) return status;

  const more = () => {
    if (!loading) void onLoadMore();
  };
  // Focus moving to another element clears the flag; focus lost with its element (no new target) keeps it.
  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    triggerFocused.current = event.target instanceof Element && event.target.matches(TRIGGER_SELECTOR);
  };
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (event.relatedTarget) triggerFocused.current = false;
  };
  const progressText = progress ?? (shown !== undefined && total !== undefined ? t("progress", { shown, total }) : null);
  const row = variant === "row";
  const classes = ["ui-load-more", `ui-load-more--${variant}`, row && size === "touch" ? "ui-load-more--touch" : null, className];
  return (
    <>
      <div className={classes.filter(Boolean).join(" ")} onFocus={onFocus} onBlur={onBlur}>
        {!hasMore ? (
          <p className="ui-load-more__end">{endLabel}</p>
        ) : error ? (
          <div ref={errorLine} className="ui-load-more__error" role="alert">
            <span>{labels.failed ?? t("failed")}</span>
            <Button variant={row ? "ghost" : "secondary"} size={row ? "sm" : "md"} onClick={more}>
              {labels.retry ?? tc("retry")}
            </Button>
            {/* Only an error object has diagnostics; a bare `true` would only fetch the server status for nothing. */}
            {typeof error === "object" ? <ErrorDiagnosticsInline error={error} surface="route" /> : null}
          </div>
        ) : row ? (
          <button type="button" className="ui-load-more__row" aria-busy={loading || undefined} aria-disabled={loading || undefined} onClick={more}>
            <span>{loading ? (labels.loading ?? t("loading")) : (labels.more ?? t("more"))}</span>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        ) : (
          <>
            {progressText ? <span className="ui-load-more__progress">{progressText}</span> : null}
            <Button className="ui-load-more__button" variant="secondary" size="md" loading={loading} aria-disabled={loading || undefined} onClick={more}>
              <span>{loading ? (labels.loading ?? t("loading")) : (labels.more ?? t("more"))}</span>
            </Button>
          </>
        )}
      </div>
      {status}
    </>
  );
}
