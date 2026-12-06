import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { openRowMenu } from "@/__tests__/row-actions";
import { ToastContainer } from "@/components/chat/toast-container";
import { AdminMembersError, fetchAdminMembers, revokeMemberWorkspaceGrant, upsertMemberWorkspaceGrant } from "@/lib/admin-members-api";
import { fetchTeamSpaceMembers, type SpaceMemberRow, type TeamSpaceRow } from "@/lib/admin-spaces-api";
import { getSpaceInstructions, listSpaceInstructionVersions } from "@/lib/api";
import { switchActiveSpace } from "@/lib/use-space";
import { _clearAllToasts } from "@/lib/use-toast";

import { SpaceDetailDrawer } from "./space-detail-drawer";

const push = vi.fn();

vi.mock("@/lib/admin-spaces-api", () => ({
  AdminSpacesError: class AdminSpacesError extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
  fetchTeamSpaceMembers: vi.fn(),
}));
vi.mock("@/lib/admin-members-api", () => ({
  AdminMembersError: class AdminMembersError extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
  fetchAdminMembers: vi.fn(),
  upsertMemberWorkspaceGrant: vi.fn(),
  revokeMemberWorkspaceGrant: vi.fn(),
}));
vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return { ...actual, getSpaceInstructions: vi.fn(), listSpaceInstructionVersions: vi.fn(), saveSpaceInstructions: vi.fn() };
});
vi.mock("@/lib/use-space", () => ({ switchActiveSpace: vi.fn(), useSpace: () => ({ activeId: "ws_ops", items: [] }) }));
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push, replace: vi.fn() }) }));

const space: TeamSpaceRow = {
  workspace_id: "ws_ops",
  name: "Ops",
  description: null,
  status: "active",
  member_count: 3,
  admin_count: 1,
  caller_membership: null,
  created_at: "2026-07-01T00:00:00Z",
  updated_at: "2026-07-01T00:00:00Z",
  revision: 2,
};
const member = (overrides: Partial<SpaceMemberRow> & Pick<SpaceMemberRow, "user_id" | "email">): SpaceMemberRow => ({
  display_name: null,
  role: "member",
  joined_at: "2026-07-02T00:00:00Z",
  team_role: "member",
  ...overrides,
});
const ada = member({ user_id: "u_ada", email: "ada@example.com", display_name: "Ada", role: "admin" });
const owner = member({ user_id: "u_owner", email: "owner@example.com", display_name: "Owner", team_role: "owner" });
const left = member({ user_id: "u_left", email: "left@example.com", role: "viewer", team_role: null });

