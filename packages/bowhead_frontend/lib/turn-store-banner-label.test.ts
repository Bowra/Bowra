// @vitest-environment node
/**
 * report-streaming — constrain report banner/wait-band labels (caught on dev 1.0.77).
 *
 * Background: D3 moved step `headerZh · label` into a **single-line report-panel status bar**.
 * Backend `_prettify_input_preview` generates `label`: one sentence for most tools, but
 * a `subagent_spawn` label is **a complete task instruction written by the model**, shown verbatim on the device:
 *   `派子 agent · [compute] 用当前工作区（商超零售）的业务数据做一份销售表现分析报告，要求如下： 1. **至少两张图**：`
 *
 * **All** input strings below were **copied from actual dev 1.0.77 observations**, not invented.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  _resetAllTurnsForTesting,
  applyStepStarted,
  getTurnSnapshot,
  selectRunningStepLabel,
} from "./turn-store";

const T = "t_banner";

afterEach(() => {
  _resetAllTurnsForTesting();
  vi.unstubAllEnvs();
});

function running(headerZh: string, label: string | null, stepId = "s1", toolName: string | null = null) {
  applyStepStarted({
    turnId: T,
    stepId,
    stepType: "tool_run",
    toolName: toolName as never,
    headerZh,
    label,
  });
  return selectRunningStepLabel(getTurnSnapshot(T));
}

describe("selectRunningStepLabel —— 一行状态条的 label 收敛", () => {
  it("★ 子 agent 的整段任务指令收成一行短句（真机原串）", () => {
    const got = running(
      "派子 agent",
      "用当前工作区（商超零售）的业务数据做一份销售表现分析报告，要求如下： 1. 至少两张图： 2. 需要有结论",
    );
    // End at the semantic boundary (after「要求如下」), rather than cutting off mid-sentence.
    expect(got).toBe("派子 agent · 用当前工作区（商超零售）的业务数据做一份销售表现分析报告，要求如下");
    // Subsequent list items must not enter the status bar.
    expect(got).not.toContain("至少两张图");
    expect(got).not.toContain("2.");
  });

  it("★ 多行指令块只取首行", () => {
    const got = running("派子 agent", "Generate a formal report\n1. two charts\n2. a conclusion");
    expect(got).toBe("派子 agent · Generate a formal report");
    expect(got).not.toContain("\n");
    expect(got).not.toContain("two charts");
  });

  it("★ 短 label 原样透传——`运行: python_sandbox` 不能被冒号切成「运行」", () => {
    // This colon separates the prefix, not clauses; an earlier implementation cut at the wrong position here.
    expect(running("跑代码", "运行: python_sandbox")).toBe("跑代码 · 运行: python_sandbox");
  });

  it("既有的正常 label 一个字都不改（真机原串）", () => {
    expect(running("查询数据", "2025年 营业额 每月 +1 more", "a")).toBe(
      "查询数据 · 2025年 营业额 每月 +1 more",
    );
    expect(running("解析文件", "sales.xlsx", "c")).toBe("解析文件 · sales.xlsx");
  });

  it("无子句终止符的超长串——硬截断且带省略号", () => {
    const got = running("派子 agent", "あ".repeat(200));
    const label = got.split(" · ")[1];
    expect(label.length).toBeLessThanOrEqual(36);
    expect(label.endsWith("…")).toBe(true);
  });

  it("label 为空时只出 header（不留悬空分隔符）", () => {
    expect(running("查询数据", null)).toBe("查询数据");
    expect(running("查询数据", "   ", "d")).toBe("查询数据");
  });

  it("裸英文工具名仍然不上横幅（D3⑧ 既有闸不受本次改动影响）", () => {
    // An unmapped backend heading is the tool's wire name; the step is skipped rather than named by it.
    expect(running("brand_new_tool", "whatever", "s1", "brand_new_tool")).toBe("");
  });
});

/**
 * The status line names the step in the interface language (2026-12-11 English run: "In progress · 添加图表 / 派出智能体").
 * This file runs in node, where the locale is the build locale (en-US unless stubbed).
 */
describe("selectRunningStepLabel — step name follows the interface language", () => {
  it("en-US: built-in tools use the English catalog name", () => {
    // Mutation: read `headerZh` again → these fail with the Chinese heading.
    expect(running("运行代码", "Rank brands", "a", "python_sandbox")).toBe("Run Code · Rank brands");
    expect(running("添加图表", null, "b", "add_chart")).toBe("Add Chart");
  });

  it("en-US: a Team MCP tool reads Team Tool · <op>", () => {
    expect(running("团队工具 · list_issues", null, "a", "teammcp.ots_70fde3bcbae4.list_issues")).toBe(
      "Team Tool · list_issues",
    );
  });

  it("en-US: an English heading is no longer dropped, and an unknown tool falls back to the earlier active step", () => {
    // The old Han-only check blanked every non-Chinese heading.
    expect(running("Attachment", "sales.xlsx", "a")).toBe("Attachment · sales.xlsx");
    expect(running("brand_new_tool", null, "b", "brand_new_tool")).toBe("Attachment · sales.xlsx");
  });

  it("zh-CN: built-in tools keep the Chinese heading and Team tools read 团队工具 · <op>", () => {
    vi.stubEnv("NEXT_PUBLIC_BUILD_LOCALE", "zh-CN");
    expect(running("运行代码", "品牌排名", "a", "python_sandbox")).toBe("运行代码 · 品牌排名");
    expect(running("团队工具 · list_issues", null, "b", "teammcp.ots_70fde3bcbae4.list_issues")).toBe(
      "团队工具 · list_issues",
    );
    expect(running("brand_new_tool", null, "c", "brand_new_tool")).toBe("团队工具 · list_issues");
  });
});
