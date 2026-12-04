/**
 * Read-only Tools of a built-in Agent (capability picker design §4 S5): which of its manifest Tools a person would
 * recognise, and how they group under the built-in Plugins that bring them. The settings list counts them and the
 * configuration page lists them, so both use these helpers and their numbers match.
 */

import type { AgentAuthoringCatalog, AgentAuthoringSkill } from "@/lib/agents-api";
import type { Locale } from "@/lib/locale";
import { localizedToolText, toolDisplay, TOOL_DISPLAY_TABLE } from "@/lib/tool-display";

/**
 * Runtime aliases the authoring catalog applies too (backend `AUTHORING_LOOKUP_ALIASES`): `python_exec` is the flat
 * entry to the same sandbox that pickers show as `python_sandbox`.
 */
const TOOL_ALIASES: Readonly<Record<string, string>> = { python_exec: "python_sandbox" };

/**
 * The Tools a person would recognise, from the manifest allowlist the server sends. System parts
 * (`subagent_return`, `skill_*`, the Coach and settings internals) are never listed on their own, aliases resolve to
 * the name pickers use, and duplicates are dropped. `null` when the server sent no list (an older server).
 */
export function visibleBuiltinTools(tools: readonly string[] | undefined): string[] | null {
  if (!tools) return null;
  const visible: string[] = [];
  for (const raw of tools) {
    const ref = TOOL_ALIASES[raw] ?? raw;
    // Unknown names stay visible under their stored name rather than being hidden.
    if (TOOL_DISPLAY_TABLE[ref]?.kind === "part") continue;
    if (!visible.includes(ref)) visible.push(ref);
  }
  return visible;
}

export interface BuiltinToolGroup {
  key: string;
  /** The built-in Plugin's localized name; null for Tools that belong to no Plugin. */
  plugin: string | null;
  tools: Array<{ ref: string; name: string }>;
}

type ToolCatalog = Pick<AgentAuthoringCatalog, "tools" | "plugins">;

/**
 * Groups Tools by the built-in Plugin that brings them, in the catalog's Plugin order; a Tool in two Plugins sits
 * under the first. Tools in no Plugin come last. Without a catalog every Tool is in that last group.
 */
export function builtinToolGroups(tools: readonly string[], catalog: ToolCatalog | null, locale: string): BuiltinToolGroup[] {
  const catalogTools = new Map((catalog?.tools ?? []).map((tool) => [tool.stable_ref, tool]));
  const toolName = (ref: string) => {
    const hit = catalogTools.get(ref);
    return hit ? localizedToolText(hit, locale).name : toolDisplay(ref, locale as Locale).label;
  };
  const remaining = new Set(tools);
  const groups: BuiltinToolGroup[] = [];
  for (const plugin of catalog?.plugins?.builtin ?? []) {
    if (plugin.family === "settings") continue;
    const members = plugin.tools.filter((ref) => remaining.has(ref));
    if (members.length === 0) continue;
    for (const ref of members) remaining.delete(ref);
    const listing = plugin.listing[locale] ?? plugin.listing["en-US"];
    groups.push({
      key: plugin.id,
      plugin: listing?.name ?? plugin.name,
      tools: members.map((ref) => ({ ref, name: toolName(ref) })),
    });
  }
  const rest = tools.filter((ref) => remaining.has(ref));
  if (rest.length > 0) groups.push({ key: "none", plugin: null, tools: rest.map((ref) => ({ ref, name: toolName(ref) })) });
  return groups;
}

/** Skills a team-wide built-in Agent may read: built-in or team Skills allowed for everyone in the Team. */
export function teamWideSkills(skills: readonly AgentAuthoringSkill[]): AgentAuthoringSkill[] {
  return skills.filter(
    (skill) => (skill.source_kind === "builtin" || skill.source_kind === "team") && skill.allowed_audiences.includes("teamwide"),
  );
}
