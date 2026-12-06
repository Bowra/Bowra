"use client";

/**
 * The Connections page's 团队连接 tab (`/connections/team/`): owners and team administrators add, sign in, refresh,
 * choose Tools for and turn on or off the team's MCP, OpenAPI and built-in service connections here, under the same head
 * and sidebar item as 我的连接 (IA P2 tech design §3). The management component is the one the former
 * `/team/settings/tools/` route hosted; its 添加连接 action goes into this head.
 */
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { SettingsHeaderHost } from "@/components/shell/settings-header-slot";
import { PageFrame, PageHeader } from "@/components/shell/page-frame";
import { ToolsManager, ToolsSettingsHeader } from "@/components/settings/tools/tools-manager";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/state-block";
import { connectionsHref } from "@/lib/connections-paths";
import { useAppRouter } from "@/lib/use-app-router";
import { CapabilityMeGate } from "./capability-me";
import { ConnectionsPageTabs, canManageTeamConnections } from "./connections-page-tabs";
import styles from "./capability-center.module.css";

export function TeamConnectionsPage() {
  const t = useTranslations("sidebar.centers");
  const tabs = useTranslations("sidebar.centers.connections_tabs");
  const router = useAppRouter();
  const setupReturn = useTranslations("settings.setup_return");
  const title = t("connections");
  // Team setup links the team data source with ?from=setup; the page offers the way back like a settings page does.
  const [fromSetup, setFromSetup] = useState(false);
  useEffect(() => setFromSetup(new URLSearchParams(window.location.search).get("from") === "setup"), []);
  return (
    <PageFrame title={title} width="table">
      <CapabilityMeGate>
        {(me) =>
          canManageTeamConnections(me) ? (
            <section className={styles.content} aria-label={tabs("team")} data-testid="team-connections-page">
              <SettingsHeaderHost header={<ToolsSettingsHeader title={title} />}>
                <ConnectionsPageTabs current="team" me={me} />
                {fromSetup && me.capabilities?.team_onboarding ? (
                  // There when the page opens (the user came from team setup), so it is read in order, not announced.
                  <Banner
                    announce="off"
                    data-testid="settings-setup-return"
                    actions={<Button size="sm" onClick={() => router.push("/setup")}>{setupReturn("action")}</Button>}
                  >
                    {setupReturn("context")}
                  </Banner>
                ) : null}
                <ToolsManager />
              </SettingsHeaderHost>
            </section>
          ) : (
            // Answer to a direct visit by someone who may not manage team connections; the tab is not offered to them.
            <section className={styles.content} aria-label={title}>
              <PageHeader title={title} />
              <EmptyState
                kind="forbidden"
                title={tabs("denied_title")}
                body={tabs("denied_body")}
                primaryAction={{ label: tabs("denied_action"), onClick: () => router.push(connectionsHref("mine")) }}
                data-testid="team-connections-denied"
              />
            </section>
          )
        }
      </CapabilityMeGate>
    </PageFrame>
  );
}
