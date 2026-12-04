/**
 * DirectoryPicker (controls standard canvas 浮层 · 搜索选择 · 成员选择): reads the team directory on first focus, searches
 * after typing stops with older requests aborted, groups first then people, hides excluded principals, says when a
 * search failed or found nothing, pages people by cursor, and hands the pick back with the text cleared. A caller's
 * own `load` lists Spaces too, in the order of `kinds`, with its own notes; a held pick stays in the input until the
 * page lets it go.
 */
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";

const api = vi.hoisted(() => ({
  searchTeamDirectory: vi.fn(),
  fetchTeamGroups: vi.fn(),
}));
vi.mock("@/lib/content-share-api", () => api);

import { DirectoryPicker, type DirectoryLoad, type DirectoryPrincipalOf } from "./directory-picker";

const MING = { id: "usr_ming", display_name: "周明", email_masked: "zhou.m***@example.com" };
const YA = { id: "usr_ya", display_name: "周雅", email_masked: "zhou.y***@example.com" };
const JING = { id: "usr_jing", display_name: "周静", email_masked: "zhou.j***@example.com" };
const REVIEW = { id: "grp_review", name: "周报审阅组", member_count: 6 };
const SALES = { id: "grp_sales", name: "Sales Leads", member_count: 1 };

beforeEach(() => {
  api.fetchTeamGroups.mockResolvedValue({ items: [REVIEW, SALES] });
  api.searchTeamDirectory.mockImplementation(async (q?: string, cursor = 0) => {
    const people = [MING, YA, JING].filter((user) => !q || user.display_name.includes(q));
    return cursor === 0 ? { items: people.slice(0, 2), next_cursor: people.length > 2 ? 2 : null } : { items: people.slice(cursor), next_cursor: null };
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const input = () => screen.getByRole("combobox", { name: "添加成员或群组" });
const labels = () => screen.queryAllByRole("option").map((option) => option.querySelector(".ui-combobox__label")?.textContent);

function setup(props: Partial<React.ComponentProps<typeof DirectoryPicker>> = {}) {
  const onPick = vi.fn();
  renderIntl(<DirectoryPicker label="添加成员或群组" onPick={onPick} presentation="floating" {...props} />);
  return { onPick };
}

function focus() {
  input().focus();
  fireEvent.focus(input());
}

describe("DirectoryPicker", () => {
  it("reads nothing until focused, then lists groups before people with their notes", async () => {
    setup();
    expect(api.searchTeamDirectory).not.toHaveBeenCalled();
    focus();
    await waitFor(() => expect(labels()).toEqual(["周报审阅组", "Sales Leads", "周明", "周雅"]));
    expect(api.searchTeamDirectory).toHaveBeenCalledWith(undefined, 0, expect.any(AbortSignal));
    expect(screen.getByRole("option", { name: /周报审阅组/ }).textContent).toContain("6 名成员");
    expect(screen.getByRole("option", { name: /周明/ }).textContent).toContain("zhou.m***@example.com");
  });

  it("searches the typed text, filters groups without case and aborts the older request", async () => {
    setup();
    focus();
    await waitFor(() => expect(labels()).toHaveLength(4));
    fireEvent.change(input(), { target: { value: "sales" } });
    await waitFor(() => expect(api.searchTeamDirectory).toHaveBeenLastCalledWith("sales", 0, expect.any(AbortSignal)));
    await waitFor(() => expect(labels()).toEqual(["Sales Leads"]));
    const signals = api.searchTeamDirectory.mock.calls.map((call) => call[2] as AbortSignal);
    expect(signals[0].aborted).toBe(true);
    expect(api.fetchTeamGroups).toHaveBeenCalledTimes(1);
  });

  it("hides principals already on the list and hands the pick back with the text cleared", async () => {
    const { onPick } = setup({ isExcluded: (principal) => principal.id === "usr_ming" });
    focus();
    fireEvent.change(input(), { target: { value: "周" } });
    await waitFor(() => expect(labels()).toEqual(["周报审阅组", "周雅"]));
    fireEvent.click(screen.getByRole("option", { name: /周雅/ }));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ type: "user", id: "usr_ya", name: "周雅" }));
    expect((input() as HTMLInputElement).value).toBe("");
  });

  it("says a search found nothing, and a failed one offers Retry", async () => {
    setup();
    focus();
    fireEvent.change(input(), { target: { value: "无人" } });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("没有找到「无人」。换个姓名、邮箱或群组名试试。"));
    api.searchTeamDirectory.mockRejectedValueOnce(Object.assign(new Error("directory: 503"), { status: 503 }));
    fireEvent.change(input(), { target: { value: "周" } });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("没能搜索通讯录。已添加的成员不受影响，请重试。"));
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await waitFor(() => expect(labels()).toContain("周明"));
  });

  it("pages people by cursor with Load more", async () => {
    setup();
    focus();
    fireEvent.change(input(), { target: { value: "周" } });
    await waitFor(() => expect(labels()).toEqual(["周报审阅组", "周明", "周雅"]));
    fireEvent.click(screen.getByRole("button", { name: "加载更多" }));
    await waitFor(() => expect(labels()).toEqual(["周报审阅组", "周明", "周雅", "周静"]));
    expect(api.searchTeamDirectory).toHaveBeenLastCalledWith("周", 2, expect.any(AbortSignal));
  });

  it("narrows the shown results to the new text at once, so Enter before the search answers picks a match", async () => {
    const { onPick } = setup();
    focus();
    await waitFor(() => expect(labels()).toHaveLength(4));
    let answer: (page: { items: typeof MING[]; next_cursor: number | null }) => void = () => undefined;
    api.searchTeamDirectory.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    fireEvent.change(input(), { target: { value: "周雅" } });
    expect(labels()).toEqual(["周雅"]);
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ type: "user", id: "usr_ya" }));
    fireEvent.change(input(), { target: { value: "无人" } });
    expect(labels()).toEqual([]);
    expect(screen.getByRole("status").textContent).toBe("正在搜索…");
    await waitFor(() => expect(api.searchTeamDirectory).toHaveBeenLastCalledWith("无人", 0, expect.any(AbortSignal)));
    await act(async () => answer({ items: [], next_cursor: null }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("没有找到「无人」。换个姓名、邮箱或群组名试试。"));
  });

  it("lists only the chosen kinds and skips the groups read when groups are not among them", async () => {
    setup({ kinds: ["user"] });
    focus();
    await waitFor(() => expect(labels()).toEqual(["周明", "周雅"]));
    expect(api.fetchTeamGroups).not.toHaveBeenCalled();
  });
});

