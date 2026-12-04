"use client";

import { useTranslations } from "next-intl";

import { SlackIntegrationDetail } from "@/components/settings/slack-integration-detail";
import { SettingsAccessBoundary } from "@/components/settings/access-boundary";
import { SettingsShell } from "@/components/settings/settings-shell";
import { SettingsPageHeader } from "@/components/shell/page-frame";
import { BackLink } from "@/components/ui/back-link";

export default function SlackIntegrationPage() {
  const t = useTranslations("settings.integrations.slack");
  const tCommon = useTranslations("settings.integrations.detail_common");
  // The route draws the head, so the title (the product name, not translated) stays while the role is checked and when
  // access is denied. The top bar repeats it.
  return (
    <SettingsShell
      active="integrations"
      scope="team"
      title="Slack"
      header={
        <SettingsPageHeader
          crumb={<BackLink href="/team/settings/integrations/" label={tCommon("back")} />}
          title="Slack"
          description={t("description")}
        />
      }
    >
      <SettingsAccessBoundary tab="integrations" headed>
        <SlackIntegrationDetail />
      </SettingsAccessBoundary>
    </SettingsShell>
  );
}
