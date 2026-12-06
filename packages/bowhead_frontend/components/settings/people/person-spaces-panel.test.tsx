import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { openRowMenu } from "@/__tests__/row-actions";
import { ToastContainer } from "@/components/chat/toast-container";
import {
  AdminMembersError,
  revokeMemberWorkspaceGrant,
  upsertMemberWorkspaceGrant,
  type WorkspaceGrantRow,
} from "@/lib/admin-members-api";
import { _clearAllToasts } from "@/lib/use-toast";

import { PersonSpacesPanel } from "./person-spaces-panel";

const push = vi.fn();

vi.mock("@/lib/admin-members-api", () => ({
  AdminMembersError: class AdminMembersError extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
  upsertMemberWorkspaceGrant: vi.fn(),
  revokeMemberWorkspaceGrant: vi.fn(),
}));
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push, replace: vi.fn() }) }));

const grant = (overrides: Partial<WorkspaceGrantRow> & Pick<WorkspaceGrantRow, "workspace_id" | "name">): WorkspaceGrantRow => ({
  description: null,
  status: "active",
  role: "member",
  joined_at: "2026-07-02T00:00:00Z",
  admin_count: 2,
  ...overrides,
});
const sales = grant({ workspace_id: "ws_sales", name: "Sales", role: "admin", admin_count: 1 });
const ops = grant({ workspace_id: "ws_ops", name: "Ops", role: "admin", admin_count: 2 });
const research = grant({ workspace_id: "ws_research", name: "Research", role: "viewer" });
const finance = grant({ workspace_id: "ws_finance", name: "Finance", role: null, joined_at: null });
const legacy = grant({ workspace_id: "ws_legacy", name: "Legacy", status: "archived", role: "member" });

