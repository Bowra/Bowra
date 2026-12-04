"use client";

import { useTranslations } from "next-intl";

import { SettingsPageHeader } from "@/components/shell/page-frame";
import { EmailServiceSettings } from "@/components/settings/email-service-settings";
import { TeamSettingsRoute } from "@/components/settings/team-settings-route";

export default function EmailServicePage() {
  const t = useTranslations("settings.integrations");
  return (
    <TeamSettingsRoute
      active="email-service"
      // The top bar repeats the H1; the head stays while the team role is checked or access is denied.
      title={t("email_title")}
      header={<SettingsPageHeader title={t("email_title")} description={t("email_subtitle")} />}
    >
      <EmailServiceSettings />
    </TeamSettingsRoute>
  );
}
