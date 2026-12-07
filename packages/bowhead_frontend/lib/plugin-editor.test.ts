import { describe, expect, it } from "vitest";
import { toolGroups } from "@/components/ui/resource-picker";
import type { AgentAuthoringBuiltinPlugin, AgentAuthoringCatalog, AgentAuthoringSkill, AgentAuthoringTool, AgentExactSkillGrant } from "./agents-api";
import type { BuiltinToolState } from "./builtin-resources-api";
import { beforeSaveItems, editorSkillGroups, editorToolGroups, refusedSelection, selectionChange } from "./plugin-editor";
import type { TeamPlugin } from "./team-plugins-api";
import { visibleBuiltinToolStates } from "./tool-display";

function tool(stable_ref: string, extra: Partial<AgentAuthoringTool> = {}): AgentAuthoringTool {
  return {
    stable_ref,
    display_name: stable_ref,
    description: "",
    source_kind: "native",
    source_display_name: null,
    capability_classes: [],
    risk: "read",
    selectable: true,
    locked_reason: null,
    approval_required: false,
    confirmation_summary: null,
    ...extra,
  } as AgentAuthoringTool;
}

function skill(id: string, extra: Partial<AgentAuthoringSkill> = {}): AgentAuthoringSkill {
  const kind = id.startsWith("builtin:") ? "builtin" : "team";
  const name = id.slice(id.indexOf(":") + 1);
  return {
    name,
    display_name: name,
    description: "",
    source_kind: kind,
    linked_tools: [],
    allowed_audiences: ["teamwide"],
    grant: { skill_ref: { kind, id, name }, permissions: ["read"], revision: "sha256:new", distribution: "reference" },
    ...extra,
  } as AgentAuthoringSkill;
}

function grant(id: string, revision = "sha256:new"): AgentExactSkillGrant {
  const kind = id.startsWith("builtin:") ? "builtin" : "team";
  return { skill_ref: { kind, id, name: id.slice(id.indexOf(":") + 1) }, permissions: ["read"], revision, distribution: "reference" } as AgentExactSkillGrant;
}

function builtinPlugin(name: string, tools: string[], family: "general" | "settings" = "general"): AgentAuthoringBuiltinPlugin {
  return { id: `builtin:${name}`, name, version: 1, tools, ready: true, unavailable_tools: [], selectable: true, locked_reason: null, team_disabled: false, family, listing: {}, prompt_modules: [] };
}

function state(name: string, extra: Partial<BuiltinToolState> = {}): BuiltinToolState {
  return { name, risk: "read", enabled: true, readiness: { state: "ready", reason: null }, agent_selectable: true, ...extra };
}

function plugin(extra: Partial<TeamPlugin> = {}): TeamPlugin {
  return {
    id: "tcap_shop",
    team_id: "team_1",
    name: "Shop analysis",
    description: "Orders",
    status: "active",
    revision: 3,
    row_version: 4,
    content_hash: "h",
    tool_refs: ["web_search"],
    skill_grants: [grant("builtin:docx", "sha256:old")],
    agent_count: 2,
    ...extra,
  };
}

describe("editorToolGroups", () => {
  // web-research: two offered, four turned off by the team, one deployment lacks (on neither page).
  // reports-canvas: offered tools plus edit_chart, which only the built-in helpers run.
  // A settings-family Plugin that lists web_search must not take it out of web-research.
  const plugins = [
    builtinPlugin("config-tools", ["web_search"], "settings"),
    builtinPlugin("web-research", ["web_search", "web_fetch", "web_extract", "web_map", "web_crawl", "web_deep_research", "web_absent"]),
    builtinPlugin("reports-canvas", ["add_chart", "edit_chart"]),
    builtinPlugin("messaging", ["wecom_notify"]),
  ];
  const catalog = {
    tools: [tool("web_search"), tool("web_fetch"), tool("add_chart"), tool("python_exec"), tool("teammcp.tsrc_shop.orders", { source_kind: "team_mcp" })],
    plugins: { builtin: plugins, team: [] },
    team_disabled_tools: ["web_extract", "web_map", "web_crawl", "web_deep_research"],
    deployment_unavailable_tools: ["web_absent"],
  } as unknown as AgentAuthoringCatalog;
  // /builtin-tools leaves out what the deployment lacks; wecom_notify waits for a robot to be set up.
  const states = [
    state("web_search"),
    state("web_fetch"),
    ...["web_extract", "web_map", "web_crawl", "web_deep_research"].map((name) => state(name, { enabled: false })),
    state("add_chart"),
    state("edit_chart", { agent_selectable: false }),
    state("wecom_notify", { readiness: { state: "needs_team_setup", reason: "wecom_not_configured" } }),
    state("python_exec"),
  ];

  it("counts every Tools page row of a group once: offered, team-off, waiting for setup or helper-only", () => {
    const groups = editorToolGroups({ catalog, states, googleWorkspace: false });
    expect(groups.map((group) => [group.key, group.refs, group.teamOff, group.needsSetup, group.helperOnly])).toEqual([
      ["builtin:web-research", ["web_search", "web_fetch"], 4, 0, 0],
      ["builtin:reports-canvas", ["add_chart"], 0, 0, 1],
      ["builtin:messaging", [], 0, 1, 0],
      ["builtin:other", ["python_exec"], 0, 0, 0],
    ]);
    // The Tools page groups the same rows with the same rule (general Plugins only).
    const groupOf = toolGroups(plugins.filter((item) => item.family === "general").map((item) => ({ kind: "builtin" as const, id: item.id, tools: item.tools })));
    const toolsPage = visibleBuiltinToolStates(states, false);
    for (const group of groups) {
      const key = group.key.slice("builtin:".length);
      expect(group.refs.length + group.teamOff + group.needsSetup + group.helperOnly).toBe(toolsPage.filter((row) => groupOf(row.name) === key).length);
    }
    expect(groups.flatMap((group) => group.refs)).not.toContain("web_absent");
    expect(groups.find((group) => group.key === "builtin:other")?.plugin).toBeNull();
  });

  it("falls back to the catalog's team-off list when the team state could not be read", () => {
    const groups = editorToolGroups({ catalog, states: null, googleWorkspace: false });
    expect(groups.map((group) => [group.key, group.teamOff, group.needsSetup, group.helperOnly])).toEqual([
      ["builtin:web-research", 4, 0, 0],
      ["builtin:reports-canvas", 0, 0, 0],
      ["builtin:other", 0, 0, 0],
    ]);
  });
});

