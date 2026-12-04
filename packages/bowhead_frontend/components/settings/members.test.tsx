import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";

import messages from "@/messages/zh-CN.json";

// The caller's Team role and their role in the current Space; each test starts as a Team admin who administers it.
const caller = vi.hoisted(() => ({ teamRole: "team_admin", spaceRole: "admin" }));
vi.mock("@/lib/auth-api", () => ({
  fetchMe: vi.fn(async () => ({ id: "u_admin", team_role: caller.teamRole })),
  fetchWithRefresh: (...args: Parameters<typeof fetch>) => fetch(...args),
}));
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/use-space", () => ({
  useSpace: () => ({
    items: [{ id: "ws_1", name: "销售", role: caller.spaceRole }, { id: "ws_2", name: "财务", role: "admin" }],
    activeId: "ws_1",
    loading: false,
    error: null,
  }),
}));

import { SettingsMembers } from "./members";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  caller.teamRole = "team_admin";
  caller.spaceRole = "admin";
});

describe("SettingsMembers", () => {
  describe("adding an existing Team member", () => {
    const CANDIDATES = [
      { user_id: "u_1", email: "alice@example.com", display_name: "Alice" },
      { user_id: "u_3", email: "carol@corp.example", display_name: null },
    ];
    const mockFetch = (candidates: unknown[] = CANDIDATES) =>
      vi.spyOn(global, "fetch").mockImplementation(async (input, init) => {
        const url = String(input);
        if (url.endsWith("/member-candidates")) return new Response(JSON.stringify({ items: candidates }));
        if (url.endsWith("/members") && init?.method === "POST") return new Response("{}", { status: 200 });
        return new Response(JSON.stringify({ members: [] }));
      });
    const openPicker = async () => {
      const input = await screen.findByRole("combobox", { name: "团队成员" });
      fireEvent.focus(input);
      return input as HTMLInputElement;
    };
    // The picker's own options and status (the page's native selects have options too).
    const pickerOptions = () => {
      const list = screen.queryByRole("listbox");
      return list ? within(list).queryAllByRole("option") : [];
    };
    const optionLabels = () => pickerOptions().map((option) => option.querySelector(".ui-combobox__label")?.textContent);
    const pickerOption = (name: RegExp) => pickerOptions().find((option) => name.test(option.textContent ?? ""))!;
    const pickerStatus = () => document.querySelector(".ui-combobox [role='status']")?.textContent;

    it("picks from the Team members outside this Space, then adds with the chosen role, without an email invitation field", async () => {
      const fetchMock = mockFetch();
      render(<NextIntlClientProvider locale="zh-CN" messages={messages}><SettingsMembers /></NextIntlClientProvider>);
      const input = await openPicker();
      expect(screen.queryByLabelText("邮箱")).toBeNull();
      expect(input.placeholder).toBe("按姓名或邮箱搜索");
      await waitFor(() => expect(optionLabels()).toEqual(["Alice", "carol@corp.example"]));
      // The email is the note beside a display name, and is not repeated when it already is the name.
      expect(pickerOption(/Alice/).querySelector(".ui-combobox__meta")?.textContent).toBe("alice@example.com");
      expect(pickerOption(/carol@corp.example/).querySelector(".ui-combobox__meta")).toBeNull();
      const add = screen.getByRole("button", { name: "添加到空间" });
      expect(add.hasAttribute("disabled")).toBe(true);
      fireEvent.click(pickerOption(/Alice/));
      expect(input.value).toBe("Alice");
      fireEvent.change(screen.getByLabelText("角色"), { target: { value: "viewer" } });
      fireEvent.click(add);
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1/workspaces/ws_1/members",
        expect.objectContaining({ method: "POST", body: JSON.stringify({ user_id: "u_1", role: "viewer" }) }),
      ));
      expect(await screen.findByText("成员已添加到空间。")).toBeTruthy();
      await waitFor(() => expect(input.value).toBe(""));
    });

    it("searches the candidates by name or email without asking the server again", async () => {
      const fetchMock = mockFetch();
      render(<NextIntlClientProvider locale="zh-CN" messages={messages}><SettingsMembers /></NextIntlClientProvider>);
      const input = await openPicker();
      await waitFor(() => expect(optionLabels()).toHaveLength(2));
      fireEvent.change(input, { target: { value: "CORP" } });
      await waitFor(() => expect(optionLabels()).toEqual(["carol@corp.example"]));
      fireEvent.change(input, { target: { value: "ali" } });
      await waitFor(() => expect(optionLabels()).toEqual(["Alice"]));
      fireEvent.change(input, { target: { value: "nobody" } });
      await waitFor(() => expect(pickerStatus()).toBe("没有找到「nobody」。这里只列出还不在此空间的团队成员，换个姓名或邮箱试试。"));
      expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/member-candidates"))).toHaveLength(1);
    });

    it("says so when every Team member is already in the Space", async () => {
      mockFetch([]);
      render(<NextIntlClientProvider locale="zh-CN" messages={messages}><SettingsMembers /></NextIntlClientProvider>);
      await openPicker();
      await waitFor(() => expect(pickerStatus()).toBe("没有可添加的团队成员"));
    });

    it("does not keep a failed candidate read: the picker reads again and offers Retry", async () => {
      let candidateReads = 0;
      vi.spyOn(global, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url.endsWith("/member-candidates")) {
          candidateReads += 1;
          // The page's read and the picker's first search fail; Retry succeeds.
          if (candidateReads < 3) return new Response(JSON.stringify({ error: { code: "unexpected_failure" } }), { status: 500 });
          return new Response(JSON.stringify({ items: CANDIDATES }));
        }
        return new Response(JSON.stringify({ members: [] }));
      });
      render(<NextIntlClientProvider locale="zh-CN" messages={messages}><SettingsMembers /></NextIntlClientProvider>);
      expect(await screen.findByText(/未能加载空间成员/)).toBeTruthy();
      await openPicker();
      await waitFor(() => expect(pickerStatus()).toBe("没能搜索通讯录。已添加的成员不受影响，请重试。"));
      expect(candidateReads).toBe(2);
      fireEvent.click(screen.getByRole("button", { name: "重试" }));
      await waitFor(() => expect(optionLabels()).toEqual(["Alice", "carol@corp.example"]));
      expect(candidateReads).toBe(3);
    });
  });

  describe("行尾「⋯」里的「移除」，仍走确认框（外观段第四批）", () => {
    const MEMBERS = [
      { user_id: "u_admin", role: "admin", joined_at: "2026-09-20T10:00:00Z", email: "me@example.com" },
      { user_id: "u_2", role: "member", joined_at: "2026-09-21T10:00:00Z", email: "bob@example.com", display_name: "Bob" },
    ];
    const mockFetch = () =>
      vi.spyOn(global, "fetch").mockImplementation(async (input, init) => {
        const url = String(input);
        if (url.endsWith("/member-candidates")) return new Response(JSON.stringify({ items: [] }));
        if (init?.method === "DELETE") return new Response(null, { status: 204 });
        return new Response(JSON.stringify({ members: MEMBERS }));
      });
    const renderPage = () =>
      render(<NextIntlClientProvider locale="zh-CN" messages={messages}><SettingsMembers /></NextIntlClientProvider>);

    it("has no inline Remove; the row menu item is a danger item that confirms before deleting", async () => {
      const fetchMock = mockFetch();
      renderPage();
      await screen.findByText("Bob");
      expect(screen.queryByRole("button", { name: "移除" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Bob 的更多操作" }));
      const item = screen.getByRole("menuitem", { name: "移除…" });
      expect(item.className).toContain("is-danger");
      fireEvent.click(item);
      const dialog = await screen.findByRole("dialog", { name: "移除成员" });
      expect(dialog.textContent).toContain("确认将 Bob 从当前空间移除？");
      expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("/members/u_2"), expect.anything());
      fireEvent.click(screen.getAllByRole("button", { name: "移除" }).at(-1)!);
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1/workspaces/ws_1/members/u_2",
        expect.objectContaining({ method: "DELETE" }),
      ));
    });

    it("shows the display name with the email as a second line on desktop", async () => {
      mockFetch();
      renderPage();
      await screen.findByText("Bob");
      const rows = document.querySelectorAll("table.legacy-members-table tbody tr");
      expect(rows[1].querySelector(".member-cell__name")?.textContent).toBe("Bob");
      expect(rows[1].querySelector(".member-cell__email")?.textContent).toBe("bob@example.com");
      // Without a display name, the email is the name and is not repeated.
      expect(rows[0].querySelector(".member-cell__name")?.textContent).toBe("me@example.com");
      expect(rows[0].querySelector(".member-cell__email")).toBeNull();
      expect(screen.getByLabelText("Bob 的角色")).toBeTruthy();
    });

    it("disables the menu item when the current user is the last administrator", async () => {
      mockFetch();
      renderPage();
      await screen.findByText("Bob");
      fireEvent.click(screen.getByRole("button", { name: "me@example.com 的更多操作" }));
      expect(screen.getByRole("menuitem", { name: "移除…" }).getAttribute("aria-disabled")).toBe("true");
    });

    it("renders list rows below 640 with an editable role and Remove still in the row menu", async () => {
      const matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() });
      vi.stubGlobal("matchMedia", matchMedia);
      try {
        const fetchMock = mockFetch();
        renderPage();
        const list = await screen.findByRole("list", { name: "活跃成员（2）" });
        expect(document.querySelector("table.legacy-members-table")).toBeNull();
        const rows = list.querySelectorAll(".ui-list-row");
        expect(rows).toHaveLength(2);
        // With a display name, put email on line two; otherwise email is the heading, without duplication
        expect(rows[1].querySelector(".ui-list-row-title")?.textContent).toBe("Bob");
        expect(rows[1].querySelector(".ui-list-row-sub")?.textContent).toBe("bob@example.com");
        expect(rows[0].querySelector(".ui-list-row-sub")).toBeNull();
        // When a long email is visually truncated in the row, both the hover hint and node text retain the full value
        expect(rows[0].querySelector(".ui-list-row-title [title]")?.getAttribute("title")).toBe("me@example.com");
        expect(rows[1].querySelector(".ui-list-row-title [title]")?.getAttribute("title")).toBe("Bob");
        expect(rows[1].querySelector(".ui-list-row-sub [title]")?.getAttribute("title")).toBe("bob@example.com");
        const roleSelect = screen.getByLabelText("Bob 的角色") as HTMLSelectElement;
        expect(rows[1].querySelector(".ui-list-row-status")?.contains(roleSelect)).toBe(true);
        fireEvent.click(screen.getByRole("button", { name: "Bob 的更多操作" }));
        fireEvent.click(screen.getByRole("menuitem", { name: "移除…" }));
        await screen.findByRole("dialog", { name: "移除成员" });
        expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("/members/u_2"), expect.objectContaining({ method: "DELETE" }));
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });
});


