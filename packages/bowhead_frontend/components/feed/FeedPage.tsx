"use client";

/**
 * 动态 (FEATURE_HOME_FEED; PRD FR24–FR33, tech design §5 and §9.7): what happened recently in the reader's space and
 * team, newest first and grouped by day. Chips keep their choice in `?filter=`; older cards load with LoadMore, never
 * on scroll. `?item=<key>` loads through that card, scrolls to it and highlights it, or says why it is gone. There is
 * no composer here: 新工作 opens Home. There is no unread count or badge.
 */
import { notFound, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { ErrorDiagnosticsInline } from "@/components/error-notice";
import { FeedCard, feedCardDomId } from "@/components/feed/FeedCard";
import { feedDayGroup, feedDayLabel } from "@/components/feed/feed-copy";
import { FeedRail } from "@/components/feed/FeedRail";
import { PageActionLink, PageFrame, PageHeader } from "@/components/shell/page-frame";
import { FilterChipGroup } from "@/components/ui/filter-chip";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { LoadMore } from "@/components/ui/load-more";
import { Notice } from "@/components/ui/notice";
import { EmptyState } from "@/components/ui/state-block";
import { ApiError } from "@/lib/api-client";
import { useOptionalAuthSession } from "@/lib/auth/auth-session-context";
import { requestComposerFocus } from "@/lib/composer-handoff";
import { fetchFeed, fetchFeedRail, FEED_FILTERS, isFeedFilter, type FeedCard as Card, type FeedFilter, type FeedPage as Page, type FeedRail as Rail } from "@/lib/feed-api";
import { useSpace } from "@/lib/use-space";
import { useAppRouter } from "@/lib/use-app-router";
import { withHttpFailureReason } from "@/lib/user-facing-error";

const HIGHLIGHT_MS = 2000;
// FR32: with this few cards the page also says what will appear here.
const THIN_FEED = 3;

type Load =
  | { status: "loading" }
  | { status: "failed"; error: unknown }
  | { status: "ready"; page: Page; cards: Card[] };

function feedHref(filter: FeedFilter): string {
  return filter === "all" ? "/feed/" : `/feed/?${new URLSearchParams({ filter }).toString()}`;
}

function errorCode(error: unknown): string | undefined {
  return error instanceof ApiError ? error.code : undefined;
}

export function FeedPage() {
  const me = useOptionalAuthSession()?.me ?? null;
  const t = useTranslations("feed");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const router = useAppRouter();
  const searchParams = useSearchParams();
  const space = useSpace();
  const rawFilter = searchParams?.get("filter") ?? null;
  const filter: FeedFilter = isFeedFilter(rawFilter) ? rawFilter : "all";
  const item = searchParams?.get("item") || null;
  const workspaceId = space.activeId;
  const enabled = me?.capabilities?.home_feed;

  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [more, setMore] = useState<{ loading: boolean; error: unknown }>({ loading: false, error: null });
  const [rail, setRail] = useState<Rail | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const scrolledTo = useRef<string | null>(null);

  // The chip handler must not change with the router object, or the load effect below would rerun.
  const routerRef = useRef(router);
  routerRef.current = router;
  const setFilter = useCallback((next: FeedFilter) => routerRef.current.replace(feedHref(next)), []);

  useEffect(() => {
    if (enabled !== true || !workspaceId) return;
    const controller = new AbortController();
    setLoad({ status: "loading" });
    setMore({ loading: false, error: null });
    fetchFeed({ workspaceId, filter, locale, until: item }, controller.signal)
      .then((page) => {
        if (!controller.signal.aborted) setLoad({ status: "ready", page, cards: page.cards });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (errorCode(error) === "feed_filter_invalid") {
          setFilter("all");
          return;
        }
        setLoad({ status: "failed", error });
      });
    return () => controller.abort();
  }, [enabled, workspaceId, filter, item, locale, reloadKey, setFilter]);

  useEffect(() => {
    if (enabled !== true || !workspaceId) return;
    const controller = new AbortController();
    setRail(null);
    fetchFeedRail(workspaceId, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setRail(value);
      })
      .catch(() => {
        // The rail is a summary beside the list; the list stays usable without it.
        if (!controller.signal.aborted) console.warn("feed.rail_load_failed");
      });
    return () => controller.abort();
  }, [enabled, workspaceId]);

  const target = load.status === "ready" ? load.page.target : null;
  useEffect(() => {
    if (!target || target.status !== "visible" || scrolledTo.current === target.key) return;
    scrolledTo.current = target.key;
    document.getElementById(feedCardDomId(target.key))?.scrollIntoView({ block: "center" });
    setHighlighted(target.key);
    const timer = window.setTimeout(() => setHighlighted(null), HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [target]);

  const loadMore = useCallback(async () => {
    if (load.status !== "ready" || !load.page.next_before || !workspaceId) return;
    setMore({ loading: true, error: null });
    try {
      const page = await fetchFeed({ workspaceId, filter, locale, before: load.page.next_before });
      setLoad({ status: "ready", page: { ...page, target: load.page.target }, cards: [...load.cards, ...page.cards] });
      setMore({ loading: false, error: null });
    } catch (error) {
      if (errorCode(error) === "feed_cursor_invalid") {
        // The position no longer exists: start again from the newest card.
        setReloadKey((key) => key + 1);
        return;
      }
      setMore({ loading: false, error });
    }
  }, [load, workspaceId, filter, locale]);

  const groups = useMemo(() => {
    if (load.status !== "ready") return [];
    const zone = load.page.tz;
    const result: { id: string; label: string; cards: Card[] }[] = [];
    for (const card of load.cards) {
      const { group, day } = feedDayGroup(card.occurred_at, zone);
      const id = group === "date" ? day : group;
      const last = result.at(-1);
      if (last && last.id === id) last.cards.push(card);
      else result.push({ id, label: feedDayLabel(group, card.occurred_at, zone, locale, t), cards: [card] });
    }
    return result;
  }, [load, locale, t]);

  if (me && enabled !== true) notFound();

  const chips = FEED_FILTERS.map((value) => ({ value, label: t(`filter.${value}`) }));
  let body;
  if (!me || load.status === "loading" || !workspaceId) {
    body = <LoadingSkeleton variant="rows" rows={4} label={t("loading")} />;
  } else if (load.status === "failed") {
    body = (
      <EmptyState
        kind="error"
        title={t("failed.title")}
        body={withHttpFailureReason(t("failed.body"), load.error, { read: true })}
        primaryAction={{ label: tCommon("retry"), onClick: () => setReloadKey((key) => key + 1) }}
        aside={<ErrorDiagnosticsInline error={load.error} surface="route" />}
      />
    );
  } else if (load.cards.length === 0) {
    body = (
      <EmptyState
        kind="empty"
        announce="off"
        title={t(filter === "all" ? "empty.title" : "emptyFilter.title")}
        body={t(filter === "all" ? "empty.body" : "emptyFilter.body")}
        primaryAction={filter === "all" ? undefined : { label: t("filter.all"), onClick: () => setFilter("all") }}
      />
    );
  } else {
    body = (
      <>
        {groups.map((group) => (
          <section key={group.id} className="feed-day" aria-label={group.label}>
            <h2 className="feed-day-title">{group.label}</h2>
            <div className="feed-day-cards">
              {group.cards.map((card) => (
                <FeedCard
                  key={card.key}
                  card={card}
                  selfName={me.display_name || me.email || ""}
                  highlighted={highlighted === card.key}
                  timeZone={load.page.tz}
                />
              ))}
            </div>
          </section>
        ))}
        <LoadMore
          hasMore={load.page.has_more}
          loading={more.loading}
          error={more.error ?? undefined}
          onLoadMore={loadMore}
          labels={{ more: t("loadMore"), failed: more.error ? withHttpFailureReason(t("loadMoreFailed"), more.error, { read: true }) : undefined }}
          endLabel={load.cards.length > 0 && !load.page.has_more ? t("end") : undefined}
        />
        {filter === "all" && load.cards.length < THIN_FEED && !load.page.has_more ? <p className="feed-thin">{t("empty.body")}</p> : null}
      </>
    );
  }

  const partial = load.status === "ready" ? load.page.partial : [];
  return (
    <PageFrame title={t("title")} width="table">
      <PageHeader title={t("title")} description={t("description")} primary={<PageActionLink href="/" onClick={requestComposerFocus}>{t("newWork")}</PageActionLink>} />
      <div className="feed-layout">
        <div className="feed-main">
          <FilterChipGroup mode="single" aria-label={t("filter.label")} options={chips} value={filter} onValueChange={(next) => setFilter(next as FeedFilter)} />
          {target?.status === "unavailable" ? (
            <Notice tone="warning" announce="polite">
              {target.reason === "left_space"
                ? target.space
                  ? t("unavailable.left_space", { space: target.space })
                  : t("unavailable.left_space_unnamed")
                : t(`unavailable.${target.reason ?? "not_found"}`)}
            </Notice>
          ) : null}
          {partial.length ? (
            <Notice tone="warning" announce="off">
              {t("partial", { kinds: partial.map((kind) => t(`kind.${kind}`)).join(t("listSeparator")) })}
            </Notice>
          ) : null}
          {body}
        </div>
        <FeedRail rail={rail} onFilter={setFilter} />
      </div>
    </PageFrame>
  );
}
