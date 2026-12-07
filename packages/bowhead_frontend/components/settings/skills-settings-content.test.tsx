import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { followHistoryWrites } from "@/__tests__/helpers/location-search-params";
import { renderIntl } from "@/__tests__/intl-render";
import { chooseRowAction, menuItemNames, openRowMenu } from "@/__tests__/row-actions";
import {
  deleteSkill,
  fetchSkills,
  patchSkill,
  patchSkillsBulk,
  previewSkillImpact,
  type SkillSummaryDTO,
} from "@/lib/api";
import { BYTES_PER_MB } from "@/lib/format";
import { deleteTeamSkill, listTeamSkills } from "@/lib/workflow-solidify-api";
import { fetchMe } from "@/lib/auth-api";
import { SkillsSettingsContent } from "./skills-settings-content";

vi.mock("next/navigation", async () => (await import("@/__tests__/helpers/location-search-params")).navigationMock());
// The page writes its address through the history API; the mock above re-renders on those writes, as Next.js does.
let restoreHistory: () => void = () => undefined;
beforeEach(() => {
  restoreHistory = followHistoryWrites();
});
afterEach(() => restoreHistory());
vi.mock("@/lib/api", () => ({
  deleteSkill: vi.fn(),
  fetchSkills: vi.fn(),
  patchSkill: vi.fn(),
  patchSkillsBulk: vi.fn(),
  previewSkillImpact: vi.fn(),
}));
vi.mock("@/lib/workflow-solidify-api", () => ({
  deleteTeamSkill: vi.fn(),
  listTeamSkills: vi.fn(),
  patchTeamSkill: vi.fn(),
  previewTeamSkillImpact: vi.fn(),
}));
vi.mock("@/lib/auth-api", () => ({
  fetchMe: vi.fn().mockResolvedValue({
    id: "user_1",
    email: "user@example.com",
    display_name: "User",
    is_team_admin: false,
  }),
}));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("@/lib/use-app-router", () => ({
  useAppRouter: () => router,
}));
vi.mock("@/components/skill-upload-modal", () => ({
  SkillUploadModal: () => null,
}));
vi.mock("@/components/skill-drawer", () => ({
  SkillDrawer: ({ target }: { target: { skill: { name: string }; prefill?: { candidate_id: string } | null } }) => (
    <div data-testid="skill-drawer" data-prefill={target.prefill?.candidate_id ?? ""}>{target.skill.name}</div>
  ),
}));
vi.mock("@/components/share/share-dialog", () => ({
  ShareDialog: ({ resourceId }: { resourceId: string }) => <div data-testid="share-dialog">{resourceId}</div>,
}));

const sampleSkill: SkillSummaryDTO = {
  name: "sample-analysis",
  title: "示例分析技能",
  description: "用于验证技能列表交互",
  version: "1.0.0",
  source_type: "builtin",
  enabled: true,
  size_bytes: 128,
  created_at: "2026-07-24T09:00:00Z",
  category: "analysis",
};

