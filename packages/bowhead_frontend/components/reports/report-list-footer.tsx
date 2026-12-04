"use client";

/**
 * Footer of the report library list (Header, Language & Paging Spec §3, D8): progress "Showing N of M", a manual
 * "Load more" (no auto-loading, so "Shared with me" below stays reachable), the in-place loading state, a failure
 * line with Retry that keeps the loaded rows, and the closing line once everything is shown. With a single batch
 * the whole footer is absent; the toolbar count already says how many there are.
 */

import { useTranslations } from "next-intl";

import { LoadMore } from "@/components/ui/load-more";

/** Rows per batch: the server page size the library requests. */
export const REPORTS_PAGE_SIZE = 50;

export function ReportListFooter({
  shown,
  total,
  hasMore,
  loadingMore,
  loadMoreError,
  searching,
  onLoadMore,
  announcement,
}: {
  /** Rows on screen. */
  shown: number;
  /** Reports matching the current search and filters (first-page count). */
  total: number;
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError: unknown;
  /** A search term is active: "found" replaces "of" in the counts. */
  searching: boolean;
  onLoadMore: () => void;
  /** Polite announcement after a batch arrives ("Loaded 50. Showing 150 of 236"). */
  announcement: string;
}) {
  const t = useTranslations("reports_page");
  // Only one batch and nothing more: no footer (a single page hides the whole bar); the toolbar count says how many.
  const single = !hasMore && shown <= REPORTS_PAGE_SIZE;
  return (
    <LoadMore
      progress={searching ? t("count_progress_found", { shown, total }) : t("count_progress", { shown, total })}
      hasMore={hasMore}
      loading={loadingMore}
      error={loadMoreError}
      onLoadMore={onLoadMore}
      announcement={announcement}
      endLabel={single ? undefined : t("all_loaded", { total: Math.max(total, shown) })}
      labels={{ more: t("load_more"), loading: t("loading_more"), retry: t("retry"), failed: t("load_more_failed", { shown }) }}
    />
  );
}
