/**
 * 动态 copy: a card's sentence, its 「为什么你会看到」 line, its button label and the message the button fills, and the
 * day groups (tech design §9.8). 动态 never calls the model: a card uses the Home timeline's text for the same item
 * when it exists, else the kind's fixed label and message.
 */
import { localDay, safeZone } from "@/components/home/timeline-copy";
import type { FeedCard } from "@/lib/feed-api";

type Translate = (key: string, values?: Record<string, string | number>) => string;

function text(value: string | number | undefined): string {
  return value === undefined ? "" : String(value);
}

/** The card's one sentence. */
export function feedSentence(card: FeedCard, t: Translate): string {
  const actor = card.actor?.name ?? t("someone");
  const name = card.object.label;
  switch (card.kind) {
    case "scheduled_run":
      return t("card.scheduled_run", { job: name, summary: text(card.params.summary) });
    case "scheduled_alert":
      return t("card.scheduled_alert", { job: name });
    case "shared_to_you":
      return t(card.object.kind === "report" ? "card.shared_report" : "card.shared_file", { actor, name });
    case "agent_new_version":
      return t("card.agent_version", { actor, agent: name, sequence: Number(card.params.sequence ?? 2) });
    case "team_agent_or_skill":
      if (card.object.kind === "skill") return t("card.skill", { actor, name });
      return Number(card.params.sequence ?? 1) > 1
        ? t("card.agent_version", { actor, agent: name, sequence: Number(card.params.sequence) })
        : t("card.agent_release", { actor, agent: name });
    case "team_tool":
      return t(card.object.kind === "plugin" ? "card.plugin" : "card.tool", { actor, name });
    case "space_files":
      return t("card.space_files", { actor, count: card.count, space: name });
    case "kb_shared_to_space":
      return t("card.kb_shared", { actor, name, space: text(card.params.space) });
    case "member_joined":
      return t("card.member_joined", { actor, space: name });
  }
}

/** Why the reader sees this card. */
export function feedWhy(card: FeedCard, t: Translate): string {
  const params = card.why.params;
  switch (card.why.code) {
    case "used_agent":
      return t("why.used_agent", { count: Number(params.count ?? 0) });
    case "in_space":
    case "shared_to_space":
      return t(`why.${card.why.code}`, { space: text(params.space) });
    default:
      return t(`why.${card.why.code}`);
  }
}

/** The button label: the timeline's text for the same item, else the kind's fixed label. */
export function feedActionLabel(card: FeedCard, t: Translate): string {
  const action = card.action;
  if (!action) return "";
  if (action.source === "model" && action.label) return action.label;
  switch (card.kind) {
    case "shared_to_you":
      return t(card.object.kind === "report" ? "action.shared_report" : "action.shared_file");
    case "team_agent_or_skill":
      return t("action.try");
    case "team_tool":
      return t("action.try");
    default:
      return t(`action.${card.kind}`);
  }
}

/** The message a prefill or Agent button stages on Home; nothing is sent until the person sends it. */
export function feedPrompt(card: FeedCard, t: Translate, list: (items: string[]) => string): string {
  const action = card.action;
  if (!action || action.kind === "open") return "";
  if (action.source === "model" && action.prompt) return action.prompt;
  switch (card.kind) {
    case "scheduled_run":
      return t("prompt.scheduled_run", { job: card.object.label, summary: text(card.params.summary) });
    case "space_files":
      return t("prompt.space_files", {
        actor: card.actor?.name ?? t("someone"),
        space: card.object.label,
        files: list(card.object.names),
        count: card.count,
      });
    case "kb_shared_to_space":
      return t("prompt.kb_shared", { name: card.object.label });
    default:
      return "";
  }
}

export type FeedDayGroup = "today" | "yesterday" | "earlier" | "date";

/** 今天, 昨天, 本周早些时候 (the five days before), then the date, in the reader's time zone (FR25). */
export function feedDayGroup(value: string, timeZone: string, now: Date = new Date()): { group: FeedDayGroup; day: string } {
  const zone = safeZone(timeZone);
  const date = new Date(value);
  const day = Number.isNaN(date.getTime()) ? "" : localDay(date, zone);
  const back = (days: number) => localDay(new Date(now.getTime() - days * 86_400_000), zone);
  if (day === back(0)) return { group: "today", day };
  if (day === back(1)) return { group: "yesterday", day };
  if (day >= back(6)) return { group: "earlier", day };
  return { group: "date", day };
}

/** The heading of a day group. */
export function feedDayLabel(group: FeedDayGroup, sample: string, timeZone: string, locale: string, t: Translate): string {
  if (group !== "date") return t(`day.${group}`);
  const date = new Date(sample);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(locale, { timeZone: safeZone(timeZone), month: "long", day: "numeric" }).format(date);
}
