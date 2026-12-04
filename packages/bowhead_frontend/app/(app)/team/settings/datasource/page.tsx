"use client";

import { useTranslations } from "next-intl";

import { SettingsDatarcConnections } from "@/components/settings/datarc-connections";
import { TeamSettingsRoute } from "@/components/settings/team-settings-route";
import { SettingsPageHeader } from "@/components/shell/page-frame";

export default function TeamDatasourceSettingsPage() {
  const t = useTranslations("settings.datarc");
  // The route draws the head, so the title stays while the role is checked and when access is denied.
  // SettingsDatarcConnections adds its Add action to it (useSettingsHeaderSlot).
  return (
    <TeamSettingsRoute
      active="datasource"
      title={t("title")}
      header={<SettingsPageHeader title={t("title")} description={t("subtitle")} />}
    >
      <SettingsDatarcConnections />
    </TeamSettingsRoute>
  );
}
