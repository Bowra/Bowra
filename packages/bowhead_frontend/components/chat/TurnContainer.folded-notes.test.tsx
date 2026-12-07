/**
 * Chat running state R1.9 (revised 2026-12-06): Lead's interim text (a dispatch note, a finding between steps) stays
 * in the text flow at full size while the Turn runs, waits for the reader or ends without an answer; once the Turn
 * completed with an answer it folds into the running view. A draft written before the delivery check folds at once as
 * a note labelled "初稿"; once the answer replaces it, the note says so and the page shows those words once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

import { _resetNarrativeCursorsForTesting, dispatchToTurnStore } from "@/lib/turn-store-dispatch";
import { _resetAllTurnsForTesting, applyNarrativeSuperseded } from "@/lib/turn-store";
import type { ArchivedTurn, TurnRunnerState } from "@/lib/types";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "zh-CN",
}));

import { TurnContainer } from "./TurnContainer";

const LIVE = "t_fold";
const LEAD_IN = "先请计算助手汇总各门店营业额。";
const DRAFT = "门店A营业额最高，门店B次之。";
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
    messages: [], userAttachments: [], thinking: "", thinkingLength: 0, lastThinkingHintAttachedAt: "",
    clarifications: [], createToolOpen: null, subagentCreatorOpen: null, solidifyOpen: null, plan: null,
    ...over,
  } as TurnRunnerState;
}

function runUntilReview(): void {
  send("turn_started", { turn_id: LIVE, session_id: "s_1" });
  send("step_list_card_created", { card_id: LIVE });
  send("narrative.delta", { card_id: LIVE, delta: LEAD_IN });
  send("step_started", { card_id: LIVE, step_id: "spawn", step_type: "subagent_spawn", tool_name: "subagent_spawn", header_zh: "派发" });
  send("step_done", { card_id: LIVE, step_id: "spawn", state: "done", duration_ms: 900 });
  send("narrative.delta", { card_id: LIVE, delta: DRAFT });
  send("step_started", { card_id: LIVE, step_id: "review", step_type: "tool_run", tool_name: "review_delivery", header_zh: "复核" });
}

const notes = (root: HTMLElement) => Array.from(root.querySelectorAll('[data-row-kind="note"]'));
const occurrences = (root: HTMLElement, needle: string) => (root.textContent ?? "").split(needle).length - 1;

describe("Lead's interim text and drafts", () => {
  beforeEach(() => { cleanup(); _resetAllTurnsForTesting(); _resetNarrativeCursorsForTesting(); seq = 0; });
  afterEach(() => { cleanup(); _resetAllTurnsForTesting(); _resetNarrativeCursorsForTesting(); });

  it("keeps the lead-in as text above the card and folds only the draft into it", () => {
    // Mutation: fold every segment a step follows again → the lead-in becomes a note and the text flow loses it.
    runUntilReview();
    const { container } = render(<TurnContainer runner={runner()} />);
    const band = container.querySelector('[data-testid="running-band"]')!;
    const leadIn = Array.from(container.querySelectorAll(".lead-narrative-md")).find((node) => node.textContent?.includes(LEAD_IN));
    expect(leadIn).toBeTruthy();
    expect(leadIn!.compareDocumentPosition(band) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const inBand = notes(band as HTMLElement);
    expect(inBand).toHaveLength(1);
    expect(inBand[0].textContent).toContain("note_draft");
    expect(inBand[0].textContent).toContain(DRAFT);
    expect(occurrences(container, LEAD_IN)).toBe(1);
    expect(occurrences(container, DRAFT)).toBe(1);
    // The delivery check is the group's current line, not a step line.
    expect(band.querySelector('[data-row-kind="protocol"]')?.textContent).toBe("band_closeout_review");
  });

  it("says the draft was replaced once Lead writes again after the check, and shows those words once", () => {
    runUntilReview();
    send("step_done", { card_id: LIVE, step_id: "review", state: "done", duration_ms: 10 });
    send("narrative.delta", { card_id: LIVE, delta: `${DRAFT}门店C第三。` });
    const { container } = render(<TurnContainer runner={runner()} />);
    const draft = notes(container).find((note) => note.textContent?.includes("note_draft"));
    expect(draft?.textContent).toContain("note_replaced");
    expect(occurrences(container, DRAFT)).toBe(1);
  });

  const flowText = (root: HTMLElement) =>
    Array.from(root.querySelectorAll(".lead-narrative-md")).map((node) => node.textContent ?? "").join("\n");

  function completeWithAnswer(answer: string): void {
    runUntilReview();
    send("step_done", { card_id: LIVE, step_id: "review", state: "done", duration_ms: 10 });
    send("narrative.delta", { card_id: LIVE, delta: answer });
    send("final_answer", { turn_id: LIVE, card_id: LIVE, text: answer });
    send("done", { turn_id: LIVE, card_id: LIVE, status: "completed" });
  }

  it("folds the lead-in into the card once the Turn completed with an answer", () => {
    // Mutation: never fold interim text (settled ignored) → the lead-in stays in the text flow; this fails.
    const ANSWER = "门店A营业额 12.3 亿元，门店B次之。";
    completeWithAnswer(ANSWER);
    const { container } = render(<TurnContainer runner={runner({ running: false, answer: ANSWER })} />);
    expect(flowText(container)).not.toContain(LEAD_IN);
    expect(flowText(container)).toContain("12.3 亿元");
    const leadIn = notes(container).find((note) => note.textContent?.includes(LEAD_IN));
    expect(leadIn).toBeTruthy();
    expect(leadIn!.textContent).not.toContain("note_draft");
  });

  it("keeps the lead-in in the text flow when the Turn failed without an answer", () => {
    // Mutation: fold on any finished Turn → a failed Turn loses Lead's last words; this fails.
    runUntilReview();
    send("done", { turn_id: LIVE, card_id: LIVE, status: "failed" });
    const { container } = render(<TurnContainer runner={runner({ running: false, terminalStatus: "failed" })} />);
    expect(flowText(container)).toContain(LEAD_IN);
    expect(notes(container).some((note) => note.textContent?.includes(LEAD_IN))).toBe(false);
  });

  it("keeps the lead-in while the Turn runs after the backend withdrew a narrative (narrative_superseded)", () => {
    // Mutation: let the superseded flag hide every narrative segment again → the lead-in vanishes; this fails.
    runUntilReview();
    applyNarrativeSuperseded(LIVE);
    const { container } = render(<TurnContainer runner={runner()} />);
    expect(flowText(container)).toContain(LEAD_IN);
  });
});

describe("Lead's interim text in an earlier Turn", () => {
  beforeEach(() => { cleanup(); _resetAllTurnsForTesting(); _resetNarrativeCursorsForTesting(); seq = 0; });
  afterEach(() => { cleanup(); _resetAllTurnsForTesting(); _resetNarrativeCursorsForTesting(); });

  const ARCH = "t_fold_earlier";
  const ANSWER = "门店A营业额 12.3 亿元，门店B次之。";
  const flowText = (root: HTMLElement) =>
    Array.from(root.querySelectorAll(".lead-narrative-md")).map((node) => node.textContent ?? "").join("\n");

  function earlierTurn(status: "completed" | "failed"): ArchivedTurn {
    send("turn_started", { turn_id: ARCH, session_id: "s_1" });
    send("step_list_card_created", { card_id: ARCH });
    send("narrative.delta", { card_id: ARCH, delta: LEAD_IN });
    send("step_started", { card_id: ARCH, step_id: "e_spawn", step_type: "subagent_spawn", tool_name: "subagent_spawn", header_zh: "派发" });
    send("step_done", { card_id: ARCH, step_id: "e_spawn", state: "done", duration_ms: 900 });
    if (status === "completed") {
      send("narrative.delta", { card_id: ARCH, delta: ANSWER });
      send("final_answer", { card_id: ARCH, turn_id: ARCH, text: ANSWER });
    }
    send("step_list_card_finalized", { card_id: ARCH, state: status, step_count: 1 });
    send("done", { turn_id: ARCH, status, duration_ms: 1000 });
    return {
      turnId: ARCH, terminalStatus: status, user: "哪家门店营业额最高", userAttachments: [],
      answer: status === "completed" ? ANSWER : "", traceSteps: [], peersDispatched: [], errorReason: null, responseKind: "chat",
    } as unknown as ArchivedTurn;
  }

  const idle = (archived: ArchivedTurn) =>
    runner({ turnId: null, user: "", running: false, started: false, archivedTurns: [archived] } as Partial<TurnRunnerState>);

  it("leaves the lead-in out of the text flow once the earlier Turn completed with an answer", () => {
    const { container } = render(<TurnContainer runner={idle(earlierTurn("completed"))} />);
    expect(flowText(container)).toContain("12.3 亿元");
    expect(flowText(container)).not.toContain(LEAD_IN);
  });

  it("keeps the lead-in in the text flow of an earlier Turn that failed", () => {
    // Mutation: settle archived Turns on any terminal status → the failed Turn loses Lead's last words; this fails.
    const { container } = render(<TurnContainer runner={idle(earlierTurn("failed"))} />);
    expect(flowText(container)).toContain(LEAD_IN);
  });
});
