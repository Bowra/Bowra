/** LiteConfirmConnected state-machine + localization tests (tech-design-batch1-draft-store.md §9, component half of tests 15-18).
 *
 * Batch 1-a: hydrate terminal state from the server (GET); apply/undo/ignore forward POSTs. Lock wiring:
 * propose→apply→applied (undo visible)→undo→reverted; failure+retry; ignore; hydrate 404→stale,
 * non-interactive; remount (F5) rehydrates terminal state; localized rows (unmapped fallback + workspace name).
 */

import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => navigation }));

vi.mock("@/lib/api-client", () => {
  class ApiError extends Error {
    status: number;
    body?: unknown;
    constructor(status: number, message: string, options: { body?: unknown } = {}) {
      super(message);
      this.status = status;
      this.body = options.body;
    }
  }
  return { apiJson: vi.fn(), ApiError };
});
vi.mock("@/lib/use-theme-config", () => ({
  refreshEffectiveTheme: vi.fn(async () => true),
}));

import { ApiError, apiJson } from "@/lib/api-client";
import { _dropLiteStateCacheForTests, applyLiteProposal, getLiteServerState, refreshLiteState, resetLiteForTests } from "@/lib/config-copilot-lite";
import type { ConfigLiteProposePayload } from "@/lib/types";
import { refreshEffectiveTheme } from "@/lib/use-theme-config";
import { WORKSPACE_INSTRUCTIONS_SAVED_EVENT } from "@/lib/workspace-settings-notifications";

import { LiteConfirmConnected } from "./lite-confirm-connected";

const apiMock = vi.mocked(apiJson);

const PROPOSAL: ConfigLiteProposePayload = {
  proposal_id: "ccd_p1",
  turn_id: "t_1",
  form_id: "user_appearance",
  workspace_id: null,
  workspace_name: null,
  rows: [
    { field: "mode", from: "light", to: "dark", from_unset: true },
    {
      field: "chartPalette",
      from: "default",
      to: "colorblind-safe",
      from_unset: true,
    },
  ],
  notes: {},
};

function dto(status: string, proposalId = "ccd_p1") {
  return {
    proposal_id: proposalId,
    form_id: "user_appearance",
    status,
    workspace_id: null,
  };
}

/** Default mount-time hydrate response (proposed). */
function mockHydrate(status = "proposed", proposalId = "ccd_p1") {
  apiMock.mockResolvedValueOnce(dto(status, proposalId));
}

beforeEach(() => {
  resetLiteForTests();
  apiMock.mockReset();
  vi.mocked(refreshEffectiveTheme).mockClear();
});

afterEach(() => {
  cleanup();
  resetLiteForTests();
});