describe("SkillsSettingsContent interaction boundaries", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/skills/");
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  async function renderLoadedSkills({ expandAnalysis = true } = {}) {
    vi.mocked(fetchSkills).mockResolvedValue({
      builtin: [sampleSkill],
      user_upload: [],
      user_generated: [],
    });
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [] });
    vi.mocked(patchSkill).mockResolvedValue({
      ...sampleSkill,
      body_md: "",
      allowed_tools: [],
      scripts: [],
      source_turn_id: null,
      trigger_examples: [],
      references: [],
      evals_count: 0,
      has_evals: false,
    });
    vi.mocked(patchSkillsBulk).mockResolvedValue({
      items: [],
      errors: [],
    });

    renderIntl(<SkillsSettingsContent />);
    const analysisGroup = (await screen.findAllByRole("button", { name: /分析方法/ }))
      .find((button) => button.hasAttribute("aria-expanded"));
    expect(analysisGroup).toBeTruthy();
    if (expandAnalysis && analysisGroup?.getAttribute("aria-expanded") === "false") {
      fireEvent.click(analysisGroup);
    }
    if (expandAnalysis) expect(await screen.findByText("示例分析技能")).toBeTruthy();
    return analysisGroup as HTMLButtonElement;
  }

  it("offers 新建技能 in the page head before the list has loaded", () => {
    vi.mocked(fetchSkills).mockReturnValue(new Promise(() => undefined));
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [] });

    renderIntl(<SkillsSettingsContent />);

    expect(screen.getByRole("button", { name: "新建技能" })).toBeTruthy();
  });

  it("keeps built-in groups collapsed until the user asks for them", async () => {
    const analysisGroup = await renderLoadedSkills({ expandAnalysis: false });

    expect(analysisGroup.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("示例分析技能")).toBeNull();

    fireEvent.change(screen.getByRole("searchbox", { name: "搜索技能" }), {
      target: { value: "示例分析" },
    });
    expect(await screen.findByText("示例分析技能")).toBeTruthy();
  });

  it("separates built-in document uses while preserving filtered bulk targets", async () => {
    const documents = [
      { ...sampleSkill, name: "pptx", title: "Presentation guide", description: "Read and write presentations.", category: "documents" },
      { ...sampleSkill, name: "bowra-pptx", title: "Basic presentation", description: "Create a basic deck.", category: "documents" },
      { ...sampleSkill, name: "canvas-pptx", title: "Report presentation", description: "Export the existing report.", category: "documents" },
    ];
    vi.mocked(fetchSkills).mockResolvedValue({
      builtin: documents,
      user_upload: [{ ...documents[2], title: "Personal export", source_type: "user_upload" }],
      user_generated: [],
    });
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [] });
    vi.mocked(patchSkillsBulk).mockResolvedValue({ items: [], errors: [] });

    renderIntl(<SkillsSettingsContent />);
    const toggle = (await screen.findAllByRole("button", { name: /文档与导出/ }))
      .find((button) => button.hasAttribute("aria-expanded"));
    expect(toggle).toBeTruthy();
    fireEvent.click(toggle!);

    const groupBody = () => screen.getByRole("button", { name: /文档与导出/, expanded: true }).closest("tbody") as HTMLElement;
    const order = within(groupBody()).getAllByRole("row").map((row) => row.textContent ?? "");
    const at = (text: string) => order.findIndex((line) => line.includes(text));
    expect(at("方法与写作参考")).toBeLessThan(at("Presentation guide"));
    expect(at("Presentation guide")).toBeLessThan(at("基础文档生成"));
    expect(at("基础文档生成")).toBeLessThan(at("Basic presentation"));
    expect(at("Basic presentation")).toBeLessThan(at("已有报告导出"));
    expect(at("已有报告导出")).toBeLessThan(at("Report presentation"));
    expect(within(groupBody()).queryByText("Personal export")).toBeNull();

    fireEvent.change(screen.getByRole("searchbox", { name: "搜索技能" }), {
      target: { value: "existing report" },
    });
    expect(within(groupBody()).queryByText("方法与写作参考")).toBeNull();
    expect(within(groupBody()).queryByText("基础文档生成")).toBeNull();
    expect(within(groupBody()).getByText("已有报告导出")).toBeTruthy();
    fireEvent.click(within(groupBody()).getByRole("button", { name: "全部停用 文档与导出" }));
    await waitFor(() => expect(patchSkillsBulk).toHaveBeenCalledWith([{ name: "canvas-pptx", enabled: false }]));
  });

  it("does not open details when the per-user switch is toggled", async () => {
    await renderLoadedSkills();

    const toggle = screen.getByRole("switch", { name: "示例分析技能，只影响你自己的对话" });
    toggle.focus();
    fireEvent.click(toggle);

    await waitFor(() =>
      expect(patchSkill).toHaveBeenCalledWith("sample-analysis", {
        enabled: false,
      }),
    );
    expect(screen.queryByTestId("skill-drawer")).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("switch", { name: "示例分析技能，只影响你自己的对话" }),
      ),
    );
  });

  it("targets a Team Skill preference by stable id", async () => {
    vi.mocked(fetchSkills).mockResolvedValue({ builtin: [], user_upload: [], user_generated: [] });
    vi.mocked(listTeamSkills).mockResolvedValue({
      items: [{
        id: "oskill_team",
        name: "same-name",
        display_name: "团队同名",
        description: "团队 Skill",
        visibility: "team_wide",
        status: "enabled",
        verdict: null,
        size_bytes: 10,
        approval: "approved",
        my_enabled: true,
      }],
    });
    vi.mocked(patchSkill).mockResolvedValue({
      ...sampleSkill,
      name: "same-name",
      enabled: false,
      body_md: "",
      allowed_tools: [],
      scripts: [],
      source_turn_id: null,
      trigger_examples: [],
      references: [],
      evals_count: 0,
      has_evals: false,
    });

    renderIntl(<SkillsSettingsContent />);
    fireEvent.click(await screen.findByRole("switch", { name: "团队同名，只影响你自己的对话" }));

    await waitFor(() => expect(patchSkill).toHaveBeenCalledWith("same-name", {
      enabled: false,
      team_skill_id: "oskill_team",
    }));
  });

  it("shows a Team Skill the team turned off as off, locked and explained, and ignores presses", async () => {
    vi.mocked(fetchSkills).mockResolvedValue({ builtin: [], user_upload: [], user_generated: [] });
    vi.mocked(listTeamSkills).mockResolvedValue({
      items: [{
        id: "oskill_off",
        name: "team-off",
        display_name: "团队关闭的技能",
        description: "团队 Skill",
        visibility: "team_wide",
        status: "disabled",
        verdict: null,
        size_bytes: 10,
        approval: "approved",
        my_enabled: true,
      }],
    });

    renderIntl(<SkillsSettingsContent />);
    const toggle = await screen.findByRole("switch", { name: "团队关闭的技能，只影响你自己的对话" });

    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.getAttribute("aria-disabled")).toBe("true");
    const reason = document.getElementById(toggle.getAttribute("aria-describedby") ?? "");
    expect(reason?.textContent).toBe("团队已关闭");
    fireEvent.click(toggle);
    expect(patchSkill).not.toHaveBeenCalled();
    expect(screen.queryByTestId("skill-drawer")).toBeNull();
  });

  it("keeps the Team Skill id through guarded preview and confirmation", async () => {
    vi.mocked(fetchSkills).mockResolvedValue({
      impact_guard_enabled: true,
      builtin: [],
      user_upload: [],
      user_generated: [],
    });
    vi.mocked(listTeamSkills).mockResolvedValue({
      impact_guard_enabled: true,
      items: [{
        id: "oskill_guarded",
        name: "guarded-team",
        display_name: "受保护团队技能",
        description: "团队 Skill",
        visibility: "team_wide",
        status: "enabled",
        verdict: null,
        size_bytes: 10,
        approval: "approved",
        my_enabled: true,
      }],
    });
    vi.mocked(previewSkillImpact).mockResolvedValue({
      kind: "resource_change_impact",
      schema_version: 1,
      action: "patch",
      blocking: false,
      summary: {
        current_agent_count: 0,
        running_task_count: 0,
        draft_agent_count: 0,
        historical_agent_count: 0,
        scheduled_binding_count: 0,
        restricted_count: 0,
        completeness: "complete",
        reason_codes: [],
      },
      new_admission: "blocked_for_affected_agents",
      running_execution: "future_dispatch_blocked",
      already_sent_effect: "not_reversible",
      required_follow_up: [],
      impact_token: "team-preference-impact",
      expires_in_seconds: 300,
      command: { action: "patch", proposed_change: { enabled: false } },
      reason_codes: [],
    });

    renderIntl(<SkillsSettingsContent />);
    fireEvent.click(await screen.findByRole("switch", { name: "受保护团队技能，只影响你自己的对话" }));

    await waitFor(() => expect(previewSkillImpact).toHaveBeenCalledWith("guarded-team", {
      action: "patch",
      proposed_change: { enabled: false },
      team_skill_id: "oskill_guarded",
    }));
    fireEvent.click(await screen.findByRole("button", { name: "确认停用" }));
    await waitFor(() => expect(patchSkill).toHaveBeenCalled());
    expect(vi.mocked(patchSkill).mock.calls[0][1]).toEqual({
      enabled: false,
      team_skill_id: "oskill_guarded",
    });
  });

  it("reviews impact before disabling when the guard is enabled", async () => {
    vi.mocked(fetchSkills).mockResolvedValue({
      impact_guard_enabled: true,
      builtin: [sampleSkill],
      user_upload: [],
      user_generated: [],
    });
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [], impact_guard_enabled: true });
    vi.mocked(previewSkillImpact).mockResolvedValue({
      kind: "resource_change_impact",
      schema_version: 1,
      action: "patch",
      blocking: false,
      summary: {
        current_agent_count: 2,
        running_task_count: 1,
        draft_agent_count: 0,
        historical_agent_count: 0,
        scheduled_binding_count: 1,
        restricted_count: 0,
        completeness: "complete",
        reason_codes: [],
      },
      new_admission: "blocked_for_affected_agents",
      running_execution: "future_dispatch_blocked",
      already_sent_effect: "not_reversible",
      required_follow_up: [{ kind: "schedule_reconfirm", job_id: "job_1" }],
      impact_token: "impact-token",
      expires_in_seconds: 300,
      command: { action: "patch", proposed_change: { enabled: false } },
      reason_codes: [],
    });
    vi.mocked(patchSkill).mockResolvedValue({
      ...sampleSkill,
      enabled: false,
      body_md: "",
      allowed_tools: [],
      scripts: [],
      source_turn_id: null,
      trigger_examples: [],
      references: [],
      evals_count: 0,
      has_evals: false,
    });

    renderIntl(<SkillsSettingsContent />);
    const analysisGroup = (await screen.findAllByRole("button", { name: /分析方法/ }))
      .find((button) => button.hasAttribute("aria-expanded"));
    if (analysisGroup?.getAttribute("aria-expanded") === "false") fireEvent.click(analysisGroup);
    fireEvent.click(await screen.findByRole("switch", { name: "示例分析技能，只影响你自己的对话" }));

    expect(await screen.findByText("2 个当前智能体")).toBeTruthy();
    expect(patchSkill).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "确认停用" }));
    await waitFor(() => expect(patchSkill).toHaveBeenCalled());
    const guard = vi.mocked(patchSkill).mock.calls[0][2];
    expect(guard?.impactToken).toBe("impact-token");
    expect(guard?.idempotencyKey.length).toBeGreaterThanOrEqual(16);
  });

  it("opens the impact confirmation directly for protected deletion", async () => {
    const personalSkill: SkillSummaryDTO = {
      ...sampleSkill,
      id: "sk_personal",
      source_type: "user_upload",
    };
    vi.mocked(fetchSkills).mockResolvedValue({
      impact_guard_enabled: true,
      builtin: [],
      user_upload: [personalSkill],
      user_generated: [],
    });
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [], impact_guard_enabled: true });
    vi.mocked(previewSkillImpact).mockResolvedValue({
      kind: "resource_change_impact",
      schema_version: 1,
      action: "delete",
      blocking: false,
      summary: {
        current_agent_count: 0,
        running_task_count: 0,
        draft_agent_count: 0,
        historical_agent_count: 0,
        scheduled_binding_count: 0,
        restricted_count: 0,
        completeness: "complete",
        reason_codes: [],
      },
      new_admission: "blocked_for_affected_agents",
      running_execution: "future_dispatch_blocked",
      already_sent_effect: "not_reversible",
      required_follow_up: [],
      impact_token: "delete-impact-token",
      expires_in_seconds: 300,
      command: { action: "delete", proposed_change: {} },
      reason_codes: [],
    });
    vi.mocked(deleteSkill).mockResolvedValue();

    renderIntl(<SkillsSettingsContent />);
    await chooseRowAction("示例分析技能 的更多操作", /^删除/, { danger: true });

    expect(await screen.findByRole("button", { name: "确认删除" })).toBeTruthy();
    expect(screen.queryByText("技能文件将被移除，不可恢复。")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(deleteSkill).toHaveBeenCalled());
    expect(vi.mocked(deleteSkill).mock.calls[0][0]).toBe("sk_personal");
    expect(vi.mocked(deleteSkill).mock.calls[0][1]?.impactToken).toBe("delete-impact-token");
  });

  it("exposes one detail entry per skill row, named with its title and description", async () => {
    await renderLoadedSkills();

    const open = screen.getAllByRole("button", { name: /^示例分析技能/ });
    expect(open).toHaveLength(1);
    expect(open[0].textContent).toContain("用于验证技能列表交互");
    fireEvent.click(open[0]);
    expect((await screen.findByTestId("skill-drawer")).textContent).toBe("sample-analysis");
  });

  it("does not collapse the group when a bulk action is used", async () => {
    await renderLoadedSkills();

    fireEvent.click(screen.getByRole("button", { name: "全部停用 分析方法" }));

    await waitFor(() =>
      expect(patchSkillsBulk).toHaveBeenCalledWith([
        { name: "sample-analysis", enabled: false },
      ]),
    );
    expect(screen.getByText("示例分析技能")).toBeTruthy();
    expect(
      screen
        .getByRole("button", { expanded: true, name: /分析方法/ })
        .getAttribute("aria-expanded"),
    ).toBe("true");
  });

  it("asks before 全部停用 turns off a foundational Skill, as the single switch does", async () => {
    vi.mocked(fetchSkills).mockResolvedValue({
      builtin: [
        sampleSkill,
        { ...sampleSkill, name: "analyst-framework", title: "分析方法论骨架" },
      ],
      user_upload: [],
      user_generated: [],
    });
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [] });
    vi.mocked(patchSkillsBulk).mockResolvedValue({ items: [], errors: [] });
    renderIntl(<SkillsSettingsContent />);
    const group = (await screen.findAllByRole("button", { name: /分析方法/ }))
      .find((button) => button.hasAttribute("aria-expanded")) as HTMLButtonElement;
    if (group.getAttribute("aria-expanded") === "false") fireEvent.click(group);

    fireEvent.click(await screen.findByRole("button", { name: "全部停用 分析方法" }));
    const dialog = await screen.findByRole("dialog", { name: "同时停用骨架技能？" });
    expect(dialog.textContent).toContain("「分析方法」中包括骨架能力 「分析方法论骨架」");
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "同时停用骨架技能？" })).toBeNull());
    expect(patchSkillsBulk).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "全部停用 分析方法" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "同时停用骨架技能？" })).getByRole("button", { name: "仍要全部停用" }));
    await waitFor(() => expect(patchSkillsBulk).toHaveBeenCalledWith([
      { name: "sample-analysis", enabled: false },
      { name: "analyst-framework", enabled: false },
    ]));
  });

  it("does not render raw exception prose when the list request fails", async () => {
    const secret = "password=hunter2 at /srv/private/config.yaml";
    vi.mocked(fetchSkills).mockRejectedValue(new Error(secret));
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [] });

    renderIntl(<SkillsSettingsContent />);

    expect(
      // A thrown Error is not a browser transport failure (fe927ae3e), so the generic copy applies.
      await screen.findByText("操作未完成，请稍后重试。"),
    ).toBeTruthy();
    expect(document.body.textContent).not.toContain(secret);
  });

  it("preserves Agent repair context and applies the dependency search", async () => {
    window.history.replaceState({}, "", "/skills/?from_agent=osa_1&dependency=sample-analysis");
    await renderLoadedSkills({ expandAnalysis: false });

    expect(screen.getByText("正在筛选必要依赖“sample-analysis”相关的技能。")).toBeTruthy();
    expect(screen.getByRole("searchbox", { name: "搜索技能" }).getAttribute("value")).toBe("sample-analysis");
    expect(screen.getByText("示例分析技能")).toBeTruthy();
    expect(screen.getByRole("link", { name: /返回智能体详情/ }).getAttribute("href")).toContain("id=osa_1");
  });

  it("opens the team skill drawer with the feedback prefill from a flagged deep link, and only then", async () => {
    // agent-feedback-loop frontend batch C: peek at handoff on this unconditionally mounted page, resolving it only after me + team list both arrive.
    const teamRow = {
      id: "oskill_1", team_id: "team_a", name: "chart-style", display_name: "图表规范", description: "",
      visibility: "team_wide", approval: "approved", status: "enabled", created_by: "u_other",
    } as never;
    const stash = () => sessionStorage.setItem("bowhead:feedback-prefill", JSON.stringify({
      candidate_id: "fbc_sk", target_kind: "team_skill", target_ref: "oskill_1",
      prefill: { kind: "team_skill_body", edited_content: "x", rationale: "" }, base: {},
      banner: { candidate_id: "fbc_sk", proposer_id: "u", evidence_count: 1 },
    }));
    vi.mocked(fetchSkills).mockResolvedValue({ builtin: [], user_upload: [], user_generated: [] });
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [teamRow] });

    window.history.replaceState({}, "", "/skills/?skill=oskill_1&feedback_prefill=1");
    stash();
    renderIntl(<SkillsSettingsContent />);
    const drawer = await screen.findByTestId("skill-drawer");
    expect(drawer.getAttribute("data-prefill")).toBe("fbc_sk");
    cleanup();

    // Without the marker, clear a stale key: the link still opens the Skill (PRD FR21), with no prefill.
    window.history.replaceState({}, "", "/skills/?skill=oskill_1");
    stash();
    renderIntl(<SkillsSettingsContent />);
    const plain = await screen.findByTestId("skill-drawer");
    await waitFor(() => expect(sessionStorage.getItem("bowhead:feedback-prefill")).toBeNull());
    expect(plain.getAttribute("data-prefill")).toBeFalsy();
  });
});

