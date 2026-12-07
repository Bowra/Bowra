/**
 * The Skills page's route tabs: 全部技能 (`/skills/`) for everyone and 团队技能 (`/skills/team/`) for owners and team
 * administrators when team Skills are available. `/team/settings/workflows/` redirects to the team tab.
 */
export type SkillsTab = "all" | "team";

export const TEAM_SKILLS_PATH = "/skills/team/";

export function skillsHref(tab: SkillsTab = "all"): string {
  return tab === "team" ? TEAM_SKILLS_PATH : "/skills/";
}

/** One Skill's drawer on 全部技能: a team Skill id, or a personal Skill's id or name (PRD FR21). */
export function skillHref(ref: string): string {
  return `/skills/?skill=${encodeURIComponent(ref)}`;
}