function renderDrawer(props: Partial<Parameters<typeof SpaceDetailDrawer>[0]> = {}) {
  const handlers = { onClose: vi.fn(), onChanged: vi.fn(), onArchive: vi.fn(), onRestore: vi.fn() };
  renderIntl(<><SpaceDetailDrawer space={space} busy={false} {...handlers} {...props} /><ToastContainer /></>);
  return handlers;
}
const rowOf = (text: string) => screen.getByText(text).closest("tr")!;
const reasonOf = (element: Element) =>
  (element.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");

beforeEach(() => {
  vi.mocked(fetchTeamSpaceMembers).mockResolvedValue({ items: [ada, owner, left] });
  vi.mocked(getSpaceInstructions).mockResolvedValue({
    workspace_id: "ws_ops", version: 1, content: "Formal tone.", updated_by_name: null, updated_at: null,
    max_chars: 6000, can_edit: true, archived: false, administrators: [],
  });
  vi.mocked(listSpaceInstructionVersions).mockResolvedValue([]);
  vi.mocked(upsertMemberWorkspaceGrant).mockResolvedValue({ ok: true });
  vi.mocked(revokeMemberWorkspaceGrant).mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  _clearAllToasts();
});

describe("SpaceDetailDrawer · members", () => {
  it("shows the whole roster with Team roles to a Team admin who has not joined, and says what they cannot see", async () => {
    renderDrawer();
    expect(await screen.findByRole("table", { name: "「Ops」的成员" })).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Ops" })).toBeTruthy();
    expect(screen.getByText(/你没有加入这个空间/)).toBeTruthy();
    expect(within(rowOf("Owner")).getByText("负责人")).toBeTruthy();
    expect(within(rowOf("left@example.com")).getByText("不在团队中")).toBeTruthy();
    expect(screen.getByText("3 人 · 管理员 1", { exact: false })).toBeTruthy();
  });

  it("locks the only administrator's role and removal, and says why", async () => {
    renderDrawer();
    const select = await screen.findByRole("combobox", { name: "Ada 的空间角色" });
    expect(select.getAttribute("aria-disabled")).toBe("true");
    expect(reasonOf(select)).toContain("这是空间唯一的管理员");
    // Written on the row itself, not only in a tooltip, so it reads on touch screens.
    const note = document.getElementById(select.getAttribute("aria-describedby")?.split(" ")[0] ?? "");
    expect(note?.className).toBe("space-drawer-lock");
    expect(note?.closest("tr")?.contains(select)).toBe(true);
    const menu = await openRowMenu("Ada 的更多操作");
    const remove = within(menu).getByRole("menuitem", { name: /移出空间/ });
    expect(remove.getAttribute("aria-disabled")).toBe("true");
    expect(reasonOf(remove)).toContain("这是空间唯一的管理员");
  });

  it("adds a team member with Member by default, from a server search that skips people already in, and offers Undo", async () => {
    vi.mocked(fetchAdminMembers).mockResolvedValue({
      owner_id: "u_owner",
      your_role: "owner",
      total: 2,
      items: [
        { user_id: "u_neo", email: "neo@example.com", display_name: "Neo", tier: "pro", is_owner: false, team_role: "member", promoted_at: null, created_at: "2026-07-01T00:00:00Z", last_active_at: null },
        { user_id: "u_ada", email: "ada@example.com", display_name: "Ada", tier: "pro", is_owner: false, team_role: "member", promoted_at: null, created_at: "2026-07-01T00:00:00Z", last_active_at: null },
      ],
    });
    const handlers = renderDrawer();
    await screen.findByRole("table", { name: "「Ops」的成员" });
    const input = screen.getByRole("combobox", { name: "添加人员" });
    fireEvent.focus(input);
    const option = await screen.findByRole("option", { name: /Neo/ });
    expect(within(screen.getByRole("listbox")).queryByRole("option", { name: /Ada/ })).toBeNull();
    await waitFor(() => expect(fetchAdminMembers).toHaveBeenCalledWith({ page: 1, size: 20, q: "" }));
    fireEvent.click(option);
    expect((screen.getByRole("combobox", { name: "角色" }) as HTMLSelectElement).value).toBe("member");
    fireEvent.click(screen.getByRole("button", { name: "添加" }));

    await waitFor(() => expect(upsertMemberWorkspaceGrant).toHaveBeenCalledWith("u_neo", "ws_ops", "member"));
    expect(await screen.findByText("已把 Neo 加入「Ops」。")).toBeTruthy();
    expect(handlers.onChanged).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    await waitFor(() => expect(revokeMemberWorkspaceGrant).toHaveBeenCalledWith("u_neo", "ws_ops"));
  });

  it("applies a promotion at once and confirms a demotion before writing it", async () => {
    vi.mocked(fetchTeamSpaceMembers).mockResolvedValue({ items: [ada, { ...owner, role: "admin" }, left] });
    renderDrawer();
    fireEvent.change(await screen.findByRole("combobox", { name: "left@example.com 的空间角色" }), { target: { value: "member" } });
    await waitFor(() => expect(upsertMemberWorkspaceGrant).toHaveBeenCalledWith("u_left", "ws_ops", "member"));
    expect(screen.queryByRole("dialog", { name: /改为/ })).toBeNull();

    fireEvent.change(screen.getByRole("combobox", { name: "Owner 的空间角色" }), { target: { value: "viewer" } });
    const confirm = await screen.findByRole("dialog", { name: "把 Owner 改为只读？" });
    expect(upsertMemberWorkspaceGrant).toHaveBeenCalledTimes(1);
    fireEvent.click(within(confirm).getByRole("button", { name: "修改角色" }));
    await waitFor(() => expect(upsertMemberWorkspaceGrant).toHaveBeenLastCalledWith("u_owner", "ws_ops", "viewer"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "把 Owner 改为只读？" })).toBeNull());
  });

  it("removes at once with Undo, which puts the person back with their old role", async () => {
    renderDrawer();
    await screen.findByRole("table", { name: "「Ops」的成员" });
    fireEvent.click(within(await openRowMenu("left@example.com 的更多操作")).getByRole("menuitem", { name: "移出空间" }));
    await waitFor(() => expect(revokeMemberWorkspaceGrant).toHaveBeenCalledWith("u_left", "ws_ops"));
    expect(await screen.findByText("已把 left@example.com 移出「Ops」。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    await waitFor(() => expect(upsertMemberWorkspaceGrant).toHaveBeenCalledWith("u_left", "ws_ops", "viewer"));
  });

  it("keeps the roster when a change fails and names the operation and the cause", async () => {
    vi.mocked(upsertMemberWorkspaceGrant).mockRejectedValue(new AdminMembersError(409, "workspace_archived", "raw"));
    renderDrawer();
    fireEvent.change(await screen.findByRole("combobox", { name: "left@example.com 的空间角色" }), { target: { value: "member" } });
    expect(await screen.findByText("没能修改 left@example.com 的角色：这个空间已归档，请先恢复再修改。")).toBeTruthy();
    expect(screen.getByRole("table", { name: "「Ops」的成员" })).toBeTruthy();
    expect(screen.queryByText("raw")).toBeNull();
  });

  it("opens an archived Space read-only, with Restore in its menu", async () => {
    const handlers = renderDrawer({ space: { ...space, status: "archived", caller_membership: "admin" } });
    await screen.findByRole("table", { name: "「Ops」的成员" });
    expect(screen.queryByRole("combobox", { name: "添加人员" })).toBeNull();
    expect(screen.getByText(/这个空间已归档/)).toBeTruthy();
    const select = screen.getByRole("combobox", { name: "left@example.com 的空间角色" });
    expect(reasonOf(select)).toContain("空间已归档，恢复后才能修改。");
    fireEvent.click(within(await openRowMenu("Ops 的更多操作")).getByRole("menuitem", { name: "恢复" }));
    expect(handlers.onRestore).toHaveBeenCalledWith(expect.objectContaining({ workspace_id: "ws_ops" }));
  });
});

describe("SpaceDetailDrawer · head menu and instructions", () => {
  it("offers switching only to a Space the caller is in", async () => {
    renderDrawer();
    const menu = await openRowMenu("Ops 的更多操作");
    const switchItem = within(menu).getByRole("menuitem", { name: /切换到此空间/ });
    expect(switchItem.getAttribute("aria-disabled")).toBe("true");
    expect(reasonOf(switchItem)).toContain("你不在这个空间里");
    cleanup();

    renderDrawer({ space: { ...space, caller_membership: "member" } });
    fireEvent.click(within(await openRowMenu("Ops 的更多操作")).getByRole("menuitem", { name: "在空间设置中打开" }));
    expect(switchActiveSpace).toHaveBeenCalledWith("ws_ops");
    expect(push).toHaveBeenCalledWith("/space/settings/general/");
  });

  it("edits the AI work instructions in a tab, and asks before a tab switch drops unsaved text", async () => {
    renderDrawer();
    fireEvent.click(await screen.findByRole("tab", { name: "AI 工作说明" }));
    const editor = await screen.findByRole("textbox", { name: /工作说明/ });
    fireEvent.change(editor, { target: { value: "Formal tone, short answers." } });
    fireEvent.click(screen.getByRole("tab", { name: "成员" }));
    expect(screen.getByRole("tab", { name: "AI 工作说明" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("有未保存的修改，切换标签会丢掉它们。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "放弃修改" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: "成员" }).getAttribute("aria-selected")).toBe("true"));
    fireEvent.click(screen.getByRole("tab", { name: "AI 工作说明" }));
    expect(((await screen.findByRole("textbox", { name: /工作说明/ })) as HTMLTextAreaElement).value).toBe("Formal tone.");
  });
});