describe("待处理导入徽标（skill-import 批3；re-review 指出此前零覆盖）", () => {
  // The earlier block registers cleanup only within its own describe; without our own registration here,
  // previous-case DOM survives, falsely failing assertions that no badge exists.
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const row = (name: string, importStatus: string | null): SkillSummaryDTO =>
    ({ ...sampleSkill, name, title: name, source_type: "user_upload", import_status: importStatus }) as SkillSummaryDTO;

  async function renderRows(rows: SkillSummaryDTO[]) {
    vi.mocked(fetchSkills).mockResolvedValue({ builtin: [], user_upload: rows, user_generated: [] });
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [] });
    renderIntl(<SkillsSettingsContent />);
    await screen.findByText(rows[0].title!);
  }

  it("pending 的行必须自己会说话——开关显示「开」而它其实不生效", async () => {
    await renderRows([row("pending-one", "pending")]);
    expect(screen.getByText("待处理导入")).toBeTruthy();
  });

  it("cleared / overridden / 无状态的行不挂徽标", async () => {
    await renderRows([row("a", null), row("b", "cleared"), row("c", "overridden")]);
    expect(screen.queryByText("待处理导入")).toBeNull();
  });
});

describe("team skill row “⋯” menu", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });
  const arrange = () => {
    vi.mocked(fetchSkills).mockResolvedValue({ builtin: [], user_upload: [], user_generated: [] });
    vi.mocked(listTeamSkills).mockResolvedValue({
      items: [{
        id: "oskill_mine",
        name: "weekly-review",
        display_name: "周报复盘",
        description: "团队 Skill",
        visibility: "team_wide",
        status: "enabled",
        verdict: null,
        size_bytes: 10,
        approval: "approved",
        my_enabled: true,
        created_by: "user_1",
      }],
    } as never);
    renderIntl(<SkillsSettingsContent />);
  };

  it("the menu is Share settings | Delete; Share settings opens the share dialog, not the delete confirmation", async () => {
    arrange();
    const menu = await openRowMenu("周报复盘 的更多操作");
    expect(menuItemNames(menu)).toEqual(["分享设置", "删除…"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "分享设置" }));
    expect((await screen.findByTestId("share-dialog")).textContent).toBe("oskill_mine");
    expect(screen.queryByRole("dialog", { name: "删除「周报复盘」？" })).toBeNull();
    expect(deleteTeamSkill).not.toHaveBeenCalled();
  });

  it("Delete is a danger item that opens the confirmation first, without deleting or opening sharing", async () => {
    arrange();
    await chooseRowAction("周报复盘 的更多操作", "删除…", { danger: true });
    expect(await screen.findByRole("dialog", { name: "删除「周报复盘」？" })).toBeTruthy();
    expect(screen.queryByTestId("share-dialog")).toBeNull();
    expect(deleteTeamSkill).not.toHaveBeenCalled();
  });
});

