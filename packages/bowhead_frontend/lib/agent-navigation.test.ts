// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  agentManagementHref,
  agentManagementReturnHref,
  agentManagementServerView,
  agentManagementTabForPath,
  isAgentTeamTab,
  withAgentReturnView,
} from "./agent-navigation";

describe("Agent management destinations", () => {
  it.each([
    ["hired", "/agents/manage/hired/"],
    ["created", "/agents/manage/created/"],
    ["shared", "/agents/manage/shared/"],
    ["archived", "/agents/manage/archived/"],
    // 待审批 keeps the older route, so review back links and bookmarks keep working.
    ["pending", "/agents/manage/governance/"],
    ["team", "/agents/manage/team/"],
  ] as const)("reopens the %s tab through its dedicated path", (tab, path) => {
    const href = agentManagementHref(tab);
    expect(href).toBe(path);
    for (const prefix of ["", "/bowhead", "/nested/bowhead"]) {
      expect(agentManagementTabForPath(prefix + href)).toBe(tab);
    }
    const detail = withAgentReturnView("/agents/detail/?id=osa_1", tab);
    expect(agentManagementReturnHref(detail.split("?")[1])).toBe(href);
  });

  it("reads the server's team view for both Team tabs, which form their own group", () => {
    expect(agentManagementServerView("pending")).toBe("team");
    expect(agentManagementServerView("team")).toBe("team");
    expect(agentManagementServerView("hired")).toBe("hired");
    expect(["hired", "created", "shared", "archived", "pending", "team"].filter((tab) => isAgentTeamTab(tab as never))).toEqual(["pending", "team"]);
  });

  it("defaults the management index to hired and keeps invalid returns within management", () => {
    expect(agentManagementTabForPath("/agents/manage/")).toBe("hired");
    expect(agentManagementReturnHref("return_view=https://example.com")).toBe("/agents/manage/created/");
  });
});
