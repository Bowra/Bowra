/**
 * The 全部技能 list model (Skills page S2, docs/sprints/skills-pages-2026-12-05/tech-design-s2.md §2): which rows each
 * group lists, the one-row-per-name rule for a personal Skill and a Team Skill of the same name (D4), and the filters.
 * Pure, so the page and its tests share one source.
 */

import type { SkillListDTO, SkillSummaryDTO } from "@/lib/api";
import { getCurrentLocale } from "@/lib/locale";
import type { SkillsAddressSpec } from "@/lib/skills-address";
import { CATEGORY_ORDER, skillCategory, skillMatches, type SkillCategory } from "@/lib/skills-meta";
import { deriveTeamSyncStatus, type TeamSyncState, type TeamSyncStatus } from "@/lib/team-skill-approval";
import type { TeamSkillPublic } from "@/lib/workflow-solidify-api";

export type SkillGroupKey = "mine" | "shared" | SkillCategory | "settings_agent";
export const SKILL_GROUP_ORDER: readonly SkillGroupKey[] = ["mine", "shared", ...CATEGORY_ORDER, "settings_agent"];

export type SkillCategoryFilter = "all" | SkillGroupKey;
export type SkillStateFilter = "all" | "enabled" | "disabled" | "attention";
export const SKILL_STATE_FILTERS: readonly SkillStateFilter[] = ["all", "enabled", "disabled", "attention"];

export interface SkillListFilters {
  query: string;
  category: SkillCategoryFilter;
  state: SkillStateFilter;
}

/** A personal or built-in Skill; `team` is the same-name Team Skill's status for a personal Skill (D4). */
export interface SkillRow {
  kind: "skill";
  key: string;
  skill: SkillSummaryDTO;
  team: TeamSyncStatus | null;
  enabled: boolean;
  attention: boolean;
  /** The settings assistant's Skills: listed without a switch (FR3). */
  readOnly: boolean;
}

/** A Team Skill no personal Skill of the viewer names. */
export interface TeamRow {
  kind: "team";
  key: string;
  skill: TeamSkillPublic;
  enabled: boolean;
  attention: boolean;
}

export type SkillListRow = SkillRow | TeamRow;

export interface SkillListGroup {
  key: SkillGroupKey;
  rows: SkillListRow[];
}

/** Team statuses the viewer can act on: submit an update, resubmit, or rename their copy. */
const ATTENTION_TEAM_STATES = new Set<TeamSyncState>(["behind", "rejected", "update_rejected", "name_taken"]);

export function isSettingsAssistantSkill(skill: Pick<SkillSummaryDTO, "name" | "source_type">): boolean {
  return skill.source_type === "builtin" && skill.name.startsWith("settings-");
}

export function teamSkillEnabledForUser(skill: TeamSkillPublic): boolean {
  return (skill.approval || "approved") === "approved" && skill.status === "enabled" && skill.my_enabled !== false;
}

export function parseSkillCategory(value: string | null): SkillCategoryFilter {
  return value && (SKILL_GROUP_ORDER as readonly string[]).includes(value) ? (value as SkillGroupKey) : "all";
}

export function parseSkillState(value: string | null): SkillStateFilter {
  return value && (SKILL_STATE_FILTERS as readonly string[]).includes(value) ? (value as SkillStateFilter) : "all";
}

/** The same-name Team Skill a personal Skill pairs with: the viewer's own first, as the drawer's team status reads it. */
function teamByName(teamSkills: readonly TeamSkillPublic[], meId: string | null): Map<string, TeamSkillPublic> {
  const out = new Map<string, TeamSkillPublic>();
  for (const row of teamSkills) {
    const current = out.get(row.name);
    if (!current || (meId && row.created_by === meId && current.created_by !== meId)) out.set(row.name, row);
  }
  return out;
}

