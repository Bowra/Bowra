"use client";

import { useLocale, useTranslations } from "next-intl";

import { MANUAL_CRON, cronToHuman, scheduleZoneLabel, type ScheduleT } from "@/lib/schedule-cadence";

/**
 * A task's cadence in the interface language, followed by the task's zone when it differs from the viewer's (list row
 * and chat card). The zone and its brackets are one inline block, so a narrow line breaks before the brackets instead
 * of inside the zone's name.
 */
export function ScheduleCadence({ cron, tz, viewerZone }: { cron: string; tz: string | null | undefined; viewerZone: string }) {
  const t = useTranslations("settings.scheduled");
  const locale = useLocale();
  const cadence = cronToHuman(cron, t as unknown as ScheduleT, locale);
  const zone = cron.trim() === MANUAL_CRON ? null : scheduleZoneLabel(tz, viewerZone, locale);
  if (!zone) return <>{cadence}</>;
  return (
    <>
      {t.rich("cadence_with_zone", {
        cadence,
        zone,
        zone_block: (chunks) => <span className="schedule-zone-label">{chunks}</span>,
      })}
    </>
  );
}
