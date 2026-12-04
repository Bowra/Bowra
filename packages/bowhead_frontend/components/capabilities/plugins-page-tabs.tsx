"use client";

import { useTranslations } from "next-intl";

import { PageTabs } from "@/components/shell/page-frame";
import type { MeUser } from "@/lib/auth-api";
import { pluginsHref, type PluginsTab } from "@/lib/plugins-paths";
import { teamRoleForUser } from "@/lib/settings-navigation";

/** Team Plugins are managed by owners and team administrators. */
export function canManageTeamPlugins(me: Pick<MeUser, "team_role" | "is_team_admin"> | null | undefined): boolean {
  const role = teamRoleForUser(me);
  return role === "owner" || role === "team_admin";
}

/** 全部插件 / 团队插件 under the Plugins head; nothing for an account that has only the first. */
export function PluginsPageTabs({ current, me }: { current: PluginsTab; me: MeUser | null | undefined }) {
  const t = useTranslations("sidebar.centers.plugins_tabs");
  if (!canManageTeamPlugins(me)) return null;
  return (
    <PageTabs
      label={t("label")}
      testId="plugins-page-tabs"
      items={(["all", "team"] as const).map((tab) => ({
        key: tab,
        label: t(tab === "team" ? "team" : "all"),
        href: pluginsHref(tab),
        current: tab === current,
      }))}
    />
  );
}
