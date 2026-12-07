"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { CapabilityMeGate } from "@/components/capabilities/capability-me";
import {
  ConnectionsPageTabs,
  canManageTeamConnections,
  hasPersonalConnections,
} from "@/components/capabilities/connections-page-tabs";
import { PersonalCapabilityPage } from "@/components/capabilities/personal-capability-page";
import { PageHeader } from "@/components/shell/page-frame";
import { GoogleConnectionCard } from "@/components/settings/google-connection-card";
import { PersonalMcpSettings } from "@/components/settings/personal-mcp-settings";
import { BackLink } from "@/components/ui/back-link";
import { EmptyState } from "@/components/ui/state-block";
import { connectionsHref, myConnectionLanding } from "@/lib/connections-paths";
import { useAppRouter } from "@/lib/use-app-router";

/** The Connections page's 我的连接 tab; owners and team administrators also get the 团队连接 tab (IA P2 §3). */
export default function ConnectionsPage() {
  const t = useTranslations("sidebar.centers");
  const tabs = useTranslations("sidebar.centers.connections_tabs");
  const personal = useTranslations("personalMcp");
  const tools = useTranslations("settings.tools");
  const router = useAppRouter();
  const title = t("connections");
  // Opened from the Tools page (S5): 返回工具 returns to its list. Read in an effect, since an in-app link renders the
  // page before the address changes.
  const [toolsReturn, setToolsReturn] = useState<string | null>(null);
  useEffect(() => setToolsReturn(myConnectionLanding(window.location.search).back), []);
  // The H1 repeats the top-bar title (large-title pattern); its description says who sees these connections.
  // Each section gates itself: Google on the team's Google connection, personal MCP on its license.
  return (
    <PersonalCapabilityPage mobileTitle={title} width="table">
      <PageHeader
        title={title}
        description={personal("privacy")}
        crumb={toolsReturn ? <BackLink href={toolsReturn} label={tools("back_to_tools")} /> : undefined}
      />
      <CapabilityMeGate>
        {(me) => (
          <>
            <ConnectionsPageTabs current="mine" me={me} />
            {hasPersonalConnections(me) ? (
              <>
                <GoogleConnectionCard />
                <PersonalMcpSettings />
              </>
            ) : canManageTeamConnections(me) ? (
              // An administrator reaches this tab from the sidebar even when the team offers no personal connection.
              <EmptyState
                title={tabs("mine_none_title")}
                body={tabs("mine_none_body")}
                primaryAction={{ label: tabs("open_team"), onClick: () => router.push(connectionsHref("team")) }}
                data-testid="my-connections-none"
              />
            ) : (
              <EmptyState title={tabs("mine_none_title")} body={tabs("mine_none_member_body")} data-testid="my-connections-none" />
            )}
          </>
        )}
      </CapabilityMeGate>
    </PersonalCapabilityPage>
  );
}
