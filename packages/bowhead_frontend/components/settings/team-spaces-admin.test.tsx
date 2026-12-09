import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { chooseRowAction, menuItemNames, openRowMenu } from "@/__tests__/row-actions";
import {
  archiveTeamSpace,
  createTeamSpace,
  fetchTeamSpace,
  fetchTeamSpaceMembers,
  fetchTeamSpacesPage,
  permanentlyDeleteTeamSpace,
  restoreTeamSpace,
  type TeamSpaceRow,
} from "@/lib/admin-spaces-api";
import { fetchAdminMembers } from "@/lib/admin-members-api";
import { getSpaceInstructions, listSpaceInstructionVersions } from "@/lib/api";
import { ToastContainer } from "@/components/chat/toast-container";
import { _clearAllToasts } from "@/lib/use-toast";
import { SettingsHeaderHost } from "@/components/shell/settings-header-slot";
import { SettingsPageHeader } from "@/components/shell/page-frame";

import { TeamSpacesAdmin } from "./team-spaces-admin";

vi.mock("@/lib/admin-spaces-api", () => ({
  AdminSpacesError: class AdminSpacesError extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
  fetchTeamSpacesPage: vi.fn(),
  fetchTeamSpace: vi.fn(),
  fetchTeamSpaceMembers: vi.fn(),
  createTeamSpace: vi.fn(),
  archiveTeamSpace: vi.fn(),
  restoreTeamSpace: vi.fn(),
  permanentlyDeleteTeamSpace: vi.fn(),
}));

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...actual,
    getSpaceInstructions: vi.fn(),
    listSpaceInstructionVersions: vi.fn(),
    saveSpaceInstructions: vi.fn(),
  };
});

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

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

vi.mock("@/lib/use-space", () => ({
  useSpace: () => ({
    items: [],
    activeId: "ws_joined",
    activeName: "Joined",
    loading: false,
    error: null,
    setActiveId: vi.fn(),
    refresh: vi.fn(),
  }),
  invalidateSpaces: vi.fn(),
  switchActiveSpace: vi.fn(),
}));

const spaces: TeamSpaceRow[] = [
  {
    workspace_id: "ws_joined",
    name: "Joined",
    description: null,
    status: "active",
    member_count: 4,
    admin_count: 1,
    caller_membership: "admin",
    created_at: "2026-07-01T00:00:00Z",
    updated_at: "2026-07-01T00:00:00Z",
    revision: 3,
  },
  {
    workspace_id: "ws_unjoined",
    name: "Unjoined",
    description: null,
    status: "active",
    member_count: 2,
    admin_count: 1,
    caller_membership: null,
    created_at: "2026-07-02T00:00:00Z",
    updated_at: "2026-07-02T00:00:00Z",
    revision: 7,
  },
];

