/**
 * A scheduled task's cadence in words, shared by the Scheduled tasks page, the Plugin detail page's tasks table and
 * the chat card for a task Lead created. Translations come from `settings.scheduled`.
 */
import { formatTime } from "@/lib/locale";

export type ScheduleT = (key: string, values?: Record<string, string | number>) => string;

// Backend concurrently adds weekdays 1-5 and manual @manual support; frontend maps accordingly, assuming backend acceptance.
export const MANUAL_CRON = "@manual";

// cron Sunday=0, Monday=1 … Saturday=6.
export const WEEKDAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type WeekdayKey = (typeof WEEKDAY_KEYS)[number];
export const CRON_TO_WEEKDAY: Record<number, WeekdayKey> = {
  0: "sun", 1: "mon", 2: "tue", 3: "wed", 4: "thu", 5: "fri", 6: "sat",
};

/**
 * A cron wall-clock time in the interface language's clock ("3:00 PM" / "15:00"). The hour and minute are the
 * schedule's own, so they are formatted as-is (UTC in, UTC out) and never shifted into the viewer's time zone.
 */
function cronClock(hour: number, minute: number, locale: string): string {
  return formatTime(Date.UTC(2000, 0, 1, hour, minute), locale, { timeZone: "UTC" });
}

/** cron → readable text in the interface language (list row + readout). @manual → manual. */
export function cronToHuman(cron: string, t: ScheduleT, locale: string): string {
  const c = (cron || "").trim();
  if (c === MANUAL_CRON) return t("human_manual");
  const f = c.split(/\s+/).filter(Boolean);
  if (f.length !== 5) return t("human_cron", { cron: c || "—" });
  const [min, hour, dom, mon, dow] = f;
  if (min === "0" && hour === "*" && dom === "*" && mon === "*" && dow === "*") {
    return t("human_hourly");
  }
  const minN = Number(min);
  const hourN = Number(hour);
  const simpleTime = Number.isInteger(minN) && Number.isInteger(hourN)
    && minN >= 0 && minN <= 59 && hourN >= 0 && hourN <= 23;
  if (!simpleTime) return t("human_cron", { cron: c });
  const time = cronClock(hourN, minN, locale);
  if (dom !== "*" || mon !== "*") return dayOfMonthCadence(c, dom, mon, dow, time, t, locale);
  if (dow === "*") return t("human_daily", { time });
  if (dow === "1-5") return t("human_weekday", { time });
  if (/^[0-6]$/.test(dow)) {
    return t("human_weekly", { weekday: t(`weekday_${CRON_TO_WEEKDAY[Number(dow)]}`), time });
  }
  // Multi-day lists (e.g. 1,3,5) fall back to generic display.
  return t("human_cron", { cron: c });
}

/** The three month sets a quarterly cron uses (`MM HH D 1,4,7,10 *` …), by month of the quarter (1–3). */
export const QUARTER_MONTHS: Record<1 | 2 | 3, readonly number[]> = { 1: [1, 4, 7, 10], 2: [2, 5, 8, 11], 3: [3, 6, 9, 12] };

/** The quarter month (1–3) whose set `months` is, or null. */
export function quarterOf(months: readonly number[]): 1 | 2 | 3 | null {
  const key = [...months].sort((a, b) => a - b).join(",");
  for (const k of [1, 2, 3] as const) if (QUARTER_MONTHS[k].join(",") === key) return k;
  return null;
}

/** A month's name in the interface language ("January", "1月"). */
export function monthName(month: number, locale: string, style: "long" | "short" = "long"): string {
  return new Intl.DateTimeFormat(locale, { month: style, timeZone: "UTC" }).format(Date.UTC(2000, month - 1, 1));
}

/**
 * Day-of-month crons: monthly, last day (`L`), quarterly and yearly, read like the chat tool's readback. A day
 * together with a weekday, a range, a step or another month list stays custom: it is never guessed.
 */
function dayOfMonthCadence(
  cron: string, dom: string, mon: string, dow: string, time: string, t: ScheduleT, locale: string,
): string {
  const last = dom === "L";
  const dayN = Number(dom);
  if (dow !== "*" || !(last || (/^\d{1,2}$/.test(dom) && dayN >= 1 && dayN <= 31))) return t("human_cron", { cron });
  const day = last ? "" : String(dayN);
  if (mon === "*") return last ? t("human_monthly_last", { time }) : t("human_monthly", { day, time });
  if (!/^\d{1,2}(,\d{1,2})*$/.test(mon)) return t("human_cron", { cron });
  const months = [...new Set(mon.split(",").map(Number))].sort((a, b) => a - b);
  if (months.some((m) => m < 1 || m > 12)) return t("human_cron", { cron });
  if (months.length === 1) {
    const values = { month: months[0], monthName: monthName(months[0], locale), day, time };
    return last ? t("human_yearly_last", values) : t("human_yearly", values);
  }
  if (quarterOf(months) === null) return t("human_cron", { cron });
  const values = {
    months: months.join("/"),
    monthNames: months.map((m) => monthName(m, locale, "short")).join("/"),
    day,
    time,
  };
  return last ? t("human_quarterly_last", values) : t("human_quarterly", values);
}

/** The IANA zone as written, or its canonical name when the runtime knows it (aliases compare equal). */
function canonicalZone(zone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return zone;
  }
}

/**
 * The task zone's name in the interface language ("北美太平洋时间", "Pacific Time") when it differs from the
 * viewer's zone; null when they are the same or the task has no zone.
 */
export function scheduleZoneLabel(tz: string | null | undefined, viewerZone: string, locale: string): string | null {
  if (!tz || canonicalZone(tz) === canonicalZone(viewerZone)) return null;
  try {
    const part = new Intl.DateTimeFormat(locale, { timeZone: tz, timeZoneName: "longGeneric" })
      .formatToParts(new Date())
      .find((p) => p.type === "timeZoneName");
    return part?.value || tz;
  } catch {
    return tz;
  }
}

/** The cadence, followed by the task's zone when it differs from the viewer's (list row and chat card). */
export function cadenceWithZone(
  cron: string, tz: string | null | undefined, viewerZone: string, t: ScheduleT, locale: string,
): string {
  const cadence = cronToHuman(cron, t, locale);
  if (cron.trim() === MANUAL_CRON) return cadence;
  const zone = scheduleZoneLabel(tz, viewerZone, locale);
  return zone ? t("cadence_with_zone", { cadence, zone }) : cadence;
}

/** A run time relative to now in the interface language ("in 26 days"); "" when missing or invalid. */
export function formatRelativeRun(iso: string | null | undefined, locale: string, now: number = Date.now()): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const diffMs = d.getTime() - now;
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const abs = Math.abs(diffMs);
  if (abs < 3_600_000) return rtf.format(Math.round(diffMs / 60000), "minute");
  if (abs < 86_400_000) return rtf.format(Math.round(diffMs / 3_600_000), "hour");
  return rtf.format(Math.round(diffMs / 86_400_000), "day");
}
