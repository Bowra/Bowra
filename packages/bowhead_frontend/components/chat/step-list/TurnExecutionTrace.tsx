"use client";

import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { Brain, Chat, Clock, Database } from "@/components/icons";
import { StatusDot } from "@/components/ui/badge";
import { turnElapsedMs } from "@/lib/turn-elapsed";
import type { TurnState } from "@/lib/turn-store";
import type { ExecutionTraceEntry } from "@/lib/turn-execution-trace";

import { AgentBadge } from "./AgentBadge";
import { agentDisplayName } from "./agent-meta";
import { humanLabel } from "./running-band-model";
import { isInternalCloseoutStep, stepsToStepViews } from "./step-view";
import { RunStyleSwitcher } from "./RunStyleSwitcher";

type TraceRow = Omit<ExecutionTraceEntry, "kind"> & {
  kind: ExecutionTraceEntry["kind"] | "input" | "tool";
  result?: string;
  label?: string;
  active?: boolean;
};

const LANES = [
  { kind: "input", icon: Chat },
  { kind: "model", icon: Brain },
  { kind: "tool", icon: Database },
  { kind: "wait", icon: Clock },
] as const;

export function hasTurnExecutionTrace(state: TurnState | undefined): state is TurnState {
  return Boolean(state && (state.executionTrace || state.steps.length));
}

