"use client";

import { useTranslations } from "next-intl";

import { PageTabs } from "@/components/shell/page-frame";
import type { MeUser } from "@/lib/auth-api";
import { connectionsHref, type ConnectionsTab } from "@/lib/connections-paths";
import { teamRoleForUser } from "@/lib/settings-navigation";

/** Team connections are managed by owners and team administrators. */
export function canManageTeamConnections(me: Pick<MeUser, "team_role" | "is_team_admin"> | null | undefined): boolean {
  const role = teamRoleForUser(me);
  return role === "owner" || role === "team_admin";
}

/** Whether the team offers the account any personal connection (personal MCP or a Google sign-in). */
export function hasPersonalConnections(me: Pick<MeUser, "capabilities"> | null | undefined): boolean {
  return Boolean(me?.capabilities?.personal_mcp || me?.capabilities?.google_workspace);
}

/** 我的连接 / 团队连接 under the Connections head; nothing for an account that has only the first. */
export function ConnectionsPageTabs({ current, me }: { current: ConnectionsTab; me: MeUser | null | undefined }) {
  const t = useTranslations("sidebar.centers.connections_tabs");
  if (!canManageTeamConnections(me)) return null;
  return (
    <PageTabs
      label={t("label")}
      testId="connections-page-tabs"
      items={(["mine", "team"] as const).map((tab) => ({
        key: tab,
        label: t(tab),
        href: connectionsHref(tab),
        current: tab === current,
      }))}
    />
  );
}
