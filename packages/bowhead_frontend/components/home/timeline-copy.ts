/**
 * Home timeline copy: the fact sentence, the button label and the message a button fills, from the item's
 * code and record parameters (tech design §9.8). The model never writes the fact; fixed labels and prompts
 * stand in when no model text exists (FR21).
 */
import type { HomeTimelineItem } from "@/lib/home-timeline-api";

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** The calendar day (YYYY-MM-DD) of a moment in a time zone. */
export function localDay(value: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(value);
}

/** The zone itself when the browser knows it, else UTC. */
export function safeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(0);
    return timeZone;
  } catch {
    return "UTC";
  }
}

/** Today, yesterday, or the month and day, in the reader's time zone. */
export function formatTimelineDay(value: string, locale: string, timeZone: string, now: Date = new Date()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const zone = safeZone(timeZone);
  const day = localDay(date, zone);
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (day === localDay(now, zone)) return relative.format(0, "day");
  if (day === localDay(new Date(now.getTime() - 86_400_000), zone)) return relative.format(-1, "day");
  return new Intl.DateTimeFormat(locale, { timeZone: zone, month: "short", day: "numeric" }).format(date);
}

/** Month and year in the reader's time zone, for the span of a repeated task. */
export function formatTimelineMonth(value: string, locale: string, timeZone: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(locale, { timeZone: safeZone(timeZone), year: "numeric", month: "short" }).format(date);
}

function text(value: string | number | undefined): string {
  return value === undefined ? "" : String(value);
}

export function timelineFact(item: HomeTimelineItem, t: Translate, locale: string, timeZone: string): string {
  const params = item.fact.params;
  switch (item.fact.code) {
    case "scheduled_result":
      return t("fact.scheduled_result", { job: text(params.job), summary: text(params.summary) });
    case "agent_new_version": {
      const values = {
        agent: text(params.agent),
        sequence: Number(params.sequence) || 0,
        count: Number(params.count) || 0,
        date: formatTimelineDay(text(params.date), locale, timeZone),
      };
      return params.publisher
        ? t("fact.agent_new_version", { ...values, publisher: text(params.publisher) })
        : t("fact.agent_new_version_unnamed", values);
    }
    case "shared_file":
    case "shared_report":
      return t(`fact.${item.fact.code}`, { actor: text(params.actor), name: text(params.name) });
    case "space_files":
      return t("fact.space_files", { actor: text(params.actor), count: Number(params.count) || 0, space: text(params.space) });
    case "repeat_task":
      return t("fact.repeat_task", {
        count: Number(params.count) || 0,
        title: text(params.title),
        first: formatTimelineMonth(text(params.first), locale, timeZone),
        last: formatTimelineMonth(text(params.last), locale, timeZone),
      });
    case "continue_output":
      return t("fact.continue_output", { name: text(params.name) });
    default:
      return "";
  }
}

export function timelineLabel(item: HomeTimelineItem, t: Translate): string {
  if (item.action.kind === "open") return t(item.fact.code === "shared_report" ? "fixed.shared_report" : "fixed.shared_file");
  if (item.action.source === "model" && item.action.label) return item.action.label;
  return item.type === "scheduled_result" || item.type === "agent_new_version" ? t(`fixed.${item.type}`) : "";
}

/** The message a button fills. With fixed labels only a scheduled result has one; an Agent item fills just the Agent. */
export function timelinePrompt(item: HomeTimelineItem, t: Translate): string {
  if (item.action.source === "model" && item.action.prompt) return item.action.prompt;
  if (item.type === "scheduled_result") {
    return t("fixedPrompt.scheduled_result", { job: text(item.fact.params.job), summary: text(item.fact.params.summary) });
  }
  return "";
}
