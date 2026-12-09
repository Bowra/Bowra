// @vitest-environment node
/**
 * Text from different model calls starts a new paragraph (`trace_call_id`).
 *
 * A Lead segment can span model calls when a call ends without a step (a harness check, a
 * rewritten answer), and a helper's prose is one string per helper across all its calls.
 * Without a break the later call's words ran on from the earlier ones ("…已交付。任务已完成").
 * Live and replay share the dispatcher, so both read the same paragraphs.
 */
import { afterEach, describe, expect, it } from "vitest";

import { _resetNarrativeCursorsForTesting, dispatchToTurnStore } from "./turn-store-dispatch";
import { replayTurnEventRows } from "./turn-store-replay";
import { _resetAllTurnsForTesting, callParagraphBreak, getTurnSnapshot } from "./turn-store";

const T = "turn-call-paragraphs";

type Row = { event_type: string; payload: Record<string, unknown> };

const lead = (seq: number, delta: string, call?: string): Row => ({
  event_type: "narrative.delta",
  payload: { seq, card_id: T, delta, ...(call ? { trace_call_id: call } : {}) },
});

const helper = (seq: number, peer: string, delta: string, call?: string): Row => ({
  event_type: "partial_answer",
  payload: { seq, card_id: T, parent_agent_id: peer, delta, ...(call ? { trace_call_id: call } : {}) },
});

const step = (seq: number, stepId: string): Row => ({
  event_type: "step_started",
  payload: {
    seq,
    card_id: T,
    step_id: stepId,
    step_type: "lead_thinking_writing",
    header_zh: "写代码 (Python)",
    started_at: "2026-12-08T10:00:00Z",
    tool_name: "python_sandbox",
  },
});

function dispatchLive(rows: Row[]): void {
  for (const row of rows) dispatchToTurnStore(row.event_type, { ...row.payload }, "live", T);
}

function narrativeTexts(): string[] {
  return (getTurnSnapshot(T)?.beats ?? []).flatMap((b) => (b.kind === "narrative" && !b.held ? [b.text] : []));
}

afterEach(() => {
  _resetAllTurnsForTesting();
  _resetNarrativeCursorsForTesting();
});

describe("callParagraphBreak", () => {
  it("adds only the line breaks the two texts lack", () => {
    expect(callParagraphBreak("已交付。", "任务已完成")).toBe("\n\n");
    expect(callParagraphBreak("已交付。\n", "任务已完成")).toBe("\n");
    expect(callParagraphBreak("已交付。", "\n\n任务已完成")).toBe("");
    expect(callParagraphBreak("已交付。\n\n", "任务已完成")).toBe("");
  });
});

describe("Lead text across model calls", () => {
  it("starts the later call's text on a new paragraph in the same segment", () => {
    dispatchLive([lead(1, "CSV 已交付，", "call_a"), lead(2, "可以下载。", "call_a"), lead(3, "任务已完成。", "call_b")]);
    expect(narrativeTexts()).toEqual(["CSV 已交付，可以下载。\n\n任务已完成。"]);
  });

  it("keeps text that already breaks, one call's text, and older events without a call id unchanged", () => {
    dispatchLive([lead(1, "第一段。\n", "call_a"), lead(2, "\n第二段。", "call_b"), lead(3, "接着", "call_b"), lead(4, "写", undefined)]);
    expect(narrativeTexts()).toEqual(["第一段。\n\n第二段。接着写"]);
  });

  it("adds nothing when a step already starts a new segment", () => {
    dispatchLive([lead(1, "先查数据。", "call_a"), step(2, "step_1"), lead(3, "查到了。", "call_b")]);
    expect(narrativeTexts()).toEqual(["先查数据。", "查到了。"]);
  });

  it("reads the same on replay", () => {
    const rows = [lead(1, "已交付。", "call_a"), lead(2, "任务已完成。", "call_b")];
    dispatchLive(rows);
    const live = narrativeTexts();
    _resetAllTurnsForTesting();
    _resetNarrativeCursorsForTesting();
    replayTurnEventRows(T, rows.map((row) => ({ ...row, payload: { ...row.payload } })) as never);
    expect(narrativeTexts()).toEqual(live);
  });
});

describe("helper prose across model calls", () => {
  it("starts each later call's prose on a new paragraph, per helper", () => {
    dispatchLive([
      helper(1, "peer_a", "Let me check the list.", "call_a1"),
      helper(2, "peer_b", "南区数据齐了。", "call_b1"),
      helper(3, "peer_a", "Now let me write the file.", "call_a2"),
      helper(4, "peer_a", " Done.", "call_a2"),
    ]);
    expect(getTurnSnapshot(T)?.peerProse).toEqual({
      peer_a: "Let me check the list.\n\nNow let me write the file. Done.",
      peer_b: "南区数据齐了。",
    });
  });

  it("keeps the break when a restart withdraws the later call's text, and the retry adds no second one", () => {
    dispatchLive([
      helper(1, "peer_a", "第一步完成。", "call_a1"),
      helper(2, "peer_a", "第二步写", "call_a2"),
      {
        event_type: "llm.stream_restarted",
        payload: {
          seq: 3,
          subagent_id: "peer_a",
          parent_agent_id: "peer_a",
          trace_call_id: "call_a2",
          discarded_narrative_chars: 0,
          discarded_partial_answer_chars: "第二步写".length,
          discarded_step_ids: [],
        },
      },
      helper(4, "peer_a", "第二步完成。", "call_a2"),
    ]);
    expect(getTurnSnapshot(T)?.peerProse).toEqual({ peer_a: "第一步完成。\n\n第二步完成。" });
  });

  it("concatenates prose without call ids as before", () => {
    dispatchLive([helper(1, "peer_a", "East grew "), helper(2, "peer_a", "12%")]);
    expect(getTurnSnapshot(T)?.peerProse).toEqual({ peer_a: "East grew 12%" });
  });
});
