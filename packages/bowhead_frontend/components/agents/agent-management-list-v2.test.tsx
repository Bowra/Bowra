import { useState } from "react";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { chooseRowAction, menuItemNames, openRowMenu } from "@/__tests__/row-actions";
import { ApiError } from "@/lib/api-client";
import {
  archiveAgent,
  getAgentReleaseInboxCount,
  getAgentRolePreferences,
  getAgentUnhireImpact,
  getAgentWorkingCopy,
  hireAgent,
  listAgentReleaseInbox,
  listManagedAgents,
  previewAgentTeamDefault,
  setAgentPersonalStatus,
  unhireAgent,
  type AgentArchivedItem,
  type AgentCatalogItem,
  type AgentManagementItem,
  type AgentManagementView,
} from "@/lib/agents-api";
import {
  discardSubagentDraft,
  getManualSubagentDraft,
  getSubagentDraft,
  listManualSubagentDrafts,
  listSubagentDrafts,
} from "@/lib/subagent-drafts-api";
import { toast } from "@/lib/use-toast";
import { setAgentReleaseBarCapabilityForTest } from "@/lib/use-agent-release-bar-capability";
import { AgentManagement } from "./agent-management";

const session = vi.hoisted(() => ({ directUse: true, drafting: true, manualDrafting: true, handoff: vi.fn() }));
vi.mock("@/lib/use-space", () => ({ useSpaceSelection: () => ({ activeId: "ws_current", loading: false, error: null }) }));
vi.mock("@/lib/auth/auth-session-context", () => ({
  useOptionalAuthSession: () => ({ me: { team_id: "team_current", capabilities: { composer: { agent_start_use: session.directUse }, subagent_authoring: { authoring: session.drafting, unified_draft: session.manualDrafting } } } }),
}));
vi.mock("@/lib/subagent-drafts-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/subagent-drafts-api")>();
  return {
    SubagentDraftApiError: actual.SubagentDraftApiError,
    listSubagentDrafts: vi.fn(),
    listManualSubagentDrafts: vi.fn(),
    getSubagentDraft: vi.fn(),
    getManualSubagentDraft: vi.fn(),
    discardSubagentDraft: vi.fn(),
  };
});
vi.mock("@/lib/composer-handoff", () => ({ handoffAgentToNewChat: (...args: unknown[]) => session.handoff(...args) }));
vi.mock("@/lib/use-toast", () => ({ toast: vi.fn() }));
const appRouter = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => appRouter }));
vi.mock("@/lib/agents-api", () => ({
  archiveAgent: vi.fn(),
  clearAgentRolePreference: vi.fn(),
  getAgentRolePreferences: vi.fn(),
  getAgentUnhireImpact: vi.fn(),
  getAgentReleaseInboxCount: vi.fn(),
  getAgentWorkingCopy: vi.fn(),
  hireAgent: vi.fn(),
  listAgentReleaseInbox: vi.fn(),
  listManagedAgents: vi.fn(),
  previewAgentTeamDefault: vi.fn(),
  removeAgentTeamDefault: vi.fn(),
  setAgentTeamDefault: vi.fn(),
  setAgentPersonalStatus: vi.fn(),
  setAgentRolePreference: vi.fn(),
  unhireAgent: vi.fn(),
}));

const ACTIONS = { view_detail: true, hire: false, enable: false, disable: true, unhire: true, manage: true, manage_team_default: false, create: true };

function agent(agentId: string, name: string, overrides: Partial<AgentCatalogItem> = {}): AgentCatalogItem {
  return {
    kind: "agent_catalog_item",
    schema_version: 1,
    agent_id: agentId,
    display_name: name,
    summary: `${name} 的介绍`,
    lifecycle_state: "active",
    source: { kind: "team", owner_label: "Avery", owner_user_id: "usr_1" },
    facets: { domains: [], jobs: [], outputs: [] },
    capabilities: [],
    risk: { level: "low", reasons: [] },
    safety: { status: "pass", checked_subject: "legacy_row", reasons: [] },
    assignment: { id: `asa_${agentId}`, status: "active", source: "user_hired", row_version: 1 },
    team_default: { enabled: false, policy_version: null, row_version: null },
    availability: { discoverable: true, hireable: false, runnable: true, reasons: [], public_reason: null },
    actions: ACTIONS,
    action_reasons: {},
    relationship: "owned",
    updated_label: { kind: "saved_at", at: "2026-11-01T00:00:00Z" },
    manager_url: `/agents/manage/?agent_id=${agentId}`,
    ...overrides,
  };
}