type Kind = "space" | "group" | "user";
const MEDICAL = { type: "space" as const, id: "ws_med", name: "医学部" };

function caller(load: DirectoryLoad<Kind>, props: Partial<React.ComponentProps<typeof DirectoryPicker<Kind>>> = {}) {
  const onPick = vi.fn();
  renderIntl(
    <DirectoryPicker<Kind>
      label="添加成员或群组"
      kinds={["space", "group", "user"]}
      load={load}
      onPick={onPick}
      presentation="floating"
      {...props}
    />,
  );
  return { onPick };
}

describe("DirectoryPicker with a caller's load", () => {
  it("groups Spaces, groups and people in the order of kinds, with the caller's notes and pages", async () => {
    const load = vi.fn<DirectoryLoad<Kind>>(async (_term, cursor) =>
      cursor === null
        ? {
            items: [
              { type: "user", id: MING.id, name: MING.display_name, user: MING },
              { type: "group", id: REVIEW.id, name: REVIEW.name, group: REVIEW },
              MEDICAL,
            ],
            nextCursor: "page-2",
          }
        : { items: [{ type: "user", id: YA.id, name: YA.display_name, user: YA }], nextCursor: null },
    );
    caller(load, { renderMeta: (principal) => (principal.type === "space" ? "这个空间的所有成员" : undefined) });
    expect(load).not.toHaveBeenCalled();
    focus();
    await waitFor(() => expect(labels()).toEqual(["医学部", "周报审阅组", "周明"]));
    expect(load).toHaveBeenCalledWith("", null, expect.any(AbortSignal));
    expect(api.searchTeamDirectory).not.toHaveBeenCalled();
    expect(screen.getAllByRole("group").map((group) => group.firstElementChild?.textContent)).toEqual(["空间", "群组", "人"]);
    expect(screen.getByRole("option", { name: /医学部/ }).textContent).toContain("这个空间的所有成员");
    // Each kind has its own avatar: the Space icon, the people icon, a person's initial.
    expect(["医学部", "周报审阅组", "周明"].map((name) => screen.getByRole("option", { name: new RegExp(name) }).querySelector(".ui-avatar")?.getAttribute("data-kind"))).toEqual(["space", "group", "person"]);
    expect(screen.getByRole("option", { name: /周明/ }).textContent).not.toContain("zhou.m***@example.com");
    fireEvent.click(screen.getByRole("button", { name: "加载更多" }));
    await waitFor(() => expect(labels()).toEqual(["医学部", "周报审阅组", "周明", "周雅"]));
    expect(load).toHaveBeenLastCalledWith("", "page-2", expect.any(AbortSignal));
  });

  it("shows the caller's empty text, or no row when it returns null, and retries a failed load", async () => {
    const load = vi.fn<DirectoryLoad<Kind>>(async () => ({ items: [], nextCursor: null }));
    caller(load, { emptyText: (term) => (term ? `没有「${term}」` : null) });
    focus();
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("status")?.textContent ?? "").toBe(""));
    expect(document.querySelector(".ui-combobox__status")).toBeNull();
    fireEvent.change(input(), { target: { value: "无人" } });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("没有「无人」"));
    load.mockRejectedValueOnce(new Error("down"));
    fireEvent.change(input(), { target: { value: "医" } });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("没能搜索通讯录。已添加的成员不受影响，请重试。"));
    load.mockResolvedValueOnce({ items: [MEDICAL], nextCursor: null });
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await waitFor(() => expect(labels()).toEqual(["医学部"]));
    expect(load).toHaveBeenLastCalledWith("医", null, expect.any(AbortSignal));
  });

  it("keeps a held pick in the input with the list closed, lets go on typing, and clears when the page lets go", async () => {
    const load = vi.fn<DirectoryLoad<Kind>>(async () => ({ items: [MEDICAL, { type: "group", id: SALES.id, name: SALES.name, group: SALES }], nextCursor: null }));
    const onDeselect = vi.fn();
    let release: () => void = () => undefined;
    function Page() {
      const [held, setHeld] = useState<DirectoryPrincipalOf<Kind> | null>(null);
      release = () => setHeld(null);
      return (
        <DirectoryPicker<Kind>
          label="添加成员或群组"
          kinds={["space", "group", "user"]}
          load={load}
          selected={held}
          onPick={setHeld}
          onDeselect={() => {
            onDeselect();
            setHeld(null);
          }}
          presentation="floating"
        />
      );
    }
    renderIntl(<Page />);
    focus();
    fireEvent.click(await screen.findByRole("option", { name: /医学部/ }));
    expect((input() as HTMLInputElement).value).toBe("医学部");
    fireEvent.focus(input());
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input().getAttribute("aria-expanded")).toBe("false");

    fireEvent.change(input(), { target: { value: "医学" } });
    expect(onDeselect).toHaveBeenCalledTimes(1);
    expect((input() as HTMLInputElement).value).toBe("医学");
    await waitFor(() => expect(load).toHaveBeenLastCalledWith("医学", null, expect.any(AbortSignal)));
    fireEvent.click(await screen.findByRole("option", { name: /Sales Leads/ }));
    expect((input() as HTMLInputElement).value).toBe("Sales Leads");

    act(() => release());
    expect((input() as HTMLInputElement).value).toBe("");
    expect(onDeselect).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(load).toHaveBeenLastCalledWith("", null, expect.any(AbortSignal)));
  });
});
