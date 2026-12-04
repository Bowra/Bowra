"use client";

import { useTranslations } from "next-intl";

import { PageFrame, SettingsPageHeader } from "@/components/shell/page-frame";
import { SettingsHeaderHost } from "@/components/shell/settings-header-slot";
import { SettingsScheduled } from "@/components/settings/scheduled";

/**
 * Scheduled tasks, a work page under 工作 (P1 tech design §4). Any member of the Space can open it, as before; the API
 * checks Space access. The page draws the head and SettingsScheduled adds the active-task count and its New action
 * through the head slot.
 */
export default function ScheduledTasksPage() {
  const t = useTranslations("settings.scheduled");
  return (
    <PageFrame title={t("title")} width="table">
      <SettingsHeaderHost header={<SettingsPageHeader eyebrow={t("eyebrow")} title={t("title")} description={t("subtitle")} />}>
        <SettingsScheduled />
      </SettingsHeaderHost>
    </PageFrame>
  );
}
