import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import { renderIntl } from "@/__tests__/intl-render";
import zhMessages from "@/messages/zh-CN.json";
import type { MeUser } from "@/lib/auth-api";
import type { AuthSessionValue } from "@/lib/auth/auth-session-context";
import {
  fetchBuiltinPlugins,
  fetchBuiltinTools,
  fetchDisableImpact,
  fetchUsageSummary,
  setBuiltinPluginToolStates,
  type BuiltinPluginState,
  type DisableImpact,
} from "@/lib/builtin-resources-api";
import { deleteTeamPlugin, listTeamPlugins, setTeamPluginEnabled, type TeamPlugin } from "@/lib/team-plugins-api";
import { toast } from "@/lib/use-toast";
import { CapabilityCatalogPage } from "./capability-catalog-page";

const state = vi.hoisted(() => ({ query: "", session: null as AuthSessionValue | null }));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(state.query), useRouter: () => ({ ...router, prefetch: vi.fn() }) }));
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => router }));
vi.mock("@/lib/auth/auth-session-context", () => ({ useOptionalAuthSession: () => state.session }));
// The shell renders the phone top bar's action slot, so actions a page portals there can be found.
vi.mock("@/components/shell/AppShell", () => ({
  AppShell: ({ children, mobileActions }: { children: React.ReactNode; mobileActions?: React.ReactNode }) => (
    <>
      <div data-testid="phone-top-bar">{mobileActions}</div>
      {children}
    </>
  ),
}));
vi.mock("@/components/shell/Topbar", () => ({ Topbar: () => null }));
vi.mock("@/lib/use-toast", () => ({ toast: vi.fn() }));
vi.mock("@/lib/team-plugins-api", () => ({ listTeamPlugins: vi.fn(), setTeamPluginEnabled: vi.fn(), deleteTeamPlugin: vi.fn() }));
vi.mock("@/lib/builtin-resources-api", () => ({
  fetchBuiltinPlugins: vi.fn(),
  fetchBuiltinTools: vi.fn(),
  fetchDisableImpact: vi.fn(),
  fetchUsageSummary: vi.fn(),
  setBuiltinPluginToolStates: vi.fn(),
}));

function authenticate(role: "owner" | "admin" | "member") {
  state.session = {
    me: { id: "u_1", team_id: "team_1", team_role: role === "admin" ? "team_admin" : role, capabilities: {} } as MeUser,
    status: "authenticated",
    error: null,
    retry: vi.fn(),
    revalidateCapabilities: vi.fn(),
  };
}

function builtin(name: string, label: string, tools: string[], extra: Partial<BuiltinPluginState> = {}): BuiltinPluginState {
  return {
    name,
    version: 1,
    family: "general",
    selectable: true,
    listing: { "zh-CN": { name: label, description: `${label}说明` } },
    tools,
    tool_count: tools.length,
    skill_count: 0,
    prompt_modules: [],
    availability: [],
    team_disabled: false,
    ...extra,
  };
}

const grant = { skill_ref: { kind: "builtin", id: "builtin:method", name: "method" }, permissions: ["read"], revision: "sha256:a", distribution: "reference" } as TeamPlugin["skill_grants"][number];
const research: TeamPlugin = {
  id: "tcap_research",
  team_id: "team_1",
  name: "Desk research",
  description: "Search and cite",
  status: "active",
  revision: 2,
  row_version: 3,
  content_hash: "h",
  tool_refs: ["web_search", "teammcp.src_1.lookup"],
  skill_grants: [grant],
  agent_count: 1,
};
const shop: TeamPlugin = { ...research, id: "tcap_shop", name: "Shop analysis", description: "Orders", status: "disabled", row_version: 5, tool_refs: ["teammcp.src_2.orders"], skill_grants: [] };
const impact: DisableImpact = {
  kind: "team_plugin",
  id: research.id,
  system_agents: [],
  team_agents: [{ id: "sub_rival", name: "rival", display_name: "竞品研究员" }],
  scheduled_tasks: [],
};

const groupNames = () => screen.getAllByRole("rowgroup").map((group) => group.getAttribute("aria-label")).filter(Boolean);
const rowOf = (name: string) => screen.getByRole("link", { name }).closest("tr") as HTMLElement;

