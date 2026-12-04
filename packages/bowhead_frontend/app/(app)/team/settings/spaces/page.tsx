"use client";

import { useTranslations } from "next-intl";

import { SettingsPageHeader } from "@/components/shell/page-frame";
import { SettingsWorkspaces } from "@/components/settings/workspaces";
import { TeamSettingsRoute } from "@/components/settings/team-settings-route";

export default function TeamSpacesSettingsPage() {
  const t = useTranslations("settings.workspaces");
  return (
    <TeamSettingsRoute
      active="workspaces"
      // The phone top bar shows the same words as the H1, so its large title collapses on scroll.
      title={t("title")}
      header={<SettingsPageHeader title={t("title")} description={t("admin_subtitle")} />}
    >
      <SettingsWorkspaces />
    </TeamSettingsRoute>
  );
}
