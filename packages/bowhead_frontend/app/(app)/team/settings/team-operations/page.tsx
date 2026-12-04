"use client";

import { useTranslations } from "next-intl";

import { SettingsPageHeader } from "@/components/shell/page-frame";
import { TeamOperationsContent } from "@/components/settings/team-operations-content";
import { TeamSettingsRoute } from "@/components/settings/team-settings-route";

export default function TeamOperationsPage() {
  const t = useTranslations("settings.teamOperations");
  return (
    <TeamSettingsRoute
      active="team-operations"
      // The top bar repeats the H1; the head stays while the team role is checked or access is denied.
      title={t("title")}
      header={<SettingsPageHeader title={t("title")} description={t("subtitle")} />}
    >
      <TeamOperationsContent />
    </TeamSettingsRoute>
  );
}
