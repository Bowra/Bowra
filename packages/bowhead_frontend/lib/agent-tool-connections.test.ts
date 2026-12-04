import { describe, expect, it } from "vitest";

import type { AgentAuthoringTool } from "./agents-api";
import { groupToolsByConnection } from "./agent-tool-connections";

const authoring = (stableRef: string, connectionId: string, name: string) =>
  ({ stable_ref: stableRef, source_kind: "team_mcp", connection_id: connectionId, source_display_name: name }) as unknown as AgentAuthoringTool;

describe("groupToolsByConnection", () => {
  it("groups flat Team Tool names by connection and names them from the authoring catalog", () => {
    const groups = groupToolsByConnection(
      [{ tool_name: "teammcp.ots_1.search" }, { tool_name: "teammcp.ots_2.read" }, { tool_name: "teammcp.ots_1.create" }],
      [authoring("teammcp.ots_1.search", "ots_1", "Notion"), authoring("teammcp.ots_2.read", "ots_2", "Cloudflare docs")],
    );
    expect(groups.map((group) => [group.name, group.tools.map((tool) => tool.tool_name)])).toEqual([
      ["Cloudflare docs", ["teammcp.ots_2.read"]],
      ["Notion", ["teammcp.ots_1.search", "teammcp.ots_1.create"]],
    ]);
  });

  it("groups by the connection id in the Tool name, without naming it, when the authoring catalog has no entry", () => {
    expect(groupToolsByConnection([{ tool_name: "teammcp.crm.getDeal" }]).map((group) => [group.id, group.name])).toEqual([["crm", null]]);
  });
});
