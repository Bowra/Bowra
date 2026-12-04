"use client";

import { useTranslations } from "next-intl";

import { SettingsScheduled } from "@/components/settings/scheduled";
import { TeamSettingsRoute } from "@/components/settings/team-settings-route";
import { SettingsPageHeader } from "@/components/shell/page-frame";

export default function TeamScheduledSettingsPage() {
  const t = useTranslations("settings.scheduled");
  // The route draws the head, so the title stays while the role is checked. SettingsScheduled adds the active-task
  // count and its New action to it (useSettingsHeaderSlot).
  return (
    <TeamSettingsRoute
      active="scheduled"
      title={t("title")}
      header={<SettingsPageHeader eyebrow={t("eyebrow")} title={t("title")} description={t("subtitle")} />}
    >
      <SettingsScheduled />
    </TeamSettingsRoute>
  );
}
