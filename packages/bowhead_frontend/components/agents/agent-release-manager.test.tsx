import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { renderIntl } from "@/__tests__/intl-render";
import { setAgentReleaseBarCapabilityForTest } from "@/lib/use-agent-release-bar-capability";
import {
  getAgentAuthoringCatalog,
  getAgentChangeProposal,
  getAgentEvalManager,
  getAgentKnowledgeSources,
  getAgentOptionalSkillCatalog,
  getAgentForkSettings,
  getAgentWorkingCopy,
  listAgentReleases,
  publishAgentWorkingCopy,
  restoreAgent,
  runAgentSafetyCheck,
  saveAgentWorkingCopy,
  setManagedAgentResourceStatus,
  updateAgentForkPolicy,
  type AgentAuthoringCatalog,
  type AgentExactSkillGrant,
  type AgentSafetyCheckReport,
  type AgentWorkingCopyDetail,
} from "@/lib/agents-api";
import { ApiError } from "@/lib/api-client";
import { agentManagementReturnHref } from "@/lib/agent-navigation";
import { listTeamPlugins } from "@/lib/team-plugins-api";
import { fetchTeamDirectory, fetchTeamGroups } from "@/lib/content-share-api";
import { AgentReleaseManager, agentManagerLocation } from "./agent-release-manager";
import { handoffAgentToNewChat } from "@/lib/composer-handoff";

const versionWorkbenchMock = vi.hoisted(() => ({
  availability: "disabled" as "enabled" | "disabled",
  resultAt: null as string | null,
  workbench: null as Record<string, unknown> | null,
}));
const personalMcpMock = vi.hoisted(() => ({ api: vi.fn() }));

vi.mock("./agent-eval-panel", () => ({ AgentEvalPanel: ({ onUnsavedChange, redesigned }: { onUnsavedChange?: (count: number) => void; redesigned?: boolean }) => {
  const [draftCase, setDraftCase] = useState("");
  // Like the real suite editor, the redesigned page hears how many cases are unsaved.
  return <input aria-label="评测用例草稿" data-redesigned={redesigned || undefined} value={draftCase} onChange={(event) => { setDraftCase(event.target.value); onUnsavedChange?.(event.target.value ? 1 : 0); }} />;
} }));
vi.mock("@/lib/feedback-candidates-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/feedback-candidates-api")>("@/lib/feedback-candidates-api");
  return { ...actual, redraftFeedbackCandidate: vi.fn() };
});
vi.mock("@/lib/composer-handoff", () => ({ handoffAgentToNewChat: vi.fn() }));
vi.mock("./agent-localization-panel", () => ({ AgentLocalizationPanel: () => null }));
vi.mock("./agent-taxonomy-panel", () => ({ AgentTaxonomyPanel: () => null }));
vi.mock("./agent-version-workbench", () => ({ AGENT_PENDING_ANCHOR: "agent-pending-changes", AgentVersionWorkbenchPanel: ({ onAvailability, onResultWaiting, onWorkbench, view, agentName, releaseBar, layout, proposalsSlot }: { onAvailability: (availability: "enabled" | "disabled") => void; onResultWaiting?: (resultAt: string | null) => void; onWorkbench?: (workbench: never) => void; view: string; agentName: string; releaseBar?: { shared: boolean; dirty: boolean } | null; layout?: string; proposalsSlot?: HTMLElement | null }) => {
  // Like the real workbench, availability is probed once when the panel mounts.
  const [availability] = useState(() => versionWorkbenchMock.availability);
  useEffect(() => onAvailability(availability), [availability, onAvailability]);
  useEffect(() => onResultWaiting?.(versionWorkbenchMock.resultAt), [onResultWaiting]);
  useEffect(() => { if (versionWorkbenchMock.workbench) onWorkbench?.(versionWorkbenchMock.workbench as never); }, [onWorkbench]);
  return <>
    {proposalsSlot ? createPortal(<p data-testid="pending-proposals">pending proposals</p>, proposalsSlot) : null}
    <div data-testid="version-workbench-view" data-view={view} data-agent-name={agentName} data-layout={layout} data-release-bar={releaseBar ? (releaseBar.shared ? "shared" : "private") : "off"} />
  </>;
} }));

vi.mock("@/lib/content-share-api", () => ({
  fetchTeamDirectory: vi.fn().mockResolvedValue({ items: [] }),
  fetchTeamGroups: vi.fn().mockResolvedValue({ items: [] }),
}));

vi.mock("@/lib/agents-api", () => ({
  archiveAgent: vi.fn(),
  createAgentRollback: vi.fn(),
  getAgentAuthoringCatalog: vi.fn(),
  getAgentEvalManager: vi.fn(),
  getAgentKnowledgeSources: vi.fn().mockResolvedValue({ enabled: false, available: true, items: [], selected_items: [], total: 0, max_selected: 64 }),
  getAgentKnowledgeBaseSources: vi.fn().mockResolvedValue({ enabled: false, state: "disabled", max_selected: 32, groups: [], selected_items: [] }),
  getAgentChangeProposal: vi.fn(),
  getAgentOptionalSkillCatalog: vi.fn().mockResolvedValue({ kind: "agent_optional_skill_catalog", schema_version: 1, agent_id: "osa_1", items: [], next_offset: null }),
  getAgentForkSettings: vi.fn(),
  getAgentWorkingCopy: vi.fn(),
  listAgentReleases: vi.fn(),
  publishAgentWorkingCopy: vi.fn(),
  restoreAgent: vi.fn(),
  runAgentSafetyCheck: vi.fn(),
  saveAgentWorkingCopy: vi.fn(),
  setManagedAgentResourceStatus: vi.fn(),
  updateAgentForkPolicy: vi.fn(),
}));

vi.mock("@/lib/team-plugins-api", () => ({
  listTeamPlugins: vi.fn(),
}));

vi.mock("@/lib/personal-mcp-api", () => ({ personalMcpApi: personalMcpMock.api }));

const spaceSelection = vi.hoisted(() => ({ activeId: "ws_1" as string | null }));
vi.mock("@/lib/use-space", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/use-space")>(),
  useSpaceSelection: () => ({ activeId: spaceSelection.activeId, items: [], loading: false, error: null, setActiveId: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/lib/use-app-router", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/use-app-router")>(),
  useAppRouter: () => ({ push: vi.fn() }),
}));

const GRANT: AgentExactSkillGrant = {
  distribution: "reference",
  permissions: ["read"],
  revision: `sha256:${"1".repeat(64)}`,
  skill_ref: { id: "builtin:pptx", kind: "builtin" as const, name: "pptx" },
};

const CATALOG: AgentAuthoringCatalog = {
  kind: "agent_authoring_catalog",
  schema_version: 2,
  fingerprint: `sha256:${"2".repeat(64)}`,
  behavior_catalog_fingerprint: `sha256:${"4".repeat(64)}`,
  risk_registry_version: "risk-v1",
  model_policy: {
    allowed_roles: ["analyst"],
    effective_role: "analyst",
    locked: true,
    policy_version: "team-agent-model-policy-v1",
  },
  primary_capabilities: [{
    exact_ref: "cap_report@1",
    capability_id: "cap_report",
    version: 1,
    category: "artifact",
    display_name: "撰写报告",
    description: "形成结构清晰、可复核的报告。",
    display_name_en: "Write reports",
    description_en: "Produce structured, reviewable reports.",
    selectable: true,
    eligible_role_ids: ["knowledge"],
    verification_state: "reviewed",
    reason_codes: [],
    output_contract_refs: ["report.document.v1"],
  }],
  tools: [{
    stable_ref: "bi_query",
    display_name: "Query data",
    description: "Query data available to the current operator.",
    source_kind: "native",
    source_display_name: "Bowhead",
    capability_classes: ["data_query"],
    risk: "read",
    selectable: true,
    locked_reason: null,
    approval_required: false,
    confirmation_summary: null,
  }],
  skills: [{
    name: "pptx",
    display_name: "Presentations",
    description: "Create a presentation.",
    source_kind: "builtin",
    linked_tools: ["bi_query"],
    allowed_audiences: ["private", "custom", "teamwide"],
    grant: GRANT,
  }],
};

function detail(overrides: Partial<AgentWorkingCopyDetail> = {}): AgentWorkingCopyDetail {
  return {
    kind: "agent_working_copy_detail",
    schema_version: 1,
    agent_id: "osa_1",
    aggregate_row_version: 4,
    aggregate: { name: "finance-helper", status: "enabled", lifecycle_state: "active" },
    live: {
      release_id: "arl_1",
      release_sequence: 1,
      revision_id: "arv_1",
      revision_kind: "imported_baseline",
      definition: {
        system_prompt: "Analyze the monthly result.",
        max_iterations: 10,
        tool_refs_json: JSON.stringify(["bi_query"]),
        skills_json: JSON.stringify(["pptx"]),
      },
      listing: { display_name: "Finance Helper", description: "Explains monthly performance." },
      audience: { schema_version: 1, effective_mode: "private", user_ids: [], group_ids: [] },
      activated_at: "2026-09-03T00:00:00Z",
    },
    working_copy: null,
    pending_candidate: null,
    actions: { edit: true, publish: false, enable: false, disable: true, archive: true, restore: false },
    ...overrides,
  };
}

const WORKING_COPY: NonNullable<AgentWorkingCopyDetail["working_copy"]> = {
  id: "awc_1",
  base_release_id: "arl_1",
  definition: {
    system_prompt: "Analyze the monthly result.",
    max_iterations: 10,
    tool_refs_json: JSON.stringify(["bi_query"]),
    skills_json: JSON.stringify(["pptx"]),
  },
  listing: { display_name: "Finance Helper", description: "Explains monthly performance." },
  audience: { schema_version: 1, effective_mode: "teamwide", user_ids: [], group_ids: [] },
  validation: {},
  change_kind: "authored",
  rollback_source_release_id: null,
  row_version: 2,
  updated_at: "2026-09-04T00:00:00Z",
};

const SAFETY_PASSED: AgentSafetyCheckReport = {
  kind: "agent_safety_check_report",
  schema_version: 1,
  id: "asc_1",
  agent_id: "osa_1",
  subject: { kind: "working_copy", ref: "awc_1", content_hash: `sha256:${"2".repeat(64)}`, working_copy_row_version: 2 },
  status: "pass",
  deterministic: { status: "pass", reason_codes: [] },
  semantic: { status: "pass", reason_codes: [] },
  summary: { status: "pass", reason_codes: [] },
  created_at: "2026-09-04T00:00:00Z",
  actions: { admin_override: false, publish: true },
};