describe("LiteConfirmConnected", () => {
  it.each(["proposed", "applied"])("preserves the server's %s state after a baseline conflict and asks for a new suggestion", async (status) => {
    mockHydrate(status);
    applyLiteProposal({ ...PROPOSAL, form_id: "workspace_i18n" });
    renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />);
    if (status === "applied") await screen.findByTestId("lite-applied");
    else await waitFor(() => expect(apiMock).toHaveBeenCalled());
    apiMock.mockRejectedValueOnce(
      new ApiError(409, "conflict", {
        body: {
          detail: { error: { code: "configuration_baseline_changed" } },
        },
      }),
    );
    fireEvent.click(screen.getByText(status === "applied" ? "撤销" : "应用"));
    const conflict = await screen.findByTestId("lite-conflict");
    expect(conflict.textContent).toContain("再在对话中重新提出");
    expect(screen.queryByText("重试")).toBeNull();
    expect(refreshEffectiveTheme).not.toHaveBeenCalled();
  });
  it("propose 渲染本地化 rows（设计画面 C 措辞：外观模式 浅色→深色 / 图表配色 →色觉友好）", () => {
    mockHydrate();
    applyLiteProposal(PROPOSAL);
    renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />);
    expect(screen.getByTestId("lite-propose")).toBeTruthy();
    expect(screen.getByText("外观模式")).toBeTruthy();
    expect(screen.getByText("浅色")).toBeTruthy();
    expect(screen.getByText("深色")).toBeTruthy();
    expect(screen.getByText("图表配色")).toBeTruthy();
    expect(screen.getByText("色觉友好")).toBeTruthy();
  });

  it("apply 成功 → POST /apply → applied + 撤销可见 + 主题即刻刷新；undo → reverted", async () => {
    mockHydrate();
    applyLiteProposal(PROPOSAL);
    renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />);
    apiMock.mockResolvedValueOnce(dto("applied"));
    fireEvent.click(screen.getByText("应用"));
    await waitFor(() => expect(screen.queryByTestId("lite-applied")).toBeTruthy());
    expect(apiMock.mock.calls.some((c) => c[0] === "/api/v1/config-proposals/ccd_p1/apply")).toBe(true);
    expect(refreshEffectiveTheme).toHaveBeenCalled();

    apiMock.mockResolvedValueOnce(dto("reverted"));
    fireEvent.click(screen.getByText("撤销"));
    await waitFor(() => expect(screen.queryByText("已恢复原设置")).toBeTruthy());
    expect(apiMock.mock.calls.some((c) => c[0] === "/api/v1/config-proposals/ccd_p1/undo")).toBe(true);
  });

  it("apply 失败 → fail 态 + 重试可恢复", async () => {
    mockHydrate();
    applyLiteProposal(PROPOSAL);
    renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />);
    apiMock.mockRejectedValueOnce(new ApiError(503, "apply_failed"));
    fireEvent.click(screen.getByText("应用"));
    await waitFor(() => expect(screen.queryByText("没能应用")).toBeTruthy());
    expect(screen.getByText("设置没有改动。")).toBeTruthy();
    // Ignore on the left, Retry in the primary slot on the right.
    const footer = screen.getByTestId("lite-fail").querySelectorAll("button");
    expect([...footer].map((button) => button.textContent)).toEqual(["忽略", "重试"]);

    apiMock.mockResolvedValueOnce(dto("applied"));
    fireEvent.click(screen.getByText("重试"));
    await waitFor(() => expect(screen.queryByTestId("lite-applied")).toBeTruthy());
  });

  it("409 state_conflict → 按服务端现态自愈渲染（跨设备另一端已 undo）", async () => {
    mockHydrate();
    applyLiteProposal(PROPOSAL);
    renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />);
    apiMock.mockRejectedValueOnce(
      new ApiError(409, "conflict", {
        body: {
          detail: {
            error: {
              code: "proposal_state_conflict",
              details: { status: "reverted" },
            },
          },
        },
      }),
    );
    fireEvent.click(screen.getByText("应用"));
    await waitFor(() => expect(screen.queryByText("已恢复原设置")).toBeTruthy());
  });

  it("忽略 → POST /ignore → ignored 塌缩", async () => {
    mockHydrate();
    applyLiteProposal(PROPOSAL);
    renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />);
    apiMock.mockResolvedValueOnce(dto("ignored"));
    fireEvent.click(screen.getByText("忽略"));
    await waitFor(() => expect(screen.queryByText("已忽略")).toBeTruthy());
    expect(apiMock.mock.calls.some((c) => c[0] === "/api/v1/config-proposals/ccd_p1/ignore")).toBe(true);
  });

  it("renders an agent-saved appearance as saved with Undo, then follows the server receipt", async () => {
    let resolveHydrate: (value: ReturnType<typeof dto>) => void = () => undefined;
    apiMock.mockReturnValueOnce(new Promise((resolve) => { resolveHydrate = resolve; }));
    applyLiteProposal({ ...PROPOSAL, form_id: "personal_appearance", status: "applied" });
    renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />);
    // Before the receipt loads, the card never offers to apply a change that is already saved.
    expect(screen.queryByTestId("lite-applied")).toBeTruthy();
    expect(screen.queryByText("应用")).toBeNull();
    expect(screen.getByText("撤销")).toBeTruthy();
    // Undone on another device: the authoritative receipt replaces the payload hint.
    resolveHydrate(dto("reverted"));
    await waitFor(() => expect(screen.queryByText("已恢复原设置")).toBeTruthy());
  });

  it("重挂载（模拟 F5）重新 hydrate 恢复服务端终态", async () => {
    mockHydrate("applied");
    applyLiteProposal(PROPOSAL);
    const first = renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />);
    await waitFor(() => expect(screen.queryByTestId("lite-applied")).toBeTruthy());
    first.unmount();

    _dropLiteStateCacheForTests();
    mockHydrate("applied");
    renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />);
    await waitFor(() => expect(screen.queryByTestId("lite-applied")).toBeTruthy());
  });

  it("hydrate 结构化 404 → stale 不可交互（历史孤儿卡不渲染成注定失败的 propose 卡）", async () => {
    applyLiteProposal(PROPOSAL);
    apiMock.mockRejectedValueOnce(
      new ApiError(404, "not found", {
        body: { detail: { error: { code: "config_proposal_not_found" } } },
      }),
    );
    renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />);
    await waitFor(() => expect(screen.queryByTestId("lite-stale")).toBeTruthy());
    expect(screen.queryByText("应用")).toBeNull();
    expect(screen.getByText("这条建议已失效")).toBeTruthy();
  });

  it("names the target Space in each row (review P2-9)", () => {
    mockHydrate("proposed", "ccd_named");
    applyLiteProposal({
      proposal_id: "ccd_named",
      turn_id: "t_1",
      form_id: "workspace_i18n",
      workspace_id: "ws_1",
      workspace_name: "商超零售",
      rows: [{ field: "week_start_day", from: "monday", to: "sunday", from_unset: true }],
      notes: {},
    });
    renderIntl(<LiteConfirmConnected proposalId="ccd_named" />);
    expect(screen.getByText("周起始日（商超零售）")).toBeTruthy();
    expect(screen.getByText("周一")).toBeTruthy();
    expect(screen.getByText("周日")).toBeTruthy();
  });

  it("names the target Space with the interface language's brackets (English run audit)", () => {
    mockHydrate("proposed", "ccd_named_en");
    applyLiteProposal({
      proposal_id: "ccd_named_en",
      turn_id: "t_1",
      form_id: "workspace_i18n",
      workspace_id: "ws_1",
      workspace_name: "Retail",
      rows: [{ field: "week_start_day", from: "monday", to: "sunday", from_unset: true }],
      notes: {},
    });
    renderIntl(<LiteConfirmConnected proposalId="ccd_named_en" />, { locale: "en-US" });
    expect(screen.getByText("Week starts on (Retail)")).toBeTruthy();
  });

  it("names the run view and its values, so a suggestion that changes it can be confirmed (chat running state R3.6)", async () => {
    mockHydrate();
    applyLiteProposal({
      ...PROPOSAL,
      form_id: "personal_appearance",
      team_id: "team_1",
      rows: [{ field: "runningView", from: "list", to: "timeline", from_unset: true }],
    });
    renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />);
    expect(screen.getByTestId("lite-propose")).toBeTruthy();
    expect(screen.queryByTestId("lite-stale")).toBeNull();
    expect(screen.getByText("运行过程显示")).toBeTruthy();
    expect(screen.getByText("列表")).toBeTruthy();
    expect(screen.getByText("时间轴")).toBeTruthy();
    apiMock.mockResolvedValueOnce({ ...dto("applied"), form_id: "personal_appearance" });
    fireEvent.click(screen.getByText("应用"));
    const applied = await screen.findByTestId("lite-applied");
    expect(applied.textContent).toContain("运行过程显示改为时间轴");
  });

  it("never applies a suggestion that has a field without a display name", () => {
    mockHydrate("proposed", "ccd_ws");
    applyLiteProposal({
      proposal_id: "ccd_ws",
      turn_id: "t_1",
      form_id: "workspace_i18n",
      workspace_id: "ws_1",
      workspace_name: "商超零售",
      rows: [
        {
          field: "week_start_day",
          from: "monday",
          to: "sunday",
          from_unset: true,
        },
        { field: "future_field", from: "a", to: "b", from_unset: false },
      ],
      notes: {},
    });
    renderIntl(<LiteConfirmConnected proposalId="ccd_ws" />);
    // The unknown field can be neither shown nor silently applied: the card reads as no longer available.
    expect(screen.getByTestId("lite-stale")).toBeTruthy();
    expect(screen.queryByText(/future_field/)).toBeNull();
    expect(screen.queryByRole("button", { name: "应用" })).toBeNull();
  });

  it("hides Undo for applied name changes and explains that they can be edited back (D11)", async () => {
    mockHydrate("applied", "ccd_meta");
    applyLiteProposal({
      proposal_id: "ccd_meta",
      turn_id: "t_1",
      form_id: "workspace_metadata",
      workspace_id: null,
      workspace_name: null,
      rows: [{ field: "name", from: "华东零售", to: "华东零售分析空间", from_unset: false }],
      notes: {},
    });
    renderIntl(<LiteConfirmConnected proposalId="ccd_meta" />);
    const card = await screen.findByTestId("lite-applied");
    expect(card.textContent).toContain("Space 名称改为华东零售分析空间。这些设置不支持自动撤销。要恢复原值，请重新编辑并确认保存。");
    expect(screen.queryByRole("button", { name: "撤销" })).toBeNull();
  });

  it("asks for a fresh preview when metadata confirmation finds the Space archived", async () => {
    mockHydrate("proposed", "ccd_meta");
    applyLiteProposal({
      proposal_id: "ccd_meta", turn_id: "t_1", form_id: "workspace_metadata", workspace_id: "ws_1", workspace_name: "Space",
      rows: [{ field: "name", from: "Old", to: "New", from_unset: false }], notes: {},
    });
    renderIntl(<LiteConfirmConnected proposalId="ccd_meta" />, { locale: "en-US" });
    await waitFor(() => expect(apiMock).toHaveBeenCalled());
    apiMock.mockRejectedValueOnce(new ApiError(409, "Archived", { body: { detail: { code: "workspace_archived" } } }));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText(/Restore it and request a new preview/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("shows a suggested Space instructions text as a line diff and confirms it into a new version without Undo", async () => {
    mockHydrate("proposed", "ccd_si");
    applyLiteProposal({
      proposal_id: "ccd_si",
      turn_id: "t_1",
      form_id: "space_instructions",
      workspace_id: "ws_1",
      workspace_name: "医药",
      rows: [{ field: "content", from: "面向品牌经理回答。", to: "面向品牌经理回答。\n\n新品指上市未满 24 个月的产品。", from_unset: false }],
      notes: {},
    });
    renderIntl(<LiteConfirmConnected proposalId="ccd_si" />);
    const card = await screen.findByTestId("lite-propose");
    expect(card.textContent).toContain("更新「医药」的 AI 工作说明？");
    expect(card.textContent).toContain("新品指上市未满 24 个月的产品。");
    expect(card.querySelectorAll('[data-kind="add"]')).toHaveLength(1);
    expect(card.querySelector('[data-kind="del"]')).toBeNull();
    const saved = vi.fn();
    window.addEventListener(WORKSPACE_INSTRUCTIONS_SAVED_EVENT, saved);
    apiMock.mockResolvedValueOnce({ ...dto("applied", "ccd_si"), form_id: "space_instructions", workspace_id: "ws_1", team_id: "team_1" });
    fireEvent.click(screen.getByRole("button", { name: "应用" }));
    const applied = await screen.findByTestId("lite-applied");
    window.removeEventListener(WORKSPACE_INSTRUCTIONS_SAVED_EVENT, saved);
    expect(applied.textContent).toContain("「医药」的 AI 工作说明已更新为新版本。要撤回，可以在 AI 工作说明的版本历史里恢复上一版。");
    expect(applied.textContent).not.toContain("24 个月");
    expect(screen.queryByRole("button", { name: "撤销" })).toBeNull();
    // An open instructions page learns that a new version exists.
    expect(saved).toHaveBeenCalledTimes(1);
    expect((saved.mock.calls[0][0] as CustomEvent).detail).toMatchObject({ teamId: "team_1", workspaceId: "ws_1" });
  });

  it("explains a refused Space instructions confirmation instead of offering a retry", async () => {
    mockHydrate("proposed", "ccd_si403");
    applyLiteProposal({
      proposal_id: "ccd_si403",
      turn_id: "t_1",
      form_id: "space_instructions",
      workspace_id: "ws_1",
      workspace_name: "医药",
      rows: [{ field: "content", from: "", to: "新品指上市未满 24 个月的产品。", from_unset: false }],
      notes: {},
    });
    renderIntl(<LiteConfirmConnected proposalId="ccd_si403" />);
    await screen.findByTestId("lite-propose");
    apiMock.mockRejectedValueOnce(new ApiError(403, "forbidden"));
    fireEvent.click(screen.getByRole("button", { name: "应用" }));
    const failed = await screen.findByTestId("lite-fail");
    expect(failed.textContent).toContain("只有空间管理员和团队管理员可以修改 AI 工作说明");
    expect([...failed.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["忽略"]);
  });

  it("proposal 缺失（store 未 hydrate）→ 零渲染不崩", () => {
    apiMock.mockRejectedValueOnce(new TypeError("net"));
    const { container } = renderIntl(<LiteConfirmConnected proposalId="nope" />);
    expect(container.firstChild).toBeNull();
  });
});


describe("Typed configuration review", () => {
  it("preserves zero, explicit null, reset intent and nested false values", async () => {
    mockHydrate();
    applyLiteProposal({ ...PROPOSAL, form_id: "team_run_limits", rows: [
      { field: "step_limit", from: 10, to: null, from_unset: false },
      { field: "max_retries", from: 3, to: 0, from_unset: false },
      { field: "tool_call_limit", from: 500, to: 300, operation: "reset", from_unset: false },
      { field: "providers", from: {}, to: { main: { enabled: false, nested: [0, null] } }, from_unset: false },
    ] });
    const view = renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />);
    await waitFor(() => expect(apiMock).toHaveBeenCalled());
    expect(screen.getByText("不限制")).toBeTruthy();
    expect(screen.getByText("0")).toBeTruthy();
    expect(view.container.textContent).toContain("300");
    expect(view.container.textContent).toContain('"enabled": false');
    expect(view.container.textContent).toContain('null');
    expect(view.container.textContent).not.toContain("[object Object]");
  });

  it("reviews a run-limit reset that includes model calls per turn", async () => {
    mockHydrate();
    applyLiteProposal({ ...PROPOSAL, form_id: "team_run_limits", rows: [
      { field: "turn_time_limit_s", from: 3600, to: 1800, operation: "reset", reset_all: true, from_unset: false },
      { field: "model_call_limit", from: null, to: 200, operation: "reset", reset_all: true, from_unset: false },
      { field: "model_call_time_limit_s", from: 900, to: null, operation: "reset", reset_all: true, from_unset: false },
    ] });
    const view = renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />);
    await waitFor(() => expect(apiMock).toHaveBeenCalled());
    expect(view.container.textContent).toContain("每轮模型调用次数");
    expect(view.container.textContent).toContain("200");
    expect(screen.getByText("不限制")).toBeTruthy();
    expect(screen.getByRole("button", { name: /应用|确认|Apply/ })).toBeTruthy();
  });

  it("opens original model review and refreshes the confirmed receipt", async () => {
    mockHydrate();
    applyLiteProposal({ ...PROPOSAL, form_id: "team_model_config", rows: [{ field: "tiers", from: {}, to: { fast: { auto: true } }, from_unset: false }] });
    renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />);
    await waitFor(() => expect(apiMock).toHaveBeenCalled());
    fireEvent.click(screen.getByText("在模型设置中审阅"));
    expect(navigation.push).toHaveBeenCalledWith("/team/settings/models/?configuration_proposal=ccd_p1");
    expect(apiMock.mock.calls.some((call) => call[1]?.method === "POST")).toBe(false);
    apiMock.mockResolvedValueOnce({ ...dto("applied"), form_id: "team_model_config" });
    await refreshLiteState("ccd_p1");
    await screen.findByTestId("lite-applied");
    expect(screen.queryByText("撤销")).toBeNull();
  });
});

