/**
 * SkillDrawer · Files tab for a team-shared skill.
 *
 * User reported “skill 发布到团队后关联的 skill 没了”: team copies always carried references on disk,
 * but the team drawer previously rendered only SKILL.md body, without a file view. Lock the repaired user experience:
 * team targets also show Files (N); clicking entries opens a secondary content view, using **team endpoints** addressed by row ID,
 * not skill name—personal endpoints always return 404 for team rows.
 */

import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";

import { SkillDrawer, type SkillDrawerTarget } from "./skill-drawer";

const { getTeamSkill, getTeamSkillFile, getTeamSkillPackageFile, fetchSkillDetail, fetchSkillFile, fetchSkillPackageFile } = vi.hoisted(() => ({
  getTeamSkill: vi.fn(),
  getTeamSkillFile: vi.fn(),
  getTeamSkillPackageFile: vi.fn(),
  fetchSkillDetail: vi.fn(),
  fetchSkillFile: vi.fn(),
  fetchSkillPackageFile: vi.fn(),
}));

vi.mock("@/lib/workflow-solidify-api", () => ({
  getTeamSkill,
  getTeamSkillFile,
  getTeamSkillPackageFile,
  copyTeamSkillToPersonal: vi.fn(),
  promoteSkill: vi.fn(),
  withdrawTeamSkill: vi.fn(),
}));

vi.mock("@/lib/api", () => ({ fetchSkillDetail, fetchSkillFile, fetchSkillPackageFile }));

vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push: vi.fn() }) }));

const TEAM_ROW = {
  id: "oskill_1",
  team_id: "team_a",
  name: "channel-gm-recipe",
  display_name: "渠道毛利核对",
  description: "渠道毛利核对",
  visibility: "team_wide",
  status: "enabled",
  verdict: "pass",
  size_bytes: 53849,
  created_by: "u_b",
  created_by_name: "同事",
  created_at: "2026-08-01T00:00:00Z",
  updated_at: "2026-08-01T00:00:00Z",
  approval: "approved",
};

