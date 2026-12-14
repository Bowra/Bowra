// @vitest-environment node
import { describe, expect, it } from "vitest";

import enMessages from "@/messages/en-US.json";

import {
  UNIFIED_SIDEBAR_NAV,
  activeSidebarDestination,
  resolveSidebarActiveContext,
  visibleSidebarNavigation,
} from "./sidebar-nav";

describe("unified sidebar navigation schema", () => {
  it("uses one destination for the personal library on every sidebar", () => {
    const nav = visibleSidebarNavigation({ capabilities: { my_results: true } });
    expect(nav.filter((item) => item.id === "reports")).toMatchObject([{ labelKey: "my_results", route: "/results/" }]);
    const withFeed = visibleSidebarNavigation({ capabilities: { my_results: true, home_feed: true } });
    expect(withFeed.slice(0, 3).map((item) => item.labelKey)).toEqual(["home", "feed", "my_results"]);
  });

  it("keeps the existing work order and places Agents before Capability Center", () => {
    expect(UNIFIED_SIDEBAR_NAV.map((item) => item.id)).toEqual([
      "new_work",
      "reports",
      "scheduled",
      "library",
      "agents",
      "capabilities",
    ]);
  });

  it("keeps every static-export path canonically trailing-slashed", () => {
    for (const primary of UNIFIED_SIDEBAR_NAV) {
      if (primary.kind === "action") {
        expect(primary).not.toHaveProperty("route");
        expect(primary.activeRoute).toMatch(/\/$/);
        continue;
      }
      const destinations =
        primary.kind === "direct"
          ? [primary]
          : primary.expandOnly
            ? primary.children
            : [primary, ...primary.children];
      for (const destination of destinations) {
        expect(destination.route.split("?")[0]).toMatch(/\/$/);
      }
    }
  });

  it.each([
    ["/", "", { primaryId: "new_work", leafId: "new_work" }],
    ["/results/", "?view=shared", { primaryId: "reports", leafId: "reports" }],
    ["/reports/", "", { primaryId: "reports", leafId: "reports" }],
    ["/files/", "", { primaryId: "library", leafId: "files" }],
    ["/files/storage/", "", { primaryId: "library", leafId: "files" }],
    ["/files/trash/", "?focus=art_1", { primaryId: "library", leafId: "files" }],
    ["/knowledge/extraction-tables/records/", "?view=tpl_1", { primaryId: "library", leafId: "knowledge" }],
    ["/knowledge/matrix/new/", "", { primaryId: "library", leafId: "knowledge" }],
    ["/capabilities/", "", { primaryId: "capabilities", leafId: "overview" }],
    ["/capabilities/tools/", "", { primaryId: "capabilities", leafId: "tools_catalog" }],
    ["/capabilities/plugins/", "", { primaryId: "capabilities", leafId: "capabilities_catalog" }],
    ["/settings/tools/", "oauth=success", { primaryId: "capabilities", leafId: "connections" }],
    ["/team/settings/workflows/", "", { primaryId: "capabilities", leafId: "skills" }],
    ["/scheduled/", "bind=team_skill%3Ask_1", { primaryId: "scheduled", leafId: "scheduled" }],
    ["/agents/", "", { primaryId: "agents", leafId: "my_agents" }],
    ["/agents/charts/", "chart=trending&domain=finance", { primaryId: "agents", leafId: "agent_charts" }],
    ["/agents/detail/", "agent_id=sa_1", { primaryId: "agents", leafId: "agent_marketplace" }],
    ["/agents/new/", "draft_id=draft_1", { primaryId: "agents", leafId: "my_agents" }],
    ["/agents/manage/versions/", "agent_id=sa_1", { primaryId: "agents", leafId: "my_agents" }],
    ["/settings/subagents/", "agent_id=sa_1", { primaryId: "agents", leafId: "my_agents" }],
    // The former built-in Agent pages redirect to My Agents › 内置智能体 and keep the entry while they do.
    ["/team/settings/subagents/", "", { primaryId: "agents", leafId: "my_agents" }],
    ["/team/settings/subagents/consultant/", "", { primaryId: "agents", leafId: "my_agents" }],
    // A built-in Agent's own page keeps My Agents selected.
    ["/agents/manage/builtin/consultant/", "", { primaryId: "agents", leafId: "my_agents" }],
    ["/settings/", "", null],
  ])("resolves %s%s to its parent and leaf", (pathname, search, expected) => {
    expect(activeSidebarDestination(pathname, search)).toEqual(expected);
  });

  it.each([
    [
      "/bowhead/",
      "",
      { primaryId: "new_work", leafId: "new_work" },
    ],
    [
      "/bowhead/files/",
      "",
      { primaryId: "library", leafId: "files" },
    ],
    [
      "/bowhead/agents/charts/",
      "chart=trending&domain=finance",
      { primaryId: "agents", leafId: "agent_charts" },
    ],
    [
      "/bowhead/capabilities/",
      "view=my",
      { primaryId: "capabilities", leafId: "overview" },
    ],
  ])(
    "resolves runtime-prefixed route %s%s",
    (pathname, search, expected) => {
      expect(
        activeSidebarDestination(pathname, search, "/bowhead"),
      ).toEqual(expected);
    },
  );

  it("does not mark New work active while a historical session is open", () => {
    expect(activeSidebarDestination("/", "", "", "s_1")).toBeNull();
    expect(
      activeSidebarDestination("/bowhead/", "", "/bowhead", "s_1"),
    ).toBeNull();
  });

  it("projects a historical root session into recovery current", () => {
    expect(
      resolveSidebarActiveContext({
        pathname: "/",
        currentSessionId: "s_1",
      }),
    ).toEqual({
      destination: null,
      recoveryCurrent: true,
      currentWithinPrimaryId: null,
    });
    expect(
      resolveSidebarActiveContext({
        pathname: "/reports/",
        currentSessionId: "s_1",
      }),
    ).toEqual({
      destination: { primaryId: "reports", leafId: "reports" },
      recoveryCurrent: false,
      currentWithinPrimaryId: null,
    });
  });

  it("prefers the destination a page names over its route", () => {
    expect(
      resolveSidebarActiveContext({
        pathname: "/",
        search: "?agent_draft=sad_1",
        currentSessionId: "s_1",
        pageDestination: { primaryId: "agents", leafId: "my_agents" },
      }),
    ).toEqual({
      destination: { primaryId: "agents", leafId: "my_agents" },
      recoveryCurrent: false,
      currentWithinPrimaryId: "agents",
    });
  });

  it("projects nested destinations into current-within groups", () => {
    expect(
      resolveSidebarActiveContext({ pathname: "/files/" }),
    ).toEqual({
      destination: { primaryId: "library", leafId: "files" },
      recoveryCurrent: false,
      currentWithinPrimaryId: "library",
    });
  });

  it.each(["owner", "team_admin", "audit_admin", "member", null] as const)("opens the capability overview from its first child for %s", (teamRole) => {
    const center = visibleSidebarNavigation({ teamRole }).find((item) => item.id === "capabilities");
    expect(center).toMatchObject({ kind: "group", expandOnly: true });
    if (center?.kind !== "group") throw new Error("Capability Center must be a group.");
    expect(center.children[0]).toMatchObject({ id: "overview", route: "/capabilities/" });
  });

  it.each(["hired", "created", "shared", "archived", "governance", "team", "builtin", "builtin/kb-analyst"])("keeps Agent view %s selected under both entry modes", (view) => {
    for (const prefix of ["", "/bowhead"]) {
      expect(activeSidebarDestination(`${prefix}/agents/manage/${view}/`, "", prefix)).toEqual({ primaryId: "agents", leafId: "my_agents" });
      expect(activeSidebarDestination(`${prefix}/team/settings/subagents/`, "", prefix)).toEqual({ primaryId: "agents", leafId: "my_agents" });
      expect(activeSidebarDestination(`${prefix}/team/settings/subagents/kb-analyst/`, "", prefix)).toEqual({ primaryId: "agents", leafId: "my_agents" });
    }
  });

  it.each(["", "return_view=pending", "return_page=marketplace", "return_page=charts"])("keeps My Agents selected on the overview whichever page its back link names (%s)", (search) => {
    expect(activeSidebarDestination("/agents/dashboard/", search)).toEqual({ primaryId: "agents", leafId: "my_agents" });
  });

  it.each(["owner", "team_admin", "audit_admin", "member"] as const)("offers complete discovery resources to %s without team editor shortcuts", (teamRole) => {
    const center = visibleSidebarNavigation({ teamRole, authenticated: true, capabilities: { personal_mcp: true } }).find((item) => item.id === "capabilities");
    expect(center?.kind).toBe("group");
    if (center?.kind !== "group") throw new Error("Capability resources require a group.");
    expect(center.children.map((child) => child.id)).toEqual(["overview", "skills", "tools_catalog", "capabilities_catalog", "connections"]);
    expect(center.children.find((child) => child.id === "tools_catalog")?.route).toBe("/capabilities/tools/");
    // Scheduled tasks are a 工作 item with the running count, for every signed-in role.
    expect(visibleSidebarNavigation({ teamRole, authenticated: true }).find((item) => item.id === "scheduled"))
      .toMatchObject({ kind: "direct", route: "/scheduled/", counter: "scheduled_active" });
    expect(center.children.find((child) => child.id === "capabilities_catalog")?.route).toBe("/capabilities/plugins/");
  });

  it.each(["owner", "team_admin", "audit_admin", "member"] as const)("offers the Agent market to an eligible %s", (teamRole) => {
    const navigation = visibleSidebarNavigation({ teamRole, capabilities: { subagent_management_v2: true } });
    expect(navigation.map((item) => item.id)).toEqual(["new_work", "reports", "scheduled", "library", "agents", "capabilities"]);
    expect(navigation.find((item) => item.id === "agents")).toMatchObject({ kind: "group", expandOnly: true, children: [
      { id: "agent_marketplace", route: "/agents/marketplace/" },
      { id: "my_agents", route: "/agents/manage/hired/" },
      { id: "agent_charts", route: "/agents/charts/" },
    ] });
  });


  it("retains a member's existing Owner editor while the market is unavailable", () => {
    const navigation = visibleSidebarNavigation({ teamRole: "member", capabilities: {}, activeAgentId: "osa_owned" });
    expect(navigation.find((item) => item.id === "agents")).toMatchObject({ kind: "direct", route: "/agents/manage/configure/?agent_id=osa_owned" });
  });

  it.each(["owner", "team_admin", "audit_admin", "member", null] as const)("requires an existing Agent capability for %s", (teamRole) => {
    expect(visibleSidebarNavigation({ teamRole }).some((item) => item.id === "agents")).toBe(false);
  });

  it("names 新工作 首页 and adds 动态 after it, both pinnable, only with FEATURE_HOME_FEED", () => {
    const off = visibleSidebarNavigation({ teamRole: "member", authenticated: true, capabilities: {} });
    expect(off.slice(0, 2).map((item) => [item.id, item.labelKey])).toEqual([["new_work", "new_work"], ["reports", "reports"]]);
    expect(off.some((item) => item.kind !== "group" && item.pin)).toBe(false);

    const on = visibleSidebarNavigation({ teamRole: "member", authenticated: true, capabilities: { home_feed: true } });
    expect(on.slice(0, 3)).toMatchObject([
      { kind: "action", id: "new_work", labelKey: "home", action: "new-session", activeRoute: "/", pin: "home" },
      { kind: "direct", id: "feed", labelKey: "feed", route: "/feed/", pin: "feed" },
      { id: "reports" },
    ]);
  });

  it.each([
    ["/feed/", "?filter=mine", "", { primaryId: "feed", leafId: "feed" }],
    ["/bowhead/feed/", "?item=run%3Ar1", "/bowhead", { primaryId: "feed", leafId: "feed" }],
    ["/", "", "", { primaryId: "new_work", leafId: "new_work" }],
  ])("selects 动态 on %s", (pathname, search, base, expected) => {
    expect(activeSidebarDestination(pathname, search, base)).toEqual(expected);
  });
});

