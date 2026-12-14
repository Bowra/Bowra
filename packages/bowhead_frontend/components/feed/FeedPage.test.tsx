import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import messages from "@/messages/en-US.json";
import { ApiError } from "@/lib/api-client";
import { COMPOSER_FOCUS_KEY, handoffAgentToNewChat, handoffQuestionToNewChat } from "@/lib/composer-handoff";
import { fetchFeed, fetchFeedRail, type FeedCard, type FeedPage as Page, type FeedRail } from "@/lib/feed-api";
import { feedDayGroup } from "./feed-copy";
import { FeedPage } from "./FeedPage";

const nav = vi.hoisted(() => ({ query: "", notFound: vi.fn(() => { throw new Error("NEXT_NOT_FOUND"); }) }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(nav.query),
  notFound: nav.notFound,
}));
const replace = vi.hoisted(() => vi.fn());
vi.mock("@/lib/use-app-router", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useAppRouter: () => ({ push: vi.fn(), replace }),
}));
vi.mock("@/lib/use-space", () => ({ useSpace: () => ({ activeId: "ws_1", activeName: "Operations", items: [], loading: false }) }));
const session = vi.hoisted(() => ({ me: { id: "u1", email: "me@example.com", display_name: "Me", capabilities: { home_feed: true } } as Record<string, unknown> }));
vi.mock("@/lib/auth/auth-session-context", () => ({ useOptionalAuthSession: () => ({ me: session.me }) }));
vi.mock("@/lib/feed-api", async (orig) => ({ ...(await orig<Record<string, unknown>>()), fetchFeed: vi.fn(), fetchFeedRail: vi.fn() }));
vi.mock("@/lib/composer-handoff", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/composer-handoff")>()),
  handoffQuestionToNewChat: vi.fn(),
  handoffAgentToNewChat: vi.fn(),
}));

const NOW = new Date("2026-12-12T10:00:00Z");

function card(overrides: Partial<FeedCard> & Pick<FeedCard, "key" | "kind">): FeedCard {
  return {
    occurred_at: "2026-12-12T08:00:00+00:00",
    actor: { id: "u2", name: "Wang Min" },
    count: 1,
    object: { kind: "space", id: "ws_1", label: "Operations", names: [] },
    params: {},
    why: { code: "in_space", params: { space: "Operations" } },
    action: null,
    followed: null,
    ...overrides,
  };
}

const FILES = card({
  key: "upload:ws_1:u2:2026-12-12",
  kind: "space_files",
  count: 3,
  object: { kind: "space", id: "ws_1", label: "Operations", names: ["a.pdf", "b.pdf", "c.pdf"] },
  action: { kind: "prefill", href: null, agent: null, label: null, prompt: null, source: "fixed" },
});
const RUN = card({
  key: "run:r1",
  kind: "scheduled_run",
  occurred_at: "2026-12-11T08:00:00+00:00",
  actor: null,
  object: { kind: "scheduled_job", id: "job_1", label: "Weekly sales", names: [] },
  params: { summary: "Sales rose 4%." },
  why: { code: "your_task", params: {} },
  action: { kind: "prefill", href: null, agent: null, label: null, prompt: null, source: "fixed" },
  followed: { session_id: "s_follow" },
});
const AGENT = card({
  key: "agent:osa_1:1",
  kind: "team_agent_or_skill",
  occurred_at: "2026-12-08T08:00:00+00:00",
  object: { kind: "agent", id: "osa_1", label: "Pricing", names: [] },
  params: { sequence: 1 },
  why: { code: "team_available", params: {} },
  action: { kind: "agent", href: null, agent: { id: "osa_1", label: "Pricing" }, label: null, prompt: null, source: "fixed" },
});
const SHARE = card({
  key: "share:report:s_r:n1",
  kind: "shared_to_you",
  occurred_at: "2026-11-30T08:00:00+00:00",
  object: { kind: "report", id: "s_r", label: "Q4 review", names: [] },
  why: { code: "shared_with_you", params: {} },
  action: { kind: "open", href: "/s/s_r/?report=1", agent: null, label: null, prompt: null, source: "fixed" },
});

function page(cards: FeedCard[], extra: Partial<Page> = {}): Page {
  return { version: "feed.v1", cards, next_before: null, has_more: false, partial: [], target: null, tz: "Asia/Shanghai", ...extra };
}

