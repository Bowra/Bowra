"use client";

import { CalendarClock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { ChatCard } from "@/components/ui/card";
import { formatShortDateTime } from "@/lib/locale";
import { cadenceWithZone, formatRelativeRun, scheduleZoneLabel, MANUAL_CRON, type ScheduleT } from "@/lib/schedule-cadence";
import { scheduledTasksPath } from "@/lib/scheduled-tasks-path";
import type { ScheduledJobCreatedFacts } from "@/lib/step-facts";
import { useViewerTimeZone } from "@/lib/time-zone";
import { useAppRouter } from "@/lib/use-app-router";

/**
 * "定时任务已设置" under the answer for each task Lead created in the Turn
 * (docs/sprints/scheduled-tasks-optimization-2026-12-07/tech-design.md §2). It shows the snapshot saved with the
 * step (`step_done.facts`), so the live card, a reload and a replay agree; it never queries the task again. Managing
 * the task belongs to the Scheduled tasks page, which the one action opens at the task's row.
 */
export function ScheduledJobCards({ jobs }: { jobs: readonly ScheduledJobCreatedFacts[] | undefined }) {
  if (!jobs?.length) return null;
  return (
    <>
      {jobs.map((job) => (
        <ScheduledJobCard key={job.job_id} job={job} />
      ))}
    </>
  );
}

export function ScheduledJobCard({ job }: { job: ScheduledJobCreatedFacts }) {
  const t = useTranslations("scheduled_job_card");
  const tSchedule = useTranslations("settings.scheduled") as unknown as ScheduleT;
  const locale = useLocale();
  const viewerZone = useViewerTimeZone();
  const router = useAppRouter();
  const manual = job.cron === MANUAL_CRON;
  const zoneDiffers = scheduleZoneLabel(job.tz, viewerZone, locale) !== null;
  const nextTime = job.next_run_at ? formatShortDateTime(job.next_run_at, locale, new Date(), viewerZone) : "";
  const relative = formatRelativeRun(job.next_run_at, locale);
  const steps = job.bound_form
    ? job.bound_name ? t("steps_skill", { name: job.bound_name }) : t("steps_agent")
    : null;
  return (
    <ChatCard
      intent="success"
      icon={CalendarClock}
      eyebrow={t("eyebrow")}
      title={job.name}
      data-testid="scheduled-job-card"
      primary={{
        label: t("open"),
        variant: "secondary",
        onSelect: () => router.push(scheduledTasksPath({ job: job.job_id })),
      }}
    >
      <dl className="ui-card-facts">
        <dt>{t("row_cadence")}</dt>
        <dd>{manual ? t("manual") : cadenceWithZone(job.cron, job.tz, viewerZone, tSchedule, locale)}</dd>
        {!manual && nextTime ? (
          <>
            <dt>{t("row_next")}</dt>
            <dd>
              {zoneDiffers ? t("next_your_time", { time: nextTime }) : nextTime}
              {relative ? ` · ${relative}` : ""}
            </dd>
          </>
        ) : null}
        {steps ? (
          <>
            <dt>{t("row_steps")}</dt>
            <dd>{steps}</dd>
          </>
        ) : null}
        <dt>{t("row_result")}</dt>
        <dd>{t(job.session_strategy === "anchor" ? "result_anchor" : "result_fresh")}</dd>
        {job.notify_email_count > 0 ? (
          <>
            <dt>{t("row_notify")}</dt>
            <dd>{t("notify", { count: job.notify_email_count })}</dd>
          </>
        ) : null}
      </dl>
    </ChatCard>
  );
}
