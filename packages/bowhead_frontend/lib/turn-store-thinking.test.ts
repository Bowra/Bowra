// @vitest-environment node
/**
 * A model call's reasoning (`thinking.delta`, in-Turn output spike §3).
 *
 * Lead's reasoning is one beat per call where it began, above the text that call writes; a Router restart drops
 * the call's reasoning. A helper's keeps only its latest call's newest characters. Live and replay share the
 * dispatcher, so both build the same beats.
 */
import { afterEach, describe, expect, it } from "vitest";

import { _resetNarrativeCursorsForTesting, dispatchToTurnStore } from "./turn-store-dispatch";
import { replayTurnEventRows } from "./turn-store-replay";
import { _resetAllTurnsForTesting, getTurnSnapshot, PEER_THINKING_KEEP_CHARS, type TurnBeat } from "./turn-store";

const T = "turn-thinking";

type Row = { event_type: string; payload: Record<string, unknown> };

const think = (seq: number, delta: string, call: string, extra: Record<string, unknown> = {}): Row => ({
  event_type: "thinking.delta",
  payload: { seq, card_id: T, delta, trace_call_id: call, elapsed_ms: 1200, ...extra },
});

const lead = (seq: number, delta: string, call: string): Row => ({
  event_type: "narrative.delta",
  payload: { seq, card_id: T, delta, trace_call_id: call },
});

const restart = (seq: number, call: string, extra: Record<string, unknown> = {}): Row => ({
  event_type: "llm.stream_restarted",
  payload: {
    seq,
    card_id: T,
    trace_call_id: call,
    profile: "lead",
    discarded_narrative_chars: 0,
    discarded_partial_answer_chars: 0,
    discarded_step_ids: [],
    ...extra,
  },
});

function dispatchLive(rows: Row[]): void {
  for (const row of rows) dispatchToTurnStore(row.event_type, { ...row.payload }, "live", T);
}

function shape(): Array<[string, string, boolean?]> {
  return (getTurnSnapshot(T)?.beats ?? []).flatMap((b: TurnBeat): Array<[string, string, boolean?]> => {
    if (b.kind === "thinking") return [["thinking", b.text, b.done === true]];
    if (b.kind === "narrative") return [["narrative", b.text]];
    return [];
  });
}

afterEach(() => {
  _resetAllTurnsForTesting();
  _resetNarrativeCursorsForTesting();
});

describe("Lead reasoning beats", () => {
  const rows = [
    think(1, "The user asks ", "c1"),
    think(2, "for sales.", "c1", { done: true, elapsed_ms: 3400 }),
    lead(3, "我先查一下。", "c1"),
    think(4, "Now answer.", "c2", { done: true }),
    lead(5, "销售额是 42。", "c2"),
  ];

  it("builds one beat per call above the text that call wrote", () => {
    dispatchLive(rows);
    expect(shape()).toEqual([
      ["thinking", "The user asks for sales.", true],
      ["narrative", "我先查一下。"],
      ["thinking", "Now answer.", true],
      ["narrative", "销售额是 42。"],
    ]);
    const first = getTurnSnapshot(T)?.beats[0];
    expect(first?.kind === "thinking" && first.elapsedMs).toBe(3400);
  });

  it("replays to the same beats", () => {
    replayTurnEventRows(T, rows.map((row) => ({ ...row, payload: { ...row.payload } })) as never);
    expect(shape()).toEqual([
      ["thinking", "The user asks for sales.", true],
      ["narrative", "我先查一下。"],
      ["thinking", "Now answer.", true],
      ["narrative", "销售额是 42。"],
    ]);
  });

  it("appends reasoning that resumes later in the call to its beat without splitting the text", () => {
    dispatchLive([think(1, "plan", "c1", { done: true }), lead(2, "第一句。", "c1"), think(3, " more", "c1"), lead(4, "第二句。", "c1")]);
    expect(shape()).toEqual([
      ["thinking", "plan more", true],
      ["narrative", "第一句。第二句。"],
    ]);
  });

  it("ignores a delivered event twice", () => {
    dispatchLive([think(1, "once", "c1"), think(1, "once", "c1")]);
    expect(shape()).toEqual([["thinking", "once", false]]);
  });

  it("drops the call's reasoning on a Router restart, and keeps it when the answer is sent back", () => {
    dispatchLive([think(1, "old attempt", "c1"), restart(2, "c1"), think(3, "new attempt", "c1", { done: true })]);
    expect(shape()).toEqual([["thinking", "new attempt", true]]);

    dispatchLive([lead(4, "回答。", "c1"), restart(5, "c1", { reason: "answer_returned", discarded_narrative_chars: 3 })]);
    expect(shape().filter(([kind]) => kind === "thinking")).toEqual([["thinking", "new attempt", true]]);
  });
});

describe("helper reasoning", () => {
  const helper = (seq: number, delta: string, call: string, extra: Record<string, unknown> = {}): Row =>
    think(seq, delta, call, { parent_agent_id: "sub_a", ...extra });

  it("keeps the latest call's newest characters and no beat", () => {
    dispatchLive([helper(1, "x".repeat(PEER_THINKING_KEEP_CHARS), "h1"), helper(2, "tail", "h1")]);
    const entry = getTurnSnapshot(T)?.peerThinking?.sub_a;
    expect(entry?.text.length).toBe(PEER_THINKING_KEEP_CHARS);
    expect(entry?.text.endsWith("tail")).toBe(true);
    expect(entry?.done).toBe(false);
    expect(shape()).toEqual([]);

    dispatchLive([helper(3, "", "h1", { done: true }), helper(4, "later", "h1")]);
    expect(getTurnSnapshot(T)?.peerThinking?.sub_a?.done).toBe(true);

    dispatchLive([helper(5, "next call", "h2")]);
    expect(getTurnSnapshot(T)?.peerThinking?.sub_a).toEqual({ callId: "h2", text: "next call", done: false });
  });

  it("drops the helper's reasoning when its call restarts", () => {
    dispatchLive([helper(1, "old", "h1"), restart(2, "h1", { parent_agent_id: "sub_a", profile: "compute" })]);
    expect(getTurnSnapshot(T)?.peerThinking?.sub_a).toBeUndefined();
  });
});