function collection(view: AgentManagementView, items: AgentManagementItem[], nextCursor: string | null = null, total = items.length) {
  return {
    kind: "agent_management_collection" as const,
    schema_version: 1 as const,
    view,
    items,
    total_count: total,
    next_cursor: nextCursor,
    views: { hired: true, created: true, shared: true, archived: true, team: true },
    actions: { create: true, manage_team_defaults: true },
  };
}

const PAUSED = {
  assignment: { status: "personal_disabled" as const, source: "user_hired", row_version: 3 },
  availability: { discoverable: true, hireable: false, runnable: false, reasons: [], public_reason: "personally_disabled" },
  actions: { ...ACTIONS, enable: true, disable: false },
};
const IMPACT = { kind: "agent_unhire_impact" as const, schema_version: 1 as const, assignment_id: "asa", assignment_row_version: 1, impact_token: "t", expires_in_seconds: 300, active_count: 0, paused_count: 0, running_count: 0, jobs: [] };
const MUTATION = { kind: "agent_assignment_mutation" as const, schema_version: 1 as const, assignment: { status: "personal_disabled" as const, source: "user_hired", row_version: 4 }, runnable: false, public_reason: "personally_disabled" };

async function chooseFilter(filter: string, option: string) {
  fireEvent.click(screen.getByTestId(`am-filter-${filter}`));
  fireEvent.click(await screen.findByRole("menuitemradio", { name: option }));
}

function rowOf(name: string): HTMLElement {
  return screen.getByRole("link", { name: new RegExp(`^${name}`) }).closest("tr")!;
}