it("explains closed Team admission without offering an ineffective retry", async () => {
  mockHydrate();
  applyLiteProposal({ ...PROPOSAL, form_id: "team_model_retry", rows: [{ field: "max_retries", from: 3, to: 0, from_unset: false }] });
  renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />);
  await waitFor(() => expect(apiMock).toHaveBeenCalled());
  apiMock.mockRejectedValueOnce(new ApiError(409, "unavailable", { body: { detail: { error: { code: "form_unavailable" } } } }));
  fireEvent.click(screen.getByText("应用"));
  expect((await screen.findByTestId("lite-fail")).textContent).toContain("请打开原设置页");
  expect(screen.queryByText("重试")).toBeNull();
});

it("shows the itemized membership receipt immediately and after reloading", async () => {
  const proposal = {
    ...PROPOSAL,
    form_id: "team_membership",
    rows: [
      { field: "membership_space_member_add", label: "member@example.com · A", from: null, to: "viewer", from_unset: true },
      { field: "membership_space_member_remove", label: "member@example.com · C", from: "admin", to: "removed", from_unset: true },
    ],
  };
  const receipt = {
    ...dto("applied"),
    form_id: "team_membership",
    membership_result: { rows: [
      { label: proposal.rows[0].label, status: "space_added" },
      { label: proposal.rows[1].label, status: "failed", code: "last_workspace_admin" },
    ] },
  };
  apiMock.mockResolvedValueOnce({ ...receipt, status: "proposed", membership_result: undefined });
  applyLiteProposal(proposal);
  const view = renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />, { locale: "en-US" });
  await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(1));
  expect(screen.getByText("Review membership changes")).toBeTruthy();
  apiMock.mockResolvedValueOnce(receipt);
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(await screen.findByText(/Assign another active administrator/)).toBeTruthy();
  expect(screen.getByText(/Added to the Space/)).toBeTruthy();

  view.unmount();
  _dropLiteStateCacheForTests();
  apiMock.mockResolvedValueOnce(receipt);
  renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />, { locale: "en-US" });
  expect(await screen.findByText(/Assign another active administrator/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
});

