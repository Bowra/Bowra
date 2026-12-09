import { describe, expect, it } from "vitest";

import type { TurnEventDTO } from "@/lib/api";
import { buildTurnExecutionTrace, shouldPollTurnTrace, withTracePromptRows } from "@/lib/turn-execution-trace";

const start = Date.parse("2026-12-04T10:00:00.000Z");
const stamp = (seconds: number) => new Date(start + seconds * 1000).toISOString();

function event(seq: number, event_type: string, time: number, payload: Record<string, unknown> = {}): TurnEventDTO {
  return { seq, event_type, occurred_at: stamp(time) + "#" + seq, payload };
}

it("keeps retries with an unchanged prompt but a different advertised tool list or choice", () => {
  const rows = buildTurnExecutionTrace([event(2, "llm.call_started", 1, { trace_call_id: "call" })]).rows;
  const request = { call_seq: 2, sent_at: stamp(1), model: "analyst", fingerprint: "same", tool_names: ["membership_import_preview"], tool_choice: "auto" };
  const projected = withTracePromptRows(rows, [
    { ...request, request_id: "first" },
    { ...request, request_id: "same" },
    { ...request, request_id: "none", tool_choice: "none" },
    { ...request, request_id: "restricted", tool_names: ["configuration_submit"] },
  ]);
  expect(projected.filter((row) => row.kind === "prompt").map((row) => row.request)).toEqual([
    { tool_names: ["membership_import_preview"], tool_choice: "auto" },
    { tool_names: ["membership_import_preview"], tool_choice: "none" },
    { tool_names: ["configuration_submit"], tool_choice: "auto" },
  ]);
});

describe("administrative Turn Replay", () => {
  it("attributes published model text by call identity and settles historical timings", () => {
    const events = [
      event(1, "turn_started", 0),
      event(2, "llm.call_started", 1, { trace_call_id: "lead", started_at: stamp(1) }),
      event(3, "llm.call_started", 2, { trace_call_id: "peer", started_at: stamp(2) }),
      event(4, "narrative.delta", 3, { trace_call_id: "lead", delta: "old response" }),
      event(5, "partial_answer", 4, { trace_call_id: "peer", delta: "peer response" }),
      event(6, "llm.stream_restarted", 5, { trace_call_id: "lead" }),
      event(7, "narrative.delta", 6, { trace_call_id: "lead", delta: "corrected response" }),
      event(8, "llm.call_timing", 7, { trace_call_id: "lead", duration_ms: 6000, raw_response: "private fields" }),
      event(9, "llm.call_timing", 8, { trace_call_id: "peer", duration_ms: 6000 }),
      event(10, "llm.call_timing", 10, { started_at: stamp(9), ended_at: stamp(10), duration_ms: 1000 }),
      event(11, "final_answer", 11, { text: "corrected response" }),
      event(12, "done", 11, { status: "completed" }),
    ];
    const { origin, rows } = buildTurnExecutionTrace(events);
    expect(origin).toBe(start);
    expect(rows.filter(({ kind }) => kind === "model")).toMatchObject([
      { text: "corrected response", durationMs: 6000, active: false },
      { text: "peer response", durationMs: 6000, active: false },
      { start: start + 9000, durationMs: 1000, active: false },
    ]);
    expect(rows.filter(({ kind }) => kind === "output")).toHaveLength(0);
    expect(JSON.stringify(rows)).not.toContain("private fields");
    expect(shouldPollTurnTrace(events)).toBe(false);
  });

  it("shows the recorded schema call and matches the receipt to the right Agent", () => {
    const call = { call_id: "schema", tool_name: "bi_schema", parent_agent_id: "compute" };
    const recorded = '{"measures":[{"name":"Sales"}],"dimensions":[{"name":"Month"}]}';
    const events = [
      event(1, "step_started", 1, { ...call, step_id: "inspect", arguments_preview: '{"workspace_id":14}', input_preview: "Retail" }),
      event(2, "tool_result", 2, { ...call, result_inline: null, result_preview: recorded }),
      event(3, "tool_result", 2, { ...call, parent_agent_id: "other", result_preview: "Different Agent's schema" }),
      event(4, "step_done", 3, { step_id: "inspect", output_preview: "1 measure + 1 dimension", duration_ms: 2000 }),
    ];
    expect(buildTurnExecutionTrace(events.slice(0, 3)).rows[0]).toMatchObject({
      kind: "tool", text: '{"workspace_id":14}', result: recorded, active: true,
    });
    expect(buildTurnExecutionTrace(events).rows[0]).toMatchObject({
      kind: "tool", text: '{"workspace_id":14}', result: recorded, durationMs: 2000, active: false,
    });
  });

  it("serializes inline results and retains the stored summaries when call content is absent", () => {
    const events = [
      event(1, "step_done", 1, { step_id: "query", result_inline: { rows: [0, false] }, result_preview: "shorter preview" }),
      event(2, "step_started", 2, { step_id: "legacy", arguments_preview: "", input_preview: "Saved input" }),
      event(3, "step_done", 3, { step_id: "legacy", output_preview: "Saved output" }),
      event(4, "step_done", 4, { step_id: "failure", ok: false, result_preview: "null", output_preview: "Request timed out" }),
    ];
    expect(buildTurnExecutionTrace(events).rows).toMatchObject([
      { kind: "tool", result: '{"rows":[0,false]}' },
      { kind: "tool", text: "Saved input", result: "Saved output" },
      { kind: "tool", failed: true, result: "Request timed out" },
    ]);
  });

  it("keeps a clarification open during a pause and reuses the answer time when a later generation resumes", () => {
    const events = [
      event(1, "narrative.delta", 0, { delta: "superseded" }),
      event(2, "clarification_required", 1, { clarification_id: "workspace", fallback_text: "Choose a workspace", narrative_superseded: true }),
      event(3, "done", 2, { status: "clarification_pending" }),
      event(4, "clarification.resolved", 11, { request_id: "workspace", chosen_values: ["ws_key"], answers: [{ answer: "Retail" }] }),
      event(5, "turn.resumed", 13, { request_id: "workspace", chosen_values: ["ws_key"] }),
      event(6, "done", 14, { status: "completed" }),
      event(7, "narrative.delta", 15, { delta: "new response" }),
    ];
    events[5]!.terminal_current = false;
    const pending = events.slice(0, 3);
    expect(shouldPollTurnTrace(pending)).toBe(true);
    expect(buildTurnExecutionTrace(pending).rows.find(({ kind }) => kind === "wait")).toMatchObject({ active: true });
    expect(shouldPollTurnTrace(events)).toBe(true);
    const rows = buildTurnExecutionTrace(events).rows.filter(({ kind }) => kind !== "event");
    expect(rows).toMatchObject([
      { kind: "wait", text: "Choose a workspace", start: start + 1000, end: start + 11000, active: false },
      { kind: "answer", text: "Retail" },
      { kind: "resume", start: start + 13000 },
      { kind: "output", text: "new response" },
    ]);
  });
});