describe("My Agents tables with the release bar switch on", () => {
  beforeEach(() => {
    setAgentReleaseBarCapabilityForTest(true);
    vi.mocked(getAgentReleaseInboxCount).mockResolvedValue({ kind: "agent_release_inbox_count", schema_version: 1, count: 2 });
    vi.mocked(listAgentReleaseInbox).mockResolvedValue({ kind: "agent_release_inbox", schema_version: 1, items: [], count: 0 } as never);
    vi.mocked(getAgentRolePreferences).mockResolvedValue({ kind: "agent_role_preferences", schema_version: 1, candidates_truncated: false, roles: [] });
    vi.mocked(listSubagentDrafts).mockResolvedValue([]);
    vi.mocked(listManualSubagentDrafts).mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    setAgentReleaseBarCapabilityForTest(null);
  });

  it("names the team tab 团队审批 on the same route with the same badge, without intro cards", async () => {
    window.history.replaceState({}, "", "/agents/manage/created/");
    vi.mocked(listManagedAgents).mockResolvedValue(collection("created", [agent("osa_1", "商品比价")]));
    renderIntl(<AgentManagement />);

    const tab = await screen.findByRole("link", { name: /团队审批/ });
    expect(tab.getAttribute("href")).toContain("/agents/manage/governance/");
    await waitFor(() => expect(tab.textContent).toContain("2"));
    expect(screen.queryByRole("link", { name: /团队治理/ })).toBeNull();
    expect(screen.queryByRole("heading", { name: "维护你创建的智能体" })).toBeNull();
  });

  it("shows unfinished drafts in a strip above the table and deletes a manual draft in its Space", async () => {
    window.history.replaceState({}, "", "/agents/manage/created/");
    vi.mocked(listManagedAgents).mockResolvedValue(collection("created", [agent("osa_1", "商品比价")]));
    vi.mocked(listManualSubagentDrafts).mockResolvedValue([{
      draft_id: "sad_manual", draft_status: "editing", source_mode: "manual", title: "", updated_at: "2026-11-24T09:35:00Z", expires_at: "2026-12-01T00:00:00Z",
    }]);
    vi.mocked(getManualSubagentDraft).mockResolvedValue({ draft_id: "sad_manual", etag: "\"v3\"" } as never);
    vi.mocked(discardSubagentDraft).mockResolvedValue();
    renderIntl(<AgentManagement />);

    const drafts = await screen.findByRole("region", { name: /没建完的草稿/ });
    expect(drafts.textContent).toContain("手动填写");
    expect(drafts.textContent).toMatch(/过期/);
    expect(within(drafts).getByRole("link", { name: "继续创建 未命名草稿" }).getAttribute("href")).toContain("agent_draft=sad_manual");
    const table = await screen.findByRole("table", { name: "我创建的智能体" });
    expect(drafts.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(within(drafts).getByRole("button", { name: "删除 未命名草稿…" }));
    const dialog = await screen.findByRole("dialog", { name: "删除草稿「未命名草稿」？" });
    fireEvent.click(within(dialog).getByRole("button", { name: "删除" }));
    await waitFor(() => expect(discardSubagentDraft).toHaveBeenCalledWith("sad_manual", "\"v3\"", { teamId: "team_current", workspaceId: "ws_current" }));
    expect(getManualSubagentDraft).toHaveBeenCalledWith("sad_manual", { teamId: "team_current", workspaceId: "ws_current" });
    expect(getSubagentDraft).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("region", { name: /没建完的草稿/ })).toBeNull());
  });

  it("lists created Agents with version, audience, status and one 管理 link, the rest in ⋯", async () => {
    window.history.replaceState({}, "", "/agents/manage/created/");
    const archived = agent("osa_old", "旧周报", { lifecycle_state: "archived" });
    const pending = agent("osa_1", "商品比价", {
      capabilities: [
        { id: "web", label_key: "x", label: "研究公开网络", category: "data" },
        { id: "report", label_key: "y", label: "撰写报告", category: "output" },
        { id: "chart", label_key: "z", label: "制作图表", category: "output" },
      ],
      release_summary: { release_sequence: 3, pending_review_sequence: 4, audience: { mode: "custom", user_count: 2, group_count: 0 } },
    });
    const draft = agent("osa_2", "门店周报", {
      ...PAUSED,
      release_summary: { release_sequence: null, pending_review_sequence: null, audience: null },
    });
    const broken = agent("osa_3", "KB 写入", {
      availability: { discoverable: true, hireable: false, runnable: false, reasons: [], public_reason: "dependency_broken" },
      release_summary: { release_sequence: 1, pending_review_sequence: null, audience: { mode: "private", user_count: 0, group_count: 0 } },
    });
    vi.mocked(listManagedAgents).mockResolvedValue(collection("created", [pending, draft, broken, archived]));
    renderIntl(<AgentManagement />);

    const table = await screen.findByRole("table", { name: "我创建的智能体" });
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "", "智能体", "状态", "版本", "谁能用", "能做什么", "团队标签", "最近更新", "操作",
    ]);
    const row = rowOf("商品比价");
    expect(row.textContent).toContain("v3 · v4 待审批");
    expect(row.textContent).toContain("指定成员 2 人");
    expect(row.textContent).toContain("研究公开网络");
    expect(row.textContent).toContain("+1");
    expect(row.textContent).toContain("在用");
    expect(within(row).getByRole("link", { name: "管理 商品比价" }).getAttribute("href")).toContain("/agents/manage/?agent_id=osa_1");
    expect(within(row).getByRole("link", { name: /^商品比价/ }).getAttribute("href")).toContain("/agents/manage/?agent_id=osa_1");
    expect(rowOf("门店周报").textContent).toContain("未发布");
    expect(rowOf("门店周报").textContent).toContain("已停用");
    expect(rowOf("KB 写入").textContent).toContain("用不了");
    expect(rowOf("KB 写入").textContent).toContain("仅自己");
    expect(screen.queryByText("旧周报")).toBeNull();
    const pointer = screen.getByText(/另有 1 个已归档的智能体在/);
    expect(within(pointer).getByRole("link", { name: "已归档" }).getAttribute("href")).toContain("/agents/manage/archived/");
    const menu = await openRowMenu("商品比价 的更多操作");
    expect(menuItemNames(menu)).toEqual(["开始使用", "停用", "归档…", "解聘…"]);

    // The whole row opens the workbench; its checkbox and ⋯ do not.
    fireEvent.keyDown(menu, { key: "Escape" });
    fireEvent.click(within(rowOf("门店周报")).getByRole("checkbox", { name: "选择 门店周报" }));
    expect(appRouter.push).not.toHaveBeenCalled();
    fireEvent.click(within(rowOf("门店周报")).getByText("未发布"));
    expect(appRouter.push).toHaveBeenCalledWith(expect.stringContaining("/agents/manage/?agent_id=osa_2"));
  });

  it("leaves out the version columns when the server does not send them", async () => {
    window.history.replaceState({}, "", "/agents/manage/created/");
    vi.mocked(listManagedAgents).mockResolvedValue(collection("created", [agent("osa_1", "商品比价")]));
    renderIntl(<AgentManagement />);
    const table = await screen.findByRole("table", { name: "我创建的智能体" });
    expect(within(table).queryByRole("columnheader", { name: "版本" })).toBeNull();
    expect(screen.queryByTestId("am-filter-version")).toBeNull();
  });

  it("loads the remaining pages in the background, then searches, filters and sorts in the browser", async () => {
    window.history.replaceState({}, "", "/agents/manage/created/");
    const paused = agent("osa_2", "Beta 门店周报", { ...PAUSED, updated_label: { kind: "saved_at", at: "2026-10-01T00:00:00Z" } });
    let release: () => void = () => undefined;
    vi.mocked(listManagedAgents)
      .mockResolvedValueOnce(collection("created", [agent("osa_1", "Alpha 比价")], "cursor-2", 2))
      .mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve(collection("created", [paused], null, 2)); }));
    renderIntl(<AgentManagement />);

    expect(await screen.findByText("已载入 1 / 2")).toBeTruthy();
    release();
    expect(await screen.findByText("Beta 门店周报")).toBeTruthy();
    expect(listManagedAgents).toHaveBeenLastCalledWith("created", { cursor: "cursor-2", limit: 100 });
    expect(screen.getByText("共 2 个")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "加载更多智能体" })).toBeNull();

    fireEvent.change(screen.getByRole("searchbox", { name: "按名称或介绍搜索" }), { target: { value: "周报" } });
    expect(screen.queryByText("Alpha 比价")).toBeNull();
    expect(screen.getByText("筛选出 1 个，共 2 个")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "按名称或介绍搜索" }), { target: { value: "" } });

    await chooseFilter("status", "已停用");
    expect(screen.getByText("Beta 门店周报")).toBeTruthy();
    expect(screen.queryByText("Alpha 比价")).toBeNull();
    await chooseFilter("status", "全部");

    const names = () => screen.getAllByRole("row").slice(1).map((row) => row.querySelector(".am-mt-name-title")?.textContent);
    expect(names()).toEqual(["Alpha 比价", "Beta 门店周报"]);
    const updated = screen.getByRole("columnheader", { name: /最近更新/ });
    expect(updated.getAttribute("aria-sort")).toBe("descending");
    fireEvent.click(within(updated).getByRole("button"));
    expect(updated.getAttribute("aria-sort")).toBe("ascending");
    expect(names()).toEqual(["Beta 门店周报", "Alpha 比价"]);
    expect(listManagedAgents).toHaveBeenCalledTimes(2);
  });

  it("says the table covers only the first 500 rows when there are more", async () => {
    window.history.replaceState({}, "", "/agents/manage/created/");
    const page = (start: number, count: number) => Array.from({ length: count }, (_, index) => agent(`osa_${String(start + index).padStart(4, "0")}`, `Agent ${start + index}`));
    vi.mocked(listManagedAgents)
      .mockResolvedValueOnce(collection("created", page(0, 48), "c1", 700))
      .mockImplementation(async (_view, params) => {
        const offset = Number(params?.cursor?.slice(1)) * 100 - 52;
        return collection("created", page(offset, 100), `c${Number(params?.cursor?.slice(1)) + 1}`, 700);
      });
    renderIntl(<AgentManagement />);
    expect(await screen.findByText("智能体太多，搜索和筛选只覆盖前 500 个。")).toBeTruthy();
    expect(listManagedAgents).toHaveBeenCalledTimes(6);
  });

  it("says which conditions found nothing and clears them all", async () => {
    window.history.replaceState({}, "", "/agents/manage/created/");
    vi.mocked(listManagedAgents).mockResolvedValue(collection("created", [agent("osa_1", "商品比价")]));
    renderIntl(<AgentManagement />);
    await screen.findByRole("table", { name: "我创建的智能体" });
    await chooseFilter("status", "用不了");
    fireEvent.change(screen.getByRole("searchbox", { name: "按名称或介绍搜索" }), { target: { value: "周报" } });

    expect(screen.getByRole("columnheader", { name: "智能体" })).toBeTruthy();
    expect(screen.getByText("没有符合条件的智能体")).toBeTruthy();
    expect(screen.getByText("「状态：用不了」 + 搜索「周报」没有结果。")).toBeTruthy();
    // Two conditions show the chip row.
    expect(screen.getByRole("list", { name: "已选筛选" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "清除全部条件" }));
    expect(screen.getByText("商品比价")).toBeTruthy();
    expect((screen.getByRole("searchbox", { name: "按名称或介绍搜索" }) as HTMLInputElement).value).toBe("");
  });

  it("keeps each tab's search and filters when switching tabs", async () => {
    window.history.replaceState({}, "", "/agents/manage/created/");
    vi.mocked(listManagedAgents).mockImplementation(async (view) => collection(view, view === "created"
      ? [agent("osa_1", "商品比价"), agent("osa_2", "门店周报")]
      : [agent("osa_h", "财务分析", { relationship: "team" })]));
    function Harness() {
      const [, rerender] = useState(0);
      return <><button type="button" onClick={() => rerender((value) => value + 1)}>rerender</button><AgentManagement /></>;
    }
    renderIntl(<Harness />);
    await screen.findByText("商品比价");
    fireEvent.change(screen.getByRole("searchbox", { name: "按名称或介绍搜索" }), { target: { value: "周报" } });
    expect(screen.queryByText("商品比价")).toBeNull();

    window.history.replaceState({}, "", "/agents/manage/hired/");
    fireEvent.click(screen.getByRole("button", { name: "rerender" }));
    expect(await screen.findByText("财务分析")).toBeTruthy();
    expect((screen.getByRole("searchbox", { name: "按名称或介绍搜索" }) as HTMLInputElement).value).toBe("");

    window.history.replaceState({}, "", "/agents/manage/created/");
    fireEvent.click(screen.getByRole("button", { name: "rerender" }));
    // The cached rows show at once with the tab's own search still applied.
    expect(screen.getByText("门店周报")).toBeTruthy();
    expect(screen.queryByText("商品比价")).toBeNull();
    expect((screen.getByRole("searchbox", { name: "按名称或介绍搜索" }) as HTMLInputElement).value).toBe("周报");
  });

  it("pauses the selected Agents one by one, keeps the failed one selected and narrows to it", async () => {
    window.history.replaceState({}, "", "/agents/manage/created/");
    vi.mocked(listManagedAgents).mockResolvedValue(collection("created", [agent("osa_1", "商品比价"), agent("osa_2", "门店周报"), agent("osa_3", "合同审查")]));
    vi.mocked(setAgentPersonalStatus).mockImplementation(async (agentId) => {
      if (agentId === "osa_1") throw new ApiError(403, "你没有权限改它的状态。", { code: "agent_status_forbidden" });
      return MUTATION;
    });
    renderIntl(<AgentManagement />);
    await screen.findByText("商品比价");
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 商品比价" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 门店周报" }));
    const bar = screen.getByRole("group", { name: "批量操作所选智能体" });
    expect(within(bar).getByRole("status").textContent).toBe("已选 2 个智能体");
    expect(within(bar).getByRole("button", { name: "选择筛选出的全部 3 个智能体" })).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "选择筛选出的全部智能体" }) as HTMLInputElement).indeterminate).toBe(true);

    fireEvent.click(within(bar).getByRole("button", { name: "停用" }));
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(setAgentPersonalStatus).toHaveBeenCalledWith("osa_1", "disabled", 1);
    expect(setAgentPersonalStatus).toHaveBeenCalledWith("osa_2", "disabled", 1);
    expect(setAgentPersonalStatus).not.toHaveBeenCalledWith("osa_3", expect.anything(), expect.anything());
    const call = vi.mocked(toast).mock.calls[0][0];
    expect(call.kind).toBe("warning");
    expect(call.text).toBe("已停用 1 个智能体；1 个没停用：商品比价 你没有权限改它的状态。");
    expect(screen.getByRole("group", { name: "批量操作所选智能体" }).textContent).toContain("已选 1 个智能体");
    expect((screen.getByRole("checkbox", { name: "选择 商品比价" }) as HTMLInputElement).checked).toBe(true);

    call.action!.onAction();
    await waitFor(() => expect(screen.queryByText("门店周报")).toBeNull());
    expect(screen.getByText("商品比价")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "选择 商品比价" }) as HTMLInputElement).checked).toBe(true);
  });

  it("asks before archiving the selected Agents, naming them, then archives each through its workbench version", async () => {
    window.history.replaceState({}, "", "/agents/manage/created/");
    vi.mocked(listManagedAgents).mockResolvedValue(collection("created", [agent("osa_1", "商品比价"), agent("osa_2", "门店周报")]));
    vi.mocked(getAgentWorkingCopy).mockImplementation(async (agentId) => ({ aggregate_row_version: agentId === "osa_1" ? 7 : 9, actions: { archive: true } }) as never);
    vi.mocked(archiveAgent).mockResolvedValue({ state: "archived", aggregate_row_version: 8, paused_schedule_count: 0 });
    renderIntl(<AgentManagement />);
    await screen.findByText("商品比价");
    fireEvent.click(screen.getByRole("checkbox", { name: "选择筛选出的全部智能体" }));
    fireEvent.click(screen.getByRole("button", { name: "归档…" }));

    const dialog = await screen.findByRole("dialog", { name: "归档 2 个智能体？" });
    expect(dialog.textContent).toContain("商品比价");
    expect(dialog.textContent).toContain("门店周报");
    expect(dialog.textContent).toContain("归档后所有使用它的人都不能再用，可以在已归档里恢复。");
    expect(archiveAgent).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "归档" }));
    await waitFor(() => expect(archiveAgent).toHaveBeenCalledTimes(2));
    expect(archiveAgent).toHaveBeenCalledWith("osa_1", 7);
    expect(archiveAgent).toHaveBeenCalledWith("osa_2", 9);
    await waitFor(() => expect(vi.mocked(toast).mock.calls[0][0].text).toBe("已归档 2 个智能体"));
  });

  it("opens 我聘用的 on the Agents in use, with one line that opens the others", async () => {
    window.history.replaceState({}, "", "/agents/manage/");
    const paused = agent("osa_off", "KB Reader", { relationship: "team", ...PAUSED });
    const archived = agent("osa_gone", "可用性原因", { relationship: "team", lifecycle_state: "archived", availability: { discoverable: true, hireable: false, runnable: false, reasons: [], public_reason: "agent_retired" }, actions: { ...ACTIONS, disable: false } });
    vi.mocked(listManagedAgents).mockResolvedValue(collection("hired", [agent("osa_1", "商品比价", { relationship: "team", assignment: { status: "active", source: "team_default", row_version: 1 } }), paused, archived]));
    vi.mocked(setAgentPersonalStatus).mockResolvedValue({ ...MUTATION, assignment: { status: "active", source: "user_hired", row_version: 4 }, runnable: true, public_reason: null });
    vi.mocked(getAgentUnhireImpact).mockResolvedValue(IMPACT);
    renderIntl(<AgentManagement />);

    expect(await screen.findByRole("button", { name: "开始使用 商品比价" })).toBeTruthy();
    expect(rowOf("商品比价").textContent).toContain("Avery");
    expect(rowOf("商品比价").textContent).toContain("团队默认分配");
    expect(screen.queryByText("KB Reader")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "另有 1 个现在用不了" }));
    expect(rowOf("可用性原因").textContent).toContain("所有者把它归档了，取消归档前都用不了");
    fireEvent.click(within(rowOf("可用性原因")).getByRole("button", { name: "解聘 可用性原因…" }));
    expect(await screen.findByRole("dialog", { name: /解聘 可用性原因/ })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await chooseFilter("status", "已停用");
    fireEvent.click(within(rowOf("KB Reader")).getByRole("button", { name: "重新启用 KB Reader" }));
    await waitFor(() => expect(setAgentPersonalStatus).toHaveBeenCalledWith("osa_off", "active", 3));
    expect(await screen.findByText("已重新启用「KB Reader」")).toBeTruthy();
  });

  it("words the viewer's own unavailable Agents as theirs and sends them to 管理", async () => {
    window.history.replaceState({}, "", "/agents/manage/");
    const ownArchived = agent("osa_mine", "我的旧助手", { lifecycle_state: "archived", availability: { discoverable: true, hireable: false, runnable: false, reasons: [], public_reason: "agent_retired" }, actions: { ...ACTIONS, disable: false } });
    vi.mocked(listManagedAgents).mockResolvedValue(collection("hired", [agent("osa_1", "商品比价"), ownArchived]));
    renderIntl(<AgentManagement />);
    await screen.findByText("商品比价");
    await chooseFilter("status", "用不了");
    expect(rowOf("我的旧助手").textContent).toContain("你把它归档了，取消归档前都用不了");
    expect(within(rowOf("我的旧助手")).getByRole("link", { name: "管理 我的旧助手" })).toBeTruthy();
    expect(rowOf("我的旧助手").textContent).toContain("我");
  });

  it("unhires the selected hired Agents after one confirmation that names them", async () => {
    window.history.replaceState({}, "", "/agents/manage/hired/");
    vi.mocked(listManagedAgents).mockResolvedValue(collection("hired", [agent("osa_1", "商品比价", { relationship: "team" }), agent("osa_2", "门店周报", { relationship: "team" })]));
    vi.mocked(getAgentUnhireImpact).mockImplementation(async (agentId) => ({ ...IMPACT, active_count: agentId === "osa_2" ? 2 : 0 }));
    vi.mocked(unhireAgent).mockResolvedValue({ ...MUTATION, assignment: { status: "removed", source: "user_hired", row_version: 2 } } as never);
    renderIntl(<AgentManagement />);
    await screen.findByText("商品比价");
    fireEvent.click(screen.getByRole("checkbox", { name: "选择筛选出的全部智能体" }));
    fireEvent.click(screen.getByRole("button", { name: "解聘…" }));
    const dialog = await screen.findByRole("dialog", { name: "解聘 2 个智能体？" });
    expect(dialog.textContent).toContain("2 个启用中的定时任务引用了它们，解聘时会先暂停这些任务。");
    expect(unhireAgent).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "暂停任务并解聘" }));
    await waitFor(() => expect(unhireAgent).toHaveBeenCalledTimes(2));
    expect(unhireAgent).toHaveBeenCalledWith("osa_1", expect.objectContaining({ active_count: 0 }), undefined);
    expect(unhireAgent).toHaveBeenCalledWith("osa_2", expect.objectContaining({ active_count: 2 }), "pause");
  });

  it("keeps unhire confirmation in the hired row menu", async () => {
    window.history.replaceState({}, "", "/agents/manage/");
    vi.mocked(listManagedAgents).mockResolvedValue(collection("hired", [agent("osa_1", "商品比价")]));
    vi.mocked(getAgentUnhireImpact).mockResolvedValue(IMPACT);
    renderIntl(<AgentManagement />);

    await chooseRowAction("商品比价 的更多操作", /^解聘/, { danger: true });
    expect(await screen.findByRole("dialog", { name: /解聘 商品比价/ })).toBeTruthy();
  });

  it("shows whether each shared Agent is hired, hires from the row and in bulk", async () => {
    window.history.replaceState({}, "", "/agents/manage/shared/");
    const notHired = (agentId: string, name: string) => agent(agentId, name, {
      relationship: "team",
      assignment: { status: "not_hired", source: null, row_version: null },
      availability: { discoverable: true, hireable: true, runnable: false, reasons: [], public_reason: "not_hired" },
      actions: { ...ACTIONS, hire: true, disable: false, unhire: false, manage: false },
    });
    vi.mocked(listManagedAgents).mockResolvedValue(collection("shared", [notHired("osa_s", "财务分析"), notHired("osa_t", "合同审查"), agent("osa_h", "门店周报", { relationship: "team" })]));
    vi.mocked(hireAgent).mockResolvedValue({ ...MUTATION, assignment: { status: "active", source: "user_hired", row_version: 1 }, runnable: true, public_reason: null });
    renderIntl(<AgentManagement />);

    await screen.findByText("财务分析");
    expect(within(rowOf("财务分析")).getByRole("link", { name: /^财务分析/ }).getAttribute("href")).toContain("/agents/detail/?id=osa_s");
    expect(rowOf("财务分析").textContent).toContain("还没聘用");
    expect(rowOf("门店周报").textContent).toContain("已聘用");
    fireEvent.click(screen.getByRole("button", { name: "聘用 财务分析" }));
    await waitFor(() => expect(hireAgent).toHaveBeenCalledWith("osa_s"));

    await chooseFilter("hired", "还没聘用");
    expect(screen.queryByText("门店周报")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "选择筛选出的全部智能体" }));
    vi.mocked(hireAgent).mockClear();
    fireEvent.click(within(screen.getByRole("group", { name: "批量操作所选智能体" })).getByRole("button", { name: "聘用" }));
    await waitFor(() => expect(hireAgent).toHaveBeenCalledTimes(2));
  });

  it("lists archived Agents with their last version and 查看版本与恢复, without selection", async () => {
    window.history.replaceState({}, "", "/agents/manage/archived/");
    const archived: AgentArchivedItem = {
      kind: "agent_archived_management_item", schema_version: 1, agent_id: "osa_old", name: "old", display_name: "Dogfood 发布链路",
      summary: "", status: "disabled", lifecycle_state: "archived", aggregate_row_version: 1, live_release_id: "arl_1",
      release_sequence: 3, has_pending_candidate: false, archived_at: "2026-11-26T00:00:00Z", updated_at: "2026-11-26T00:00:00Z",
      actions: { restore: true, view_history: true },
    };
    vi.mocked(listManagedAgents).mockResolvedValue(collection("archived", [archived]));
    renderIntl(<AgentManagement />);
    const table = await screen.findByRole("table", { name: "已归档的智能体" });
    expect(within(table).queryByRole("checkbox")).toBeNull();
    expect(rowOf("Dogfood 发布链路").textContent).toContain("v3");
    expect(within(table).getByRole("link", { name: "查看版本与恢复 Dogfood 发布链路" }).getAttribute("href")).toContain("/agents/manage/?agent_id=osa_old");
  });

  it("keeps the approval queue on 团队审批 and lists the team's Agents with 团队默认 in ⋯", async () => {
    window.history.replaceState({}, "", "/agents/manage/governance/");
    const teamDefault = agent("osa_1", "商品比价", { team_default: { enabled: true, policy_version: 1, row_version: 1 }, actions: { ...ACTIONS, manage_team_default: true } });
    vi.mocked(listManagedAgents).mockResolvedValue(collection("team", [teamDefault, agent("osa_2", "门店周报", { relationship: "team", actions: { ...ACTIONS, manage: false } })]));
    vi.mocked(listAgentReleaseInbox).mockResolvedValue({
      kind: "agent_release_inbox", schema_version: 1, count: 1,
      items: [{
        kind: "agent_release_inbox_item", schema_version: 1, candidate_id: "arc_1", candidate_hash: "h", candidate_row_version: 1,
        agent_id: "osa_1", display_name: "商品比价", owner_user_id: "usr_1", change_kind: "authored",
        audience: { mode: "custom", user_count: 1, group_count: 0 }, risk: { level: "low" }, safety: {},
        submitted_at: "2026-11-24T09:47:00Z", detail_url: "/agents/manage/?release_candidate=arc_1",
      }],
    } as never);
    vi.mocked(previewAgentTeamDefault).mockResolvedValue({ kind: "agent_team_default_preview", schema_version: 1, action: "remove", affected_count: 3, opted_out_count: 0 } as never);
    renderIntl(<AgentManagement />);

    const queue = await screen.findByRole("link", { name: /商品比价.*开始审批/ });
    expect(queue.closest(".am-release-inbox-list")?.getAttribute("data-layout")).toBe("v2");
    expect(screen.getByRole("link", { name: /团队审批/ }).getAttribute("aria-current")).toBe("page");
    const table = await screen.findByRole("table", { name: "团队里的智能体" });
    expect(within(table).queryByRole("checkbox")).toBeNull();
    expect(rowOf("商品比价").textContent).toContain("是 · 新成员自动聘用");
    expect(within(rowOf("商品比价")).getByRole("link", { name: "配置与分享 商品比价" })).toBeTruthy();
    await chooseFilter("teamDefault", "否");
    expect(screen.queryByText("是 · 新成员自动聘用")).toBeNull();
    await chooseFilter("teamDefault", "全部");
    await chooseRowAction("商品比价 的更多操作", "取消团队默认…");
    expect(await screen.findByRole("dialog", { name: /商品比价/ })).toBeTruthy();
    expect(previewAgentTeamDefault).toHaveBeenCalledWith("osa_1", "remove");
  });
});
