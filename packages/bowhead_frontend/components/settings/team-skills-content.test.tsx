import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { followHistoryWrites } from "@/__tests__/helpers/location-search-params";
import { renderIntl } from "@/__tests__/intl-render";
import { chooseRowAction, menuItemNames, openRowMenu } from "@/__tests__/row-actions";
import { ApiError } from "@/lib/api-client";
import type { TeamSkillPublic } from "@/lib/workflow-solidify-api";

const listTeamSkillsMock = vi.fn();
const rejectTeamSkillMock = vi.fn();
const patchTeamSkillMock = vi.fn();
const previewTeamSkillImpactMock = vi.fn();
const copyMock = vi.fn();
const fetchMeMock = vi.fn();
const toastMock = vi.fn();
const pushMock = vi.fn();
const replaceMock = vi.fn();
const ADMIN = { id: "usr_viewer", is_team_admin: true, team_role: "team_admin", capabilities: { workflow_creator: true } };
vi.mock("next/navigation", async () => (await import("@/__tests__/helpers/location-search-params")).navigationMock());
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push: pushMock, replace: replaceMock }) }));
vi.mock("@/lib/auth-api", () => ({ fetchMe: (...args: unknown[]) => fetchMeMock(...args) }));
vi.mock("@/lib/use-toast", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-toast")>()),
  toast: (...args: unknown[]) => toastMock(...args),
}));
vi.mock("@/lib/workflow-solidify-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workflow-solidify-api")>()),
  listTeamSkills: (...args: unknown[]) => listTeamSkillsMock(...args),
  rejectTeamSkill: (...args: unknown[]) => rejectTeamSkillMock(...args),
  patchTeamSkill: (...args: unknown[]) => patchTeamSkillMock(...args),
  previewTeamSkillImpact: (...args: unknown[]) => previewTeamSkillImpactMock(...args),
  copyTeamSkillToPersonal: (...args: unknown[]) => copyMock(...args),
}));
vi.mock("@/components/skill-drawer", () => ({
  SkillDrawer: ({
    target,
    onClose,
    teamManage,
  }: {
    target: { skill: TeamSkillPublic; initialTab?: string };
    onClose: () => void;
    teamManage?: { onToggleTeam: (enabled: boolean) => void; actions: { id: string; label: string }[] };
  }) => (
    <div data-testid="skill-drawer" data-tab={target.initialTab ?? ""}>
      {target.skill.name}
      <span data-testid="drawer-actions">{teamManage?.actions.map((action) => action.id).join(",")}</span>
      <button type="button" onClick={() => teamManage?.onToggleTeam(false)}>drawer team off</button>
      <button type="button" onClick={onClose}>close drawer</button>
    </div>
  ),
}));
const uploadProps = vi.hoisted(() => ({ current: null as null | { open: boolean; onUploaded: (skill: { name: string; import_status?: string }) => void } }));
vi.mock("@/components/skill-upload-modal", () => ({
  SkillUploadModal: (props: { open: boolean; onUploaded: (skill: { name: string; import_status?: string }) => void }) => {
    uploadProps.current = props;
    return props.open ? <div data-testid="upload-modal" /> : null;
  },
}));
vi.mock("@/components/share/share-dialog", () => ({
  ShareDialog: ({ resourceId }: { resourceId: string }) => <div data-testid="share-dialog">{resourceId}</div>,
}));

import LegacyWorkflowsRedirect from "@/app/(app)/team/settings/workflows/page";
import { TeamSkillsContent } from "./team-skills-content";

function skill(name: string, overrides: Partial<TeamSkillPublic>): TeamSkillPublic {
  return {
    id: `oskill_${name}`,
    name,
    display_name: name,
    description: "",
    visibility: "team_wide",
    status: "enabled",
    verdict: null,
    size_bytes: 579_584,
    approval: "approved",
    updated_at: "2026-09-04T08:00:00Z",
    ...overrides,
  };
}

let restoreHistory: () => void = () => undefined;
beforeEach(() => {
  restoreHistory = followHistoryWrites();
  window.history.replaceState(null, "", "/skills/team/");
  fetchMeMock.mockResolvedValue(ADMIN);
  patchTeamSkillMock.mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  restoreHistory();
});