describe("SkillsSettingsContent verification badge only after a check (PRD FR17)", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const teamRow = (id: string, title: string, verdict: string | null) => ({
    id, name: id, display_name: title, description: "团队 Skill", visibility: "team_wide", status: "enabled",
    verdict, size_bytes: 10, approval: "approved", my_enabled: true,
  });

  it("shows 已验证 for a pass, 检查未通过 for a failure, and nothing when no check produced a result", async () => {
    vi.mocked(fetchSkills).mockResolvedValue({ builtin: [], user_upload: [], user_generated: [] });
    vi.mocked(listTeamSkills).mockResolvedValue({
      items: [
        teamRow("oskill_pass", "通过的技能", "pass"),
        teamRow("oskill_fail", "没通过的技能", "fail"),
        teamRow("oskill_none", "没检查的技能", null),
        teamRow("oskill_error", "没跑起来的技能", "error"),
      ],
    } as never);

    renderIntl(<SkillsSettingsContent />);
    const rowOf = async (title: string) => (await screen.findByText(title)).closest("tr") as HTMLElement;

    expect(within(await rowOf("通过的技能")).getByText("已验证")).toBeTruthy();
    expect(within(await rowOf("没通过的技能")).getByText("检查未通过")).toBeTruthy();
    for (const title of ["没检查的技能", "没跑起来的技能"]) {
      const row = await rowOf(title);
      expect(within(row).queryByText("已验证")).toBeNull();
      expect(within(row).queryByText("检查未通过")).toBeNull();
    }
    expect(screen.queryByText("未验证")).toBeNull();
  });
});