it.each([
  ["sync", "Import mode: Synchronize from spreadsheet"],
  ["replace", "Import mode: Replace Company and keep other Space memberships"],
])("reviews generated membership files in %s mode and displays completed batches and their own failures", async (mode, modeLabel) => {
  const proposal = {
    ...PROPOSAL,
    form_id: "team_membership",
    notes: { membership_review: JSON.stringify({
      mode,
      replace_from: "Company",
      source_records: 103,
      source_sheet: "Directory",
      planned_spaces: ["Northeast", "Southwest", "Central"],
      counts: { team_enrollments: 1, space_grants: 2, space_removals: 1, space_retained: 1 },
      seats: { available: 1, blocked: 10 },
      batches: [
        { number: 1, members: 100, artifact_id: "art_batch1", filename: "team-members-01.xlsx", added: 1, removed: 1, retained: 1, issues: 0 },
        { number: 2, members: 1, artifact_id: "art_batch2", filename: "team-members-02.xlsx", added: 1, removed: 0, retained: 0, issues: 0 },
      ],
      issues: [{ line: 104, code: "invalid_email" }],
    }) },
    rows: [
      { batch: 1, field: "membership_space_create", label: "Northeast", from: null, to: "space_creator_admin", from_unset: true },
      { batch: 1, field: "membership_space_member_remove", label: "first@example.com · C · #2, #103", from: "admin", to: "removed", from_unset: true },
      { batch: 2, field: "membership_space_member_add", label: "second@example.com · A · #102", from: null, to: "viewer", from_unset: true },
    ],
  };
  const proposed = { ...dto("proposed"), form_id: "team_membership" };
  apiMock.mockResolvedValueOnce(proposed);
  applyLiteProposal(proposal);
  renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />, { locale: "en-US" });
  await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(1));
  expect(screen.getByText(/Plan for 103 source rows in 2 batches · Team enrollments: 1 · Space grants: 2/)).toBeTruthy();
  expect(screen.getByText(/Free Team seats at preview: 1. Excluded for lack of seats: 10/)).toBeTruthy();
  expect(screen.getByText(modeLabel)).toBeTruthy();
  expect(screen.getByText("Spaces to create on approval (3)")).toBeTruthy();
  fireEvent.click(screen.getByText("Batch 1 · Members: 100"));
  const file = await screen.findByRole("link", { name: "Download batch file" });
  expect(file.getAttribute("href")).toContain("/api/v1/files/art_batch1");
  expect(await screen.findByText(/first@example.com · C · #2, #103/)).toBeTruthy();
  apiMock.mockResolvedValueOnce({ ...proposed, status: "applying" });
  fireEvent.click(screen.getByRole("button", { name: "Apply available changes" }));
  await screen.findByRole("button", { name: "Refresh status" });
  apiMock.mockResolvedValueOnce({
    ...proposed,
    status: "applied",
    membership_result: { completed_batches: [1, 2], counts: { team_enrollments: 0, invitations_pending: 0, space_grants: 1, space_removals: 0 }, rows: [
      { batch: 1, label: "Northeast", status: "space_created" },
      { batch: 1, label: "Southwest", status: "space_existing" },
      { batch: 2, label: "Central", status: "failed", code: "workspace_not_found" },
      { batch: 1, label: proposal.rows[1].label, status: "failed", code: "workspace_archived" },
      { batch: 2, label: proposal.rows[2].label, status: "space_added" },
    ] },
  });
  fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
  await screen.findByText("Membership results");
  expect(screen.getByText(/Completed so far · Team enrollments: 0 · Invitations pending: 0 · Space grants: 1/)).toBeTruthy();
  fireEvent.click(screen.getByText("Space creation results (1 of 3 created)"));
  expect(screen.getByText("Northeast").closest("li")?.textContent).toContain("Space created. You are its administrator.");
  expect(screen.getByText("Southwest").closest("li")?.textContent).toContain("Existing Space reused.");
  expect(screen.getByText("Central").closest("li")?.textContent).toContain("This Space is unavailable in the current Team. Check the ID.");
  fireEvent.click(screen.getByText("Batch 1 · Members: 100"));
  expect(await screen.findByText(/The Space is archived. Restore it or choose an active Space/)).toBeTruthy();
  expect(screen.getAllByText("Northeast")).toHaveLength(1);
  fireEvent.click(screen.getByText("Batch 2 · Members: 1"));
  expect(await screen.findByText(/Added to the Space/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
});

it("reviews a whole Team addition once and lists failures apart from the batch outcomes", async () => {
  const proposal = {
    ...PROPOSAL,
    form_id: "team_membership",
    rows: [
      { batch: 1, field: "membership_space_member_add", label: "inactive@example.com · Bowhead Dev", from: null, to: "member", from_unset: true },
      { batch: 2, field: "membership_space_member_add", label: "added@example.com · Bowhead Dev", from: null, to: "member", from_unset: true },
    ],
    notes: { space_member_add_review: JSON.stringify({
      space: "Bowhead Dev", role: "member", added: 102, retained: 3,
      batches: [{ number: 1, members: 100 }, { number: 2, members: 2 }], issues: [],
    }) },
  };
  const proposed = { ...dto("proposed"), form_id: proposal.form_id };
  apiMock.mockResolvedValueOnce(proposed);
  applyLiteProposal(proposal);
  const view = renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />, { locale: "en-US" });
  await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(1));
  expect(screen.getByText(/Space: Bowhead Dev · Role for new members: Member · To add: 102 · Already in the Space: 3/)).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Download batch file" })).toBeNull();
  apiMock.mockResolvedValueOnce({ ...proposed, status: "applying" });
  fireEvent.click(screen.getByRole("button", { name: /^Apply$/ }));
  await screen.findByText("Check membership status");
  const receipt = { ...proposed, status: "applied", membership_result: { completed_batches: [1, 2], rows: [
    { batch: 1, label: proposal.rows[0].label, status: "failed", code: "inactive_member" },
    { batch: 2, label: proposal.rows[1].label, status: "space_added" },
  ] } };
  apiMock.mockResolvedValueOnce({
    ...receipt, status: "applying",
    membership_result: { completed_batches: [1], rows: receipt.membership_result.rows.slice(0, 1) },
  });
  fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
  await screen.findByText("Unsuccessful items (1)");

  apiMock.mockRejectedValueOnce(new TypeError("network down"));
  await act(() => refreshLiteState("ccd_p1"));
  expect(getLiteServerState("ccd_p1")).toBe("applying");
  expect(screen.getByText("Check membership status")).toBeTruthy();
  expect(screen.getByText("Unsuccessful items (1)")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Apply$/ })).toBeNull();

  apiMock.mockResolvedValueOnce(receipt);
  fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
  await screen.findByText("Membership results");
  fireEvent.click(screen.getByText("Unsuccessful items (1)"));
  expect(screen.getByText(/Check their status in People/)).toBeTruthy();
  fireEvent.click(screen.getByText("Batch 2 · Members: 2"));
  expect(await screen.findByText(/Added to the Space/)).toBeTruthy();
  expect(apiMock.mock.calls.filter(([url]) => url === "/api/v1/config-proposals/ccd_p1/apply")).toHaveLength(1);

  view.unmount();
  _dropLiteStateCacheForTests();
  apiMock.mockResolvedValueOnce(receipt);
  renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />, { locale: "en-US" });
  expect(await screen.findByText("Unsuccessful items (1)")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Apply$/ })).toBeNull();
});

