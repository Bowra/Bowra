import type { TurnEventDTO, TurnPromptPreviewDTO } from "@/lib/api";
import { clarificationHeadingMessage } from "./clarification-heading";
import { staticTranslator } from "./locale-messages";

export type TraceKind = "input" | "prompt" | "model" | "tool" | "wait" | "answer" | "resume" | "output" | "event";

export interface TraceRow {
  id: string;
  kind: TraceKind;
  seq: number;
  start?: number;
  end?: number;
  durationMs?: number;
  label?: string;
  text?: string;
  result?: string;
  active?: boolean;
  toolOnly?: boolean;
  failed?: boolean;
  request?: Pick<TurnPromptPreviewDTO, "tool_names" | "tool_choice">;
  membershipDispatch?: { outcome: "form_hint_ignored" | "tools_blocked"; reason?: string; tools?: string[] };
}

const PREVIEW_LIMIT = 600;
const PAUSED = new Set(["clarification_pending", "approval_pending", "paused", "awaiting_clarification"]);

function preview(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  return value.length <= PREVIEW_LIMIT ? value : value.slice(0, PREVIEW_LIMIT - 1) + "…";
}

function toolCallKey(payload: Record<string, unknown>): string | undefined {
  if (typeof payload.call_id !== "string" || !payload.call_id || typeof payload.tool_name !== "string") return undefined;
  return JSON.stringify([payload.parent_agent_id ?? null, payload.call_id, payload.tool_name]);
}

function recordedToolResult(payload: Record<string, unknown>): string | undefined {
  if (payload.result_inline != null) return preview(JSON.stringify(payload.result_inline));
  if (payload.ok === false && payload.result_preview === "null") return undefined;
  return preview(payload.result_preview);
}

export function traceTime(value: unknown): number | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return undefined;
  const ms = Date.parse(value.split("#", 1)[0]!);
  return Number.isFinite(ms) ? ms : undefined;
}

function measuredDuration(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function waitId(event: string, payload: Record<string, unknown>): string | undefined {
  if (event.startsWith("confirmation")) {
    return typeof payload.confirmation_id === "string" ? "confirmation:" + payload.confirmation_id : undefined;
  }
  const id = payload.clarification_id ?? payload.request_id;
  return typeof id === "string" ? "clarification:" + id : undefined;
}

function waitQuestion(payload: Record<string, unknown>): string | undefined {
  const first = Array.isArray(payload.questions) ? payload.questions[0] as { question?: unknown } | undefined : undefined;
  return preview(first?.question) ?? preview(payload.title) ?? preview(payload.fallback_text) ?? preview(codedHeading(payload)) ?? preview(payload.prompt);
}

/** A product-written card heading (`fallback_kind`), worded in the interface language. */
function codedHeading(payload: Record<string, unknown>): string | undefined {
  const message = clarificationHeadingMessage(payload.fallback_kind, payload.fallback_params);
  return message ? staticTranslator("clarification")(message.key, message.values) : undefined;
}

function waitAnswer(payload: Record<string, unknown>, options: unknown): string | undefined {
  const labels = new Map<string, string>();
  if (Array.isArray(options)) {
    for (const option of options) {
      if (typeof option?.value === "string" && typeof option.label === "string") labels.set(option.value, option.label);
    }
  }
  const answers = Array.isArray(payload.answers)
    ? payload.answers.flatMap((value: { answer?: unknown } | null) => typeof value?.answer === "string" ? [value.answer] : [])
    : [];
  const values = answers.length ? answers : Array.isArray(payload.chosen_values) && payload.chosen_values.length
    ? payload.chosen_values : [payload.chosen_value ?? payload.outcome];
  return preview(values.filter((value): value is string => typeof value === "string").map((value) => labels.get(value) ?? value).join(" · "));
}

function currentRootDone(event: TurnEventDTO): boolean {
  return event.event_type === "done" && !event.payload.parent_agent_id
    && event.terminal_current !== false && event.payload.terminal_current !== false;
}

export function shouldPollTurnTrace(events: readonly TurnEventDTO[]): boolean {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]!;
    if (event.event_type === "turn.resumed") return true;
    if (currentRootDone(event)) return PAUSED.has(String(event.payload.status));
  }
  return true;
}

