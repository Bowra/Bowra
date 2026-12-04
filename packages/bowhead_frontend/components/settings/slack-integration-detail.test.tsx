import "@testing-library/jest-dom/vitest";
import type { ReactNode } from "react";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { catalogText } from "@/__tests__/catalog-glyph";
import { renderIntl } from "@/__tests__/intl-render";
import { ApiError } from "@/lib/api-client";
import { fetchMe, type MeUser } from "@/lib/auth-api";

const state = vi.hoisted(() => ({
  fetchConfig: vi.fn(),
  saveConfig: vi.fn(),
  replace: vi.fn(),
  deployment: vi.fn(),
}));

vi.mock("@/lib/use-app-router", () => ({
  useAppRouter: () => ({ push: vi.fn(), replace: state.replace }),
}));
vi.mock("@/lib/slack-integration-api", () => ({
  fetchSlackAdminConfig: () => state.fetchConfig(),
  beginSlackInstall: vi.fn(),
  updateSlackAdminConfig: (values: unknown) => state.saveConfig(values),
}));
vi.mock("@/lib/settings-nav-counts", () => ({
  loadDeploymentFacts: () => state.deployment(),
}));
vi.mock("@/components/admin-shell", () => ({ AdminShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/auth-api", () => ({ fetchMe: vi.fn() }));

import SlackIntegrationPage from "@/app/(app)/team/settings/integrations/slack/page";
import { SlackIntegrationDetail } from "./slack-integration-detail";

const originalClipboard = navigator.clipboard;

beforeEach(() => {
  state.deployment.mockResolvedValue({ local: true, openapi: true });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: originalClipboard });
});

describe("SlackIntegrationDetail", () => {
  it("returns to integrations without requesting the config outside private deployments", async () => {
    state.deployment.mockResolvedValue({ local: false, openapi: false });

    renderIntl(<SlackIntegrationDetail />);

    await waitFor(() => expect(state.replace).toHaveBeenCalledWith("/team/settings/integrations/"));
    expect(state.fetchConfig).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "Slack" })).toBeNull();
  });

  it("returns to integrations when the config route reports Slack unavailable", async () => {
    state.deployment.mockResolvedValue(null);
    state.fetchConfig.mockRejectedValue(new ApiError(404, "not found"));

    renderIntl(<SlackIntegrationDetail />);

    await waitFor(() => expect(state.replace).toHaveBeenCalledWith("/team/settings/integrations/"));
    expect(screen.queryByRole("heading", { name: "Slack" })).toBeNull();
  });

  it("does not show deployment-mode copy in the administrator page", async () => {
    state.fetchConfig.mockResolvedValue({
      configured: false,
      status: "draft",
      channel_answers_enabled: false,
    });

    renderIntl(<SlackIntegrationDetail />);

    expect(await screen.findByRole("heading", { name: catalogText("zh-CN", "settings.integrations.slack.step1_title") })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/local|Local Only/i);
  });

  it("provides direct, actionable Slack App creation instructions", async () => {
    state.fetchConfig.mockResolvedValue({ configured: false, status: "draft", channel_answers_enabled: false });

    renderIntl(<SlackIntegrationDetail />);

    const createAppLink = await screen.findByRole("link", { name: "打开 Slack App 创建页" });
    expect(createAppLink).toHaveAttribute("href", "https://api.slack.com/apps");
    expect(screen.getByText("Starter app")).toBeTruthy();
    expect(screen.getByText("Create and Install")).toBeTruthy();
    expect(screen.getByText("Your app credentials")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "保存 Slack App 凭据" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "登记团队 Bot 回调并安装" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "开放个人 Slack MCP" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "允许在被 @ 后向频道线程公开回答" })).toBeTruthy();
  });

  it("copies each callback value from its icon button", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    state.fetchConfig.mockResolvedValue({
      configured: true,
      status: "verified",
      channel_answers_enabled: false,
      event_url: "https://example.com/events",
      command_url: "https://example.com/commands",
      interaction_url: "https://example.com/interactions",
      oauth_callback_url: "https://example.com/oauth/callback",
      personal_mcp_oauth_callback_url: "https://example.com/personal-mcp/slack/oauth/callback",
      slack_settings: {
        events: "https://api.slack.com/apps/A1/event-subscriptions",
        slash_commands: "https://api.slack.com/apps/A1/slash-commands",
        interactivity: "https://api.slack.com/apps/A1/interactive-messages",
      },
      required_scopes: ["app_mentions:read", "chat:write"],
    });

    renderIntl(<SlackIntegrationDetail />);

    fireEvent.click(await screen.findByRole("button", { name: "复制 Event Request URL" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://example.com/events"));
    expect(screen.getByRole("button", { name: "已复制 Event Request URL" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "复制 团队 Slack Bot OAuth Redirect URL" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "复制 个人 Slack MCP OAuth Redirect URL" })).toBeTruthy();
    expect(screen.getByText("User Token Scopes")).toBeTruthy();
    expect(screen.getByText("不是 Bot Token Scopes", { exact: false })).toBeTruthy();
    for (const scope of ["search:read.public", "search:read.private", "search:read.mpim", "search:read.im", "search:read.files", "search:read.users", "channels:history", "groups:history", "mpim:history", "im:history", "channels:read", "groups:read", "mpim:read", "im:read", "users:read", "users:read.email"]) {
      expect(screen.getByText(scope)).toBeTruthy();
    }
    expect(screen.getByRole("button", { name: "安装到 Slack" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "配置 Slack 回调" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "打开 Event Subscriptions" })).toHaveAttribute("href", "https://api.slack.com/apps/A1/event-subscriptions");
    expect(screen.getByRole("button", { name: "复制 订阅事件" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "复制 命令" })).toBeTruthy();
    expect(screen.queryByText("安装时请求的 Bot Token Scopes")).toBeNull();
  });
});