const TARGET: SkillDrawerTarget = { kind: "team", skill: TEAM_ROW as never, canManage: false, canEdit: false };

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SkillDrawer · 团队 skill 文件面", () => {
  it("列出 references/scripts 并从团队端点读取单文件", async () => {
    getTeamSkill.mockResolvedValue({
      ...TEAM_ROW,
      body_md: "# 渠道毛利\n步骤...",
      references: [{ name: "metrics.md", size: 29960 }],
      scripts: [{ name: "step_1.py", size: 120 }],
      evals_count: 0,
      has_evals: false,
    });
    getTeamSkillFile.mockResolvedValue({
      path: "references/metrics.md",
      content: "# 口径\n毛利=收入-成本",
      size: 29960,
      mime: "text/markdown",
    });

    renderIntl(<SkillDrawer target={TARGET} onClose={() => {}} />);

    const descriptionTab = await screen.findByRole("tab", { name: "说明" });
    const filesTab = await screen.findByRole("tab", { name: /文件/ });
    descriptionTab.focus();
    fireEvent.keyDown(descriptionTab, { key: "ArrowRight" });
    expect(filesTab.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(filesTab);
    expect(await screen.findByText("metrics.md")).toBeTruthy();
    expect(screen.getByText("step_1.py")).toBeTruthy();

    fireEvent.click(screen.getByText("metrics.md"));
    await waitFor(() => expect(screen.getByText(/毛利=收入-成本/)).toBeTruthy());
    // Address by team row ID; never call the personal endpoint (by skill name), which always returns 404 for team rows.
    expect(getTeamSkillFile).toHaveBeenCalledWith("oskill_1", "references", "metrics.md");
    expect(fetchSkillFile).not.toHaveBeenCalled();
  });

  /* The settings page shows what Agents can read: every package file, read through the package endpoint by path. */
  it("列出整包文件；三个目录以外的文件按路径读取", async () => {
    getTeamSkill.mockResolvedValue({
      ...TEAM_ROW,
      body_md: "# 渠道毛利",
      references: [{ name: "metrics.md", size: 29960 }],
      scripts: [{ name: "step_1.py", size: 120 }],
      package_files: [
        { path: "README.md", size: 7 },
        { path: "SKILL.md", size: 90 },
        { path: "assets/deck.pptx", size: 2048 },
        { path: "references/metrics.md", size: 29960 },
        { path: "scripts/step_1.py", size: 120 },
      ],
      evals_count: 0,
      has_evals: false,
    });
    getTeamSkillPackageFile.mockImplementation(async (_id: string, path: string) =>
      path === "README.md"
        ? { path, content: "read me", unavailable: null, size: 7, mime: "text/markdown" }
        : { path, content: null, unavailable: "binary", size: 2048, mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
    );

    renderIntl(<SkillDrawer target={{ ...TARGET, canEdit: true }} onClose={() => {}} />);

    fireEvent.click(await screen.findByRole("tab", { name: "文件 (4)" }));
    expect(await screen.findByText("assets · 1")).toBeTruthy();
    expect(screen.getByText("根目录 · 1")).toBeTruthy();
    // SKILL.md is the description tab, not listed again.
    expect(screen.queryByText("SKILL.md")).toBeNull();

    fireEvent.click(screen.getByText("deck.pptx"));
    await waitFor(() => expect(screen.getByText(/这个文件不是文本/)).toBeTruthy());
    expect(getTeamSkillPackageFile).toHaveBeenCalledWith("oskill_1", "assets/deck.pptx");
    // A file that is not text is replaced by a new upload, never edited here.
    expect(screen.getByText(/要替换它，请上传新版本的技能包/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "编辑" })).toBeNull();

    fireEvent.click(screen.getByText("返回文件列表"));
    fireEvent.click(await screen.findByText("README.md"));
    await waitFor(() => expect(screen.getByText("read me")).toBeTruthy());
    expect(screen.getByRole("button", { name: "编辑" })).toBeTruthy();

    // Files in the editable folders keep their editing endpoint and the Edit button.
    getTeamSkillFile.mockResolvedValue({ path: "references/metrics.md", content: "口径", size: 29960, mime: "text/markdown", content_sha256: "a".repeat(64) });
    fireEvent.click(screen.getByText("返回文件列表"));
    fireEvent.click(await screen.findByText("metrics.md"));
    await waitFor(() => expect(screen.getByText("口径")).toBeTruthy());
    expect(getTeamSkillFile).toHaveBeenCalledWith("oskill_1", "references", "metrics.md");
    expect(screen.getByRole("button", { name: "编辑" })).toBeTruthy();
  });

  it("没有附属文件时不出「文件」tab（老形态不回退）", async () => {
    getTeamSkill.mockResolvedValue({ ...TEAM_ROW, body_md: "# 渠道毛利", references: [], scripts: [] });

    renderIntl(<SkillDrawer target={TARGET} onClose={() => {}} />);

    await screen.findByText(/渠道毛利/);
    expect(screen.queryByRole("tab", { name: /文件/ })).toBeNull();
  });

  it("老后端不下发 bundle 字段时按空处理，不崩", async () => {
    getTeamSkill.mockResolvedValue({ ...TEAM_ROW, body_md: "# 渠道毛利" });

    renderIntl(<SkillDrawer target={TARGET} onClose={() => {}} />);

    await screen.findByText(/渠道毛利/);
    expect(screen.queryByRole("tab", { name: /文件/ })).toBeNull();
  });

  /* Negative control: personal skills must behave exactly as before—the same tabs/file view, still using personal endpoints. */
  it("个人 skill 仍走个人端点（按 skill 名寻址）", async () => {
    fetchSkillDetail.mockResolvedValue({
      name: "dupont",
      title: "杜邦分析",
      source_type: "user_upload",
      enabled: true,
      size_bytes: 4200,
      body_md: "# 杜邦",
      allowed_tools: [],
      scripts: [],
      trigger_examples: [],
      references: [{ name: "dupont-5step.md", size: 4200 }],
      evals_count: 0,
      has_evals: false,
      source_turn_id: null,
    });
    fetchSkillFile.mockResolvedValue({
      path: "references/dupont-5step.md",
      content: "五步拆解",
      size: 4200,
      mime: "text/markdown",
    });

    renderIntl(
      <SkillDrawer
        target={{ kind: "skill", skill: { name: "dupont", title: "杜邦分析", source_type: "user_upload", enabled: true, size_bytes: 4200 } as never }}
        onClose={() => {}}
      />,
    );

    fireEvent.click(await screen.findByRole("tab", { name: /文件/ }));
    fireEvent.click(await screen.findByText("dupont-5step.md"));
    await waitFor(() => expect(screen.getByText("五步拆解")).toBeTruthy());
    expect(fetchSkillFile).toHaveBeenCalledWith("dupont", "references", "dupont-5step.md");
    expect(getTeamSkillFile).not.toHaveBeenCalled();
  });
});