describe("Team Skills tab", () => {
  it("sits under the 全部技能 page head and the route tabs", async () => {
    listTeamSkillsMock.mockResolvedValue({ items: [] });
    renderIntl(<TeamSkillsContent />);

    expect(screen.getByRole("heading", { level: 1, name: "技能" })).toBeTruthy();
    expect(screen.getByText("启用你的对话可以使用的技能，或上传、新建自己的技能。")).toBeTruthy();
    // Offered with the head, not after a list loads, so the head does not shift.
    expect(screen.getByRole("button", { name: "新建技能" })).toBeTruthy();
    const tabs = await screen.findByRole("navigation", { name: "技能视图" });
    expect(within(tabs).getByRole("link", { name: "全部技能" }).getAttribute("href")).toBe("/skills/");
    const team = within(tabs).getByRole("link", { name: "团队技能" });
    expect(team.getAttribute("href")).toBe("/skills/team/");
    expect(team.getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("link", { name: "全部技能 › 我的" })).toBeNull();
  });

  it("opens an uploaded Skill on 全部技能", async () => {
    listTeamSkillsMock.mockResolvedValue({ items: [] });
    renderIntl(<TeamSkillsContent />);

    fireEvent.click((await screen.findAllByRole("button", { name: "上传技能" }))[0]);
    expect(screen.getByTestId("upload-modal")).toBeTruthy();
    act(() => uploadProps.current?.onUploaded({ name: "weekly-report" }));
    expect(pushMock).toHaveBeenCalledWith("/skills/?skill=weekly-report");
    pushMock.mockClear();
    // A blocked import keeps the receipt open to explain it; the page stays.
    act(() => uploadProps.current?.onUploaded({ name: "blocked", import_status: "pending" }));
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("tells a member who opens it directly who may manage team Skills and loads nothing", async () => {
    fetchMeMock.mockResolvedValue({ ...ADMIN, is_team_admin: false, team_role: "member" });
    renderIntl(<TeamSkillsContent />);

    const denied = await screen.findByTestId("team-skills-denied");
    expect(denied.textContent).toContain("只有负责人和管理员能管理团队技能");
    expect(screen.queryByRole("navigation", { name: "技能视图" })).toBeNull();
    expect(listTeamSkillsMock).not.toHaveBeenCalled();
    fireEvent.click(within(denied).getByRole("button", { name: "打开全部技能" }));
    expect(pushMock).toHaveBeenCalledWith("/skills/");
  });

  it("shows loading, not a zero count or the empty state, until the team list arrives", async () => {
    let answer: (value: { items: TeamSkillPublic[] }) => void = () => undefined;
    listTeamSkillsMock.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    renderIntl(<TeamSkillsContent />);

    await waitFor(() => expect(listTeamSkillsMock).toHaveBeenCalled());
    expect(screen.getByRole("status", { name: "加载中…" })).toBeTruthy();
    expect(screen.queryByText("还没有团队技能")).toBeNull();
    expect(screen.queryByText(/^0 个/)).toBeNull();

    answer({ items: [] });
    expect(await screen.findByText("还没有团队技能")).toBeTruthy();
    expect(screen.getByText(/「提交到团队」/)).toBeTruthy();
    expect(screen.queryByText(/固化此流程/)).toBeNull();
  });

  it("shows only the error with a retry when the team list fails", async () => {
    listTeamSkillsMock.mockRejectedValue(new Error("boom"));
    renderIntl(<TeamSkillsContent />);

    expect(await screen.findByText("操作未完成，请稍后重试。")).toBeTruthy();
    expect(screen.queryByText("还没有团队技能")).toBeNull();
    expect(screen.queryByText(/^0 个/)).toBeNull();
    expect(screen.queryByRole("status", { name: "加载中…" })).toBeNull();
  });

  it("keeps the old Team settings route working by redirecting with its query and hash", () => {
    window.history.replaceState(null, "", "/team/settings/workflows/?focus=oskill_a#approvals");
    renderIntl(<LegacyWorkflowsRedirect />);
    expect(replaceMock).toHaveBeenCalledWith("/skills/team/?focus=oskill_a#approvals");
  });
});

describe("TeamSkillsContent table (Skills page S3)", () => {
  const items = () => [
    skill("named-recipe", {
      display_name: "周报模板",
      description: "每周汇总",
      share_count: 0,
      last_changed_by_name: "Ann Lee",
      last_changed_at: "2026-09-03T08:00:00Z",
      usage_summary: { agent_count: 2 } as never,
    }),
    // Unresolvable person: the list sends null and the column shows only the date, never the id.
    skill("ghost-recipe", { visibility: "creator_only", audience: "custom", share_count: 2, status: "disabled", last_changed_by_name: null, last_changed_at: "2026-09-02T08:00:00Z" }),
    skill("private-recipe", { visibility: "creator_only", audience: "private" }),
    skill("waiting-recipe", { approval: "pending", created_by: "usr_24f0f61b37bb", created_by_name: "usr_24f0f61b37bb" }),
    skill("returned-recipe", { approval: "rejected", rejected_reason: "Uses an unapproved host" }),
  ];

  it("lists one row per Skill with audience, last change and the team switch; waiting and returned ones elsewhere", async () => {
    listTeamSkillsMock.mockResolvedValue({ items: items() });
    renderIntl(<TeamSkillsContent />);

    const table = await screen.findByRole("table", { name: "团队技能" });
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["技能", "受众", "使用中", "更新", "团队开关", "操作"]);
    const row = within(table).getByTestId("team-skill-row-named-recipe");
    expect(row.textContent).toContain("周报模板");
    expect(row.textContent).toContain("每周汇总");
    expect(row.textContent).toContain("全团队");
    expect(row.textContent).toContain("Ann Lee");
    expect(within(table).getByTestId("team-skill-row-ghost-recipe").textContent).toContain("指定 2 人");
    expect(within(table).getByTestId("team-skill-row-private-recipe").textContent).toContain("仅创建者");
    expect(within(row).getByRole("switch", { name: "周报模板，影响全团队" }).getAttribute("aria-checked")).toBe("true");
    expect(within(table).getByRole("switch", { name: "ghost-recipe，影响全团队" }).getAttribute("aria-checked")).toBe("false");
    // A waiting first submission is only in the approvals section; a returned one only under 已退回.
    expect(within(table).queryByTestId("team-skill-row-waiting-recipe")).toBeNull();
    expect(within(table).queryByTestId("team-skill-row-returned-recipe")).toBeNull();
    expect(screen.getByTestId("wf-approval-waiting-recipe")).toBeTruthy();
    expect(screen.getByText("待审批 1")).toBeTruthy();
    expect(screen.getByTestId("team-skills-count").textContent).toBe("3 个技能");
    expect(document.body.textContent).not.toMatch(/usr_/);
  });

  it("lists returned first submissions under 已退回 with their reason and only 删除", async () => {
    window.history.replaceState(null, "", "/skills/team/?state=rejected");
    listTeamSkillsMock.mockResolvedValue({ items: items() });
    renderIntl(<TeamSkillsContent />);

    const row = await screen.findByTestId("team-skill-row-returned-recipe");
    expect(row.textContent).toContain("退回理由：Uses an unapproved host");
    expect(within(row).queryByRole("switch")).toBeNull();
    expect(row.textContent).toContain("已退回");
    expect(screen.getByTestId("team-skills-count").textContent).toBe("1 个技能");
    expect(menuItemNames(await openRowMenu("returned-recipe 的更多操作"))).toEqual(["删除…"]);
  });

  it("keeps search and filters in the address without adding history", async () => {
    listTeamSkillsMock.mockResolvedValue({ items: items() });
    renderIntl(<TeamSkillsContent />);
    await screen.findByRole("table", { name: "团队技能" });
    const entries = window.history.length;

    fireEvent.change(screen.getByRole("searchbox", { name: "搜索技能" }), { target: { value: "周报" } });
    await waitFor(() => expect(window.location.search).toBe("?q=%E5%91%A8%E6%8A%A5"));
    expect(screen.queryByTestId("team-skill-row-ghost-recipe")).toBeNull();
    expect(window.history.length).toBe(entries);
  });

  it("turns a Skill off for the team at once without the impact guard", async () => {
    listTeamSkillsMock.mockResolvedValue({ items: items(), impact_guard_enabled: false });
    renderIntl(<TeamSkillsContent />);

    fireEvent.click(await screen.findByRole("switch", { name: "周报模板，影响全团队" }));
    await waitFor(() => expect(patchTeamSkillMock).toHaveBeenCalledWith("oskill_named-recipe", { status: "disabled" }));
    expect(previewTeamSkillImpactMock).not.toHaveBeenCalled();
  });

  it("keeps the row it switched in place, though the switch makes it the newest change", async () => {
    listTeamSkillsMock.mockResolvedValue({ items: items(), impact_guard_enabled: false });
    renderIntl(<TeamSkillsContent />);
    const table = await screen.findByRole("table", { name: "团队技能" });
    const order = () => within(table).getAllByTestId(/^team-skill-row-/).map((row) => row.getAttribute("data-testid"));
    const before = order();
    expect(before.indexOf("team-skill-row-ghost-recipe")).toBeGreaterThan(0);
    const ghostRow = () => within(table).getByTestId("team-skill-row-ghost-recipe");
    const ghostBefore = ghostRow().textContent;

    // The refresh after the switch reports ghost-recipe as changed just now, which sorts it first on a fresh load.
    listTeamSkillsMock.mockResolvedValue({
      items: items().map((row) => (row.name === "ghost-recipe" ? { ...row, status: "enabled", last_changed_at: "2026-12-06T08:00:00Z" } : row)),
      impact_guard_enabled: false,
    });
    fireEvent.click(within(table).getByRole("switch", { name: "ghost-recipe，影响全团队" }));
    // The new last change shows once the refresh has landed.
    await waitFor(() => expect(ghostRow().textContent).not.toBe(ghostBefore));
    expect(order()).toEqual(before);
  });

  it("names the affected Agents before turning a Skill off when the impact guard is on", async () => {
    listTeamSkillsMock.mockResolvedValue({ items: items(), impact_guard_enabled: true });
    previewTeamSkillImpactMock.mockResolvedValue({
      blocking: false,
      impact_token: "tok",
      reason_codes: [],
      required_follow_up: [],
      summary: { current_agent_count: 2, draft_agent_count: 0, running_task_count: 0, scheduled_binding_count: 1 },
    });
    renderIntl(<TeamSkillsContent />);

    fireEvent.click(await screen.findByRole("switch", { name: "周报模板，影响全团队" }));
    expect(await screen.findByRole("dialog", { name: "停用「周报模板」？" })).toBeTruthy();
    expect(previewTeamSkillImpactMock).toHaveBeenCalledWith("oskill_named-recipe", { action: "patch", proposed_change: { status: "disabled" } });
    expect(patchTeamSkillMock).not.toHaveBeenCalled();
  });

  it("asks before replacing a personal Skill of the same name, then offers to open the copy", async () => {
    listTeamSkillsMock.mockResolvedValue({ items: items() });
    copyMock.mockRejectedValueOnce(new ApiError(409, "exists", { code: "E_SKILL_NAME_EXISTS" })).mockResolvedValueOnce({ name: "named-recipe" });
    renderIntl(<TeamSkillsContent />);

    await chooseRowAction("周报模板 的更多操作", "复制为我的技能");
    const dialog = await screen.findByRole("dialog", { name: "覆盖你的同名技能？" });
    expect(copyMock).toHaveBeenCalledWith("oskill_named-recipe", false);
    fireEvent.click(within(dialog).getByRole("button", { name: "覆盖" }));
    await waitFor(() => expect(copyMock).toHaveBeenLastCalledWith("oskill_named-recipe", true));
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ kind: "success", link: { label: "打开", href: "/skills/?skill=named-recipe" } })),
    );
  });
});

