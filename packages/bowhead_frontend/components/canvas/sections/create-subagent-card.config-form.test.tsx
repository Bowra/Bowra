import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";
import zhMessages from "@/messages/zh-CN.json";
import { formatSavedTime } from "@/components/canvas/object/toolbar";
import type { CanvasDraftSuggestion, ManualSubagentDraftDetail } from "@/lib/subagent-drafts-api";

// IA P3 F4: wherever the release bar is on (Configure shows the same form), the Canvas creation section renders the
// Configure form in its new mode; the draft, autosave and creation stay the card's. With the release bar off, the card is
// unchanged (create-subagent-card.test.tsx).

vi.mock("@/lib/team-plugins-api", () => ({ listTeamPlugins: vi.fn(async () => []) }));
const getToolsCatalogMock = vi.fn();
const saveManualDraftMock = vi.fn();
const getManualDraftMock = vi.fn();
const getAgentAuthoringCatalogMock = vi.fn();
vi.mock("@/lib/agents-api", () => ({
  getAgentAuthoringCatalog: () => getAgentAuthoringCatalogMock(),
  getAgentWorkingCopy: () => Promise.reject(new Error("not read in this test")),
}));
const pushMock = vi.fn();
vi.mock("@/lib/auth/auth-session-context", () => ({ useOptionalAuthSession: () => null }));
vi.mock("@/lib/composer-handoff", () => ({ handoffAgentToNewChat: vi.fn() }));
vi.mock("@/lib/use-app-router", () => ({
  BEFORE_APP_NAVIGATION_EVENT: "bowhead:before-app-navigation",
  useAppRouter: () => ({ push: (...args: unknown[]) => pushMock(...args) }),
}));
vi.mock("@/lib/team-subagents-api", () => ({
  getSubagentManager: vi.fn(() => new Promise(() => undefined)),
  getToolsCatalog: (...a: unknown[]) => getToolsCatalogMock(...a),
  getSkillsCatalog: vi.fn(async () => ({ builtin: [], team_skills: [] })),
  createSubagent: vi.fn(),
  patchSubagent: vi.fn(),
}));
vi.mock("@/lib/subagent-drafts-api", () => ({
  SubagentDraftApiError: class extends Error {
    constructor(public status: number, public code: string) { super(code); }
  },
  createManualSubagentDraft: vi.fn(),
  saveManualSubagentDraft: (...a: unknown[]) => saveManualDraftMock(...a),
  getManualSubagentDraft: (...a: unknown[]) => getManualDraftMock(...a),
  validateManualSubagentDraft: vi.fn(),
  createSubagentFromManualDraft: vi.fn(),
}));

import { CreateSubagentCard, type AgentDraftEditorPort } from "./create-subagent-card";
import { validateManualSubagentDraft, createSubagentFromManualDraft, SubagentDraftApiError } from "@/lib/subagent-drafts-api";
import { setAgentReleaseBarCapabilityForTest } from "@/lib/use-agent-release-bar-capability";

const HASH = `sha256:${"a".repeat(64)}`;
const CATALOG = {
  kind: "agent_authoring_catalog", schema_version: 2, fingerprint: HASH, behavior_catalog_fingerprint: HASH, risk_registry_version: "risk-v1",
  model_policy: { allowed_roles: ["analyst"], effective_role: "analyst", locked: true, policy_version: "v1" },
  primary_capabilities: [], skills: [], text_only_allowed: false,
  tools: [
    { stable_ref: "bi_query", display_name: "查询数据", description: "查询当前可用数据", source_kind: "native", source_display_name: "Bowhead",
      capability_classes: [], risk: "read", selectable: true, locked_reason: null, approval_required: false, confirmation_summary: null },
    { stable_ref: "teammcp.crm.lookup", display_name: "lookup", description: "Read records", source_kind: "team_mcp", connection_id: "crm",
      source_display_name: "CRM", capability_classes: [], risk: "read", selectable: true, locked_reason: null, approval_required: false, confirmation_summary: null },
  ],
};
const DRAFT = {
  schema_version: 2 as const, kind: "team_subagent_manual_draft_detail" as const,
  draft_id: "sad_form", draft_status: "editing" as const,
  source_mode: "manual" as const, entry_mode: "canvas" as const, workspace_id: "ws_a",
  etag: 'W/"sad_form:1"', version: 1, purpose: "Analyze sales",
  definition: { name: "sales-bot", display_name: "Sales helper", description: "Analyze sales", system_prompt: "Analyze evidence", tool_refs: ["bi_query"], max_iterations: 12, model: null, output_schema: null, output_schema_text: "" },
  warnings: [], validation: { status: "unknown", issues: [] },
  mutation_id: "11111111-1111-4111-8111-111111111111", expires_at: "2026-12-05T00:00:00Z", result: null,
  actions: { edit: true, validate: true, create: false, discard: true },
};
const EMPTY = { ...DRAFT, purpose: "", definition: {} };