describe("SlackIntegrationDetail credentials form", () => {
  const saved = {
    configured: true,
    status: "draft" as const,
    channel_answers_enabled: false,
    client_id: "123.456",
    client_secret_configured: true,
    signing_secret_configured: true,
    oauth_callback_url: "https://example.com/oauth/callback",
  };
  const saveBar = () => screen.getByRole("region", { name: "有未保存的更改" });

  it("saves from the save bar and keeps saved secrets without resending them", async () => {
    state.fetchConfig.mockResolvedValue(saved);
    state.saveConfig.mockResolvedValue({ ...saved, channel_answers_enabled: true });
    renderIntl(<SlackIntegrationDetail />);

    const clientId = await screen.findByRole("textbox", { name: "客户端 ID Client ID" });
    expect(clientId).toHaveProperty("value", "123.456");
    // Required fields carry no visible marker (D1) but are announced as required.
    expect(clientId).toHaveAttribute("aria-required", "true");
    expect(screen.getAllByText("已保存")).toHaveLength(2);
    expect(screen.queryByRole("region", { name: "有未保存的更改" })).toBeNull();

    fireEvent.click(screen.getByRole("checkbox", { name: "允许在被 @ 后向频道线程公开回答" }));
    fireEvent.click(within(saveBar()).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(state.saveConfig).toHaveBeenCalledOnce());
    expect(state.saveConfig.mock.calls[0][0]).toEqual({ client_id: "123.456", channel_answers_enabled: true, status: "draft" });
  });

  it("names the missing Client ID under the field instead of relying on the browser", async () => {
    state.fetchConfig.mockResolvedValue(saved);
    renderIntl(<SlackIntegrationDetail />);
    fireEvent.change(await screen.findByRole("textbox", { name: /客户端 ID/ }), { target: { value: " " } });
    fireEvent.click(within(saveBar()).getByRole("button", { name: "保存" }));

    expect(state.saveConfig).not.toHaveBeenCalled();
    expect(screen.getByText("请填写「客户端 ID」。")).toBeTruthy();
    expect(within(saveBar()).getByText("1 项需要修改：客户端 ID")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: /客户端 ID/ })));
  });

  it("says enabling needs the step 4 install before sending the request", async () => {
    state.fetchConfig.mockResolvedValue(saved);
    renderIntl(<SlackIntegrationDetail />);
    fireEvent.change(await screen.findByRole("combobox", { name: "连接状态" }), { target: { value: "enabled" } });
    fireEvent.click(within(saveBar()).getByRole("button", { name: "保存" }));

    expect(state.saveConfig).not.toHaveBeenCalled();
    expect(screen.getByText("先完成第 4 步「安装到 Slack」，才能启用。")).toBeTruthy();
  });

  it("keeps the save failure in the save bar with the typed values", async () => {
    state.fetchConfig.mockResolvedValue(saved);
    state.saveConfig.mockRejectedValue(new ApiError(500, "boom"));
    renderIntl(<SlackIntegrationDetail />);
    fireEvent.click((await screen.findAllByRole("button", { name: /更换/ }))[0]);
    fireEvent.change(screen.getByLabelText(/客户端密钥/), { target: { value: "new-secret" } });
    fireEvent.click(within(saveBar()).getByRole("button", { name: "保存" }));

    await waitFor(() => expect(state.saveConfig).toHaveBeenCalledOnce());
    expect(state.saveConfig.mock.calls[0][0]).toMatchObject({ client_secret: "new-secret" });
    expect(await within(saveBar()).findByText(/保存失败/)).toBeTruthy();
    expect(screen.getByLabelText(/客户端密钥/)).toHaveProperty("value", "new-secret");
  });
});

describe("Slack integration route head", () => {
  it("keeps the title and the back link in the route's head through the role check", async () => {
    let resolveMe: (me: MeUser) => void = () => {};
    vi.mocked(fetchMe).mockReturnValue(new Promise<MeUser>((resolve) => { resolveMe = resolve; }));
    state.fetchConfig.mockResolvedValue({ configured: false, status: "draft", channel_answers_enabled: false });
    renderIntl(<SlackIntegrationPage />);
    const head = screen.getByRole("banner");
    const title = within(head).getByRole("heading", { level: 1, name: "Slack" });
    const back = within(head).getByRole("link", { name: catalogText("zh-CN", "settings.integrations.detail_common.back") });
    expect(back.getAttribute("href")).toMatch(/\/team\/settings\/integrations\/$/);
    expect(title.closest("header")?.contains(back)).toBe(true);

    resolveMe({ id: "u1", team_role: "team_admin", is_team_admin: true } as MeUser);
    expect(await screen.findByRole("heading", { name: catalogText("zh-CN", "settings.integrations.slack.step1_title") })).toBeTruthy();
    // One head: the page no longer draws its own H1.
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
});