export function TurnExecutionTrace({
  state,
  running,
  awaitingUser,
  user,
}: {
  state: TurnState;
  running: boolean;
  awaitingUser: boolean;
  user: string | null | undefined;
}) {
  const t = useTranslations("step_list.execution_trace");
  const locale = useLocale();
  const execution = state.executionTrace;
  const ticking = !execution?.ended && (running || awaitingUser);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking, state.turnId]);
  const turnStart = state.startedAt?.getTime();
  const rows = useMemo(() => {
    const trace: TraceRow[] = Object.values(execution?.entries ?? {});
    if (user) trace.push({ id: "input", kind: "input", seq: 0, start: turnStart, end: turnStart, text: user });
    for (const wait of Object.values(execution?.entries ?? {})) {
      if (wait.kind === "wait" && wait.text) {
        trace.push({ id: "answer:" + wait.id, kind: "input", seq: wait.endSeq, start: wait.end, end: wait.end, text: wait.text });
      }
    }
    for (const step of stepsToStepViews(state.steps, state.peerTerminalById)) {
      if (isInternalCloseoutStep(step) || step.stepType === "lead_thinking_writing") continue;
      trace.push({
        id: "tool:" + step.stepId, kind: "tool", seq: step.evtSeq, start: step.startedAtMs,
        end: step.startedAtMs !== undefined && step.durationMs !== undefined ? step.startedAtMs + step.durationMs : undefined,
        agentId: step.subagentId ?? undefined, label: step.toolName ?? humanLabel(step, step.state === "active"),
        text: step.label, result: step.summary, active: step.state === "active",
        failed: step.state === "failed",
      });
    }
    const finalText = trace.find((row) => row.id === "answer")?.text;
    return trace.map((row) => row.id !== "answer" && (row.kind === "model" || row.kind === "response") && row.text
      && (row.text === finalText || (state.narrativeSuperseded && !row.agentId))
      ? { ...row, text: undefined } : row)
      .filter((row) => row.kind !== "response" || row.text)
      .sort((a, b) => {
        if (a.start !== b.start) return (a.start ?? Number.MAX_SAFE_INTEGER) - (b.start ?? Number.MAX_SAFE_INTEGER);
        return (a.seq ?? Number.MAX_SAFE_INTEGER) - (b.seq ?? Number.MAX_SAFE_INTEGER);
      });
  }, [execution?.entries, state.steps, state.peerTerminalById, state.narrativeSuperseded, turnStart, user]);
  const origin = turnStart ?? rows.find((row) => row.start !== undefined)?.start;
  const lastObserved = rows.reduce((latest, row) => Math.max(latest, row.end ?? row.start ?? 0), 0);
  const liveNow = ticking && origin !== undefined
    ? Math.max(lastObserved, origin + turnElapsedMs(origin, now, "execution-trace:" + state.turnId))
    : undefined;
  const end = Math.max(lastObserved, liveNow ?? 0, execution?.ended ? (state.endedAt?.getTime() ?? 0) : 0);
  const span = origin !== undefined ? Math.max(1, end - origin) : 0;
  const seconds = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }), [locale]);
  const elapsed = (ms: number) => t("seconds", { value: seconds.format(ms / 1000) });
  const isActive = (row: TraceRow) => ticking && row.end === undefined && (
    row.kind === "wait" ? !row.outcome : running && (row.kind === "model" || row.active === true)
  );
  const rowEnd = (row: TraceRow) => row.end ?? (isActive(row) ? liveNow : undefined);
  let modelNumber = 0;

  return (
    <section className="bh-execution-trace" aria-label={t("title")} data-testid="turn-execution-trace">
      <div className="bh-execution-trace__header">
        <span>{t("title")}</span>
        <RunStyleSwitcher />
      </div>
      {origin !== undefined && span > 0 ? (
        <div className="bh-style bh-style--timeline bh-execution-trace__timeline" aria-hidden>
          <div className="bh-track__axis"><span>{elapsed(0)}</span><span>{elapsed(span)}</span></div>
          {LANES.map(({ kind, icon: Icon }) => (
            <div className="bh-track" key={kind}>
              <span className="bh-track__name"><Icon size={14} />{t(kind)}</span>
              <div className="bh-track__bar">
                {rows.filter((row) => row.kind === kind && row.start !== undefined && rowEnd(row) !== undefined).map((row) => {
                  const start = row.start!;
                  const width = Math.max(0, rowEnd(row)! - start);
                  const left = Math.max(0, Math.min(100, (start - origin) / span * 100));
                  return (
                    <span className="bh-track__slot" key={row.id} data-kind={row.kind}
                      style={{ left: Math.min(left, 99.7) + "%", width: Math.min(100 - left, width / span * 100) + "%" }}>
                      <span className={"bh-seg" + (isActive(row) ? " is-active" : row.failed ? " is-fail" : "")} />
                    </span>
                  );
                })}
                {liveNow !== undefined ? <span className="bh-track__now" /> : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      <ol className="bh-execution-trace__rows">
        {rows.map((row) => {
          const active = isActive(row);
          const rowEndMs = rowEnd(row);
          const duration = row.durationMs ?? (row.start !== undefined && rowEndMs !== undefined && rowEndMs >= row.start
            ? rowEndMs - row.start : undefined);
          const label = row.kind === "model" ? t("model_call", { number: ++modelNumber }) : row.label;
          const text = row.kind === "wait" ? row.question : row.text;
          return (
            <li className="bh-execution-trace__row" key={row.id} data-kind={row.kind}>
              <span className="bh-execution-trace__time">{row.start !== undefined && origin !== undefined
                ? elapsed(Math.max(0, row.start - origin)) : "—"}</span>
              <span className="bh-execution-trace__kind">{t(row.kind)}</span>
              <span className="bh-execution-trace__content">
                {row.kind === "model" ? (
                  <AgentBadge agent={row.agentId ? state.peerNames[row.agentId] ?? "generic" : "lead"} size={14} />
                ) : null}
                {label ? <strong>{label}</strong> : null}
                {row.agentId && row.kind === "model" ? (
                  <span>{agentDisplayName(state.peerNames[row.agentId] ?? "generic", state.peerDisplayNames[row.agentId])}</span>
                ) : null}
                {text ? <span>{text}</span> : row.toolOnly ? <span>{t("tool_only")}</span> : null}
                {row.result ? <span>{t("tool_result", { value: row.result })}</span> : null}
                {row.outcome === "dismissed" || row.outcome === "ended" ? <span>{t(row.outcome)}</span> : null}
              </span>
              <span className="bh-execution-trace__time">
                {active ? <><StatusDot tone="accent" /><span className="sr-only">{t("active")}</span></> : null}
                {duration !== undefined && row.kind !== "input" ? elapsed(duration) : null}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
