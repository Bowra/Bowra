import "@testing-library/jest-dom/vitest";
import type { ReactNode } from "react";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { fetchMe, type MeUser } from "@/lib/auth-api";

const state = vi.hoisted(() => ({ push: vi.fn(), fetchOverview: vi.fn() }));

vi.mock("@/lib/use-app-router", () => ({
  useAppRouter: () => ({ push: state.push, replace: vi.fn() }),
}));
vi.mock("@/lib/api", () => ({
  fetchIntegrationOverview: () => state.fetchOverview(),
}));
vi.mock("@/components/admin-shell", () => ({ AdminShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/auth-api", () => ({ fetchMe: vi.fn() }));

import TeamIntegrationsSettingsPage from "@/app/(app)/team/settings/integrations/page";
import { SettingsIntegrations } from "./integrations";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SettingsIntegrations", () => {
  it("shows only enabled, healthy providers as connected", async () => {
    state.fetchOverview.mockResolvedValue({
      items: [
        {
          provider: "feishu",
          available: true,
          configured: true,
          enabled: true,
          healthy: true,
        },
        {
          provider: "slack",
          available: true,
          configured: true,
          enabled: false,
          healthy: false,
        },
        {
          provider: "teams",
          available: true,
          configured: false,
          enabled: false,
          healthy: false,
        },
      ],
    });

    renderIntl(<SettingsIntegrations />);

    expect(await screen.findByText("运行正常")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "可连接" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "即将支持" })).toBeInTheDocument();
    expect(
      screen.getByText("已保存配置，可继续完成接入。"),
    ).toBeInTheDocument();
    expect(screen.getByText("尚未配置。")).toBeInTheDocument();
    expect(screen.queryByText("第三方回调地址")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "继续接入" }));
    expect(state.push).toHaveBeenCalledWith(
      "/team/settings/integrations/slack/",
    );
  });

  it("offers a status check when an enabled channel is unhealthy", async () => {
    state.fetchOverview.mockResolvedValue({
      items: [{ provider: "feishu", available: true, configured: true, enabled: true, healthy: false }],
    });

    renderIntl(<SettingsIntegrations />);

    fireEvent.click(await screen.findByRole("button", { name: "检查状态" }));
    expect(screen.getByText("需要检查")).toBeInTheDocument();
    expect(screen.queryByText("运行正常")).not.toBeInTheDocument();
    expect(state.push).toHaveBeenCalledWith("/team/settings/integrations/feishu/");
  });

  it("does not offer Slack when the deployment does not support it", async () => {
    state.fetchOverview.mockResolvedValue({
      items: [
        {
          provider: "feishu",
          available: true,
          configured: false,
          enabled: false,
          healthy: false,
        },
        {
          provider: "slack",
          available: false,
          configured: false,
          enabled: false,
          healthy: false,
        },
        {
          provider: "teams",
          available: true,
          configured: false,
          enabled: false,
          healthy: false,
        },
      ],
    });

    renderIntl(<SettingsIntegrations />);

    expect(await screen.findByText("飞书")).toBeInTheDocument();
    expect(screen.queryByText("Slack")).not.toBeInTheDocument();
  });
});

describe("Team integrations route", () => {
  it("keeps the title through the role check and adds Refresh to the route's head", async () => {
    let resolveMe: (me: MeUser) => void = () => {};
    vi.mocked(fetchMe).mockReturnValue(new Promise<MeUser>((resolve) => { resolveMe = resolve; }));
    state.fetchOverview.mockResolvedValue({ items: [] });
    renderIntl(<TeamIntegrationsSettingsPage />);
    const head = screen.getByRole("banner");
    expect(within(head).getByRole("heading", { level: 1, name: "消息渠道" })).toBeInTheDocument();
    expect(head.querySelector(".ui-page-header__actions")).toBeNull();

    resolveMe({ id: "u1", team_role: "team_admin", is_team_admin: true } as MeUser);
    const refresh = await within(head).findByRole("button", { name: "刷新" });
    expect(head.querySelector(".ui-page-header__actions")?.contains(refresh)).toBe(true);
    // One head: the page no longer draws its own H1.
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    // Empty groups are one line under their heading.
    expect(await screen.findByText("还没有已连接并正常运行的渠道。")).toHaveClass("ui-state--inline");
  });
});