describe("TeamSkillsContent drawer and address (FR13, FR15)", () => {
  const items = () => [
    skill("named-recipe", { display_name: "周报模板" }),
    skill("update-recipe", { candidate_state: "pending" }),
    skill("waiting-recipe", { approval: "pending" }),
  ];

  it("opens a row in management mode with one history entry, and Back closes it keeping the filters", async () => {
    window.history.replaceState(null, "", "/skills/team/?q=%E5%91%A8");
    listTeamSkillsMock.mockResolvedValue({ items: items() });
    renderIntl(<TeamSkillsContent />);
    const entries = window.history.length;

    fireEvent.click(await screen.findByRole("button", { name: "周报模板" }));
    const drawer = await screen.findByTestId("skill-drawer");
    expect(drawer.textContent).toContain("named-recipe");
    // 复制为我的技能 is the drawer's own copy bar, so the head menu leaves it out.
    expect(within(drawer).getByTestId("drawer-actions").textContent).toBe("share,delete");
    expect(window.location.search).toBe("?q=%E5%91%A8&skill=oskill_named-recipe");
    expect(window.history.length).toBe(entries + 1);

    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByTestId("skill-drawer")).toBeNull());
    expect((screen.getByRole("searchbox", { name: "搜索技能" }) as HTMLInputElement).value).toBe("周");
  });

  it("turns a Skill off from the drawer's team switch", async () => {
    window.history.replaceState(null, "", "/skills/team/?skill=oskill_named-recipe");
    listTeamSkillsMock.mockResolvedValue({ items: items() });
    renderIntl(<TeamSkillsContent />);

    fireEvent.click(within(await screen.findByTestId("skill-drawer")).getByRole("button", { name: "drawer team off" }));
    await waitFor(() => expect(patchTeamSkillMock).toHaveBeenCalledWith("oskill_named-recipe", { status: "disabled" }));
  });

  it("marks the approval card a notification names instead of opening a drawer", async () => {
    window.history.replaceState(null, "", "/skills/team/?skill=oskill_update-recipe");
    listTeamSkillsMock.mockResolvedValue({ items: items() });
    renderIntl(<TeamSkillsContent />);

    const card = await screen.findByTestId("wf-approval-update-recipe");
    expect(card.getAttribute("data-targeted")).toBe("true");
    expect(screen.getByTestId("wf-approval-waiting-recipe").getAttribute("data-targeted")).toBeNull();
    expect(screen.queryByTestId("skill-drawer")).toBeNull();
  });

  it("opens an update-pending Skill's drawer when its row is clicked", async () => {
    listTeamSkillsMock.mockResolvedValue({ items: items() });
    renderIntl(<TeamSkillsContent />);

    fireEvent.click(await screen.findByRole("button", { name: /^update-recipe更新审批中/ }));
    expect((await screen.findByTestId("skill-drawer")).textContent).toContain("update-recipe");
    expect(screen.getByTestId("wf-approval-update-recipe").getAttribute("data-targeted")).toBeNull();
  });

  it("names a reference it cannot find and drops it on request", async () => {
    window.history.replaceState(null, "", "/skills/team/?skill=oskill_gone");
    listTeamSkillsMock.mockResolvedValue({ items: items() });
    renderIntl(<TeamSkillsContent />);

    const banner = await screen.findByTestId("team-skill-deep-link-missing");
    expect(banner.textContent).toContain("oskill_gone");
    fireEvent.click(within(banner).getByRole("button", { name: "返回技能列表" }));
    await waitFor(() => expect(screen.queryByTestId("team-skill-deep-link-missing")).toBeNull());
    expect(window.location.search).toBe("");
  });
});

