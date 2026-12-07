import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api-client";

// Stable like the real memoized router, so effects rerun only for their own dependencies.
const appRouter = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const { push: routerPush, replace: routerReplace } = appRouter;
const getAgentWorkingCopyMock = vi.fn();
const getSubagentManagerMock = vi.fn();
const managementReadyMock = vi.fn(() => true);
const sessionRoleMock = vi.fn((): { team_role?: string; subagent_creator?: boolean } => ({}));
vi.mock("@/lib/agents-api", () => ({ getAgentWorkingCopy: (...args: unknown[]) => getAgentWorkingCopyMock(...args) }));
vi.mock("@/lib/team-subagents-api", () => ({ getSubagentManager: (...args: unknown[]) => getSubagentManagerMock(...args) }));
vi.mock("@/components/canvas/sections/create-subagent-card", () => ({
  CreateSubagentCard: ({ editing }: { editing: { id: string } }) => <div data-testid="legacy-editor">{editing.id}</div>,
}));
vi.mock("./agent-release-manager", () => ({
  AgentReleaseManager: ({ agentId }: { agentId: string }) => <div data-testid="release-editor">{agentId}</div>,
}));
vi.mock("./agent-management", () => ({ AgentManagement: () => <div>hub</div> }));
vi.mock("./agent-release-review", () => ({ AgentReleaseReview: () => <div>review</div> }));
vi.mock("@/components/settings/builtin-subagent-page", () => ({
  BuiltinAgentPage: ({ name }: { name: string }) => <div data-testid="builtin-agent-page">{name}</div>,
}));
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => appRouter }));
// The manage layout keeps the route mounted; its path changes on each navigation, as Next reports it.
vi.mock("next/navigation", async (importOriginal) => ({
  ...await importOriginal<typeof import("next/navigation")>(),
  usePathname: () => window.location.pathname,
}));
vi.mock("@/lib/auth/auth-session-context", () => ({
  useAuthSession: () => {
    const { team_role, subagent_creator } = sessionRoleMock();
    return { me: { team_role, capabilities: { subagent_management_v2: managementReadyMock(), subagent_creator } } };
  },
}));

import { renderIntl } from "@/__tests__/intl-render";
import { AgentManagementRoute } from "./agent-management-route";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  managementReadyMock.mockReturnValue(true);
  sessionRoleMock.mockReturnValue({});
  window.history.replaceState(null, "", "/");
});