it("shows detected columns and groups missing Spaces on a preview with no Apply action", async () => {
  const proposal = {
    ...PROPOSAL,
    form_id: "team_membership",
    rows: [],
    notes: { membership_review: JSON.stringify({
      mode: "sync",
      source_records: 3,
      source_sheet: "Import Roster",
      source_columns: { email: [4], nickname: [1], space: [3] },
      missing_spaces: [{ name: "CM", rows: 2 }],
      seats: { available: 0, blocked: 1 },
      batches: [],
      issues: [{ line: 4, space: "CM", code: "space_missing" }, { line: 5, code: "seat_full" }],
    }) },
  };
  apiMock.mockResolvedValueOnce({ ...dto("proposed"), form_id: proposal.form_id });
  applyLiteProposal(proposal);
  renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />, { locale: "en-US" });
  expect(screen.getByText("No membership changes to apply")).toBeTruthy();
  expect(screen.getByText("Email column 4 · Nickname column 1 · Space column 3")).toBeTruthy();
  expect(screen.getByText(/Excluded for lack of seats: 1. Free seats and ask for a fresh preview/)).toBeTruthy();
  fireEvent.click(screen.getByText("Spaces not found (1)"));
  expect(await screen.findByText(/2 source rows/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Apply/ })).toBeNull();
});

