// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  agentManagementHref,
  agentManagementReturnHref,
  agentManagementServerView,
  agentManagementTabForPath,
  agentManagementTabReadsList,
  builtinAgentHref,
  builtinAgentNameForPath,
  isAgentTeamTab,
  withAgentReturnView,
} from "./agent-navigation";
import { BUILTIN_SUBAGENT_NAMES } from "./team-settings-paths";

describe("Agent management destinations", () => {
  it.each([
    ["hired", "/agents/manage/hired/"],
    ["created", "/agents/manage/created/"],
    ["shared", "/agents/manage/shared/"],
    ["archived", "/agents/manage/archived/"],
    // 待审批 keeps the older route, so review back links and bookmarks keep working.
    ["pending", "/agents/manage/governance/"],
    ["team", "/agents/manage/team/"],
    ["builtin", "/agents/manage/builtin/"],
  ] as const)("reopens the %s tab through its dedicated path", (tab, path) => {
    const href = agentManagementHref(tab);
    expect(href).toBe(path);
    for (const prefix of ["", "/bowhead", "/nested/bowhead"]) {
      expect(agentManagementTabForPath(prefix + href)).toBe(tab);
    }
    const detail = withAgentReturnView("/agents/detail/?id=osa_1", tab);
    expect(agentManagementReturnHref(detail.split("?")[1])).toBe(href);
  });

  it("reads the server's team view for both Team tabs, which form their own group with 内置智能体", () => {
    expect(agentManagementServerView("pending")).toBe("team");
    expect(agentManagementServerView("team")).toBe("team");
    expect(agentManagementServerView("hired")).toBe("hired");
    expect(["hired", "created", "shared", "archived", "pending", "team", "builtin"].filter((tab) => isAgentTeamTab(tab as never)))
      .toEqual(["pending", "team", "builtin"]);
    // 内置智能体 lists the built-in catalog and reads no My Agents view.
    expect(agentManagementTabReadsList("builtin")).toBe(false);
    expect(agentManagementTabReadsList("team")).toBe(true);
  });

  it("addresses each built-in Agent's page inside the 内置智能体 tab under every deployment prefix", () => {
    expect(builtinAgentHref("kb-analyst")).toBe("/agents/manage/builtin/kb-analyst/");
    for (const prefix of ["", "/bowhead", "/nested/bowhead"]) {
      const path = `${prefix}/agents/manage/builtin/kb-analyst/`;
      expect(agentManagementTabForPath(path)).toBe("builtin");
      expect(builtinAgentNameForPath(path)).toBe("kb-analyst");
      expect(builtinAgentNameForPath(`${prefix}/agents/manage/builtin/`)).toBeNull();
      expect(builtinAgentNameForPath(`${prefix}/agents/manage/team/`)).toBeNull();
    }
    expect(builtinAgentNameForPath("/agents/detail/")).toBeNull();
    // Every name the static export renders round-trips through the path unchanged.
    for (const name of BUILTIN_SUBAGENT_NAMES) {
      expect(builtinAgentNameForPath(builtinAgentHref(name))).toBe(name);
    }
  });

  it("defaults the management index to hired and keeps invalid returns within management", () => {
    expect(agentManagementTabForPath("/agents/manage/")).toBe("hired");
    expect(agentManagementReturnHref("return_view=https://example.com")).toBe("/agents/manage/created/");
  });
});