beforeEach(() => {
  setAgentReleaseBarCapabilityForTest(true);
  getToolsCatalogMock.mockResolvedValue({ team_tools: [{ tool_name: "teammcp.crm.lookup", operation_id: "lookup", description: "Read records", method: "GET", path: "/crm", is_write: false, risk: "read", selectable: true, locked_reason: null }], native_tools: ["bi_query"], text_only_allowed: false });
  getAgentAuthoringCatalogMock.mockResolvedValue(CATALOG);
  saveManualDraftMock.mockImplementation(async (_draft, purpose, definition) => ({ ...DRAFT, version: 2, etag: 'W/"sad_form:2"', purpose, definition }));
});

afterEach(() => {
  setAgentReleaseBarCapabilityForTest(null);
  cleanup();
  vi.clearAllMocks();
});

const sectionTitles = () => [...document.querySelectorAll(".am-config-disclosure-toggle strong")].map((node) => node.textContent);

describe("creation section with the Configure form (release bar on)", () => {
  it("renders the Configure form in new mode", async () => {
    renderIntl(<CreateSubagentCard unifiedDraftEnabled continuous presentation="canvas" manualDraft={DRAFT} onClose={vi.fn()} />);
    expect(await screen.findByRole("textbox", { name: "展示名称" })).toHaveProperty("value", "Sales helper");
    expect(sectionTitles()).toEqual(["它做什么", "它能用什么", "谁能用", "更多设置"]);
    expect(screen.getByRole("textbox", { name: "工作说明" }).getAttribute("maxlength")).toBe("24000");
    expect(screen.queryByText("可选只读方法")).toBeNull();
    expect(screen.queryByText("我的连接")).toBeNull();
    // The card's footer and creation stay: 创建后发布为 v1，只有你能用。
    expect(screen.getByText("创建后发布为 v1，只有你能用。")).toBeTruthy();
    expect(screen.getByRole("button", { name: "创建私有智能体" })).toBeTruthy();
  });

  it("autosaves the form's edits to the same draft, a picked connection as a connection", async () => {
    renderIntl(<CreateSubagentCard unifiedDraftEnabled continuous presentation="canvas" manualDraft={DRAFT} onClose={vi.fn()} />);
    fireEvent.change(await screen.findByRole("textbox", { name: "一句话介绍" }), { target: { value: "分析每周销售" } });
    await waitFor(() => expect(saveManualDraftMock).toHaveBeenCalledWith(expect.anything(), expect.anything(),
      expect.objectContaining({ description: "分析每周销售", model: null, visibility: "creator_only" }), false), { timeout: 2500 });
    const uses = document.querySelector<HTMLElement>("[id$='-config-uses']")!;
    fireEvent.click(within(uses).getByRole("button", { name: "添加插件、工具或技能" }));
    const picker = await screen.findByRole("dialog", { name: "添加插件、工具或技能" });
    fireEvent.click(within(picker).getByRole("tab", { name: /^工具/ }));
    fireEvent.click(within(picker).getByRole("button", { name: /^CRM/ }));
    fireEvent.click(within(within(picker).getByRole("region", { name: "详情" })).getByRole("button", { name: "加入整条连接" }));
    fireEvent.click(within(picker).getByRole("button", { name: "加入 1 项" }));
    expect(await within(uses).findByText("团队连接")).toBeTruthy();
    await waitFor(() => expect(saveManualDraftMock).toHaveBeenLastCalledWith(expect.anything(), expect.anything(),
      expect.objectContaining({ tool_refs: ["bi_query", "teammcp.crm.lookup"], team_tool_connections: ["crm"] }), false), { timeout: 2500 });
    // Removing the connection removes its Tools and the connection together.
    fireEvent.click(within(uses).getByRole("button", { name: "移除 CRM" }));
    await waitFor(() => expect(saveManualDraftMock).toHaveBeenLastCalledWith(expect.anything(), expect.anything(),
      expect.not.objectContaining({ team_tool_connections: expect.anything() }), false), { timeout: 2500 });
  });

  it("names each missing field under it when 创建私有智能体 is clicked", async () => {
    renderIntl(<CreateSubagentCard unifiedDraftEnabled continuous presentation="canvas" manualDraft={EMPTY} onClose={vi.fn()} />);
    const create = await screen.findByRole("button", { name: "创建私有智能体" });
    await screen.findByRole("textbox", { name: "展示名称" });
    fireEvent.click(create);
    expect(screen.getByText("请填写展示名称。")).toBeTruthy();
    expect(screen.getByText("请填写一句话介绍。")).toBeTruthy();
    expect(screen.getByText("请填写工作说明。")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "展示名称" }).getAttribute("aria-invalid")).toBe("true");
    expect(validateManualSubagentDraft).not.toHaveBeenCalled();
  });

  it("creates v1 private and offers 打开配置 first, on the Agent's 配置 tab", async () => {
    const reviewed = { ...DRAFT, actions: { ...DRAFT.actions, create: true } };
    vi.mocked(validateManualSubagentDraft).mockResolvedValue(reviewed);
    vi.mocked(createSubagentFromManualDraft).mockResolvedValue({ definition_id: "osa_created", replayed: false } as never);
    renderIntl(<CreateSubagentCard unifiedDraftEnabled continuous presentation="canvas" manualDraft={DRAFT} onClose={vi.fn()} />);
    await screen.findByRole("textbox", { name: "展示名称" });
    await waitFor(() => expect(screen.getByRole("button", { name: "创建私有智能体" }).matches(":disabled")).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "创建私有智能体" }));
    await waitFor(() => expect(createSubagentFromManualDraft).toHaveBeenCalledWith(reviewed, []));
    const receipt = await screen.findByTestId("agent-creation-receipt");
    const actions = within(receipt).getAllByRole("button").map((button) => button.textContent);
    expect(actions[0]).toBe("打开配置");
    expect(within(receipt).queryByRole("button", { name: "管理智能体" })).toBeNull();
    fireEvent.click(within(receipt).getByRole("button", { name: "打开配置" }));
    expect(pushMock).toHaveBeenCalledWith("/agents/manage/configure/?agent_id=osa_created&section=config");
  });

  it("shows a pending suggestion under its field, accepted there", async () => {
    const suggestion = {
      schema_version: 2, kind: "team_subagent_canvas_suggestion", suggestion_id: "sas_one", draft_id: "sad_form", base_version: 1,
      suggestion_kind: "definition", status: "pending", created_at: "2026-12-04T00:00:00Z", expires_at: "2026-12-11T00:00:00Z",
      payload: { changed_fields: ["description"], definition: { ...DRAFT.definition, description: "分析每周销售并写报告" } },
    } as unknown as CanvasDraftSuggestion;
    const onCommit = vi.fn(async () => true);
    renderIntl(<CreateSubagentCard unifiedDraftEnabled continuous presentation="canvas" manualDraft={DRAFT} onClose={vi.fn()}
      aiSuggestions={{ items: [suggestion], fieldsOf: () => ["description"], busy: false, error: null, generation: null, onCommit, onDismiss: vi.fn(async () => true) }} />);
    await screen.findByRole("textbox", { name: "一句话介绍" });
    const does = document.querySelector<HTMLElement>("[id$='-config-does']")!;
    const row = within(does).getByTestId("agent-draft-field-suggestions");
    expect(within(row).getByText("分析每周销售并写报告")).toBeTruthy();
    // The AI 建议 section keeps its heading and count; the field rows sit under the fields.
    expect(screen.getByText("AI 建议")).toBeTruthy();
    expect(screen.getAllByTestId("agent-draft-field-suggestions")).toHaveLength(1);
    fireEvent.click(within(row).getByRole("button", { name: "采用" }));
    await waitFor(() => expect(onCommit).toHaveBeenCalledWith(suggestion, ["description"]));
  });
});