it("shows the Spaces that approval will create on the import card", async () => {
  const proposal = {
    ...PROPOSAL,
    form_id: "team_membership",
    rows: [{ field: "membership_space_create", label: "CM", from: null, to: "space_creator_admin", from_unset: true, batch: 1 }],
    notes: { membership_review: JSON.stringify({ mode: "add", planned_spaces: ["CM"], batches: [{ number: 1, members: 1 }], issues: [] }) },
  };
  apiMock.mockResolvedValueOnce({ ...dto("proposed"), form_id: proposal.form_id });
  applyLiteProposal(proposal);
  renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />, { locale: "en-US" });
  fireEvent.click(await screen.findByText("Spaces to create on approval (1)"));
  expect(await screen.findByText("CM")).toBeTruthy();
  expect(screen.getByRole("button", { name: /^Apply/ })).toBeTruthy();
});

it("shows archive order and the local-account effect on file removal cards", async () => {
  const proposal = {
    ...PROPOSAL,
    form_id: "team_membership",
    rows: [
      { field: "membership_space_archive", label: "Sales · ws_new", from: "space_status_active", to: "space_status_archived", from_unset: false, batch: 0 },
      { field: "membership_team_member_remove", label: "member@example.com", from: null, to: "deactivate_local_account", from_unset: true, batch: 1 },
    ],
    notes: { membership_review: JSON.stringify({
      mode: "remove_team",
      archive_spaces: ["Sales · ws_new"],
      deactivates_accounts: true,
      counts: { space_archives: 1, team_removals: 1, space_removals: 0 },
      batches: [{ number: 1, members: 1 }],
      issues: [],
    }) },
  };
  apiMock.mockResolvedValueOnce({ ...dto("proposed"), form_id: proposal.form_id });
  applyLiteProposal(proposal);
  renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />, { locale: "en-US" });
  expect(await screen.findByText(/can deactivate their accounts/)).toBeTruthy();
  fireEvent.click(await screen.findByText("Archive these Spaces first"));
  expect(await screen.findByText("Sales · ws_new")).toBeTruthy();
  expect(screen.getByRole("button", { name: /^Apply/ })).toBeTruthy();
});

