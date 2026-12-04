"use client";

import { useTranslations } from "next-intl";

import { SettingsPeople } from "@/components/settings/people";
import { TeamSettingsRoute } from "@/components/settings/team-settings-route";
import { SettingsPageHeader } from "@/components/shell/page-frame";

export default function TeamPeopleSettingsPage() {
  const t = useTranslations("settings.people");
  // The route draws the head, so the title stays while the role is checked and when access is denied. SettingsPeople
  // adds its role line and Add action to it (useSettingsHeaderSlot).
  return (
    <TeamSettingsRoute
      active="people"
      title={t("title")}
      header={<SettingsPageHeader eyebrow={t("eyebrow")} title={t("title")} description={t("subtitle")} />}
    >
      <SettingsPeople />
    </TeamSettingsRoute>
  );
}
