/** Read-only timing and published previews for the Timeline view. */
export type ExecutionTraceKind = "model" | "wait" | "response" | "resume";

export interface ExecutionTraceEntry {
  id: string;
  kind: ExecutionTraceKind;
  seq: number | undefined;
  start?: number;
  end?: number;
  endSeq?: number;
  durationMs?: number;
  agentId?: string;
  text?: string;
  question?: string;
  outcome?: "answered" | "dismissed" | "resumed" | "ended";
  toolOnly?: boolean;
  failed?: boolean;
}

export interface ExecutionTrace {
  entries: Record<string, ExecutionTraceEntry>;
  seq?: number;
  ended?: true;
  openResponse?: string;
  lastOutputByActor?: Record<string, string>;
}

const PREVIEW_LIMIT = 600;
const TIMED_EVENTS = new Set([
  "llm.call_started", "llm.call_timing", "llm.stream_restarted", "partial_answer", "narrative.delta", "final_answer",
  "clarification_required", "clarification.required", "clarification.resolved", "clarification.dismissed",
  "confirmation_requested", "confirmation_resolved", "turn.resumed", "done", "step_started",
]);

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.slice(0, PREVIEW_LIMIT) : undefined;
}

export function traceTime(value: unknown): number | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return undefined;
  const ms = Date.parse(value.split("#", 1)[0]!);
  return Number.isFinite(ms) ? ms : undefined;
}

function waitIdentity(event: string, payload: Record<string, unknown>): string | undefined {
  if (event.startsWith("confirmation")) {
    const id = text(payload.confirmation_id);
    return id ? "confirm:" + id : undefined;
  }
  const id = text(payload.clarification_id) ?? text(payload.request_id);
  return id ? "clarify:" + id : undefined;
}

function question(payload: Record<string, unknown>): string | undefined {
  const first = Array.isArray(payload.questions) ? payload.questions[0] as { question?: unknown } | undefined : undefined;
  return text(first?.question) ?? text(payload.title) ?? text(payload.fallback_text) ?? text(payload.rationale);
}

function answer(payload: Record<string, unknown>): string | undefined {
  return Array.isArray(payload.chosen_values)
    ? text(payload.chosen_values.filter((value): value is string => typeof value === "string").join(" · "))
    : text(payload.chosen_value);
}

