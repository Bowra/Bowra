/**
 * step-name — the one rule that names a step on every surface.
 *
 * Found on the 2026-12-11 English run (docs/sprints/english-run-audit-2026-12-11/spike.md §3 rows 2–3): the Results ›
 * Code card read "运行代码" and the report toolbar "In progress · 添加图表" in the English UI, because both showed the
 * backend heading, which is Chinese by definition. Team MCP rows read "团队工具 · list_issues".
 */
import { afterEach, describe, expect, it } from "vitest";

import { stepDisplayName } from "./step-name";

const step = (toolName: string | null, headerZh: string | null, stepType = "tool_run") => ({
  stepType,
  toolName,
  headerZh,
});

function setLocale(locale: "en-US" | "zh-CN") {
  document.documentElement.lang = locale;
}

afterEach(() => {
  document.documentElement.lang = "";
});

describe("stepDisplayName — en-US", () => {
  it("names built-in tools from the English catalog, not the Chinese backend heading", () => {
    setLocale("en-US");
    // Mutation: prefer `headerZh` outside Chinese → both fail.
    expect(stepDisplayName(step("python_sandbox", "运行代码"))).toBe("Run Code");
    expect(stepDisplayName(step("add_chart", "添加图表"))).toBe("Add Chart");
  });

  it("names a Team MCP tool with a localized prefix and its operation", () => {
    setLocale("en-US");
    expect(stepDisplayName(step("teammcp.ots_70fde3bcbae4.list_issues", "团队工具 · list_issues")))
      .toBe("Team Tool · list_issues");
  });

  it("returns empty for an unknown tool instead of its raw identifier", () => {
    setLocale("en-US");
    expect(stepDisplayName(step("brand_new_tool", "brand_new_tool"))).toBe("");
    expect(stepDisplayName(step("brand_new_tool", null))).toBe("");
    // A Team tool without an operation has no name to show.
    expect(stepDisplayName(step("teammcp.ots_1.", "teammcp.ots_1."))).toBe("");
  });
});

describe("stepDisplayName — zh-CN", () => {
  it("keeps the backend heading for built-in tools", () => {
    setLocale("zh-CN");
    expect(stepDisplayName(step("python_sandbox", "运行代码"))).toBe("运行代码");
    expect(stepDisplayName(step("add_chart", "添加图表"))).toBe("添加图表");
  });

  it("names a Team MCP tool from messages when no heading arrived, matching the backend heading", () => {
    setLocale("zh-CN");
    expect(stepDisplayName(step("teammcp.ots_70fde3bcbae4.list_issues", null))).toBe("团队工具 · list_issues");
    expect(stepDisplayName(step("teammcp.ots_70fde3bcbae4.list_issues", "团队工具 · list_issues")))
      .toBe("团队工具 · list_issues");
  });

  it("returns empty for an unknown tool whose heading is its raw identifier", () => {
    setLocale("zh-CN");
    // Mutation: drop the identifier check on the heading → this fails with "brand_new_tool".
    expect(stepDisplayName(step("brand_new_tool", "brand_new_tool"))).toBe("");
  });
});