describe("SkillsSettingsContent ?skill= deep link (PRD FR21)", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    window.history.replaceState({}, "", "/skills/");
  });

  it("opens a personal Skill named in the link, as scheduled bindings send it", async () => {
    const own = { ...sampleSkill, id: "uskill_1", name: "weekly-report", title: "周报", source_type: "user_upload" } as SkillSummaryDTO;
    vi.mocked(fetchSkills).mockResolvedValue({ builtin: [], user_upload: [own], user_generated: [] });
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [] });

    window.history.replaceState({}, "", "/skills/?skill=weekly-report");
    renderIntl(<SkillsSettingsContent />);

    expect((await screen.findByTestId("skill-drawer")).textContent).toBe("weekly-report");
  });

  it("says a reference was not found when nothing matches and access requests are off", async () => {
    vi.mocked(fetchSkills).mockResolvedValue({ builtin: [sampleSkill], user_upload: [], user_generated: [] });
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [] });

    window.history.replaceState({}, "", "/skills/?skill=oskill_gone");
    renderIntl(<SkillsSettingsContent />);

    const banner = await screen.findByTestId("skill-deep-link-missing");
    expect(banner.textContent).toContain("oskill_gone");
    expect(screen.queryByTestId("skill-drawer")).toBeNull();
  });
});

