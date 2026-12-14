"use client";

/**
 * One 动态 card (FR25): who, one sentence, when, why the reader sees it, and at most one button. A prefill or Agent
 * button stages the step on Home without sending it; an open button goes to the page. A card someone followed up
 * from Home says so and links the conversation.
 */
import { useLocale, useTranslations } from "next-intl";

import { feedActionLabel, feedPrompt, feedSentence, feedWhy } from "@/components/feed/feed-copy";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { AppLink, ButtonLink } from "@/components/ui/button-link";
import { ListTime } from "@/components/ui/list-time";
import { handoffAgentToNewChat, handoffQuestionToNewChat } from "@/lib/composer-handoff";
import type { FeedCard as Card } from "@/lib/feed-api";
import { sessionHref } from "@/lib/session-path";

interface FeedCardProps {
  card: Card;
  /** The reader's name: their own scheduled tasks show their avatar. */
  selfName: string;
  highlighted?: boolean;
  /** The zone the page groups its days in, so the card's date agrees with its day heading. */
  timeZone?: string;
}

function listFormat(locale: string): (items: string[]) => string {
  try {
    const format = new Intl.ListFormat(locale, { style: "long", type: "conjunction" });
    return (items) => format.format(items);
  } catch {
    return (items) => items.join(", ");
  }
}

export function feedCardDomId(key: string): string {
  return `feed-card-${key.replace(/[^A-Za-z0-9_-]/g, "_")}`;
}

export function FeedCard({ card, selfName, highlighted = false, timeZone }: FeedCardProps) {
  const t = useTranslations("feed");
  const locale = useLocale();
  const sentence = feedSentence(card, t);
  const action = card.action;
  const label = feedActionLabel(card, t);
  const own = card.kind === "scheduled_run" || card.kind === "scheduled_alert";

  let button = null;
  if (action && label) {
    if (action.kind === "open" && action.href) {
      button = (
        <ButtonLink variant="secondary" size="sm" href={action.href}>
          {label}
        </ButtonLink>
      );
    } else if (action.kind !== "open") {
      const run = () => {
        const prompt = feedPrompt(card, t, listFormat(locale));
        // Home shows where the step came from and, once it is sent, this card says 已接着做 (FR13, FR28).
        const origin = { key: card.key, title: sentence };
        if (action.kind === "agent" && action.agent) {
          handoffAgentToNewChat({ agentId: action.agent.id, label: action.agent.label, ...(prompt ? { text: prompt } : {}) }, origin);
        } else {
          handoffQuestionToNewChat(prompt, [], origin);
        }
      };
      button = (
        <Button variant="secondary" size="sm" onClick={run}>
          {label}
        </Button>
      );
    }
  }

  return (
    <article className="feed-card" id={feedCardDomId(card.key)} data-highlighted={highlighted || undefined} aria-label={sentence}>
      <Avatar name={own ? selfName : (card.actor?.name ?? t("someone"))} self={own} size={32} />
      <div className="feed-card-body">
        <p className="feed-card-sentence">{sentence}</p>
        <p className="feed-card-meta">
          <ListTime value={card.occurred_at} timeZone={timeZone} />
          <span aria-hidden="true"> · </span>
          <span>
            {t("why.label")}
            {t("why.separator")}
            {feedWhy(card, t)}
          </span>
        </p>
        {card.followed ? (
          <p className="feed-card-followed">
            {t("followed")}
            <span aria-hidden="true"> · </span>
            <AppLink href={sessionHref(card.followed.session_id)}>{t("openConversation")}</AppLink>
          </p>
        ) : null}
      </div>
      {button ? <div className="feed-card-action">{button}</div> : null}
    </article>
  );
}
