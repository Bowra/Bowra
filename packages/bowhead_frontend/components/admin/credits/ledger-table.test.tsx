import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchUserLedger, type LedgerEntry } from "@/lib/admin-credits-api";
import messagesEn from "@/messages/en-US.json";
import messagesZh from "@/messages/zh-CN.json";

import { LedgerTable } from "./ledger-table";

vi.mock("@/lib/admin-credits-api", () => ({ fetchUserLedger: vi.fn() }));
vi.mock("@/lib/use-app-router", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useAppRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const ledgerTypes = [
  "subagent_draft_reservation",
  "subagent_draft_reservation_refund",
  "subagent_draft_reservation_extra",
  "subagent_draft_reservation_release",
  "unknown_future_type",
];

const entries: LedgerEntry[] = ledgerTypes.map((type, index) => ({
  id: `ledger_${index}`,
  type,
  workspace_id: null,
  reference_id: null,
  tokens_input: 0,
  tokens_output: 0,
  delta: index === 0 ? -100 : 25,
  created_at: "2026-09-25T12:00:00Z",
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe.each([
  {
    locale: "zh-CN",
    messages: messagesZh,
    labels: ["草稿生成预留", "草稿生成退还", "草稿生成补扣", "草稿生成释放预留", "其他额度变动"],
    filter: "类型",
    title: "额度流水",
  },
  {
    locale: "en-US",
    messages: messagesEn,
    labels: ["Draft generation reserved", "Draft generation refund", "Draft generation extra charge", "Draft generation reservation released", "Other credit change"],
    filter: "Type",
    title: "Credit ledger",
  },
])("credit ledger labels — $locale", ({ locale, messages, labels, filter, title }) => {
  it("shows readable entry types and allows filtering a draft adjustment", async () => {
    vi.mocked(fetchUserLedger).mockResolvedValue({ items: entries, total: entries.length, page: 1, size: 50 });
    render(
      <NextIntlClientProvider locale={locale} messages={messages}>
        <LedgerTable userId="usr_member" />
      </NextIntlClientProvider>,
    );

    expect(await screen.findByRole("heading", { name: title })).toBeTruthy();
    for (const label of labels) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(document.body.textContent).not.toContain("ledger_type_subagent");
    expect(document.body.textContent).not.toContain("unknown_future_type");

    // The type filter is a menu button ("Type: All"); choosing an entry type refetches page 1 with it.
    fireEvent.click(screen.getByRole("button", { name: (name) => name.startsWith(filter) }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: labels[1] }));
    await waitFor(() => {
      expect(fetchUserLedger).toHaveBeenLastCalledWith("usr_member", {
        page: 1,
        size: 50,
        type: "subagent_draft_reservation_refund",
      });
    });
  });
});

it("shows each model and the frozen token multipliers while old rows remain readable", async () => {
  vi.mocked(fetchUserLedger).mockResolvedValue({
    items: [
      {
        ...entries[0],
        id: "new_turn",
        type: "turn",
        model_usage: [
          { provider: "openai", model: "fast", tokens_input: 200, tokens_cached: 600, tokens_output: 100, rate_input: "2", rate_cached: "0.25", rate_output: "4", weighted_tokens: "950" },
          { provider: "anthropic", model: "deep", tokens_input: 100, tokens_cached: 0, tokens_output: 100, rate_input: "1", rate_cached: "1", rate_output: "2", weighted_tokens: "300" },
        ],
      },
      { ...entries[1], id: "old_turn", type: "turn" },
    ],
    total: 2, page: 1, size: 50,
  });
  render(<NextIntlClientProvider locale="en-US" messages={messagesEn}><LedgerTable userId="usr_member" /></NextIntlClientProvider>);
  expect(await screen.findByText("openai / fast, anthropic / deep")).toBeTruthy();
  expect(screen.getByText("300/600/200")).toBeTruthy();
  expect(screen.getByText(/fast: 200 × 2 \+ 600 × 0.25 \+ 100 × 4/)).toBeTruthy();
  expect(screen.getAllByText("—").length).toBeGreaterThan(0);
});

describe("complete identifiers", () => {
  const turnEntry: LedgerEntry = {
    ...entries[0],
    id: "turn_entry",
    type: "turn",
    workspace_id: "ws_66a932057ebd",
    workspace_name: "Sales",
    reference_id: "t_sched_0b7d49c77d",
    session_id: "s_sched_00b6cec8f5",
  };
  const draftEntry: LedgerEntry = {
    ...entries[0],
    id: "draft_entry",
    type: "subagent_draft_reservation",
    workspace_id: "ws_66a932057ebd",
    workspace_name: null,
    reference_id: "sadreq_3ccb09c0a1b2",
    session_id: null,
  };

  it("shows the complete Space, Session and reference IDs and opens a Turn in Turn Replay", async () => {
    vi.mocked(fetchUserLedger).mockResolvedValue({ items: [turnEntry, draftEntry], total: 2, page: 1, size: 50 });
    render(
      <NextIntlClientProvider locale="zh-CN" messages={messagesZh}>
        <LedgerTable userId="usr_member" canOpenTurnReplay />
      </NextIntlClientProvider>,
    );

    expect(await screen.findByRole("columnheader", { name: "会话 ID" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "关联 ID" })).toBeTruthy();
    expect(screen.getByText("Sales")).toBeTruthy();
    expect(screen.getAllByText("ws_66a932057ebd")).toHaveLength(2);
    expect(screen.getByText("s_sched_00b6cec8f5")).toBeTruthy();
    const replay = screen.getByRole("link", { name: "在对话轮次回放中打开 t_sched_0b7d49c77d" });
    expect(replay.textContent).toBe("t_sched_0b7d49c77d");
    expect(replay.getAttribute("href")).toContain("/admin/turns/?id=t_sched_0b7d49c77d");
    // A job reference is shown complete but is not a Turn, so it does not open Turn Replay.
    expect(screen.getByText("sadreq_3ccb09c0a1b2").closest("a")).toBeNull();
  });

  it("keeps a Turn reference as text for viewers who cannot open Turn Replay", async () => {
    vi.mocked(fetchUserLedger).mockResolvedValue({ items: [turnEntry], total: 1, page: 1, size: 50 });
    render(
      <NextIntlClientProvider locale="en-US" messages={messagesEn}>
        <LedgerTable userId="usr_member" />
      </NextIntlClientProvider>,
    );

    expect(await screen.findByText("t_sched_0b7d49c77d")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByRole("columnheader", { name: "Session ID" })).toBeTruthy();
  });
});