describe("SkillsSettingsContent 全部技能 structure (Skills page S2)", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    window.history.replaceState({}, "", "/skills/");
  });

  const team = (extra: Record<string, unknown>) => ({
    id: "oskill_slides", name: "bowhead-slides", display_name: "团队版演示", description: "团队 Skill", visibility: "team_wide",
    status: "enabled", verdict: null, size_bytes: 10, approval: "approved", my_enabled: true, created_by: "user_1",
    approved_sha256: "sha-approved", updated_at: "2026-11-22T08:00:00Z", ...extra,
  });

  it("lists a personal Skill and its own Team Skill as one row with the team status (D4)", async () => {
    const own = { ...sampleSkill, name: "bowhead-slides", title: "Bowhead slides", source_type: "user_upload", content_sha256: "sha-approved" } as SkillSummaryDTO;
    vi.mocked(fetchSkills).mockResolvedValue({ builtin: [], user_upload: [own], user_generated: [] });
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [team({})] } as never);

    renderIntl(<SkillsSettingsContent />);
    const row = (await screen.findByText("Bowhead slides")).closest("tr") as HTMLElement;

    expect(within(row).getByText("已同步到团队")).toBeTruthy();
    expect(screen.queryByText("团队版演示")).toBeNull();
    expect(screen.queryByRole("rowgroup", { name: "团队共享给我" })).toBeNull();
  });

  it("lists the settings assistant's Skills read-only at the end, with the administrator's link", async () => {
    vi.mocked(fetchMe).mockResolvedValueOnce({ id: "user_1", email: "owner@example.com", display_name: "Owner", is_team_admin: true } as never);
    vi.mocked(fetchSkills).mockResolvedValue({
      builtin: [sampleSkill, { ...sampleSkill, name: "settings-configuration", title: "修改支持的设置", category: "platform" }],
      user_upload: [],
      user_generated: [],
    });
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [] });

    renderIntl(<SkillsSettingsContent />);
    const toggle = await screen.findByRole("button", { name: /系统设置助手专用/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    const group = toggle.closest("tbody") as HTMLElement;
    expect(group.getAttribute("data-group")).toBe("settings_agent");
    expect(within(group).getByText("1 个 · 只读")).toBeTruthy();
    const link = await within(group).findByRole("link", { name: "内置智能体 › 系统设置助手" });
    expect(link.getAttribute("href")).toBe("/agents/manage/builtin/configuration-agent/");

    fireEvent.click(toggle);
    const row = (await within(group).findByText("修改支持的设置")).closest("tr") as HTMLElement;
    expect(within(row).getByText("只读")).toBeTruthy();
    expect(within(row).queryByRole("switch")).toBeNull();
    expect(within(group).queryByRole("button", { name: /全部停用/ })).toBeNull();
  });

  it("tells members the settings Skills are only for the settings assistant", async () => {
    vi.mocked(fetchSkills).mockResolvedValue({
      builtin: [{ ...sampleSkill, name: "settings-configuration", title: "修改支持的设置", category: "platform" }],
      user_upload: [],
      user_generated: [],
    });
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [] });

    renderIntl(<SkillsSettingsContent />);
    const group = (await screen.findByRole("button", { name: /系统设置助手专用/ })).closest("tbody") as HTMLElement;
    expect(within(group).getByText("只供系统设置助手使用。")).toBeTruthy();
    expect(within(group).queryByRole("link")).toBeNull();
  });

  it("reads search and filters from the URL and writes changes back without adding history", async () => {
    window.history.replaceState({}, "", "/skills/?q=%E7%A4%BA%E4%BE%8B&state=enabled");
    vi.mocked(fetchSkills).mockResolvedValue({
      builtin: [sampleSkill, { ...sampleSkill, name: "other-off", title: "示例停用技能", enabled: false }],
      user_upload: [],
      user_generated: [],
    });
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [] });

    renderIntl(<SkillsSettingsContent />);
    expect(await screen.findByText("示例分析技能")).toBeTruthy();
    expect(screen.queryByText("示例停用技能")).toBeNull();
    expect((screen.getByRole("searchbox", { name: "搜索技能" }) as HTMLInputElement).value).toBe("示例");

    const entries = window.history.length;
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索技能" }), { target: { value: "" } });
    expect(window.location.search).toBe("?state=enabled");
    expect(window.history.length).toBe(entries);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("opens a row with one history entry naming the Skill, and Back closes it keeping the filters (FR15)", async () => {
    window.history.replaceState({}, "", "/skills/?q=%E7%A4%BA%E4%BE%8B");
    vi.mocked(fetchSkills).mockResolvedValue({ builtin: [sampleSkill], user_upload: [], user_generated: [] });
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [] });
    renderIntl(<SkillsSettingsContent />);
    const entries = window.history.length;

    fireEvent.click(await screen.findByRole("button", { name: /^示例分析技能/ }));
    expect((await screen.findByTestId("skill-drawer")).textContent).toBe("sample-analysis");
    expect(window.location.search).toBe("?q=%E7%A4%BA%E4%BE%8B&skill=sample-analysis");
    expect(window.history.length).toBe(entries + 1);

    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByTestId("skill-drawer")).toBeNull());
    expect((screen.getByRole("searchbox", { name: "搜索技能" }) as HTMLInputElement).value).toBe("示例");
    // Forward reopens it: the drawer follows the address.
    act(() => window.history.forward());
    expect((await screen.findByTestId("skill-drawer")).textContent).toBe("sample-analysis");
  });

  it("reopens a built-in Skill named by its address", async () => {
    window.history.replaceState({}, "", "/skills/?skill=sample-analysis");
    vi.mocked(fetchSkills).mockResolvedValue({ builtin: [sampleSkill], user_upload: [], user_generated: [] });
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [] });
    renderIntl(<SkillsSettingsContent />);

    expect((await screen.findByTestId("skill-drawer")).textContent).toBe("sample-analysis");
    expect(screen.queryByTestId("skill-deep-link-missing")).toBeNull();
  });

  it("shows the server's storage numbers as a meter", async () => {
    vi.mocked(fetchSkills).mockResolvedValue({
      builtin: [],
      user_upload: [{ ...sampleSkill, source_type: "user_upload" }],
      user_generated: [],
      storage: { used_bytes: 42 * 1024 * 1024, skill_count: 8, max_bytes: 100 * 1024 * 1024, max_skills: 30 },
    });
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [] });

    renderIntl(<SkillsSettingsContent />);
    const meter = await screen.findByRole("meter", { name: "存储用量" });
    expect(meter.getAttribute("aria-valuetext")).toBe("已用 42 MB / 100 MB · 8 / 30 个技能");
  });

  it("writes personal storage in MB with decimals, as the upload limits are written", async () => {
    vi.mocked(fetchSkills).mockResolvedValue({
      builtin: [],
      user_upload: [{ ...sampleSkill, source_type: "user_upload" }],
      user_generated: [],
      storage: { used_bytes: BYTES_PER_MB / 4, skill_count: 2, max_bytes: 100 * BYTES_PER_MB, max_skills: 30 },
    });
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [] });

    renderIntl(<SkillsSettingsContent />);
    expect((await screen.findByTestId("skills-storage")).textContent).toContain("已用 0.25 MB / 100 MB · 2 / 30 个技能");
  });

  it.each(["table", "list"] as const)("shows each personal Skill's size in MB in the %s layout", async (layout) => {
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: layout === "list" }));
    try {
      vi.mocked(fetchSkills).mockResolvedValue({
        builtin: [sampleSkill],
        user_upload: [{ ...sampleSkill, name: "uploaded-skill", title: "Uploaded Skill", description: "Uploaded instructions", source_type: "user_upload", size_bytes: BYTES_PER_MB / 4 }],
        user_generated: [{ ...sampleSkill, name: "generated-skill", title: "Generated Skill", description: "", source_type: "user_generated" }],
      });
      vi.mocked(listTeamSkills).mockResolvedValue({ items: [] });
      renderIntl(<SkillsSettingsContent />);

      const personalSkills = await screen.findByRole(layout === "table" ? "rowgroup" : "list", { name: "我的技能" });
      expect(within(personalSkills).getByText("0.25 MB · Uploaded instructions")).toBeTruthy();
      expect(within(personalSkills).getByText("< 0.01 MB")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /分析方法/ }));
      expect(screen.getAllByText("< 0.01 MB")).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("turns on every listed team Skill for the viewer, skipping one the team turned off", async () => {
    vi.mocked(fetchSkills).mockResolvedValue({ builtin: [], user_upload: [], user_generated: [] });
    vi.mocked(listTeamSkills).mockResolvedValue({
      items: [
        team({ id: "oskill_a", name: "a", display_name: "甲", my_enabled: false, created_by: "u_other" }),
        team({ id: "oskill_b", name: "b", display_name: "乙", my_enabled: false, status: "disabled", created_by: "u_other" }),
        team({ id: "oskill_c", name: "c", display_name: "丙", created_by: "u_other" }),
      ],
    } as never);

    renderIntl(<SkillsSettingsContent />);
    fireEvent.click(await screen.findByRole("button", { name: "全部启用 团队共享给我" }));

    await waitFor(() => expect(patchSkill).toHaveBeenCalledTimes(1));
    expect(patchSkill).toHaveBeenCalledWith("a", { enabled: true, team_skill_id: "oskill_a" });
    expect(patchSkillsBulk).not.toHaveBeenCalled();
  });
});
