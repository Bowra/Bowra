/**
 * V4 PRD-D-4-4 · Admin replay snapshot panel rendering tests.
 *
 * Coverage:
 *  - empty state when snapshot is null
 *  - error state when fetch threw
 *  - full DTO renders fields, breakdown, and content (collapsed by default)
 *  - recent Turns list their Session; the filter matches either ID; the list says it is loading until it answers
 *  - the selected Turn's context shows the complete Turn, Session, member and Space IDs
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

import type { MemoryPackSnapshotDTO } from "@/lib/api";

// Re-import the panel component. It's defined inside page.tsx — since it's a
// module-private helper, we import via dynamic require pattern. Easier: import
// the page module to access the named export pattern. Since it's not exported,
// duplicate the rendering here is brittle. Better — extract panel into its own
// file? For Sprint 1 we accept the duplication but add a deeper integration
// test below.
//
// Strategy: render the entire admin page with mocked api functions, then
// verify the snapshot panel DOM.

vi.mock("next-intl", () => ({
  useLocale: () => "en-US",
  useTranslations: () => (key: string, vars?: Record<string, unknown>) => {
    if (vars && "n" in vars) return `${key}:${vars.n}`;
    return key;
  },
}));

vi.mock("@/components/admin-shell", () => ({
  AdminShell: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="admin-shell">{children}</div>
  ),
}));

const fetchRecentTurnsMock = vi.fn();
const fetchAdminTurnTraceMock = vi.fn();
const fetchAdminTurnSnapshotMock = vi.fn();
const fetchMeMock = vi.fn();

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...actual,
    fetchRecentTurns: (...args: unknown[]) => fetchRecentTurnsMock(...args),
    fetchAdminTurnTrace: (...args: unknown[]) => fetchAdminTurnTraceMock(...args),
    fetchAdminTurnSnapshot: (...args: unknown[]) =>
      fetchAdminTurnSnapshotMock(...args),
  };
});

// useAuthRedirect calls fetchMe; stub a healthy authed user so the page renders.
vi.mock("@/lib/auth-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth-api")>(
    "@/lib/auth-api",
  );
  return {
    ...actual,
    fetchMe: (...args: unknown[]) => fetchMeMock(...args),
  };
});

const authedUser = {
  id: "u_member",
  email: "u@example.com",
  display_name: null,
  avatar_url: null,
  team_id: "team_a",
  tier: "ultra" as const,
  role: "member",
  status: "active",
  email_verified: true,
  credit_balance: 0,
  credit_quota: 0,
  locale: "en",
  timezone: "UTC",
  is_team_admin: true,
  workspace_count: 1,
  needs_onboarding: false,
};

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/admin/turns/");
  fetchRecentTurnsMock.mockReset();
  fetchAdminTurnTraceMock.mockReset();
  fetchAdminTurnSnapshotMock.mockReset();
  fetchMeMock.mockReset();
  fetchMeMock.mockResolvedValue(authedUser);
});

// Default authed before each test
fetchMeMock.mockResolvedValue(authedUser);


function recentTurns(...turnIds: string[]) {
  return turnIds.map((turn_id) => ({ turn_id, session_id: `s_of_${turn_id}` }));
}

function makeSnapshot(overrides: Partial<MemoryPackSnapshotDTO> = {}): MemoryPackSnapshotDTO {
  return {
    turn_id: "t_abc",
    user_id: "u_member",
    team_id: "team_a",
    workspace_id: "ws1",
    char_count: 42,
    sections_breakdown: { notes: 30, entries: 10 },
    content: "📌 some pinned fact\n• another bullet",
    pack_version: "v2",
    created_at: "2026-05-03T10:00:00+00:00",
    ...overrides,
  };
}


describe("Admin replay snapshot panel", () => {
  it("renders empty-state when snapshot is null after select", async () => {
    fetchRecentTurnsMock.mockResolvedValue(recentTurns("t_abc", "t_xyz"));
    fetchAdminTurnTraceMock.mockResolvedValue({ events: [], prompts: [], prompt_status: "unavailable" });
    fetchAdminTurnSnapshotMock.mockResolvedValue(null);

    const { default: TurnsPage } = await import("./page");
    render(<TurnsPage />);

    // Wait for ids to load + click first turn
    const tid = await screen.findByText("t_abc");
    tid.click();
    await screen.findByTestId("admin-replay-snapshot");
    expect(screen.getByTestId("admin-replay-empty")).toBeTruthy();
  });

  it("renders snapshot DTO fields + breakdown + content", async () => {
    fetchRecentTurnsMock.mockResolvedValue(recentTurns("t_abc"));
    fetchAdminTurnTraceMock.mockResolvedValue({ events: [], prompts: [], prompt_status: "unavailable" });
    fetchAdminTurnSnapshotMock.mockResolvedValue(makeSnapshot());

    const { default: TurnsPage } = await import("./page");
    render(<TurnsPage />);

    const tid = await screen.findByText("t_abc");
    tid.click();
    const panel = await screen.findByTestId("admin-replay-snapshot");

    // Readable field names; the Turn, member and Space are shown in the context above instead.
    expect(panel.textContent).toContain("snapshot_pack_version");
    expect(panel.textContent).toContain("v2");

    // breakdown rendered
    const breakdown = screen.getByTestId("admin-replay-breakdown");
    expect(breakdown.textContent).toContain("notes: 30");
    expect(breakdown.textContent).toContain("entries: 10");

    // content panel exists (inside details), prefilled with content
    expect(screen.getByTestId("admin-replay-content").textContent).toContain(
      "some pinned fact",
    );
  });

  it("renders error state when fetch throws", async () => {
    fetchRecentTurnsMock.mockResolvedValue(recentTurns("t_err"));
    fetchAdminTurnTraceMock.mockResolvedValue({ events: [], prompts: [], prompt_status: "unavailable" });
    fetchAdminTurnSnapshotMock.mockRejectedValue(new Error("admin replay snapshot: 500"));

    const { default: TurnsPage } = await import("./page");
    render(<TurnsPage />);

    const tid = await screen.findByText("t_err");
    tid.click();
    await screen.findByTestId("admin-replay-snapshot");
    const err = await screen.findByTestId("admin-replay-error");
    // Keep status codes out of user-facing text; show a localized explanation (next-intl is mocked to return keys here).
    expect(err.textContent).toContain("snapshot_failed_notice");
    expect(err.textContent).not.toContain("500");
  });

  it("lists each recent Turn with its Session and filters by either ID", async () => {
    fetchRecentTurnsMock.mockResolvedValue([
      { turn_id: "t_first", session_id: "s_alpha" },
      { turn_id: "t_second", session_id: "s_beta" },
      { turn_id: "t_unpaired", session_id: null },
    ]);
    const { fireEvent } = await import("@testing-library/react");
    const { default: TurnsPage } = await import("./page");
    render(<TurnsPage />);

    expect(await screen.findByText("s_alpha")).toBeTruthy();
    expect(screen.getByText("t_unpaired")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "s_beta" } });
    expect(screen.queryByText("t_first")).toBeNull();
    expect(screen.getByText("t_second")).toBeTruthy();
  });

  it("says the recent list is loading instead of showing zero Turns and no matches", async () => {
    let answer: (turns: ReturnType<typeof recentTurns>) => void = () => undefined;
    fetchRecentTurnsMock.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const { default: TurnsPage } = await import("./page");
    render(<TurnsPage />);

    expect(await screen.findByText("loading")).toBeTruthy();
    expect(screen.queryByText("recent:0")).toBeNull();
    expect(screen.queryByText("no_match")).toBeNull();
    answer(recentTurns("t_abc"));
    expect(await screen.findByText("recent:1")).toBeTruthy();
    expect(screen.queryByText("loading")).toBeNull();
  });

  it("opens a pasted Session ID at its newest Turn and lists all of its Turns", async () => {
    fetchRecentTurnsMock.mockImplementation(async (_limit: number, _signal: AbortSignal, sessionId?: string) =>
      sessionId === "s_old"
        ? [
            { turn_id: "t_old_newest", session_id: "s_old" },
            { turn_id: "t_old_first", session_id: "s_old" },
          ]
        : recentTurns("t_recent"),
    );
    fetchAdminTurnTraceMock.mockResolvedValue({
      turn_id: "t_old_newest",
      server_now: "2026-05-03T10:00:00Z",
      events: [],
      prompts: [],
      prompt_status: "unavailable",
    });
    fetchAdminTurnSnapshotMock.mockResolvedValue(null);
    const { fireEvent } = await import("@testing-library/react");
    const { default: TurnsPage } = await import("./page");
    render(<TurnsPage />);

    expect(await screen.findByText("t_recent")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: " s_old " } });
    screen.getByRole("button", { name: "load_btn" }).click();

    await waitFor(() => expect(fetchAdminTurnTraceMock).toHaveBeenCalledWith("t_old_newest", expect.anything()));
    expect(fetchRecentTurnsMock).toHaveBeenCalledWith(200, expect.anything(), "s_old");
    expect(screen.getByText("session_turns:2")).toBeTruthy();
    expect(screen.getByText("t_old_first")).toBeTruthy();
    expect(new URL(window.location.href).searchParams.get("id")).toBe("t_old_newest");
  });

  it("says when a pasted Session ID has no Turns to replay", async () => {
    fetchRecentTurnsMock.mockImplementation(async (_limit: number, _signal: AbortSignal, sessionId?: string) =>
      sessionId ? [] : recentTurns("t_recent"),
    );
    const { fireEvent } = await import("@testing-library/react");
    const { default: TurnsPage } = await import("./page");
    render(<TurnsPage />);

    expect(await screen.findByText("t_recent")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "s_missing" } });
    screen.getByRole("button", { name: "load_btn" }).click();

    expect(await screen.findByText("session_not_found_notice")).toBeTruthy();
    expect(fetchAdminTurnTraceMock).not.toHaveBeenCalled();
  });

  it("shows the selected Turn's complete Session, member and Space", async () => {
    fetchRecentTurnsMock.mockResolvedValue(recentTurns("t_abc"));
    fetchAdminTurnTraceMock.mockResolvedValue({
      turn_id: "t_abc",
      server_now: "2026-05-03T10:00:00Z",
      events: [],
      prompts: [],
      prompt_status: "unavailable",
      context: {
        session_id: "s_15280a184542",
        user_id: "usr_24f0f61b37bb",
        user_email: "owner@example.test",
        user_display_name: null,
        workspace_id: "ws_66a932057ebd",
        space_name: "Sales",
        started_at: "2026-05-03T10:00:00Z",
      },
    });
    fetchAdminTurnSnapshotMock.mockResolvedValue(null);
    const { default: TurnsPage } = await import("./page");
    render(<TurnsPage />);

    (await screen.findByText("t_abc")).click();
    const context = await screen.findByTestId("admin-replay-context");
    expect(context.textContent).toContain("s_15280a184542");
    expect(context.textContent).toContain("owner@example.test · usr_24f0f61b37bb");
    expect(context.textContent).toContain("Sales · ws_66a932057ebd");
    expect(context.textContent).toContain("context_started_at");
  });
});