it("shows the exact Spaces to archive and displays each archive outcome after confirmation", async () => {
  const proposal = {
    ...PROPOSAL,
    form_id: "team_membership",
    rows: [
      { field: "membership_space_archive", label: "勿删 · ws_a", from: "space_status_active", to: "space_status_archived", from_unset: false },
      { field: "membership_space_archive", label: "Revised · ws_b", from: "space_status_active", to: "space_status_archived", from_unset: false },
    ],
    notes: { space_archive_review: JSON.stringify([{ space: "Earlier · ws_c", code: "space_already_archived" }]) },
  };
  const proposed = { ...dto("proposed"), form_id: proposal.form_id };
  apiMock.mockResolvedValueOnce(proposed);
  applyLiteProposal(proposal);
  renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />, { locale: "en-US" });
  expect(screen.getByText("Review Space archiving")).toBeTruthy();
  expect(screen.getByText("勿删 · ws_a").tagName).toBe("STRONG");
  expect(screen.getByText(/Space already archived/)).toBeTruthy();
  apiMock.mockResolvedValueOnce({ ...proposed, status: "applying" });
  fireEvent.click(screen.getByRole("button", { name: "Archive Spaces" }));
  await screen.findByText("Check Space archive status");
  apiMock.mockResolvedValueOnce({
    ...proposed, status: "applied", membership_result: { rows: [
      { label: "勿删 · ws_a", status: "space_archived_success" },
      { label: "Revised · ws_b", status: "failed", code: "stale_workspace_update" },
      { label: "Earlier · ws_c", status: "skipped", code: "space_already_archived" },
    ] },
  });
  fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
  await screen.findByText("Space archive results");
  expect(screen.getByText(/Space archived\./)).toBeTruthy();
  expect(screen.getByText(/Create a new preview before applying/)).toBeTruthy();
  expect(screen.getByText(/Space already archived/)).toBeTruthy();
});