export function buildTurnExecutionTrace(events: readonly TurnEventDTO[]) {
  const rows: TraceRow[] = [];
  const calls = new Map<string, TraceRow>();
  const steps = new Map<string, TraceRow>();
  const waits = new Map<string, { row: TraceRow; options: unknown }>();
  const lastOutputByActor = new Map<string, TraceRow>();
  const generationNarrative = new Set<TraceRow>();
  let openOutput: TraceRow | undefined;
  let firstTime: number | undefined;
  let start: number | undefined;
  let started = false;
  let finalAnswer: TraceRow | undefined;

  const toolResults = new Map<string, string>();
  for (const { event_type, payload } of events) {
    if (event_type !== "tool_result") continue;
    const key = toolCallKey(payload);
    const result = recordedToolResult(payload);
    if (key !== undefined && result !== undefined) toolResults.set(key, result);
  }

  for (const event of events) {
    const { seq, event_type: type, payload } = event;
    const at = traceTime(event.occurred_at);
    firstTime ??= at;
    const row = (kind: TraceKind, values: Partial<TraceRow> = {}): TraceRow => {
      const entry = { id: String(seq), kind, seq, start: at, ...values };
      rows.push(entry);
      return entry;
    };

    if (type === "turn_started") {
      if (!started) {
        started = true;
        start = traceTime(payload.started_at) ?? at;
        row("input", { start, text: preview(payload.user_text) });
      }
      continue;
    }
    if (type === "configuration.membership_dispatch") {
      const { outcome, reason, tools } = payload;
      if (outcome === "form_hint_ignored" || outcome === "tools_blocked") {
        row("event", {
          failed: outcome === "tools_blocked",
          membershipDispatch: {
            outcome,
            reason: typeof reason === "string" ? reason : undefined,
            tools: Array.isArray(tools) ? tools.filter((tool): tool is string => typeof tool === "string") : undefined,
          },
        });
      }
      continue;
    }
    if (type === "llm.call_started" || type === "llm.call_timing") {
      const id = typeof payload.trace_call_id === "string" ? payload.trace_call_id : String(seq);
      const call = calls.get(id) ?? row("model", {
        start: traceTime(payload.started_at) ?? at,
        label: preview(payload.profile),
        active: true,
      });
      calls.set(id, call);
      openOutput = undefined;
      if (type === "llm.call_timing") {
        call.end = traceTime(payload.ended_at) ?? at;
        call.durationMs = measuredDuration(payload.duration_ms);
        call.label = preview(payload.model) ?? preview(payload.profile) ?? call.label;
        call.active = false;
        call.failed = payload.ok === false;
        call.toolOnly = payload.text_chars === 0 && (measuredDuration(payload.tool_call_count) ?? 0) > 0;
      }
      continue;
    }
    if (type === "narrative.delta" || type === "partial_answer") {
      if (typeof payload.delta !== "string" || !payload.delta) continue;
      const actor = type === "narrative.delta" ? "lead" : String(payload.parent_agent_id ?? "peer");
      const call = typeof payload.trace_call_id === "string" ? calls.get(payload.trace_call_id) : undefined;
      const output = call ?? (openOutput && lastOutputByActor.get(actor) === openOutput ? openOutput : row("output"));
      openOutput = call ? undefined : output;
      lastOutputByActor.set(actor, output);
      if (type === "narrative.delta") generationNarrative.add(output);
      if ((output.text?.length ?? 0) < PREVIEW_LIMIT) {
        const text = (output.text ?? "") + payload.delta;
        output.text = text.length <= PREVIEW_LIMIT ? text : text.slice(0, PREVIEW_LIMIT - 1) + "…";
      }
      continue;
    }
    if (type === "llm.stream_restarted") {
      const call = typeof payload.trace_call_id === "string" ? calls.get(payload.trace_call_id) : undefined;
      const discardNarrative = (measuredDuration(payload.discarded_narrative_chars) ?? 0) > 0;
      const discardPartial = (measuredDuration(payload.discarded_partial_answer_chars) ?? 0) > 0;
      const actor = discardNarrative ? "lead" : String(payload.parent_agent_id ?? "peer");
      const output = call ?? (discardNarrative || discardPartial ? lastOutputByActor.get(actor) : undefined);
      if (output) output.text = undefined;
      openOutput = undefined;
      continue;
    }
    if ((type === "step_started" || type === "step_done") && typeof payload.step_id === "string") {
      openOutput = undefined;
      if (payload.tool_name === "clarification_ask" || payload.step_type === "lead_thinking_writing") continue;
      const step = steps.get(payload.step_id) ?? row("tool", { start: traceTime(payload.started_at) ?? at });
      steps.set(payload.step_id, step);
      step.label ??= preview(payload.tool_name) ?? preview(payload.step_type) ?? preview(payload.header_zh);
      const key = toolCallKey(payload);
      const result = key === undefined ? undefined : toolResults.get(key);
      if (type === "step_started") {
        step.text = preview(payload.arguments_preview) ?? preview(payload.input_preview);
        step.result = result;
        step.active = true;
      } else {
        step.durationMs = measuredDuration(payload.duration_ms);
        if (step.durationMs !== undefined && step.seq === seq && at !== undefined) step.start = at - step.durationMs;
        step.end = at;
        step.result = recordedToolResult(payload) ?? result ?? step.result ?? preview(payload.output_preview);
        step.active = false;
        step.failed = payload.state === "failure" || payload.state === "failed" || payload.ok === false;
      }
      continue;
    }
    if (payload.narrative_superseded === true &&
      (currentRootDone(event) || type === "clarification_required" || type === "clarification.required")) {
      for (const output of generationNarrative) output.text = undefined;
      generationNarrative.clear();
    }
    if (type === "clarification_required" || type === "clarification.required" || type === "confirmation_requested") {
      openOutput = undefined;
      const id = waitId(type, payload);
      if (!id || !waits.has(id)) {
        const wait = row("wait", { text: waitQuestion(payload), active: true });
        if (id) waits.set(id, { row: wait, options: payload.options });
      }
      continue;
    }
    if (type === "clarification.resolved" || type === "clarification.dismissed" || type === "confirmation_resolved" || type === "turn.resumed") {
      const id = waitId(type, payload);
      const requested = id ? waits.get(id) : undefined;
      const wait = requested?.row;
      const resumed = type === "turn.resumed";
      const closedOnResume = resumed && wait?.active === true;
      if (wait?.active) {
        wait.end = traceTime(payload.decided_at) ?? at;
        wait.active = false;
      }
      const skipped = type === "clarification.dismissed" || payload.skipped === true;
      const answer = skipped ? undefined : waitAnswer(payload, requested?.options);
      if (!resumed || (closedOnResume && (answer || skipped))) {
        row("answer", { text: answer, label: skipped ? "dismissed" : undefined });
      }
      if (resumed) {
        openOutput = undefined;
        generationNarrative.clear();
        lastOutputByActor.clear();
        row("resume", { id: "resume:" + seq });
      }
      continue;
    }
    if (type === "final_answer") {
      finalAnswer = row("output", { text: preview(payload.text), label: "final_answer" });
      openOutput = undefined;
      continue;
    }
    if (currentRootDone(event) && !PAUSED.has(String(payload.status))) {
      const end = traceTime(payload.ended_at) ?? at;
      for (const entry of rows) {
        if (entry.active) {
          entry.end = end;
          entry.active = false;
        }
      }
      openOutput = undefined;
    }
    // Keep the existing administrative audit events available in chronological order.
    if (!type.startsWith("llm.") && type !== "step_progress") {
      row("event", { label: type, text: preview(JSON.stringify(payload)) });
    }
  }

  const visibleRows = rows.filter((row) => row.kind !== "output" || row.text);
  if (finalAnswer?.text && visibleRows.some((row) =>
    row !== finalAnswer && (row.kind === "model" || row.kind === "output") && row.text === finalAnswer?.text)) {
    visibleRows.splice(visibleRows.indexOf(finalAnswer), 1);
  }
  return { rows: visibleRows, origin: start ?? firstTime };
}


