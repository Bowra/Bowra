"use client";

import { useTranslations } from "next-intl";

import { SettingsPageHeader } from "@/components/shell/page-frame";
import { FeedbackInboxContent } from "@/components/settings/feedback-inbox-content";
import { TeamSettingsRoute } from "@/components/settings/team-settings-route";

export default function TeamFeedbackInboxPage() {
  const t = useTranslations("settings.feedbackInbox");
  return (
    <TeamSettingsRoute
      active="feedback-inbox"
      // The top bar repeats the H1; the head stays while the team role is checked or access is denied.
      title={t("title")}
      header={<SettingsPageHeader title={t("title")} description={t("subtitle")} />}
    >
      <FeedbackInboxContent />
    </TeamSettingsRoute>
  );
}