describe("SkillDrawer · 团队技能 management mode (Skills page S3 FR13)", () => {
  const managed = (extra: Record<string, unknown> = {}): SkillDrawerTarget => ({
    kind: "team",
    skill: {
      ...TEAM_ROW,
      share_count: 0,
      approved_by: "usr_cai",
      approved_by_name: "Cai Wu",
      approved_at: "2026-08-02T00:00:00Z",
      last_changed_by_name: "Ann Lee",
      last_changed_at: "2026-08-03T00:00:00Z",
      ...extra,
    } as never,
    canManage: true,
    canEdit: true,
  });

  it("puts the team switch and the row's team actions in the head, and says who it reaches and who approved it", async () => {
    getTeamSkill.mockResolvedValue({ ...TEAM_ROW, body_md: "# 渠道毛利", references: [], scripts: [], evals_count: 0, has_evals: false });
    const onToggleTeam = vi.fn();
    const onShare = vi.fn();
    renderIntl(
      <SkillDrawer
        target={managed({ candidate_state: "pending" })}
        onClose={() => {}}
        teamManage={{ onToggleTeam, actions: [{ id: "share", label: "分享…", onSelect: onShare }] }}
      />,
    );

    const toggle = await screen.findByRole("switch", { name: "渠道毛利核对，影响全团队" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(onToggleTeam).toHaveBeenCalledWith(false);
    fireEvent.click(screen.getByRole("button", { name: "渠道毛利核对 的更多操作" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "分享…" }));
    expect(onShare).toHaveBeenCalled();

    const info = screen.getByTestId("skill-drawer-team-info");
    expect(info.textContent).toContain("受众全团队");
    expect(info.textContent).toMatch(/审批Cai Wu 通过 · .+ · 有更新等待审批/);
    expect(info.textContent).toMatch(/更新Ann Lee · /);
  });

  it("keeps the read-only state and no management lines without it", async () => {
    getTeamSkill.mockResolvedValue({ ...TEAM_ROW, body_md: "# 渠道毛利", references: [], scripts: [], evals_count: 0, has_evals: false });
    renderIntl(<SkillDrawer target={managed()} onClose={() => {}} />);

    await waitFor(() => expect(getTeamSkill).toHaveBeenCalled());
    expect(document.querySelector('[data-state="positive"]')?.textContent).toBe("启用中");
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByTestId("skill-drawer-team-info")).toBeNull();
    expect(screen.queryByRole("button", { name: "渠道毛利核对 的更多操作" })).toBeNull();
  });

  it("is the shared drawer, named by the Skill, and a bottom sheet on narrow screens (Skills page S4)", async () => {
    getTeamSkill.mockResolvedValue({ ...TEAM_ROW, body_md: "# 渠道毛利", references: [], scripts: [], evals_count: 0, has_evals: false });
    const original = window.matchMedia;
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    });
    try {
      const onClose = vi.fn();
      renderIntl(<SkillDrawer target={managed()} onClose={onClose} />);
      const dialog = await screen.findByRole("dialog", { name: "渠道毛利核对" });
      await waitFor(() => expect(dialog.getAttribute("data-dialog-presentation")).toBe("sheet"));
      fireEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
      expect(onClose).toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, "matchMedia", { configurable: true, value: original });
    }
  });
});