describe("AgentReleaseManager", () => {
  // Configure is one page of three sections: "What it does" and "What it can use" start open,
  // "Who can use it" starts folded, and the resource catalog opens in a drawer.
  async function openConfigView(name: string) {
    await screen.findByRole("tablist");
    const who: Record<string, RegExp> = {
      "可见范围": /^谁能用、怎么上架/,
      "介绍与高级": /^谁能用、怎么上架/,
      "Listing details and advanced": /^Who can use it and how it's listed/,
    };
    if (!who[name]) return;
    const header = await screen.findByRole("button", { name: who[name] });
    if (header.getAttribute("aria-expanded") === "false") fireEvent.click(header);
  }

  async function openResourceCatalog() {
    fireEvent.click(await screen.findByRole("button", { name: "添加…" }));
    return screen.findByRole("dialog", { name: "添加插件、工具或技能" });
  }

  function closeResourceCatalog() {
    fireEvent.click(within(screen.getByRole("dialog", { name: "添加插件、工具或技能" })).getByRole("button", { name: "取消" }));
  }

  beforeEach(() => {
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1");
    versionWorkbenchMock.availability = "disabled";
    versionWorkbenchMock.resultAt = null;
    versionWorkbenchMock.workbench = null;
    personalMcpMock.api.mockImplementation(async (path: string) => path === "/agents/bindings" ? { agents: [] } : { enabled: false });
    vi.mocked(getAgentOptionalSkillCatalog).mockResolvedValue({ kind: "agent_optional_skill_catalog", schema_version: 1, agent_id: "osa_1", items: [], next_offset: null });
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(detail());
    vi.mocked(getAgentAuthoringCatalog).mockResolvedValue(CATALOG);
    vi.mocked(listTeamPlugins).mockResolvedValue([]);
    vi.mocked(getAgentEvalManager).mockResolvedValue({} as never);
    vi.mocked(listAgentReleases).mockResolvedValue({
      kind: "agent_release_history",
      schema_version: 1,
      agent_id: "osa_1",
      items: [],
    });
    vi.mocked(getAgentForkSettings).mockResolvedValue({
      kind: "agent_fork_settings",
      schema_version: 1,
      agent_id: "osa_1",
      policy: { policy: "not_allowed", row_version: 0, updated_at: null },
      lineage: null,
    });
    vi.mocked(updateAgentForkPolicy).mockResolvedValue({
      agent_id: "osa_1",
      policy: "recipients",
      row_version: 1,
      updated_at: "2026-09-06T00:00:00Z",
    });
    vi.mocked(saveAgentWorkingCopy).mockResolvedValue({
      kind: "agent_working_copy",
      schema_version: 1,
      id: "awc_1",
      agent_id: "osa_1",
      base_release_id: "arl_1",
      definition: {},
      listing: {},
      audience: { schema_version: 1, effective_mode: "private", user_ids: [], group_ids: [] },
      row_version: 1,
      updated_at: "2026-09-03T00:00:00Z",
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("shows the personal tool note beside shared audience choices only for a bound Agent", async () => {
    personalMcpMock.api.mockImplementation(async (path: string) => path === "/agents/bindings" ? {
      agents: [{ id: "osa_1", display_name: "Finance Helper", slug: "finance-helper", revision_id: "arv_1", tool_ids_json: '["pmt_1"]', binding_version: 1 }],
    } : { enabled: false });
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    await openConfigView("可见范围");
    expect(screen.queryByText("已绑定个人工具")).toBeNull();
    expect(personalMcpMock.api).not.toHaveBeenCalledWith("/agents/bindings");

    fireEvent.click(screen.getByRole("radio", { name: "指定成员或群组" }));
    const note = (await screen.findByText("已绑定个人工具")).closest(".am-release-audience-personal-tools");
    expect(note?.getAttribute("role")).toBe("status");
    expect(note?.textContent).toContain("其他成员运行时不会获得它们");
    fireEvent.click(screen.getByRole("radio", { name: "全团队" }));
    expect(note?.textContent).toContain("只能使用自己有权限的其他工具");
    fireEvent.click(screen.getByRole("radio", { name: "仅自己" }));
    expect(screen.queryByText("已绑定个人工具")).toBeNull();
  });

  it("omits the personal tool note when this Agent has no binding", async () => {
    personalMcpMock.api.mockImplementation(async (path: string) => path === "/agents/bindings" ? {
      agents: [
        { id: "osa_1", display_name: "Finance Helper", slug: "finance-helper", revision_id: "arv_1", tool_ids_json: "[]", binding_version: 0 },
        { id: "osa_other", display_name: "Other", slug: "other", revision_id: "arv_2", tool_ids_json: '["pmt_2"]', binding_version: 1 },
      ],
    } : { enabled: false });
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    await openConfigView("可见范围");
    fireEvent.click(screen.getByRole("radio", { name: "全团队" }));
    await waitFor(() => expect(personalMcpMock.api).toHaveBeenCalledWith("/agents/bindings"));
    expect(screen.queryByText("已绑定个人工具")).toBeNull();
  });

  it("hosts original configuration without changing the Chat URL and guards retained input", async () => {
    window.history.replaceState(null, "", "/s/s_original/?section=automation");
    const controllerRef = { current: null as { requestClose: () => void } | null };
    const onClose = vi.fn();
    const hosted = { controllerRef, onClose, onActivate: vi.fn(), onSaved: vi.fn(), readOnly: false };
    let setReadOnly!: (value: boolean) => void;
    function Host() { const [readOnly, change] = useState(false); setReadOnly = change;
      return <AgentReleaseManager agentId="osa_1" hosted={{ ...hosted, readOnly }} />; }
    renderIntl(<Host />);
    const prompt = await screen.findByDisplayValue("Analyze the monthly result.");
    fireEvent.change(prompt, { target: { value: "Retained original input" } });
    fireEvent.click(screen.getByRole("button", { name: /^谁能用、怎么上架/ }));
    expect(window.location.pathname).toBe("/s/s_original/");
    expect(window.location.search).toBe("?section=automation");
    expect(screen.getByDisplayValue("Retained original input")).toBeTruthy();
    // The canvas has no Release switch: Coach's changes sit above the configuration, the release check below.
    expect(screen.getByTestId("version-workbench-view").getAttribute("data-view")).toBe("canvas");
    expect(screen.queryByRole("radio", { name: "应用" })).toBeNull();
    act(() => controllerRef.current?.requestClose());
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "继续编辑" }));
    expect(onClose).not.toHaveBeenCalled();
    act(() => setReadOnly(true));
    expect(screen.getByDisplayValue("Retained original input").matches(":disabled")).toBe(true);
  });

  it("lets Chat save or discard the hosted editor's input through its port", async () => {
    const controllerRef = { current: null as import("@/lib/coach-canvas-target").CoachEditorPort | null };
    vi.mocked(saveAgentWorkingCopy).mockResolvedValue({} as never);
    renderIntl(<AgentReleaseManager agentId="osa_1" hosted={{ controllerRef, onClose: vi.fn(), onActivate: vi.fn(), onSaved: vi.fn(), readOnly: false }} />);
    fireEvent.change(await screen.findByDisplayValue("Analyze the monthly result."), { target: { value: "Edited in canvas." } });
    expect(controllerRef.current?.capture?.()?.dirty).toBe(true);
    let saved: boolean | undefined;
    await act(async () => { saved = await controllerRef.current!.save!(); });
    expect(saved).toBe(true);
    expect(saveAgentWorkingCopy).toHaveBeenCalledWith("osa_1", expect.objectContaining({
      definition: expect.objectContaining({ system_prompt: "Edited in canvas." }),
    }));

    // The mocked server answers with its original draft after the save, so edit whatever it shows now.
    fireEvent.change(screen.getByRole("textbox", { name: "智能体指令" }), { target: { value: "Throw this away." } });
    let discarded: Promise<boolean> | undefined;
    act(() => { discarded = controllerRef.current!.discard!(); });
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "放弃修改" }));
    expect(await discarded).toBe(true);
    await waitFor(() => expect(screen.queryByDisplayValue("Throw this away.")).toBeNull());
  });

  it("says the saved draft stays when the Canvas footer discards edits, since nothing closes", async () => {
    renderIntl(<AgentReleaseManager agentId="osa_1" hosted={{ controllerRef: { current: null }, onClose: vi.fn(), onActivate: vi.fn(), onSaved: vi.fn(), readOnly: false }} />);
    fireEvent.change(await screen.findByDisplayValue("Analyze the monthly result."), { target: { value: "Throw this away." } });
    fireEvent.click(screen.getByRole("button", { name: "放弃" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("已保存的草稿不受影响");
    expect(dialog.textContent).not.toContain("关闭后");
    fireEvent.click(within(dialog).getByRole("button", { name: "放弃修改" }));
    await waitFor(() => expect(screen.queryByDisplayValue("Throw this away.")).toBeNull());
  });

  it("preserves input and the original version after a hosted save conflict", async () => {
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(detail({ working_copy: WORKING_COPY }));
    vi.mocked(saveAgentWorkingCopy).mockRejectedValueOnce(new ApiError(409, "Original baseline changed"));
    const onSaved = vi.fn();
    renderIntl(<AgentReleaseManager agentId="osa_1" hosted={{ readOnly: false, controllerRef: { current: null },
      onActivate: vi.fn(), onClose: vi.fn(), onSaved }} />);
    fireEvent.change(await screen.findByDisplayValue("Analyze the monthly result."), { target: { value: "Keep my focused edit" } });
    // Hosted in Canvas the working copy saves through the shared save bar (D10).
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("无法确认草稿是否已保存，请核对当前版本后再试。");
    expect(screen.queryByText("Original baseline changed")).toBeNull();
    expect(screen.getByDisplayValue("Keep my focused edit")).toBeTruthy();
    expect(vi.mocked(saveAgentWorkingCopy).mock.calls[0][1].expected_row_version).toBe(WORKING_COPY.row_version);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("blocks close during the original save and ignores its result after disposal", async () => {
    let finish!: () => void;
    vi.mocked(saveAgentWorkingCopy).mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({} as never); }));
    const controllerRef = { current: null as { requestClose: () => void } | null };
    const onClose = vi.fn(); const onSaved = vi.fn();
    const view = renderIntl(<AgentReleaseManager agentId="osa_1" hosted={{ readOnly: false, controllerRef,
      onActivate: vi.fn(), onClose, onSaved }} />);
    const prompt = await screen.findByDisplayValue("Analyze the monthly result.");
    fireEvent.change(prompt, { target: { value: "Pending write" } });
    // Hosted in Canvas the working copy saves through the shared save bar (D10).
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalledTimes(1));
    expect(prompt.matches(":disabled")).toBe(true);
    act(() => controllerRef.current?.requestClose());
    expect(onClose).not.toHaveBeenCalled();
    view.unmount();
    await act(async () => finish());
    expect(onSaved).not.toHaveBeenCalled();
    expect(getAgentWorkingCopy).toHaveBeenCalledTimes(1);
  });

  it("creates the first working copy without dropping legacy Tool and Skill selections", async () => {
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    const save = await screen.findByRole("button", { name: "保存草稿" });
    expect(screen.getByText("需要的工具：Query data")).toBeTruthy();
    expect(save.hasAttribute("disabled")).toBe(false);
    fireEvent.click(save);

    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalledWith(
      "osa_1",
      expect.objectContaining({
        definition: expect.objectContaining({
          tool_refs: ["bi_query"],
          skill_grants: [GRANT],
        }),
        expected_row_version: null,
      }),
    ));
  });

  it("saves a selected team Plugin by stable ID", async () => {
    vi.mocked(listTeamPlugins).mockResolvedValue([{
      id: "tcap_research",
      team_id: "team_1",
      name: "Research",
      description: "Research resources",
      status: "active",
      revision: 1,
      row_version: 1,
      content_hash: `sha256:${"a".repeat(64)}`,
      tool_refs: ["bi_query"],
      skill_grants: [],
      agent_count: 0,
    }]);
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    const capabilities = await screen.findByRole("region", { name: "插件" });
    expect(within(capabilities).getByText("选择插件后，智能体会在下一次执行时使用管理员发布的最新工具和技能组合。")).toBeTruthy();
    fireEvent.click(within(capabilities).getByRole("checkbox", { name: /Research/ }));
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalledWith(
      "osa_1",
      expect.objectContaining({
        definition: expect.objectContaining({ capability_ids: ["tcap_research"] }),
      }),
    ));
  });

  it("saves the built-in tool guidance toggle into the definition only when it is on", async () => {
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    const toggle = await screen.findByRole("checkbox", { name: /内置工具使用规范/ });
    expect((toggle as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText(/发布版本后生效/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalledTimes(1));
    expect(vi.mocked(saveAgentWorkingCopy).mock.calls[0][1].definition).not.toHaveProperty("capability_protocol_block");

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalledTimes(2));
    expect(vi.mocked(saveAgentWorkingCopy).mock.calls[1][1].definition).toMatchObject({ capability_protocol_block: true });
  });

  it("loads an enabled built-in tool guidance toggle from the live definition and can turn it off", async () => {
    const original = detail();
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(detail({
      live: { ...original.live, definition: { ...original.live.definition, capability_protocol_block: true } },
    }));
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    const toggle = await screen.findByRole("checkbox", { name: /内置工具使用规范/ });
    expect((toggle as HTMLInputElement).checked).toBe(true);

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalledTimes(1));
    expect(vi.mocked(saveAgentWorkingCopy).mock.calls[0][1].definition).not.toHaveProperty("capability_protocol_block");
  });

  it("does not restore a deleted Plugin from a historical live definition", async () => {
    const original = detail();
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(detail({
      live: { ...original.live, definition: { ...original.live.definition, capability_ids: ["tcap_deleted"] } },
    }));
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    await screen.findByRole("textbox", { name: "智能体指令" });
    expect(screen.queryByText("tcap_deleted")).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "智能体指令" }), { target: { value: "Use current data." } });
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalledWith(
      "osa_1", expect.objectContaining({ definition: expect.objectContaining({ capability_ids: [] }) }),
    ));
  });

  it("distinguishes a new Agent's missing working copy from browser-only edits", async () => {
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    expect(await screen.findByText("你在看已发布的 v1。保存后会生成草稿；发布前，大家用的仍是 v1。")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "发布" }));
    expect(screen.getByText("还没有可以发布的草稿。请先到配置页保存草稿，再准备候选。")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "配置" }));
    fireEvent.change(screen.getByRole("textbox", { name: "智能体指令" }), {
      target: { value: "Use only the user's current input." },
    });
    expect(screen.getByText("修改还没保存。保存后进入草稿，v1 不变。")).toBeTruthy();
  });

  it("asks an older Agent without a one-line description for one before its next save (IA P3 decision 2)", async () => {
    const base = detail();
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(detail({ live: { ...base.live, listing: { display_name: "Finance Helper", description: "" } } }));
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    const description = await screen.findByRole("textbox", { name: "一句话介绍" });
    // Under the field, and as the section's problem.
    expect(screen.getAllByText("保存前请填写一句话介绍。").length).toBeGreaterThan(0);
    expect(description.getAttribute("aria-invalid")).toBe("true");
    const save = screen.getByRole("button", { name: "保存草稿" });
    expect(save.matches(":disabled")).toBe(true);
    fireEvent.change(description, { target: { value: "Explains monthly performance." } });
    expect(screen.queryAllByText("保存前请填写一句话介绍。")).toEqual([]);
    expect(save.matches(":disabled")).toBe(false);
  });

  it("saves an Agent without resources after the text-only confirmation where the Team allows it (IA P3 F3)", async () => {
    vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({ ...CATALOG, text_only_allowed: true });
    const empty = detail();
    empty.live.definition.tool_refs_json = JSON.stringify([]);
    empty.live.definition.skills_json = JSON.stringify([]);
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(empty);
    vi.mocked(saveAgentWorkingCopy).mockResolvedValue(undefined as never);
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    const confirm = await screen.findByRole("checkbox", { name: "我确认此智能体只处理提供的文字，不读取外部资料。" });
    const save = screen.getByRole("button", { name: "保存草稿" });
    // A text-only Agent can save a name change: it was confirmed when it was saved without resources.
    fireEvent.change(screen.getByRole("textbox", { name: "展示名称" }), { target: { value: "Text helper" } });
    expect(save.matches(":disabled")).toBe(false);
    fireEvent.click(confirm);
    expect(screen.getAllByText("保存前请确认它只处理你提供的文字。").length).toBeGreaterThan(0);
    expect(save.matches(":disabled")).toBe(true);
    fireEvent.click(confirm);
    fireEvent.click(save);
    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalledWith("osa_1", expect.objectContaining({
      definition: expect.objectContaining({ tool_refs: [], skill_grants: [] }),
      listing: expect.objectContaining({ display_name: "Text helper" }),
    })));
  });

  it("still needs a resource where the Team does not allow text-only Agents", async () => {
    const empty = detail();
    empty.live.definition.tool_refs_json = JSON.stringify([]);
    empty.live.definition.skills_json = JSON.stringify([]);
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(empty);
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    fireEvent.change(await screen.findByRole("textbox", { name: "展示名称" }), { target: { value: "Text helper" } });
    expect(screen.getByRole("button", { name: "保存草稿" }).matches(":disabled")).toBe(true);
    expect(screen.getAllByText("至少选一个工具或技能，智能体才有能做的事。").length).toBeGreaterThan(0);
    expect(screen.queryByRole("checkbox", { name: /只处理提供的文字/ })).toBeNull();
  });

  it("heads an archived Agent as read-only history instead of the draft editor", async () => {
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(detail({
      aggregate: { name: "finance-helper", status: "disabled", lifecycle_state: "archived" },
      actions: { edit: false, publish: false, enable: false, disable: false, archive: false, restore: true },
    }));
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    expect(await screen.findByRole("heading", { name: "智能体配置" })).toBeTruthy();
    expect(screen.getByText("已归档 · 只读")).toBeTruthy();
    expect(screen.getByText("最后发布 v1 · 已归档")).toBeTruthy();
    expect(screen.queryByText(/^已发布 v1 · /)).toBeNull();
    expect(screen.queryByRole("heading", { name: "编辑智能体配置" })).toBeNull();
    expect(screen.queryByText("草稿", { selector: ".am-release-task-heading span" })).toBeNull();
  });

  it("hands the workbench the release bar host and drops the Configure rail's save card (FEATURE_AGENT_RELEASE_BAR)", async () => {
    setAgentReleaseBarCapabilityForTest(true);
    try {
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      const panel = await screen.findByTestId("version-workbench-view");
      expect(panel.dataset.releaseBar).toBe("private");
      expect(document.querySelector(".am-release-sidebar")).toBeNull();
      expect(document.querySelector(".am-rb-slot")).not.toBeNull();
      expect(screen.getByRole("tab", { name: "版本" })).toBeTruthy();
    } finally {
      setAgentReleaseBarCapabilityForTest(null);
    }
  });

  it("gives the Canvas-hosted editor the release band and keeps its own save bar (FEATURE_AGENT_RELEASE_BAR)", async () => {
    setAgentReleaseBarCapabilityForTest(true);
    try {
      const hosted = { controllerRef: { current: null }, onClose: vi.fn(), onActivate: vi.fn(), onSaved: vi.fn(), readOnly: false };
      renderIntl(<AgentReleaseManager agentId="osa_1" hosted={hosted} />);
      const prompt = await screen.findByDisplayValue("Analyze the monthly result.");
      fireEvent.change(prompt, { target: { value: "Changed in the canvas" } });
      expect(screen.getByTestId("version-workbench-view").dataset.releaseBar).toBe("private");
      expect(document.querySelector(".am-rb-slot")).not.toBeNull();
      // Saving stays with the Canvas save bar; the band never offers a second Save.
      expect(screen.getAllByRole("button", { name: "保存" }).length).toBeGreaterThan(0);
    } finally {
      setAgentReleaseBarCapabilityForTest(null);
    }
  });

  it("shows an archived Agent's release bar with restore instead of the header button (FEATURE_AGENT_RELEASE_BAR)", async () => {
    setAgentReleaseBarCapabilityForTest(true);
    try {
      vi.mocked(getAgentWorkingCopy).mockResolvedValue(detail({
        aggregate: { name: "finance-helper", status: "disabled", lifecycle_state: "archived" },
        actions: { edit: false, publish: false, enable: false, disable: false, archive: false, restore: true },
      }));
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      const region = await screen.findByRole("region", { name: "发布进度" });
      expect(within(region).getByText("已归档 · 配置只读")).toBeTruthy();
      expect(within(region).getByRole("button", { name: "取消归档" })).toBeTruthy();
      expect(document.querySelector(".am-release-resource-actions .settings-button--primary")).toBeNull();
    } finally {
      setAgentReleaseBarCapabilityForTest(null);
    }
  });

  it("keeps a private Agent's Configure in plain words and folds the main responsibility under Advanced", async () => {
    const view = renderIntl(<AgentReleaseManager agentId="osa_1" />);
    expect(await screen.findByRole("heading", { name: "工作说明" })).toBeTruthy();
    expect(screen.getByText("写清它负责什么、什么算做完、哪些事不能做。")).toBeTruthy();
    const advanced = view.container.querySelector(".am-config-advanced details") as HTMLDetailsElement;
    expect(advanced.open).toBe(false);
    expect(advanced.querySelector("summary")!.textContent).toBe("高级可选");
    // Nothing a private Owner needs at first: no Outcome, Lead, result contract, Live or working copy outside Advanced.
    const visible = [...view.container.querySelectorAll(".am-release-layout *")]
      .filter((element) => !element.closest(".am-config-advanced details:not([open]) > :not(summary)") && element.children.length === 0)
      .map((element) => element.textContent ?? "").join(" ");
    expect(visible).not.toMatch(/Outcome|Lead|结果契约|Live|工作副本|审批人/);
    const summary = view.container.querySelector(".am-config-summary")!;
    expect([...summary.querySelectorAll("dt")].map((term) => term.textContent)).toEqual(["提示词", "能用什么", "谁能用"]);
    expect(within(advanced).getByText("向团队承诺它能稳定完成的一类工作。私有智能体一般不需要。只有已验证的职责可以选。")).toBeTruthy();
  });

  it("opens Advanced for a shared Agent with a main responsibility and starts with what reviewers see", async () => {
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(detail({
      working_copy: { ...WORKING_COPY, definition: { ...WORKING_COPY.definition, primary_capability_ref: "cap_report@1" } },
    }));
    const view = renderIntl(<AgentReleaseManager agentId="osa_1" />, { locale: "en-US" });
    await screen.findByRole("heading", { name: "Instructions" });
    const advanced = view.container.querySelector(".am-config-advanced details") as HTMLDetailsElement;
    await waitFor(() => expect(advanced.open).toBe(true));
    expect(advanced.querySelector("summary")!.textContent).toBe("AdvancedMain responsibility: Write reports");
    const note = within(advanced).getByRole("note");
    expect(note.textContent).toBe("After you submit, reviewers see the candidate's safety-related changes; they never see your unsubmitted draft.");
    expect(within(advanced).getByText("Lead (the main agent) hands this kind of work to it. Only verified responsibilities can be chosen.")).toBeTruthy();
    expect([...view.container.querySelectorAll(".am-config-summary dt")].map((term) => term.textContent)).toEqual(["Prompt", "Main responsibility", "What it can use", "Who can use it"]);
  });

  it("shows one task at a time, with evaluation suites as their own tab", async () => {
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    const release = await screen.findByRole("tab", { name: "发布" });
    expect(screen.getByText(/^已发布 v1 · /)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "智能体介绍" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "一句话介绍" })).toBeTruthy();
    fireEvent.click(release);
    expect(release.getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("textbox", { name: "一句话介绍" })).toBeNull();
    // Version history lives under the release card instead of its own tab.
    expect(screen.getByRole("heading", { name: "版本历史" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("tab", { name: "评测" }));
    expect(new URLSearchParams(window.location.search).get("section")).toBe("evaluate");
  });

  it("marks Release while a result waits, until this viewer opens it", async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) });
    versionWorkbenchMock.resultAt = "2026-10-18T08:00:00+00:00";
    const first = renderIntl(<AgentReleaseManager agentId="osa_1" />);
    const release = await screen.findByRole("tab", { name: /^发布/ });
    expect(within(release).getByRole("img", { name: "有结果待处理" })).toBeTruthy();
    fireEvent.click(release);
    expect(within(release).queryByRole("img", { name: "有结果待处理" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /^配置/ }));
    expect(within(screen.getByRole("tab", { name: /^发布/ })).queryByRole("img")).toBeNull();
    first.unmount();
    // Seen is remembered per viewer; a newer result marks the tab again.
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    expect(within(await screen.findByRole("tab", { name: /^发布/ })).queryByRole("img")).toBeNull();
    cleanup();
    versionWorkbenchMock.resultAt = "2026-10-18T09:00:00+00:00";
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    expect(within(await screen.findByRole("tab", { name: /^发布/ })).getByRole("img", { name: "有结果待处理" })).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("keeps the Agent and the management return in the URL when switching tabs", async () => {
    // return_view=team is the 团队智能体 tab (025fd8dba); 待审批 is return_view=pending.
    const returnHref = "/agents/manage/team/";
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1&return_view=team");
    renderIntl(<AgentReleaseManager agentId="osa_1" returnHref={returnHref} />);
    fireEvent.click(await screen.findByRole("tab", { name: "发布" }));
    const params = new URLSearchParams(window.location.search);
    expect(params.get("section")).toBe("release");
    expect(params.get("agent_id")).toBe("osa_1");
    expect(agentManagementReturnHref(window.location.search)).toBe(returnHref);
  });

  it("shows Configure as three sections, with who can use it folded until opened", async () => {
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    expect(await screen.findByRole("textbox", { name: "智能体指令" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /撰写报告/ })).toBeTruthy();
    expect(screen.queryByRole("searchbox", { name: "搜索 Skill" })).toBeNull();
    const who = screen.getByRole("button", { name: /^谁能用、怎么上架/ });
    expect(who.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(who);
    expect(who.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("radio", { name: "仅自己" })).toBeTruthy();
  });

  it("searches and adds a Skill from an explicit resource catalog", async () => {
    const toolsOnly = detail();
    toolsOnly.live.definition.skills_json = JSON.stringify([]);
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(toolsOnly);
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    await openResourceCatalog();
    // One search over Plugins, Tools and Skills; no kind switch.
    expect(screen.queryByRole("radio", { name: "添加 Skill" })).toBeNull();
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索插件、工具、技能" }), { target: { value: "presentation" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Presentations/ }));
    closeResourceCatalog();

    expect(screen.getByText("当前已添加 0 个插件、1 个技能、0 个团队连接和 1 个内置工具（含插件带来的）。连接内的具体能力会在保存时固化。")).toBeTruthy();
    expect(screen.getByRole("button", { name: "保存草稿" }).hasAttribute("disabled")).toBe(false);
  });

  it("counts what a selected Plugin brings in every resource summary instead of saying nothing was added", async () => {
    const pluginOnly = detail();
    pluginOnly.live.definition.tool_refs_json = JSON.stringify([]);
    pluginOnly.live.definition.skills_json = JSON.stringify([]);
    pluginOnly.live.definition.builtin_plugin_ids = JSON.stringify(["builtin:code"]);
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(pluginOnly);
    vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({
      ...CATALOG,
      plugins: {
        builtin: [{
          id: "builtin:code",
          name: "code",
          version: 1,
          tools: ["python_sandbox", "bi_query"],
          ready: true,
          unavailable_tools: [],
          selectable: true,
          locked_reason: null,
          team_disabled: false,
          family: "general",
          listing: { "zh-CN": { name: "代码计算", description: "运行代码完成计算" } },
          prompt_modules: [],
        }],
        team: [],
      },
    });
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    expect(await screen.findByText("当前已添加 1 个插件、0 个技能、0 个团队连接和 2 个内置工具（含插件带来的）。连接内的具体能力会在保存时固化。")).toBeTruthy();
    expect(screen.getByText("这个智能体能用的资源都来自上方已选的插件：代码计算。在上方取消勾选插件即可移除它带来的资源。")).toBeTruthy();
    expect(screen.queryByText("还没有添加执行资源")).toBeNull();
    // The section summary and the save card state the same counts, with the creation receipt's rule: the Plugin
    // counts once, not as its two Tools, and only the kinds present are named (no "0 Skills / 2 Tools").
    expect(screen.getAllByText("1 个插件")).toHaveLength(2);
  });

  it("finds Plugins in the one catalog search and selects Email with its consequence line", async () => {
    vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({
      ...CATALOG,
      plugins: {
        builtin: [{
          id: "builtin:email",
          name: "email",
          version: 1,
          tools: ["send_email"],
          ready: true,
          unavailable_tools: [],
          selectable: true,
          locked_reason: null,
          team_disabled: false,
          family: "general",
          listing: { "zh-CN": { name: "邮件", description: "发邮件", use_when: "要把结果发邮件给别人时", example: "「发给 sales@example.com」" } },
          prompt_modules: [],
        }],
        team: [],
      },
    });
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    const dialog = await openResourceCatalog();
    fireEvent.change(within(dialog).getByRole("searchbox", { name: "搜索插件、工具、技能" }), { target: { value: "邮件" } });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /邮件/ }));
    closeResourceCatalog();
    expect(screen.getByText("选上后，这个智能体会直接发邮件，不再每次问你。")).toBeTruthy();

    const again = await openResourceCatalog();
    fireEvent.change(within(again).getByRole("searchbox", { name: "搜索插件、工具、技能" }), { target: { value: "发短信" } });
    expect(within(again).getByText("没有匹配「发短信」的插件、工具或技能")).toBeTruthy();
  });

  it("shows Skill dependencies and adds their exact grants together", async () => {
    const framework = {
      ...CATALOG.skills[0],
      name: "analyst-framework",
      display_name: "分析师框架",
      description: "通用分析骨架",
      linked_tools: [],
      required_skills: [],
      grant: { ...GRANT, skill_ref: { ...GRANT.skill_ref, id: "builtin:analyst-framework", name: "analyst-framework" } },
    };
    const method = {
      ...CATALOG.skills[0],
      name: "analyst-method-roe-dupont",
      display_name: "ROE 杜邦归因",
      description: "拆解 ROE 的经营与杠杆来源",
      linked_tools: [],
      required_skills: ["analyst-framework"],
      grant: { ...GRANT, skill_ref: { ...GRANT.skill_ref, id: "builtin:analyst-method-roe-dupont", name: "analyst-method-roe-dupont" } },
    };
    vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({ ...CATALOG, skills: [framework, method] });
    const noSkills = detail();
    noSkills.live.definition.skills_json = JSON.stringify([]);
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(noSkills);
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    await openResourceCatalog();
    expect(await screen.findByText("会同时添加：分析师框架")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: /ROE 杜邦归因/ }));
    closeResourceCatalog();

    expect(screen.getByText("当前已添加 0 个插件、2 个技能、0 个团队连接和 1 个内置工具（含插件带来的）。连接内的具体能力会在保存时固化。")).toBeTruthy();
    const frameworkCheckbox = screen.getAllByRole("checkbox").find((element) => (
      element.closest("label")?.querySelector("strong")?.textContent === "分析师框架"
    )) as HTMLInputElement;
    // Needed by the selected method: it stays focusable with its reason, and removing it is ignored.
    expect(frameworkCheckbox.getAttribute("aria-disabled")).toBe("true");
    expect(frameworkCheckbox.closest("label")?.textContent).toContain("被这些技能使用：ROE 杜邦归因");
    fireEvent.click(frameworkCheckbox);
    expect(frameworkCheckbox.checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalled());
    const savedGrants = vi.mocked(saveAgentWorkingCopy).mock.calls[0][1].definition.skill_grants as AgentExactSkillGrant[];
    expect(savedGrants.map((grant) => grant.skill_ref.name)).toEqual([
      "analyst-framework",
      "analyst-method-roe-dupont",
    ]);
  });

  it("selects a team Tool connection once and pins all of its current Tools on save", async () => {
    const datarcTools = [
      ["datarc_workspaces", "查看工作区"],
      ["datarc_schema", "查看数据结构"],
      ["datarc_query", "查询数据"],
    ].map(([operation, displayName]) => ({
      ...CATALOG.tools[0],
      stable_ref: `teammcp.ibt_full.${operation}`,
      display_name: displayName,
      description: `${displayName}说明`,
      source_kind: "team_mcp" as const,
      source_display_name: "北极九章 - 全功能",
      connection_id: "ibt_full",
    }));
    vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({ ...CATALOG, tools: [...CATALOG.tools, ...datarcTools] });
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    await openResourceCatalog();
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索插件、工具、技能" }), { target: { value: "全功能" } });
    const connectionCheckbox = screen.getByRole("checkbox", { name: "北极九章 - 全功能" });
    expect(screen.getAllByRole("checkbox", { name: "北极九章 - 全功能" })).toHaveLength(1);
    expect(connectionCheckbox.closest("article")?.querySelector('[data-source-icon="datarc"]')).toBeTruthy();
    fireEvent.click(screen.getByText("查看包含的能力"));
    expect(screen.getByText("查询数据")).toBeTruthy();
    expect(screen.getByRole("link", { name: "工具" }).getAttribute("href")).toBe("/capabilities/tools/?source=team");
    fireEvent.click(connectionCheckbox);
    closeResourceCatalog();
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));

    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalled());
    const definition = vi.mocked(saveAgentWorkingCopy).mock.calls[0][1].definition;
    expect(definition.team_tool_connections).toEqual(["ibt_full"]);
    expect(definition.tool_refs).toEqual([
      "bi_query",
      "teammcp.ibt_full.datarc_query",
      "teammcp.ibt_full.datarc_schema",
      "teammcp.ibt_full.datarc_workspaces",
    ]);
  });

  it("bounds a large Skill catalog and expands it on demand", async () => {
    const manySkills = Array.from({ length: 10 }, (_, index) => ({
      ...CATALOG.skills[0],
      name: `method-${index}`,
      display_name: `Method ${index}`,
      grant: {
        ...GRANT,
        skill_ref: { ...GRANT.skill_ref, id: `builtin:method-${index}`, name: `method-${index}` },
      },
    }));
    vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({ ...CATALOG, skills: manySkills });
    const toolsOnly = detail();
    toolsOnly.live.definition.skills_json = JSON.stringify([]);
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(toolsOnly);
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    await openResourceCatalog();
    expect(document.querySelectorAll('input[name="agent-skill"]')).toHaveLength(8);
    fireEvent.click(screen.getByRole("button", { name: "显示更多（剩余 2 项）" }));
    expect(document.querySelectorAll('input[name="agent-skill"]')).toHaveLength(10);
  });

  it("redirects an old configuration link to its section and keeps unsaved input across tabs", async () => {
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1&section=config&config_view=access");
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    const prompt = await screen.findByRole("textbox", { name: "智能体指令" });
    await waitFor(() => expect(window.location.search).toBe("?agent_id=osa_1&section=config&config_section=who"));
    expect(screen.getByRole("button", { name: /^谁能用、怎么上架/ }).getAttribute("aria-expanded")).toBe("true");
    fireEvent.change(prompt, { target: { value: "Keep this unsaved prompt." } });
    fireEvent.click(screen.getByRole("tab", { name: "发布" }));
    fireEvent.click(screen.getByRole("tab", { name: "配置" }));
    expect((screen.getByRole("textbox", { name: "智能体指令" }) as HTMLTextAreaElement).value).toBe("Keep this unsaved prompt.");
  });

  it("keeps a section the Owner folded after the link opened it, while availability settles", async () => {
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1&section=config&config_section=who");
    versionWorkbenchMock.availability = "enabled";
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    const who = await screen.findByRole("button", { name: /^谁能用、怎么上架/ });
    await waitFor(() => expect(who.getAttribute("aria-expanded")).toBe("true"));
    fireEvent.click(who);
    // Evaluation availability settles after this, re-running the navigation sync.
    expect(await screen.findByRole("tab", { name: "评测" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^谁能用、怎么上架/ }).getAttribute("aria-expanded")).toBe("false");
  });

  it("opens Chat with @Coach and the request staged in the composer from Ask Coach to change this", async () => {
    versionWorkbenchMock.availability = "enabled";
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    const ask = await screen.findByRole("button", { name: "让 Coach 帮我改" });
    // It sits with the Agent's own actions in the page head, emphasized, not at the end of the task tabs.
    expect(ask.closest(".am-release-hero")).toBeTruthy();
    expect(ask.className).toContain("settings-button--accent");
    fireEvent.click(ask);
    await waitFor(() => expect(handoffAgentToNewChat).toHaveBeenCalledWith({
      agentId: "system:agent-coach",
      label: "Coach",
      text: "帮我修改智能体「Finance Helper」：",
    }));
  });

  it("asks before leaving unsaved configuration for Coach", async () => {
    versionWorkbenchMock.availability = "enabled";
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    fireEvent.change(await screen.findByRole("textbox", { name: "智能体指令" }), { target: { value: "Unsaved." } });
    fireEvent.click(screen.getByRole("button", { name: "让 Coach 帮我改" }));
    const dialog = await screen.findByRole("dialog");
    expect(handoffAgentToNewChat).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "继续编辑" }));
    expect(handoffAgentToNewChat).not.toHaveBeenCalled();
  });

  it("drops an unknown configuration deep link", async () => {
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1&section=config&config_view=unknown");
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    expect(await screen.findByRole("textbox", { name: "智能体指令" })).toBeTruthy();
    await waitFor(() => expect(window.location.search).toBe("?agent_id=osa_1&section=config"));
  });

  it("sends an old evaluation-suites link to Release when evaluation is unavailable", async () => {
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1&section=release&release_view=tests");
    vi.mocked(getAgentEvalManager).mockRejectedValue(new ApiError(404, "Not found"));

    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    await waitFor(() => expect(screen.getByTestId("version-workbench-view").getAttribute("data-view")).toBe("validation"));
    expect(screen.queryByRole("tab", { name: "评测" })).toBeNull();
    await waitFor(() => expect(window.location.search).toBe("?agent_id=osa_1&section=release"));
  });

  it("keeps an in-progress eval case while the owner switches tabs", async () => {
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    fireEvent.click(await screen.findByRole("tab", { name: "评测" }));
    const evalDraft = await screen.findByRole("textbox", { name: "评测用例草稿" });
    fireEvent.change(evalDraft, { target: { value: "回滚后仍应保持的评测草稿" } });
    fireEvent.click(screen.getByRole("tab", { name: "发布" }));
    expect(screen.queryByRole("textbox", { name: "评测用例草稿" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "评测" }));
    expect((screen.getByRole("textbox", { name: "评测用例草稿" }) as HTMLInputElement).value).toBe("回滚后仍应保持的评测草稿");
  });

  it("restores task and nested release state from browser history without dropping a config draft", async () => {
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    const description = await screen.findByRole("textbox", { name: "一句话介绍" });
    fireEvent.change(description, { target: { value: "尚未保存的配置草稿" } });
    window.history.pushState(null, "", "/agents/manage/configure/?agent_id=osa_1&section=history");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(await screen.findByRole("heading", { name: "版本历史" })).toBeTruthy();

    window.history.pushState(null, "", "/agents/manage/configure/?agent_id=osa_1&section=release&release_view=tests");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(await screen.findByRole("textbox", { name: "评测用例草稿" })).toBeTruthy();

    window.history.pushState(null, "", "/agents/manage/configure/?agent_id=osa_1&section=config");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect((await screen.findByRole("textbox", { name: "一句话介绍" }) as HTMLTextAreaElement).value).toBe("尚未保存的配置草稿");
  });

  it("opens a version task directly from its stable URL", async () => {
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1&section=history");
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    expect(await screen.findByRole("heading", { name: "版本历史" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "发布" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("textbox", { name: "一句话介绍" })).toBeNull();
  });

  it("shows the three tabs and Configure's pending changes when version governance is available", async () => {
    versionWorkbenchMock.availability = "enabled";
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    expect(await screen.findByRole("tab", { name: "评测" })).toBeTruthy();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["配置", "评测", "发布"]);
    expect(screen.getByTestId("version-workbench-view").getAttribute("data-view")).toBe("proposals");
    // The workbench gets the name the Owner sees in the page title, not the internal aggregate name
    // (116 showed "gina" under a page titled 数据查询师).
    expect(screen.getByTestId("version-workbench-view").getAttribute("data-agent-name")).toBe("Finance Helper");
  });

  it("opens Configure from an old Automation link", async () => {
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1&section=automation");
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    expect(await screen.findByRole("textbox", { name: "一句话介绍" })).toBeTruthy();
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("section")).toBe("config"));
  });

  it.each(["live", "working_copy"] as const)("preserves optional policy from %s while saving unrelated text", async (source) => {
    const existing = detail({ working_copy: source === "working_copy" ? structuredClone(WORKING_COPY) : null });
    const policy = { schema_version: 1, skill_read: { enabled: true, selection_sources: ["user_explicit"],
      allowed_sources: ["builtin"], resource_allowlist: [{ source_kind: "builtin", id: "builtin:dupont" }],
      require_read_only_contract: true, max_selected: 2 } };
    existing[source]!.definition.runtime_extensions = policy;
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(existing);
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    fireEvent.change(await screen.findByRole("textbox", { name: "一句话介绍" }), { target: { value: "Updated summary." } });
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalled());
    const payload = vi.mocked(saveAgentWorkingCopy).mock.calls[0][1];
    expect(payload.definition.runtime_extensions).toEqual(policy);
    expect(payload.definition.skill_grants).toEqual([GRANT]);
    expect(payload.definition.tool_refs).toEqual(["bi_query"]);
  });

  it.each(["live", "working_copy"] as const)("preserves selected knowledge from %s during unrelated edits", async (source) => {
    const policy = { schema_version: 1, mode: "selected_files", file_ids: [], defaults: { top_k: 5 } };
    const existing = detail(source === "working_copy" ? { working_copy: structuredClone(WORKING_COPY) } : {});
    existing[source]!.definition.knowledge_access = policy;
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(existing);
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    fireEvent.change(await screen.findByRole("textbox", { name: "一句话介绍" }), { target: { value: "Updated summary." } });
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalled());
    expect(vi.mocked(saveAgentWorkingCopy).mock.calls[0][1].definition.knowledge_access).toEqual(policy);
  });

  it("saves Owner-selected optional methods without changing baseline grants or tools, and blocks a shared personal method", async () => {
    const resource = { kind: "skill", source_kind: "user", id: "skill_personal", version: `sha256:${"a".repeat(64)}` };
    vi.mocked(getAgentOptionalSkillCatalog).mockResolvedValue({ kind: "agent_optional_skill_catalog", schema_version: 1, agent_id: "osa_1",
      items: [{ resource, label: "杜邦分析", description: "只读盈利分析", allowed_audiences: ["private"] }], next_offset: null });
    const savedWorkingCopy = structuredClone(WORKING_COPY);
    savedWorkingCopy.audience = { schema_version: 1, effective_mode: "private", user_ids: [], group_ids: [] };
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(detail({ working_copy: savedWorkingCopy }));
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    await openConfigView("可见范围");
    fireEvent.click(await screen.findByRole("button", { name: "配置可选方法" }));
    const method = await screen.findByRole("checkbox", { name: /杜邦分析/ });
    expect((screen.getByRole("button", { name: "保存草稿" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(method);
    expect((screen.getByRole("button", { name: "保存草稿" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "清除可选方法策略" }));
    expect((screen.getByRole("button", { name: "保存草稿" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "配置可选方法" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /杜邦分析/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "允许用户为单个任务添加方法" }));
    fireEvent.click(screen.getByRole("radio", { name: "全团队" }));
    expect((screen.getByRole("button", { name: "保存草稿" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    expect(saveAgentWorkingCopy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: "仅自己" }));
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalledTimes(1));
    const payload = vi.mocked(saveAgentWorkingCopy).mock.calls[0][1];
    expect(payload.definition.runtime_extensions).toMatchObject({ schema_version: 1, skill_read: { enabled: true,
      resource_allowlist: [{ source_kind: "user", id: "skill_personal", version: resource.version }] } });
    expect(payload.definition.skill_grants).toEqual([GRANT]);
    expect(payload.definition.tool_refs).toEqual(["bi_query"]);
    expect(publishAgentWorkingCopy).not.toHaveBeenCalled();
  });

  it.each([false, true])("preserves missing versus explicitly cleared optional scope (%s)", async (cleared) => {
    const existing = detail();
    if (cleared) existing.live.definition.runtime_extensions = null;
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(existing);
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    fireEvent.click(await screen.findByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalled());
    const definition = vi.mocked(saveAgentWorkingCopy).mock.calls[0][1].definition;
    expect(Object.hasOwn(definition, "runtime_extensions")).toBe(cleared);
    if (cleared) expect(definition.runtime_extensions).toBeNull();
  });

  it("keeps approval-locked selections editable for removal, without allowing re-addition", async () => {
    const existing = detail();
    existing.live!.definition.tool_refs_json = JSON.stringify(["bi_query", "teammcp.crm.update"]);
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(existing);
    vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({ ...CATALOG, tools: [...CATALOG.tools, {
      ...CATALOG.tools[0], stable_ref: "teammcp.crm.update", display_name: "Update CRM", source_kind: "team_mcp", risk: "external_write",
      source_display_name: "CRM", connection_id: "crm", selectable: false, locked_reason: "approval_executor_unavailable", approval_required: true,
    }] });
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    const checkbox = await screen.findByRole("checkbox", { name: "CRM" }) as HTMLInputElement;
    const card = checkbox.closest("article")!;
    expect(card.textContent).toContain("当前部署无法执行此工具所需的审批流程");
    expect(checkbox.disabled).toBe(false);
    expect(checkbox.checked).toBe(true);
    fireEvent.click(checkbox);
    await openResourceCatalog();
    const unavailableCheckbox = screen.getByRole("checkbox", { name: "CRM" }) as HTMLInputElement;
    expect(unavailableCheckbox.checked).toBe(false);
    // Its summary line says why it cannot be added, so the box stays focusable, is described by that line and ignores clicks.
    expect(unavailableCheckbox.getAttribute("aria-disabled")).toBe("true");
    const reason = document.getElementById(unavailableCheckbox.getAttribute("aria-describedby") ?? "");
    expect(reason?.textContent).toContain("当前部署无法执行此工具所需的审批流程");
    fireEvent.click(unavailableCheckbox);
    expect(unavailableCheckbox.checked).toBe(false);
    closeResourceCatalog();
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalledWith("osa_1", expect.objectContaining({
      definition: expect.objectContaining({ tool_refs: ["bi_query"] }),
    })));
  });

  it("explains a changed approval availability when saving a stale picker", async () => {
    vi.mocked(saveAgentWorkingCopy).mockRejectedValue(new ApiError(422, "Unavailable", { code: "approval_executor_unavailable" }));
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    fireEvent.click(await screen.findByRole("button", { name: "保存草稿" }));
    expect(await screen.findByText(/当前部署无法执行此工具所需的审批流程/)).toBeTruthy();
  });

  it("uses the server model policy and preserves an exact primary responsibility", async () => {
    const primaryDetail = detail();
    primaryDetail.live.definition = {
      ...primaryDetail.live.definition,
      primary_capability_ref: "cap_report@1",
    };
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(primaryDetail);
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    await openConfigView("职责承诺");
    // One allowed role is no choice: the page shows no model line at all.
    expect(screen.queryByText("模型角色")).toBeNull();
    expect(screen.getByRole("radio", { name: /撰写报告/ }).getAttribute("aria-checked")).toBe("true");

    await openConfigView("Prompt");
    fireEvent.change(screen.getByRole("textbox", { name: "一句话介绍" }), {
      target: { value: "Updated responsibility." },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));

    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalledWith(
      "osa_1",
      expect.objectContaining({
        // The Agent has no stored model, so it keeps following the policy role instead of pinning it.
        definition: expect.objectContaining({
          model: null,
          primary_capability_ref: "cap_report@1",
        }),
      }),
    ));
  });

  it("renders future model choices from server policy without a frontend enum", async () => {
    vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({
      ...CATALOG,
      model_policy: {
        ...CATALOG.model_policy,
        allowed_roles: ["analyst", "specialist"],
        locked: false,
        policy_version: "team-agent-model-policy-v2",
      },
    });

    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    const policy = await screen.findByRole("combobox", { name: "模型角色" });
    expect(policy.textContent).toContain("specialist");
  });

  it("shows shadow responsibilities but does not allow selecting them", async () => {
    vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({
      ...CATALOG,
      primary_capabilities: [{
        ...CATALOG.primary_capabilities[0],
        selectable: false,
        verification_state: "shadow",
        reason_codes: ["no_reviewed_implementation:cap_report@1"],
      }],
    });
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    await openConfigView("职责承诺");
    fireEvent.click(screen.getByText("查看 1 项正在验证的职责"));
    const responsibility = screen.getByRole("radio", { name: /撰写报告/ });
    // Its card says why it cannot be chosen yet, so it stays focusable; choosing it is ignored.
    expect(responsibility.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(responsibility);
    expect(responsibility.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("radio", { name: /^暂不指定/ }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("平台正在逐项验证可承诺的主职责。你仍可继续配置 Tool 与 Skill；未验证能力不会被包装成已可用。")).toBeTruthy();
  });

  it("keeps a selected personal Skill removable but blocks sharing it", async () => {
    const personalGrant = {
      ...GRANT,
      revision: `sha256:${"3".repeat(64)}`,
      skill_ref: { id: "sk_private", kind: "user" as const, name: "my-method" },
    };
    vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({
      ...CATALOG,
      skills: [{
        name: "my-method",
        display_name: "My method",
        description: "Private operating method.",
        source_kind: "user",
        linked_tools: [],
        allowed_audiences: ["private"],
        grant: personalGrant,
      }],
    });
    const privateDetail = detail();
    privateDetail.live.definition = {
      ...privateDetail.live.definition,
      skills_json: JSON.stringify(["my-method"]),
    };
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(privateDetail);
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    await openConfigView("可见范围");
    fireEvent.click(await screen.findByRole("radio", { name: "全团队" }));

    // The section header and the inline note both name the blocker.
    expect(screen.getAllByText(/个人技能只能添加到/).length).toBeGreaterThan(0);
    const personalSkill = screen.getByRole("checkbox", { name: /My method/ });
    expect(personalSkill.hasAttribute("disabled")).toBe(false);
    expect(screen.getByRole("button", { name: "保存草稿" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(personalSkill);
    await openResourceCatalog();
    const unavailableSkill = screen.getByRole("checkbox", {
      name: /My method/, description: /当前智能体的使用范围为“全团队”/,
    }) as HTMLInputElement;
    // The reason is read with the box, which stays focusable; adding the Skill is ignored.
    expect(unavailableSkill.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(unavailableSkill);
    expect(unavailableSkill.checked).toBe(false);
  });

  it("saves the catalog grant, which carries run permission, in place of an older stored grant", async () => {
    const runnableGrant: AgentExactSkillGrant = {
      ...GRANT,
      permissions: ["read", "invoke"],
      revision: `sha256:${"5".repeat(64)}`,
    };
    vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({
      ...CATALOG,
      skills: [{ ...CATALOG.skills[0], grant: runnableGrant, script_runtime: "enabled" }],
    });
    const exactDetail = detail();
    exactDetail.live.definition = {
      ...exactDetail.live.definition,
      skill_grants: [GRANT],
      skills_json: undefined,
    };
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(exactDetail);
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    fireEvent.change(await screen.findByRole("textbox", { name: "一句话介绍" }), {
      target: { value: "Updated description" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));

    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalledWith(
      "osa_1",
      expect.objectContaining({
        definition: expect.objectContaining({ skill_grants: [runnableGrant] }),
      }),
    ));
  });

  it("drops stored Skill operation Tools and never offers them in the picker", async () => {
    const skillTool = (ref: string) => ({ ...CATALOG.tools[0], stable_ref: ref, display_name: ref, description: ref });
    vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({
      ...CATALOG,
      tools: [...CATALOG.tools, skillTool("skill_read"), skillTool("skill_invoke"), skillTool("skill_list")],
    });
    const storedDetail = detail();
    storedDetail.live.definition = {
      ...storedDetail.live.definition,
      tool_refs_json: JSON.stringify(["bi_query", "skill_invoke", "skill_read"]),
    };
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(storedDetail);
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    const save = await screen.findByRole("button", { name: "保存草稿" });
    expect(screen.queryByText("需要处理的旧 Tool")).toBeNull();
    await openResourceCatalog();
    for (const ref of ["skill_read", "skill_invoke", "skill_list"]) {
      expect(screen.queryByRole("checkbox", { name: new RegExp(ref) })).toBeNull();
    }
    closeResourceCatalog();
    fireEvent.click(save);
    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalledWith("osa_1", expect.objectContaining({
      definition: expect.objectContaining({ tool_refs: ["bi_query"] }),
    })));
  });

  it("keeps a Tool the team turned off without offering it or asking to remove it", async () => {
    vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({ ...CATALOG, team_disabled_tools: ["web_search"] });
    const storedDetail = detail();
    storedDetail.live.definition = {
      ...storedDetail.live.definition,
      tool_refs_json: JSON.stringify(["bi_query", "web_search"]),
    };
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(storedDetail);
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    const save = await screen.findByRole("button", { name: "保存草稿" });
    expect(screen.queryByText("需要处理的旧 Tool")).toBeNull();
    await openResourceCatalog();
    expect(screen.queryByRole("checkbox", { name: /web_search|网络搜索/ })).toBeNull();
    closeResourceCatalog();
    fireEvent.click(save);
    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalledWith("osa_1", expect.objectContaining({
      definition: expect.objectContaining({ tool_refs: ["bi_query", "web_search"] }),
    })));
  });

  it("notes beside a runnable Skill that this deployment does not run Skill scripts", async () => {
    vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({
      ...CATALOG,
      skills: [{ ...CATALOG.skills[0], grant: { ...GRANT, permissions: ["read", "invoke"] }, script_runtime: "disabled" }],
    });
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    expect(await screen.findByText("当前部署未开启技能脚本；智能体可以读取此技能，但不能运行其中的脚本。")).toBeTruthy();
  });

  it("names each blocked Skill and its reason when saving is refused", async () => {
    vi.mocked(saveAgentWorkingCopy).mockRejectedValue(new ApiError(422, "Blocked", {
      code: "agent_dependency_blocked",
      details: {
        reason_codes: ["skill_pending_reapproval"],
        blocked_items: [
          { kind: "skill", name: "Sales report", identity: "team:sk_1", reason_codes: ["skill_pending_reapproval"] },
          { kind: "tool", name: "CRM", identity: "teammcp.crm.get", reason_codes: ["not_a_known_code"] },
        ],
      },
    }));
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    fireEvent.click(await screen.findByRole("button", { name: "保存草稿" }));

    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain("技能「Sales report」：已修改，正在等待团队管理员重新审核。");
    expect(banner.textContent).toContain("工具「CRM」：此智能体当前无法使用它。");
  });

  it("explains a dependency block without item details", async () => {
    vi.mocked(saveAgentWorkingCopy).mockRejectedValue(new ApiError(422, "Blocked", { code: "agent_dependency_blocked" }));
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    fireEvent.click(await screen.findByRole("button", { name: "保存草稿" }));
    expect(await screen.findByText(/有技能或工具无法用于此智能体/)).toBeTruthy();
  });

  it("tells the owner which Skills were updated since the live release", async () => {
    const updated = detail();
    updated.live.skill_updates = [{
      name: "Sales report",
      identity: "team:sk_1",
      release_revision: `sha256:${"1".repeat(64)}`,
      current_revision: `sha256:${"2".repeat(64)}`,
      changed_at: null,
    }];
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(updated);
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    const notice = await screen.findByText(/所用技能已更新：Sales report。/);
    expect(notice.textContent).toContain("建议重新评测。");
  });

  it("does not discard unsaved edits when a resource action is requested", async () => {
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    fireEvent.change(await screen.findByRole("textbox", { name: "一句话介绍" }), {
      target: { value: "An unsaved description" },
    });
    fireEvent.click(screen.getByRole("button", { name: /的更多操作$/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "停用智能体" }));

    expect(setManagedAgentResourceStatus).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("请先保存当前修改");
  });

  it("brings a newly reported failure into view", async () => {
    // Every action on this page reports into one banner under the hero, while most of them sit far
    // below it. Dogfooding 116 found a rejected webhook URL rendered 1,174px above the button that
    // caused it — correct copy, never seen. jsdom has no scrollIntoView, so record the calls.
    const scrolled: Element[] = [];
    const proto = Element.prototype as { scrollIntoView?: (arg?: unknown) => void };
    const original = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element) { scrolled.push(this); };
    try {
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      fireEvent.change(await screen.findByRole("textbox", { name: "一句话介绍" }), {
        target: { value: "An unsaved description" },
      });
      fireEvent.click(screen.getByRole("button", { name: /的更多操作$/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "停用智能体" }));

      const message = screen.getByRole("alert");
      expect(message.textContent).toContain("请先保存当前修改");
      // The whole banner, not only its message line, comes into view.
      await waitFor(() => expect(scrolled).toContain(message.closest(".ui-banner")));
    } finally {
      if (original) proto.scrollIntoView = original;
      else delete proto.scrollIntoView;
    }
  });

  it("follows the latest Skill revision instead of asking to remove and reselect it", async () => {
    const olderGrant: AgentExactSkillGrant = {
      ...GRANT,
      revision: `sha256:${"9".repeat(64)}`,
    };
    const olderDetail = detail();
    olderDetail.live.definition = {
      ...olderDetail.live.definition,
      skill_grants: [olderGrant],
      skills_json: undefined,
    };
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(olderDetail);
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    const save = await screen.findByRole("button", { name: "保存草稿" });
    expect(screen.queryByText("需要处理的旧 Skill")).toBeNull();
    expect(save.hasAttribute("disabled")).toBe(false);
    fireEvent.click(save);

    await waitFor(() => expect(saveAgentWorkingCopy).toHaveBeenCalledWith(
      "osa_1",
      expect.objectContaining({
        definition: expect.objectContaining({ skill_grants: [GRANT] }),
      }),
    ));
  });

  it("still asks to remove a Skill whose name now belongs to a different Skill", async () => {
    const otherGrant: AgentExactSkillGrant = {
      ...GRANT,
      skill_ref: { id: "sk_other", kind: "team", name: "pptx" },
    };
    const otherDetail = detail();
    otherDetail.live.definition = {
      ...otherDetail.live.definition,
      skill_grants: [otherGrant],
      skills_json: undefined,
    };
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(otherDetail);
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    const save = await screen.findByRole("button", { name: "保存草稿" });
    expect(screen.getByText("需要处理的旧 Skill")).toBeTruthy();
    expect(save.hasAttribute("disabled")).toBe(true);
  });

  it("explains and manages future copy eligibility without changing the current agent", async () => {
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    await openConfigView("介绍与高级");
    expect(screen.getByText(/启用版本不是独立的市场上架操作/)).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "复制设置" })).toBeTruthy();
    expect(screen.getByText("允许复制后会发生什么？")).toBeTruthy();
    expect(screen.getByText(/受众、分享关系、访问授权、凭据、审批与评测历史不会复制/)).toBeTruthy();
    expect(screen.getByText(/都不会自动改动或撤销已经创建的副本/)).toBeTruthy();
    const policy = screen.getByRole("combobox", { name: "谁可以复制为自己的版本？" });
    expect((policy as HTMLSelectElement).value).toBe("not_allowed");
    fireEvent.change(policy, { target: { value: "recipients" } });

    await waitFor(() => expect(updateAgentForkPolicy).toHaveBeenCalledWith(
      "osa_1",
      "recipients",
      0,
    ));
    expect(screen.getByText(/只影响之后创建的副本/)).toBeTruthy();
  });

  it("localizes copy settings and its explanation in English without exposing Fork", async () => {
    renderIntl(<AgentReleaseManager agentId="osa_1" />, { locale: "en-US" });

    await openConfigView("Listing details and advanced");
    expect(await screen.findByRole("heading", { name: "Copy settings" })).toBeTruthy();
    expect(screen.getByText("What happens when copying is allowed?")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Who can copy this agent?" })).toBeTruthy();
    expect(screen.queryByText(/\bfork\b/i)).toBeNull();
  });

  it("links an accessible copy source without exposing its definition", async () => {
    vi.mocked(getAgentForkSettings).mockResolvedValueOnce({
      kind: "agent_fork_settings",
      schema_version: 1,
      agent_id: "osa_1",
      policy: { policy: "not_allowed", row_version: 0, updated_at: null },
      lineage: {
        lineage_id: "afk_1",
        source_kind: "team",
        source_agent_id: "osa_source",
        source_display_name: "Source Analyst",
        source_revision_ref: "arv_source",
        fork_revision_ref: "arv_fork",
        source_accessible: true,
        upstream: {
          current_revision_ref: "arv_source",
          update_available: false,
          applied_automatically: false,
          comparison: null,
        },
        dependency_gaps: [],
        created_at: "2026-09-06T00:00:00Z",
      },
    });
    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    await openConfigView("介绍与高级");
    const source = await screen.findByRole("link", { name: "Source Analyst" });
    expect(source.getAttribute("href")).toBe("/agents/detail/?id=osa_source");
    expect(screen.queryByText("Initial private instructions.")).toBeNull();
  });

  it("says who can unblock a release the server refused, instead of the generic failure", async () => {
    // Agent Eval on means every non-private release now goes through review, so a team
    // with no admin hits `qualified_reviewer_unavailable` on a path that used to publish
    // directly.  "Fix the safety or dependency issue and retry" sends them nowhere.
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(detail({
      working_copy: WORKING_COPY,
      actions: { edit: true, publish: true, enable: false, disable: true, archive: true, restore: false },
    }));
    vi.mocked(runAgentSafetyCheck).mockResolvedValue(SAFETY_PASSED);
    vi.mocked(publishAgentWorkingCopy).mockRejectedValue(
      new ApiError(422, "qualified_reviewer_unavailable", { code: "qualified_reviewer_unavailable" }),
    );

    renderIntl(<AgentReleaseManager agentId="osa_1" />);

    fireEvent.click(await screen.findByRole("tab", { name: "发布" }));
    fireEvent.click(await screen.findByRole("button", { name: "运行安全检查" }));
    await waitFor(() => expect(runAgentSafetyCheck).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole("button", { name: "提交管理员审批" }));

    expect(await screen.findByText(/这个团队目前没有可审批的人/)).toBeTruthy();
  });

  it.each([
    { requires: true, button: "提交管理员审批", note: /这次发布需要管理员审批/ },
    { requires: false, button: "启用新版本", note: /常规风险的指定分享可直接发布/ },
  ])(
    "renders the publish action from the server's own routing answer (requires_admin_review=$requires)",
    async ({ requires, button, note }) => {
      // A `custom` share used to be labelled "Release new version" unconditionally,
      // because the frontend guessed from the audience. With the Agent Eval gate on,
      // the server queues every non-private release for approval, and the guess
      // became a promise the server does not keep.
      vi.mocked(getAgentWorkingCopy).mockResolvedValue(detail({
        working_copy: { ...WORKING_COPY, audience: { schema_version: 1, effective_mode: "custom", user_ids: ["user_2"], group_ids: [] } },
        actions: { edit: true, publish: true, enable: false, disable: true, archive: true, restore: false },
      }));
      vi.mocked(runAgentSafetyCheck).mockResolvedValue({ ...SAFETY_PASSED, requires_admin_review: requires });

      renderIntl(<AgentReleaseManager agentId="osa_1" />);

      fireEvent.click(await screen.findByRole("tab", { name: "发布" }));
      fireEvent.click(await screen.findByRole("button", { name: "运行安全检查" }));
      await waitFor(() => expect(runAgentSafetyCheck).toHaveBeenCalled());

      expect(await screen.findByRole("button", { name: button })).toBeTruthy();
      expect(screen.getByText(note)).toBeTruthy();
    },
  );

  it("consumes a feedback prefill handoff, gates apply on review, and asks to publish after save", async () => {
    // agent-feedback-loop FE batch B: inbox Adopt and Prefill → editor diff review → save → ask to release (one journey).
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1&feedback_prefill=1");
    sessionStorage.setItem("bowhead:feedback-prefill", JSON.stringify({
      candidate_id: "fbc_5c21",
      target_kind: "agent_def",
      target_ref: "osa_1",
      prefill: { kind: "agent_system_prompt", edited_content: "Analyze the monthly result.\nLead with the conclusion.", rationale: "ok" },
      base: { definition_sha256: "abc" },
      banner: { candidate_id: "fbc_5c21", proposer_id: "u_wang", evidence_count: 3 },
    }));
    const saved = detail({
      working_copy: {
        kind: "agent_working_copy", schema_version: 1, id: "awc_1", agent_id: "osa_1", base_release_id: "arl_1",
        definition: { system_prompt: "Analyze the monthly result.\nLead with the conclusion.", max_iterations: 10, tool_refs_json: JSON.stringify(["bi_query"]), skills_json: JSON.stringify(["pptx"]) },
        listing: { display_name: "Finance Helper", description: "Explains monthly performance." },
        audience: { schema_version: 1, effective_mode: "private", user_ids: [], group_ids: [] },
        row_version: 1, updated_at: "2026-09-09T00:00:00Z",
      } as never,
      actions: { edit: true, publish: true, enable: false, disable: true, archive: true, restore: false },
    });
    vi.mocked(getAgentWorkingCopy).mockResolvedValueOnce(detail()).mockResolvedValue(saved);
    // Safety check raises row_version (1→2): release must use the report's version or get 409 (caught on real 116).
    vi.mocked(runAgentSafetyCheck).mockResolvedValue({ ...SAFETY_PASSED, subject: { ...SAFETY_PASSED.subject, working_copy_row_version: 2 } });
    // The server freezes a candidate (`prepared`); it never activates from this request.
    vi.mocked(publishAgentWorkingCopy).mockResolvedValue({ kind: "agent_version_preparation", state: "prepared" } as never);

    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    await screen.findByTestId("feedback-prefill-panel");
    // Mount only reads, never deletes: refresh/load failure must not lose an accepted candidate's coaching draft; clear only on apply.
    expect(sessionStorage.getItem("bowhead:feedback-prefill")).not.toBeNull();
    const apply = screen.getByRole("button", { name: "应用到编辑器" }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "我已逐行审阅预填内容" }));
    fireEvent.click(apply);
    expect((document.querySelector('textarea[name="agent-system-prompt"]') as HTMLTextAreaElement).value).toContain("Lead with the conclusion.");
    expect(screen.queryByTestId("feedback-prefill-panel")).toBeNull();
    expect(sessionStorage.getItem("bowhead:feedback-prefill")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await screen.findByTestId("feedback-ask-publish");
    expect(screen.getByText("已保存。要现在发布吗？")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "发布" }));
    await waitFor(() => expect(publishAgentWorkingCopy).toHaveBeenCalled());
    expect(runAgentSafetyCheck).toHaveBeenCalledBefore(vi.mocked(publishAgentWorkingCopy));
    // The server answers 422 agent_eval_workspace_required without the current Space.
    expect(vi.mocked(publishAgentWorkingCopy).mock.calls[0][1]).toMatchObject({ working_copy_row_version: 2, workspace_id: "ws_1" });
    expect(await screen.findByText(/候选已准备，已发布版本不变/)).toBeTruthy();
    expect(screen.queryByText(/新版本已成为当前可用版本/)).toBeNull();
  });

  it("asks for a Space before publishing instead of sending a request the server must refuse", async () => {
    spaceSelection.activeId = null;
    try {
      window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1&feedback_prefill=1");
      sessionStorage.setItem("bowhead:feedback-prefill", JSON.stringify({
        candidate_id: "fbc_1", target_kind: "agent_def", target_ref: "osa_1",
        prefill: { kind: "agent_system_prompt", edited_content: "Analyze the monthly result.\nX", rationale: "" },
        base: {}, banner: { candidate_id: "fbc_1", proposer_id: "u", evidence_count: 1 },
      }));
      const saved = detail({
        working_copy: {
          kind: "agent_working_copy", schema_version: 1, id: "awc_1", agent_id: "osa_1", base_release_id: "arl_1",
          definition: { system_prompt: "Analyze the monthly result.\nX", max_iterations: 10, tool_refs_json: JSON.stringify(["bi_query"]), skills_json: JSON.stringify(["pptx"]) },
          listing: { display_name: "Finance Helper", description: "Explains monthly performance." },
          audience: { schema_version: 1, effective_mode: "private", user_ids: [], group_ids: [] },
          row_version: 1, updated_at: "2026-09-09T00:00:00Z",
        } as never,
        actions: { edit: true, publish: true, enable: false, disable: true, archive: true, restore: false },
      });
      vi.mocked(getAgentWorkingCopy).mockResolvedValueOnce(detail()).mockResolvedValue(saved);
      vi.mocked(runAgentSafetyCheck).mockResolvedValue(SAFETY_PASSED);
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      await screen.findByTestId("feedback-prefill-panel");
      fireEvent.click(screen.getByRole("checkbox", { name: "我已逐行审阅预填内容" }));
      fireEvent.click(screen.getByRole("button", { name: "应用到编辑器" }));
      fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
      await screen.findByTestId("feedback-ask-publish");
      fireEvent.click(screen.getByRole("button", { name: "发布" }));
      expect(await screen.findByText("请先选择空间；评测要用明确的数据范围。")).toBeTruthy();
      expect(publishAgentWorkingCopy).not.toHaveBeenCalled();
    } finally {
      spaceSelection.activeId = "ws_1";
    }
  });

  it("hides the publish prompt again when the user edits after saving, and 先不发布 never publishes", async () => {
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1&feedback_prefill=1");
    sessionStorage.setItem("bowhead:feedback-prefill", JSON.stringify({
      candidate_id: "fbc_1", target_kind: "agent_def", target_ref: "osa_1",
      prefill: { kind: "agent_system_prompt", edited_content: "Analyze the monthly result.\nX", rationale: "" },
      base: {}, banner: { candidate_id: "fbc_1", proposer_id: "u", evidence_count: 1 },
    }));
    const saved = detail({
      working_copy: {
        kind: "agent_working_copy", schema_version: 1, id: "awc_1", agent_id: "osa_1", base_release_id: "arl_1",
        definition: { system_prompt: "Analyze the monthly result.\nX", max_iterations: 10, tool_refs_json: JSON.stringify(["bi_query"]), skills_json: JSON.stringify(["pptx"]) },
        listing: { display_name: "Finance Helper", description: "Explains monthly performance." },
        audience: { schema_version: 1, effective_mode: "private", user_ids: [], group_ids: [] },
        row_version: 1, updated_at: "2026-09-09T00:00:00Z",
      } as never,
      actions: { edit: true, publish: true, enable: false, disable: true, archive: true, restore: false },
    });
    vi.mocked(getAgentWorkingCopy).mockResolvedValueOnce(detail()).mockResolvedValue(saved);
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    await screen.findByTestId("feedback-prefill-panel");
    fireEvent.click(screen.getByRole("checkbox", { name: "我已逐行审阅预填内容" }));
    fireEvent.click(screen.getByRole("button", { name: "应用到编辑器" }));
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await screen.findByTestId("feedback-ask-publish");
    fireEvent.change(screen.getByRole("textbox", { name: "一句话介绍" }), { target: { value: "edited again" } });
    expect(screen.queryByTestId("feedback-ask-publish")).toBeNull(); // Editing prevents immediate release.
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await screen.findByTestId("feedback-ask-publish"); // Save again, ask again.
    fireEvent.click(screen.getByRole("button", { name: "先不发布" }));
    expect(screen.queryByTestId("feedback-ask-publish")).toBeNull();
    expect(publishAgentWorkingCopy).not.toHaveBeenCalled();
  });

  it("does not ask to publish after an ordinary save without a prefill", async () => {
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1");
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    fireEvent.click(await screen.findByRole("button", { name: "保存草稿" }));
    await screen.findByText("草稿已保存，已发布的 v1 没有变化。");
    expect(screen.queryByTestId("feedback-ask-publish")).toBeNull();
  });

  it("ignores a stale handoff for another agent and clears it", async () => {
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1&feedback_prefill=1");
    sessionStorage.setItem("bowhead:feedback-prefill", JSON.stringify({ candidate_id: "x", target_kind: "agent_def", target_ref: "osa_other", prefill: { kind: "agent_system_prompt", edited_content: "nope", rationale: "" }, base: {}, banner: { candidate_id: "x", proposer_id: "u", evidence_count: 1 } }));
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    await screen.findByRole("button", { name: "保存草稿" });
    expect(screen.queryByTestId("feedback-prefill-panel")).toBeNull();
    expect(sessionStorage.getItem("bowhead:feedback-prefill")).toBeNull();
  });

  it("locks a stale prefill and realigns it against the current working copy", async () => {
    const { redraftFeedbackCandidate } = await import("@/lib/feedback-candidates-api");
    window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1&feedback_prefill=1");
    sessionStorage.setItem("bowhead:feedback-prefill", JSON.stringify({
      candidate_id: "fbc_9", target_kind: "agent_def", target_ref: "osa_1",
      prefill: { kind: "agent_system_prompt", edited_content: "old draft", rationale: "" },
      base: { definition_sha256: "x", working_copy_row_version: 1 },
      banner: { candidate_id: "fbc_9", proposer_id: "u", evidence_count: 1 },
    }));
    vi.mocked(getAgentWorkingCopy).mockResolvedValue(detail({
      working_copy: {
        kind: "agent_working_copy", schema_version: 1, id: "awc_1", agent_id: "osa_1", base_release_id: "arl_1",
        definition: { system_prompt: "Analyze the monthly result.", max_iterations: 10, tool_refs_json: JSON.stringify(["bi_query"]), skills_json: JSON.stringify(["pptx"]) },
        listing: { display_name: "Finance Helper", description: "Explains monthly performance." },
        audience: { schema_version: 1, effective_mode: "private", user_ids: [], group_ids: [] },
        row_version: 3, updated_at: "2026-09-09T00:00:00Z",
      } as never,
    }));
    vi.mocked(redraftFeedbackCandidate).mockResolvedValue({
      id: "fbc_9", state: "accepted",
      prefill: { kind: "agent_system_prompt", edited_content: "Analyze the monthly result.\nRealigned.", rationale: "" },
      base: { definition_sha256: "y", working_copy_row_version: 3 },
      banner: { candidate_id: "fbc_9", proposer_id: "u", evidence_count: 1 },
    });
    renderIntl(<AgentReleaseManager agentId="osa_1" />);
    await screen.findByTestId("feedback-prefill-stale");
    expect((screen.getByRole("checkbox", { name: "我已逐行审阅预填内容" }) as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "基于新基线重新对齐" }));
    await waitFor(() => expect(screen.queryByTestId("feedback-prefill-stale")).toBeNull());
    expect(redraftFeedbackCandidate).toHaveBeenCalledWith("fbc_9");
    // New draft = unreviewed: reset checkbox, keep Apply disabled.
    expect((screen.getByRole("checkbox", { name: "我已逐行审阅预填内容" }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole("button", { name: "应用到编辑器" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("feedback-prefill-diff").textContent).toContain("Realigned.");
    expect(JSON.parse(sessionStorage.getItem("bowhead:feedback-prefill")!).base.working_copy_row_version).toBe(3);
  });
  it("keeps the Owner draft when an in-app departure is cancelled", async () => {
    renderIntl(<AgentReleaseManager agentId="osa_1" returnHref="/agents/manage/archived/" />);
    const prompt = await screen.findByRole("textbox", { name: "智能体指令" });
    fireEvent.change(prompt, { target: { value: "Unsaved owner instructions" } });
    const proceed = vi.fn();
    const { BEFORE_APP_NAVIGATION_EVENT } = await import("@/lib/use-app-router");
    let allowed = true;
    act(() => { allowed = window.dispatchEvent(new CustomEvent(BEFORE_APP_NAVIGATION_EVENT, { cancelable: true, detail: { href: "/skills/", proceed } })); });
    expect(allowed).toBe(false);
    fireEvent.click(await screen.findByRole("button", { name: "继续编辑" }));
    expect(proceed).not.toHaveBeenCalled();
    expect((prompt as HTMLTextAreaElement).value).toBe("Unsaved owner instructions");
    act(() => { window.dispatchEvent(new CustomEvent(BEFORE_APP_NAVIGATION_EVENT, { cancelable: true, detail: { href: "/skills/", proceed } })); });
    fireEvent.click(await screen.findByRole("button", { name: "放弃修改" }));
    await waitFor(() => expect(proceed).toHaveBeenCalledOnce());
  });

  describe("redesigned Configure (FEATURE_AGENT_RELEASE_BAR)", () => {
    beforeEach(() => setAgentReleaseBarCapabilityForTest(true));
    afterEach(() => setAgentReleaseBarCapabilityForTest(null));

    const sectionTitles = () => [...document.querySelectorAll(".am-config-disclosure-toggle strong")].map((node) => node.textContent);

    it("orders Configure into its sections with Coach's slot first, every section open", async () => {
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      await screen.findByDisplayValue("Analyze the monthly result.");
      expect(sectionTitles()).toEqual(["它做什么", "它能用什么", "谁能用", "更多设置"]);
      expect(document.querySelector(".am-cfg2-coach-slot")).not.toBeNull();
      expect([...document.querySelectorAll(".am-config-disclosure-toggle")].every((node) => node.getAttribute("aria-expanded") === "true")).toBe(true);
      expect(screen.getByTestId("version-workbench-view").dataset.layout).toBe("v2");
      // 谁能用 says the private path in one line; the old inline catalogs are gone.
      expect(screen.getByText("仅自己：改完就能发布，测试只是参考，不需要审批。")).toBeTruthy();
      expect(document.querySelector(".am-config-resource-guide")).toBeNull();
    });

    it("groups built-in Tools by their Plugin, then connections, and counts an overlap once", async () => {
      const withPlugin = detail();
      withPlugin.live.definition.builtin_plugin_ids = JSON.stringify(["builtin:code"]);
      vi.mocked(getAgentWorkingCopy).mockResolvedValue(withPlugin);
      vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({
        ...CATALOG,
        tools: [...CATALOG.tools, { ...CATALOG.tools[0], stable_ref: "python_sandbox", display_name: "Run code", description: "Run code." }],
        plugins: {
          builtin: [{
            id: "builtin:code", name: "code", version: 1, tools: ["python_sandbox", "bi_query"], ready: true, unavailable_tools: [],
            selectable: true, locked_reason: null, team_disabled: false, family: "general",
            listing: { "zh-CN": { name: "代码计算", description: "运行代码完成计算" } }, prompt_modules: [],
          }],
          team: [],
        },
      } as never);
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      const rows = await screen.findByRole("group", { name: "它能用的插件、工具和技能" });
      const toolList = await within(rows).findByRole("list", { name: /^工具/ });
      // Built-in Tools under their Plugin's group (like the Tools page), then the Owner's own connections; a Plugin's own
      // Tools are listed in its row, not again here.
      expect([...toolList.querySelectorAll(".am-cfg2-subhead")].map((node) => node.textContent)).toEqual([
        "内置 · 代码计算", "我的连接 · 只在你自己运行时",
      ]);
      // bi_query is added on its own and brought by the Plugin: two usable Tools, not three.
      expect(within(rows).getByRole("heading", { level: 4, name: /^工具/ }).textContent).toBe("工具能用 2 个");
      // The section summary counts Tools the same way.
      expect(screen.getByRole("button", { name: /^它能用什么/ }).textContent).toContain("能用 2 个工具");
      expect(within(toolList).getByText(/插件「代码计算」也带了它，这一行可以移除/)).toBeTruthy();
      // The Plugin row shows what it brings on request.
      expect(within(within(rows).getByRole("list", { name: /^插件/ })).getByText("看看带来什么")).toBeTruthy();
    });

    it("adds a whole Team Tool connection from the picker in one draft update", async () => {
      const connectionTools = [["datarc_schema", "查看数据结构"], ["datarc_query", "查询数据"]].map(([operation, displayName]) => ({
        ...CATALOG.tools[0],
        stable_ref: `teammcp.ibt_full.${operation}`,
        display_name: displayName,
        description: `${displayName}说明`,
        source_kind: "team_mcp" as const,
        source_display_name: "北极九章 - 全功能",
        connection_id: "ibt_full",
      }));
      vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({ ...CATALOG, tools: [...CATALOG.tools, ...connectionTools] });
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      await screen.findByRole("group", { name: "它能用的插件、工具和技能" });
      fireEvent.click(screen.getAllByRole("button", { name: "添加插件、工具或技能" })[0]);
      const picker = await screen.findByRole("dialog", { name: "添加插件、工具或技能" });
      fireEvent.click(within(picker).getByRole("tab", { name: /^工具/ }));
      fireEvent.click(within(picker).getByRole("button", { name: /^北极九章 - 全功能/ }));
      fireEvent.click(within(within(picker).getByRole("region", { name: "详情" })).getByRole("button", { name: "加入整条连接" }));
      fireEvent.click(within(picker).getByRole("button", { name: "加入 1 项" }));
      // The connection now reads as one row under 团队连接.
      const toolList = within(screen.getByRole("group", { name: "它能用的插件、工具和技能" })).getByRole("list", { name: /^工具/ });
      expect(within(toolList).getByText("北极九章 - 全功能")).toBeTruthy();
      // Its two Tools count with the built-in one (saving then pins them, as the connection save test covers).
      expect(within(screen.getByRole("group", { name: "它能用的插件、工具和技能" })).getByRole("heading", { level: 4, name: /^工具/ }).textContent).toBe("工具能用 3 个");
    });

    it("shows an empty state that repeats the add action when the Agent uses nothing", async () => {
      const empty = detail();
      empty.live.definition.tool_refs_json = JSON.stringify([]);
      empty.live.definition.skills_json = JSON.stringify([]);
      vi.mocked(getAgentWorkingCopy).mockResolvedValue(empty);
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      expect(await screen.findByText("还没有选插件、工具或技能")).toBeTruthy();
      expect(screen.getAllByRole("button", { name: "添加插件、工具或技能" })).toHaveLength(2);
      // This Team does not allow text-only Agents: no promise of text-only answers, and no way to confirm one (IA P3 F3).
      expect(screen.getByText("至少选一项，它才有能做的事。先选插件，缺什么再单独加工具或技能。")).toBeTruthy();
      expect(screen.queryByText("只处理你提供的文字时可以不选。")).toBeNull();
      expect(screen.queryByRole("checkbox", { name: /只处理提供的文字/ })).toBeNull();
    });

    it("offers the text-only confirmation and its empty state only where the Team allows text-only Agents", async () => {
      vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({ ...CATALOG, text_only_allowed: true });
      const empty = detail();
      empty.live.definition.tool_refs_json = JSON.stringify([]);
      empty.live.definition.skills_json = JSON.stringify([]);
      vi.mocked(getAgentWorkingCopy).mockResolvedValue(empty);
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      expect(await screen.findByText("只处理你提供的文字时可以不选。")).toBeTruthy();
      // Released without resources, so it was confirmed before.
      expect((screen.getByRole("checkbox", { name: "我确认此智能体只处理提供的文字，不读取外部资料。" }) as HTMLInputElement).checked).toBe(true);
    });

    it("lists what the Agent uses as rows that remove through the same toggles; the picker adds them back", async () => {
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      const rows = await screen.findByRole("group", { name: "它能用的插件、工具和技能" });
      expect(within(rows).getByText("Query data")).toBeTruthy();
      // Grouped by kind (config-form R3): the kind and count head each group; rows no longer repeat the kind.
      const titles = within(rows).getAllByRole("heading", { level: 4 }).map((heading) => heading.textContent);
      expect(titles.length).toBeGreaterThan(0);
      for (const title of titles) expect(title).toMatch(/^(插件\d+|工具能用 \d+ 个|技能\d+)$/);
      expect(rows.querySelector(".am-cfg2-row-kind")).toBeNull();
      const toolList = within(rows).getByRole("list", { name: /^工具/ });
      expect(within(toolList).getByText("Query data")).toBeTruthy();
      // 只读 is the common case and is not repeated on every Tool row.
      expect(within(toolList).queryByText("只读")).toBeNull();
      fireEvent.click(within(rows).getByRole("button", { name: "移除 Presentations" }));
      expect(within(rows).queryByText("Presentations")).toBeNull();
      const add = screen.getByRole("button", { name: "添加插件、工具或技能" });
      // The add action sits in the section header with its own button look, apart from the help sentence.
      expect(add.closest(".am-config-disclosure > header")).toBeTruthy();
      expect(add.classList.contains("am-config-disclosure-toggle")).toBe(false);
      expect(add.closest("header")!.textContent).not.toContain("插件、工具、技能有什么区别？");
      fireEvent.click(add);
      // With the switch on, the add button opens the capability picker: look first, stage, then confirm.
      let picker = await screen.findByRole("dialog", { name: "添加插件、工具或技能" });
      fireEvent.click(within(picker).getByRole("tab", { name: /^技能/ }));
      fireEvent.click(within(picker).getByRole("button", { name: /^Presentations/ }));
      const detailPane = within(picker).getByRole("region", { name: "详情" });
      fireEvent.click(within(detailPane).getByRole("button", { name: "加入" }));
      // 取消 drops what was staged.
      fireEvent.click(within(picker).getAllByRole("button", { name: "取消" })[0]);
      expect(within(rows).queryByText("Presentations")).toBeNull();
      fireEvent.click(add);
      picker = await screen.findByRole("dialog", { name: "添加插件、工具或技能" });
      fireEvent.click(within(picker).getByRole("tab", { name: /^技能/ }));
      fireEvent.click(within(picker).getByRole("button", { name: /^Presentations/ }));
      fireEvent.click(within(within(picker).getByRole("region", { name: "详情" })).getByRole("button", { name: "加入" }));
      fireEvent.click(within(picker).getByRole("button", { name: "加入 1 项" }));
      expect(screen.queryByRole("dialog", { name: "添加插件、工具或技能" })).toBeNull();
      expect(within(rows).getByText("Presentations")).toBeTruthy();
      expect(screen.getByText("会对外写入或删除：无")).toBeTruthy();
    });

    it("lists the custom audience's groups and members under their own titles with counts", async () => {
      vi.mocked(fetchTeamGroups).mockResolvedValue({ items: [{ id: "grp_sales", name: "销售部", member_count: 12 }] });
      vi.mocked(fetchTeamDirectory).mockResolvedValue({ items: [
        { id: "user_2", display_name: "王五", email_masked: "w***@example.com" },
        { id: "user_3", display_name: "赵六", email_masked: "z***@example.com" },
      ], next_cursor: null });
      vi.mocked(getAgentWorkingCopy).mockResolvedValue(detail({
        working_copy: { ...WORKING_COPY, audience: { schema_version: 1, effective_mode: "custom", user_ids: ["user_2", "user_gone"], group_ids: [] } },
      }));
      renderIntl(<AgentReleaseManager agentId="osa_1" />);

      const groups = await screen.findByRole("group", { name: "群组1" });
      expect(within(groups).getByRole("checkbox", { name: /销售部/ })).toBeTruthy();
      const members = screen.getByRole("group", { name: "成员2" });
      expect((within(members).getByRole("checkbox", { name: /王五/ }) as HTMLInputElement).checked).toBe(true);
      // A selected member the directory no longer returns stays listed, under its own title, so it can be removed.
      const other = screen.getByRole("group", { name: "其他已选1" });
      expect(within(other).getByRole("checkbox", { name: /user_gone/ })).toBeTruthy();
    });

    it("opens knowledge sources and optional methods from their rows", async () => {
      vi.mocked(getAgentKnowledgeSources).mockResolvedValue({ enabled: true, available: true, items: [], selected_items: [], total: 0, max_selected: 64, top_k_min: 1, top_k_max: 20 });
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      expect(await screen.findByText("当前上下文中能读到的知识 · 每次搜索结果数用团队默认值")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "修改知识来源" }));
      const knowledge = await screen.findByRole("dialog", { name: "知识来源" });
      expect(await within(knowledge).findByRole("radiogroup", { name: "来源范围" })).toBeTruthy();
      fireEvent.click(within(knowledge).getByRole("button", { name: "完成" }));
      expect(screen.getByText("没有配置 · 用户可以在单个任务里指定使用")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "配置可选只读方法" }));
      expect(await screen.findByRole("dialog", { name: "可选只读方法" })).toBeTruthy();
    });

    it("warns in the knowledge row and drawer when the draft being edited cannot search knowledge", async () => {
      vi.mocked(getAgentKnowledgeSources).mockResolvedValue({ enabled: true, available: true, items: [], selected_items: [], total: 0, max_selected: 64, top_k_min: 1, top_k_max: 20 });
      const withKnowledge = detail();
      withKnowledge.live.definition.builtin_plugin_ids = JSON.stringify(["builtin:knowledge-base"]);
      vi.mocked(getAgentWorkingCopy).mockResolvedValue(withKnowledge);
      vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({
        ...CATALOG,
        plugins: {
          builtin: [{
            id: "builtin:knowledge-base", name: "knowledge-base", version: 2, tools: ["kb_list_sources", "kb_search"], ready: true, unavailable_tools: [],
            selectable: true, locked_reason: null, team_disabled: false, family: "general",
            listing: { "zh-CN": { name: "知识库", description: "搜索和查询团队知识库，读取附件正文。" } }, prompt_modules: [],
          }],
          team: [],
        },
      });
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      const rows = await screen.findByRole("group", { name: "它能用的插件、工具和技能" });
      await screen.findByText("当前上下文中能读到的知识 · 每次搜索结果数用团队默认值");
      expect(screen.queryByTestId("knowledge-search-warning")).toBeNull();
      // Knowledge sources sit under the Knowledge base Plugin they narrow; the Plugin group still counts one Plugin.
      const plugins = within(rows).getByRole("list", { name: /^插件/ });
      expect(within(plugins).getByText("知识来源")).toBeTruthy();
      expect(within(rows).getByRole("heading", { level: 4, name: /^插件/ }).textContent).toBe("插件1");
      // Optional methods are a sub-list of Skills, opened from their own row.
      const skills = within(rows).getByRole("list", { name: /^技能/ });
      expect([...skills.querySelectorAll(".am-cfg2-subhead")].map((node) => node.textContent)).toEqual(["只在任务里指定时使用"]);
      expect(within(skills).getByRole("button", { name: "配置可选只读方法" })).toBeTruthy();
      // Removing the Plugin is enough, before any save: the draft being edited decides.
      fireEvent.click(within(rows).getByRole("button", { name: "移除 知识库" }));
      const warning = "这个智能体没有「知识库」插件，不会检索知识，这里的知识来源设置不会生效。要让它检索知识，请在「它能用什么」里点「添加插件、工具或技能」，添加「知识库」插件。";
      expect(within(rows).getByTestId("knowledge-search-warning").textContent).toBe(warning);
      expect(within(rows).getByTestId("knowledge-search-warning").closest("[data-tone='warning']")).not.toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "修改知识来源" }));
      const knowledge = await screen.findByRole("dialog", { name: "知识来源" });
      expect((await within(knowledge).findByTestId("knowledge-search-warning")).textContent).toBe(warning);
    });

    it("keeps the model select when the Team allows several roles", async () => {
      vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({ ...CATALOG, model_policy: { ...CATALOG.model_policy, locked: false, allowed_roles: ["analyst", "writer"] } });
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      expect(await screen.findByRole("combobox", { name: "模型角色" })).toBeTruthy();
    });

    it("opens each 更多设置 row's existing panel, with the pending proposals portaled into their row", async () => {
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      fireEvent.click(await screen.findByRole("button", { name: "打开允许别人复制成自己的版本" }));
      expect(await screen.findByText("谁可以复制为自己的版本？")).toBeTruthy();
      const pending = screen.getByRole("button", { name: "打开待处理的建议（外部流水线、成员反馈）" });
      expect(screen.getByTestId("pending-proposals").closest("[hidden]")).not.toBeNull();
      fireEvent.click(pending);
      expect(screen.getByTestId("pending-proposals").closest("[hidden]")).toBeNull();
      expect(screen.getByText("现在没有待处理的建议。")).toBeTruthy();
    });

    it("opens 更多设置 from config_section=more and pending links on their row", async () => {
      window.history.replaceState(null, "", "/agents/manage/configure/?agent_id=osa_1&section=config#agent-pending-changes");
      versionWorkbenchMock.availability = "enabled";
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      await waitFor(() => expect(screen.getByRole("button", { name: "收起待处理的建议（外部流水线、成员反馈）" }).getAttribute("aria-expanded")).toBe("true"));
    });

    it("offers AI 优化 beside 工作说明 only on a versioned Agent the Owner can edit", async () => {
      versionWorkbenchMock.availability = "enabled";
      const view = renderIntl(<AgentReleaseManager agentId="osa_1" />);
      expect(await screen.findByRole("button", { name: "AI 优化" })).toBeTruthy();
      view.unmount();
      versionWorkbenchMock.availability = "disabled";
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      await screen.findByDisplayValue("Analyze the monthly result.");
      expect(screen.queryByRole("button", { name: "AI 优化" })).toBeNull();
    });

    it("guards leaving the page while test cases are unsaved", async () => {
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      fireEvent.click(await screen.findByRole("tab", { name: "测试用例" }));
      const cases = await screen.findByRole("textbox", { name: "评测用例草稿" });
      const proceed = vi.fn();
      const { BEFORE_APP_NAVIGATION_EVENT } = await import("@/lib/use-app-router");
      let allowed = true;
      act(() => { allowed = window.dispatchEvent(new CustomEvent(BEFORE_APP_NAVIGATION_EVENT, { cancelable: true, detail: { href: "/skills/", proceed } })); });
      expect(allowed).toBe(true);
      fireEvent.change(cases, { target: { value: "看一下静安店本周的销售情况" } });
      act(() => { allowed = window.dispatchEvent(new CustomEvent(BEFORE_APP_NAVIGATION_EVENT, { cancelable: true, detail: { href: "/skills/", proceed } })); });
      expect(allowed).toBe(false);
      fireEvent.click(await screen.findByRole("button", { name: "继续编辑" }));
      expect(proceed).not.toHaveBeenCalled();
    });

    it("counts suggested cases on the 测试用例 tab", async () => {
      versionWorkbenchMock.workbench = {
        change_proposals: [{
          proposal_id: "acp_cases", agent_id: "osa_1", source_type: "coach", source_ref: "owner:k", status: "open", operations: [], atomic_groups: [],
          base: { release_id: "arl_1", working_copy_id: null, working_copy_row_version: null, suite_revision_id: "aev_1" },
          suggested_cases: [{ id: "a", decision_status: "pending" }, { id: "b", decision_status: "pending" }, { id: "c", decision_status: "accepted" }],
        }],
        draft_changes: [],
      };
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      const tab = await screen.findByRole("tab", { name: /测试用例/ });
      await waitFor(() => expect(tab.textContent).toContain("2 条建议"));
    });

    it("marks fields by who changed them, AI 优化 included", async () => {
      vi.mocked(getAgentChangeProposal).mockResolvedValue({ proposal_id: "acp_ai", source_type: "coach", source_ref: "ai_optimize:system_prompt:u1" } as never);
      versionWorkbenchMock.workbench = {
        change_proposals: [],
        draft_changes: [
          { path: "/listing/description", live: "a", draft: "b", source: "manual" },
          { path: "/definition/system_prompt", live: "old", draft: "new", source: "coach", coach: { state: "applied", proposal_id: "acp_ai", group_ids: ["g1"], before: "old", value: "new", conflict: false } },
        ],
      };
      renderIntl(<AgentReleaseManager agentId="osa_1" />);
      expect(await screen.findByText("你改过")).toBeTruthy();
      expect(await screen.findByText("AI 优化过")).toBeTruthy();
      expect(getAgentChangeProposal).toHaveBeenCalledWith("osa_1", "acp_ai");
    });
  });

});

