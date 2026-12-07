/**
 * The Plugin detail page's contents, composed from reads members already have (plugins page S2, tech design §3.4):
 * the Tools and Skills a Plugin brings, each with the Tools and Skills pages' names, risk, approval and team state,
 * and the parts of a change-history line. Pure functions; the page translates.
 */
import type { AgentAuthoringCatalog, AgentAuthoringSkill, AgentAuthoringTool } from "./agents-api";
import type { BuiltinPluginState, BuiltinToolState, ToolRisk } from "./builtin-resources-api";
import type { Locale } from "./locale";
import { authoringSkillDescription, authoringSkillTitle, skillCategory, type SkillCategory } from "./skills-meta";
import type { TeamPluginRevisionChange } from "./team-plugins-api";
import { TOOL_DISPLAY_TABLE, localizedToolText, toolDisplay } from "./tool-display";

/** One team state per row, in the order someone reads it: missing first, usable last. */
export type PluginToolState = "missing" | "not_in_deployment" | "team_off" | "needs_setup" | "locked" | "ready";

export type PluginToolSource =
  | { kind: "builtin_plugin"; name: string }
  | { kind: "builtin_other" }
  | { kind: "connection"; id: string | null; name: string };

export interface PluginToolRow {
  ref: string;
  name: string;
  description: string;
  /** A reference shown as is (no readable name): monospace. */
  mono: boolean;
  source: PluginToolSource;
  risk: ToolRisk | "unknown";
  approvalRequired: boolean;
  state: PluginToolState;
  /**
   * The built-in Tool's team state, for its readiness note and switch; null for connection Tools or when unread. When
   * read it decides 团队已关闭, since the catalog's list is from page load and a switch on this page changes it.
   */
  builtin: BuiltinToolState | null;
  /** The catalog row of a connection Tool, for its locked reason. */
  catalog: AgentAuthoringTool | null;
}

/**
 * The Tools a built-in Plugin's team switch covers: those of its Tools the team state lists, in that list's order. The
 * Plugins list and the detail page both count 已开启 n/N and decide on or off from this set (plugins page S4), so the
 * two pages never disagree; a declared Tool this deployment does not register is not switchable and is left out.
 */
export function builtinPluginTools(plugin: Pick<BuiltinPluginState, "tools">, states: readonly BuiltinToolState[] | null): BuiltinToolState[] {
  if (!states) return [];
  const own = new Set(plugin.tools);
  return states.filter((tool) => own.has(tool.name));
}

/**
 * A built-in Plugin's team state from its switchable Tools: 团队已关闭 when every one is off (or the server says the team
 * turned them all off), 已开启 on/total when only some are, on when all are. `total` is 0 when the Tool states are
 * unknown or the Plugin has none to switch; it then has neither switch nor state badge.
 */
export function builtinPluginTeamState(
  plugin: Pick<BuiltinPluginState, "tools_disabled_by_team">,
  tools: readonly Pick<BuiltinToolState, "enabled">[],
): { on: number; total: number; teamOff: boolean; partlyOn: boolean } {
  const total = tools.length;
  const on = tools.filter((tool) => tool.enabled).length;
  const teamOff = Boolean(plugin.tools_disabled_by_team) || (total > 0 && on === 0);
  return { on, total, teamOff, partlyOn: !teamOff && total > 0 && on < total };
}

/** A built-in Plugin's name and description in the interface language, falling back to English and then its id. */
export function builtinPluginListing(plugin: Pick<BuiltinPluginState, "name" | "listing">, locale: Locale): { name: string; description: string } {
  const listing = plugin.listing[locale] ?? plugin.listing["en-US"];
  return { name: listing?.name || plugin.name, description: listing?.description ?? "" };
}

const CONNECTION_PREFIX = "teammcp.";

function connectionIdOf(ref: string): string | null {
  return ref.startsWith(CONNECTION_PREFIX) ? ref.split(".")[1] || null : null;
}

