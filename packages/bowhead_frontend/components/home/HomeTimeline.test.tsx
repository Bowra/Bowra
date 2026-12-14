import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import messages from "@/messages/en-US.json";
import { fetchHomeTimeline, postHomeTimelineAction, type HomeTimeline as Timeline, type HomeTimelineItem } from "@/lib/home-timeline-api";
import { toast } from "@/lib/use-toast";
import { HomeTimeline } from "./HomeTimeline";

vi.mock("@/lib/home-timeline-api", () => ({
  fetchHomeTimeline: vi.fn(),
  postHomeTimelineAction: vi.fn(),
}));
vi.mock("@/lib/use-toast", () => ({ toast: vi.fn() }));
const auth = vi.hoisted(() => ({ feed: false }));
vi.mock("@/lib/auth/auth-session-context", () => ({
  useOptionalAuthSession: () => ({ me: { capabilities: { home_feed: auth.feed } } }),
}));
const push = vi.fn();
vi.mock("@/lib/use-app-router", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useAppRouter: () => ({ push, replace: vi.fn() }),
}));

const SCHEDULED: HomeTimelineItem = {
  key: "run:sjr_1",
  type: "scheduled_result",
  occurred_at: "2026-12-12T00:02:00+00:00",
  fact: { code: "scheduled_result", params: { job: "Weekly sales", summary: "Sales rose 4%." } },
  action: { kind: "prefill", label: null, prompt: null, attachments: [], agent: null, source: "fixed" },
  feed_key: "run:sjr_1",
  state: null,
};

const RELEASE: HomeTimelineItem = {
  key: "release:osa_contract:2",
  type: "agent_new_version",
  occurred_at: "2026-12-10T08:00:00+00:00",
  fact: {
    code: "agent_new_version",
    params: { agent: "Contract check", sequence: 2, count: 3, date: "2026-11-26T08:00:00+00:00", publisher: "Wang Min" },
  },
  action: {
    kind: "prefill",
    label: null,
    prompt: null,
    attachments: [{ fileId: "art_kept", filename: "contract.pdf", size: 10, mime: "application/pdf" }],
    agent: { id: "osa_contract", label: "Contract check" },
    source: "fixed",
  },
  feed_key: "release:osa_contract:2",
  state: null,
};

function timeline(items: HomeTimelineItem[], more: Timeline["more"] = null): Timeline {
  return { version: "home.timeline.v1", items, more, model: "fixed", tz: "UTC" };
}

function renderTimeline(props: Partial<ComponentProps<typeof HomeTimeline>> = {}) {
  const onPrefill = props.onPrefill ?? vi.fn().mockReturnValue("applied");
  const result = render(
    <NextIntlClientProvider locale="en-US" messages={messages} timeZone="UTC">
      <HomeTimeline
        workspaceId="ws_1"
        readOnly={false}
        onPrefill={onPrefill}
        fallback={<p data-testid="fallback-proposals">Proposals</p>}
        {...props}
      />
    </NextIntlClientProvider>,
  );
  return { onPrefill, ...result };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-12T09:00:00Z"));
  vi.mocked(fetchHomeTimeline).mockResolvedValue(timeline([SCHEDULED, RELEASE]));
  vi.mocked(postHomeTimelineAction).mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  auth.feed = false;
});

