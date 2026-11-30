// @vitest-environment node
/**
 * Withdrawn Lead text is held on screen until its replacement arrives (2026-11-30,
 * docs/sprints/answer-withdrawal-jump-2026-11-30): withdrawing it at once dropped the page by the
 * answer's height. The invariant that keeps replay, archived views and every reader of `beats`
 * unchanged: once the hold is released, `beats` equal those of an immediate withdrawal.
 */
import { afterEach, describe, expect, it } from "vitest";

import { _resetNarrativeCursorsForTesting, dispatchToTurnStore } from "./turn-store-dispatch";
import { replayTurnEventRows } from "./turn-store-replay";
import {
  _resetAllTurnsForTesting,
  applyFinalAnswer,
  applyNarrativeAppend,
  applyNarrativeWithdrawn,
  applyNarrativeWithdrawnHeld,
  applyStepStarted,
  getTurnSnapshot,
  releaseHeldReply,
  selectNarrativeBuffer,
} from "./turn-store";

const T = "turn-held";

type Row = { event_type: string; payload: Record<string, unknown> };

const narrative = (seq: number, delta: string): Row => ({ event_type: "narrative.delta", payload: { seq, card_id: T, delta } });
const returned = (seq: number, chars: number): Row => ({
  event_type: "llm.stream_restarted",
  payload: {
    seq,
    profile: "lead",
    reason: "answer_returned",
    cause: "zero_evidence_numbers",
    discarded_narrative_chars: chars,
    discarded_partial_answer_chars: 0,
    discarded_step_ids: [],
  },
});

function dispatch(rows: Row[]): void {
  for (const row of rows) dispatchToTurnStore(row.event_type, { ...row.payload }, "live", T);
}

function visible(turnId = T): string {
  return selectNarrativeBuffer(getTurnSnapshot(turnId));
}

function held(turnId = T): string | null {
  const beat = (getTurnSnapshot(turnId)?.beats ?? []).find((b) => b.kind === "narrative" && b.held);
  return beat && beat.kind === "narrative" ? beat.text : null;
}

const FIRST = "第一版回答：某店季度少了 1,200 万元，其中华东 800 万元。";
const SECOND = "第二版：少了 1,200 万元（示例）。";
const THIRD = "第三版。";

/** The recorded shape of an observed task: answer, returned, answer, returned, answer, final. */
const RECORDED: Row[] = [
  { event_type: "step_list_card_created", payload: { seq: 1, card_id: T } },
  narrative(2, FIRST),
  returned(3, Array.from(FIRST).length),
  narrative(4, SECOND.slice(0, 6)),
  narrative(5, SECOND.slice(6)),
  returned(6, Array.from(SECOND).length),
  narrative(7, THIRD),
  { event_type: "final_answer", payload: { seq: 8, card_id: T, text: THIRD } },
  { event_type: "step_list_card_finalized", payload: { seq: 9, card_id: T, state: "completed", step_count: 0 } },
  { event_type: "done", payload: { seq: 10, turn_id: T, status: "completed", duration_ms: 36000 } },
];

afterEach(() => {
  _resetAllTurnsForTesting();
  _resetNarrativeCursorsForTesting();
});

describe("a returned answer is held in place", () => {
  it("keeps the returned text, dimmed, while the rewrite builds up hidden", () => {
    dispatch(RECORDED.slice(0, 4));
    expect(held()).toBe(FIRST);
    expect(visible()).toBe("");
    expect(getTurnSnapshot(T)?.held).toMatchObject({ reason: "answer_returned", cause: "zero_evidence_numbers", rewriteLength: 6 });
    // The held beat is the last beat and nothing of the rewrite shows yet.
    expect(getTurnSnapshot(T)?.beats.at(-1)).toMatchObject({ kind: "narrative", held: true });
  });

  it("a second return trims only the hidden rewrite; the first text stays held", () => {
    dispatch(RECORDED.slice(0, 6));
    expect(held()).toBe(FIRST);
    expect(getTurnSnapshot(T)?.held?.rewrite).toEqual([]);
    expect(getTurnSnapshot(T)?.held?.rewriteLength).toBe(0);
  });

  it("a rewrite that caught up streams visibly, and returning it holds that version", () => {
    const longer = `${FIRST}补充一句。`;
    dispatch([narrative(1, "短。"), returned(2, 2), narrative(3, longer), returned(4, Array.from(longer).length)]);
    expect(held()).toBe(longer);
    expect(visible()).toBe("");
  });

  it("the final answer replaces the held text", () => {
    dispatch(RECORDED.slice(0, 8));
    expect(held()).toBeNull();
    expect(getTurnSnapshot(T)?.held).toBeUndefined();
    expect(visible()).toBe(THIRD);
    expect(getTurnSnapshot(T)?.beats.map((b) => b.kind)).toEqual(["narrative", "answer"]);
  });

  it("shows the rewrite once it is as long as the held text", () => {
    dispatch([narrative(1, "短答。"), returned(2, 3), narrative(3, "新的"), narrative(4, "答。")]);
    expect(held()).toBeNull();
    expect(visible()).toBe("新的答。");
  });

  it.each([
    ["done", { seq: 9, turn_id: T, status: "aborted", duration_ms: 1 }],
    ["turn_failed", { seq: 9, turn_id: T, reason_code: "llm_failed" }],
    ["turn_aborted", { seq: 9, turn_id: T }],
    ["step_list_card_finalized", { seq: 9, card_id: T, state: "failed", step_count: 0 }],
  ])("releases at %s, showing what replaced it so far", (eventType, payload) => {
    dispatch([narrative(1, FIRST), returned(2, Array.from(FIRST).length), narrative(3, "停在")]);
    dispatch([{ event_type: eventType, payload }]);
    expect(held()).toBeNull();
    expect(visible()).toBe("停在");
  });

  it("releases before a step, so the rewrite stays ahead of it", () => {
    dispatch([narrative(1, FIRST), returned(2, Array.from(FIRST).length), narrative(3, "我去查一下。")]);
    dispatch([
      {
        event_type: "step_started",
        payload: { seq: 4, card_id: T, step_id: "s1", step_type: "tool_run", header_zh: "查询", tool_name: "subagent_spawn", call_id: "c1" },
      },
    ]);
    expect(held()).toBeNull();
    expect(getTurnSnapshot(T)?.beats.map((b) => b.kind)).toEqual(["narrative", "step"]);
    expect(visible()).toBe("我去查一下。");
  });

  it("a Router restart (no reason) holds too, without a gate cause", () => {
    dispatch([
      narrative(1, "Revenue grew 12"),
      { event_type: "llm.stream_restarted", payload: { seq: 2, profile: "lead", discarded_narrative_chars: 2, discarded_partial_answer_chars: 0, discarded_step_ids: [] } },
    ]);
    expect(held()).toBe("12");
    expect(getTurnSnapshot(T)?.held?.reason).toBeUndefined();
    dispatch([narrative(3, "11%.")]);
    expect(visible()).toBe("Revenue grew 11%.");
  });

  it("withdrawing only whitespace holds nothing", () => {
    applyNarrativeAppend({ turnId: T, segId: "s", text: "Hi \n" });
    applyNarrativeWithdrawnHeld(T, 2, { reason: "answer_returned" });
    expect(held()).toBeNull();
    expect(visible()).toBe("Hi");
  });
});