/**
 * The Tools table rows, in the Plugin's own order. `groupOf` maps a built-in Tool to its built-in Plugin (the Tools
 * page's `toolGroups()`), `other` when it belongs to none. `states` is null when the team state could not be read.
 */
export function pluginToolRows({
  refs,
  catalog,
  states,
  groupOf,
  locale,
}: {
  refs: readonly string[];
  catalog: Pick<AgentAuthoringCatalog, "tools" | "team_disabled_tools" | "deployment_unavailable_tools"> | null;
  states: readonly BuiltinToolState[] | null;
  groupOf: (ref: string) => string;
  locale: Locale;
}): PluginToolRow[] {
  const byRef = new Map((catalog?.tools ?? []).map((tool) => [tool.stable_ref, tool]));
  const stateOf = new Map((states ?? []).map((tool) => [tool.name, tool]));
  const teamOff = new Set(catalog?.team_disabled_tools ?? []);
  const absent = new Set(catalog?.deployment_unavailable_tools ?? []);
  return refs.map((ref) => {
    const listed = byRef.get(ref) ?? null;
    const builtinTool = listed ? listed.source_kind === "native" : !ref.startsWith(CONNECTION_PREFIX);
    if (!builtinTool) {
      if (!listed) {
        return {
          ref,
          name: ref,
          description: "",
          mono: true,
          source: { kind: "connection", id: connectionIdOf(ref), name: "" },
          risk: "unknown",
          approvalRequired: false,
          state: "missing",
          builtin: null,
          catalog: null,
        };
      }
      const text = localizedToolText(listed, locale);
      return {
        ref,
        name: text.name,
        description: text.description,
        mono: !/\s/.test(text.name),
        source: { kind: "connection", id: listed.connection_id ?? connectionIdOf(ref), name: listed.source_display_name ?? "" },
        risk: listed.risk ?? "unknown",
        approvalRequired: Boolean(listed.approval_required),
        state: listed.locked_reason || !listed.selectable ? "locked" : "ready",
        builtin: null,
        catalog: listed,
      };
    }
    const state = stateOf.get(ref) ?? null;
    const display = toolDisplay(ref, locale);
    const known = display.label !== ref;
    const text = known ? { name: display.label, description: display.blurb } : listed ? localizedToolText(listed, locale) : { name: ref, description: "" };
    const readiness = state?.readiness;
    const group = groupOf(ref);
    return {
      ref,
      name: text.name,
      description: text.description,
      mono: !known && !listed,
      source: group === "other" ? { kind: "builtin_other" } : { kind: "builtin_plugin", name: group },
      risk: state?.risk ?? listed?.risk ?? TOOL_DISPLAY_TABLE[ref]?.risk ?? "unknown",
      approvalRequired: Boolean(listed?.approval_required),
      state:
        absent.has(ref) || readiness?.state === "not_in_deployment"
          ? "not_in_deployment"
          : (state ? !state.enabled : teamOff.has(ref))
            ? "team_off"
            : readiness && readiness.state !== "ready"
              ? "needs_setup"
              : "ready",
      builtin: state,
      catalog: listed,
    };
  });
}

export interface PluginSkillRow {
  id: string;
  name: string;
  description: string;
  kind: "builtin" | "team";
  /** The Skills page's category for built-in Skills; team Skills read 团队技能. */
  category: SkillCategory | "team";
  /** Team Skills only; null when unknown. */
  author: string | null;
  /** Team Skills, owners and team administrators only. */
  approvedAt: string | null;
  /** The Skill's linked Tools, each marked when the Plugin does not bring it. */
  linkedTools: { ref: string; inPlugin: boolean }[];
  /** No longer offered by the catalog: the row names the reference only. */
  missing: boolean;
}

function skillNameFromRef(id: string): string {
  return id.includes(":") ? id.slice(id.indexOf(":") + 1) : id;
}