describe("TeamSkillsContent approval risk chips", () => {
  it("shows the update candidate's risks, including script languages, on the collapsed card", async () => {
    listTeamSkillsMock.mockResolvedValue({
      items: [
        skill("update-recipe", {
          candidate_state: "pending",
          risk_report: { langs: { ".py": 1 }, keywords: ["curl "], shebangs: [] },
          candidate_risk_report: { langs: { ".sh": 2 }, keywords: ["sudo "], shebangs: [] },
        }),
      ],
    });

    renderIntl(<TeamSkillsContent />, { locale: "en-US" });

    const card = await screen.findByTestId("wf-approval-update-recipe");
    expect(card.textContent).toContain(".sh×2");
    expect(card.textContent).toContain("sudo");
    expect(card.textContent).not.toContain("curl");
    expect(card.textContent).not.toContain(".py×1");
  });

  it("names the submitter, never the raw user id", async () => {
    listTeamSkillsMock.mockResolvedValue({
      items: [skill("pending-recipe", { approval: "pending", created_by: "usr_24f0f61b37bb", created_by_name: "usr_24f0f61b37bb" })],
    });
    renderIntl(<TeamSkillsContent />, { locale: "en-US" });

    expect(await screen.findByText(/^by Team member · submitted/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/usr_/);
  });
});

describe("TeamSkillsContent approval reject dialog", () => {
  it("asks for a reason in a dialog and sends it with the reviewed content", async () => {
    listTeamSkillsMock.mockResolvedValue({
      items: [skill("pending-recipe", { approval: "pending", source_sha256: "sha_1" })],
    });
    rejectTeamSkillMock.mockResolvedValue({});
    renderIntl(<TeamSkillsContent />, { locale: "en-US" });

    const card = await screen.findByTestId("wf-approval-pending-recipe");
    fireEvent.click(within(card).getByRole("button", { name: "Reject" }));
    const dialog = screen.getByRole("dialog", { name: "Reject “pending-recipe”" });
    const confirm = within(dialog).getByRole("button", { name: "Confirm reject" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Reason (required; the author will be notified)" }), {
      target: { value: "  Uses an unapproved host  " },
    });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(rejectTeamSkillMock).toHaveBeenCalledWith("oskill_pending-recipe", { source_sha256: "sha_1" }, "Uses an unapproved host"),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
