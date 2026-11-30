import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { listManualSubagentDrafts, type SubagentDraftListItem } from "@/lib/subagent-drafts-api";
import { AgentCreationComposerHint, DraftConnectionLine } from "./agent-creation-prompt";

vi.mock("@/lib/subagent-drafts-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/subagent-drafts-api")>()),
  listManualSubagentDrafts: vi.fn(),
}));

afterEach(cleanup);

function draft(id: string, title: string): SubagentDraftListItem {
  return { draft_id: id, draft_status: "editing", source_mode: "manual", title, updated_at: "2026-11-28T09:00:00Z", expires_at: "2026-12-12T09:00:00Z" };
}

function view(change: Partial<Parameters<typeof AgentCreationComposerHint>[0]> = {}) {
  const props = { onOpenDraft: vi.fn(), onShowAllDrafts: vi.fn(), onNewDraft: vi.fn(), ...change };
  renderIntl(<AgentCreationComposerHint requestContext={{ teamId: "team_1", workspaceId: "ws_1" }} {...props} />);
  return props;
}

describe("AgentCreationComposerHint", () => {
  // A braced body: a returned mock would run as this hook's teardown.
  beforeEach(() => { vi.mocked(listManualSubagentDrafts).mockReset(); });

  it("says what to write and opens nothing until a link is clicked", async () => {
    vi.mocked(listManualSubagentDrafts).mockResolvedValue([]);
    const props = view();
    expect(screen.getByText("可以写：它做什么、给谁用、用哪些数据或知识库、回答要什么格式。不确定的 Coach 会问你。")).toBeTruthy();
    await waitFor(() => expect(listManualSubagentDrafts).toHaveBeenCalledWith({ teamId: "team_1", workspaceId: "ws_1" }));
    // No unfinished drafts: no draft line, only the form link.
    expect(screen.queryByText(/没建完的草稿/)).toBeNull();
    expect(props.onOpenDraft).not.toHaveBeenCalled();
    expect(props.onNewDraft).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "不用 Coach，自己填表" }));
    expect(props.onNewDraft).toHaveBeenCalledOnce();
  });

  it("names two unfinished drafts, untitled ones as 未命名草稿, and opens the one clicked", async () => {
    vi.mocked(listManualSubagentDrafts).mockResolvedValue([draft("sad_a", "门店日报助手"), draft("sad_b", "")]);
    const props = view();
    expect(await screen.findByText(/还有 2 份没建完的草稿：/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "未命名草稿" }));
    expect(props.onOpenDraft).toHaveBeenCalledWith("sad_b");
    fireEvent.click(screen.getByRole("button", { name: "门店日报助手" }));
    expect(props.onOpenDraft).toHaveBeenCalledWith("sad_a");
    expect(screen.queryByRole("button", { name: /另有/ })).toBeNull();
  });

  it("folds drafts after the second into one link that opens the chooser", async () => {
    vi.mocked(listManualSubagentDrafts).mockResolvedValue([draft("sad_a", "A"), draft("sad_b", "B"), draft("sad_c", "C"), draft("sad_d", "D")]);
    const props = view();
    fireEvent.click(await screen.findByRole("button", { name: "另有 2 份" }));
    expect(props.onShowAllDrafts).toHaveBeenCalledOnce();
    expect(screen.getByText(/还有 4 份没建完的草稿：/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "C" })).toBeNull();
  });

  it("keeps the form link when the draft list can't be read, and says when Coach couldn't be prefilled", async () => {
    vi.mocked(listManualSubagentDrafts).mockRejectedValue(new Error("offline"));
    view({ coachUnavailable: true });
    await waitFor(() => expect(listManualSubagentDrafts).toHaveBeenCalled());
    expect(screen.getByRole("status").textContent).toContain("现在没法在对话里使用 Coach");
    expect(screen.getByRole("button", { name: "不用 Coach，自己填表" })).toBeTruthy();
  });
});

describe("DraftConnectionLine", () => {
  it("names the draft the next send edits, and says @Coach edits it for an @Coach start", () => {
    renderIntl(<DraftConnectionLine kind="chat" title="门店日报助手" placement="home" />);
    expect(screen.getByTestId("draft-connection-line").textContent).toBe("对话已连接右边的草稿「门店日报助手」");
    cleanup();
    renderIntl(<DraftConnectionLine kind="coach" title="门店日报助手" placement="workbench" />);
    expect(screen.getByTestId("draft-connection-line").textContent).toBe("@Coach 会修改右边的草稿「门店日报助手」");
  });
});
