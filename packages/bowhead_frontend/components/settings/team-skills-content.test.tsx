import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import type { TeamSkillPublic } from "@/lib/workflow-solidify-api";

const listTeamSkillsMock = vi.fn();
const rejectTeamSkillMock = vi.fn();
const fetchMeMock = vi.fn();
const pushMock = vi.fn();
const replaceMock = vi.fn();
const ADMIN = { id: "usr_viewer", is_team_admin: true, team_role: "team_admin", capabilities: { workflow_creator: true } };
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push: pushMock, replace: replaceMock }) }));
vi.mock("@/lib/auth-api", () => ({ fetchMe: (...args: unknown[]) => fetchMeMock(...args) }));
vi.mock("@/lib/workflow-solidify-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workflow-solidify-api")>()),
  listTeamSkills: (...args: unknown[]) => listTeamSkillsMock(...args),
  rejectTeamSkill: (...args: unknown[]) => rejectTeamSkillMock(...args),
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

beforeEach(() => {
  fetchMeMock.mockResolvedValue(ADMIN);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Team Skills tab", () => {
  it("sits under the Skills head with the 全部技能 / 团队技能 route tabs", async () => {
    listTeamSkillsMock.mockResolvedValue({ items: [] });
    renderIntl(<TeamSkillsContent />);

    expect(screen.getByRole("heading", { level: 1, name: "技能" })).toBeTruthy();
    const tabs = await screen.findByRole("navigation", { name: "技能视图" });
    expect(within(tabs).getByRole("link", { name: "全部技能" }).getAttribute("href")).toBe("/skills/");
    const team = within(tabs).getByRole("link", { name: "团队技能" });
    expect(team.getAttribute("href")).toBe("/skills/team/");
    expect(team.getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "全部技能 › 我的" }).getAttribute("href")).toBe("/skills/?scope=mine");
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

describe("TeamSkillsContent owner line", () => {
  it("shows the creator's name, never the raw user id", async () => {
    listTeamSkillsMock.mockResolvedValue({
      items: [
        skill("named-recipe", { created_by: "usr_ann", created_by_name: "Ann Lee" }),
        // Unresolvable creator: the current API sends null, older ones echoed the id.
        skill("ghost-recipe", { created_by: "usr_24f0f61b37bb", created_by_name: null }),
        skill("legacy-recipe", { created_by: "usr_35847490c01d", created_by_name: "usr_35847490c01d" }),
        skill("pending-recipe", {
          approval: "pending",
          created_by: "usr_24f0f61b37bb",
          created_by_name: "usr_24f0f61b37bb",
        }),
      ],
    });

    renderIntl(<TeamSkillsContent />, { locale: "en-US" });

    expect(await screen.findByText(/^Ann Lee · /)).toBeTruthy();
    const metaLines = Array.from(document.querySelectorAll(".ai-sa-meta"), (node) => node.textContent);
    expect(metaLines.map((line) => line?.split(" · ")[0])).toEqual(["Ann Lee", "Team member", "Team member"]);
    expect(screen.getByText(/^by Team member · submitted/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/usr_/);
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
