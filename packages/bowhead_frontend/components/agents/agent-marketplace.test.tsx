import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { hireAgent, listAgentCatalog } from "@/lib/agents-api";
import { AgentMarketplace } from "./agent-marketplace";

const push = vi.fn();
const replace = vi.fn();
const appRouter = { push, replace };
vi.mock("@/lib/use-app-router", () => ({
  useAppRouter: () => appRouter,
}));
vi.mock("@/lib/agents-api", () => ({
  listAgentCatalog: vi.fn(),
  hireAgent: vi.fn(),
}));

const ITEM = {
  kind: "agent_catalog_item" as const,
  schema_version: 1 as const,
  agent_id: "osa_1",
  display_name: "Finance Partner",
  summary: "Explains monthly performance and highlights exceptions.",
  source: { kind: "team" as const, owner_label: "Avery", owner_user_id: null },
  facets: { domains: ["general"], jobs: ["analysis"], outputs: [] },
  capabilities: [{ id: "cap_data_query", label_key: "cap_data_query", label: "查询与分析数据", category: "data", verification_status: "derived_unverified" as const }],
  risk: { level: "low", reasons: [] },
  safety: { status: "pass", checked_subject: "legacy_row", reasons: [] },
  assignment: { status: "not_hired" as const, source: null, row_version: null },
  team_default: { enabled: false, policy_version: null, row_version: null },
  availability: { discoverable: true, hireable: true, runnable: false, reasons: ["not_hired"] },
  actions: {
    view_detail: true,
    hire: true,
    enable: false,
    disable: false,
    unhire: false,
    manage: false,
    manage_team_default: false,
    create: true,
  },
  action_reasons: {},
  relationship: "team",
  updated_label: { kind: "saved_at", at: "2026-08-30T00:00:00Z" },
  manager_url: null,
};

const SYSTEM_ITEM = {
  ...ITEM,
  agent_id: "system:coach",
  display_name: "Coach",
  summary: "Builds and improves Agents.",
  source: { kind: "system" as const, owner_label: null, owner_user_id: null },
  risk: { level: "managed", reasons: [] },
  assignment: { status: "system_required" as const, source: "system", row_version: null },
  availability: { discoverable: true, hireable: false, runnable: true, reasons: [] },
  actions: { ...ITEM.actions, hire: false },
};

const REPORT_CAPABILITY = {
  id: "cap_report",
  label_key: "cap_report",
  label: "撰写报告",
  category: "output",
  verification_status: "derived_unverified" as const,
};

function result(
  items = [ITEM],
  nextCursor: string | null = null,
  options?: {
    totalCount?: number;
    featured?: Array<typeof ITEM>;
    facets?: Array<(typeof ITEM.capabilities)[number] & { count: number }>;
    domains?: Array<{ id: string; count: number }>;
    jobs?: Array<{ id: string; count: number }>;
    teamTags?: Array<{ id: string; label: string; count: number }>;
  },
) {
  return {
    kind: "agent_catalog_collection" as const,
    schema_version: 1 as const,
    items,
    collections: [{
      id: "recently_updated",
      label_key: "collection_recently_updated",
      agent_ids: (options?.featured ?? items).map((item) => item.agent_id),
      items: options?.featured ?? items,
    }],
    total_count: options?.totalCount ?? items.length,
    facets: {
      capabilities: options?.facets ?? ITEM.capabilities.map((entry) => ({ ...entry, count: items.length })),
      domains: options?.domains,
      jobs: options?.jobs,
      team_tags: options?.teamTags,
    },
    actions: { create: true },
    next_cursor: nextCursor,
  };
}

