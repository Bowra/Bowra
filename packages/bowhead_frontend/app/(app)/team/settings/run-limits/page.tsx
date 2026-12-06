"use client";

import { useTranslations } from "next-intl";

import { SettingsPageHeader } from "@/components/shell/page-frame";
import { RunLimitsSettings } from "@/components/settings/run-limits-settings";
import { TeamSettingsRoute } from "@/components/settings/team-settings-route";

/** Team settings › AI & Data › Run limits (IA P3 R1): the limits every Agent's Turn runs under. */
export default function TeamRunLimitsPage() {
  const t = useTranslations("settings.run_limits");
  return (
    <TeamSettingsRoute
      active="run-limits"
      // The top bar repeats the H1; the head stays while the team role is checked or access is denied.
      title={t("title")}
      header={<SettingsPageHeader title={t("title")} description={t("description")} />}
    >
      <RunLimitsSettings />
    </TeamSettingsRoute>
  );
}
