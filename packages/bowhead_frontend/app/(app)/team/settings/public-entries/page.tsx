"use client";

import { useTranslations } from "next-intl";

import { SettingsPageHeader } from "@/components/shell/page-frame";
import { SettingsPublicEntries } from "@/components/settings/public-entries";
import { TeamSettingsRoute } from "@/components/settings/team-settings-route";

export default function TeamPublicEntriesSettingsPage() {
  const t = useTranslations("settings.public_entries");
  return (
    <TeamSettingsRoute
      active="public-entries"
      // The top bar repeats the H1; the head stays while the team role is checked or access is denied.
      title={t("title")}
      header={<SettingsPageHeader title={t("title")} description={t("description")} />}
    >
      <SettingsPublicEntries />
    </TeamSettingsRoute>
  );
}
