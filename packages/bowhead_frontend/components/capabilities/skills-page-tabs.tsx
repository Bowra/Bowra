"use client";

import { useTranslations } from "next-intl";

import { PageTabs } from "@/components/shell/page-frame";
import type { MeUser } from "@/lib/auth-api";
import { teamRoleForUser } from "@/lib/settings-navigation";
import { skillsHref, type SkillsTab } from "@/lib/skills-paths";

/** Team Skills are managed by owners and team administrators, and only when the team has team Skills. */
export function canManageTeamSkills(me: Pick<MeUser, "team_role" | "is_team_admin" | "capabilities"> | null | undefined): boolean {
  const role = teamRoleForUser(me);
  return (role === "owner" || role === "team_admin") && Boolean(me?.capabilities?.workflow_creator);
}

/** 全部技能 / 团队技能 under the Skills head; nothing for an account that has only the first. */
export function SkillsPageTabs({ current, me }: { current: SkillsTab; me: MeUser | null | undefined }) {
  const t = useTranslations("skills_page");
  if (!canManageTeamSkills(me)) return null;
  return (
    <PageTabs
      label={t("tabs_label")}
      testId="skills-page-tabs"
      items={(["all", "team"] as const).map((tab) => ({
        key: tab,
        label: t(tab === "team" ? "tab_team" : "tab_all"),
        href: skillsHref(tab),
        current: tab === current,
      }))}
    />
  );
}
