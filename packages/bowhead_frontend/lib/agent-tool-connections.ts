import type { AgentAuthoringTool } from "./agents-api";

/** The Team Tools of one connection, as the Agent and Plugin editors group them. */
export interface ToolConnectionGroup {
  id: string;
  name: string;
  tools: AgentAuthoringTool[];
  selectable: boolean;
}

/** Stable connection identity of a Team Tool; null for Bowhead's own Tools. */
export function toolConnectionId(tool: AgentAuthoringTool): string | null {
  if (tool.source_kind !== "team_mcp") return null;
  if (tool.connection_id) return tool.connection_id;
  const parts = tool.stable_ref.split(".");
  return parts.length >= 3 && parts[0] === "teammcp" ? parts[1] : null;
}

/** Team Tools grouped by connection, connections by name and Tools by reference. */
export function groupToolConnections(tools: AgentAuthoringTool[]): ToolConnectionGroup[] {
  const grouped = new Map<string, ToolConnectionGroup>();
  for (const tool of tools) {
    const id = toolConnectionId(tool);
    if (!id) continue;
    const current = grouped.get(id);
    if (current) {
      current.tools.push(tool);
      current.selectable ||= tool.selectable;
      continue;
    }
    grouped.set(id, {
      id,
      name: tool.source_display_name || id,
      tools: [tool],
      selectable: tool.selectable,
    });
  }
  return [...grouped.values()]
    .map((group) => ({ ...group, tools: group.tools.sort((left, right) => left.stable_ref.localeCompare(right.stable_ref)) }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

/** Team Tools of one connection as a picker that lists Tools by name groups them (the creation card's catalog). */
export interface NamedToolConnection<T> {
  id: string;
  /** The connection's display name; null when the authoring catalog does not name it (never shown as the raw id). */
  name: string | null;
  tools: T[];
}

/**
 * Group picker Tools (`teammcp.<connection>.<operation>`) by connection, naming each connection from the authoring
 * catalog. A Team Tool connection is selected as a whole, so a picker that only has flat Tool names still offers one
 * choice per connection. Connections are ordered by name and Tools keep their catalog order.
 */
export function groupToolsByConnection<T extends { tool_name: string }>(
  tools: readonly T[],
  authoringTools: readonly AgentAuthoringTool[] = [],
): NamedToolConnection<T>[] {
  const known = new Map<string, { id: string; name: string | null }>();
  for (const tool of authoringTools) {
    const id = toolConnectionId(tool);
    if (id) known.set(tool.stable_ref, { id, name: tool.source_display_name || null });
  }
  const grouped = new Map<string, NamedToolConnection<T>>();
  for (const tool of tools) {
    const parts = tool.tool_name.split(".");
    const meta = known.get(tool.tool_name);
    const id = meta?.id ?? (parts.length >= 3 && parts[0] === "teammcp" ? parts[1] : tool.tool_name);
    const group = grouped.get(id);
    if (group) group.tools.push(tool);
    else grouped.set(id, { id, name: meta?.name ?? null, tools: [tool] });
  }
  return [...grouped.values()].sort((left, right) => (left.name ?? left.id).localeCompare(right.name ?? right.id));
}
