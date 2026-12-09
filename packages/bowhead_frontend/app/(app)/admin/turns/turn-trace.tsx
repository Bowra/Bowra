"use client";

import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { Badge, StatusDot, type BadgeTone } from "@/components/ui/badge";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { Table } from "@/components/ui/table";
import type { AdminTurnTraceDTO } from "@/lib/api";
import {
  buildTurnExecutionTrace, replayClockNow, withTracePromptRows, type TraceKind, type TraceRow,
} from "@/lib/turn-execution-trace";

const TYPE_TONES: Record<TraceKind, BadgeTone> = {
  input: "neutral",
  model: "accent",
  prompt: "outline",
  tool: "outline",
  wait: "warning",
  answer: "neutral",
  resume: "neutral",
  output: "accent",
  event: "neutral",
};

export function TurnTrace({
  events, prompts, promptStatus, serverNow, observedAt,
}: Pick<AdminTurnTraceDTO, "events" | "prompts"> & {
  promptStatus: AdminTurnTraceDTO["prompt_status"];
  serverNow: string;
  observedAt: number;
}) {
  const t = useTranslations("admin_turns.trace");
  const reasons = useTranslations("step_list.failure_detail.request_reason");
  const locale = useLocale();
  const listLayout = useListRowsLayout();
  const { rows, origin } = useMemo(() => {
    const trace = buildTurnExecutionTrace(events);
    return { ...trace, rows: withTracePromptRows(trace.rows, prompts) };
  }, [events, prompts]);
  const ticking = rows.some((row) => row.active);
  const [tick, setTick] = useState(observedAt);
  const now = replayClockNow(serverNow, observedAt, tick);

  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setTick(performance.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);

  const format = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }), [locale]);
  const duration = (ms: number) => t("seconds", { value: format.format(ms / 1000) });
  const timeLabel = (row: TraceRow) => {
    if (row.start === undefined || origin === undefined) return "—";
    const dateTime = new Date(row.start).toISOString();
    return <time dateTime={dateTime} title={dateTime}>{t("offset", { value: duration(Math.max(0, row.start - origin)) })}</time>;
  };
  const durationLabel = (row: TraceRow) => {
    const measured = row.durationMs ?? (row.start !== undefined
      ? row.end !== undefined && row.end >= row.start
        ? row.end - row.start
        : row.active && now !== undefined ? Math.max(0, now - row.start) : undefined
      : undefined);
    return (
      <>
        {row.active ? <><StatusDot tone={row.kind === "wait" ? "warning" : "accent"} /><span className="sr-only">{t("active")}</span></> : null}
        {measured === undefined ? "—" : duration(measured)}
      </>
    );
  };
  const kindLabel = (row: TraceRow) => (
    <Badge size="sm" tone={row.failed ? "danger" : TYPE_TONES[row.kind]}>
      {t(row.kind === "output" && row.label === "final_answer" ? "final_answer" : row.kind)}
      {row.failed ? <span className="sr-only"> {t("failed")}</span> : null}
    </Badge>
  );
  const content = (row: TraceRow) => {
    if (row.membershipDispatch) {
      const { outcome, reason, tools } = row.membershipDispatch;
      return <span className="turn-trace-request">
        {outcome === "form_hint_ignored" ? t("membership_form_hint_ignored") : (
          <>
            <strong>{t("membership_tools_blocked")}</strong>
            <span>{reason && reasons.has(reason) ? reasons(reason) : t("request_unavailable")}</span>
            {tools?.length ? <span>{tools.join(", ")}</span> : null}
          </>
        )}
      </span>;
    }
    const label = row.kind === "answer" && row.label === "dismissed" ? t("dismissed")
      : row.kind === "output" ? undefined : row.label;
    const text = row.text ?? (row.kind === "prompt"
      ? t(promptStatus === "restricted" ? "prompt_restricted" : "prompt_unavailable")
      : row.toolOnly ? t("tool_only") : undefined);
    const choice = row.request?.tool_choice;
    const toolNames = row.request?.tool_names;
    return (
      <>
        <span className="turn-trace-preview">
          {label ? <strong>{label}</strong> : null}
          {text ? <span className={row.result ? "turn-trace-arguments" : undefined}>{text}</span> : null}
          {row.result ? <span className="turn-trace-result">{t("tool_result", { value: row.result })}</span> : null}
        </span>
        {row.request ? (
          <span className="turn-trace-request">
            <span>{t("request_tool_choice", {
              value: choice === "not_sent" ? t("request_not_sent") : choice === "unrecognized" || !choice ? t("request_unavailable") : choice,
            })}</span>
            <span>{t("request_tools", {
              value: toolNames === undefined ? t("request_unavailable") : toolNames.join(", ") || t("request_no_tools"),
            })}</span>
          </span>
        ) : null}
      </>
    );
  };

  return listLayout ? (
    <ListRows label={t("title")} className="turn-trace-rows">
      {rows.map((row) => (
        <ListRow
          key={row.id}
          title={content(row)}
          subtitle={<span className="turn-trace-meta">{kindLabel(row)} {timeLabel(row)}</span>}
          status={<span className="turn-trace-duration">{durationLabel(row)}</span>}
        />
      ))}
    </ListRows>
  ) : (
    <Table label={t("title")} className="turn-trace-table" frame={false} fixed columns={["7rem", "8rem", null, "7rem"]}>
      <thead>
        <tr>
          <th scope="col">{t("time")}</th>
          <th scope="col">{t("type")}</th>
          <th scope="col">{t("content")}</th>
          <th scope="col">{t("duration")}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} data-kind={row.kind}>
            <td className="turn-trace-time">{timeLabel(row)}</td>
            <td>{kindLabel(row)}</td>
            <td>{content(row)}</td>
            <td><span className="turn-trace-duration">{durationLabel(row)}</span></td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