describe("after release the beats equal an immediate withdrawal", () => {
  type Op =
    | { t: "delta"; seg: string; text: string }
    | { t: "withdraw"; chars: number }
    | { t: "step"; id: string }
    | { t: "final"; text: string };

  function run(turnId: string, ops: Op[], hold: boolean) {
    for (const op of ops) {
      if (op.t === "delta") applyNarrativeAppend({ turnId, segId: op.seg, text: op.text });
      else if (op.t === "withdraw") {
        if (hold) applyNarrativeWithdrawnHeld(turnId, op.chars, { reason: "answer_returned" });
        else applyNarrativeWithdrawn(turnId, op.chars);
      } else if (op.t === "step") applyStepStarted({ turnId, stepId: op.id, stepType: "tool_run", headerZh: "步骤" });
      else applyFinalAnswer({ turnId, text: op.text });
    }
    if (hold) releaseHeldReply(turnId);
    // The answer beat names its own Turn; compare everything else.
    return getTurnSnapshot(turnId)?.beats.map((b) => (b.kind === "answer" ? { ...b, payloadRef: { turnId: "-" } } : b));
  }

  it.each<[string, Op[]]>([
    [
      "answer, returned twice, final",
      [
        { t: "delta", seg: "a", text: "一二三四五" },
        { t: "withdraw", chars: 5 },
        { t: "delta", seg: "b", text: "六七" },
        { t: "delta", seg: "b", text: "八" },
        { t: "withdraw", chars: 3 },
        { t: "delta", seg: "c", text: "九十" },
        { t: "final", text: "九十" },
      ],
    ],
    [
      "a partial trim continues the open segment",
      [
        { t: "delta", seg: "a", text: "Revenue grew 12" },
        { t: "withdraw", chars: 2 },
        { t: "delta", seg: "a", text: "1" },
        { t: "step", id: "s1" },
        { t: "delta", seg: "b", text: "Done." },
      ],
    ],
    [
      "a withdrawal spanning a step",
      [
        { t: "delta", seg: "a", text: "Looking. Sales " },
        { t: "step", id: "w1" },
        { t: "delta", seg: "b", text: "rose" },
        { t: "withdraw", chars: 10 },
        { t: "delta", seg: "c", text: "Sales fell." },
      ],
    ],
    [
      "a return longer than the hidden rewrite",
      [
        { t: "delta", seg: "a", text: "前文。答案一" },
        { t: "withdraw", chars: 3 },
        { t: "delta", seg: "b", text: "新" },
        { t: "withdraw", chars: 4 },
        { t: "delta", seg: "c", text: "再写" },
      ],
    ],
    ["stopped during the rewrite", [{ t: "delta", seg: "a", text: "长回答" }, { t: "withdraw", chars: 3 }, { t: "delta", seg: "b", text: "写" }]],
  ])("%s", (_name, ops) => {
    const heldBeats = run("held", ops, true);
    const plainBeats = run("plain", ops, false);
    expect(heldBeats).toEqual(plainBeats);
  });

  it("replaying the recorded rows ends with the same store as live", () => {
    dispatch(RECORDED);
    const live = structuredClone(getTurnSnapshot(T));
    expect(live?.held).toBeUndefined();
    _resetAllTurnsForTesting();
    _resetNarrativeCursorsForTesting();
    replayTurnEventRows(T, RECORDED as never);
    expect(getTurnSnapshot(T)).toEqual(live);
  });

  it("replaying a Turn mid-rewrite shows the same held text as live", () => {
    dispatch(RECORDED.slice(0, 4));
    const live = structuredClone(getTurnSnapshot(T));
    _resetAllTurnsForTesting();
    _resetNarrativeCursorsForTesting();
    replayTurnEventRows(T, RECORDED.slice(0, 4) as never);
    expect(getTurnSnapshot(T)).toEqual(live);
    expect(held()).toBe(FIRST);
  });
});