function personalRow(skill: SkillSummaryDTO, team: TeamSkillPublic | undefined, meId: string | null): SkillRow {
  const status = team ? deriveTeamSyncStatus(team, skill.content_sha256, meId) : null;
  const sync = status && status.state !== "none" ? status : null;
  return {
    kind: "skill",
    key: `skill:${skill.name}`,
    skill,
    team: sync,
    enabled: skill.enabled,
    attention: skill.import_status === "pending" || (sync !== null && ATTENTION_TEAM_STATES.has(sync.state)),
    readOnly: false,
  };
}

function builtinRow(skill: SkillSummaryDTO): SkillRow {
  const readOnly = isSettingsAssistantSkill(skill);
  return { kind: "skill", key: `skill:${skill.name}`, skill, team: null, enabled: skill.enabled, attention: false, readOnly };
}

function teamRow(skill: TeamSkillPublic): TeamRow {
  return {
    kind: "team",
    key: `team:${skill.id}`,
    skill,
    enabled: teamSkillEnabledForUser(skill),
    attention: skill.approval === "rejected",
  };
}

function matchesTeam(skill: TeamSkillPublic, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [skill.name, skill.display_name, skill.description].some((text) => (text || "").toLowerCase().includes(q));
}

function matchesState(row: SkillListRow, state: SkillStateFilter): boolean {
  if (state === "all") return true;
  if (state === "attention") return row.attention;
  // A read-only row has no switch, so it is neither on nor off for the viewer.
  if (row.kind === "skill" && row.readOnly) return false;
  return state === "enabled" ? row.enabled : !row.enabled;
}

/**
 * Every group with all its rows, before filters. Team Skills a personal Skill names are left out (the personal row
 * carries their status); other people's waiting or refused submissions belong to the 团队技能 tab's approvals (FR12).
 */
/** The 全部技能 filters in the address (`q`, `category`, `state`; PRD FR6), for `useSkillsAddress`. */
export const SKILL_LIST_ADDRESS: SkillsAddressSpec<SkillListFilters> = {
  keys: ["q", "category", "state"],
  read: (params) => ({ query: params.get("q") ?? "", category: parseSkillCategory(params.get("category")), state: parseSkillState(params.get("state")) }),
  write: (filters, params) => {
    if (filters.query) params.set("q", filters.query);
    if (filters.category !== "all") params.set("category", filters.category);
    if (filters.state !== "all") params.set("state", filters.state);
  },
};

export function buildSkillGroups(data: SkillListDTO, teamSkills: readonly TeamSkillPublic[], meId: string | null): SkillListGroup[] {
  const mine = [...data.user_upload, ...data.user_generated];
  const teamNames = teamByName(teamSkills, meId);
  const personalNames = new Set(mine.map((skill) => skill.name));
  const byKey = new Map<SkillGroupKey, SkillListRow[]>(SKILL_GROUP_ORDER.map((key) => [key, []]));
  for (const skill of mine) byKey.get("mine")?.push(personalRow(skill, teamNames.get(skill.name), meId));
  for (const skill of teamSkills) {
    if (personalNames.has(skill.name)) continue;
    const approved = (skill.approval || "approved") === "approved";
    if (!approved && !(meId && skill.created_by === meId)) continue;
    byKey.get("shared")?.push(teamRow(skill));
  }
  for (const skill of data.builtin) {
    byKey.get(isSettingsAssistantSkill(skill) ? "settings_agent" : skillCategory(skill))?.push(builtinRow(skill));
  }
  return SKILL_GROUP_ORDER.map((key) => ({ key, rows: byKey.get(key) ?? [] }));
}

/** The groups with only the rows the search, category and state filters keep. */
export function filterSkillGroups(
  groups: readonly SkillListGroup[],
  filters: SkillListFilters,
  locale: string = getCurrentLocale(),
): SkillListGroup[] {
  return groups
    .filter((group) => filters.category === "all" || group.key === filters.category)
    .map((group) => ({
      key: group.key,
      rows: group.rows.filter(
        (row) =>
          (row.kind === "team" ? matchesTeam(row.skill, filters.query) : skillMatches(row.skill, filters.query, locale)) &&
          matchesState(row, filters.state),
      ),
    }));
}
