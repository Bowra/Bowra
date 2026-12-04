"use client";

import { useTranslations } from "next-intl";

import { SettingsPageHeader } from "@/components/shell/page-frame";
import { ReferenceRetentionSettings } from "@/components/settings/reference-retention";
import { TeamSettingsRoute } from "@/components/settings/team-settings-route";

export default function TeamReferenceRetentionPage() {
  const t = useTranslations("settings.reference_retention");
  return (
    <TeamSettingsRoute
      active="reference-retention"
      // The top bar repeats the H1; the head stays while the team role is checked or access is denied.
      title={t("title")}
      header={<SettingsPageHeader title={t("title")} description={t("description")} />}
    >
      <ReferenceRetentionSettings />
    </TeamSettingsRoute>
  );
}