describe("HomeTimeline", () => {
  it("shows dated facts with fixed labels, newest first, and 不需要 after each button", async () => {
    renderTimeline();
    expect(screen.getByTestId("home-timeline-loading")).toBeInTheDocument();
    const rows = await screen.findAllByTestId("home-timeline-item");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("today");
    expect(rows[0]).toHaveTextContent("Scheduled task “Weekly sales” finished: Sales rose 4%.");
    expect(rows[1]).toHaveTextContent("Wang Min released version 2 of @Contract check. You used it 3 times, last used Nov 26");
    // Keyboard order inside a row: the step, then 不需要 (FR9, FR11).
    const buttons = within(rows[0]).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual(["Ask about this result", "Not needed"]);
    expect(buttons[1]).toHaveAccessibleName("Not needed: Ask about this result");
    expect(screen.queryByTestId("fallback-proposals")).not.toBeInTheDocument();
  });

  it("fills the composer without sending and reports the click", async () => {
    const { onPrefill } = renderTimeline();
    fireEvent.click(await screen.findByRole("button", { name: "Fill the composer: Ask about this result" }));
    expect(onPrefill).toHaveBeenCalledWith({
      text: "Explain this run of the scheduled task “Weekly sales”: which changes deserve attention, and what might have caused them? Result: Sales rose 4%.",
      attachments: [],
      agent: null,
      itemKey: "run:sjr_1",
      origin: null,
    });
    expect(screen.getByRole("button", { name: "Filled into the composer" })).toBeDisabled();
    expect(postHomeTimelineAction).toHaveBeenCalledWith({ key: "run:sjr_1", action: "click" });

    fireEvent.click(screen.getByRole("button", { name: "Fill the composer: Try the new version" }));
    expect(onPrefill).toHaveBeenLastCalledWith({
      text: "",
      attachments: RELEASE.action.attachments,
      agent: { id: "osa_contract", label: "Contract check" },
      itemKey: "release:osa_contract:2",
      origin: null,
    });
  });

  it("with 动态 on, links its items to their cards, fills with the origin and names the week's other cards", async () => {
    auth.feed = true;
    vi.mocked(fetchHomeTimeline).mockResolvedValue(
      timeline([SCHEDULED, RELEASE], {
        count: 4,
        named: [{ key: "upload:ws_1:u2:2026-12-12", label: "plan.xlsx" }, { key: "agent:osa_9:1", label: "Forecaster" }],
      }),
    );
    const { onPrefill } = renderTimeline();
    const rows = await screen.findAllByTestId("home-timeline-item");
    expect(screen.getByRole("heading", { name: "From your recent work and Feed" })).toBeInTheDocument();
    expect(within(rows[0]).getByRole("link", { name: "See in Feed" })).toHaveAttribute("href", "/feed/?item=run%3Asjr_1");
    fireEvent.click(within(rows[0]).getByRole("button", { name: "Fill the composer: Ask about this result" }));
    expect(onPrefill).toHaveBeenCalledWith(expect.objectContaining({
      itemKey: "run:sjr_1",
      origin: { key: "run:sjr_1", title: "Scheduled task “Weekly sales” finished: Sales rose 4%." },
    }));
    const more = screen.getByTestId("home-timeline-more");
    expect(more).toHaveTextContent("4 more in Feed from the last 7 days: plan.xlsx and Forecaster and others View Feed");
    expect(within(more).getByRole("link", { name: "plan.xlsx" })).toHaveAttribute("href", "/feed/?item=upload%3Aws_1%3Au2%3A2026-12-12");
    expect(within(more).getByRole("link", { name: "View Feed" })).toHaveAttribute("href", "/feed/");
  });

  it("names every other card without “and others” when the line holds them all, and shows no line while 动态 is off", async () => {
    auth.feed = true;
    vi.mocked(fetchHomeTimeline).mockResolvedValue(timeline([SCHEDULED], { count: 1, named: [{ key: "agent:osa_9:1", label: "Forecaster" }] }));
    renderTimeline();
    expect(await screen.findByTestId("home-timeline-more")).toHaveTextContent("1 more in Feed from the last 7 days: Forecaster View Feed");
    cleanup();

    auth.feed = false;
    renderTimeline();
    await screen.findAllByTestId("home-timeline-item");
    expect(screen.getByRole("heading", { name: "From your recent work" })).toBeInTheDocument();
    expect(screen.queryByTestId("home-timeline-more")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "See in Feed" })).not.toBeInTheDocument();
  });

  it("uses the model's label and message when it wrote them, asking in the interface language", async () => {
    const written: HomeTimelineItem = {
      ...RELEASE,
      action: { ...RELEASE.action, label: "Recheck renewal terms", prompt: "Check the renewal terms again.", source: "model" },
    };
    vi.mocked(fetchHomeTimeline).mockResolvedValue({ ...timeline([written]), model: "written" });
    const { onPrefill } = renderTimeline();
    fireEvent.click(await screen.findByRole("button", { name: "Fill the composer: Recheck renewal terms" }));
    expect(fetchHomeTimeline).toHaveBeenCalledWith("ws_1", "en-US", expect.any(AbortSignal));
    expect(onPrefill).toHaveBeenCalledWith({
      text: "Check the renewal terms again.",
      attachments: RELEASE.action.attachments,
      agent: { id: "osa_contract", label: "Contract check" },
      itemKey: "release:osa_contract:2",
      origin: null,
    });
  });

  it("words shares, space files, repeated tasks and outputs, and opens a shared report instead of filling", async () => {
    const model = { kind: "prefill" as const, attachments: [], agent: null, source: "model" as const };
    const items: HomeTimelineItem[] = [
      {
        key: "share:report:s_report:n_1",
        type: "shared_to_you",
        occurred_at: "2026-12-12T08:00:00+00:00",
        fact: { code: "shared_report", params: { actor: "Wang Min", name: "Q4 review" } },
        action: { kind: "open", href: "/s/s_report/?report=1", label: null, prompt: null, attachments: [], agent: null, source: "model" },
        feed_key: "share:report:s_report:n_1",
        state: null,
      },
      {
        key: "upload:ws_1:u2:2026-12-11",
        type: "space_files",
        occurred_at: "2026-12-11T08:00:00+00:00",
        fact: { code: "space_files", params: { actor: "Wang Min", count: 2, space: "Operations" } },
        action: { ...model, label: "Ask about these files", prompt: "What changed?" },
        feed_key: "upload:ws_1:u2:2026-12-11",
        state: null,
      },
      {
        key: "repeat:agent:osa_1",
        type: "repeat_task",
        occurred_at: "2026-11-30T08:00:00+00:00",
        fact: { code: "repeat_task", params: { count: 4, title: "QBR deck", first: "2026-09-02T08:00:00+00:00", last: "2026-11-30T08:00:00+00:00" } },
        action: { ...model, label: "Schedule it", prompt: "Refresh it monthly." },
        feed_key: null,
        state: null,
      },
    ];
    vi.mocked(fetchHomeTimeline).mockResolvedValue({ ...timeline(items), model: "written" });
    const { onPrefill } = renderTimeline();
    const rows = await screen.findAllByTestId("home-timeline-item");
    expect(rows[0]).toHaveTextContent("Wang Min shared the report “Q4 review” with you");
    expect(rows[1]).toHaveTextContent("Wang Min added 2 files to “Operations”");
    expect(rows[2]).toHaveTextContent("You did “QBR deck” by hand 4 times (Sep 2026–Nov 2026)");
    const open = within(rows[0]).getByRole("link", { name: "Open report" });
    expect(open).toHaveAttribute("href", "/s/s_report/?report=1");
    fireEvent.click(open);
    expect(postHomeTimelineAction).toHaveBeenCalledWith({ key: "share:report:s_report:n_1", action: "click" });
    expect(push).toHaveBeenCalledWith("/s/s_report/?report=1");
    expect(onPrefill).not.toHaveBeenCalled();
  });

  it("words a recent output by its file name", async () => {
    vi.mocked(fetchHomeTimeline).mockResolvedValue({
      ...timeline([
        {
          key: "output:art_deck",
          type: "continue_output",
          occurred_at: "2026-12-12T07:00:00+00:00",
          fact: { code: "continue_output", params: { name: "deck.pptx" } },
          action: { kind: "prefill", label: "Refresh it", prompt: "Refresh deck.pptx.", attachments: [], agent: null, source: "model" },
          feed_key: null,
          state: null,
        },
      ]),
      model: "written",
    });
    renderTimeline();
    expect(await screen.findByTestId("home-timeline-item")).toHaveTextContent("You made “deck.pptx”");
  });

  it("keeps unsent composer input and says why", async () => {
    renderTimeline({ onPrefill: vi.fn().mockReturnValue("occupied") });
    const fill = await screen.findByRole("button", { name: "Fill the composer: Ask about this result" });
    fireEvent.click(fill);
    expect(screen.getByTestId("home-timeline-occupied")).toHaveTextContent("The composer has an unsent message. Send or clear it first.");
    expect(fill).toBeEnabled();
    expect(postHomeTimelineAction).not.toHaveBeenCalled();
  });

  it("removes a dismissed item at once and brings it back on undo", async () => {
    renderTimeline();
    fireEvent.click(await screen.findByRole("button", { name: "Not needed: Ask about this result" }));
    expect(screen.getAllByTestId("home-timeline-item")).toHaveLength(1);
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(postHomeTimelineAction).toHaveBeenCalledWith({ key: "run:sjr_1", action: "dismiss" });
    const shown = vi.mocked(toast).mock.calls[0][0];
    expect(shown).toMatchObject({ kind: "success", undo: true, text: "Won't suggest this again" });
    await act(async () => {
      await shown.action?.onAction();
    });
    expect(postHomeTimelineAction).toHaveBeenLastCalledWith({ key: "run:sjr_1", action: "undo_dismiss" });
    await waitFor(() => expect(screen.getAllByTestId("home-timeline-item")).toHaveLength(2));
    expect(fetchHomeTimeline).toHaveBeenCalledTimes(2);
  });

  it("puts the row back and names the failure when a dismissal is not saved", async () => {
    vi.mocked(postHomeTimelineAction).mockRejectedValueOnce(new Error("offline"));
    renderTimeline();
    fireEvent.click(await screen.findByRole("button", { name: "Not needed: Ask about this result" }));
    await waitFor(() => expect(screen.getAllByTestId("home-timeline-item")).toHaveLength(2));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ kind: "error", text: expect.stringContaining("Couldn't hide this suggestion") }));
  });

  it("disables the buttons when the person can only view the space", async () => {
    renderTimeline({ readOnly: true });
    expect(await screen.findByRole("button", { name: "Fill the composer: Ask about this result" })).toBeDisabled();
    expect(screen.getByTestId("home-timeline-read-only")).toHaveTextContent(messages.home.proposalsReadOnly);
  });

  it("shows today's proposals when there is nothing to suggest or the timeline cannot load", async () => {
    vi.mocked(fetchHomeTimeline).mockResolvedValueOnce(timeline([]));
    renderTimeline();
    expect(await screen.findByTestId("fallback-proposals")).toBeInTheDocument();
    cleanup();
    vi.mocked(fetchHomeTimeline).mockRejectedValueOnce(new Error("boom"));
    renderTimeline();
    expect(await screen.findByTestId("fallback-proposals")).toBeInTheDocument();
  });
});
