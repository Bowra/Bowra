import "@testing-library/jest-dom/vitest";
import { screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import type { TurnEventDTO } from "@/lib/api";
import { _resetAllTurnsForTesting, getTurnSnapshot } from "@/lib/turn-store";
import { _resetNarrativeCursorsForTesting, dispatchToTurnStore } from "@/lib/turn-store-dispatch";
import { replayTurnEventRows } from "@/lib/turn-store-replay";

import { TurnExecutionTrace } from "./TurnExecutionTrace";

vi.mock("./RunStyleSwitcher", () => ({ RunStyleSwitcher: () => null }));

const turnId = "turn-with-clarification";
const at = (second: number) => new Date(Date.UTC(2026, 11, 4, 0, 0, second)).toISOString();
const event = (seq: number, event_type: string, second: number, payload: Record<string, unknown>): TurnEventDTO => ({
  seq, event_type, occurred_at: at(second),
  payload: { card_id: turnId, seq, trace_at: at(second), ...payload },
});

const rows = [
  event(1, "turn_started", 0, { started_at: at(0) }),
  event(2, "llm.call_started", 1, { trace_call_id: "lead-1", started_at: at(1) }),
  event(3, "narrative.delta", 2, { trace_call_id: "lead-1", delta: "Do not retain a withdrawn draft." }),
  event(4, "llm.stream_restarted", 3, { discarded_narrative_chars: 32 }),
  event(5, "narrative.delta", 4, { trace_call_id: "lead-1", delta: "Choose a workspace." }),
  event(6, "llm.call_timing", 5, { trace_call_id: "lead-1", started_at: at(1), ended_at: at(5), ok: true }),
  event(7, "clarification_required", 5, { clarification_id: "choose", questions: [{ question: "Which workspace?" }] }),
  event(8, "done", 5, { status: "clarification_pending", ended_at: at(5) }),
  event(9, "clarification.resolved", 19, { request_id: "choose", chosen_values: ["Retail"] }),
  event(10, "turn.resumed", 20, { turn_id: turnId, request_id: "choose" }),
  event(11, "llm.call_started", 20, { trace_call_id: "peer-1", parent_agent_id: "peer", started_at: at(20) }),
  event(12, "llm.call_started", 21, { trace_call_id: "lead-2", started_at: at(21) }),
  event(13, "partial_answer", 22, { trace_call_id: "peer-1", parent_agent_id: "peer", delta: "Peer output." }),
  event(14, "llm.call_timing", 23, { trace_call_id: "peer-1", started_at: at(20), ended_at: at(23), ok: true }),
  event(15, "llm.call_timing", 24, { trace_call_id: "lead-2", started_at: at(21), ended_at: at(24), ok: true, tool_call_count: 1, text_chars: 0 }),
  event(16, "step_started", 24, { step_id: "query", step_type: "tool_run", tool_name: "bi_query", started_at: at(24), input_preview: "Sales" }),
  event(17, "step_done", 28, { step_id: "query", ok: true, duration_ms: 4000, summary: "One row" }),
  event(18, "final_answer", 29, { text: "Sales increased." }),
  event(19, "done", 30, { status: "completed", ended_at: at(30) }),
];

beforeEach(() => {
  _resetAllTurnsForTesting();
  _resetNarrativeCursorsForTesting();
});

it("shows published model returns and a timed user wait alongside tools on replay", () => {
  for (const row of rows) dispatchToTurnStore(row.event_type, row.payload, "live", turnId);
  const live = getTurnSnapshot(turnId)!;
  replayTurnEventRows(turnId, rows);
  expect(getTurnSnapshot(turnId)?.executionTrace).toEqual(live.executionTrace);
  _resetAllTurnsForTesting();
  _resetNarrativeCursorsForTesting();
  replayTurnEventRows(turnId, rows);
  const archived = getTurnSnapshot(turnId)!;
  expect(archived.executionTrace).toEqual(live.executionTrace);
  expect(archived.executionTrace?.entries["clarify:choose"]?.end).toBe(Date.parse(at(19)));

  renderIntl(<TurnExecutionTrace state={archived} running={false} awaitingUser={false} user="How were sales?" />, { locale: "en-US" });
  const trace = screen.getByTestId("turn-execution-trace");
  expect(within(trace).getByText("Choose a workspace.")).toBeVisible();
  expect(within(trace).getByText("Peer output.")).toBeVisible();
  expect(within(trace).getByText("Retail")).toBeVisible();
  expect(within(trace).getByText("14 s")).toBeVisible();
  expect(within(trace).getByText("Tool calls only")).toBeVisible();
  expect(within(trace).getByText("bi_query")).toBeVisible();
  expect(within(trace).getByText("Sales increased.")).toBeVisible();
  expect(trace).not.toHaveTextContent("withdrawn draft");
  expect(within(trace).queryByRole("button")).toBeNull();
});

it("renders a model-only turn while it generates and after reconnect", () => {
  const liveRows = [
    event(1, "turn_started", 0, { started_at: at(0) }),
    event(2, "llm.call_started", 1, { trace_call_id: "model-only", started_at: at(1) }),
    event(3, "narrative.delta", 2, { trace_call_id: "model-only", delta: "The first visible words." }),
  ];
  for (const row of liveRows) dispatchToTurnStore(row.event_type, row.payload, "live", turnId);
  const live = getTurnSnapshot(turnId)!;
  replayTurnEventRows(turnId, liveRows);
  expect(getTurnSnapshot(turnId)?.executionTrace).toEqual(live.executionTrace);
  renderIntl(<TurnExecutionTrace state={live} running awaitingUser={false} user="Hello" />, { locale: "en-US" });
  expect(screen.getByText("The first visible words.")).toBeVisible();
  expect(screen.getByText("In progress")).toBeInTheDocument();
});
