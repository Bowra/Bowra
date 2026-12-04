"use client";

/**
 * The last row of the session list (Header, Language & Paging spec 4a, D12): the shared LoadMore row that loads the
 * next 50 older sessions in place. Shared by the desktop sidebar (expanded, overlay, compact flyout) and the phone
 * drawer.
 *
 * - more to load: "Show older" (32 high, 44 on touch; always 44 with base text in the drawer);
 * - loading: the same row stays focused and busy, with three session-height skeleton rows below it after the shared
 *   300ms delay;
 * - failed: an error line with Retry replaces the row; loaded sessions stay;
 * - nothing older after at least one load: "No older sessions" in ink4;
 * - otherwise (the list fits one batch): nothing.
 *
 * Never loads on scroll: the identity row sits under the list and would keep jumping. The list (WorkRecovery) moves
 * focus to the first new session, which a virtualized list may first have to scroll into its window, and to Retry
 * after a failure.
 */

import { useTranslations } from "next-intl";

import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { LoadMore } from "@/components/ui/load-more";
import type { SessionListState } from "@/lib/use-sessions";

export interface OlderSessionsPaging {
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError: boolean;
  /** Older pages loaded so far; the end state needs at least one. */
  olderPagesLoaded: number;
  /** Sessions the latest older page added, in order: focus goes to the first, the count is announced. */
  latestOlderPageIds?: string[];
  onLoadMore: () => void | Promise<void>;
}

/** A session list's paging in the shape the row takes. */
export function olderSessionsPaging(
  list: Pick<
    SessionListState,
    | "hasMore"
    | "loadingMore"
    | "loadMoreError"
    | "olderPagesLoaded"
    | "latestOlderPageIds"
    | "loadMore"
  >,
): OlderSessionsPaging {
  return {
    hasMore: Boolean(list.hasMore),
    loadingMore: Boolean(list.loadingMore),
    loadMoreError: Boolean(list.loadMoreError),
    olderPagesLoaded: list.olderPagesLoaded ?? 0,
    latestOlderPageIds: list.latestOlderPageIds ?? [],
    onLoadMore: list.loadMore,
  };
}

export function OlderSessionsRow({
  paging,
  surface,
}: {
  paging: OlderSessionsPaging;
  surface?: "expanded" | "overlay" | "flyout" | "drawer";
}) {
  const t = useTranslations("session");
  const { hasMore, loadingMore, loadMoreError, olderPagesLoaded, onLoadMore } =
    paging;
  const ended = !hasMore && olderPagesLoaded > 0;
  if (!hasMore && !ended) return null;

  return (
    <div
      className="older-sessions"
      data-state={
        loadMoreError
          ? "error"
          : loadingMore
            ? "loading"
            : hasMore
              ? "idle"
              : "end"
      }
    >
      <LoadMore
        variant="row"
        size={surface === "drawer" ? "touch" : "auto"}
        hasMore={hasMore}
        loading={loadingMore}
        error={loadMoreError || undefined}
        onLoadMore={onLoadMore}
        endLabel={ended ? t("rail_no_older") : undefined}
        labels={{
          more: t("rail_load_older"),
          loading: t("rail_loading"),
          retry: t("rail_search_retry"),
          failed: t("rail_load_older_failed"),
        }}
      />
      {loadingMore && !loadMoreError ? (
        <LoadingSkeleton
          variant="sessions"
          rows={3}
          label={t("rail_loading")}
        />
      ) : null}
    </div>
  );
}