describe("TeamSpacesAdmin", () => {
  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
    window.history.replaceState(null, "", "/");
  });

  const rowOf = (name: string) => screen.getByText(name).closest("tr")!;
  const renderWithHead = () => renderIntl(
    <SettingsHeaderHost header={<SettingsPageHeader title="空间" />}><TeamSpacesAdmin /></SettingsHeaderHost>,
  );

  it("lists every team Space with its members and the caller's own role, without exposing content", async () => {
    vi.mocked(fetchTeamSpacesPage).mockResolvedValue({ items: spaces, next_cursor: null });

    renderIntl(<TeamSpacesAdmin />);

    expect(await screen.findByText("Unjoined")).toBeTruthy();
    expect(screen.getByRole("table", { name: "空间列表" })).toBeTruthy();
    expect(within(rowOf("Unjoined")).getByText("未加入")).toBeTruthy();
    expect(within(rowOf("Joined")).getByText("管理员")).toBeTruthy();
    expect(within(rowOf("Joined")).getByText("4 人 · 管理员 1")).toBeTruthy();
    // Under the default filter every row is active, so no row carries a status.
    expect(within(screen.getByRole("table", { name: "空间列表" })).queryByText("启用中")).toBeNull();
    expect(screen.queryByTestId("workspace-i18n")).toBeNull();
  });

  it("marks only archived rows with their status", async () => {
    vi.mocked(fetchTeamSpacesPage).mockResolvedValue({
      items: [spaces[0], { ...spaces[1], status: "archived" }],
      next_cursor: null,
    });
    renderIntl(<TeamSpacesAdmin />);
    await screen.findByText("Joined");
    expect(within(rowOf("Unjoined")).getByText("已归档")).toBeTruthy();
    expect(within(rowOf("Joined")).queryByText("已归档")).toBeNull();
  });

  it("creates a Space from a name-only dialog in the page head, naming an empty name under the field", async () => {
    vi.mocked(fetchTeamSpacesPage).mockResolvedValue({ items: spaces, next_cursor: null });
    vi.mocked(createTeamSpace).mockResolvedValue({ ...spaces[0], workspace_id: "ws_new", name: "Ops" });
    vi.mocked(fetchTeamSpaceMembers).mockResolvedValue({ items: [] });
    renderWithHead();
    await screen.findByText("Unjoined");
    // No create form on the page itself: the head carries the action.
    expect(screen.queryByRole("textbox", { name: "空间名称" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "新建空间" }));
    const dialog = await screen.findByRole("dialog", { name: "新建空间" });
    const create = within(dialog).getByRole("button", { name: "创建" }) as HTMLButtonElement;
    expect(create.disabled).toBe(false);
    fireEvent.click(create);
    expect(within(dialog).getByRole("alert").textContent).toBe("请填写「空间名称」。");
    const name = within(dialog).getByRole("textbox", { name: "空间名称" });
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(name.getAttribute("maxlength")).toBe("120");
    fireEvent.change(name, { target: { value: " Ops " } });
    expect(within(dialog).queryByRole("alert")).toBeNull();
    fireEvent.click(create);
    await waitFor(() => expect(createTeamSpace).toHaveBeenCalledWith({ name: "Ops", set_as_current: false }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "新建空间" })).toBeNull());
    await waitFor(() => expect(fetchTeamSpacesPage).toHaveBeenCalledTimes(2));
    // The new Space opens at once, ready to add people.
    expect(await screen.findByRole("dialog", { name: "Ops" })).toBeTruthy();
    expect(new URL(window.location.href).searchParams.get("space")).toBe("ws_new");
  });

  it("keeps the create dialog open for a server-side name length error", async () => {
    vi.mocked(fetchTeamSpacesPage).mockResolvedValue({ items: spaces, next_cursor: null });
    const { AdminSpacesError } = await import("@/lib/admin-spaces-api");
    vi.mocked(createTeamSpace).mockRejectedValue(new AdminSpacesError(422, "workspace_name_too_long", "raw"));
    renderWithHead();
    await screen.findByText("Unjoined");
    fireEvent.click(screen.getByRole("button", { name: "新建空间" }));
    const dialog = await screen.findByRole("dialog", { name: "新建空间" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "空间名称" }), { target: { value: "Joined" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "创建" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("120");
    expect(dialog.textContent).not.toContain("raw");
  });

  it("says there are no Spaces yet, with a create action, when nothing is filtered", async () => {
    vi.mocked(fetchTeamSpacesPage).mockResolvedValue({ items: [], next_cursor: null });
    renderIntl(<TeamSpacesAdmin />);
    expect(await screen.findByText("还没有空间")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "新建空间" }));
    expect(await screen.findByRole("dialog", { name: "新建空间" })).toBeTruthy();
  });

  it("says no Space matches and clears the filters when a filter is set", async () => {
    vi.mocked(fetchTeamSpacesPage).mockImplementation(async (options) => ({
      items: options.q ? [] : spaces,
      next_cursor: null,
    }));
    renderIntl(<TeamSpacesAdmin />);
    await screen.findByText("Joined");
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索空间" }), { target: { value: "nothing" } });
    expect(await screen.findByText("没有符合条件的空间")).toBeTruthy();
    expect(screen.queryByText("还没有空间")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(await screen.findByText("Joined")).toBeTruthy();
    expect((screen.getByRole("searchbox", { name: "搜索空间" }) as HTMLInputElement).value).toBe("");
  });

  it("keeps the list when a change fails, naming the operation and the cause above it", async () => {
    vi.mocked(fetchTeamSpacesPage).mockResolvedValue({ items: spaces, next_cursor: null });
    const { AdminSpacesError } = await import("@/lib/admin-spaces-api");
    vi.mocked(archiveTeamSpace).mockRejectedValue(new AdminSpacesError(409, "last_active_space", "raw"));
    renderIntl(<TeamSpacesAdmin />);
    await chooseRowAction("Unjoined 的更多操作", "归档", { danger: false });
    expect(await screen.findByText("没能归档「Unjoined」：团队最后一个启用中的空间不能归档。")).toBeTruthy();
    expect(screen.getByText("Joined")).toBeTruthy();
    expect(screen.getByRole("table", { name: "空间列表" })).toBeTruthy();
  });

  it("requires an explicit recovery administrator when an archived space has none", async () => {
    const archived: TeamSpaceRow = {
      ...spaces[1],
      status: "archived",
      admin_count: 0,
      revision: 8,
    };
    vi.mocked(fetchTeamSpacesPage).mockResolvedValue({ items: [archived], next_cursor: null });
    vi.mocked(fetchAdminMembers).mockResolvedValue({
      owner_id: "u_owner",
      your_role: "owner",
      items: [
        {
          user_id: "u_owner",
          email: "owner@example.com",
          display_name: "Owner",
          tier: "ultra",
          is_owner: true,
          team_role: "owner",
          promoted_at: null,
          created_at: "2026-07-01T00:00:00Z",
          last_active_at: null,
        },
      ],
    });
    vi.mocked(restoreTeamSpace).mockResolvedValue({
      ...archived,
      status: "active",
      admin_count: 1,
      revision: 9,
    });

    renderIntl(<TeamSpacesAdmin />);

    await screen.findByText("Unjoined");
    await chooseRowAction("Unjoined 的更多操作", "恢复");
    const dialog = await screen.findByRole("dialog", { name: "恢复" });
    const restoreButton = within(dialog).getByRole("button", { name: "恢复" });
    expect((restoreButton as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("恢复管理员"), {
      target: { value: "u_owner" },
    });
    fireEvent.click(restoreButton);

    await waitFor(() =>
      expect(restoreTeamSpace).toHaveBeenCalledWith(
        "ws_unjoined",
        8,
        "u_owner",
      ),
    );
  });

  it("opens a Space's details from its row and closes them with Back's history entry", async () => {
    vi.mocked(fetchTeamSpacesPage).mockResolvedValue({ items: spaces, next_cursor: null });
    vi.mocked(fetchTeamSpaceMembers).mockResolvedValue({ items: [] });
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    renderIntl(<TeamSpacesAdmin />);
    fireEvent.click(within(await screen.findByText("Unjoined").then((cell) => cell.closest("tr")!)).getByText("Unjoined"));
    const drawer = await screen.findByRole("dialog", { name: "Unjoined" });
    await waitFor(() => expect(fetchTeamSpaceMembers).toHaveBeenCalledWith("ws_unjoined"));
    expect(new URL(window.location.href).searchParams.get("space")).toBe("ws_unjoined");
    fireEvent.click(within(drawer).getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Unjoined" })).toBeNull());
    expect(back).toHaveBeenCalledTimes(1);
    back.mockRestore();
  });

  it("opens the Space a link names, and says why when it cannot be read", async () => {
    vi.mocked(fetchTeamSpacesPage).mockResolvedValue({ items: spaces, next_cursor: null });
    vi.mocked(fetchTeamSpaceMembers).mockResolvedValue({ items: [] });
    vi.mocked(fetchTeamSpace).mockResolvedValue(spaces[1]);
    window.history.replaceState(null, "", "/?space=ws_unjoined");
    const { unmount } = renderIntl(<TeamSpacesAdmin />);
    expect(await screen.findByRole("dialog", { name: "Unjoined" })).toBeTruthy();
    expect(fetchTeamSpace).toHaveBeenCalledWith("ws_unjoined");
    unmount();

    const { AdminSpacesError } = await import("@/lib/admin-spaces-api");
    vi.mocked(fetchTeamSpace).mockRejectedValue(new AdminSpacesError(404, "workspace_not_found", "raw"));
    window.history.replaceState(null, "", "/?space=ws_gone");
    renderIntl(<TeamSpacesAdmin />);
    const dialog = await screen.findByRole("dialog", { name: "无法打开这个空间" });
    expect(await within(dialog).findByText("没能读取这个空间：这个空间已不存在或已不属于当前团队，列表已刷新。")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
    // A link opened the drawer, so closing it drops the parameter instead of going Back.
    await waitFor(() => expect(new URL(window.location.href).searchParams.get("space")).toBeNull());
  });

  it("uses server cursors and resets to the first page when searching", async () => {
    vi.mocked(fetchTeamSpacesPage).mockImplementation(async (options) => ({
      items: options.cursor ? [spaces[1]] : [spaces[0]],
      next_cursor: options.cursor || options.q ? null : "page-2",
    }));

    renderIntl(<TeamSpacesAdmin />);
    expect(await screen.findByText("Joined")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("Unjoined")).toBeTruthy();
    expect(screen.getByText("第 2 页")).toBeTruthy();
    expect(fetchTeamSpacesPage).toHaveBeenCalledWith({
      status: "active", q: "", pageSize: 20, cursor: "page-2",
    });

    // The search applies as it is typed, without a search button.
    expect(screen.queryByRole("button", { name: "搜索" })).toBeNull();
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索空间" }), { target: { value: "Joined" } });
    expect(await screen.findByText("第 1 页")).toBeTruthy();
    await waitFor(() => expect(fetchTeamSpacesPage).toHaveBeenLastCalledWith({
      status: "active", q: "Joined", pageSize: 20, cursor: null,
    }));
  });

  it("shows a load error without claiming there are no matches, and retries the same search", async () => {
    let attempts = 0;
    vi.mocked(fetchTeamSpacesPage).mockImplementation(async (options) => {
      if (options.q === "Joined" && ++attempts === 1) {
        throw new Error("temporary gateway error");
      }
      return { items: [spaces[0]], next_cursor: null };
    });

    renderIntl(<TeamSpacesAdmin />);
    await screen.findByText("Joined");
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索空间" }), { target: { value: "Joined" } });

    expect(await screen.findByText(/空间列表加载失败/)).toBeTruthy();
    expect(screen.queryByText("没有符合条件的空间")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("Joined")).toBeTruthy();
    expect(attempts).toBe(2);
  });
});

describe("TeamSpacesAdmin 行尾「⋯」（外观段第四批）", () => {
  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
    _clearAllToasts();
    window.history.replaceState(null, "", "/");
  });
  const archived: TeamSpaceRow = { ...spaces[1], workspace_id: "ws_archived", name: "Archived", status: "archived", revision: 8 };

  it("offers Open details, Switch and Archive for active spaces; Archive runs at once with the row revision and offers undo", async () => {
    vi.mocked(fetchTeamSpacesPage).mockResolvedValue({ items: spaces, next_cursor: null });
    vi.mocked(archiveTeamSpace).mockResolvedValue({ ...spaces[1], status: "archived", revision: 8 });
    renderIntl(<><TeamSpacesAdmin /><ToastContainer /></>);
    await screen.findByText("Unjoined");
    expect(screen.queryByRole("button", { name: "归档" })).toBeNull();
    const menu = await openRowMenu("Unjoined 的更多操作");
    expect(menuItemNames(menu)).toEqual(["打开详情", "切换到此空间", "归档"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "归档" }));
    await waitFor(() => expect(archiveTeamSpace).toHaveBeenCalledWith("ws_unjoined", 7));
    expect(screen.queryByRole("dialog", { name: "归档" })).toBeNull();
    const undoToast = await screen.findByText("已归档空间“Unjoined”");
    expect(undoToast).toBeTruthy();
    expect(restoreTeamSpace).not.toHaveBeenCalled();
  });

  it("lets a team administrator edit a Space's instructions without joining it", async () => {
    vi.mocked(fetchTeamSpacesPage).mockResolvedValue({ items: spaces, next_cursor: null });
    vi.mocked(getSpaceInstructions).mockResolvedValue({
      workspace_id: "ws_unjoined",
      version: 0,
      content: "",
      updated_by_name: null,
      updated_at: null,
      max_chars: 6000,
      can_edit: true,
      archived: false,
      administrators: [],
    });
    vi.mocked(listSpaceInstructionVersions).mockResolvedValue([]);
    vi.mocked(fetchTeamSpaceMembers).mockResolvedValue({ items: [] });
    renderIntl(<TeamSpacesAdmin />);
    await chooseRowAction("Unjoined 的更多操作", "打开详情", { danger: false });
    const dialog = await screen.findByRole("dialog", { name: "Unjoined" });
    fireEvent.click(within(dialog).getByRole("tab", { name: "AI 工作说明" }));
    expect(await within(dialog).findByRole("textbox")).toBeTruthy();
    expect(getSpaceInstructions).toHaveBeenCalledWith("ws_unjoined");
  });

  it("undo restores the space with the post-archive revision", async () => {
    vi.mocked(fetchTeamSpacesPage).mockResolvedValue({ items: spaces, next_cursor: null });
    vi.mocked(archiveTeamSpace).mockResolvedValue({ ...spaces[1], status: "archived", revision: 8 });
    vi.mocked(restoreTeamSpace).mockResolvedValue({ ...spaces[1], status: "active", revision: 9 });
    renderIntl(<><TeamSpacesAdmin /><ToastContainer /></>);
    await chooseRowAction("Unjoined 的更多操作", "归档", { danger: false });
    await screen.findByText("已归档空间“Unjoined”");
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    await waitFor(() => expect(restoreTeamSpace).toHaveBeenCalledWith("ws_unjoined", 8));
    expect(vi.mocked(restoreTeamSpace).mock.calls[0]).toHaveLength(2);
    await waitFor(() => expect(fetchTeamSpacesPage).toHaveBeenCalledTimes(3));
    expect(screen.queryByTestId("toast-error")).toBeNull();
  });

  it("shows a localized error with Copy diagnostics when undo fails and keeps the undo toast", async () => {
    vi.mocked(fetchTeamSpacesPage).mockResolvedValue({ items: spaces, next_cursor: null });
    vi.mocked(archiveTeamSpace).mockResolvedValue({ ...spaces[1], status: "archived", revision: 8 });
    const { AdminSpacesError } = await import("@/lib/admin-spaces-api");
    vi.mocked(restoreTeamSpace)
      .mockRejectedValueOnce(new AdminSpacesError(503, "store_unavailable", "raw server text"))
      .mockResolvedValueOnce({ ...spaces[1], status: "active", revision: 9 });
    renderIntl(<><TeamSpacesAdmin /><ToastContainer /></>);
    await chooseRowAction("Unjoined 的更多操作", "归档", { danger: false });
    await screen.findByText("已归档空间“Unjoined”");
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));

    const errorToast = await screen.findByTestId("toast-error");
    expect(within(errorToast).getByText(/没能撤销归档，空间“Unjoined”仍是已归档状态/)).toBeTruthy();
    expect(within(errorToast).getByRole("button", { name: "复制诊断" })).toBeTruthy();
    expect(errorToast.textContent).not.toContain("raw server text");
    expect(errorToast.textContent).not.toContain("503");
    await waitFor(() => expect((screen.getByRole("button", { name: "撤销" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    await waitFor(() => expect(restoreTeamSpace).toHaveBeenCalledTimes(2));
  });

  it.each([
    ["workspace_not_archived", "空间“Unjoined”已经恢复。", "toast-info"],
    ["stale_workspace_update", "空间“Unjoined”已被他人修改，列表已刷新，请查看它现在的状态。", "toast-warning"],
  ])("refreshes the list, closes the undo toast and explains when the space changed before undo (%s)", async (code, text, testId) => {
    vi.mocked(fetchTeamSpacesPage).mockResolvedValue({ items: spaces, next_cursor: null });
    vi.mocked(archiveTeamSpace).mockResolvedValue({ ...spaces[1], status: "archived", revision: 8 });
    const { AdminSpacesError } = await import("@/lib/admin-spaces-api");
    vi.mocked(restoreTeamSpace).mockRejectedValue(new AdminSpacesError(409, code, "raw server text"));
    renderIntl(<><TeamSpacesAdmin /><ToastContainer /></>);
    await chooseRowAction("Unjoined 的更多操作", "归档", { danger: false });
    await screen.findByText("已归档空间“Unjoined”");
    const loadsBeforeUndo = vi.mocked(fetchTeamSpacesPage).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));

    const notice = await screen.findByTestId(testId);
    expect(within(notice).getByText(text)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("button", { name: "撤销" })).toBeNull());
    expect(screen.queryByTestId("toast-error")).toBeNull();
    await waitFor(() => expect(vi.mocked(fetchTeamSpacesPage).mock.calls.length).toBeGreaterThan(loadsBeforeUndo));
    expect(restoreTeamSpace).toHaveBeenCalledTimes(1);
  });

  it("submits an eligible archived Space directly from the row menu", async () => {
    vi.mocked(fetchTeamSpacesPage).mockResolvedValue({
      items: [{ ...archived, can_permanently_delete: true }],
      next_cursor: null,
    });
    vi.mocked(permanentlyDeleteTeamSpace).mockResolvedValue({ status: "pending" });
    renderIntl(<><TeamSpacesAdmin /><ToastContainer /></>);
    const menu = await openRowMenu("Archived 的更多操作");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "永久删除" }));
    expect(await screen.findByText("正在后台删除「Archived」，请稍候。")).toBeTruthy();
    expect(permanentlyDeleteTeamSpace).toHaveBeenCalledWith("ws_archived");
    const reopened = await openRowMenu("Archived 的更多操作");
    fireEvent.click(within(reopened).getByRole("menuitem", { name: "永久删除" }));
    await waitFor(() => expect(permanentlyDeleteTeamSpace).toHaveBeenCalledTimes(2));
  });

  it("offers Open details and Restore for archived spaces and opens the restore dialog", async () => {
    vi.mocked(fetchTeamSpacesPage).mockResolvedValue({ items: [archived], next_cursor: null });
    vi.mocked(fetchAdminMembers).mockResolvedValue({ owner_id: "u_owner", your_role: "owner", items: [] });
    renderIntl(<TeamSpacesAdmin />);
    const menu = await openRowMenu("Archived 的更多操作");
    expect(menuItemNames(menu)).toEqual(["打开详情", "恢复"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "恢复" }));
    expect(await screen.findByRole("dialog", { name: "恢复" })).toBeTruthy();
    expect(archiveTeamSpace).not.toHaveBeenCalled();
  });
});
