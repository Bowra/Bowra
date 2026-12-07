/**
 * The Plugin editor's composition (plugins page S3, technical design §2 and §3.6): built-in Tool groups that add up
 * to the Tools page's groups, Skill groups in the Skills page's categories, what a save would change, the items under
 * 保存前看一眼, and which selected items a refused save names. Pure functions; the form translates.
 */
import { OTHER_TOOL_GROUP, toolGroupOrder, toolGroups } from "@/components/ui/resource-picker";

import type { AgentAuthoringCatalog, AgentExactSkillGrant } from "./agents-api";
import type { BuiltinToolState } from "./builtin-resources-api";
import type { Locale } from "./locale";
import { pluginSkillRows, type PluginSkillRow } from "./plugin-detail";
import { CATEGORY_ORDER, type SkillCategory } from "./skills-meta";
import type { TeamPlugin, TeamPluginRevisionChange } from "./team-plugins-api";
import { visibleBuiltinToolStates } from "./tool-display";

type GroupCatalog = Pick<AgentAuthoringCatalog, "tools" | "plugins" | "team_disabled_tools">;

export interface EditorToolGroup {
  /** `builtin:<plugin name>`, or `builtin:other` for Tools no built-in Plugin brings. */
  key: string;
  /** The built-in Plugin's name (its catalog id without `builtin:`); null for 其他. */
  plugin: string | null;
  /** The group's Tools the editor offers, in catalog order: M in 已选 n/M. */
  refs: string[];
  /** Tools page rows of this group the editor leaves out, by the Tools page's state. */
  teamOff: number;
  needsSetup: number;
  helperOnly: number;
}

/**
 * Built-in Tool groups for the editor (FR21, T1). Groups follow the catalog's general built-in Plugins, the family
 * the Tools page groups by. Every Tools page row of a group is either offered or counted once as 团队已关闭,
 * 需要设置 or 仅内置助手使用, so the counts add up to the Tools page's rows; Tools this deployment lacks are on
 * neither page. Without the team state (`states` null) the team-off count comes from the catalog and the other two
 * read 0.
 */
export function editorToolGroups({
  catalog,
  states,
  googleWorkspace,
}: {
  catalog: GroupCatalog;
  states: readonly BuiltinToolState[] | null;
  googleWorkspace: boolean;
}): EditorToolGroup[] {
  const general = (catalog.plugins?.builtin ?? []).filter((plugin) => plugin.family === "general");
  const grouping = general.map((plugin) => ({ kind: "builtin" as const, id: plugin.id, tools: plugin.tools }));
  const groupOf = toolGroups(grouping);
  const offered = catalog.tools.filter((tool) => tool.source_kind === "native").map((tool) => tool.stable_ref);
  const offeredSet = new Set(offered);
  const rows = states ? visibleBuiltinToolStates(states, googleWorkspace).filter((tool) => !offeredSet.has(tool.name)) : null;
  const groups: EditorToolGroup[] = [];
  for (const key of toolGroupOrder(grouping)) {
    const left = (rows ?? []).filter((tool) => groupOf(tool.name) === key);
    // The Tools page's state order: 团队已关闭 first, then 仅内置助手使用 for Tools only the built-in helpers run;
    // anything else the editor does not offer waits for setup (an unconfigured WeCom robot, for example).
    const teamOff = rows ? left.filter((tool) => !tool.enabled).length : (catalog.team_disabled_tools ?? []).filter((ref) => groupOf(ref) === key).length;
    const helperOnly = left.filter((tool) => tool.enabled && tool.agent_selectable === false).length;
    const needsSetup = left.length - left.filter((tool) => !tool.enabled).length - helperOnly;
    const refs = offered.filter((ref) => groupOf(ref) === key);
    if (!refs.length && !teamOff && !needsSetup && !helperOnly) continue;
    groups.push({ key: `builtin:${key}`, plugin: key === OTHER_TOOL_GROUP ? null : key, refs, teamOff, needsSetup, helperOnly });
  }
  return groups;
}

export interface EditorSkillGroup {
  key: "team" | SkillCategory;
  rows: PluginSkillRow[];
}

/** Every Skill a Plugin may bring (team and built-in, never personal), in 团队技能 then the Skills page's categories. */
export function editorSkillGroups({
  catalog,
  toolRefs,
  locale,
}: {
  catalog: Pick<AgentAuthoringCatalog, "skills">;
  toolRefs: readonly string[];
  locale: Locale;
}): EditorSkillGroup[] {
  const ids = catalog.skills.filter((skill) => skill.source_kind !== "user").map((skill) => skill.grant.skill_ref.id);
  const rows = pluginSkillRows({ ids, kindOf: () => "builtin", catalog, toolRefs, locale });
  return (["team", ...CATEGORY_ORDER] as const)
    .map((key) => ({ key, rows: rows.filter((row) => row.category === key) }))
    .filter((group) => group.rows.length > 0);
}

export interface EditorDraft {
  name: string;
  description: string;
  tools: readonly string[];
  skills: readonly AgentExactSkillGrant[];
}

/** Selected Skills whose stored grant is older than the catalog's: saving moves them to the latest revision (B5). */
export function newerSkillIds(skills: readonly AgentExactSkillGrant[], catalog: Pick<AgentAuthoringCatalog, "skills"> | null): string[] {
  if (!catalog) return [];
  const current = new Map(catalog.skills.map((skill) => [skill.grant.skill_ref.id, skill.grant.revision]));
  return skills.filter((grant) => current.has(grant.skill_ref.id) && current.get(grant.skill_ref.id) !== grant.revision).map((grant) => grant.skill_ref.id);
}