beforeEach(() => {
  state.query = "";
  authenticate("owner");
  window.history.replaceState(null, "", "/capabilities/plugins/");
  vi.mocked(listTeamPlugins).mockResolvedValue([research, shop]);
  vi.mocked(fetchBuiltinPlugins).mockResolvedValue({
    plugins: [
      // A Tool this deployment does not register (web_extract) is not switchable, so the switch covers web_search.
      builtin("web-research", "网络检索", ["web_search", "web_extract"]),
      builtin("knowledge-management", "知识管理", ["kb_add_file", "kb_search"], { skill_ids: ["builtin:kb"] }),
      builtin("email", "邮件", ["send_email"], { tools_disabled_by_team: true }),
      builtin("google-delivery", "Google 交付", ["google_doc_write"], { not_in_deployment: true, ready: false }),
      builtin("image-generation", "图片生成", ["generate_image"], { ready: false }),
      // The settings assistant's Plugins are switched on the configuration Agent's page.
      builtin("settings-space-preferences", "空间偏好", [], { family: "settings" }),
    ],
  });
  vi.mocked(fetchBuiltinTools).mockResolvedValue([
    { name: "web_search", risk: "read", enabled: true },
    { name: "kb_add_file", risk: "artifact_write", enabled: true },
    { name: "kb_search", risk: "read", enabled: false },
    { name: "send_email", risk: "external_write", enabled: false },
    { name: "generate_image", risk: "read", enabled: true },
  ]);
  vi.mocked(fetchUsageSummary).mockResolvedValue({
    builtin_tools: {},
    builtin_plugins: { "web-research": { team_agents: 2, system_agents: 0, scheduled_tasks: 1 } },
    team_plugins: { tcap_research: { team_agents: 0, system_agents: 1, scheduled_tasks: 0 } },
    external_tools: {},
  });
  vi.mocked(fetchDisableImpact).mockResolvedValue(impact);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  state.session = null;
});

