/**
 * The 团队技能 list model (Skills page S3, docs/sprints/skills-pages-2026-12-05/tech-design-s3.md §3): which team Skills
 * the table lists, the 状态 and 受众 filters and their address. Pure, so the page and its tests share one source.
 *
 * A first submission waiting for approval is listed only in the approvals section; a rejected first submission only
 * under 状态 = 已退回 (PRD FR10, FR12). An approved Skill with an update under review stays in the table.
 */

import type { Audience } from "@/lib/content-share-api";
import type { SkillsAddressSpec } from "@/lib/skills-address";
import { teamSkillAudience } from "@/lib/team-skill-audience";
import { humanizeSkillSlug } from "@/lib/skills-meta";
import type { TeamSkillPublic } from "@/lib/workflow-solidify-api";

export type TeamSkillStateFilter = "all" | "enabled" | "disabled" | "rejected";
export const TEAM_SKILL_STATE_FILTERS: readonly TeamSkillStateFilter[] = ["all", "enabled", "disabled", "rejected"];

export type TeamSkillAudienceFilter = "all" | Audience;
export const TEAM_SKILL_AUDIENCE_FILTERS: readonly TeamSkillAudienceFilter[] = ["all", "team_wide", "custom", "private"];

export interface TeamSkillListFilters {
  query: string;
  state: TeamSkillStateFilter;
  audience: TeamSkillAudienceFilter;
}

function pick<T extends string>(value: string | null, allowed: readonly T[]): T {
  return value && (allowed as readonly string[]).includes(value) ? (value as T) : ("all" as T);
}

/** The 团队技能 filters in the address (`q`, `state`, `audience`), for `useSkillsAddress`. */
export const TEAM_SKILL_LIST_ADDRESS: SkillsAddressSpec<TeamSkillListFilters> = {
  keys: ["q", "state", "audience"],
  read: (params) => ({
    query: params.get("q") ?? "",
    state: pick(params.get("state"), TEAM_SKILL_STATE_FILTERS),
    audience: pick(params.get("audience"), TEAM_SKILL_AUDIENCE_FILTERS),
  }),
  write: (filters, params) => {
    if (filters.query) params.set("q", filters.query);
    if (filters.state !== "all") params.set("state", filters.state);
    if (filters.audience !== "all") params.set("audience", filters.audience);
  },
};

export function teamSkillApproval(skill: Pick<TeamSkillPublic, "approval">): string {
  return skill.approval || "approved";
}

/** First submissions and update candidates waiting for an owner or administrator. */
export function waitingApprovals(skills: readonly TeamSkillPublic[]): TeamSkillPublic[] {
  return skills.filter((skill) => teamSkillApproval(skill) === "pending" || skill.candidate_state === "pending");
}

/**
 * Who a team Skill reaches, as an administrator reads it: 全团队, 指定 N 人 or 仅创建者. The share dialog's badge says
 * "仅自己" from the owner's side, which would misread on someone else's Skill.
 */
export function teamSkillAudienceLabel(
  t: (key: "team.audience_team_wide" | "team.audience_custom_n" | "team.audience_private", values?: { n: number }) => string,
  skill: Pick<TeamSkillPublic, "audience" | "visibility" | "share_count">,
): string {
  const audience = teamSkillAudience(skill);
  if (audience === "custom") return t("team.audience_custom_n", { n: skill.share_count ?? 0 });
  return audience === "team_wide" ? t("team.audience_team_wide") : t("team.audience_private");
}

/** The row's 状态: on or off for the team, or a rejected first submission. */
export function teamSkillRowState(skill: Pick<TeamSkillPublic, "approval" | "status">): Exclude<TeamSkillStateFilter, "all"> {
  if (teamSkillApproval(skill) === "rejected") return "rejected";
  return skill.status === "enabled" ? "enabled" : "disabled";
}

export function teamSkillTitle(skill: Pick<TeamSkillPublic, "display_name" | "name">): string {
  return skill.display_name?.trim() || humanizeSkillSlug(skill.name);
}

function matches(skill: TeamSkillPublic, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return true;
  return [skill.name, skill.display_name ?? "", teamSkillTitle(skill), skill.description ?? ""].some((text) => text.toLocaleLowerCase().includes(needle));
}

/**
 * `rows` in the order of `placed` (ids from the last render), so a refresh after the viewer's own change (a switch, an
 * edit) never moves a row under the pointer. Rows `placed` does not know, such as a just-approved Skill, come first in
 * their own order.
 */
export function keepRowOrder<T extends { id: string }>(rows: readonly T[], placed: readonly string[]): T[] {
  const rank = new Map(placed.map((id, index) => [id, index]));
  const fresh = rows.filter((row) => !rank.has(row.id));
  const known = rows.filter((row) => rank.has(row.id)).sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  return [...fresh, ...known];
}

/** The table's rows after the filters, newest change first. */
export function filterTeamSkills(skills: readonly TeamSkillPublic[], filters: TeamSkillListFilters): TeamSkillPublic[] {
  return skills
    .filter((skill) => {
      if (teamSkillApproval(skill) === "pending") return false;
      const state = teamSkillRowState(skill);
      if (filters.state === "all" ? state === "rejected" : state !== filters.state) return false;
      if (filters.audience !== "all" && teamSkillAudience(skill) !== filters.audience) return false;
      return matches(skill, filters.query);
    })
    .sort((a, b) => (b.last_changed_at ?? b.updated_at ?? "").localeCompare(a.last_changed_at ?? a.updated_at ?? ""));
}

