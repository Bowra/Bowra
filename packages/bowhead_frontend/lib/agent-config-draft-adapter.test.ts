import { describe, expect, it } from "vitest";

import { agentConfigValueFromDraft, draftDefinitionFromAgentConfigValue, draftToolConnectionIds } from "./agent-config-draft-adapter";

const grant = (name: string) => ({
  skill_ref: { kind: "builtin" as const, id: `builtin:${name}`, name },
  revision: `sha256:${"1".repeat(64)}`, permissions: ["read" as const], distribution: "reference" as const,
});

describe("creation draft ↔ Configure form value", () => {
  it("reads an empty draft as a private, unnamed form", () => {
    const value = agentConfigValueFromDraft({}, { locale: "zh-CN" });
    expect(value).toEqual(expect.objectContaining({
      identifier: "", displayName: "", description: "", systemPrompt: "", outputSchema: "", model: "", maxIterations: 12,
      toolRefs: [], toolConnectionIds: [], skillNames: [], skillGrants: [], pluginIds: [], builtinPluginIds: [],
      audienceMode: "private", userIds: [], groupIds: [], primaryCapabilityRef: null, sourceLocale: "zh-CN",
    }));
  });

  it("maps every field both ways, team connections following the selected Tools", () => {
    const definition = {
      name: "sales-bot", display_name: "销售助手", description: "分析每周销售", system_prompt: "Use evidence.",
      tool_refs: ["teammcp.crm.update", "bi_query", "teammcp.crm.lookup"], skill_grants: [grant("report-writer"), grant("chart-style")],
      capability_ids: ["tcap_sales"], builtin_plugin_ids: ["builtin:data-analysis"], model: null, max_iterations: 8,
      output_schema: { type: "object" }, output_schema_text: '{"type":"object"}', visibility: "creator_only" as const,
    };
    const value = agentConfigValueFromDraft(definition, { locale: "en-US" });
    expect(value).toEqual(expect.objectContaining({
      identifier: "sales-bot", displayName: "销售助手", toolRefs: ["bi_query", "teammcp.crm.lookup", "teammcp.crm.update"],
      toolConnectionIds: ["crm"], skillNames: ["chart-style", "report-writer"], pluginIds: ["tcap_sales"], builtinPluginIds: ["builtin:data-analysis"],
      outputSchema: '{"type":"object"}', model: "", maxIterations: 8,
    }));
    expect(draftDefinitionFromAgentConfigValue(value)).toEqual({
      name: "sales-bot", display_name: "销售助手", description: "分析每周销售", system_prompt: "Use evidence.",
      tool_refs: ["bi_query", "teammcp.crm.lookup", "teammcp.crm.update"], skill_grants: [grant("chart-style"), grant("report-writer")],
      capability_ids: ["tcap_sales"], builtin_plugin_ids: ["builtin:data-analysis"], team_tool_connections: ["crm"],
      max_iterations: 8, model: null, output_schema: { type: "object" }, output_schema_text: '{"type":"object"}', visibility: "creator_only",
    });
  });

  it("keeps a model the draft carries and leaves out what is empty", () => {
    const value = agentConfigValueFromDraft({ model: "analyst", tool_refs: ["bi_query"], output_schema_text: "{not json" }, { locale: "zh-CN" });
    const definition = draftDefinitionFromAgentConfigValue(value);
    expect(definition.model).toBe("analyst");
    // Incomplete input is saved as typed; only a JSON object becomes the schema.
    expect(definition.output_schema_text).toBe("{not json");
    expect(definition.output_schema).toBeNull();
    expect(definition).not.toHaveProperty("builtin_plugin_ids");
    expect(definition).not.toHaveProperty("team_tool_connections");
  });

  it("drops stored Skill operation Tools, which the selected Skills grant", () => {
    expect(agentConfigValueFromDraft({ tool_refs: ["bi_query", "skill_read", "skill_invoke"] }, { locale: "zh-CN" }).toolRefs).toEqual(["bi_query"]);
  });

  it("names a team connection by its Tools' prefix", () => {
    expect(draftToolConnectionIds(["teammcp.crm.lookup", "teammcp.erp.read", "bi_query", "teammcp.bad"])).toEqual(["crm", "erp"]);
  });
});
