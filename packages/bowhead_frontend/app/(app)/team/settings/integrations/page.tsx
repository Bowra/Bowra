"use client";

import { useTranslations } from "next-intl";

import { SettingsIntegrations } from "@/components/settings/integrations";
import { TeamSettingsRoute } from "@/components/settings/team-settings-route";
import { SettingsPageHeader } from "@/components/shell/page-frame";

export default function TeamIntegrationsSettingsPage() {
  const t = useTranslations("settings.integrations");
  // The route draws the head, so the title stays while the role is checked and when access is denied.
  // SettingsIntegrations adds its Refresh action to it (useSettingsHeaderSlot).
  return (
    <TeamSettingsRoute
      active="integrations"
      title={t("title")}
      header={<SettingsPageHeader title={t("title")} description={t("overview_description")} />}
    >
      <SettingsIntegrations />
    </TeamSettingsRoute>
  );
}