describe("AgentMarketplace", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/agents/marketplace/");
    // Two capability values, so the filter dialog has a group that can narrow the list.
    vi.mocked(listAgentCatalog).mockResolvedValue(result([ITEM], null, {
      facets: [{ ...ITEM.capabilities[0], count: 1 }, { ...REPORT_CAPABILITY, count: 1 }],
    }));
    vi.mocked(hireAgent).mockResolvedValue({
      kind: "agent_assignment_mutation",
      schema_version: 1,
      assignment: { status: "active", source: "user_hired", row_version: 1 },
      runnable: true,
      public_reason: null,
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("renders capability language without leaking raw tool refs", async () => {
    renderIntl(<AgentMarketplace />);

    expect((await screen.findAllByRole("heading", { name: "Finance Partner" })).length).toBeGreaterThan(0);
    expect(screen.getAllByText("查询与分析数据").length).toBeGreaterThan(0);
    expect(screen.getAllByText("待验证").length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain("bi_query");
  });

  it("does not announce a false zero while the catalog is loading", () => {
    vi.mocked(listAgentCatalog).mockReturnValue(new Promise(() => {}));
    renderIntl(<AgentMarketplace />);

    expect(screen.getByText("正在读取可发现的智能体…")).toBeTruthy();
    expect(screen.queryByText("0 个可发现的智能体")).toBeNull();
  });

  it("aborts obsolete catalog reads immediately when filters change and on unmount", async () => {
    vi.mocked(listAgentCatalog).mockReturnValue(new Promise(() => {}));
    const rendered = renderIntl(<AgentMarketplace />);
    await waitFor(() => expect(listAgentCatalog).toHaveBeenCalledTimes(1));
    const previousSignal = vi.mocked(listAgentCatalog).mock.calls[0][0]!.signal!;
    fireEvent.change(screen.getByRole("textbox", { name: /^搜索智能体/ }), { target: { value: "finance" } });
    expect(previousSignal.aborted).toBe(true);
    await waitFor(() => expect(listAgentCatalog).toHaveBeenCalledTimes(2));
    const currentSignal = vi.mocked(listAgentCatalog).mock.calls[1][0]!.signal!;
    expect(currentSignal.aborted).toBe(false);
    rendered.unmount();
    expect(currentSignal.aborted).toBe(true);
  });

  it("keeps the current catalog visible while a new filter is loading", async () => {
    let finishFilter: ((value: ReturnType<typeof result>) => void) | undefined;
    vi.mocked(listAgentCatalog)
      .mockResolvedValueOnce(result())
      .mockReturnValueOnce(new Promise((resolve) => {
        finishFilter = resolve;
      }));
    renderIntl(<AgentMarketplace />);

    expect((await screen.findAllByRole("heading", { name: "Finance Partner" })).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByRole("textbox", { name: /^搜索智能体/ }), { target: { value: "finance" } });
    await waitFor(() => expect(listAgentCatalog).toHaveBeenCalledTimes(2));

    expect(screen.getAllByRole("heading", { name: "Finance Partner" }).length).toBeGreaterThan(0);
    expect(screen.getByText("当前 1 个，正在更新…")).toBeTruthy();

    await act(async () => {
      finishFilter?.(result([]));
    });
    expect(await screen.findByRole("heading", { name: "没有匹配的智能体" })).toBeTruthy();
  });

  it("tells a member why a hired Agent cannot run, and adds nothing to cards that only need hiring", async () => {
    const blocked = {
      ...ITEM,
      agent_id: "osa_blocked",
      display_name: "Eddy",
      assignment: { status: "active" as const, source: "user_hired", row_version: 1 },
      availability: { discoverable: true, hireable: false, runnable: false, reasons: [], public_reason: "agent_needs_owner_fix" },
      actions: { ...ITEM.actions, hire: false },
    };
    vi.mocked(listAgentCatalog).mockResolvedValue(result([ITEM, blocked] as never));
    renderIntl(<AgentMarketplace />);

    expect(await screen.findByText("需要所有者处理")).toBeTruthy();
    expect(screen.getByText("请联系所有者 Avery 或团队管理员检查")).toBeTruthy();
    expect(screen.getAllByText("当前不可用")).toHaveLength(1);
    expect(screen.queryByText("需要聘用")).toBeNull();
  });

  it("tells a member who cannot hire an Agent yet that its owner has to settle it", async () => {
    const pending = {
      ...ITEM,
      agent_id: "osa_pending",
      display_name: "Eddy",
      assignment: { status: "not_hired" as const, source: null, row_version: null },
      availability: { discoverable: true, hireable: false, runnable: false, reasons: [], public_reason: "agent_needs_owner_fix" },
      actions: { ...ITEM.actions, hire: false },
    };
    vi.mocked(listAgentCatalog).mockResolvedValue(result([pending] as never));
    renderIntl(<AgentMarketplace />);

    expect(await screen.findByText("需要所有者处理")).toBeTruthy();
    expect(screen.getByText("请联系所有者 Avery 或团队管理员检查")).toBeTruthy();
    expect(screen.getByText("当前不可用")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /聘用/ })).toBeNull();
  });

  it("does not put an 'unavailable' chip next to a Hire button", async () => {
    const hireable = {
      ...ITEM,
      agent_id: "osa_checking",
      availability: { discoverable: true, hireable: true, runnable: false, reasons: [], public_reason: "temporarily_unavailable" },
    };
    vi.mocked(listAgentCatalog).mockResolvedValue(result([hireable] as never));
    renderIntl(<AgentMarketplace />);

    expect(await screen.findByRole("button", { name: /聘用/ })).toBeTruthy();
    // The reason line may say it; the status chip must not sit beside the button.
    expect(document.querySelector(".am-status[data-reason]")).toBeNull();
  });

  it("keeps successful Hire state while revalidating", async () => {
    renderIntl(<AgentMarketplace />);
    fireEvent.click(await screen.findByRole("button", { name: "聘用" }));

    await waitFor(() => expect(hireAgent).toHaveBeenCalledWith("osa_1"));
    await waitFor(() => expect(listAgentCatalog).toHaveBeenCalledTimes(2));
    expect(screen.getByText("Finance Partner 已加入“我的智能体团队”并启用")).toBeTruthy();
    expect(screen.getByText(/这不会固定每次对话都使用它/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "管理已聘用智能体" })).toBeTruthy();
  });

  it("opens a complete filter dialog and applies its draft state", async () => {
    vi.mocked(listAgentCatalog).mockResolvedValue(result([ITEM, SYSTEM_ITEM] as never, null, {
      facets: [{ ...ITEM.capabilities[0], count: 2 }, { ...REPORT_CAPABILITY, count: 1 }],
    }));
    renderIntl(<AgentMarketplace />);
    await screen.findAllByRole("heading", { name: "Finance Partner" });
    const trigger = await screen.findByRole("button", { name: /^筛选/ });

    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "找到适合当前工作的智能体" });
    expect(within(dialog).getByRole("group", { name: "职责" })).toBeTruthy();
    expect(within(dialog).getByRole("radio", { name: "全部" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("radio", { name: "团队创建" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: /查询与分析数据/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "查看匹配智能体" }));

    await waitFor(() => expect(listAgentCatalog).toHaveBeenLastCalledWith(expect.objectContaining({
      source: "team",
      capability: "cap_data_query",
    })));
    expect(replace).toHaveBeenLastCalledWith("/agents/marketplace/?source=team&capability=cap_data_query", { scroll: false });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("closes the filter dialog with Escape and restores focus", async () => {
    renderIntl(<AgentMarketplace />);
    const trigger = await screen.findByRole("button", { name: /^筛选/ });
    fireEvent.click(trigger);
    expect(document.body.style.overflow).toBe("hidden");

    fireEvent.keyDown(screen.getByRole("button", { name: "关闭筛选" }), { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.style.overflow).toBe("");
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("keeps keyboard focus inside the filter dialog", async () => {
    renderIntl(<AgentMarketplace />);
    fireEvent.click(await screen.findByRole("button", { name: /^筛选/ }));
    const dialog = screen.getByRole("dialog", { name: "找到适合当前工作的智能体" });
    const buttons = within(dialog).getAllByRole("button");
    const first = buttons[0];
    const last = buttons[buttons.length - 1];

    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(first);

    first.focus();
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it("restores URL filters and sends them to the server before pagination", async () => {
    window.history.replaceState({}, "", "/agents/marketplace/?q=finance&source=team&capability=cap_data_query");
    renderIntl(<AgentMarketplace />);

    await waitFor(() => expect(listAgentCatalog).toHaveBeenCalledWith(expect.objectContaining({
      q: "finance",
      source: "team",
      capability: "cap_data_query",
      domain: "all",
      job: "all",
      tag: "all",
      cursor: undefined,
      limit: 48,
    })));
    // The URL already says this; re-replacing it would re-run navigation (and move focus) for nothing.
    expect(replace).not.toHaveBeenCalled();
  });

  it("does not replace an unchanged URL after mount", async () => {
    window.history.replaceState({}, "", "/agents/marketplace/");
    renderIntl(<AgentMarketplace />);
    await waitFor(() => expect(listAgentCatalog).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(replace).not.toHaveBeenCalled();
  });

  it("filters by category from the toolbar menu button (no native select, no inline chip strip)", async () => {
    vi.mocked(listAgentCatalog).mockResolvedValue(result([ITEM], null, { domains: [{ id: "finance", count: 1 }, { id: "general", count: 1 }] }));
    renderIntl(<AgentMarketplace />);

    await screen.findAllByRole("heading", { name: "Finance Partner" });
    expect(document.querySelector("select")).toBeNull();
    const category = screen.getByTestId("am-category-filter");
    expect(category.textContent).toBe("分类：全部");
    expect(category.hasAttribute("data-active")).toBe(false);
    fireEvent.click(category, { detail: 0 });
    const menu = await screen.findByTestId("am-category-filter-menu");
    expect(menu.getAttribute("role")).toBe("menu");
    expect(within(menu).getByRole("menuitemradio", { name: "全部" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: /^财务/ }));

    await waitFor(() => expect(listAgentCatalog).toHaveBeenLastCalledWith(expect.objectContaining({ domain: "finance" })));
    expect(screen.getByTestId("am-category-filter").getAttribute("data-active")).toBe("true");
  });

  it("gives each card one button: Hire is primary, a hired card's details link is secondary", async () => {
    const hired = { ...ITEM, agent_id: "osa_hired", display_name: "Hired Partner", assignment: { status: "active" as const, source: "user_hired", row_version: 1 }, actions: { ...ITEM.actions, hire: false } };
    vi.mocked(listAgentCatalog).mockResolvedValue(result([{ ...ITEM, actions: { ...ITEM.actions, hire: true } }, hired] as never));
    renderIntl(<AgentMarketplace />);

    const hire = await screen.findByRole("button", { name: "聘用" });
    expect(hire.className).toContain("settings-button--primary");
    // The visible 查看 is for the pointer: hidden from screen readers and out of the tab order, since the card's own
    // link already opens the details under the Agent's name.
    const details = screen.getAllByText("查看", { selector: "a" });
    expect(details).toHaveLength(1);
    expect(details[0].className).toContain("settings-button--secondary");
    expect(details[0].getAttribute("aria-hidden")).toBe("true");
    expect(details[0].getAttribute("tabindex")).toBe("-1");
    expect(screen.queryAllByRole("link", { name: "查看" })).toHaveLength(0);
    expect(screen.getByRole("link", { name: "查看 Hired Partner" })).toBeTruthy();
  });

  it("filters the catalog by work type and governed team tag in the dialog, and by business area only in the category menu", async () => {
    vi.mocked(listAgentCatalog).mockResolvedValue(result([ITEM], null, {
      domains: [{ id: "finance", count: 1 }, { id: "general", count: 1 }],
      jobs: [{ id: "analysis", count: 1 }, { id: "reporting", count: 1 }],
      teamTags: [{ id: "att_1", label: "Monthly close", count: 1 }, { id: "att_2", label: "Retail", count: 1 }],
    }));
    renderIntl(<AgentMarketplace />);

    await screen.findAllByRole("heading", { name: "Finance Partner" });
    expect(screen.getByTestId("am-category-filter")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /^筛选/ }));
    const dialog = screen.getByRole("dialog", { name: "找到适合当前工作的智能体" });
    expect(within(dialog).queryByRole("group", { name: "业务场景" })).toBeNull();
    expect(within(dialog).queryByText("业务场景")).toBeNull();
    fireEvent.click(within(within(dialog).getByRole("group", { name: "工作类型" })).getByRole("radio", { name: /^分析/ }));
    fireEvent.click(within(within(dialog).getByRole("group", { name: "团队标签" })).getByRole("radio", { name: /^Monthly close/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "查看匹配智能体" }));

    await waitFor(() => expect(listAgentCatalog).toHaveBeenLastCalledWith(expect.objectContaining({
      domain: "all",
      job: "analysis",
      tag: "att_1",
    })));
    expect(replace).toHaveBeenLastCalledWith("/agents/marketplace/?job=analysis&tag=att_1", { scroll: false });
  });

  it("hides filter groups and the category menu that have fewer than two values", async () => {
    vi.mocked(listAgentCatalog).mockResolvedValue(result([ITEM], null, {
      facets: [{ ...ITEM.capabilities[0], count: 1 }, { ...REPORT_CAPABILITY, count: 1 }],
      domains: [{ id: "general", count: 1 }],
      jobs: [{ id: "analysis", count: 1 }],
      teamTags: [{ id: "att_1", label: "Monthly close", count: 1 }],
    }));
    renderIntl(<AgentMarketplace />);

    await screen.findAllByRole("heading", { name: "Finance Partner" });
    expect(screen.queryByTestId("am-category-filter")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^筛选/ }));
    const dialog = screen.getByRole("dialog", { name: "找到适合当前工作的智能体" });
    // Only team Agents are listed, so the source cannot narrow anything either.
    expect(within(dialog).queryByRole("group", { name: "智能体来源" })).toBeNull();
    expect(within(dialog).queryByRole("group", { name: "工作类型" })).toBeNull();
    expect(within(dialog).queryByRole("group", { name: "团队标签" })).toBeNull();
    expect(within(dialog).getByRole("group", { name: "职责" })).toBeTruthy();
  });

  it("keeps a one-value group and the category menu while their filter is set, so it can be cleared", async () => {
    window.history.replaceState({}, "", "/agents/marketplace/?source=team&job=analysis&domain=general");
    vi.mocked(listAgentCatalog).mockResolvedValue(result([ITEM], null, {
      domains: [{ id: "general", count: 1 }],
      jobs: [{ id: "analysis", count: 1 }],
    }));
    renderIntl(<AgentMarketplace />);

    await screen.findAllByRole("heading", { name: "Finance Partner" });
    expect(screen.getByTestId("am-category-filter").getAttribute("data-active")).toBe("true");
    const trigger = screen.getByRole("button", { name: /^筛选/ });
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "找到适合当前工作的智能体" });
    expect(within(dialog).getByRole("group", { name: "智能体来源" })).toBeTruthy();
    expect(within(dialog).getByRole("group", { name: "工作类型" })).toBeTruthy();
    // One capability value and no active capability filter: that group stays hidden.
    expect(within(dialog).queryByRole("group", { name: "职责" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "清除筛选" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "查看匹配智能体" }));

    // The dialog clears its own filters; the business area stays with the category menu.
    await waitFor(() => expect(listAgentCatalog).toHaveBeenLastCalledWith(expect.objectContaining({
      source: "all",
      job: "all",
      domain: "general",
    })));
  });

  it("hides the filter button when no dialog group could narrow the results", async () => {
    vi.mocked(listAgentCatalog).mockResolvedValue(result([ITEM]));
    renderIntl(<AgentMarketplace />);

    await screen.findAllByRole("heading", { name: "Finance Partner" });
    expect(screen.queryByRole("button", { name: /^筛选/ })).toBeNull();
  });

  it("groups team-shared Agents before the built-ins, each with its count, and keeps built-in cards bare", async () => {
    const mediumRisk = { ...ITEM, agent_id: "osa_medium", display_name: "Report Writer", risk: { level: "medium", reasons: [] } };
    const highRisk = { ...ITEM, agent_id: "osa_high", display_name: "CRM Updater", risk: { level: "high", reasons: [] } };
    const unknownRisk = { ...ITEM, agent_id: "osa_unknown", display_name: "New Partner", risk: { level: "unknown", reasons: [] } };
    vi.mocked(listAgentCatalog).mockResolvedValue(result([SYSTEM_ITEM, ITEM, mediumRisk, highRisk, unknownRisk] as never, null, { featured: [] }));
    renderIntl(<AgentMarketplace />);

    const team = (await screen.findByRole("heading", { level: 2, name: "团队共享的" })).closest("section")!;
    const builtIn = screen.getByRole("heading", { level: 2, name: "Bowhead 内置" }).closest("section")!;
    // Team-made Agents come first.
    expect(team.compareDocumentPosition(builtIn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(team.querySelector(".am-catalog-group-count")?.textContent).toBe("4");
    expect(builtIn.querySelector(".am-catalog-group-count")?.textContent).toBe("1");
    expect(within(builtIn).getByText("已包含在你的工作方式里，主助手会在合适的时候请它们帮忙，不用聘用。")).toBeTruthy();
    expect(within(team).queryByText(/已包含在你的工作方式里/)).toBeNull();
    expect(within(team).getAllByRole("article")).toHaveLength(4);

    // A built-in card: still a link to its details, with no source line (the group heading says it), status pill,
    // risk line or footer.
    const coach = within(builtIn).getByRole("article");
    expect(within(coach).getByRole("link", { name: "查看 Coach" })).toBeTruthy();
    expect(coach.textContent).not.toContain("由 Bowhead 提供");
    expect(coach.querySelector(".am-status")).toBeNull();
    expect(coach.querySelector(".am-card-footer")).toBeNull();
    expect(coach.textContent).not.toContain("已包含");
    expect(coach.textContent).not.toContain("风险");
    expect(coach.textContent).not.toContain("系统管理");

    // Team cards: risk only for medium, high and unknown, as an effect sentence.
    const cardOf = (name: string) => within(team).getByRole("heading", { name }).closest("article")!;
    expect(cardOf("Finance Partner").querySelector(".am-risk")).toBeNull();
    expect(cardOf("Finance Partner").textContent).not.toContain("风险");
    expect(within(cardOf("Report Writer")).getByText("会生成或修改报告和文件")).toBeTruthy();
    expect(within(cardOf("CRM Updater")).getByText("会修改外部系统")).toBeTruthy();
    expect(within(cardOf("New Partner")).getByText("风险待确认")).toBeTruthy();
    expect(cardOf("Report Writer").querySelector(".am-risk-effect svg")).toBeTruthy();
    // The footer keeps Hire.
    expect(within(cardOf("Report Writer")).getByRole("button", { name: "聘用" })).toBeTruthy();
  });

  it("shows only the built-in group when no team Agent is listed, and groups search results too", async () => {
    vi.mocked(listAgentCatalog).mockImplementation(async (params) => (
      params?.q === "coach" ? result([SYSTEM_ITEM] as never, null, { featured: [] }) : result([ITEM, SYSTEM_ITEM] as never, null, { featured: [] })
    ));
    renderIntl(<AgentMarketplace />);

    expect(await screen.findByRole("heading", { level: 2, name: "团队共享的" })).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: /^搜索智能体/ }), { target: { value: "coach" } });

    await waitFor(() => expect(screen.queryByRole("heading", { level: 2, name: "团队共享的" })).toBeNull());
    expect(screen.getByRole("heading", { level: 2, name: "Bowhead 内置" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Coach" })).toBeTruthy();
  });

  it("lets a built-in that cannot run keep its reason chip", async () => {
    const blocked = {
      ...SYSTEM_ITEM,
      availability: { discoverable: true, hireable: false, runnable: false, reasons: [], public_reason: "temporarily_unavailable" },
    };
    vi.mocked(listAgentCatalog).mockResolvedValue(result([blocked] as never, null, { featured: [] }));
    renderIntl(<AgentMarketplace />);

    const coach = (await screen.findByRole("heading", { name: "Coach" })).closest("article")!;
    expect(coach.querySelector(".am-status[data-reason='temporarily_unavailable']")).toBeTruthy();
  });

  it("loads the next server cursor without replacing earlier Agents", async () => {
    const second = { ...ITEM, agent_id: "osa_2", display_name: "Sales Partner" };
    vi.mocked(listAgentCatalog)
      .mockResolvedValueOnce(result([ITEM], "cursor-2"))
      .mockResolvedValueOnce(result([second], null));
    renderIntl(<AgentMarketplace />);

    fireEvent.click(await screen.findByRole("button", { name: "加载更多智能体" }));
    expect((await screen.findAllByRole("heading", { name: "Sales Partner" })).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("heading", { name: "Finance Partner" }).length).toBeGreaterThan(0);
    expect(listAgentCatalog).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "cursor-2" }));
  });

  it("uses server totals, full capability facets, and the explicit recent collection", async () => {
    const recent = { ...ITEM, agent_id: "osa_recent", display_name: "Recently Updated" };
    const laterPageCapability = {
      id: "cap_report",
      label_key: "cap_report",
      label: "撰写报告",
      category: "output",
      verification_status: "derived_unverified" as const,
      count: 1,
    };
    vi.mocked(listAgentCatalog).mockResolvedValueOnce(result([ITEM], "cursor-2", {
      totalCount: 49,
      featured: [recent],
      facets: [{ ...ITEM.capabilities[0], count: 48 }, laterPageCapability],
    }));
    renderIntl(<AgentMarketplace />);

    expect(await screen.findByText("49 个可发现的智能体")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Recently Updated" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^筛选/ }));
    expect(within(screen.getByRole("dialog", { name: "找到适合当前工作的智能体" })).getByRole("radio", { name: /撰写报告/ })).toBeTruthy();
  });

  it("loads a catalog response from an older schema-v1 gateway during a rolling deploy", async () => {
    vi.mocked(listAgentCatalog).mockResolvedValueOnce({
      kind: "agent_catalog_collection",
      schema_version: 1,
      items: [{ ...ITEM, capabilities: [...ITEM.capabilities, REPORT_CAPABILITY] }],
      collections: [],
      actions: { create: true },
      next_cursor: null,
    });
    renderIntl(<AgentMarketplace />);

    expect((await screen.findAllByRole("heading", { name: "Finance Partner" })).length).toBeGreaterThan(0);
    expect(screen.getByText("1 个可发现的智能体")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^筛选/ }));
    expect(within(screen.getByRole("dialog", { name: "找到适合当前工作的智能体" })).getByRole("radio", { name: /查询与分析数据/ })).toBeTruthy();
    expect(screen.queryByText("智能体市场加载失败")).toBeNull();
  });

  it("applies the selected source and capability to an old schema-v1 response", async () => {
    window.history.replaceState({}, "", "/agents/marketplace/?source=team&capability=cap_data_query");
    const wrongSource = {
      ...ITEM,
      agent_id: "system:wrong",
      display_name: "Wrong source",
      source: { kind: "system" as const, owner_label: "Bowhead", owner_user_id: null },
    };
    const wrongCapability = {
      ...ITEM,
      agent_id: "osa_wrong",
      display_name: "Wrong capability",
      capabilities: [{ id: "cap_report", label_key: "cap_report", label: "撰写报告", category: "output" }],
    };
    vi.mocked(listAgentCatalog).mockResolvedValueOnce({
      kind: "agent_catalog_collection",
      schema_version: 1,
      items: [ITEM, wrongSource, wrongCapability],
      collections: [],
      actions: { create: true },
      next_cursor: null,
    });
    renderIntl(<AgentMarketplace />);

    expect((await screen.findAllByRole("heading", { name: "Finance Partner" })).length).toBeGreaterThan(0);
    expect(screen.queryByRole("heading", { name: "Wrong source" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Wrong capability" })).toBeNull();
    expect(screen.getByText("1 个可发现的智能体")).toBeTruthy();
  });

  it("does not merge a legacy response into a cursor-paginated new response", async () => {
    const duplicate = { ...ITEM, agent_id: "osa_wrong", display_name: "Wrong page" };
    vi.mocked(listAgentCatalog)
      .mockResolvedValueOnce(result([ITEM], "cursor-2", { totalCount: 49 }))
      .mockResolvedValueOnce({
        kind: "agent_catalog_collection",
        schema_version: 1,
        items: [ITEM, duplicate],
        collections: [],
        actions: { create: true },
        next_cursor: null,
      });
    renderIntl(<AgentMarketplace />);

    fireEvent.click(await screen.findByRole("button", { name: "加载更多智能体" }));
    expect(await screen.findByText("智能体市场加载失败")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Wrong page" })).toBeNull();
    expect(screen.getByText("49 个可发现的智能体")).toBeTruthy();
    expect(screen.getByRole("button", { name: "加载更多智能体" })).toBeTruthy();
  });

  it("does not misreport a failed catalog request as an empty result", async () => {
    vi.mocked(listAgentCatalog).mockRejectedValueOnce(new Error("network"));
    renderIntl(<AgentMarketplace />);

    expect(await screen.findByText("智能体市场加载失败")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "没有匹配的智能体" })).toBeNull();
  });

  it("uses client navigation while preserving real link hrefs", async () => {
    renderIntl(<AgentMarketplace />);

    const link = (await screen.findAllByRole("link", { name: "查看 Finance Partner" }))[0];
    expect(link.getAttribute("href")).toContain("/agents/detail/");
    fireEvent.click(link);
    expect(push).toHaveBeenCalledWith("/agents/detail/?id=osa_1");
  });

  it("revalidates a completed Hire against the latest filters", async () => {
    const sales = { ...ITEM, agent_id: "osa_2", display_name: "Sales Partner" };
    vi.mocked(listAgentCatalog).mockImplementation(async (params) => (
      params?.q === "sales" ? result([sales]) : result([ITEM])
    ));
    let completeHire: ((value: Awaited<ReturnType<typeof hireAgent>>) => void) | undefined;
    vi.mocked(hireAgent).mockReturnValue(new Promise((resolve) => {
      completeHire = resolve;
    }));
    renderIntl(<AgentMarketplace />);

    fireEvent.click(await screen.findByRole("button", { name: "聘用" }));
    fireEvent.change(screen.getByRole("textbox", { name: /搜索智能体/ }), {
      target: { value: "sales" },
    });
    await act(async () => {
      completeHire?.({
        kind: "agent_assignment_mutation",
        schema_version: 1,
        assignment: { status: "active", source: "user_hired", row_version: 1 },
        runnable: true,
        public_reason: null,
      });
    });

    expect((await screen.findAllByRole("heading", { name: "Sales Partner" })).length).toBeGreaterThan(0);
    await waitFor(() => expect(listAgentCatalog).toHaveBeenLastCalledWith(expect.objectContaining({
      q: "sales",
    })));
    expect(screen.queryByRole("heading", { name: "Finance Partner" })).toBeNull();
  });

  it("does not retain the previous filter results when a new filter fails", async () => {
    vi.mocked(listAgentCatalog).mockImplementation(async (params) => {
      if (params?.q === "sales") throw new Error("network");
      return result([ITEM]);
    });
    renderIntl(<AgentMarketplace />);

    expect((await screen.findAllByRole("heading", { name: "Finance Partner" })).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByRole("textbox", { name: /搜索智能体/ }), {
      target: { value: "sales" },
    });

    expect(await screen.findByText("智能体市场加载失败")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Finance Partner" })).toBeNull();
    expect(screen.queryByRole("button", { name: "加载更多智能体" })).toBeNull();
  });
});