it("shows a permanent deletion review and refreshes the queued result with the rejection reason", async () => {
  const proposal = {
    ...PROPOSAL,
    form_id: "team_membership",
    rows: [{ field: "membership_space_delete", label: "Old Space · ws_a", from: null, to: "space_deletion_queued", from_unset: true }],
    notes: { space_delete_review: "true" },
  };
  const proposed = { ...dto("proposed"), form_id: proposal.form_id };
  apiMock.mockResolvedValueOnce({
    ...proposed, membership_result: { rows: [{ label: "", status: "space_deletion_confirmation_unverified" }] },
  });
  applyLiteProposal(proposal);
  renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />, { locale: "en-US" });
  expect(screen.getByText("Review permanent Space deletion")).toBeTruthy();
  expect(screen.getByText(/This cannot be undone/)).toBeTruthy();
  expect(await screen.findByText(/previous submission could not be verified/)).toBeTruthy();

  apiMock.mockResolvedValueOnce({
    ...proposed, status: "applied", membership_result: { rows: [{ label: "Old Space · ws_a", status: "space_deletion_queued" }] },
  });
  fireEvent.click(screen.getByRole("button", { name: "Permanently delete Space" }));
  await screen.findByText(/Deletion queued/);
  apiMock.mockResolvedValueOnce({
    ...proposed, status: "applied", membership_result: { rows: [{
      label: "Old Space · ws_a", status: "space_deletion_needs_admin",
      retry_code: "workspace_deletion_knowledge_database_missing", next_attempt_at: "2027-01-01T00:00:00Z",
    }] },
  });
  await act(() => refreshLiteState("ccd_p1"));
  expect(screen.getByText(/knowledge database is missing.*Next automatic attempt/)).toBeTruthy();
  apiMock.mockResolvedValueOnce({
    ...proposed, status: "applied", membership_result: { rows: [{
      label: "Old Space · ws_a", status: "failed", code: "workspace_archive_retention", eligible_at: "2027-01-01T00:00:00Z",
    }] },
  });
  await act(() => refreshLiteState("ccd_p1"));
  expect(screen.getByText(/can be permanently deleted after/)).toBeTruthy();
  expect(screen.queryByText(/Deletion queued/)).toBeNull();
});

it("shows the confirming user will administer a newly created Space", async () => {
  const proposal = {
    ...PROPOSAL,
    form_id: "team_membership",
    rows: [{ field: "membership_space_create", label: "New Space", from: null, to: "space_creator_admin", from_unset: true }],
  };
  apiMock.mockResolvedValueOnce({ ...dto("proposed"), form_id: proposal.form_id });
  applyLiteProposal(proposal);
  renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />, { locale: "en-US" });
  expect(screen.getByText("Review Space creation")).toBeTruthy();
  expect(screen.getByText("You become the first Space administrator")).toBeTruthy();
  apiMock.mockResolvedValueOnce({
    ...dto("applied"), form_id: proposal.form_id,
    membership_result: { rows: [{ status: "space_created", label: "New Space" }] },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(await screen.findByText("Space creation result")).toBeTruthy();
  expect(screen.getByText(/Space created. You are its administrator/)).toBeTruthy();
});

it("reviews several Spaces on one creation card and shows each outcome", async () => {
  const proposal = {
    ...PROPOSAL,
    form_id: "team_membership",
    rows: ["First", "Second"].map((label) => ({
      field: "membership_space_create", label, from: null, to: "space_creator_admin", from_unset: true,
    })),
    notes: { space_create_review: JSON.stringify([{ space: "Old", code: "space_archived" }]) },
  };
  const proposed = { ...dto("proposed"), form_id: proposal.form_id };
  apiMock.mockResolvedValueOnce(proposed);
  applyLiteProposal(proposal);
  renderIntl(<LiteConfirmConnected proposalId="ccd_p1" />, { locale: "en-US" });
  expect(screen.getByText(/Create 2 Spaces. You become the first administrator/)).toBeTruthy();
  expect(screen.getByText("First")).toBeTruthy();
  expect(screen.getByText("Second")).toBeTruthy();
  expect(screen.getByText(/The Space is archived/)).toBeTruthy();
  apiMock.mockResolvedValueOnce({ ...proposed, status: "applying" });
  fireEvent.click(screen.getByRole("button", { name: "Create Spaces" }));
  await screen.findByText("Check membership status");
  apiMock.mockResolvedValueOnce({
    ...proposed, status: "applied", membership_result: { rows: [
      { label: "First", status: "space_created" },
      { label: "Second", status: "failed", code: "duplicate_workspace_name" },
      { label: "Old", status: "skipped", code: "space_archived" },
    ] },
  });
  fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
  await screen.findByText("Space creation result");
  expect(screen.getByText(/You are its administrator/)).toBeTruthy();
  expect(screen.getByText(/A Space with this name already exists/)).toBeTruthy();
  expect(apiMock.mock.calls.filter(([url]) => url === "/api/v1/config-proposals/ccd_p1/apply")).toHaveLength(1);
});
