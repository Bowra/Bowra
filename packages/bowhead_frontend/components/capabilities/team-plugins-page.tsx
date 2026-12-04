"use client";

/**
 * The Plugins page's 团队插件 tab (`/capabilities/plugins/team/`): owners and team administrators create, edit, turn on
 * or off and delete team Plugins here, under the same head and sidebar item as the catalog (IA P1 tech design §6). The
 * management component is the one the Canvas Plugin editor also hosts; its New plugin action goes into this head.
 */
import { useTranslations } from "next-intl";

import { SettingsHeaderHost } from "@/components/shell/settings-header-slot";
import { PageFrame, PageHeader, SettingsPageHeader } from "@/components/shell/page-frame";
import { TeamPluginsContent } from "@/components/settings/team-plugins-content";
import { EmptyState } from "@/components/ui/state-block";
import { pluginsHref } from "@/lib/plugins-paths";
import { useAppRouter } from "@/lib/use-app-router";
import { CapabilityMeGate } from "./capability-me";
import { PluginsPageTabs, canManageTeamPlugins } from "./plugins-page-tabs";
import styles from "./capability-center.module.css";

export function TeamPluginsPage() {
  const t = useTranslations("sidebar.centers");
  const tabs = useTranslations("sidebar.centers.plugins_tabs");
  const team = useTranslations("settings.team_capabilities");
  const router = useAppRouter();
  const title = t("capabilities_catalog");
  return (
    <PageFrame title={title}>
      <CapabilityMeGate>
        {(me) =>
          canManageTeamPlugins(me) ? (
            <section className={styles.content} aria-label={tabs("team")} data-testid="team-plugins-page">
              <SettingsHeaderHost header={<SettingsPageHeader title={title} description={team("intro")} />}>
                <PluginsPageTabs current="team" me={me} />
                <TeamPluginsContent />
              </SettingsHeaderHost>
            </section>
          ) : (
            // Answer to a direct visit by someone who may not manage team Plugins; the tab itself is not offered to them.
            <section className={styles.content} aria-label={title}>
              <PageHeader title={title} />
              <EmptyState
                kind="forbidden"
                title={tabs("denied_title")}
                body={tabs("denied_body")}
                primaryAction={{ label: tabs("denied_action"), onClick: () => router.push(pluginsHref("all")) }}
                data-testid="team-plugins-denied"
              />
            </section>
          )
        }
      </CapabilityMeGate>
    </PageFrame>
  );
}
