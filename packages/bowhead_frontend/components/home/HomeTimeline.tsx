"use client";

/**
 * Home timeline (FEATURE_HOME_TIMELINE; PRD FR8–FR17, tech design §6 and §9.7): up to three next steps from the
 * person's own records, between the composer and the work brief. A button only fills the composer. With no items,
 * or when the timeline cannot load, the existing proposals block shows instead. While 动态 exists (home_feed), an
 * item that comes from it links to its card and fills the composer with its origin, and a last line names this
 * week's other 动态 cards.
 */
import { Fragment, useCallback, useEffect, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { AppLink, ButtonLink } from "@/components/ui/button-link";
import { formatTimelineDay, timelineFact, timelineLabel, timelinePrompt } from "@/components/home/timeline-copy";
import { useOptionalAuthSession } from "@/lib/auth/auth-session-context";
import { feedItemHref } from "@/lib/feed-api";
import type { HomePrefillOutcome, HomePrefillPayload } from "@/lib/home-prefill";
import {
  fetchHomeTimeline,
  postHomeTimelineAction,
  type HomeTimeline as Timeline,
  type HomeTimelineItem,
  type HomeTimelineMore,
} from "@/lib/home-timeline-api";
import { ApiError } from "@/lib/api-client";
import { toast } from "@/lib/use-toast";
import { withHttpFailureReason } from "@/lib/user-facing-error";

/** What the timeline slot shows: a placeholder, the timeline, or today's proposals. */
export type HomeTimelineView = "loading" | "timeline" | "fallback";

interface HomeTimelineProps {
  workspaceId: string;
  readOnly: boolean;
  onPrefill: (payload: HomePrefillPayload) => HomePrefillOutcome;
  /** Reports which view shows, so proposal impressions count only when the proposals are on screen. */
  onViewChange?: (view: HomeTimelineView) => void;
  /** Today's proposals block, shown when the timeline has nothing or cannot load (FR8, FR22). */
  fallback: ReactNode;
}

type LoadState =
  | { workspaceId: string; status: "loading" }
  | { workspaceId: string; status: "failed" }
  | { workspaceId: string; status: "ready"; timeline: Timeline };

function logActionFailure(action: string, error: unknown): void {
  const requestId = error instanceof ApiError ? error.requestId : undefined;
  console.warn(`home_timeline.${action}_failed`, requestId ?? "");
}

/** Links joined the way the locale joins a list ("A and B", "A、B"). */
function linkList(locale: string, links: { key: string; node: ReactNode }[]): ReactNode {
  let parts: { type: string; value: string }[];
  try {
    parts = new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).formatToParts(links.map((_, index) => String(index)));
  } catch {
    parts = links.flatMap((_, index) => [...(index ? [{ type: "literal", value: ", " }] : []), { type: "element", value: String(index) }]);
  }
  return parts.map((part, index) => {
    if (part.type !== "element") return <Fragment key={`sep-${index}`}>{part.value}</Fragment>;
    const link = links[Number(part.value)];
    return <Fragment key={link.key}>{link.node}</Fragment>;
  });
}

/** The last line (FR8): how many other 动态 cards this week, the newest two linking to their cards. */
function MoreLine({ more, locale }: { more: HomeTimelineMore; locale: string }) {
  const t = useTranslations("homeTimeline");
  const names = more.named.map((name) => ({ key: name.key, node: <AppLink href={feedItemHref(name.key)}>{name.label}</AppLink> }));
  const message = names.length === 0 ? "moreCount" : more.count > names.length ? "more" : "moreAll";
  return (
    <p className="home-timeline-more" data-testid="home-timeline-more">
      {t.rich(message, { count: more.count, names: () => linkList(locale, names) })}{" "}
      <AppLink href="/feed/">{t("viewFeed")}</AppLink>
    </p>
  );
}

