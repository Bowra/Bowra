import type { ReactNode } from "react";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { catalogText } from "@/__tests__/catalog-glyph";
import { renderIntl } from "@/__tests__/intl-render";
import { ApiError } from "@/lib/api-client";
import { fetchMe, type MeUser } from "@/lib/auth-api";

const state = vi.hoisted(() => ({ fetchConfig: vi.fn(), saveConfig: vi.fn() }));

vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/lib/teams-integration-api", () => ({
  fetchTeamsAdminConfig: () => state.fetchConfig(),
  updateTeamsAdminConfig: (values: unknown) => state.saveConfig(values),
}));

vi.mock("@/components/admin-shell", () => ({ AdminShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/auth-api", () => ({ fetchMe: vi.fn() }));

import TeamsIntegrationPage from "@/app/(app)/team/settings/integrations/teams/page";
import { TeamsIntegrationDetail } from "./teams-integration-detail";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Teams integration route head", () => {
  it("keeps the title and back link through the role check, then adds the setup guide toggle", async () => {
    let resolveMe: (me: MeUser) => void = () => {};
    vi.mocked(fetchMe).mockReturnValue(new Promise<MeUser>((resolve) => { resolveMe = resolve; }));
    state.fetchConfig.mockResolvedValue({ configured: false, status: "draft" });
    renderIntl(<TeamsIntegrationPage />);
    const head = screen.getByRole("banner");
    const title = within(head).getByRole("heading", { level: 1, name: "Microsoft Teams" });
    const back = within(head).getByRole("link", { name: catalogText("zh-CN", "settings.integrations.detail_common.back") });
    expect(back.getAttribute("href")).toMatch(/\/team\/settings\/integrations\/$/);
    expect(title.closest("header")?.contains(back)).toBe(true);
    expect(head.querySelector(".ui-page-header__actions")).toBeNull();

    resolveMe({ id: "u1", team_role: "team_admin", is_team_admin: true } as MeUser);
    const toggle = await within(head).findByRole("button", { name: catalogText("zh-CN", "settings.integrations.teams.help_show") });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(within(head).getByRole("button", { name: catalogText("zh-CN", "settings.integrations.teams.help_hide") }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("heading", { name: catalogText("zh-CN", "settings.integrations.teams.help_title") })).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
});

const saved = {
  configured: true, status: "enabled" as const, entra_tenant_id: "tenant", microsoft_app_id: "app", teams_manifest_id: "manifest",
  sso_connection_name: "connection", sso_audience: "audience", app_secret_configured: true, allowed_scopes: ["personal"],
};

describe("TeamsIntegrationDetail form", () => {
  it("loads the saved status, shows the saved secret without an input, and saves without resending it", async () => {
    state.fetchConfig.mockResolvedValue(saved);
    state.saveConfig.mockResolvedValue({ ...saved, sso_auth_app_id: "sso" });
    renderIntl(<TeamsIntegrationDetail />);
    const status = await screen.findByRole<HTMLSelectElement>("combobox", { name: "连接状态" });
    expect(status.value).toBe("enabled");
    // The saved secret is a status plus 更换, never an input holding it.
    expect(screen.getByText("已保存")).toBeTruthy();
    expect(screen.getByRole("button", { name: /更换/ })).toBeTruthy();
    // Labels in the person's words, with the Azure console name beside them.
    expect(screen.getByRole("textbox", { name: "租户 ID Directory (tenant) ID" })).toHaveProperty("value", "tenant");

    // No save bar until something changes.
    expect(screen.queryByRole("region", { name: "有未保存的更改" })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: /SSO 应用 ID/ }), { target: { value: "sso" } });
    const bar = screen.getByRole("region", { name: "有未保存的更改" });
    fireEvent.click(within(bar).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(state.saveConfig).toHaveBeenCalledOnce());
    const payload = state.saveConfig.mock.calls[0][0];
    expect(payload).toMatchObject({ status: "enabled", microsoft_app_id: "app", sso_auth_app_id: "sso", app_type: "SingleTenant" });
    expect(payload).not.toHaveProperty("app_secret");
    await waitFor(() => expect(screen.queryByRole("region", { name: "有未保存的更改" })).toBeNull());
  });

  it("names what enabling still needs under each field instead of sending the request", async () => {
    state.fetchConfig.mockResolvedValue({ configured: false, status: "draft", allowed_scopes: ["personal"] });
    renderIntl(<TeamsIntegrationDetail />);
    const status = await screen.findByRole<HTMLSelectElement>("combobox", { name: "连接状态" });
    fireEvent.change(status, { target: { value: "enabled" } });
    fireEvent.click(within(screen.getByRole("region", { name: "有未保存的更改" })).getByRole("button", { name: "保存" }));

    expect(state.saveConfig).not.toHaveBeenCalled();
    expect(screen.getByText("启用前要填写 租户 ID。")).toBeTruthy();
    expect(screen.getByText("启用前要填写 Bot 客户端密钥。")).toBeTruthy();
    // SSO App ID is optional: it falls back to the bot app ID.
    expect(screen.queryByText(/启用前要填写 SSO 应用 ID/)).toBeNull();
    expect(screen.getByText(/6 项需要修改/)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: /租户 ID/ })));
  });

  it("asks for the new secret after 更换 instead of keeping the old one silently", async () => {
    state.fetchConfig.mockResolvedValue({ ...saved, status: "draft" });
    renderIntl(<TeamsIntegrationDetail />);
    fireEvent.click(await screen.findByRole("button", { name: /更换/ }));
    fireEvent.click(within(screen.getByRole("region", { name: "有未保存的更改" })).getByRole("button", { name: "保存" }));
    expect(state.saveConfig).not.toHaveBeenCalled();
    expect(screen.getByText("请填写新的 Bot 客户端密钥，或点「取消更换」。")).toBeTruthy();
  });

  it("puts the fields the server names under those fields", async () => {
    state.fetchConfig.mockResolvedValue({ ...saved, status: "draft" });
    state.saveConfig.mockRejectedValue(new ApiError(422, "missing", {
      code: "teams_missing_configuration",
      body: { detail: { error: { code: "teams_missing_configuration", fields: ["sso_audience"] } } },
    }));
    renderIntl(<TeamsIntegrationDetail />);
    fireEvent.change(await screen.findByRole("combobox", { name: "连接状态" }), { target: { value: "enabled" } });
    fireEvent.click(within(screen.getByRole("region", { name: "有未保存的更改" })).getByRole("button", { name: "保存" }));
    expect(await screen.findByText("启用前要填写 SSO 受众。")).toBeTruthy();
  });
});