it.each(["role", "remove"] as const)("shows a rejected member %s operation in its active context", async (operation) => {
  vi.spyOn(global, "fetch").mockImplementation(async (input, init) => {
    if (init?.method === "PUT" || init?.method === "DELETE") {
      return new Response(JSON.stringify({ error: { code: "unexpected_failure", message: "private detail" } }), { status: 500 });
    }
    if (String(input).endsWith("/member-candidates")) return new Response(JSON.stringify({ items: [] }));
    return new Response(JSON.stringify({ members: [{ user_id: "u_bob", role: "member", joined_at: "2026-09-21T10:00:00Z", email: "bob@example.com", display_name: "Bob" }] }));
  });
  render(<NextIntlClientProvider locale="zh-CN" messages={messages}><SettingsMembers /></NextIntlClientProvider>);
  await screen.findByText("Bob");
  if (operation === "role") {
    fireEvent.change(screen.getByLabelText("Bob 的角色"), { target: { value: "viewer" } });
    fireEvent.click(await screen.findByRole("button", { name: "修改角色" }));
  } else {
    fireEvent.click(screen.getByRole("button", { name: "Bob 的更多操作" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "移除…" }));
    fireEvent.click(await screen.findByRole("button", { name: "移除" }));
  }
  const notice = await screen.findByText(operation === "role" ? /未能修改该成员的角色/ : /未能移除该成员/);
  // The failure stays inside the open confirmation, which keeps it in context.
  expect(screen.getByRole("dialog").contains(notice)).toBe(true);
  expect(screen.queryByText("private detail")).toBeNull();
});