export function HomeTimeline({ workspaceId, readOnly, onPrefill, onViewChange, fallback }: HomeTimelineProps) {
  const t = useTranslations("homeTimeline");
  const tHome = useTranslations("home");
  const locale = useLocale();
  const feedEnabled = useOptionalAuthSession()?.me?.capabilities?.home_feed === true;
  const [load, setLoad] = useState<LoadState>({ workspaceId, status: "loading" });
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [filled, setFilled] = useState<ReadonlySet<string>>(() => new Set());
  const [occupiedKey, setOccupiedKey] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoad((current) => (current.workspaceId === workspaceId && current.status === "ready" ? current : { workspaceId, status: "loading" }));
    fetchHomeTimeline(workspaceId, locale, controller.signal)
      .then((timeline) => {
        if (controller.signal.aborted) return;
        setLoad({ workspaceId, status: "ready", timeline });
        setHidden(new Set());
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        logActionFailure("load", error);
        setLoad({ workspaceId, status: "failed" });
      });
    return () => controller.abort();
  }, [locale, reloadKey, workspaceId]);

  const refetch = useCallback(() => setReloadKey((key) => key + 1), []);

  const fill = (item: HomeTimelineItem, fact: string) => {
    const outcome = onPrefill({
      text: timelinePrompt(item, t),
      attachments: item.action.attachments,
      agent: item.action.agent,
      itemKey: item.key,
      origin: feedEnabled && item.feed_key ? { key: item.key, title: fact } : null,
    });
    if (outcome === "occupied") {
      setOccupiedKey(item.key);
      return;
    }
    setOccupiedKey(null);
    setFilled((current) => new Set(current).add(item.key));
    postHomeTimelineAction({ key: item.key, action: "click" }).catch((error: unknown) => logActionFailure("click", error));
  };

  /** Opening a shared page or report is the step itself; the click also finishes the item. */
  const open = (item: HomeTimelineItem) => {
    postHomeTimelineAction({ key: item.key, action: "click" }).catch((error: unknown) => logActionFailure("click", error));
  };

  const restore = (key: string) =>
    setHidden((current) => {
      const next = new Set(current);
      next.delete(key);
      return next;
    });

  const dismiss = async (item: HomeTimelineItem) => {
    setHidden((current) => new Set(current).add(item.key));
    try {
      await postHomeTimelineAction({ key: item.key, action: "dismiss" });
    } catch (error) {
      restore(item.key);
      toast({ kind: "error", text: withHttpFailureReason(t("dismissFailed"), error) });
      return;
    }
    toast({
      kind: "success",
      undo: true,
      text: t("dismissed"),
      durationMs: 8_000,
      action: {
        label: t("undo"),
        onAction: async () => {
          try {
            await postHomeTimelineAction({ key: item.key, action: "undo_dismiss" });
          } catch (error) {
            toast({ kind: "error", text: withHttpFailureReason(t("undoFailed"), error) });
            return;
          }
          restore(item.key);
          refetch();
        },
      },
    });
  };

  const items = load.workspaceId === workspaceId && load.status === "ready"
    ? load.timeline.items.filter((item) => !hidden.has(item.key))
    : [];
  const view: HomeTimelineView = load.workspaceId !== workspaceId || load.status === "loading"
    ? "loading"
    : items.length ? "timeline" : "fallback";
  useEffect(() => {
    onViewChange?.(view);
  }, [onViewChange, view]);

  if (view === "loading") {
    return (
      <section className="home-timeline" aria-labelledby="home-timeline-title" aria-busy="true" data-testid="home-timeline-loading">
        <h2 id="home-timeline-title" className="home-timeline-title">{t(feedEnabled ? "titleWithFeed" : "title")}</h2>
        <div className="home-timeline-placeholder" aria-hidden="true" />
      </section>
    );
  }
  if (view === "fallback") return <>{fallback}</>;
  const timeZone = load.status === "ready" ? load.timeline.tz : "UTC";
  const more = feedEnabled && load.status === "ready" && load.timeline.more && load.timeline.more.count > 0 ? load.timeline.more : null;

  return (
    <section className="home-timeline" aria-labelledby="home-timeline-title" data-testid="home-timeline">
      <h2 id="home-timeline-title" className="home-timeline-title">{t(feedEnabled ? "titleWithFeed" : "title")}</h2>
      <ol className="home-timeline-list">
        {items.map((item) => {
          const label = timelineLabel(item, t);
          const fact = timelineFact(item, t, locale, timeZone);
          const isFilled = filled.has(item.key);
          return (
            <li className="home-timeline-item" key={item.key} data-testid="home-timeline-item">
              <time className="home-timeline-date" dateTime={item.occurred_at}>
                {formatTimelineDay(item.occurred_at, locale, timeZone)}
              </time>
              <div className="home-timeline-body">
                <p className="home-timeline-fact">{fact}</p>
                <div className="home-timeline-actions">
                  {item.action.kind === "open" && item.action.href ? (
                    <ButtonLink variant="secondary" size="sm" href={item.action.href} onClick={() => open(item)}>
                      {label}
                    </ButtonLink>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={readOnly || isFilled}
                      aria-label={isFilled ? undefined : t("fillAria", { label })}
                      onClick={() => fill(item, fact)}
                    >
                      {isFilled ? t("filled") : label}
                    </Button>
                  )}
                  {feedEnabled && item.feed_key ? (
                    <ButtonLink variant="ghost" size="sm" href={feedItemHref(item.feed_key)} data-testid="home-timeline-see-in-feed">
                      {t("seeInFeed")}
                    </ButtonLink>
                  ) : null}
                  <Button
                    className="home-timeline-dismiss"
                    variant="ghost"
                    size="sm"
                    aria-label={t("dismissAria", { label })}
                    onClick={() => void dismiss(item)}
                  >
                    {t("dismiss")}
                  </Button>
                </div>
                {occupiedKey === item.key && !readOnly ? (
                  <p className="home-timeline-hint" role="status" data-testid="home-timeline-occupied">
                    {t("occupied")}
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      {more ? <MoreLine more={more} locale={locale} /> : null}
      {readOnly ? (
        <p className="home-work-proposal-blocked" data-testid="home-timeline-read-only">
          {tHome("proposalsReadOnly")}
        </p>
      ) : null}
    </section>
  );
}
