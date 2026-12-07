import { describe, expect, it } from "vitest";
import type { AgentAuthoringCatalog, AgentAuthoringSkill, AgentAuthoringTool } from "./agents-api";
import type { BuiltinToolState } from "./builtin-resources-api";
import { builtinPluginListing, builtinPluginTeamState, builtinPluginTools, pluginNames, pluginSkillRows, pluginToolRows, revisionChangeParts } from "./plugin-detail";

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
    description: `${name} description`,
    source_kind: kind,
    linked_tools: [],
    allowed_audiences: ["teamwide"],
    grant: { skill_ref: { kind, id, name }, permissions: ["read"], revision: "sha256:x", distribution: "reference" },
    ...extra,
  } as AgentAuthoringSkill;
}

const groupOf = (ref: string) => (ref === "web_search" ? "web-research" : "other");

describe("pluginToolRows", () => {
  it("gives each built-in Tool the Tools page's name, its group and one team state, the live state winning", () => {
    const catalog = {
      tools: [tool("web_search"), tool("send_email", { risk: "external_write", approval_required: true }), tool("web_fetch")],
      // From page load; send_email was turned back on since.
      team_disabled_tools: ["send_email", "web_fetch"],
      deployment_unavailable_tools: ["image_generate"],
    } as unknown as AgentAuthoringCatalog;
    const states: BuiltinToolState[] = [
      { name: "web_search", risk: "read", enabled: true, readiness: { state: "needs_team_setup", reason: "search_not_configured" } },
      { name: "send_email", risk: "external_write", enabled: true, readiness: { state: "ready", reason: null } },
    ];
    const rows = pluginToolRows({ refs: ["web_search", "send_email", "web_fetch", "image_generate"], catalog, states, groupOf, locale: "en-US" });
    expect(rows.map((row) => [row.ref, row.name, row.state, row.source.kind])).toEqual([
      ["web_search", "Web Search", "needs_setup", "builtin_plugin"],
      ["send_email", "Send Email", "ready", "builtin_other"],
      // Without a live state the catalog's list still says it is off.
      ["web_fetch", expect.any(String), "team_off", "builtin_other"],
      ["image_generate", expect.any(String), "not_in_deployment", "builtin_other"],
    ]);
    expect(rows[0].source).toEqual({ kind: "builtin_plugin", name: "web-research" });
    expect(rows[1]).toMatchObject({ risk: "external_write", approvalRequired: true });
  });

  it("names a connection Tool's source and lock, and keeps a vanished one as its reference", () => {
    const catalog = {
      tools: [
        tool("teammcp.tsrc_shop.orders", {
          source_kind: "team_mcp",
          display_name: "List orders",
          source_display_name: "Shop",
          connection_id: "tsrc_shop",
          risk: "unknown",
          locked_reason: "risk_metadata_unknown",
          selectable: false,
        }),
      ],
    } as unknown as AgentAuthoringCatalog;
    const [listed, gone] = pluginToolRows({
      refs: ["teammcp.tsrc_shop.orders", "teammcp.tsrc_gone.search"],
      catalog,
      states: null,
      groupOf,
      locale: "en-US",
    });
    expect(listed).toMatchObject({ name: "List orders", mono: false, state: "locked", risk: "unknown", source: { kind: "connection", id: "tsrc_shop", name: "Shop" } });
    expect(gone).toMatchObject({ name: "teammcp.tsrc_gone.search", mono: true, state: "missing", source: { kind: "connection", id: "tsrc_gone", name: "" } });
  });
});

describe("pluginSkillRows", () => {
  it("lists built-in and team Skills with category, author, approval and the linked Tools the Plugin lacks", () => {
    const catalog = {
      skills: [
        skill("builtin:pptx", { linked_tools: ["python_exec"] }),
        skill("team:oskill_notes", { author_name: "Ana", approved_at: "2026-10-17T00:00:00+00:00", linked_tools: ["web_search", "send_email"] }),
      ],
    } as unknown as AgentAuthoringCatalog;
    const rows = pluginSkillRows({
      ids: ["builtin:pptx", "team:oskill_notes", "team:oskill_gone"],
      kindOf: (id) => (id.startsWith("team:") ? "team" : "builtin"),
      catalog,
      toolRefs: ["web_search"],
      locale: "en-US",
    });
    expect(rows[0]).toMatchObject({ name: "pptx", kind: "builtin", category: "documents", author: null, approvedAt: null, missing: false });
    expect(rows[1]).toMatchObject({ kind: "team", category: "team", author: "Ana", approvedAt: "2026-10-17T00:00:00+00:00" });
    expect(rows[1].linkedTools).toEqual([
      { ref: "web_search", inPlugin: true },
      { ref: "send_email", inPlugin: false },
    ]);
    expect(rows[2]).toMatchObject({ name: "oskill_gone", kind: "team", missing: true, linkedTools: [] });
  });
});