export function applyExecutionTraceEvent(
  trace: ExecutionTrace | undefined,
  event: string,
  payload: Record<string, unknown>,
  seq: number | undefined,
): ExecutionTrace | undefined {
  if (!TIMED_EVENTS.has(event) || (seq && trace?.seq !== undefined && seq <= trace.seq)) return trace;
  const current: ExecutionTrace = trace ?? { entries: {} };
  const entries = current.entries;
  const at = traceTime(payload.trace_at);
  const callId = text(payload.trace_call_id);
  const modelId = callId ? "model:" + callId : undefined;
  const agentId = text(payload.parent_agent_id);
  const actor = agentId ? "agent:" + agentId : "lead";
  const model = modelId ? entries[modelId] : undefined;
  const commit = (entry: ExecutionTraceEntry): ExecutionTrace => ({
    ...current, entries: { ...entries, [entry.id]: entry }, seq: seq || current.seq,
  });

  switch (event) {
    case "step_started":
      return current.openResponse ? { ...current, openResponse: undefined } : trace;
    case "llm.call_started": {
      const start = traceTime(payload.started_at);
      if (!modelId || model || start === undefined) return trace;
      return { ...commit({ id: modelId, kind: "model", seq, start, agentId }), openResponse: undefined };
    }
    case "llm.call_timing": {
      const start = traceTime(payload.started_at);
      const end = traceTime(payload.ended_at);
      if (start === undefined || end === undefined || end < start) return trace;
      const id = modelId ?? ["model", agentId ?? "lead", seq ?? start].join(":");
      return commit({
        ...model, id, kind: "model", seq: model?.seq ?? seq, start, end, agentId: model?.agentId ?? agentId,
        durationMs: typeof payload.duration_ms === "number" && Number.isFinite(payload.duration_ms) && payload.duration_ms >= 0
          ? payload.duration_ms : undefined,
        failed: payload.ok === false,
        toolOnly: typeof payload.tool_call_count === "number" && payload.tool_call_count > 0 && payload.text_chars === 0,
      });
    }
    case "narrative.delta":
    case "partial_answer": {
      const fragment = typeof payload.delta === "string" ? payload.delta : "";
      // Stream deltas associated with a logical call already went through the existing publication path.
      if (!fragment || (modelId && !model)) return trace;
      const open = current.openResponse ? entries[current.openResponse] : undefined;
      const target = model ?? (open?.agentId === agentId ? open : undefined);
      if ((target?.text?.length ?? 0) >= PREVIEW_LIMIT) return trace;
      if (!target && !seq) return trace;
      const id = target?.id ?? "response:" + seq;
      const next = commit({
        ...(target ?? { id, kind: "response", seq, agentId, start: at }),
        text: ((target?.text ?? "") + fragment).slice(0, PREVIEW_LIMIT),
      });
      return {
        ...next,
        openResponse: model ? undefined : id,
        lastOutputByActor: { ...current.lastOutputByActor, [actor]: id },
      };
    }
    case "llm.stream_restarted": {
      // Answer review can withdraw the last public reply after the model call closed.
      const discarded = payload[agentId ? "discarded_partial_answer_chars" : "discarded_narrative_chars"];
      const previous = current.lastOutputByActor?.[actor];
      const target = model ?? (!modelId && previous && typeof discarded === "number" && discarded > 0
        ? entries[previous] : undefined);
      if (!target?.text) return trace;
      return commit({ ...target, text: undefined });
    }
    case "clarification_required":
    case "clarification.required":
    case "confirmation_requested": {
      const id = waitIdentity(event, payload);
      if (!id || entries[id]) return trace;
      return { ...commit({ id, kind: "wait", seq, start: at, question: question(payload) }), openResponse: undefined };
    }
    case "clarification.resolved":
    case "clarification.dismissed":
    case "confirmation_resolved":
    case "turn.resumed": {
      const id = waitIdentity(event, payload);
      const wait = id ? entries[id] : undefined;
      if (!wait) return trace;
      if (event === "turn.resumed") {
        const next = wait.outcome ? current : commit({ ...wait, end: at, endSeq: seq, outcome: "resumed", text: answer(payload) });
        const resumeId = "resume:" + wait.id;
        const resume: ExecutionTraceEntry = { id: resumeId, kind: "resume", seq, start: at };
        return { ...next, ended: undefined, seq: seq || next.seq, entries: { ...next.entries, [resumeId]: resume } };
      }
      if (wait.outcome && wait.outcome !== "resumed") return trace;
      const dismissed = event === "clarification.dismissed" || payload.skipped === true;
      const decision = payload.outcome;
      const ended = event === "confirmation_resolved" && decision !== "approved" && decision !== "approved_session" && decision !== "rejected";
      const end = traceTime(payload.decided_at) ?? at;
      return commit({ ...wait, end, endSeq: seq, outcome: dismissed ? "dismissed" : ended ? "ended" : "answered", text: answer(payload) });
    }
    case "final_answer": {
      const finalText = text(payload.text);
      return finalText ? commit({ id: "answer", kind: "response", seq, start: at, text: finalText }) : trace;
    }
    case "done": {
      if (!trace || agentId || payload.status === "clarification_pending" || payload.terminal_current === false) return trace;
      if (payload.status === "paused" || payload.status === "awaiting_clarification") return trace;
      const end = traceTime(payload.ended_at) ?? at;
      const settled = Object.fromEntries(Object.entries(entries).map(([id, entry]) => {
        if (entry.kind === "wait" && !entry.outcome) return [id, { ...entry, end, outcome: "ended" as const }];
        return [id, entry];
      }));
      return { entries: settled, ended: true, seq: seq || current.seq };
    }
    default:
      return trace;
  }
}
