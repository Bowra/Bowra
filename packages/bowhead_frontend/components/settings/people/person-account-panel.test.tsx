import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import type { AdminMemberRow } from "@/lib/admin-members-api";

import { PersonAccountPanel } from "./person-account-panel";

vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

const member: AdminMemberRow = {
  user_id: "u_ada",
  email: "ada@example.com",
  display_name: "Ada",
  tier: "pro",
  is_owner: false,
  team_role: "member",
  promoted_at: null,
  created_at: "2026-06-03T00:00:00Z",
  last_active_at: null,
};

function renderPanel(props: Partial<Parameters<typeof PersonAccountPanel>[0]> = {}) {
  const handlers = {
    onChangeRole: vi.fn(),
    onRecovery: vi.fn(),
    onOrganization: vi.fn(),
    onTransfer: vi.fn(),
    onDeactivate: vi.fn(),
  };
  renderIntl(
    <PersonAccountPanel
      member={member}
      currentUserId="u_admin"
      callerIsOwner={false}
      deploymentMode="local"
      canViewCredits={false}
      localDirectory={false}
      editionActions={[]}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}
const reasonOf = (element: Element) => document.getElementById(element.getAttribute("aria-describedby") ?? "")?.textContent;

afterEach(cleanup);

describe("PersonAccountPanel", () => {
  it("shows a Team admin the person's role, sign-in and removal, and why the role cannot change", () => {
    const handlers = renderPanel();
    expect(screen.getByRole("heading", { name: "团队角色" })).toBeTruthy();
    const changeRole = screen.getByRole("button", { name: "修改团队角色" }) as HTMLButtonElement;
    expect(changeRole.disabled).toBe(true);
    expect(reasonOf(changeRole)).toBe("只有负责人能修改团队角色。");
    // Only the Owner transfers ownership; without credits access or a local directory those groups are absent.
    expect(screen.queryByRole("button", { name: "转让负责人…" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "额度" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "任职资料" })).toBeNull();
    expect(screen.getByText("移出所有空间，并停用账号。")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "生成密码重置链接" }));
    fireEvent.click(screen.getByRole("button", { name: "移出团队…" }));
    expect(handlers.onRecovery).toHaveBeenCalledTimes(1);
    expect(handlers.onDeactivate).toHaveBeenCalledTimes(1);
    expect(handlers.onChangeRole).not.toHaveBeenCalled();
  });

  it("gives the Owner role changes and transfer, with credits and the organization profile when available", () => {
    const handlers = renderPanel({ callerIsOwner: true, currentUserId: "u_owner", canViewCredits: true, localDirectory: true, deploymentMode: "saas" });
    fireEvent.click(screen.getByRole("button", { name: "修改团队角色" }));
    expect(handlers.onChangeRole).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: "查看额度" }).getAttribute("href")).toContain("/admin/credits/users/?user_id=u_ada");
    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    expect(handlers.onOrganization).toHaveBeenCalledTimes(1);
    expect(screen.getByText("把团队负责人转给 Ada，你会变成团队管理员。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "转让负责人…" }));
    expect(handlers.onTransfer).toHaveBeenCalledTimes(1);
    // In SaaS removal keeps the account.
    expect(screen.getByText("移出所有空间，释放团队席位；账号本身保留。")).toBeTruthy();
  });

  it("keeps the Owner's and the viewer's own actions visible, disabled, with their reasons", () => {
    renderPanel({ member: { ...member, user_id: "u_owner", is_owner: true, team_role: "owner" }, callerIsOwner: true, currentUserId: "u_owner" });
    const transfer = screen.getByRole("button", { name: "转让负责人…" }) as HTMLButtonElement;
    expect(transfer.disabled).toBe(true);
    expect(reasonOf(transfer)).toBe("这位已经是团队负责人。");
    const remove = screen.getByRole("button", { name: "移出团队…" }) as HTMLButtonElement;
    expect(remove.disabled).toBe(true);
    expect(reasonOf(remove)).toBe("负责人不能移除，请先转让负责人");
    const recovery = screen.getByRole("button", { name: "生成密码重置链接" }) as HTMLButtonElement;
    expect(recovery.disabled).toBe(true);
    expect(reasonOf(recovery)).toBeTruthy();
  });

  it("lists the edition's sign-in actions under 登录 and waits for the deployment before offering removal", () => {
    const onSelect = vi.fn();
    renderPanel({
      deploymentMode: null,
      editionActions: [{ id: "oidc-userinfo", label: "查看单点登录信息", icon: null, onSelect }],
    });
    expect(screen.getByText("单点登录")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "查看单点登录信息" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "移出团队…" })).toBeNull();
  });
});