describe("revisionChangeParts", () => {
  it("reads a history line's parts in order", () => {
    expect(revisionChangeParts({ kind: "created", tools: 2, skills: 1 })).toEqual([{ kind: "created", tools: 2, skills: 1 }]);
    expect(revisionChangeParts({ kind: "unchanged" })).toEqual([{ kind: "unchanged" }]);
    expect(
      revisionChangeParts({
        kind: "changed",
        tools_added: ["web_map"],
        tools_removed: [],
        skills_added: [],
        skills_removed: ["builtin:pptx"],
        skills_updated: ["team:oskill_notes"],
        renamed_from: "Research",
        description_changed: true,
      }),
    ).toEqual([
      { kind: "added", tools: ["web_map"], skills: [] },
      { kind: "removed", tools: [], skills: ["builtin:pptx"] },
      { kind: "updated", skills: ["team:oskill_notes"] },
      { kind: "renamed", from: "Research" },
      { kind: "description" },
    ]);
  });

  it("calls a changed save with nothing it can name unchanged", () => {
    const change = {
      kind: "changed" as const,
      tools_added: [],
      tools_removed: [],
      skills_added: [],
      skills_removed: [],
      skills_updated: [],
      renamed_from: null,
      description_changed: false,
    };
    expect(revisionChangeParts(change)).toEqual([{ kind: "unchanged" }]);
  });
});

describe("pluginNames", () => {
  it("names Tools and Skills from the Tools page, then the catalog, then the reference", () => {
    const catalog = {
      tools: [tool("teammcp.tsrc_shop.orders", { source_kind: "team_mcp", display_name: "List orders" })],
      skills: [skill("team:oskill_notes", { display_name: "Team notes" })],
    } as unknown as AgentAuthoringCatalog;
    const names = pluginNames(catalog, "en-US");
    expect(names.tool("web_search")).toBe("Web Search");
    expect(names.tool("teammcp.tsrc_shop.orders")).toBe("List orders");
    expect(names.tool("teammcp.tsrc_gone.x")).toBe("teammcp.tsrc_gone.x");
    expect(names.skill("team:oskill_notes")).toBe("Team notes");
    expect(names.skill("builtin:gone")).toBe("gone");
  });
});

describe("built-in Plugin team state", () => {
  const states = [
    { name: "web_search", risk: "read" as const, enabled: true },
    { name: "kb_search", risk: "read" as const, enabled: false },
    { name: "kb_add_file", risk: "artifact_write" as const, enabled: true },
  ];

  it("switches the Plugin's Tools the team state lists, leaving out ones this deployment does not register", () => {
    expect(builtinPluginTools({ tools: ["kb_add_file", "kb_search", "kb_unregistered"] }, states).map((tool) => tool.name)).toEqual(["kb_search", "kb_add_file"]);
    expect(builtinPluginTools({ tools: ["web_search"] }, null)).toEqual([]);
  });

  it("is off when every Tool is off or the server says so, partly on when only some are", () => {
    expect(builtinPluginTeamState({}, [{ enabled: true }, { enabled: false }])).toEqual({ on: 1, total: 2, teamOff: false, partlyOn: true });
    expect(builtinPluginTeamState({}, [{ enabled: false }])).toEqual({ on: 0, total: 1, teamOff: true, partlyOn: false });
    expect(builtinPluginTeamState({}, [{ enabled: true }])).toEqual({ on: 1, total: 1, teamOff: false, partlyOn: false });
    // Without the Tools' state only the server's word marks it off; nothing else is known.
    expect(builtinPluginTeamState({ tools_disabled_by_team: true }, [])).toEqual({ on: 0, total: 0, teamOff: true, partlyOn: false });
    expect(builtinPluginTeamState({}, [])).toEqual({ on: 0, total: 0, teamOff: false, partlyOn: false });
  });

  it("names a built-in Plugin in the interface language, then English, then its id", () => {
    const listing = { "zh-CN": { name: "网络检索", description: "搜索网页" }, "en-US": { name: "Web research", description: "Search the web" } };
    expect(builtinPluginListing({ name: "web-research", listing }, "zh-CN")).toEqual({ name: "网络检索", description: "搜索网页" });
    expect(builtinPluginListing({ name: "web-research", listing }, "de-DE")).toEqual({ name: "Web research", description: "Search the web" });
    expect(builtinPluginListing({ name: "web-research", listing: {} }, "zh-CN")).toEqual({ name: "web-research", description: "" });
  });
});