const RAIL: FeedRail = {
  space: "Operations",
  week: [
    { filter: "mine", count: 1 },
    { filter: "capabilities", count: 2 },
    { filter: "files", count: 3 },
    { filter: "people", count: 0 },
  ],
  team_popular: [],
  yours: null,
};

function renderPage() {
  return render(
    <NextIntlClientProvider locale="en-US" messages={messages} timeZone="Asia/Shanghai">
      <FeedPage />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  nav.query = "";
  session.me = { id: "u1", email: "me@example.com", display_name: "Me", capabilities: { home_feed: true } };
  vi.mocked(fetchFeedRail).mockResolvedValue(RAIL);
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("FeedPage", () => {
  it("groups cards by day in the reader's zone and says why each one shows", async () => {
    vi.mocked(fetchFeed).mockResolvedValue(page([FILES, RUN, AGENT, SHARE]));
    renderPage();
    expect(await screen.findByRole("heading", { name: "Today" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Yesterday" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Earlier this week" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "November 30" })).toBeInTheDocument();
    const files = screen.getByRole("article", { name: "Wang Min added 3 files to “Operations”" });
    expect(within(files).getByText("Why you see this: you are in “Operations”")).toBeInTheDocument();
    const run = screen.getByRole("article", { name: "Scheduled task “Weekly sales” finished: Sales rose 4%." });
    expect(within(run).getByText("Followed up")).toBeInTheDocument();
    expect(within(run).getByRole("link", { name: "Open conversation" })).toHaveAttribute("href", "/s/s_follow/");
    expect(fetchFeed).toHaveBeenCalledWith({ workspaceId: "ws_1", filter: "all", locale: "en-US", until: null }, expect.any(AbortSignal));
    // FR31: no unread count or badge anywhere on the page.
    expect(screen.queryByText(/unread/i)).not.toBeInTheDocument();
  });

  it("stages each button's step on Home without sending, or opens the page", async () => {
    vi.mocked(fetchFeed).mockResolvedValue(page([FILES, RUN, AGENT, SHARE]));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Ask about these files" }));
    // Each step carries its card, so Home shows where it came from and the card can say 已接着做 (FR13, FR28).
    expect(handoffQuestionToNewChat).toHaveBeenCalledWith(
      "Look at the files Wang Min just added to “Operations”: a.pdf, b.pdf, and c.pdf. Tell me what they cover and what I can use them for.",
      [],
      { key: FILES.key, title: "Wang Min added 3 files to “Operations”" },
    );
    fireEvent.click(screen.getByRole("button", { name: "Ask about this result" }));
    expect(handoffQuestionToNewChat).toHaveBeenLastCalledWith(expect.stringContaining("Result: Sales rose 4%."), [], expect.objectContaining({ key: RUN.key }));
    fireEvent.click(screen.getByRole("button", { name: "Try it" }));
    expect(handoffAgentToNewChat).toHaveBeenCalledWith({ agentId: "osa_1", label: "Pricing" }, expect.objectContaining({ key: AGENT.key }));
    expect(screen.getByRole("link", { name: "Open report" })).toHaveAttribute("href", "/s/s_r/?report=1");
    // 新工作 opens Home with the cursor in its composer (FR24).
    fireEvent.click(screen.getByRole("link", { name: "New work" }));
    expect(sessionStorage.getItem(COMPOSER_FOCUS_KEY)).toBe("1");
    sessionStorage.removeItem(COMPOSER_FOCUS_KEY);
  });

  it("keeps the chip in the address and the rail rows select chips", async () => {
    nav.query = "filter=files";
    vi.mocked(fetchFeed).mockResolvedValue(page([FILES]));
    renderPage();
    expect(await screen.findByRole("radio", { name: "New files" })).toHaveAttribute("aria-checked", "true");
    expect(fetchFeed).toHaveBeenCalledWith(expect.objectContaining({ filter: "files" }), expect.any(AbortSignal));
    fireEvent.click(screen.getByRole("radio", { name: "About me" }));
    expect(replace).toHaveBeenCalledWith("/feed/?filter=mine");
    const rail = await screen.findByRole("complementary", { name: "Feed summary" });
    fireEvent.click(within(rail).getByRole("button", { name: /New capabilities/ }));
    expect(replace).toHaveBeenLastCalledWith("/feed/?filter=capabilities");
    expect(within(rail).getByText("An Agent is listed once at least 5 people use it.")).toBeInTheDocument();
    expect(within(rail).queryByText("What you made")).not.toBeInTheDocument();
  });

  it("loads older cards only when asked and says when there are no more", async () => {
    vi.mocked(fetchFeed)
      .mockResolvedValueOnce(page([FILES], { has_more: true, next_before: "cursor-1" }))
      .mockResolvedValueOnce(page([SHARE]));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Load earlier items" }));
    expect(await screen.findByText("No earlier items")).toBeInTheDocument();
    expect(fetchFeed).toHaveBeenLastCalledWith({ workspaceId: "ws_1", filter: "all", locale: "en-US", before: "cursor-1" });
    expect(screen.getByRole("article", { name: "Wang Min shared the report “Q4 review” with you" })).toBeInTheDocument();
  });

  it("scrolls to a linked card and highlights it briefly", async () => {
    nav.query = "item=run:r1";
    vi.mocked(fetchFeed).mockResolvedValue(page([FILES, RUN], { target: { key: "run:r1", status: "visible", reason: null, space: null } }));
    renderPage();
    const run = await screen.findByRole("article", { name: /Weekly sales/ });
    await waitFor(() => expect(run).toHaveAttribute("data-highlighted", "true"));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    expect(fetchFeed).toHaveBeenCalledWith(expect.objectContaining({ until: "run:r1" }), expect.any(AbortSignal));
    await act(async () => {
      vi.advanceTimersByTime(2100);
    });
    expect(run).not.toHaveAttribute("data-highlighted");
  });

  it("says why a linked card is gone instead of showing an empty page", async () => {
    nav.query = "item=upload:ws_9:u2:2026-12-10";
    vi.mocked(fetchFeed).mockResolvedValue(
      page([FILES], { target: { key: "upload:ws_9:u2:2026-12-10", status: "unavailable", reason: "left_space", space: "Finance" } }),
    );
    renderPage();
    expect(await screen.findByText("This item is no longer available: you are no longer in “Finance”.")).toBeInTheDocument();
    expect(screen.getByRole("article", { name: /added 3 files/ })).toBeInTheDocument();
  });

  it("names the kinds it could not read and keeps the rest", async () => {
    vi.mocked(fetchFeed).mockResolvedValue(page([FILES], { partial: ["team_tool", "member_joined"] }));
    renderPage();
    expect(await screen.findByText("Some items can't be read right now: team tools, new colleagues. Everything else shows as usual.")).toBeInTheDocument();
  });

  it("shows what will appear here when the feed is empty or thin", async () => {
    vi.mocked(fetchFeed).mockResolvedValueOnce(page([]));
    const view = renderPage();
    expect(await screen.findByText("Nothing here yet")).toBeInTheDocument();
    view.unmount();
    vi.mocked(fetchFeed).mockResolvedValueOnce(page([FILES]));
    renderPage();
    expect(await screen.findByText(/new team Agents and Skills, and colleagues who join will show up here/)).toBeInTheDocument();
  });

  it("shows the failure with a retry", async () => {
    vi.mocked(fetchFeed)
      .mockRejectedValueOnce(new ApiError(503, "unavailable"))
      .mockResolvedValueOnce(page([FILES]));
    renderPage();
    expect(await screen.findByText("Feed didn't load")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: messages.common.retry }));
    expect(await screen.findByRole("article", { name: /added 3 files/ })).toBeInTheDocument();
  });

  it("is not found while the switch is off", () => {
    session.me = { id: "u1", email: "me@example.com", display_name: "Me", capabilities: { home_feed: false } };
    expect(() => renderPage()).toThrow("NEXT_NOT_FOUND");
    expect(fetchFeed).not.toHaveBeenCalled();
  });
});

describe("feedDayGroup", () => {
  it("names the local day in the reader's zone", () => {
    // 01:30 in Shanghai on the 12th is still the 11th in UTC.
    expect(feedDayGroup("2026-12-11T17:30:00+00:00", "Asia/Shanghai", NOW).group).toBe("today");
    expect(feedDayGroup("2026-12-11T17:30:00+00:00", "UTC", NOW).group).toBe("yesterday");
    expect(feedDayGroup("2026-12-01T08:00:00+00:00", "UTC", NOW)).toEqual({ group: "date", day: "2026-12-01" });
  });
});
