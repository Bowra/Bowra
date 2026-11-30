"use client";

import { useTranslations } from "next-intl";

import { PersonalCapabilityPage } from "@/components/capabilities/personal-capability-page";
import { PageHeader } from "@/components/shell/page-frame";
import { GoogleConnectionCard } from "@/components/settings/google-connection-card";
import { PersonalMcpSettings } from "@/components/settings/personal-mcp-settings";

export default function ConnectionsPage() {
  const t = useTranslations("sidebar");
  const personal = useTranslations("personalMcp");
  const title = t("personal_connections");
  // The H1 repeats the top-bar title (large-title pattern); its description says who sees these connections.
  // Each section gates itself: Google on the team's Google connection, personal MCP on its license.
  return (
    <PersonalCapabilityPage mobileTitle={title} width="table">
      <PageHeader title={title} description={personal("privacy")} />
      <GoogleConnectionCard />
      <PersonalMcpSettings />
    </PersonalCapabilityPage>
  );
}