describe("editorSkillGroups", () => {
  it("lists team Skills first, then built-in Skills in the Skills page's categories, never personal ones", () => {
    const catalog = { skills: [skill("builtin:pptx"), skill("team:weekly", { author_name: "Lin" }), skill("builtin:docx"), skill("user:mine", { source_kind: "user" })] } as unknown as AgentAuthoringCatalog;
    const groups = editorSkillGroups({ catalog, toolRefs: [], locale: "en-US" });
    expect(groups[0]).toMatchObject({ key: "team", rows: [{ id: "team:weekly", author: "Lin" }] });
    expect(groups.flatMap((group) => group.rows.map((row) => row.id))).toEqual(["team:weekly", "builtin:pptx", "builtin:docx"]);
    expect(groups.slice(1).every((group) => group.key === "documents")).toBe(true);
  });
});

describe("selectionChange and beforeSaveItems", () => {
  const catalog = {
    tools: [tool("web_search"), tool("python_exec"), tool("shop_refund", { risk: "external_write", approval_required: true })],
    skills: [skill("builtin:docx", { linked_tools: ["python_exec"] }), skill("team:weekly")],
  } as unknown as AgentAuthoringCatalog;

  it("names what a save changes, including a Skill moving to its newer version", () => {
    const draft = { name: "Shop", description: "Orders", tools: ["python_exec"], skills: [grant("builtin:docx", "sha256:old"), grant("team:weekly")] };
    expect(selectionChange(plugin(), draft, catalog)).toEqual({
      kind: "changed",
      tools_added: ["python_exec"],
      tools_removed: ["web_search"],
      skills_added: ["team:weekly"],
      skills_removed: [],
      skills_updated: ["builtin:docx"],
      renamed_from: "Shop analysis",
      description_changed: false,
    });
  });

  it("lists only what applies, in reading order", () => {
    const draft = { name: "Shop analysis", description: "Orders", tools: ["web_search", "shop_refund"], skills: [grant("builtin:docx", "sha256:old")] };
    const items = beforeSaveItems({ saved: plugin(), draft, catalog, changed: true, agents: 2 });
    expect(items.map((item) => item.kind)).toEqual(["newer_skill", "agents", "changes", "approval", "linked_missing"]);
    expect(items[1]).toEqual({ kind: "agents", enabled: true, count: 2 });
    expect(items[3]).toEqual({ kind: "approval", tools: ["shop_refund"] });
    expect(items[4]).toEqual({ kind: "linked_missing", skill: "builtin:docx", tools: ["python_exec"] });
  });

  it("says a turned-off Plugin affects no one, leaves out an unread count, and skips both for a new Plugin or no changes", () => {
    const draft = { name: "Shop analysis", description: "Edited", tools: ["web_search"], skills: [] };
    expect(beforeSaveItems({ saved: plugin({ status: "disabled", skill_grants: [] }), draft, catalog, changed: true, agents: null })[0]).toEqual({
      kind: "agents",
      enabled: false,
      count: null,
    });
    expect(beforeSaveItems({ saved: null, draft, catalog, changed: true, agents: 3 })).toEqual([]);
    expect(beforeSaveItems({ saved: plugin({ skill_grants: [] }), draft, catalog, changed: false, agents: 3 })).toEqual([]);
  });
});

describe("refusedSelection", () => {
  it("finds every selected item a save would refuse, keeping Tools the saved revision already has", () => {
    const catalog = {
      tools: [tool("web_search"), tool("teammcp.tsrc_shop.refund", { source_kind: "team_mcp", selectable: false })],
      skills: [skill("builtin:docx"), skill("user:mine", { source_kind: "user" })],
      team_disabled_tools: ["web_map", "web_crawl"],
      deployment_unavailable_tools: ["web_absent"],
    } as unknown as AgentAuthoringCatalog;
    const refused = refusedSelection({
      catalog,
      tools: ["web_search", "web_map", "web_crawl", "web_absent", "teammcp.tsrc_shop.refund", "teammcp.tsrc_gone.search"],
      skills: [grant("builtin:docx"), grant("team:retired"), grant("user:mine")],
      savedTools: ["web_crawl"],
    });
    expect(refused.tools).toEqual([
      { ref: "web_map", reason: "team_off" },
      { ref: "web_absent", reason: "not_in_deployment" },
      { ref: "teammcp.tsrc_shop.refund", reason: "unavailable" },
      { ref: "teammcp.tsrc_gone.search", reason: "unavailable" },
    ]);
    expect(refused.skills).toEqual(["team:retired", "user:mine"]);
  });
});
