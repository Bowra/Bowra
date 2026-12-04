import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";
import { SettingsAccessBoundary } from "./access-boundary";
import { fetchMe, type MeUser } from "@/lib/auth-api";

vi.mock("@/lib/auth-api", () => ({ fetchMe: vi.fn() }));
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

const baseMe: MeUser = {
  id: "u_member",
  email: "member@example.com",
  display_name: "Member",
  avatar_url: null,
  team_id: "team_1",
  tier: "pro",
  role: "user",
  team_role: "member",
  status: "active",
  email_verified: true,
  credit_balance: 0,
  credit_quota: 0,
  locale: "zh-CN",
  timezone: "Asia/Shanghai",
  is_team_admin: false,
  workspace_count: 1,
  needs_onboarding: false,
};

describe("SettingsAccessBoundary", () => {
  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });

  it("does not mount protected people content for member role", async () => {
    vi.mocked(fetchMe).mockResolvedValue(baseMe);

    renderIntl(
      <SettingsAccessBoundary tab="people">
        <div>protected sentinel</div>
      </SettingsAccessBoundary>,
    );

    await screen.findByText("你没有访问此设置页的权限");
    expect(screen.queryByText("protected sentinel")).toBeNull();
    // The answer to the role check is announced (role=alert) with who can access; it is a neutral no-access state.
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("此页面需要");
    expect(screen.getByTestId("settings-access-denied")).toHaveAttribute("data-kind", "forbidden");
  });

  it("keeps the page title above the checking and denied states when the page has no head yet", async () => {
    let resolveMe: (me: MeUser) => void = () => {};
    vi.mocked(fetchMe).mockReturnValue(new Promise<MeUser>((resolve) => { resolveMe = resolve; }));
    renderIntl(
      <SettingsAccessBoundary tab="people" title="成员">
        <div>protected sentinel</div>
      </SettingsAccessBoundary>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "成员" })).toBeTruthy();
    expect(screen.getByRole("status", { name: "正在确认权限…" })).toBeTruthy();

    resolveMe(baseMe);
    await screen.findByText("你没有访问此设置页的权限");
    expect(screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent)).toEqual(["成员"]);
  });

  it("uses a section h2 for the denied title when the page head already has the H1", async () => {
    vi.mocked(fetchMe).mockResolvedValue(baseMe);
    renderIntl(
      <SettingsAccessBoundary tab="people" headed>
        <div>protected sentinel</div>
      </SettingsAccessBoundary>,
    );
    await screen.findByText("你没有访问此设置页的权限");
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(screen.getByRole("heading", { level: 2 })).toBeTruthy();
  });

  it("keeps the system Agent configuration page team-admin only", async () => {
    vi.mocked(fetchMe).mockResolvedValue(baseMe);

    renderIntl(
      <SettingsAccessBoundary tab="subagents">
        <div>protected sentinel</div>
      </SettingsAccessBoundary>,
    );

    await screen.findByText("你没有访问此设置页的权限");
    expect(screen.queryByText("protected sentinel")).toBeNull();
  });

  it("shows retry and sign-in recovery when permissions cannot be verified", async () => {
    vi.mocked(fetchMe).mockRejectedValue(new Error("network down"));

    renderIntl(
      <SettingsAccessBoundary tab="people">
        <div>protected sentinel</div>
      </SettingsAccessBoundary>,
    );

    await screen.findByText("暂时无法确认你的权限");
    expect(screen.getByRole("button", { name: "重试" })).toBeTruthy();
    // Signing in again is a full page load to the sign-in page, returning here.
    expect(screen.getByRole("link", { name: "重新登录" }).getAttribute("href")).toBe(
      `/login/?next=${encodeURIComponent("/team/settings/people/")}`,
    );
    expect(screen.queryByText("protected sentinel")).toBeNull();
  });

  it("retries permission checks", async () => {
    vi.mocked(fetchMe)
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce({ ...baseMe, team_role: "team_admin", is_team_admin: true });

    renderIntl(
      <SettingsAccessBoundary tab="people">
        <div>protected sentinel</div>
      </SettingsAccessBoundary>,
    );

    await screen.findByText("暂时无法确认你的权限");
    fireEvent.click(screen.getByText("重试"));

    await waitFor(() => expect(fetchMe).toHaveBeenCalledTimes(2));
    await screen.findByText("protected sentinel");
  });

  it("does not mount OIDC settings for a team admin", async () => {
    vi.mocked(fetchMe).mockResolvedValue({
      ...baseMe,
      team_role: "team_admin",
      is_team_admin: true,
    });

    renderIntl(
      <SettingsAccessBoundary tab="oidc">
        <div>protected sentinel</div>
      </SettingsAccessBoundary>,
    );

    await screen.findByText("你没有访问此设置页的权限");
    expect(screen.queryByText("protected sentinel")).toBeNull();
  });

  it("allows a team admin to manage public entries", async () => {
    vi.mocked(fetchMe).mockResolvedValue({
      ...baseMe,
      team_role: "team_admin",
      is_team_admin: true,
    });

    renderIntl(
      <SettingsAccessBoundary tab="public-entries">
        <div>protected sentinel</div>
      </SettingsAccessBoundary>,
    );

    await screen.findByText("protected sentinel");
  });

  it("mounts email service settings for team admins", async () => {
    vi.mocked(fetchMe).mockResolvedValue({
      ...baseMe,
      team_role: "team_admin",
      is_team_admin: true,
    });

    renderIntl(
      <SettingsAccessBoundary tab="email-service">
        <div>protected sentinel</div>
      </SettingsAccessBoundary>,
    );

    await screen.findByText("protected sentinel");
  });

  it("does not mount email service settings for members", async () => {
    vi.mocked(fetchMe).mockResolvedValue(baseMe);

    renderIntl(
      <SettingsAccessBoundary tab="email-service">
        <div>protected sentinel</div>
      </SettingsAccessBoundary>,
    );

    await screen.findByText("你没有访问此设置页的权限");
    expect(screen.queryByText("protected sentinel")).toBeNull();
  });

  it.each([
    [{ access_requests: true }, true],
    [{ access_requests: false }, false],
  ])("with capabilities %j shows who can help: %s, never a request button", async (capabilities, shown) => {
    vi.mocked(fetchMe).mockResolvedValue({ ...baseMe, capabilities });

    renderIntl(
      <SettingsAccessBoundary tab="people">
        <div>protected sentinel</div>
      </SettingsAccessBoundary>,
    );

    await screen.findByText("你没有访问此设置页的权限");
    expect(Boolean(screen.queryByTestId("access-who-can-help-team"))).toBe(shown);
    expect(screen.queryByRole("button", { name: "申请访问" })).toBeNull();
  });
});
