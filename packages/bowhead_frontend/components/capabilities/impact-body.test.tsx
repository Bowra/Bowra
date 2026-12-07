import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderIntl } from "@/__tests__/intl-render";
import type { DisableImpact } from "@/lib/builtin-resources-api";
import { ImpactBody } from "./impact-body";

vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

afterEach(cleanup);

const used: DisableImpact = {
  kind: "team_plugin",
  id: "tcap_research",
  system_agents: [],
  team_agents: [{ id: "sub_rival", name: "rival", display_name: "竞品研究员" }],
  scheduled_tasks: [],
};

it("leaves out the scheduled tasks heading when no task uses it", () => {
  renderIntl(<ImpactBody impact={used} />);
  expect(screen.getByText("竞品研究员")).toBeTruthy();
  expect(screen.queryByText(/定时任务/)).toBeNull();
});

it("lists scheduled tasks by name when there are some", () => {
  renderIntl(<ImpactBody impact={{ ...used, scheduled_tasks: [{ id: "job_weekly", name: "每周一竞品动态", agent_id: "sub_rival" }] }} />);
  expect(screen.getByText("定时任务 · 1")).toBeTruthy();
  expect(screen.getByText("每周一竞品动态")).toBeTruthy();
});

it("says a deleted Team Plugin is lost at once, and that nobody is affected when nobody uses it", () => {
  const { unmount } = renderIntl(<ImpactBody impact={used} effect="delete" />);
  expect(screen.getByText("删除后，这些智能体立即失去它带来的工具和技能；正在进行的任务继续使用启动时的内容。")).toBeTruthy();
  unmount();
  renderIntl(<ImpactBody impact={{ ...used, team_agents: [] }} effect="delete" />);
  expect(screen.getByText("当前没有智能体使用它。")).toBeTruthy();
});

const tool: DisableImpact = {
  kind: "builtin_tool",
  id: "web_search",
  system_agents: [{ name: "analyst" }],
  team_agents: [
    { id: "osa_a", name: "a", display_name: "甲", href: "/agents/detail/?id=osa_a", via: [{ kind: "selected" }] },
    { id: "osa_b", name: "b", display_name: "乙", href: null, via: [{ kind: "builtin_plugin", name: "web-research" }] },
    { id: "osa_c", name: "c", display_name: "丙", href: null, via: [{ kind: "team_plugin", id: "tcap_x", name: "调研包" }] },
    { id: "osa_d", name: "d", display_name: "丁", href: null, via: [{ kind: "connection", id: "tts_x" }] },
  ],
  disabled_team_agents: [{ id: "osa_off", name: "off", display_name: "停用的", href: null, via: [{ kind: "selected" }] }],
  scheduled_tasks: [{ id: "job_1", name: "每周汇总", agent_id: "osa_a" }],
};

it("in a details panel, lists enabled Agents with how they got the Tool and links, then the disabled ones", async () => {
  renderIntl(<ImpactBody impact={tool} lead={false} pluginLabel={(name) => (name === "web-research" ? "联网研究" : name)} />);
  expect(screen.getByText("已启用的智能体 · 4")).toBeTruthy();
  expect(screen.getByRole("link", { name: "甲" }).getAttribute("href")).toBe("/agents/detail/?id=osa_a");
  expect(screen.getByText("· 自己选的")).toBeTruthy();
  expect(screen.getByText("· 来自插件「联网研究」 · 你没有权限打开这个智能体")).toBeTruthy();
  // More than three enabled Agents: the rest wait behind 显示另外 N 个.
  expect(screen.queryByText("丁")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "显示另外 1 个" }));
  expect(screen.getByText("丁")).toBeTruthy();
  expect(screen.getByText("· 来自连接 · 你没有权限打开这个智能体")).toBeTruthy();
  expect(screen.getByText("已停用的智能体 · 1")).toBeTruthy();
  expect(screen.getByText("停用的")).toBeTruthy();
  expect(screen.getByText("内置助手 · 1")).toBeTruthy();
  expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toContain("/agents/manage/builtin/analyst/");
  // A scheduled task says which Agent it runs.
  expect(screen.getByText("· 甲")).toBeTruthy();
});

it("in a confirmation, names the Agents without links and keeps disabled ones apart", () => {
  renderIntl(<ImpactBody impact={tool} />);
  expect(screen.getByText("丁")).toBeTruthy();
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.queryByText(/自己选的/)).toBeNull();
  expect(screen.getByText("已停用的智能体 · 1")).toBeTruthy();
});

it("states that built-in helpers can call an external Tool", () => {
  renderIntl(<ImpactBody impact={{ kind: "external_tool", id: "teammcp.tts_x.read", system_agents: [], team_agents: [], disabled_team_agents: [], scheduled_tasks: [], builtin_helpers: true }} lead={false} />);
  expect(screen.getByText(/内置助手可以直接调用这个工具/)).toBeTruthy();
});