function renderPanel(items: WorkspaceGrantRow[] = [sales, ops, research, finance, legacy]) {
  const onChanged = vi.fn();
  renderIntl(<><PersonSpacesPanel memberId="u_ada" name="Ada" items={items} onChanged={onChanged} /><ToastContainer /></>);
  return onChanged;
}
const reasonOf = (element: Element) =>
  (element.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");

beforeEach(() => {
  vi.mocked(upsertMemberWorkspaceGrant).mockResolvedValue({ ok: true });
  vi.mocked(revokeMemberWorkspaceGrant).mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  _clearAllToasts();
});

describe("PersonSpacesPanel", () => {
  it("lists the person's active Spaces with links, and keeps archived ones apart and read-only", async () => {
    renderPanel();
    const table = screen.getByRole("table", { name: "Ada 所在的空间" });
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(within(table).queryByText("Finance")).toBeNull();
    const link = within(table).getByRole("link", { name: "打开空间「Sales」的详情" });
    expect(link.getAttribute("href")).toContain("/team/settings/spaces/?space=ws_sales");
    fireEvent.click(link);
    expect(push).toHaveBeenCalledWith("/team/settings/spaces/?space=ws_sales");

    fireEvent.click(screen.getByText("已归档的空间（1）"));
    const archived = await screen.findByRole("list", { name: "已归档的空间（1）" });
    expect(within(archived).getByText("Legacy")).toBeTruthy();
    expect(within(archived).getByText("空间已归档，恢复后才能修改。")).toBeTruthy();
    expect(within(archived).queryByRole("combobox")).toBeNull();
  });

  it("locks the only administrator's role and removal, and says why", async () => {
    renderPanel();
    const select = screen.getByRole("combobox", { name: "Sales 的空间角色" });
    expect(select.getAttribute("aria-disabled")).toBe("true");
    expect(reasonOf(select)).toContain("这是空间唯一的管理员");
    // Written on the row itself, not only in a tooltip, so it reads on touch screens.
    const note = document.getElementById(select.getAttribute("aria-describedby")?.split(" ")[0] ?? "");
    expect(note?.className).toBe("space-drawer-lock");
    expect(note?.closest("tr")?.contains(select)).toBe(true);
    const remove = within(await openRowMenu("「Sales」的更多操作")).getByRole("menuitem", { name: /移出空间/ });
    expect(remove.getAttribute("aria-disabled")).toBe("true");
    expect(reasonOf(remove)).toContain("这是空间唯一的管理员");
  });

  it("adds the person to a Space they are not in, with Member by default, and offers Undo", async () => {
    const onChanged = renderPanel();
    fireEvent.focus(screen.getByRole("combobox", { name: "添加到空间" }));
    const option = await screen.findByRole("option", { name: /Finance/ });
    const listbox = screen.getByRole("listbox");
    for (const joined of ["Sales", "Ops", "Research", "Legacy"]) {
      expect(within(listbox).queryByRole("option", { name: new RegExp(joined) }), joined).toBeNull();
    }
    fireEvent.click(option);
    expect((screen.getByRole("combobox", { name: "角色" }) as HTMLSelectElement).value).toBe("member");
    fireEvent.click(screen.getByRole("button", { name: "添加" }));

    await waitFor(() => expect(upsertMemberWorkspaceGrant).toHaveBeenCalledWith("u_ada", "ws_finance", "member"));
    expect(await screen.findByText("已把 Ada 加入「Finance」。")).toBeTruthy();
    expect(onChanged).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    await waitFor(() => expect(revokeMemberWorkspaceGrant).toHaveBeenCalledWith("u_ada", "ws_finance"));
  });

  it("applies a promotion at once and confirms a demotion before writing it", async () => {
    renderPanel();
    fireEvent.change(screen.getByRole("combobox", { name: "Research 的空间角色" }), { target: { value: "member" } });
    await waitFor(() => expect(upsertMemberWorkspaceGrant).toHaveBeenCalledWith("u_ada", "ws_research", "member"));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.change(screen.getByRole("combobox", { name: "Ops 的空间角色" }), { target: { value: "viewer" } });
    const confirm = await screen.findByRole("dialog", { name: "把 Ada 在「Ops」的角色改为只读？" });
    expect(upsertMemberWorkspaceGrant).toHaveBeenCalledTimes(1);
    fireEvent.click(within(confirm).getByRole("button", { name: "修改角色" }));
    await waitFor(() => expect(upsertMemberWorkspaceGrant).toHaveBeenLastCalledWith("u_ada", "ws_ops", "viewer"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("removes at once with Undo, which puts the person back with their old role", async () => {
    renderPanel();
    fireEvent.click(within(await openRowMenu("「Research」的更多操作")).getByRole("menuitem", { name: "移出空间" }));
    await waitFor(() => expect(revokeMemberWorkspaceGrant).toHaveBeenCalledWith("u_ada", "ws_research"));
    expect(await screen.findByText("已把 Ada 移出「Research」。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    await waitFor(() => expect(upsertMemberWorkspaceGrant).toHaveBeenCalledWith("u_ada", "ws_research", "viewer"));
  });

  it("names the Space and the cause when a change fails, and reads the Spaces again", async () => {
    vi.mocked(upsertMemberWorkspaceGrant).mockRejectedValue(new AdminMembersError(409, "workspace_archived", "raw"));
    const onChanged = renderPanel();
    fireEvent.change(screen.getByRole("combobox", { name: "Research 的空间角色" }), { target: { value: "member" } });
    expect(await screen.findByText("没能修改 Ada 在「Research」的角色：这个空间已归档，请先恢复再修改。")).toBeTruthy();
    expect(screen.queryByText("raw")).toBeNull();
    expect(onChanged).toHaveBeenCalled();
  });

  it("searches a long list of Spaces and says when none is left to add", async () => {
    const many = Array.from({ length: 9 }, (_, index) => grant({ workspace_id: `ws_${index}`, name: `Team ${index}` }));
    renderPanel(many);
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索空间" }), { target: { value: "team 3" } });
    const table = screen.getByRole("table", { name: "Ada 所在的空间" });
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索空间" }), { target: { value: "nothing" } });
    expect(screen.getByText("没有匹配的空间。")).toBeTruthy();

    fireEvent.focus(screen.getByRole("combobox", { name: "添加到空间" }));
    expect((await screen.findAllByText("没有可以加入的空间。")).length).toBeGreaterThan(0);
  });

  it("says when the person is in no Space yet", () => {
    renderPanel([finance]);
    expect(screen.getByText("Ada 还没有加入任何空间。")).toBeTruthy();
  });
});