describe("changing a member's role", () => {
  const MEMBERS = [
    { user_id: "u_admin", role: "admin", joined_at: "2026-09-20T10:00:00Z", email: "me@example.com", display_name: "Me" },
    { user_id: "u_ann", role: "admin", joined_at: "2026-09-20T11:00:00Z", email: "ann@example.com", display_name: "Ann" },
    { user_id: "u_bob", role: "member", joined_at: "2026-09-21T10:00:00Z", email: "bob@example.com", display_name: "Bob" },
  ];
  const mockFetch = () =>
    vi.spyOn(global, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/member-candidates")) return new Response(JSON.stringify({ items: [] }));
      if (init?.method === "PUT") return new Response("{}", { status: 200 });
      return new Response(JSON.stringify({ members: MEMBERS }));
    });
  const roleCalls = (fetchMock: ReturnType<typeof mockFetch>) => fetchMock.mock.calls.filter(([, init]) => init?.method === "PUT");
  const renderPage = async () => {
    render(<NextIntlClientProvider locale="zh-CN" messages={messages}><SettingsMembers /></NextIntlClientProvider>);
    await screen.findByText("Bob");
  };

  it("applies a promotion at once, without asking", async () => {
    const fetchMock = mockFetch();
    await renderPage();
    fireEvent.change(screen.getByLabelText("Bob 的角色"), { target: { value: "admin" } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/workspaces/ws_1/members/u_bob/role",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ role: "admin" }) }),
    ));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks before a demotion, naming the person, both roles and what they lose, and saves on confirm", async () => {
    const fetchMock = mockFetch();
    await renderPage();
    const select = screen.getByLabelText("Ann 的角色") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "member" } });
    const dialog = await screen.findByRole("dialog", { name: "把 Ann 改为成员？" });
    expect(dialog.textContent).toContain("Ann 将从管理员改为成员，不能再管理此空间的设置和成员；日常协作不受影响。");
    expect(dialog.textContent).not.toContain("这是你自己的角色");
    expect(roleCalls(fetchMock)).toHaveLength(0);
    expect(select.value).toBe("admin");
    fireEvent.click(screen.getByRole("button", { name: "修改角色" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/workspaces/ws_1/members/u_ann/role",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ role: "member" }) }),
    ));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps the role when the demotion is cancelled", async () => {
    const fetchMock = mockFetch();
    await renderPage();
    const select = screen.getByLabelText("Bob 的角色") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "viewer" } });
    const dialog = await screen.findByRole("dialog", { name: "把 Bob 改为只读？" });
    expect(dialog.textContent).toContain("Bob 将从成员改为只读，不能再在此空间进行日常编辑，只能查看获准查看的内容。");
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(select.value).toBe("member");
    expect(roleCalls(fetchMock)).toHaveLength(0);
  });

  it("says when the demotion is the caller's own role", async () => {
    mockFetch();
    await renderPage();
    fireEvent.change(screen.getByLabelText("Me 的角色"), { target: { value: "viewer" } });
    const dialog = await screen.findByRole("dialog", { name: "把 Me 改为只读？" });
    expect(dialog.textContent).toContain("Me 将从管理员改为只读，不能再管理此空间的设置和成员，也不能再进行日常编辑，只能查看获准查看的内容。");
    expect(dialog.textContent).toContain("这是你自己的角色。修改后，你将不能再在此页修改角色或移除成员。");
  });
});

