"use client";

import { useTranslations } from "next-intl";

import { TeamsIntegrationDetail } from "@/components/settings/teams-integration-detail";
import { TeamSettingsRoute } from "@/components/settings/team-settings-route";
import { SettingsPageHeader } from "@/components/shell/page-frame";
import { BackLink } from "@/components/ui/back-link";

export default function TeamsIntegrationPage() {
  const t = useTranslations("settings.integrations.teams");
  const tCommon = useTranslations("settings.integrations.detail_common");
  // The route draws the head (the product name, not translated), so it stays while the role is checked. The page adds
  // its setup-guide toggle to it (useSettingsHeaderSlot). The top bar repeats the title.
  return (
    <TeamSettingsRoute
      active="integrations"
      title="Microsoft Teams"
      header={
        <SettingsPageHeader
          crumb={<BackLink href="/team/settings/integrations/" label={tCommon("back")} />}
          title="Microsoft Teams"
          description={t("description")}
        />
      }
    >
      <TeamsIntegrationDetail />
    </TeamSettingsRoute>
  );
}
