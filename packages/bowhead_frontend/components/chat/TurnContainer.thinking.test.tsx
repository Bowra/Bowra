/**
 * Lead's reasoning in the conversation (in-Turn output spike §3): live above the text its call writes while the Turn
 * runs, a closed line once the call writes or calls a Tool, and folded into the card before what it led to once the
 * Turn completed with an answer. A failed Turn keeps it in the conversation.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

import { _resetNarrativeCursorsForTesting, dispatchToTurnStore } from "@/lib/turn-store-dispatch";
import { _resetAllTurnsForTesting } from "@/lib/turn-store";
import type { TurnRunnerState } from "@/lib/types";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "zh-CN",
}));

import { TurnContainer } from "./TurnContainer";

const LIVE = "t_think";
const LEAD_IN = "先请计算助手汇总各门店营业额。";
let seq = 0;

function send(event: string, payload: Record<string, unknown>): void {
  seq += 1;
  dispatchToTurnStore(event, { seq, ...payload });
}

function runner(over: Partial<TurnRunnerState> = {}): TurnRunnerState {
  return {
    user: "哪家门店营业额最高",
    intent: null, complexity: null, chips: [], answer: "", artifact: null, source: null, summary: null,
    traceSteps: [], turnId: LIVE, sessionId: "s_1", sessionTitle: null, running: true, started: true,
    messages: [], userAttachments: [],
    clarifications: [], createToolOpen: null, subagentCreatorOpen: null, solidifyOpen: null, plan: null,
    ...over,
  } as TurnRunnerState;
}

function runUntilHelperReturned(): void {
  send("turn_started", { turn_id: LIVE, session_id: "s_1" });
  send("step_list_card_created", { card_id: LIVE });
  send("thinking.delta", { card_id: LIVE, delta: "Dispatch compute.", trace_call_id: "c1", elapsed_ms: 3100, done: true });
  send("narrative.delta", { card_id: LIVE, delta: LEAD_IN, trace_call_id: "c1" });
  send("step_started", { card_id: LIVE, step_id: "spawn", step_type: "subagent_spawn", tool_name: "subagent_spawn", header_zh: "派发" });
  send("step_done", { card_id: LIVE, step_id: "spawn", state: "done", duration_ms: 900 });
  send("thinking.delta", { card_id: LIVE, delta: "compute is back. Answer plan.", trace_call_id: "c2", elapsed_ms: 2000 });
}

const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const flowText = (root: HTMLElement) =>
  Array.from(root.querySelectorAll(".lead-narrative-md")).map((node) => node.textContent ?? "").join("\n");

describe("Lead's reasoning in the conversation", () => {
  beforeEach(() => { cleanup(); _resetAllTurnsForTesting(); _resetNarrativeCursorsForTesting(); seq = 0; });
  afterEach(() => { cleanup(); _resetAllTurnsForTesting(); _resetNarrativeCursorsForTesting(); });

  it("shows closed reasoning above its text and the live reasoning below the running card", () => {
    runUntilHelperReturned();
    const { container } = render(<TurnContainer runner={runner()} />);
    const band = container.querySelector('[data-testid="running-band"]')!;
    const closed = container.querySelector('[data-testid="thinking-done"]')!;
    const live = container.querySelector('[data-testid="thinking-live"]')!;
    const leadIn = Array.from(container.querySelectorAll(".lead-narrative-md")).find((node) => node.textContent?.includes(LEAD_IN))!;
    expect(closed.textContent).toContain("thinking_done");
    expect(before(closed, leadIn) && before(leadIn, band) && before(band, live)).toBe(true);
    expect(live.textContent).toContain("compute is back. Answer plan.");
  });

  it("folds each reasoning into the card before what it led to once the Turn completed with an answer", () => {
    // Mutation: leave reasoning out of the fold → it stays in the conversation above the answer; this fails.
    const ANSWER = "门店A营业额 12.3 亿元，门店B次之。";
    runUntilHelperReturned();
    send("thinking.delta", { card_id: LIVE, delta: "", trace_call_id: "c2", elapsed_ms: 4000, done: true });
    send("narrative.delta", { card_id: LIVE, delta: ANSWER, trace_call_id: "c2" });
    send("final_answer", { turn_id: LIVE, card_id: LIVE, text: ANSWER });
    send("done", { turn_id: LIVE, card_id: LIVE, status: "completed" });
    const { container } = render(<TurnContainer runner={runner({ running: false, answer: ANSWER })} />);
    expect(container.querySelector('[data-testid="thinking-done"], [data-testid="thinking-live"]')).toBeNull();
    const rows = Array.from(container.querySelectorAll('[data-row-kind="thinking"]')).map((row) => row.textContent ?? "");
    expect(rows).toHaveLength(2);
    expect(rows[1]).toContain("thinking_leads_answer");
    expect(flowText(container)).toContain("12.3 亿元");
  });

  it("keeps reasoning in the conversation when the Turn failed", () => {
    runUntilHelperReturned();
    send("done", { turn_id: LIVE, card_id: LIVE, status: "failed" });
    const { container } = render(<TurnContainer runner={runner({ running: false, terminalStatus: "failed" })} />);
    expect(container.querySelectorAll('[data-testid="thinking-done"]')).toHaveLength(2);
    expect(container.querySelector('[data-testid="thinking-live"]')).toBeNull();
    expect(container.querySelector('[data-row-kind="thinking"]')).toBeNull();
  });
});