export function withTracePromptRows(
  rows: readonly TraceRow[],
  prompts: readonly TurnPromptPreviewDTO[],
): TraceRow[] {
  const byCall = new Map<number, TurnPromptPreviewDTO[]>();
  for (const prompt of prompts) {
    const existing = byCall.get(prompt.call_seq) ?? [];
    if (!existing.some((entry) =>
      entry.fingerprint === prompt.fingerprint
      && entry.tool_choice === prompt.tool_choice
      && JSON.stringify(entry.tool_names) === JSON.stringify(prompt.tool_names)
    )) existing.push(prompt);
    byCall.set(prompt.call_seq, existing);
  }

  return rows.flatMap((row): TraceRow[] => {
    if (row.kind !== "model") return [row];
    const attempts = byCall.get(row.seq);
    if (!attempts?.length) {
      return [{ id: "prompt:" + row.id, kind: "prompt", seq: row.seq, start: row.start, label: row.label }, row];
    }
    return [
      ...attempts.map((attempt): TraceRow => ({
        id: "prompt:" + attempt.request_id,
        kind: "prompt",
        seq: row.seq,
        start: row.start ?? traceTime(attempt.sent_at),
        label: row.label ?? attempt.model,
        text: attempt.preview ?? undefined,
        request: { tool_names: attempt.tool_names, tool_choice: attempt.tool_choice },
      })),
      row,
    ];
  });
}

export function replayClockNow(serverNow: string, observedAt: number, monotonicNow: number): number | undefined {
  const observation = traceTime(serverNow);
  return observation === undefined ? undefined : observation + Math.max(0, monotonicNow - observedAt);
}