describe("Plugins list", () => {
  it("lists Team Plugins, then the general built-in Plugins, with what they bring and the states that apply", async () => {
    renderIntl(<CapabilityCatalogPage type="plugins" />);
    await screen.findByRole("link", { name: "Desk research" });
    expect(groupNames()).toEqual(["团队插件", "内置插件"]);
    const [team, builtins] = screen.getAllByRole("rowgroup").filter((group) => group.getAttribute("aria-label"));
    expect(team.querySelector(".ui-table-group-row")?.textContent).toBe("团队插件2");
    expect(within(builtins).getAllByRole("link").map((link) => link.textContent)).toEqual(["网络检索", "知识管理", "邮件", "Google 交付", "图片生成"]);
    expect(screen.queryByText("空间偏好")).toBeNull();
    expect(screen.getByText("7 个插件")).toBeTruthy();

    expect(within(rowOf("Desk research")).getByText("2 个工具 · 1 个技能")).toBeTruthy();
    expect(within(rowOf("Shop analysis")).getByText("团队已关闭")).toBeTruthy();
    expect(within(rowOf("知识管理")).getByText("已开启 1/2")).toBeTruthy();
    expect(within(rowOf("知识管理")).getByText("2 个工具 · 1 个技能")).toBeTruthy();
    expect(within(rowOf("邮件")).getByText("团队已关闭")).toBeTruthy();
    // 本部署未提供 says it all: no 未就绪 beside it.
    expect(within(rowOf("Google 交付")).getByText("本部署未提供")).toBeTruthy();
    expect(within(rowOf("Google 交付")).queryByText("未就绪")).toBeNull();
    expect(within(rowOf("图片生成")).getByText("未就绪")).toBeTruthy();
    expect(within(rowOf("网络检索")).queryByText(/团队已关闭|已开启/)).toBeNull();

    expect(screen.getByRole("link", { name: "Desk research" }).getAttribute("href")).toBe("/capabilities/plugins/detail/?id=tcap_research");
    expect(screen.getByRole("link", { name: "网络检索" }).getAttribute("href")).toBe("/capabilities/plugins/detail/?id=builtin%3Aweb-research");
    // No tabs; management is on the rows, and 新建插件 is in the head.
    expect(screen.queryByTestId("plugins-page-tabs")).toBeNull();
    const head = screen.getByRole("banner");
    expect(within(head).getByRole("link", { name: "新建插件" }).getAttribute("href")).toBe("/capabilities/plugins/new/?from=list");
    // Phones hide the page head, so the top bar carries the same action.
    const phoneBar = screen.getByTestId("phone-top-bar");
    expect(within(phoneBar).getByRole("link", { name: "新建插件" }).getAttribute("href")).toBe("/capabilities/plugins/new/?from=list");
    const pointer = screen.getByTestId("plugins-settings-on-agent-page");
    expect(within(pointer).getByRole("link").getAttribute("href")).toBe("/agents/manage/builtin/configuration-agent/");
  });

  it("opens a Plugin's page from anywhere on its row", async () => {
    renderIntl(<CapabilityCatalogPage type="plugins" />);
    await screen.findByRole("link", { name: "Desk research" });
    fireEvent.click(within(rowOf("Desk research")).getByText("Search and cite"));
    expect(router.push).toHaveBeenCalledWith("/capabilities/plugins/detail/?id=tcap_research");
    fireEvent.click(within(rowOf("网络检索")).getByText("网络检索说明"));
    expect(router.push).toHaveBeenLastCalledWith("/capabilities/plugins/detail/?id=builtin%3Aweb-research");
  });

  it("shows members the team's active Team Plugins and every built-in Plugin, without management", async () => {
    authenticate("member");
    renderIntl(<CapabilityCatalogPage type="plugins" />);
    await screen.findByRole("link", { name: "Desk research" });
    expect(screen.queryByRole("link", { name: "Shop analysis" })).toBeNull();
    expect(screen.getByRole("link", { name: "邮件" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "使用中" })).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("button", { name: /更多操作/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "新建插件" })).toBeNull();
    expect(screen.queryByTestId("plugins-new-mobile")).toBeNull();
    expect(screen.queryByTestId("plugins-settings-on-agent-page")).toBeNull();
    expect(fetchUsageSummary).not.toHaveBeenCalled();
  });

  it("filters from the address and keeps search and filters in it", async () => {
    state.query = "source=team&capability_return=team";
    window.history.replaceState(null, "", "/capabilities/plugins/?source=team&capability_return=team");
    renderIntl(<CapabilityCatalogPage type="plugins" />);
    await screen.findByRole("link", { name: "Desk research" });
    expect(groupNames()).toEqual(["团队插件"]);
    expect(screen.getByText("显示 2 / 7")).toBeTruthy();

    fireEvent.change(screen.getByRole("searchbox", { name: "搜索插件" }), { target: { value: "orders" } });
    expect(screen.queryByRole("link", { name: "Desk research" })).toBeNull();
    expect(screen.getByRole("link", { name: "Shop analysis" })).toBeTruthy();
    expect(screen.getByText("显示 1 / 7")).toBeTruthy();
    await waitFor(() => expect(window.location.search).toBe("?source=team&capability_return=team&q=orders"));

    fireEvent.change(screen.getByRole("searchbox", { name: "搜索插件" }), { target: { value: "nothing here" } });
    const noMatch = screen.getByTestId("plugins-no-match");
    expect(noMatch.textContent).toContain("没有符合条件的插件。试试别的关键词，或者清除筛选。");
    fireEvent.click(within(noMatch).getByRole("button", { name: "清除筛选" }));
    expect(groupNames()).toEqual(["团队插件", "内置插件"]);
    await waitFor(() => expect(window.location.search).toBe("?capability_return=team"));
  });

  it("reads the state filter, with partly-on built-in Plugins counted as on", async () => {
    state.query = "state=off";
    renderIntl(<CapabilityCatalogPage type="plugins" />);
    await screen.findByRole("link", { name: "Shop analysis" });
    expect(screen.queryByRole("link", { name: "Desk research" })).toBeNull();
    expect(screen.getByRole("link", { name: "邮件" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "知识管理" })).toBeNull();
  });

  it("says when the team has no Team Plugins yet, with 新建插件 for administrators", async () => {
    vi.mocked(listTeamPlugins).mockResolvedValue([]);
    state.query = "source=team";
    renderIntl(<CapabilityCatalogPage type="plugins" />);
    const empty = await screen.findByTestId("plugins-team-empty");
    expect(empty.textContent).toContain("还没有团队插件");
    expect(within(empty).getByRole("link", { name: "新建插件" }).getAttribute("href")).toBe("/capabilities/plugins/new/?from=list");
    cleanup();
    state.query = "";
    renderIntl(<CapabilityCatalogPage type="plugins" />);
    await screen.findByRole("link", { name: "网络检索" });
    // Without Team Plugins the list has the built-in group alone.
    expect(groupNames()).toEqual(["内置插件"]);
  });

  it("shows who uses each Plugin once it is read: one loading status, then counts or —", async () => {
    let answer!: (value: Awaited<ReturnType<typeof fetchUsageSummary>>) => void;
    vi.mocked(fetchUsageSummary).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    renderIntl(<CapabilityCatalogPage type="plugins" />);
    await screen.findByRole("link", { name: "Desk research" });
    expect(screen.getAllByRole("status", { name: "正在读取使用情况" })).toHaveLength(1);
    await act(async () =>
      answer({
        builtin_tools: {},
        builtin_plugins: { "web-research": { team_agents: 2, system_agents: 0, scheduled_tasks: 1 } },
        team_plugins: { tcap_research: { team_agents: 0, system_agents: 1, scheduled_tasks: 0 } },
        external_tools: {},
      }),
    );
    expect(within(rowOf("Desk research")).getByText("1 个内置助手")).toBeTruthy();
    expect(within(rowOf("网络检索")).getByText("2 个智能体")).toBeTruthy();
    expect(within(rowOf("网络检索")).getByText("1 个定时任务")).toBeTruthy();
    expect(within(rowOf("邮件")).getByText("没有在用")).toBeTruthy();
    expect(screen.queryByRole("status", { name: "正在读取使用情况" })).toBeNull();
  });

  it("says when who uses them cannot be read, and retries", async () => {
    vi.mocked(fetchUsageSummary).mockRejectedValueOnce(new Error("offline"));
    renderIntl(<CapabilityCatalogPage type="plugins" />);
    fireEvent.click(await screen.findByRole("button", { name: "重试" }));
    expect(await within(rowOf("Desk research")).findByText("1 个内置助手")).toBeTruthy();
    expect(fetchUsageSummary).toHaveBeenCalledTimes(2);
  });

  it("asks before turning a Team Plugin off, names who loses it, and saves with its row version", async () => {
    vi.mocked(setTeamPluginEnabled).mockResolvedValue({ ...research, status: "disabled", row_version: 4 });
    renderIntl(<CapabilityCatalogPage type="plugins" />);
    await screen.findByRole("link", { name: "Desk research" });
    fireEvent.click(screen.getByRole("switch", { name: "为团队关闭或打开“Desk research”" }));
    let dialog = await screen.findByRole("dialog", { name: "关闭“Desk research”会影响 1 个智能体" });
    expect(within(dialog).getByText("竞品研究员")).toBeTruthy();
    // Nothing is saving while the question is open: the row's switch and ⋯ do not show busy.
    expect(screen.getByRole("switch", { name: "为团队关闭或打开“Desk research”", hidden: true }).getAttribute("aria-busy")).toBeNull();
    expect(screen.getByRole("button", { name: "「Desk research」的更多操作", hidden: true }).getAttribute("aria-disabled")).toBeNull();
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "取消" })));
    expect(setTeamPluginEnabled).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("switch", { name: "为团队关闭或打开“Desk research”" }));
    dialog = await screen.findByRole("dialog", { name: "关闭“Desk research”会影响 1 个智能体" });
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "关闭" })));
    await waitFor(() => expect(setTeamPluginEnabled).toHaveBeenCalledWith("tcap_research", 3, false));
    await waitFor(() => expect(listTeamPlugins).toHaveBeenCalledTimes(2));
    // The switch is a control on the row: it never opens the Plugin's page.
    expect(router.push).not.toHaveBeenCalled();
  });

  it("turns a built-in Plugin's Tools on together, acknowledging the external-write risk it lists", async () => {
    vi.mocked(setBuiltinPluginToolStates).mockResolvedValue();
    renderIntl(<CapabilityCatalogPage type="plugins" />);
    await screen.findByRole("link", { name: "邮件" });
    const toggle = screen.getByRole("switch", { name: "为团队整组关闭或打开“邮件”" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    // A Plugin with no switchable Tool here (not in this deployment) has no switch.
    expect(screen.queryByRole("switch", { name: "为团队整组关闭或打开“Google 交付”" })).toBeNull();
    fireEvent.click(toggle);
    const dialog = await screen.findByRole("dialog", { name: "开启“邮件”？" });
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "开启" })));
    await waitFor(() => expect(setBuiltinPluginToolStates).toHaveBeenCalledWith("email", { enabled: true, acknowledge_risk: true }));
    await waitFor(() => expect(fetchBuiltinTools).toHaveBeenCalledTimes(2));
  });

  it("edits or deletes a Team Plugin from its ⋯, listing who loses it before deleting", async () => {
    vi.mocked(deleteTeamPlugin).mockResolvedValue(undefined);
    renderIntl(<CapabilityCatalogPage type="plugins" />);
    await screen.findByRole("link", { name: "Desk research" });
    expect(within(rowOf("网络检索")).queryByRole("button", { name: /更多操作/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "「Desk research」的更多操作" }));
    expect((await screen.findByRole("menuitem", { name: "编辑" })).getAttribute("href")).toBe("/capabilities/plugins/edit/?id=tcap_research&from=list");
    fireEvent.click(screen.getByRole("menuitem", { name: "删除…" }));
    const dialog = await screen.findByRole("dialog", { name: "永久删除「Desk research」？" });
    expect(within(dialog).getByText("竞品研究员")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "为团队关闭或打开“Desk research”", hidden: true }).getAttribute("aria-busy")).toBeNull();
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "删除" })));
    await waitFor(() => expect(deleteTeamPlugin).toHaveBeenCalledWith("tcap_research", 3));
    expect(toast).toHaveBeenCalledWith({ kind: "success", text: "已删除「Desk research」" });
    expect(router.push).not.toHaveBeenCalled();
  });

  it("says when the list could not load and retries", async () => {
    vi.mocked(listTeamPlugins).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([research]);
    renderIntl(<CapabilityCatalogPage type="plugins" />);
    const failed = await screen.findByTestId("plugins-load-failed");
    expect(failed.textContent).toContain("没能读取插件列表");
    fireEvent.click(within(failed).getByRole("button", { name: "重试" }));
    expect(await screen.findByRole("link", { name: "Desk research" })).toBeTruthy();
  });

  it("still lists built-in Plugins without switches when their Tools' state cannot be read", async () => {
    vi.mocked(fetchBuiltinTools).mockRejectedValue(new Error("offline"));
    renderIntl(<CapabilityCatalogPage type="plugins" />);
    await screen.findByRole("link", { name: "网络检索" });
    expect(screen.queryByRole("switch", { name: /整组/ })).toBeNull();
    // The server's own word still marks a built-in Plugin turned off for the team.
    expect(within(rowOf("邮件")).getByText("团队已关闭")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "为团队关闭或打开“Desk research”" })).toBeTruthy();
  });

  it("discards a late list after the viewer changes teams", async () => {
    let finish!: (value: TeamPlugin[]) => void;
    vi.mocked(listTeamPlugins)
      .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
      .mockResolvedValueOnce([]);
    const rendered = renderIntl(<CapabilityCatalogPage type="plugins" />);
    authenticate("owner");
    state.session = { ...state.session!, me: { ...state.session!.me!, team_id: "team_2" } };
    rendered.rerender(
      <NextIntlClientProvider locale="zh-CN" messages={zhMessages}>
        <CapabilityCatalogPage type="plugins" />
      </NextIntlClientProvider>,
    );
    await waitFor(() => expect(listTeamPlugins).toHaveBeenCalledTimes(2));
    await screen.findByRole("link", { name: "网络检索" });
    await act(async () => finish([{ ...research, name: "Old team data" }]));
    expect(screen.queryByText("Old team data")).toBeNull();
  });
});