describe("AgentManagementRoute", () => {
  it("opens release review on its own route below the deployment prefix", () => {
    window.history.replaceState(null, "", "/bowhead/agents/manage/review/?release_candidate=arc_1&agent_id=osa_1");
    renderIntl(<AgentManagementRoute />);
    expect(screen.getByText("review")).toBeTruthy();
    expect(getSubagentManagerMock).not.toHaveBeenCalled();
  });

  it("tells the reviewer how to reopen an incomplete review link", () => {
    window.history.replaceState(null, "", "/agents/manage/review/?release_candidate=arc_1");
    renderIntl(<AgentManagementRoute />);
    expect(screen.getByRole("alert").textContent).toContain("请从「待审批」打开审核请求");
    expect(screen.getByRole("link").getAttribute("href")).toBe("/agents/manage/governance/");
  });

  it("opens the release editor for a revisioned Owner Agent", async () => {
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1");
    getSubagentManagerMock.mockResolvedValue({ id: "osa_1", definition_mode: "revisioned" });
    renderIntl(<AgentManagementRoute />);

    expect(await screen.findByTestId("release-editor")).toHaveProperty("textContent", "osa_1");
    expect(getAgentWorkingCopyMock).not.toHaveBeenCalled();
  });

  it("opens the editable legacy definition when release import is still pending", async () => {
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1");
    getSubagentManagerMock.mockResolvedValue({ id: "osa_1", definition_mode: "legacy_mutable", actions: { edit: true } });
    renderIntl(<AgentManagementRoute />);

    expect(await screen.findByTestId("legacy-editor")).toHaveProperty("textContent", "osa_1");
    expect(getSubagentManagerMock).toHaveBeenCalledWith("osa_1");
  });

  it("keeps an import instruction visible when the legacy definition cannot be edited", async () => {
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1");
    getSubagentManagerMock.mockResolvedValue({ id: "osa_1", definition_mode: "legacy_mutable", actions: { edit: false } });
    renderIntl(<AgentManagementRoute />);

    await waitFor(() => expect(screen.getByRole("alert")).toHaveProperty("textContent", expect.stringContaining("发布基线导入")));
  });

  it("falls back to the release read for an older Owner detail response", async () => {
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1");
    getSubagentManagerMock.mockResolvedValue({ id: "osa_1", actions: { edit: true } });
    getAgentWorkingCopyMock.mockRejectedValue(new ApiError(409, "cutover", { code: "agent_release_cutover_required" }));
    renderIntl(<AgentManagementRoute />);

    expect(await screen.findByTestId("legacy-editor")).toHaveProperty("textContent", "osa_1");
  });

  it("uses the legacy editor when an older deployment has no marketplace capability", async () => {
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1");
    managementReadyMock.mockReturnValue(false);
    getSubagentManagerMock.mockResolvedValue({ id: "osa_1", actions: { edit: true } });
    renderIntl(<AgentManagementRoute />);

    expect(await screen.findByTestId("legacy-editor")).toHaveProperty("textContent", "osa_1");
    expect(getAgentWorkingCopyMock).not.toHaveBeenCalled();
  });

  it.each([
    ["missing or invisible (404)", new ApiError(404, "subagent not found")],
    // TeamSubagentApiError carries the response status the same way.
    ["visible but not managed (403)", Object.assign(new Error("only the current active Owner can manage this subagent"), { status: 403 })],
  ])("points a viewer who is not the Owner to the details page instead of Retry: %s", async (_case, cause) => {
    // 116 H4: a non-owner opened the Owner's workbench link and was offered only 重试.
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1&return_view=shared");
    getSubagentManagerMock.mockRejectedValue(cause);
    renderIntl(<AgentManagementRoute />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("只有智能体的所有者能打开它的发布工作台，或者这个智能体不存在。");
    // The banner's actions sit next to the announced message, not inside it.
    const banner = alert.closest<HTMLElement>(".ui-banner")!;
    expect(within(banner).getByRole("link", { name: "查看智能体详情" }).getAttribute("href")).toBe("/agents/detail/?id=osa_1");
    expect(within(banner).getByRole("link", { name: "返回我的智能体" }).getAttribute("href")).toBe("/agents/manage/shared/");
    expect(within(banner).queryByRole("button", { name: "重试" })).toBeNull();
    fireEvent.click(within(banner).getByRole("link", { name: "查看智能体详情" }));
    expect(routerPush).toHaveBeenCalledWith("/agents/detail/?id=osa_1");
  });

  it("keeps Retry with the failure reason when the workbench read itself failed", async () => {
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1");
    getSubagentManagerMock
      .mockRejectedValueOnce(new ApiError(503, "unavailable"))
      .mockResolvedValueOnce({ id: "osa_1", definition_mode: "revisioned" });
    renderIntl(<AgentManagementRoute />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("暂时无法打开这个智能体的发布工作台。");
    expect(alert.textContent).toContain("服务暂时不可用，可能正在重启或维护");
    const banner = alert.closest<HTMLElement>(".ui-banner")!;
    expect(within(banner).queryByRole("link", { name: "查看智能体详情" })).toBeNull();
    fireEvent.click(within(banner).getByRole("button", { name: "重试" }));

    expect(await screen.findByTestId("release-editor")).toHaveProperty("textContent", "osa_1");
  });

  it("does not open the release editor before marketplace readiness", async () => {
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1");
    managementReadyMock.mockReturnValue(false);
    getSubagentManagerMock.mockResolvedValue({ id: "osa_1", definition_mode: "revisioned", actions: { edit: true } });
    renderIntl(<AgentManagementRoute />);

    await waitFor(() => expect(screen.getByRole("alert")).toHaveProperty("textContent", expect.stringContaining("尚未开放版本管理")));
    expect(screen.queryByTestId("release-editor")).toBeNull();
  });
});

it("resolves a different object and returns to the list without remounting the route", async () => {
  const { NextIntlClientProvider } = await import("next-intl");
  const messages = (await import("@/messages/en-US.json")).default;
  const surface = () => <NextIntlClientProvider locale="en-US" messages={messages}><AgentManagementRoute /></NextIntlClientProvider>;
  window.history.replaceState(null, "", "/agents/manage/created/");
  const rendered = render(surface());
  expect(screen.getByText("hub")).toBeTruthy();
  getSubagentManagerMock.mockImplementation((id: string) => Promise.resolve({ id, definition_mode: "revisioned" }));
  window.history.pushState(null, "", "/agents/manage/configure/?agent_id=osa_first&return_view=created");
  rendered.rerender(surface());
  expect(await screen.findByTestId("release-editor")).toHaveProperty("textContent", "osa_first");
  window.history.pushState(null, "", "/agents/manage/configure/?agent_id=osa_second&return_view=archived");
  rendered.rerender(surface());
  await waitFor(() => expect(screen.getByTestId("release-editor").textContent).toBe("osa_second"));
  window.history.pushState(null, "", "/agents/manage/archived/?agent_id=osa_second&release_candidate=arc_1");
  rendered.rerender(surface());
  expect(screen.getByText("hub")).toBeTruthy();
});

it("sends the bare management path to Hired again after a navigation inside the layout", async () => {
  const { NextIntlClientProvider } = await import("next-intl");
  const messages = (await import("@/messages/en-US.json")).default;
  const surface = () => <NextIntlClientProvider locale="en-US" messages={messages}><AgentManagementRoute /></NextIntlClientProvider>;
  window.history.replaceState(null, "", "/agents/manage/created/");
  const rendered = render(surface());
  expect(routerReplace).not.toHaveBeenCalled();
  window.history.pushState(null, "", "/agents/manage/");
  rendered.rerender(surface());
  await waitFor(() => expect(routerReplace).toHaveBeenCalledWith("/agents/manage/hired/"));
});

describe("AgentManagementRoute: a built-in Agent's page (IA P3 B1)", () => {
  it.each(["owner", "team_admin"])("opens the page in place of the list for a %s", async (role) => {
    sessionRoleMock.mockReturnValue({ team_role: role, subagent_creator: true });
    window.history.replaceState(null, "", "/bowhead/agents/manage/builtin/compute/");
    renderIntl(<AgentManagementRoute />);

    expect(screen.getByTestId("builtin-agent-page").textContent).toBe("compute");
    expect(screen.queryByText("hub")).toBeNull();
    expect(getSubagentManagerMock).not.toHaveBeenCalled();
  });

  it.each([
    ["member", true],
    ["audit_admin", true],
    ["owner", false],
  ] as const)("explains to a %s (Agent authoring %s) who may configure built-in Agents, and loads nothing", (role, creator) => {
    sessionRoleMock.mockReturnValue({ team_role: role, subagent_creator: creator });
    window.history.replaceState(null, "", "/agents/manage/builtin/compute/");
    renderIntl(<AgentManagementRoute />);

    const denied = screen.getByTestId("builtin-agents-denied");
    expect(within(denied).getByText("只有负责人和管理员能配置内置智能体")).toBeTruthy();
    expect(within(denied).getByText("内置智能体在市场里可以直接使用。")).toBeTruthy();
    expect(within(denied).getByRole("link", { name: "打开我的智能体" }).getAttribute("href")).toBe("/agents/manage/hired/");
    expect(screen.getByRole("heading", { level: 1, name: "内置智能体" })).toBeTruthy();
    expect(screen.queryByTestId("builtin-agent-page")).toBeNull();
  });
});