describe("the current Space only, with controls for what the caller may do", () => {
  const MEMBERS = [
    { user_id: "u_admin", role: "member", joined_at: "2026-09-20T10:00:00Z", email: "me@example.com", display_name: "Me" },
    { user_id: "u_ann", role: "admin", joined_at: "2026-09-20T11:00:00Z", email: "ann@example.com", display_name: "Ann" },
  ];
  const mockFetch = () =>
    vi.spyOn(global, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/member-candidates")) return new Response(JSON.stringify({ items: [] }));
      return new Response(JSON.stringify({ members: MEMBERS }));
    });
  const renderPage = async () => {
    render(<NextIntlClientProvider locale="zh-CN" messages={messages}><SettingsMembers /></NextIntlClientProvider>);
    await screen.findByText("Ann");
  };

  it("manages the Space the sidebar names, with no selector for another Space", async () => {
    const fetchMock = mockFetch();
    await renderPage();
    expect(screen.queryByLabelText("访问权限对象")).toBeNull();
    expect(screen.queryByRole("option", { name: "财务" })).toBeNull();
    expect(fetchMock.mock.calls.every(([url]) => String(url).includes("/workspaces/ws_1/"))).toBe(true);
  });

  it("offers a Space administrator who is a Team admin the People page for people outside the Team", async () => {
    mockFetch();
    await renderPage();
    const link = await screen.findByRole("link", { name: "打开「成员」页" });
    expect(link.getAttribute("href")).toBe("/team/settings/people/");
    expect(screen.getByText(/要添加团队以外的人，先在团队设置中把对方加入团队。/)).toBeTruthy();
    // The head opens the same Space's details in team settings.
    expect(screen.getByRole("link", { name: "在团队设置中打开" }).getAttribute("href")).toBe("/team/settings/spaces/?space=ws_1");
  });

  it("tells a Space administrator without a Team role who adds people to the Team, without a link they cannot open", async () => {
    caller.teamRole = "member";
    mockFetch();
    await renderPage();
    expect(await screen.findByText("要添加团队以外的人，请团队负责人或管理员先把对方加入团队。")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "打开「成员」页" })).toBeNull();
    expect(screen.queryByRole("link", { name: "在团队设置中打开" })).toBeNull();
  });

  it("lets a Team admin who is only a member add people, and disables role changes and removal with the reason", async () => {
    caller.spaceRole = "member";
    const fetchMock = mockFetch();
    await renderPage();
    expect(await screen.findByText(/你在这个空间是「成员」。你是团队管理员，可以添加成员；修改角色和移出成员要由本空间的管理员来做/)).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "打开「成员」页" }).length).toBeGreaterThan(0);
    expect(screen.getByRole("combobox", { name: "团队成员" })).toBeTruthy();
    expect((screen.getByLabelText("Ann 的角色") as HTMLSelectElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Ann 的更多操作" }));
    const remove = screen.getByRole("menuitem", { name: /移除/ });
    expect(remove.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(remove.getAttribute("aria-describedby") ?? "")?.textContent).toBe("只有本空间的管理员能移出成员。");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT" || init?.method === "DELETE")).toBe(false);
  });

  it("shows a Space member without a Team role the list only, without reading candidates", async () => {
    caller.teamRole = "member";
    caller.spaceRole = "viewer";
    const fetchMock = mockFetch();
    await renderPage();
    expect(await screen.findByText("你在这个空间是「只读」。只有空间管理员能添加成员、修改角色或移出成员。")).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "团队成员" })).toBeNull();
    expect(screen.queryByRole("link", { name: "打开「成员」页" })).toBeNull();
    expect((screen.getByLabelText("Ann 的角色") as HTMLSelectElement).disabled).toBe(true);
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/member-candidates"))).toBe(false);
  });

  it("lists the Space roles in one order, most access first, with the read-only role named 只读", async () => {
    mockFetch();
    await renderPage();
    const options = [...(screen.getByLabelText("角色") as HTMLSelectElement).options].map((option) => [option.value, option.text]);
    expect(options).toEqual([["admin", "管理员"], ["member", "成员"], ["viewer", "只读"]]);
    expect((screen.getByLabelText("角色") as HTMLSelectElement).value).toBe("member");
  });
});
