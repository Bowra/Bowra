/**
 * Team-settings shell permission states: announce identity-fetch failures and denied access with role="alert" (still
 * required after the move to the shared EmptyState); identity checking is a LoadingSkeleton (role="status").
 */
import "@testing-library/jest-dom/vitest";
import { useState, type ReactNode } from "react";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { fetchMe, type MeUser } from "@/lib/auth-api";

vi.mock("@/lib/auth-api", () => ({ fetchMe: vi.fn() }));
vi.mock("@/lib/invite-api", () => ({ getAuthCapabilities: vi.fn(async () => null) }));
vi.mock("@/lib/api", () => ({ fetchScheduledJobs: vi.fn(async () => ({ items: [] })) }));
const push = vi.fn();
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push, replace: vi.fn() }) }));
vi.mock("@/components/admin-shell", () => ({ AdminShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));

import { SettingsPageHeader } from "@/components/shell/page-frame";
import { SettingsHeaderSlot, SettingsShell, useSettingsHeaderSlot } from "./settings-shell";

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("SettingsShell 团队设置的权限状态", () => {
  it("读取身份失败：role=alert，并给重试", async () => {
    vi.mocked(fetchMe).mockRejectedValue(new Error("network down"));
    renderIntl(<SettingsShell active="people"><div>protected sentinel</div></SettingsShell>);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("暂时无法确认你的权限");
    expect(screen.getByTestId("settings-gate-error")).toHaveAttribute("data-kind", "error");
    expect(screen.getByRole("button", { name: "重试" })).toBeTruthy();
    expect(screen.queryByText("protected sentinel")).toBeNull();
  });

  it("draws the route title above the gate states for a page that still draws its own head", async () => {
    vi.mocked(fetchMe).mockRejectedValueOnce(new Error("network down"));
    renderIntl(<SettingsShell active="people" title="成员"><h1>page head</h1></SettingsShell>);
    expect(screen.getByRole("heading", { level: 1, name: "成员" })).toBeTruthy();
    await screen.findByRole("alert");
    expect(screen.getByRole("heading", { level: 1, name: "成员" })).toBeTruthy();

    vi.mocked(fetchMe).mockResolvedValue({ id: "u1", team_role: "team_admin", is_team_admin: true } as MeUser);
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    // Once the page renders, its own head is the only H1.
    await screen.findByRole("heading", { level: 1, name: "page head" });
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("keeps the page head while the role is checked and after access is denied", async () => {
    let resolveMe: (me: MeUser) => void = () => {};
    vi.mocked(fetchMe).mockReturnValue(new Promise<MeUser>((resolve) => { resolveMe = resolve; }));
    renderIntl(
      <SettingsShell active="workspaces" header={<SettingsPageHeader title="空间" />}>
        <div>protected sentinel</div>
      </SettingsShell>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "空间" })).toBeTruthy();
    expect(screen.getByRole("status")).toBeTruthy();
    resolveMe({ id: "u1", team_role: "member", is_team_admin: false } as MeUser);
    await screen.findByRole("alert");
    expect(screen.getByRole("heading", { level: 1, name: "空间" })).toBeTruthy();
    expect(screen.queryByText("protected sentinel")).toBeNull();
  });

  it("普通成员进团队设置：role=alert 说明谁能访问", async () => {
    vi.mocked(fetchMe).mockResolvedValue({ id: "u1", team_role: "member", is_team_admin: false } as MeUser);
    renderIntl(<SettingsShell active="people"><div>protected sentinel</div></SettingsShell>);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("只有团队负责人或团队管理员可以访问团队设置");
    // No access is a neutral state, not an error.
    expect(screen.getByTestId("settings-gate-denied")).toHaveAttribute("data-kind", "forbidden");
    expect(screen.queryByText("protected sentinel")).toBeNull();
  });

  it("shows the return to team setup as a banner whose action goes back to setup", async () => {
    vi.mocked(fetchMe).mockResolvedValue({
      id: "u1", team_role: "owner", is_team_admin: true, capabilities: { team_onboarding: true },
    } as MeUser);
    renderIntl(<SettingsShell active="people" returnToSetup><div>page body</div></SettingsShell>);
    const banner = await screen.findByTestId("settings-setup-return");
    expect(banner).toHaveTextContent("正在完成团队启用");
    fireEvent.click(within(banner).getByRole("button", { name: "返回启用状态" }));
    expect(push).toHaveBeenCalledWith("/setup");
  });
});

/** A stateful page: what it puts in the head changes with its own state. */
function CountingPage() {
  const [count, setCount] = useState(1);
  useSettingsHeaderSlot({
    meta: <span>{count} 个</span>,
    actions: <button type="button" onClick={() => setCount((value) => value + 1)}>再加一个</button>,
  });
  return <p>page body</p>;
}

describe("SettingsShell head slot", () => {
  it("draws the page's actions and meta in the route's head once access is allowed, and follows the page's state", async () => {
    vi.mocked(fetchMe).mockResolvedValue({ id: "u1", team_role: "team_admin", is_team_admin: true } as MeUser);
    renderIntl(
      <SettingsShell active="workspaces" header={<SettingsPageHeader title="空间" meta={<span>路由</span>} />}>
        <CountingPage />
      </SettingsShell>,
    );
    const head = screen.getByRole("banner");
    expect(head.querySelector(".ui-page-header__actions")).toBeNull();
    const add = await screen.findByRole("button", { name: "再加一个" });
    expect(head.querySelector(".ui-page-header__actions")?.contains(add)).toBe(true);
    // The route's own meta comes first.
    expect(head.querySelector(".ui-page-header__meta")?.textContent).toBe("路由1 个");
    fireEvent.click(add);
    expect(head.querySelector(".ui-page-header__meta")?.textContent).toBe("路由2 个");
    expect(screen.getByText("page body")).toBeTruthy();
  });

  it("clears the page's head content when the page leaves, and keeps the title", async () => {
    vi.mocked(fetchMe).mockResolvedValue({ id: "u1", team_role: "team_admin", is_team_admin: true } as MeUser);
    function Toggle() {
      const [shown, setShown] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setShown(false)}>离开</button>
          {shown ? <SettingsHeaderSlot actions={<button type="button">页面操作</button>} /> : null}
        </>
      );
    }
    renderIntl(
      <SettingsShell active="workspaces" header={<SettingsPageHeader title="空间" />}>
        <Toggle />
      </SettingsShell>,
    );
    expect(await screen.findByRole("button", { name: "页面操作" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "离开" }));
    expect(screen.queryByRole("button", { name: "页面操作" })).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "空间" })).toBeTruthy();
  });

  it("puts a resource page's return link in the head's crumb, and above the page when there is no head", async () => {
    vi.mocked(fetchMe).mockResolvedValue({ id: "u1", team_role: "team_admin", is_team_admin: true } as MeUser);
    const { unmount } = renderIntl(
      <SettingsShell active="tools" header={<SettingsPageHeader title="工具" />}>
        <p>tools body</p>
      </SettingsShell>,
    );
    const back = await screen.findByRole("link", { name: /返回/ });
    expect(back.closest(".ui-page-header__crumb")).not.toBeNull();
    expect(screen.getAllByRole("link", { name: /返回/ })).toHaveLength(1);
    unmount();

    renderIntl(
      <SettingsShell active="tools">
        <p>tools body</p>
      </SettingsShell>,
    );
    const standalone = await screen.findByRole("link", { name: /返回/ });
    expect(standalone.closest(".ui-page-header")).toBeNull();
  });
});
