import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";
import { chooseRowAction, menuItemNames, openRowMenu } from "@/__tests__/row-actions";
import type { AdminMemberRow } from "@/lib/admin-members-api";
import { MembersTable } from "./members-table";

const member = {
  user_id: "u_member",
  email: "member@example.com",
  display_name: "Member",
  tier: "pro",
  is_owner: false,
  team_role: "member" as const,
  promoted_at: null,
  created_at: "2026-06-03T00:00:00Z",
  last_active_at: "2026-06-30T02:00:00Z",
};

describe("MembersTable", () => {
  afterEach(cleanup);

  it("shows the plan by name and last activity in two columns, and reserves the action column", () => {
    renderIntl(<MembersTable items={[member, { ...member, user_id: "u_other", display_name: "Other", tier: "custom_tier" }]} canEditRoles onClickPromote={vi.fn()} />);

    expect(screen.getByRole("columnheader", { name: "套餐" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "最后活跃" })).toBeTruthy();
    expect(document.querySelector(".team-members-table__actions-column")).toBeTruthy();
    const tier = screen.getByText("PRO");
    expect(tier.classList.contains("team-members-table__tier")).toBe(true);
    expect(tier.nextElementSibling?.classList.contains("team-members-table__activity")).toBe(true);
    expect(tier.nextElementSibling?.textContent).not.toBe("—");
    // A plan this page has no name for keeps its stored code.
    expect(screen.getByText("custom_tier")).toBeTruthy();
    expect(screen.queryByText("pro")).toBeNull();
  });

  it("reads the reason of a disabled More action to assistive tech", async () => {
    renderIntl(
      <MembersTable
        items={[{ ...member, is_owner: true }]}
        canEditRoles={false}
        onClickPromote={vi.fn()}
        canDeactivateMembers
        onClickDeactivate={vi.fn()}
      />,
    );

    const menu = await openRowMenu("Member 的更多操作");
    const item = within(menu).getByRole("menuitem", { name: "移出团队…" });
    expect(item.getAttribute("aria-disabled")).toBe("true");
    const describedBy = item.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)?.textContent).toBe(
      "负责人不能移除，请先转让负责人",
    );
  });

  it("keeps the reserved action column for English labels", () => {
    renderIntl(
      <MembersTable
        items={[member]}
        canEditRoles
        onClickPromote={vi.fn()}
      />,
      { locale: "en-US" },
    );

    expect(screen.getByRole("columnheader", { name: "Tier" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Last active" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "More actions for Member" })).toBeTruthy();
  });

  it("keeps the Owner's and the viewer's own boxes focusable with a visible reason", () => {
    const onToggleSelected = vi.fn();
    renderIntl(
      <MembersTable
        items={[
          member,
          { ...member, user_id: "u_owner", display_name: "Owner", is_owner: true, team_role: "owner" },
          { ...member, user_id: "u_self", display_name: "Me" },
        ]}
        canEditRoles
        canDeactivateMembers
        currentUserId="u_self"
        selectedIds={[]}
        onToggleSelected={onToggleSelected}
        onClickPromote={vi.fn()}
      />,
    );

    const reasonOf = (box: HTMLElement) => document.getElementById(box.getAttribute("aria-describedby") ?? "")?.textContent;
    const owner = screen.getByRole("checkbox", { name: "选择 Owner" });
    expect(owner.getAttribute("aria-disabled")).toBe("true");
    expect((owner as HTMLInputElement).disabled).toBe(false);
    expect(reasonOf(owner)).toBe("负责人不能移除，请先转让负责人");
    const self = screen.getByRole("checkbox", { name: "选择 Me" });
    expect(self.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText(reasonOf(self) ?? "missing")).toBeTruthy();
    fireEvent.click(owner);
    fireEvent.click(self);
    expect(onToggleSelected).not.toHaveBeenCalled();
    const other = screen.getByRole("checkbox", { name: "选择 Member" });
    expect(other.getAttribute("aria-describedby")).toBeNull();
  });

  it("shows an empty state when there are no members", () => {
    renderIntl(<MembersTable items={[]} canEditRoles onClickPromote={vi.fn()} />);
    expect(screen.getByText("尚无团队成员")).toBeTruthy();
  });

  it("lets the mobile list select only removable members on this page", () => {
    const onSelectPage = vi.fn();
    renderIntl(
      <MembersTable
        items={[member, { ...member, user_id: "u_owner", is_owner: true, team_role: "owner" }]}
        canEditRoles
        canDeactivateMembers
        currentUserId="u_owner"
        selectedIds={[]}
        onSelectPage={onSelectPage}
        onClickPromote={vi.fn()}
      />,
    );

    // The phone row (first in the DOM) and the table header box are both checkboxes named by the same label.
    const [phoneRow, header] = screen.getAllByRole("checkbox", { name: "选择本页可移出的成员" });
    expect((phoneRow as HTMLInputElement).checked).toBe(false);
    fireEvent.click(phoneRow);
    expect(onSelectPage).toHaveBeenCalledWith(["u_member"]);
    expect(header).toBeTruthy();
  });

  it("clears the mobile page selection without submitting removal", () => {
    const onSelectPage = vi.fn();
    renderIntl(
      <MembersTable
        items={[member]}
        canEditRoles
        canDeactivateMembers
        selectedIds={["u_member"]}
        onSelectPage={onSelectPage}
        onClickPromote={vi.fn()}
      />,
    );

    const phoneRow = screen.getAllByRole("checkbox", { name: "选择本页可移出的成员" })[0] as HTMLInputElement;
    expect(phoneRow.checked).toBe(true);
    fireEvent.click(phoneRow);
    expect(onSelectPage).toHaveBeenCalledWith([]);
  });

  it("marks the page box mixed while only some removable members are selected", () => {
    renderIntl(
      <MembersTable
        items={[member, { ...member, user_id: "u_other", display_name: "Other" }]}
        canEditRoles
        canDeactivateMembers
        selectedIds={["u_member"]}
        onSelectPage={vi.fn()}
        onToggleSelected={vi.fn()}
        onClickPromote={vi.fn()}
      />,
    );

    for (const box of screen.getAllByRole("checkbox", { name: "选择本页可移出的成员" })) {
      expect((box as HTMLInputElement).indeterminate).toBe(true);
      expect((box as HTMLInputElement).checked).toBe(false);
    }
    expect((screen.getByRole("checkbox", { name: "选择 Member" }) as HTMLInputElement).checked).toBe(true);
  });
});

describe("MembersTable Spaces column and row menu", () => {
  afterEach(cleanup);

  const renderAll = (overrides: Partial<AdminMemberRow> = {}, more: { canManageSpaces?: boolean } = {}) => {
    const handlers = { onClickPromote: vi.fn(), onClickDeactivate: vi.fn(), onOpen: vi.fn() };
    renderIntl(
      <MembersTable
        items={[{ ...member, space_count: 3, admin_space_count: 1, ...overrides }]}
        canEditRoles
        canManageSpaces={more.canManageSpaces ?? true}
        canDeactivateMembers
        memberHref={(m) => `/team/settings/people/?member=${m.user_id}`}
        {...handlers}
      />,
    );
    return handlers;
  };

  it("counts the person's Spaces with the ones they administer, as a link to their drawer", () => {
    const handlers = renderAll();
    expect(screen.getByRole("columnheader", { name: "空间" })).toBeTruthy();
    const link = screen.getByRole("link", { name: "Member：3 个空间 · 管理 1，打开空间详情" });
    expect(link.getAttribute("href")).toBe("/team/settings/people/?member=u_member");
    fireEvent.click(link);
    expect(handlers.onOpen).toHaveBeenCalledTimes(1);
    expect(handlers.onOpen).toHaveBeenCalledWith(expect.objectContaining({ user_id: "u_member" }));
  });

  it("says when a person is in no Space, and opens their drawer from a click anywhere on the row", () => {
    const handlers = renderAll({ space_count: 0, admin_space_count: 0 });
    const none = screen.getByRole("link", { name: "Member：未加入空间，打开空间详情" });
    expect(none.classList.contains("is-muted")).toBe(true);
    fireEvent.click(screen.getByText("member@example.com"));
    expect(handlers.onOpen).toHaveBeenCalledWith(expect.objectContaining({ user_id: "u_member" }));
  });

  it("shows the count as text, with no drawer, to a viewer who cannot manage Spaces", () => {
    const handlers = renderAll({}, { canManageSpaces: false });
    expect(screen.queryByRole("link", { name: /打开空间详情/ })).toBeNull();
    expect(screen.getByText("3 个空间 · 管理 1")).toBeTruthy();
    fireEvent.click(screen.getByText("member@example.com"));
    expect(handlers.onOpen).not.toHaveBeenCalled();
  });

  it("keeps three actions in the menu: team role, Spaces, and removal last", async () => {
    const handlers = renderAll();
    const menu = await openRowMenu("Member 的更多操作");
    expect(menuItemNames(menu)).toEqual(["修改团队角色", "管理空间", "移出团队…"]);
    const cases: [string, keyof typeof handlers][] = [
      ["修改团队角色", "onClickPromote"],
      ["管理空间", "onOpen"],
      ["移出团队…", "onClickDeactivate"],
    ];
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    for (const [label, handler] of cases) {
      await chooseRowAction("Member 的更多操作", label);
      expect(handlers[handler], label).toHaveBeenCalledWith(expect.objectContaining({ user_id: "u_member" }));
      for (const [, other] of cases) if (other !== handler) expect(handlers[other]).not.toHaveBeenCalled();
      handlers[handler].mockClear();
    }
  });

  it("disables Change team role for the owner and always shows the reason", async () => {
    const handlers = renderAll({ is_owner: true, team_role: "owner" });
    const menu = await openRowMenu("Member 的更多操作");
    const item = within(menu).getByRole("menuitem", { name: "修改团队角色" });
    expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(item.getAttribute("aria-describedby") ?? "")?.textContent).toBe("负责人可通过转让操作变更");
    fireEvent.click(item);
    expect(handlers.onClickPromote).not.toHaveBeenCalled();
  });
});
