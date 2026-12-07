import { cleanup, render, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { toolDisplay } from "@/lib/tool-display";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { ApiError } from "@/lib/api-client";
import { forkAgent, getAgentCapabilityReport, getAgentDetail, hireAgent, previewAgentFork } from "@/lib/agents-api";
import { AgentDetail } from "./agent-detail";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const directUse = vi.hoisted(() => ({ enabled: false, handoff: vi.fn() }));
vi.mock("@/lib/auth/auth-session-context", () => ({ useOptionalAuthSession: () => ({ me: { capabilities: { composer: { agent_start_use: directUse.enabled } } } }) }));
vi.mock("@/lib/composer-handoff", () => ({ handoffAgentToNewChat: (...args: unknown[]) => directUse.handoff(...args) }));
vi.mock("@/lib/use-app-router", () => ({
  useAppRouter: () => navigation,
}));
vi.mock("@/lib/agents-api", () => ({
  forkAgent: vi.fn(),
  getAgentCapabilityReport: vi.fn(),
  getAgentDetail: vi.fn(),
  hireAgent: vi.fn(),
  previewAgentFork: vi.fn(),
  setAgentPersonalStatus: vi.fn(),
}));

const ITEM = {
  kind: "agent_consumer_detail" as const,
  schema_version: 1 as const,
  agent_id: "osa_1",
  display_name: "Finance Partner",
  summary: "Explains monthly performance.",
  source: { kind: "team" as const, owner_label: "Avery", owner_user_id: null },
  facets: { domains: ["finance"], jobs: ["analysis"], outputs: [] },
  capabilities: [{ id: "cap_data_query", label_key: "cap_data_query", label: "Query data", category: "data" }],
  risk: { level: "low", reasons: [] },
  safety: { status: "pass", checked_subject: "legacy_row", reasons: [] },
  listing_safety: {
    effective_status: "pass",
    deterministic_status: "pass",
    semantic_status: "not_run",
    listing_hash: "sha256:abc",
    reasons: [],
  },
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
    create: false,
  },
  action_reasons: {},
  relationship: "team",
  updated_label: { kind: "saved_at", at: "2026-08-30T00:00:00Z" },
  manager_url: null,
};

const CAPABILITY_REPORT = {
  kind: "agent_capability_report" as const,
  schema_version: 2 as const,
  compiler_version: "agent-capability-drift-v1",
  locale: "zh-CN",
  agent: { id: "osa_1", source_kind: "team" as const, source_version: "legacy-row:1", runtime_profile: "marketplace" as const },
  verification_status: "derived_unverified" as const,
  capabilities: [{
    id: "cap_data_query",
    definition_version: 1,
    compatibility_major: 1,
    definition_status: "active",
    definition: { lifecycle: "active" as const, version: 1 },
    category: "data",
    listing_revision: 1,
    name: "查询与分析数据",
    description: "查询获授权的业务数据，并返回带可追溯上下文的结构化数据集。",
    task_examples: ["比较本季度和上季度的收入。"],
    parameters_schema: { type: "object" },
    inputs: [{ contract: "dataset.request.v1", required: true }],
    outputs: [{ contract: "dataset.v1", required: true }],
    implementation_evidence: {
      status: "shadow" as const,
      reviewed_at: null,
      evidence_level: "derived_unverified" as const,
    },
    readiness: {
      state: "unavailable" as const,
      checked_at: "2026-09-07T10:00:00Z",
      reason_codes: ["not_hired"],
    },
    verification_status: "derived_unverified" as const,
    availability: "degraded" as const,
    evidence_reasons: ["legacy_dependency_match"],
  }],
  legacy_direct_dependencies: { status: "derived_unverified" as const, tool_count: 1, skill_count: 0 },
  drift: {
    status: "legacy_unverified" as const,
    listing_vs_manifest: { status: "aligned" as const, listing_without_evidence: [], dependency_without_listing: [] },
    capability_vs_dependency: { status: "aligned" as const, reason_codes: [] },
    prompt_duplication: { status: "clear" as const, reason_codes: [] },
    implicit_team_tool_overlay: { status: "clear" as const, reason_codes: [] },
    unverified_outputs: { status: "clear" as const, formats: [] },
  },
};

/** The page's one collapsed Technical details section, found by its audience note. */
function technicalDetails(): HTMLDetailsElement {
  return screen.getByText("给管理员和创建者").closest("details") as HTMLDetailsElement;
}

function trustPanel(): HTMLElement {
  return screen.getByRole("heading", { name: "信任与权限" }).closest("aside") as HTMLElement;
}

function trustRow(label: string): HTMLElement {
  return within(trustPanel()).getByText(label).closest("div") as HTMLElement;
}

function trustLabels(): Array<string | null | undefined> {
  return Array.from(trustPanel().querySelectorAll("dl > div")).map((row) => row.querySelector("dt")?.textContent);
}

