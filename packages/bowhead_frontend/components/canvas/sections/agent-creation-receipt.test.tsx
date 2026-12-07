import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";

const push = vi.fn();
vi.mock("@/lib/use-app-router", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useAppRouter: () => ({ push, replace: vi.fn() }),
}));

import { setAgentReleaseBarCapabilityForTest } from "@/lib/use-agent-release-bar-capability";

import { AgentCreationReceipt } from "./agent-creation-receipt";

const SUMMARY = { resources: "1 个插件 · 2 个工具", visibility: "creator_only" };

function renderReceipt(props: Partial<Parameters<typeof AgentCreationReceipt>[0]> = {}, locale: "zh-CN" | "en-US" = "zh-CN") {
  const handlers = { onRetry: vi.fn(), onManage: vi.fn(), onUse: vi.fn() };
  renderIntl(<AgentCreationReceipt name="销售汇总助手" visibility="creator_only" summary={SUMMARY} readFailed={false}
    evaluateHref="/agents/manage/configure/?agent_id=osa_1&section=evaluate" whoHref="/agents/manage/configure/?agent_id=osa_1&section=config&config_section=who"
    {...handlers} {...props} />, { locale });
  return handlers;
}

describe("AgentCreationReceipt (Item 2: creating releases v1)", () => {
  afterEach(() => {
    cleanup();
    push.mockReset();
    setAgentReleaseBarCapabilityForTest(null);
  });

  it("names the Test cases tab when the Agent page shows the release bar", () => {
    setAgentReleaseBarCapabilityForTest(true);
    renderReceipt();
    const steps = screen.getByRole("list", { name: "下一步" });
    expect(steps.textContent).toContain("想更放心：在「测试用例」里加几条用例。");
    expect(within(steps).getByRole("link", { name: "「测试用例」" }).getAttribute("href")).toBe("/agents/manage/configure/?agent_id=osa_1&section=evaluate");
  });

  it("says a private Agent is released as v1 for the creator and links both next steps", () => {
    renderReceipt({}, "en-US");
    expect(screen.getByText("Released v1 · Only you can use it")).toBeTruthy();
    const steps = screen.getByRole("list", { name: "Next steps" });
    expect(steps.textContent).toBe(
      "Try it: Start using opens a chat with it selected."
      + "Want confidence: add cases on Evaluate. To share: change who can use it under Configure › Who can use it; team-wide access may need administrator approval.",
    );
    // Both next steps are real links: the address can be opened in a new tab, a plain click navigates in the app.
    const evaluate = within(steps).getByRole("link", { name: "Evaluate" });
    expect(evaluate.getAttribute("href")).toBe("/agents/manage/configure/?agent_id=osa_1&section=evaluate");
    fireEvent.click(evaluate);
    expect(push).toHaveBeenLastCalledWith("/agents/manage/configure/?agent_id=osa_1&section=evaluate");
    fireEvent.click(within(steps).getByRole("link", { name: "Configure › Who can use it" }));
    expect(push).toHaveBeenLastCalledWith("/agents/manage/configure/?agent_id=osa_1&section=config&config_section=who");
    expect(screen.getByRole("button", { name: "Start using" })).toBeTruthy();
  });

  it("names the @-mention instead of a Start using button that isn't rendered", () => {
    renderReceipt({ onUse: undefined });
    expect(screen.queryByRole("button", { name: "开始使用" })).toBeNull();
    const steps = screen.getByRole("list", { name: "下一步" });
    expect(steps.textContent).toContain("先试一试：在对话输入框里输入 @，选择「销售汇总助手」，再提问。");
    expect(steps.textContent).not.toContain("开始使用");
  });

  it("shows what the Agent can use by kind", () => {
    renderReceipt();
    expect(screen.getByText("能用什么")).toBeTruthy();
    expect(screen.getByText("1 个插件 · 2 个工具")).toBeTruthy();
  });

  it("drops the sharing hint for an Agent created for selected people", () => {
    renderReceipt({ visibility: "custom", summary: { ...SUMMARY, visibility: "custom" } });
    expect(screen.getByText("已发布 v1 · 指定成员可用")).toBeTruthy();
    const steps = screen.getByRole("list", { name: "下一步" });
    expect(steps.textContent).toContain("想更放心：在「评测」里加几条用例。");
    expect(steps.textContent).not.toContain("想分享");
  });

  it("keeps the release line while the saved configuration can't be read", () => {
    renderReceipt({ summary: null, readFailed: true });
    expect(screen.getByText("已发布 v1 · 只有你能用")).toBeTruthy();
    expect(screen.getByRole("button", { name: "重新读取配置" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "开始使用" })).toBeNull();
  });

  it("shows no release line after editing an existing Agent", () => {
    renderReceipt({ created: false });
    expect(screen.queryByText(/已发布 v1/)).toBeNull();
    expect(screen.queryByRole("list", { name: "下一步" })).toBeNull();
  });
});