/** The Skills table rows, in the Plugin's own order; `ids` are `skill_ref.id` values. */
export function pluginSkillRows({
  ids,
  kindOf,
  catalog,
  toolRefs,
  locale,
}: {
  ids: readonly string[];
  /** The grant's kind when known (Team Plugins store whole grants); built-in Plugins grant built-in Skills. */
  kindOf: (id: string) => "builtin" | "team";
  catalog: Pick<AgentAuthoringCatalog, "skills"> | null;
  toolRefs: readonly string[];
  locale: Locale;
}): PluginSkillRow[] {
  const byId = new Map<string, AgentAuthoringSkill>((catalog?.skills ?? []).map((skill) => [skill.grant.skill_ref.id, skill]));
  const brought = new Set(toolRefs);
  return ids.map((id) => {
    const skill = byId.get(id);
    const kind = skill ? (skill.source_kind === "team" ? "team" : "builtin") : kindOf(id);
    const name = skill ? authoringSkillTitle(skill, locale) : skillNameFromRef(id);
    return {
      id,
      name,
      description: skill ? authoringSkillDescription(skill, locale) : "",
      kind,
      category: kind === "team" ? "team" : skillCategory({ name: skill?.name ?? skillNameFromRef(id), category: undefined }),
      author: kind === "team" ? (skill?.author_name ?? null) : null,
      approvedAt: kind === "team" ? (skill?.approved_at ?? null) : null,
      linkedTools: (skill?.linked_tools ?? []).map((ref) => ({ ref, inPlugin: brought.has(ref) })),
      missing: !skill,
    };
  });
}

/**
 * Readable names for Tool references and Skill ids outside the tables (linked Tools, change history): the Tools page's
 * label for built-in Tools, the catalog's name for the rest, else the reference itself.
 */
export function pluginNames(catalog: Pick<AgentAuthoringCatalog, "tools" | "skills"> | null, locale: Locale) {
  const tools = new Map((catalog?.tools ?? []).map((tool) => [tool.stable_ref, tool]));
  const skills = new Map((catalog?.skills ?? []).map((skill) => [skill.grant.skill_ref.id, skill]));
  return {
    tool(ref: string): string {
      const display = toolDisplay(ref, locale);
      if (display.label !== ref) return display.label;
      const listed = tools.get(ref);
      return listed ? localizedToolText(listed, locale).name : ref;
    },
    skill(id: string): string {
      const listed = skills.get(id);
      return listed ? authoringSkillTitle(listed, locale) : skillNameFromRef(id);
    },
  };
}

/** One part of a change-history line; the page joins the parts with "；". */
export type RevisionChangePart =
  | { kind: "created"; tools: number; skills: number }
  | { kind: "unchanged" }
  | { kind: "added" | "removed"; tools: string[]; skills: string[] }
  | { kind: "updated"; skills: string[] }
  | { kind: "renamed"; from: string }
  | { kind: "description" };

export function revisionChangeParts(change: TeamPluginRevisionChange): RevisionChangePart[] {
  if (change.kind === "created") return [{ kind: "created", tools: change.tools, skills: change.skills }];
  if (change.kind === "unchanged") return [{ kind: "unchanged" }];
  const parts: RevisionChangePart[] = [];
  if (change.tools_added.length || change.skills_added.length) parts.push({ kind: "added", tools: change.tools_added, skills: change.skills_added });
  if (change.tools_removed.length || change.skills_removed.length) {
    parts.push({ kind: "removed", tools: change.tools_removed, skills: change.skills_removed });
  }
  if (change.skills_updated.length) parts.push({ kind: "updated", skills: change.skills_updated });
  if (change.renamed_from !== null) parts.push({ kind: "renamed", from: change.renamed_from });
  if (change.description_changed) parts.push({ kind: "description" });
  // A save whose stored contents differ only in ways no column names (for example Skill permissions order).
  return parts.length ? parts : [{ kind: "unchanged" }];
}