const BUILT_IN = {
  ...ITEM,
  source: { kind: "system" as const, owner_label: "Bowhead", owner_user_id: null },
  risk: { level: "managed", reasons: [] },
  assignment: { status: "system_required" as const, source: "system", row_version: null },
  availability: { discoverable: true, hireable: false, runnable: true, reasons: [] },
  actions: { ...ITEM.actions, hire: false },
  quality_evidence: { kind: "agent_quality_evidence" as const, schema_version: 1 as const, status: "missing", suites: [] },
};

describe("AgentDetail", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/agents/detail/?id=osa_1");
    vi.mocked(getAgentDetail).mockResolvedValue(ITEM);
    vi.mocked(getAgentCapabilityReport).mockResolvedValue(CAPABILITY_REPORT);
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
    directUse.enabled = false;
  });

  it.each([
    [404, "找不到这个智能体，或你已没有查看权限"],
    [403, "你当前没有查看这个智能体的权限。"],
    [500, "暂时无法加载这个智能体，请稍后重试。"],
  ])("distinguishes HTTP %s from an empty or revoked detail", async (status, expected) => {
    vi.mocked(getAgentDetail).mockRejectedValueOnce(new ApiError(status, "raw"));
    renderIntl(<AgentDetail />);

    expect(await screen.findByRole("heading", { name: expected })).toBeTruthy();
    if (status === 500) expect(screen.getByRole("button", { name: "重试" })).toBeTruthy();
  });

  it("keeps the successful Hire mutation if detail revalidation fails", async () => {
    vi.mocked(getAgentDetail)
      .mockResolvedValueOnce(ITEM)
      .mockRejectedValueOnce(new Error("network"));
    renderIntl(<AgentDetail />);

    fireEvent.click(await screen.findByRole("button", { name: "聘用这个智能体" }));
    await waitFor(() => expect(getAgentDetail).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: "为我关闭" })).toBeTruthy();
    expect(screen.getByText(/操作已成功，但最新状态暂时无法刷新/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Finance Partner" })).toBeTruthy();
    expect(screen.getByText("已聘用，可以在对话里用。")).toBeTruthy();
    expect(screen.queryByText("聘用后才能在对话里用。")).toBeNull();
    expect(screen.getByRole("link", { name: "管理已聘用智能体" })).toBeTruthy();
  });

  it("explains a known capability with concrete inputs, outputs, and limits", async () => {
    renderIntl(<AgentDetail />);

    expect(await screen.findByText(/查询获授权的业务数据/)).toBeTruthy();
    // The verification log is folded into Technical details, never on the capability row itself.
    const details = technicalDetails();
    expect(within(details).getByText("能力定义已登记，实现证据仍待复核")).toBeTruthy();
    expect(within(details).getByText("当前对你不可用")).toBeTruthy();
    // 116 dogfood 1.5.25: contract identifiers are not part of the reader's view; they sit behind "Technical details".
    // The shared Disclosure: a native details, closed until the reader opens it.
    expect(details.open).toBe(false);
    details.open = true;
    const panel = details.querySelector<HTMLElement>(".am-capability-details-panel")!;
    expect(within(panel).getByText("dataset.request.v1").tagName).toBe("CODE");
    expect(within(panel).getByText("dataset.v1")).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "复制 dataset.request.v1" })).toBeTruthy();
    expect(within(panel).getByText("能力定义生效 · v1")).toBeTruthy();
    expect(within(panel).getByText("实现复核中")).toBeTruthy();
    expect(document.body.textContent).not.toContain("shadow");
    expect(getAgentCapabilityReport).toHaveBeenCalledWith("osa_1", "zh-CN");
    expect(screen.queryByText(/这个智能体可以查询与分析数据/)).toBeNull();
  });

  it("lists the Plugins and Tools the Agent uses with reasons the viewer cannot use them", async () => {
    vi.mocked(getAgentDetail).mockResolvedValue({
      ...ITEM,
      resources: {
        plugins: [
          {
            kind: "builtin",
            id: "builtin:data-analysis",
            name: "data-analysis",
            listing: { "zh-CN": { name: "数据分析", description: "" } },
            version: 1,
            tools: ["bi_query"],
            unavailable_reason: null,
          },
        ],
        tools: [{ ref: "web_search", unavailable_reason: "disabled_by_team" }],
      },
    });
    renderIntl(<AgentDetail />);
    expect(await screen.findByRole("heading", { name: "用到的插件和工具" })).toBeTruthy();
    expect(screen.getByText("数据分析")).toBeTruthy();
    expect(screen.getByText("插件 · v1")).toBeTruthy();
    expect(screen.getByText("团队已关闭")).toBeTruthy();
  });

  it("does not call an owner's existing assignment a deliberate hire", async () => {
    vi.mocked(getAgentDetail).mockResolvedValueOnce({
      ...ITEM,
      relationship: "owned",
      assignment: { status: "active", source: "user_hired", row_version: 1 },
    } as never);
    renderIntl(<AgentDetail />);

    expect(await screen.findByText("已加入我的列表")).toBeTruthy();
    expect(screen.queryByText("你主动聘用")).toBeNull();
  });

  it("starts a new chat with the selected Agent when exact references are available", async () => {
    directUse.enabled = true;
    vi.mocked(getAgentDetail).mockResolvedValueOnce({
      ...ITEM,
      assignment: { status: "active", source: "user_hired", row_version: 1 },
      availability: { discoverable: true, hireable: false, runnable: true, reasons: [] },
    } as never);
    renderIntl(<AgentDetail />);

    fireEvent.click(await screen.findByRole("button", { name: "开始使用" }));
    expect(directUse.handoff).toHaveBeenCalledWith({ agentId: "osa_1", label: "Finance Partner" });
  });

  it("replaces the enabled panel with the one reason a hired Agent cannot run", async () => {
    vi.mocked(getAgentDetail).mockResolvedValueOnce({
      ...ITEM,
      assignment: { status: "active", source: "user_hired", row_version: 1 },
      availability: { discoverable: true, hireable: false, runnable: false, reasons: [], public_reason: "blocked_by_admin" },
    } as never);
    renderIntl(<AgentDetail />);

    const panel = (await screen.findByText("管理员限制了你使用这个智能体。")).closest("section") as HTMLElement;
    expect(panel.getAttribute("data-state")).toBe("unavailable");
    expect(within(panel).getByText("当前对你不可用")).toBeTruthy();
    expect(within(panel).getByText("如有疑问，请联系管理员")).toBeTruthy();
    expect(screen.getByText("管理员已限制你使用")).toBeTruthy();
    expect(screen.queryByText(/申请/)).toBeNull();
    expect(screen.queryByText("已加入“我的智能体团队”并启用")).toBeNull();
    expect(screen.queryByText("已聘用，可以在对话里用。")).toBeNull();
    expect(within(panel).getByRole("link", { name: "管理已聘用智能体" })).toBeTruthy();
  });

  it("says once that a built-in Agent is included, without pointing at the hired list", async () => {
    vi.mocked(getAgentDetail).mockResolvedValueOnce(BUILT_IN);
    renderIntl(<AgentDetail />);

    expect(await screen.findAllByText("已包含：主助手会在合适的时候请它帮忙，不用聘用。")).toHaveLength(1);
    expect(screen.queryByText(/无需单独聘用/)).toBeNull();
    expect(screen.queryByRole("region", { name: "智能体启用状态" })).toBeNull();
    expect(screen.queryByRole("link", { name: "管理已聘用智能体" })).toBeNull();
  });

  it("tells a member who has not hired a team Agent that hiring comes first", async () => {
    renderIntl(<AgentDetail />);

    expect(await screen.findByText("聘用后才能在对话里用。")).toBeTruthy();
    expect(screen.getByRole("button", { name: "聘用这个智能体" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "智能体启用状态" })).toBeNull();
  });

  it("tells a hire it can be used in chat, and names a dependency that is not available", async () => {
    vi.mocked(getAgentDetail).mockResolvedValueOnce({
      ...ITEM,
      assignment: { status: "active", source: "user_hired", row_version: 1 },
      availability: { discoverable: true, hireable: false, runnable: true, reasons: [], limited: { name: "网页搜索", name_en: "Web search", more: 0 } },
      actions: { ...ITEM.actions, hire: false, disable: true },
    } as never);
    renderIntl(<AgentDetail />);

    const line = (await screen.findByText("已聘用，可以在对话里用。")).closest(".am-detail-status") as HTMLElement;
    expect(within(line).getByRole("link", { name: "管理已聘用智能体" })).toBeTruthy();
    expect(within(line).getByText("它要用到的 网页搜索 目前不可用，相关能力用不了，其余照常。")).toBeTruthy();
    expect(screen.queryByText("聘用后才能在对话里用。")).toBeNull();
    expect(screen.queryByRole("region", { name: "智能体启用状态" })).toBeNull();
  });

  it("keeps the panel for a hire whose dependencies are not ready", async () => {
    vi.mocked(getAgentDetail).mockResolvedValueOnce({
      ...ITEM,
      assignment: { status: "active", source: "user_hired", row_version: 1 },
      availability: { discoverable: true, hireable: false, runnable: false, reasons: [], public_reason: null },
      actions: { ...ITEM.actions, hire: false },
    } as never);
    renderIntl(<AgentDetail />);

    const panel = await screen.findByRole("region", { name: "智能体启用状态" });
    expect(within(panel).getByText("已加入“我的智能体团队”并启用")).toBeTruthy();
    expect(within(panel).getByText(/它依赖的东西还没就绪/)).toBeTruthy();
    expect(screen.queryByText("已聘用，可以在对话里用。")).toBeNull();
  });

  it("does not point at the hired list for an Agent the viewer never hired", async () => {
    vi.mocked(getAgentDetail).mockResolvedValueOnce({
      ...ITEM,
      assignment: { status: "not_hired", source: null, row_version: null },
      availability: { discoverable: true, hireable: false, runnable: false, reasons: [], public_reason: "agent_needs_owner_fix" },
      actions: { ...ITEM.actions, hire: false },
    } as never);
    renderIntl(<AgentDetail />);

    const panel = (await screen.findByText("这个智能体的已发布版本或安全状态需要处理后才能使用。请联系所有者或团队管理员检查。")).closest("section") as HTMLElement;
    expect(within(panel).queryByRole("link")).toBeNull();
    expect(within(panel).queryByRole("button")).toBeNull();
    // The execution fact says why, not "hire to use" next to a missing hire button.
    expect(screen.queryByText("聘用后进入调度候选")).toBeNull();
    expect(screen.queryByRole("button", { name: "聘用这个智能体" })).toBeNull();
  });

  it("keeps shadow implementation evidence distinct from an otherwise runnable Agent", async () => {
    vi.mocked(getAgentDetail).mockResolvedValueOnce({
      ...ITEM,
      assignment: { status: "active", source: "user_hired", row_version: 1 },
      availability: { discoverable: true, hireable: false, runnable: true, reasons: [] },
    });
    vi.mocked(getAgentCapabilityReport).mockResolvedValueOnce({
      ...CAPABILITY_REPORT,
      capabilities: CAPABILITY_REPORT.capabilities.map((capability) => ({
        ...capability,
        readiness: {
          state: "unknown" as const,
          checked_at: "2026-09-07T10:00:00Z",
          reason_codes: ["implementation_not_reviewed"],
        },
      })),
    });
    renderIntl(<AgentDetail />);

    expect(await screen.findByText("验证进行中")).toBeTruthy();
    expect(screen.getByText("验证进行中").closest("details")).toBe(technicalDetails());
    expect(screen.queryByText("已验证，当前可用")).toBeNull();
  });

  it("shows exact management evidence and repair links only when the API authorizes it", async () => {
    vi.mocked(getAgentCapabilityReport).mockResolvedValueOnce({
      ...CAPABILITY_REPORT,
      capabilities: CAPABILITY_REPORT.capabilities.map((capability) => ({
        ...capability,
        management: {
          implementation_ref: "capi_data_query_native@1",
          implementation_lifecycle: "active" as const,
          missing_dependencies: [{
            kind: "tool" as const,
            ref: "bi_query",
            repair_href: "/connections/team/?from_agent=osa_1&dependency=bi_query",
          }],
          unresolved_dependencies: [{
            kind: "connection" as const,
            ref: "datarc",
            reason_code: "connection_readiness_not_evaluated",
          }],
        },
      })),
    });
    renderIntl(<AgentDetail />);

    // The manager's to-do sits at the top of the main column, one line per affected capability.
    const notice = (await screen.findByText("需要你处理")).closest("section") as HTMLElement;
    const label = toolDisplay("bi_query").label;
    expect(label).not.toBe("bi_query");
    expect(within(notice).getByText(`「查询与分析数据」依赖的工具「${label}」在团队里还没就绪。`)).toBeTruthy();
    // The repair link names the Tool as people know it, not its ref.
    const repair = within(notice).getByRole("link", { name: `检查工具「${label}」` });
    expect(repair.getAttribute("href")).toContain("from_agent=osa_1");
    expect(screen.queryByText(/项必要依赖需要处理/)).toBeNull();
    // The implementation ref and the runtime-dependency count stay with the technical evidence.
    const details = technicalDetails();
    expect(within(details).getByText("capi_data_query_native@1")).toBeTruthy();
    expect(within(details).getByText("另有 1 项运行时依赖会在执行前检查。")).toBeTruthy();
    expect(within(notice).queryByText(/运行时依赖/)).toBeNull();
  });

  it("shows the exact ref instead of a repair link when the viewer cannot open the Tool settings", async () => {
    vi.mocked(getAgentCapabilityReport).mockResolvedValueOnce({
      ...CAPABILITY_REPORT,
      capabilities: CAPABILITY_REPORT.capabilities.map((capability) => ({
        ...capability,
        management: {
          implementation_ref: null,
          implementation_lifecycle: null,
          missing_dependencies: [{ kind: "skill" as const, ref: "weekly-report" }],
          unresolved_dependencies: [],
        },
      })),
    });
    renderIntl(<AgentDetail />);

    const notice = (await screen.findByText("需要你处理")).closest("section") as HTMLElement;
    expect(within(notice).getByText("「查询与分析数据」依赖的技能「weekly-report」在团队里还没就绪。")).toBeTruthy();
    expect(within(notice).getByText("weekly-report", { selector: "code" })).toBeTruthy();
    expect(within(notice).queryByRole("link")).toBeNull();
  });

  it("shows no attention notice to people the report gives no management evidence", async () => {
    renderIntl(<AgentDetail />);

    expect(await screen.findByText(/查询获授权的业务数据/)).toBeTruthy();
    expect(screen.queryByText("需要你处理")).toBeNull();
    expect(screen.queryByRole("link", { name: /检查工具/ })).toBeNull();
  });

  it("says a built-in Agent's listing is managed by the system, not that it needs attention", async () => {
    vi.mocked(getAgentDetail).mockResolvedValueOnce({
      ...ITEM,
      source: { kind: "system", owner_label: "Bowhead", owner_user_id: null },
      listing_safety: {
        effective_status: "managed",
        deterministic_status: "managed",
        semantic_status: "managed",
        listing_hash: null,
        reasons: [],
      },
    });
    renderIntl(<AgentDetail />);

    const check = await screen.findByText("介绍内容检查");
    const value = check.parentElement!.querySelector("dd")!;
    expect(value.getAttribute("data-state")).toBe("managed");
    expect(value.textContent).not.toMatch(/需要处理|需处理|待处理/);
    // Its own copy, naming the app as the gateway reports it, not the runtime-safety line.
    expect(value.textContent).toBe("由 Bowhead 提供");
    expect(value.querySelector("small")).toBeNull();
  });

  it("keeps Agent detail usable when capability evidence is rolled back", async () => {
    vi.mocked(getAgentCapabilityReport).mockRejectedValueOnce(new ApiError(404, "not found"));
    renderIntl(<AgentDetail />);

    expect(await screen.findByRole("heading", { name: "Finance Partner" })).toBeTruthy();
    expect(within(technicalDetails()).getByText("职责对齐检查当前未开放")).toBeTruthy();
    expect(screen.getByText(/查询你有权访问的企业数据并完成汇总、比较或诊断/)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "可以这样问它" })).toBeNull();
  });

  it("separates a capability evidence outage from the Agent detail response", async () => {
    vi.mocked(getAgentCapabilityReport).mockRejectedValueOnce(new ApiError(500, "unavailable"));
    renderIntl(<AgentDetail />);

    expect(await screen.findByRole("heading", { name: "Finance Partner" })).toBeTruthy();
    expect(within(technicalDetails()).getByText("职责对齐检查暂时无法刷新")).toBeTruthy();
    expect(screen.queryByText("暂时无法加载这个智能体，请稍后重试。")).toBeNull();
  });

  it("explains Plugin, Tool, and Skill through the workbench explainer instead of fixed concept cards", async () => {
    renderIntl(<AgentDetail />);

    const heading = await screen.findByRole("heading", { name: "它能替你做什么" });
    const row = heading.parentElement as HTMLElement;
    expect(within(row).getByText("插件、工具、技能有什么区别？")).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: "插件、工具、技能有什么区别？" }));
    const popover = await screen.findByRole("dialog", { name: "插件、工具、技能有什么区别？" });
    expect(within(popover).getByText(/^工具：/)).toBeTruthy();
    expect(within(popover).getByText(/^技能：/)).toBeTruthy();
    expect(within(popover).getByText(/^插件：/)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "智能体 · 负责目标" })).toBeNull();
    expect(screen.queryByText("能力说明")).toBeNull();
  });

  it("lists each capability by name and one sentence, without a state line", async () => {
    renderIntl(<AgentDetail />);

    const list = (await screen.findByRole("heading", { name: "查询与分析数据", level: 3 })).closest(".am-capability-list") as HTMLElement;
    expect(within(list).getByText("查询获授权的业务数据，并返回带可追溯上下文的结构化数据集。")).toBeTruthy();
    expect(within(list).queryByText("当前对你不可用")).toBeNull();
    expect(within(list).queryByText("技术详情")).toBeNull();
    expect(list.querySelector(".am-capability-state")).toBeNull();
    // The old drift card with its direct counts no longer sits in the main column.
    const main = list.closest(".am-detail-main") as HTMLElement;
    const counts = within(main).getByText("直接使用的工具");
    expect(counts.closest("details")).toBe(technicalDetails());
  });

  it("separates listing rules, semantic checks, runtime evidence, and Tool effect", async () => {
    vi.mocked(getAgentDetail).mockResolvedValueOnce({
      ...ITEM,
      risk: { level: "medium", reasons: ["external_write"] },
    });
    renderIntl(<AgentDetail />);

    // The audit rows moved from the trust panel into Technical details, unchanged.
    expect(await screen.findByText("介绍规则已检查")).toBeTruthy();
    const details = technicalDetails();
    expect(within(details).getByText("介绍规则已检查")).toBeTruthy();
    expect(within(details).getByText("语义安全检查尚未运行")).toBeTruthy();
    expect(within(details).getByText("尚未生成当前版本的运行时证据").closest("dd")?.getAttribute("data-state")).toBe("unknown");
    expect(within(details).getByText("可能修改外部系统中的内容")).toBeTruthy();
    expect(within(details).getByText("智能体调度状态")).toBeTruthy();
    expect(within(details).getByText("聘用后进入调度候选")).toBeTruthy();
    expect(within(details).getByText("该状态不代表每项结果都已验证。")).toBeTruthy();
    expect(screen.queryByText("已检查", { exact: true })).toBeNull();
    const panel = trustPanel();
    for (const label of ["介绍内容检查", "运行时安全证据", "运行操作风险", "效果证据", "智能体调度状态", "加入来源"]) {
      expect(within(panel).queryByText(label)).toBeNull();
    }
  });

  it("does not call a released version untested when no suite was run on its own", async () => {
    // 116 H5: the Owner's test passed before release, but that test never projects into team-visible evidence.
    vi.mocked(getAgentDetail).mockResolvedValueOnce({
      ...ITEM,
      quality_evidence: {
        kind: "agent_quality_evidence",
        schema_version: 1,
        status: "missing",
        suites: [{ suite_kind: "platform_contract", name: "Safe execution contract", state: "missing", stale_reason: null, sample_size: 0, attempts: 0, passed_cases: 0, flaky_cases: 0, evaluated_at: null }],
      },
    });
    renderIntl(<AgentDetail />);

    await screen.findByRole("heading", { name: "信任与权限" });
    const tests = trustRow("测试结果");
    expect(within(tests).getByText("还没单独运行").closest("dd")?.getAttribute("data-state")).toBe("missing");
    // No case has run on its own, so there is no pass count to quote.
    expect(within(tests).queryByText(/条用例通过/)).toBeNull();
    const row = within(technicalDetails()).getByText("效果证据").closest("div") as HTMLElement;
    expect(within(row).getByText("还没单独运行").closest("dd")?.getAttribute("data-state")).toBe("missing");
    expect(within(row).getByText("这里只统计单独运行的评测；发布前的「测试这次修改」不计入。")).toBeTruthy();
    // A suite that never ran has no result to show: the trust row's one line replaces the zero-filled card (116, 1.8.27).
    expect(screen.queryByRole("heading", { name: "这个版本真正测过什么" })).toBeNull();
    expect(screen.queryByText("安全执行契约")).toBeNull();
    expect(screen.queryByText("尚未测试")).toBeNull();
  });

  it("keeps a recorded evidence state without the run-on-its-own note", async () => {
    vi.mocked(getAgentDetail).mockResolvedValueOnce({
      ...ITEM,
      quality_evidence: {
        kind: "agent_quality_evidence",
        schema_version: 1,
        status: "valid",
        suites: [{ suite_kind: "platform_contract", name: "Safe execution contract", state: "valid", stale_reason: null, sample_size: 3, attempts: 9, passed_cases: 3, flaky_cases: 0, evaluated_at: "2026-11-28T04:17:00Z" }],
      },
    });
    renderIntl(<AgentDetail />);

    await screen.findByRole("heading", { name: "信任与权限" });
    const tests = trustRow("测试结果");
    expect(within(tests).getByText("当前有效")).toBeTruthy();
    expect(within(tests).getByText("3/3 条用例通过")).toBeTruthy();
    expect(screen.queryByText(/发布前的「测试这次修改」不计入/)).toBeNull();
  });

  it("offers a built-in Agent one example question per capability, at most three", async () => {
    const capabilities = [
      ["cap_data_query", "查询与分析数据", ["比较本季度和上季度的收入。", "列出收入最高的十个客户。"]],
      ["cap_visualize", "制作图表与视觉内容", ["制作一张解释月度趋势的图表。"]],
      ["cap_report", "撰写报告", ["根据这些结论生成一份管理报告。"]],
      ["cap_analysis", "分析与推理", ["解释主要驱动因素并建议下一步行动。"]],
    ] as const;
    vi.mocked(getAgentDetail).mockResolvedValueOnce({
      ...BUILT_IN,
      capabilities: capabilities.map(([id]) => ({ id, label_key: id, label: id, category: "data" })),
    });
    vi.mocked(getAgentCapabilityReport).mockResolvedValueOnce({
      ...CAPABILITY_REPORT,
      capabilities: capabilities.map(([id, name, examples]) => ({ ...CAPABILITY_REPORT.capabilities[0], id, name, task_examples: [...examples] })),
    });
    renderIntl(<AgentDetail />);

    const section = (await screen.findByRole("heading", { name: "可以这样问它" })).closest("section") as HTMLElement;
    const rows = within(section).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText("比较本季度和上季度的收入。")).toBeTruthy();
    expect(within(rows[0]).getByText("查询与分析数据")).toBeTruthy();
    expect(within(rows[1]).getByText("制作一张解释月度趋势的图表。")).toBeTruthy();
    expect(within(rows[2]).getByText("撰写报告")).toBeTruthy();
    expect(within(section).queryByText("列出收入最高的十个客户。")).toBeNull();
    expect(within(section).queryByText("解释主要驱动因素并建议下一步行动。")).toBeNull();
    // Text only: people who can start a chat already have 开始使用.
    expect(within(section).queryByRole("button")).toBeNull();
    expect(within(section).queryByRole("link")).toBeNull();
  });

  it("leaves a team Agent's purpose to its own description instead of its capabilities' generic examples", async () => {
    vi.mocked(getAgentCapabilityReport).mockResolvedValueOnce({
      ...CAPABILITY_REPORT,
      capabilities: [{ ...CAPABILITY_REPORT.capabilities[0], task_examples: ["解释主要驱动因素并建议下一步行动。"] }],
    });
    renderIntl(<AgentDetail />);

    await screen.findByText(/查询获授权的业务数据/);
    expect(screen.queryByRole("heading", { name: "可以这样问它" })).toBeNull();
    expect(screen.queryByText("解释主要驱动因素并建议下一步行动。")).toBeNull();
  });

  it("folds the verification log into collapsed Technical details for admins and creators", async () => {
    vi.mocked(getAgentCapabilityReport).mockResolvedValueOnce({
      ...CAPABILITY_REPORT,
      drift: { ...CAPABILITY_REPORT.drift, status: "review_required" as const },
    });
    renderIntl(<AgentDetail />);

    await screen.findByText(/查询获授权的业务数据/);
    const details = technicalDetails();
    expect(details.open).toBe(false);
    expect(within(details).getByText("技术详情")).toBeTruthy();
    const card = within(details).getByText("职责对齐检查").closest("section") as HTMLElement;
    expect(card.getAttribute("data-state")).toBe("review_required");
    expect(within(card).getByText("职责声明与当前依赖需要复核")).toBeTruthy();
    expect(within(card).getByText("直接使用的工具").nextElementSibling?.textContent).toBe("1");
    expect(within(details).getByText("每项职责的验证情况")).toBeTruthy();
    expect(within(details).getByText("当前对你不可用")).toBeTruthy();
    expect(within(details).getByText("介绍内容检查")).toBeTruthy();
    // The last block of the main column, and the old vocabulary is gone.
    expect((details.closest(".am-detail-main") as HTMLElement).lastElementChild).toBe(details);
    expect(screen.queryByText(/结果契约/)).toBeNull();
  });

  it.each([
    ["low", "只读取和计算。"],
    ["medium", "会生成或修改报告和文件。"],
    ["high", "会修改外部系统，会先问你。"],
    ["unknown", "风险待确认。"],
  ])("keeps a team Agent's trust panel to four rows and says what it changes at risk %s", async (level, sentence) => {
    vi.mocked(getAgentDetail).mockResolvedValueOnce({ ...ITEM, risk: { level, reasons: [] } });
    renderIntl(<AgentDetail />);

    await screen.findByRole("heading", { name: "信任与权限" });
    expect(trustLabels()).toEqual(["谁提供", "数据权限", "会动哪些东西", "测试结果"]);
    expect(within(trustRow("谁提供")).getByText("由 Avery 创建")).toBeTruthy();
    expect(within(trustRow("数据权限")).getByText("只用你自己的权限，聘用不会多给它权限。")).toBeTruthy();
    expect(within(trustRow("会动哪些东西")).getByText(sentence)).toBeTruthy();
    expect(within(trustRow("测试结果")).getByText("还没有公开的测试结果")).toBeTruthy();
    // Without suites the trust row is enough; the bottom section stays away.
    expect(screen.queryByRole("heading", { name: "这个版本真正测过什么" })).toBeNull();
  });

  it("keeps a built-in Agent's trust panel to three rows and hides its always-empty test results", async () => {
    vi.mocked(getAgentDetail).mockResolvedValueOnce(BUILT_IN);
    renderIntl(<AgentDetail />);

    await screen.findByRole("heading", { name: "信任与权限" });
    expect(trustLabels()).toEqual(["谁提供", "数据权限", "会动哪些东西"]);
    expect(within(trustRow("谁提供")).getByText("由 Bowhead 提供")).toBeTruthy();
    expect(within(trustRow("会动哪些东西")).getByText("按内置规则工作，修改外部系统前会先问你。")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "这个版本真正测过什么" })).toBeNull();
    expect(screen.queryByText("还没有公开的测试结果")).toBeNull();
    expect(screen.queryByText("还没有当前版本的证据")).toBeNull();
  });

  it("previews an exact release before creating a private Fork", async () => {
    vi.mocked(getAgentDetail).mockResolvedValueOnce({
      ...ITEM,
      actions: { ...ITEM.actions, hire: false, fork: true },
    });
    vi.mocked(previewAgentFork).mockResolvedValueOnce({
      kind: "agent_fork_preview",
      schema_version: 1,
      source: {
        agent_id: "osa_1",
        revision_ref: "arv_exact_12345678",
        release_id: "arl_exact",
        display_name: "Finance Partner",
      },
      suggested_display_name: "Finance Partner · Copy",
      copied: { prompt: true, listing: true, model: false, output_contract: false, tool_count: 1, skill_count: 0 },
      dependency_gaps: [],
      excluded: ["audience_and_grants"],
      will_start_disabled: false,
    });
    vi.mocked(forkAgent).mockResolvedValueOnce({
      kind: "agent_fork_result",
      schema_version: 1,
      agent_id: "osa_fork",
      revision_id: "arv_fork",
      release_id: "arl_fork",
      lineage_id: "afk_1",
      dependency_gaps: [],
      status: "enabled",
      audience: "private",
      replayed: false,
      manager_url: "/agents/manage/configure/?agent_id=osa_fork",
    });
    renderIntl(<AgentDetail />);

    fireEvent.click(await screen.findByRole("button", { name: "创建我的版本" }));
    expect(await screen.findByRole("heading", { name: "复制为我的智能体" })).toBeTruthy();
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.change(screen.getByRole("textbox", { name: "给你的版本命名" }), {
      target: { value: "我的财务伙伴" },
    });
    fireEvent.click(screen.getByRole("button", { name: "创建私有智能体" }));

    await waitFor(() => expect(forkAgent).toHaveBeenCalledWith("osa_1", expect.objectContaining({
      sourceRevisionRef: "arv_exact_12345678",
      displayName: "我的财务伙伴",
    })));
    expect(navigation.push).toHaveBeenCalledWith("/agents/manage/configure/?agent_id=osa_fork");
    await waitFor(() => expect(document.body.style.overflow).toBe(""));
  });

  it("keeps the Fork dialog open on Escape while creating, and closes it on Escape afterwards", async () => {
    vi.mocked(getAgentDetail).mockResolvedValueOnce({
      ...ITEM,
      actions: { ...ITEM.actions, hire: false, fork: true },
    });
    vi.mocked(previewAgentFork).mockResolvedValueOnce({
      kind: "agent_fork_preview",
      schema_version: 1,
      source: { agent_id: "osa_1", revision_ref: "arv_exact_12345678", release_id: "arl_exact", display_name: "Finance Partner" },
      suggested_display_name: "Finance Partner · Copy",
      copied: { prompt: true, listing: true, model: false, output_contract: false, tool_count: 1, skill_count: 0 },
      dependency_gaps: [],
      excluded: ["audience_and_grants"],
      will_start_disabled: false,
    });
    let failFork: ((reason: unknown) => void) | undefined;
    vi.mocked(forkAgent).mockReturnValueOnce(new Promise((_, reject) => {
      failFork = reject;
    }));
    renderIntl(<AgentDetail />);

    fireEvent.click(await screen.findByRole("button", { name: "创建我的版本" }));
    const dialog = await screen.findByRole("dialog", { name: "复制为我的智能体" });
    fireEvent.click(screen.getByRole("button", { name: "创建私有智能体" }));
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "复制为我的智能体" })).toBe(dialog);

    failFork?.(new Error("offline"));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "给你的版本命名" }).hasAttribute("disabled")).toBe(false));
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("shows version-bound quality evidence separately from safety", async () => {
    vi.mocked(getAgentDetail).mockResolvedValueOnce({
      ...ITEM,
      quality_evidence: {
        kind: "agent_quality_evidence",
        schema_version: 1,
        status: "valid",
        suites: [{
          suite_kind: "platform_contract",
          name: "Safe execution contract",
          state: "valid",
          stale_reason: null,
          sample_size: 1,
          attempts: 1,
          passed_cases: 1,
          flaky_cases: 0,
          evaluated_at: "2026-09-05T00:00:00Z",
        }],
      },
    });
    renderIntl(<AgentDetail />);

    expect(await screen.findByRole("heading", { name: "这个版本真正测过什么" })).toBeTruthy();
    expect(screen.getAllByText("当前有效").length).toBeGreaterThan(0);
    expect(screen.getByText(/不代表今后的每个请求都一定成功/)).toBeTruthy();
  });

  it.each([
    ["not_hired", "聘用前"],
    ["active", "当前使用边界"],
    ["personal_disabled", "重新开启前"],
    ["system_required", "系统提供的工作方式"],
    ["access_revoked", "权限变化后"],
  ] as const)("uses relationship-aware trust copy for %s", async (status, expected) => {
    vi.mocked(getAgentDetail).mockResolvedValueOnce({
      ...ITEM,
      assignment: { ...ITEM.assignment, status },
    });
    renderIntl(<AgentDetail />);

    expect(await screen.findByText(expected)).toBeTruthy();
  });
  it("clears the previous Agent when a query-only detail destination is unavailable", async () => {
    const { NextIntlClientProvider } = await import("next-intl");
    const messages = (await import("@/messages/zh-CN.json")).default;
    const surface = () => <NextIntlClientProvider locale="zh-CN" messages={messages}><AgentDetail /></NextIntlClientProvider>;
    const rendered = render(surface());
    await screen.findByRole("heading", { name: ITEM.display_name });
    vi.mocked(getAgentDetail).mockRejectedValueOnce(new ApiError(404, "Unavailable"));
    window.history.pushState(null, "", "/agents/detail/?id=osa_unavailable&return_view=shared");
    rendered.rerender(surface());
    await screen.findByRole("heading", { name: "找不到这个智能体，或你已没有查看权限" });
    expect(screen.queryByRole("heading", { name: ITEM.display_name })).toBeNull();
    expect(screen.getByRole("link", { name: "我的智能体" }).getAttribute("href")).toBe("/agents/manage/shared/");
  });

  it("returns Agent overview detail visits to the administrator overview", async () => {
    window.history.replaceState(null, "", "/agents/detail/?id=osa_1&return_page=dashboard");
    renderIntl(<AgentDetail />);
    await screen.findByRole("heading", { name: ITEM.display_name });
    expect(screen.getByRole("link", { name: "智能体概览" }).getAttribute("href")).toBe("/agents/dashboard/");
  });
});