/** What saving the draft would change against the saved revision, in the change history's shape. */
export function selectionChange(saved: TeamPlugin, draft: EditorDraft, catalog: Pick<AgentAuthoringCatalog, "skills"> | null): TeamPluginRevisionChange {
  const savedTools = new Set(saved.tool_refs);
  const draftTools = new Set(draft.tools);
  const savedSkills = new Set(saved.skill_grants.map((grant) => grant.skill_ref.id));
  const draftSkills = new Set(draft.skills.map((grant) => grant.skill_ref.id));
  const newer = new Set(newerSkillIds(saved.skill_grants, catalog));
  const change: TeamPluginRevisionChange = {
    kind: "changed",
    tools_added: draft.tools.filter((ref) => !savedTools.has(ref)),
    tools_removed: saved.tool_refs.filter((ref) => !draftTools.has(ref)),
    skills_added: [...draftSkills].filter((id) => !savedSkills.has(id)),
    skills_removed: [...savedSkills].filter((id) => !draftSkills.has(id)),
    skills_updated: [...draftSkills].filter((id) => savedSkills.has(id) && newer.has(id)),
    renamed_from: draft.name.trim() !== saved.name ? saved.name : null,
    description_changed: draft.description.trim() !== saved.description,
  };
  return change;
}

export type BeforeSaveItem =
  | { kind: "newer_skill"; skill: string }
  | { kind: "agents"; enabled: boolean; count: number | null }
  | { kind: "changes"; revision: number; change: TeamPluginRevisionChange }
  | { kind: "approval"; tools: string[] }
  | { kind: "linked_missing"; skill: string; tools: string[] };

/**
 * 保存前看一眼 (FR22): only what applies, in reading order. `changed` is whether the draft differs from the saved
 * Plugin; `agents` is how many Agents select it (null when that could not be read; ignored for a new Plugin).
 */
export function beforeSaveItems({
  saved,
  draft,
  catalog,
  changed,
  agents,
}: {
  saved: TeamPlugin | null;
  draft: EditorDraft;
  catalog: Pick<AgentAuthoringCatalog, "tools" | "skills"> | null;
  changed: boolean;
  agents: number | null;
}): BeforeSaveItem[] {
  const items: BeforeSaveItem[] = newerSkillIds(draft.skills, catalog).map((skill) => ({ kind: "newer_skill", skill }));
  if (saved && changed) {
    items.push({ kind: "agents", enabled: saved.status === "active", count: agents });
    items.push({ kind: "changes", revision: saved.revision, change: selectionChange(saved, draft, catalog) });
  }
  if (!catalog) return items;
  const selected = new Set(draft.tools);
  const approval = catalog.tools.filter((tool) => selected.has(tool.stable_ref) && tool.approval_required).map((tool) => tool.stable_ref);
  if (approval.length) items.push({ kind: "approval", tools: draft.tools.filter((ref) => approval.includes(ref)) });
  const skills = new Map(catalog.skills.map((skill) => [skill.grant.skill_ref.id, skill]));
  for (const grant of draft.skills) {
    const missing = (skills.get(grant.skill_ref.id)?.linked_tools ?? []).filter((ref) => !selected.has(ref));
    if (missing.length) items.push({ kind: "linked_missing", skill: grant.skill_ref.id, tools: missing });
  }
  return items;
}

export type RefusedReason = "team_off" | "not_in_deployment" | "unavailable";

export interface RefusedSelection {
  tools: { ref: string; reason: RefusedReason }[];
  skills: string[];
}

/** Save failures that name selected items; the form finds them in a fresh catalog. */
export const SELECTION_REFUSAL_CODES: ReadonlySet<string> = new Set([
  "capability_tool_unavailable",
  "tool_disabled_by_team",
  "tool_not_in_deployment",
  "capability_skill_unavailable",
]);

/**
 * The selected items a save would refuse, by the server's own rule (`team_plugins._check_resources`): a new pick of a
 * Tool the team turned off or this deployment lacks (one the saved revision already has stays), a Tool the catalog
 * no longer offers, and a Skill it no longer offers.
 */
export function refusedSelection({
  catalog,
  tools,
  skills,
  savedTools,
}: {
  catalog: Pick<AgentAuthoringCatalog, "tools" | "skills" | "team_disabled_tools" | "deployment_unavailable_tools">;
  tools: readonly string[];
  skills: readonly AgentExactSkillGrant[];
  savedTools: readonly string[];
}): RefusedSelection {
  const selectable = new Set(catalog.tools.filter((tool) => tool.selectable).map((tool) => tool.stable_ref));
  const teamOff = new Set(catalog.team_disabled_tools ?? []);
  const absent = new Set(catalog.deployment_unavailable_tools ?? []);
  const saved = new Set(savedTools);
  const refusedTools: RefusedSelection["tools"] = [];
  for (const ref of tools) {
    if (teamOff.has(ref) || absent.has(ref)) {
      if (!saved.has(ref)) refusedTools.push({ ref, reason: absent.has(ref) ? "not_in_deployment" : "team_off" });
    } else if (!selectable.has(ref)) {
      refusedTools.push({ ref, reason: "unavailable" });
    }
  }
  const offered = new Set(catalog.skills.filter((skill) => skill.source_kind !== "user").map((skill) => skill.grant.skill_ref.id));
  return { tools: refusedTools, skills: skills.map((grant) => grant.skill_ref.id).filter((id) => !offered.has(id)) };
}