describe("agentManagerLocation", () => {
  it.each([
    ["?section=changes", { task: "config", section: null, anchor: "agent-pending-changes", legacy: true }],
    ["?section=history", { task: "release", section: null, anchor: "agent-release-history", legacy: true }],
    ["?section=release&release_view=tests", { task: "evaluate", section: null, anchor: null, legacy: true }],
    ["?section=release&release_view=gate", { task: "release", section: null, anchor: null, legacy: true }],
    ["?section=config&config_view=prompt", { task: "config", section: "does", anchor: null, legacy: true }],
    ["?section=config&config_view=capabilities", { task: "config", section: "does", anchor: null, legacy: true }],
    ["?section=config&config_view=resources", { task: "config", section: "uses", anchor: null, legacy: true }],
    ["?section=config&config_view=access", { task: "config", section: "who", anchor: null, legacy: true }],
    ["?section=config&config_view=market", { task: "config", section: "who", anchor: null, legacy: true }],
    ["?section=evaluate", { task: "evaluate", section: null, anchor: null, legacy: false }],
    ["?section=config&config_section=uses", { task: "config", section: "uses", anchor: null, legacy: false }],
    ["?section=unknown", { task: "config", section: null, anchor: null, legacy: false }],
  ])("maps %s", (search, expected) => {
    expect(agentManagerLocation(search)).toEqual(expected);
  });

  it.each([
    ["?section=config&config_section=more", "v2", "more"],
    ["?section=config&config_view=market", "v2", "more"],
    ["?section=config&config_section=more", "legacy", null],
  ] as const)("maps %s in the %s layout to section %s", (search, layout, section) => {
    expect(agentManagerLocation(search, layout).section).toBe(section);
  });
});
