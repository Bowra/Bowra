"use client";

import { useTranslations } from "next-intl";
import { SettingsShell } from "@/components/settings/settings-shell";
import { TeamPluginsContent } from "@/components/settings/team-plugins-content";
import { SettingsPageHeader } from "@/components/shell/page-frame";

export default function TeamPluginsPage() {
  const t = useTranslations("settings.team_capabilities");
  // The route draws the head, so the title stays while the team role is checked; the return link to the Capability
  // Center sits in its crumb, and the page adds New plugin to it.
  return (
    <SettingsShell
      active="capabilities"
      title={t("title")}
      header={<SettingsPageHeader title={t("title")} description={t("intro")} />}
    >
      <TeamPluginsContent />
    </SettingsShell>
  );
}