describe("saves and conflicts in the creation section (IA P3 §8.2 U2, U4)", () => {
  const WRITTEN = { ...DRAFT, updated_at: "2026-12-06T01:05:00Z" };
  const savedText = (at: string | number) => `已保存 ${formatSavedTime(at, "zh-CN")}`;

  it("names the conflict without blaming the chat and shows no second notice beside the per-field choice", async () => {
    // Another window saved the draft meanwhile; the browser cannot tell where the change came from.
    const latest = { ...WRITTEN, version: 2, etag: 'W/"sad_form:2"', updated_at: "2026-12-06T02:17:00Z", definition: { ...DRAFT.definition, description: "只分析本周销售" } };
    saveManualDraftMock.mockRejectedValueOnce(new SubagentDraftApiError(409, "subagent_draft_version_conflict", "version changed"));
    getManualDraftMock.mockResolvedValue(latest);
    renderIntl(<CreateSubagentCard unifiedDraftEnabled continuous presentation="canvas" manualDraft={WRITTEN} onClose={vi.fn()} />);
    expect(await screen.findByText(savedText(WRITTEN.updated_at))).toBeTruthy();

    fireEvent.change(await screen.findByRole("textbox", { name: "一句话介绍" }), { target: { value: "分析每周销售" } });
    const resolver = await screen.findByRole("region", { name: "这份草稿刚在别处更新" }, { timeout: 2500 });
    expect(within(resolver).getByText(zhMessages.create_subagent.conflict_description)).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(zhMessages.create_subagent.draft_chat_conflict)).toBeNull());

    fireEvent.click(within(resolver).getByRole("radio", { name: "用最新的" }));
    fireEvent.click(screen.getByRole("button", { name: "确认选择" }));
    // Taking the latest version leaves nothing to save: the time is when that version was written.
    expect(await screen.findByText(savedText(latest.updated_at))).toBeTruthy();
    expect(screen.queryByText(zhMessages.create_subagent.draft_chat_conflict)).toBeNull();
    expect(saveManualDraftMock).toHaveBeenCalledTimes(1);
  });

  it("moves 已保存 HH:MM when a suggestion is applied", async () => {
    getManualDraftMock.mockResolvedValue(WRITTEN);
    const controllerRef: { current: AgentDraftEditorPort | null } = { current: null };
    renderIntl(<CreateSubagentCard unifiedDraftEnabled continuous presentation="canvas" manualDraft={WRITTEN} controllerRef={controllerRef} onClose={vi.fn()} />);
    expect(await screen.findByText(savedText(WRITTEN.updated_at))).toBeTruthy();

    const appliedAt = Date.parse("2026-12-06T03:42:00Z");
    const now = vi.spyOn(Date, "now").mockReturnValue(appliedAt);
    try {
      await act(async () => {
        await controllerRef.current!.mutate(async (latest: ManualSubagentDraftDetail) => ({
          ...latest, version: 2, etag: 'W/"sad_form:2"', definition: { ...latest.definition, description: "分析每周销售并写报告" },
        }));
      });
    } finally {
      now.mockRestore();
    }
    expect(screen.getByText(savedText(appliedAt))).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "一句话介绍" })).toHaveProperty("value", "分析每周销售并写报告");
  });
});

describe("creation section with the release bar off", () => {
  it("keeps the F1–F3 card and its 管理智能体 receipt action", async () => {
    setAgentReleaseBarCapabilityForTest(false);
    const reviewed = { ...DRAFT, actions: { ...DRAFT.actions, create: true } };
    vi.mocked(validateManualSubagentDraft).mockResolvedValue(reviewed);
    vi.mocked(createSubagentFromManualDraft).mockResolvedValue({ definition_id: "osa_created", replayed: false } as never);
    renderIntl(<CreateSubagentCard unifiedDraftEnabled continuous presentation="canvas" manualDraft={DRAFT} onClose={vi.fn()} />);
    expect(await screen.findByRole("heading", { name: /它做什么/ })).toBeTruthy();
    expect(document.querySelector(".am-config-disclosure")).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "创建私有智能体" }).matches(":disabled")).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "创建私有智能体" }));
    const receipt = await screen.findByTestId("agent-creation-receipt");
    expect(within(receipt).getByRole("button", { name: "管理智能体" })).toBeTruthy();
    expect(within(receipt).queryByRole("button", { name: "打开配置" })).toBeNull();
  });
});
