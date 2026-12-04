import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { hireAgent, listAgentCatalog, type AgentCatalogItem } from "@/lib/agents-api";
import { AgentMarketplace } from "./agent-marketplace";
import { MARKETPLACE_VIEW_STORAGE_KEY, recommendedFirst } from "./agent-marketplace-list";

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

const BASE = {
  kind: "agent_catalog_item" as const,
  schema_version: 1 as const,
  agent_id: "osa_finance",
  display_name: "Finance Partner",
  summary: "Explains monthly performance and highlights exceptions.",
  source: { kind: "team" as const, owner_label: "Avery", owner_user_id: null },
  facets: { domains: ["general"], jobs: ["analysis"], outputs: [], team_tags: [{ id: "att_retail", label: "Retail" }] },
  capabilities: [
    { id: "cap_data_query", label_key: "cap_data_query", label: "查询与分析数据", category: "data" },
    { id: "cap_report", label_key: "cap_report", label: "撰写报告", category: "output" },
    { id: "cap_visualize", label_key: "cap_visualize", label: "制作图表", category: "output" },
  ],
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

function agent(id: string, name: string, overrides: Record<string, unknown> = {}): AgentCatalogItem {
  return { ...BASE, agent_id: id, display_name: name, ...overrides } as unknown as AgentCatalogItem;
}

const HIREABLE = agent("osa_finance", "Finance Partner");
const HIRED = agent("osa_hired", "Hired Partner", {
  assignment: { status: "active", source: "user_hired", row_version: 1 },
  actions: { ...BASE.actions, hire: false },
  facets: { domains: [], jobs: [], outputs: [] },
});
const INCLUDED = agent("system:coach", "Coach", {
  source: { kind: "system", owner_label: null, owner_user_id: null },
  assignment: { status: "system_required", source: "system", row_version: null },
  risk: { level: "managed", reasons: [] },
  actions: { ...BASE.actions, hire: false },
  capabilities: [{ id: "cap_skill", label_key: "cap_skill", label: "Skills", category: "analysis" }],
  facets: { domains: [], jobs: [], outputs: [] },
});
const MEDIUM = agent("osa_writer", "Report Writer", {
  risk: { level: "medium", reasons: [] },
  facets: { domains: [], jobs: [], outputs: [] },
});

function catalog(items: AgentCatalogItem[], options: { recommended?: string[]; featured?: AgentCatalogItem[] } = {}) {
  return {
    kind: "agent_catalog_collection" as const,
    schema_version: 1 as const,
    items,
    collections: [
      { id: "recommended", label_key: "collection_recommended", agent_ids: options.recommended ?? [] },
      {
        id: "recently_updated",
        label_key: "collection_recently_updated",
        agent_ids: (options.featured ?? []).map((item) => item.agent_id),
        items: options.featured ?? [],
      },
    ],
    total_count: items.length,
    facets: { capabilities: [] },
    actions: { create: true },
    next_cursor: null,
  };
}

function mockPhone(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

const originalMatchMedia = window.matchMedia;

async function openList() {
  renderIntl(<AgentMarketplace />);
  const toggle = await screen.findByRole("radiogroup", { name: "显示方式" });
  fireEvent.click(within(toggle).getByRole("radio", { name: "列表" }));
  return screen.findByRole("table", { name: "全部智能体" });
}

describe("AgentMarketplace list view", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/agents/marketplace/");
    window.localStorage.clear();
    vi.mocked(listAgentCatalog).mockResolvedValue(catalog([HIREABLE, HIRED, INCLUDED]));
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
    window.localStorage.clear();
    Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: originalMatchMedia });
  });

  it("starts on the cards, switches to the list without refetching and remembers the choice", async () => {
    renderIntl(<AgentMarketplace />);
    expect((await screen.findAllByRole("heading", { name: "Finance Partner" })).length).toBeGreaterThan(0);
    const toggle = screen.getByRole("radiogroup", { name: "显示方式" });
    expect(within(toggle).getByRole("radio", { name: "平铺" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByRole("table")).toBeNull();
    await waitFor(() => expect(listAgentCatalog).toHaveBeenCalledTimes(1));

    fireEvent.click(within(toggle).getByRole("radio", { name: "列表" }));

    expect(screen.getByRole("table", { name: "全部智能体" })).toBeTruthy();
    expect(within(toggle).getByRole("radio", { name: "列表" }).getAttribute("aria-checked")).toBe("true");
    expect(window.localStorage.getItem(MARKETPLACE_VIEW_STORAGE_KEY)).toBe("list");
    expect(screen.getByText("3 个可发现的智能体")).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(listAgentCatalog).toHaveBeenCalledTimes(1);

    fireEvent.click(within(toggle).getByRole("radio", { name: "平铺" }));
    expect(screen.queryByRole("table")).toBeNull();
    expect(window.localStorage.getItem(MARKETPLACE_VIEW_STORAGE_KEY)).toBe("grid");
  });

  it("restores the remembered list view and ignores an unknown stored value", async () => {
    window.localStorage.setItem(MARKETPLACE_VIEW_STORAGE_KEY, "list");
    const first = renderIntl(<AgentMarketplace />);
    expect(await screen.findByRole("table", { name: "全部智能体" })).toBeTruthy();
    first.unmount();

    window.localStorage.setItem(MARKETPLACE_VIEW_STORAGE_KEY, "carousel");
    renderIntl(<AgentMarketplace />);
    expect((await screen.findAllByRole("heading", { name: "Finance Partner" })).length).toBeGreaterThan(0);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows one row per Agent with the design's columns and exactly one action", async () => {
    const table = await openList();
    const headers = within(table).getAllByRole("columnheader").map((cell) => cell.textContent);
    // No row is medium, high or unknown risk, so there is no risk column.
    expect(headers).toEqual(["智能体", "能做什么", "团队标签", "状态", "操作"]);

    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    const [finance, hired, coach] = rows;

    // Name and provider on one line; at most two capability chips, then +N.
    expect(within(finance).getByRole("link", { name: "Finance Partner" })).toBeTruthy();
    expect(finance.textContent).toContain("由 Avery 创建");
    expect(within(finance).getByText("查询与分析数据")).toBeTruthy();
    expect(within(finance).getByText("撰写报告")).toBeTruthy();
    expect(within(finance).queryByText("制作图表")).toBeNull();
    expect(within(finance).getByText("+1")).toBeTruthy();
    expect(within(finance).getByText("Retail")).toBeTruthy();
    expect(finance.textContent).not.toContain("低");

    // A hireable Agent: Hire is the only control besides the name, and it is secondary.
    const hire = within(finance).getByRole("button", { name: "聘用 Finance Partner" });
    expect(hire.className).toContain("settings-button--secondary");
    expect(within(finance).getAllByRole("button")).toHaveLength(1);
    expect(within(finance).queryByRole("link", { name: "查看 Finance Partner" })).toBeNull();

    // Not hireable: one View link, and the card's status wording.
    expect(within(hired).queryByRole("button")).toBeNull();
    // The visible 查看 is for the pointer; the row itself opens the details under "查看 Hired Partner".
    const view = within(hired).getByText("查看", { selector: "a" });
    expect(view.className).toContain("settings-button--secondary");
    expect(view.getAttribute("aria-hidden")).toBe("true");
    expect(view.getAttribute("tabindex")).toBe("-1");
    expect(within(hired).getByText("已聘用")).toBeTruthy();
    expect(within(hired).getByText("—")).toBeTruthy();
    // A built-in row: no 已包含 status and no risk.
    expect(coach.textContent).not.toContain("已包含");
    expect(coach.textContent).not.toContain("系统管理");
    expect(coach.querySelector(".am-status")).toBeNull();
    expect(coach.textContent).toContain("由 Bowhead 提供");

    expect(table.querySelector(".settings-button--primary")).toBeNull();
  });

  it("shows the risk column only when some row is medium, high or unknown, with the effect sentence", async () => {
    vi.mocked(listAgentCatalog).mockResolvedValue(catalog([HIREABLE, INCLUDED, MEDIUM]));
    const table = await openList();
    const headers = within(table).getAllByRole("columnheader").map((cell) => cell.textContent);
    expect(headers).toEqual(["智能体", "能做什么", "团队标签", "风险", "状态", "操作"]);

    const [finance, coach, writer] = within(table).getAllByRole("row").slice(1);
    const riskCell = (row: HTMLElement) => row.querySelectorAll("td")[3];
    expect(riskCell(writer).textContent).toBe("会生成或修改报告和文件");
    expect(riskCell(finance).textContent).toBe("");
    expect(riskCell(coach).textContent).toBe("");
  });

  it("shows the team-tag column only when some row has tags", async () => {
    vi.mocked(listAgentCatalog).mockResolvedValue(catalog([HIRED, INCLUDED]));
    const table = await openList();
    const headers = within(table).getAllByRole("columnheader").map((cell) => cell.textContent);
    expect(headers).toEqual(["智能体", "能做什么", "状态", "操作"]);
    expect(table.querySelectorAll("col")).toHaveLength(4);
  });

  it("opens the detail page from the row or the name, and Hire does not open it", async () => {
    const table = await openList();
    const finance = within(table).getAllByRole("row")[1];

    fireEvent.click(within(finance).getByText("Retail"));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenLastCalledWith("/agents/detail/?id=osa_finance");

    push.mockClear();
    fireEvent.click(within(finance).getByRole("link", { name: "Finance Partner" }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenLastCalledWith("/agents/detail/?id=osa_finance");

    push.mockClear();
    fireEvent.click(within(finance).getByRole("button", { name: "聘用 Finance Partner" }));
    await waitFor(() => expect(hireAgent).toHaveBeenCalledWith("osa_finance"));
    expect(push).not.toHaveBeenCalled();
  });

  it("puts recommended Agents first and shows no 编辑推荐 strip in the list", async () => {
    const featured = agent("osa_recent", "Recently Updated");
    vi.mocked(listAgentCatalog).mockResolvedValue(catalog([HIREABLE, HIRED, INCLUDED], {
      recommended: ["system:coach", "osa_hired", "osa_not_loaded"],
      featured: [featured],
    }));
    renderIntl(<AgentMarketplace />);

    // Tiles keep the featured strip and the catalog order.
    expect(await screen.findByRole("heading", { name: "最近更新的团队智能体" })).toBeTruthy();
    expect(screen.getByText("来自你的团队")).toBeTruthy();

    fireEvent.click(within(screen.getByRole("radiogroup", { name: "显示方式" })).getByRole("radio", { name: "列表" }));
    const table = screen.getByRole("table", { name: "全部智能体" });

    expect(screen.queryByRole("heading", { name: "最近更新的团队智能体" })).toBeNull();
    expect(screen.queryByText("来自你的团队")).toBeNull();
    expect(screen.queryByRole("heading", { name: "全部智能体" })).toBeNull();
    const names = within(table).getAllByRole("row").slice(1)
      .map((row) => row.querySelector(".am-market-list-name")?.textContent);
    expect(names).toEqual(["Coach", "Hired Partner", "Finance Partner"]);
  });

  it("uses list rows on phones, hides the switch, and keeps the row open and Hire apart", async () => {
    mockPhone(true);
    window.localStorage.setItem(MARKETPLACE_VIEW_STORAGE_KEY, "list");
    vi.mocked(listAgentCatalog).mockResolvedValue(catalog([HIREABLE, HIRED, INCLUDED, MEDIUM]));
    renderIntl(<AgentMarketplace />);

    const list = await screen.findByRole("list", { name: "全部智能体" });
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "显示方式" })).toBeNull();
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(4);
    expect(within(rows[1]).getByText("已聘用")).toBeTruthy();
    // Risk meta only for medium, high and unknown team Agents, as the effect sentence.
    expect(rows[0].textContent).not.toContain("风险");
    expect(rows[2].textContent).not.toContain("风险");
    expect(rows[2].textContent).not.toContain("系统管理");
    expect(rows[3].textContent).toContain("会生成或修改报告和文件");

    fireEvent.click(within(rows[0]).getByRole("button", { name: "查看 Finance Partner" }));
    expect(push).toHaveBeenCalledWith("/agents/detail/?id=osa_finance");

    push.mockClear();
    fireEvent.click(within(rows[0]).getByRole("button", { name: "聘用 Finance Partner" }));
    await waitFor(() => expect(hireAgent).toHaveBeenCalledWith("osa_finance"));
    expect(push).not.toHaveBeenCalled();
  });

  it("keeps the cards on phones when the cards were chosen", async () => {
    mockPhone(true);
    renderIntl(<AgentMarketplace />);

    expect((await screen.findAllByRole("heading", { name: "Finance Partner" })).length).toBeGreaterThan(0);
    expect(screen.queryByRole("list", { name: "全部智能体" })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "显示方式" })).toBeNull();
  });
});

describe("recommendedFirst", () => {
  it("orders recommended ids first, then the rest in catalog order, each Agent once", () => {
    const a = agent("a", "A");
    const b = agent("b", "B");
    const c = agent("c", "C");
    const d = agent("d", "D");
    expect(recommendedFirst([a, b, c, d, b], ["c", "missing", "a", "c"]).map((item) => item.agent_id)).toEqual(["c", "a", "b", "d"]);
    expect(recommendedFirst([a, b], []).map((item) => item.agent_id)).toEqual(["a", "b"]);
  });
});