describe("unified sidebar English labels", () => {
  // Copy contract (docs/design/menus.en-US.md): sidebar navigation labels use Title Case; page H1s use
  // sentence case and keep their own keys, so this guard never reaches page headings.
  const MINOR_WORDS = new Set(["a", "an", "and", "as", "at", "but", "by", "for", "in", "of", "on", "or", "the", "to", "via"]);
  const isTitleCase = (label: string) =>
    label.split(/\s+/).every((word, index, words) => {
      const first = word.charAt(0);
      if (first.toLowerCase() === first.toUpperCase()) return true; // digits and symbols
      const minor = MINOR_WORDS.has(word) && index > 0 && index < words.length - 1;
      return minor || first === first.toUpperCase();
    });
  const lookup = (key: string): unknown =>
    key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], enMessages.sidebar);

  it("uses Title Case for every primary, child and section label", () => {
    const navigation = visibleSidebarNavigation({
      teamRole: "owner",
      authenticated: true,
      capabilities: { subagent_management_v2: true, personal_mcp: true, home_feed: true },
    });
    const keys = navigation.flatMap((item) =>
      item.kind === "group" ? [item.labelKey, ...item.children.map((child) => child.labelKey)] : [item.labelKey],
    );
    // 新工作 is the label while FEATURE_HOME_FEED is off.
    keys.push("new_work", "work", "recent_work", "search_all_work");
    expect(keys).toEqual(expect.arrayContaining(["home", "feed", "knowledge", "centers.connections"]));
    for (const key of keys) {
      const label = lookup(key);
      expect(typeof label, key).toBe("string");
      expect(isTitleCase(label as string), `${key}: ${label}`).toBe(true);
    }
    const session = enMessages.session;
    for (const label of [
      session.rail_group_today,
      session.rail_group_yest,
      session.rail_group_last7,
      session.rail_group_older,
      session.rail_back_to_recent,
    ]) {
      expect(isTitleCase(label), label).toBe(true);
    }
  });
});
