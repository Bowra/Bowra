"use client";

import { useTranslations } from "next-intl";

import { AccessRequestsContent } from "@/components/settings/access-requests-content";
import { SettingsShell } from "@/components/settings/settings-shell";

export default function AccessRequestsPage() {
  const t = useTranslations("settings.accessRequests");
  return (
    // The phone top bar shows the same words as the page H1, so its large title collapses on scroll.
    <SettingsShell active="access-requests" title={t("title")}>
      <AccessRequestsContent />
    </SettingsShell>
  );
}
