"use client";

/** The impact preview shown before a team-level disable, and in details panels as "who uses it". */
import { useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { agentKeyFor, useBuiltinAgentLabel } from "@/components/chat/step-list/agent-meta";
import { ErrorDiagnosticsInline } from "@/components/error-notice";
import { EmptyState } from "@/components/ui/state-block";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { ApiError } from "@/lib/api-client";
import { fetchDisableImpact, type DisableImpact, type ImpactKind } from "@/lib/builtin-resources-api";
import styles from "./capability-center.module.css";

type ImpactRead =
  | { state: "loading" }
  | { state: "ready"; impact: DisableImpact }
  | { state: "missing" }
  | { state: "failed"; error: unknown };

/**
 * "Who uses it" in a details panel (the Tool drawer, an opened Plugin row): a skeleton while it loads, a note when the
 * server no longer knows the resource, the failed read with what to do and Retry, then the lists.
 */
export function ImpactSection({ kind, id }: { kind: ImpactKind; id: string }) {
  const r = useTranslations("sidebar.centers.resources");
  const t = useTranslations("sidebar.centers");
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<ImpactRead>({ state: "loading" });
  useEffect(() => {
    let cancelled = false;
    setRead({ state: "loading" });
    fetchDisableImpact(kind, id).then(
      (impact) => {
        if (!cancelled) setRead(impact ? { state: "ready", impact } : { state: "missing" });
      },
      (error: unknown) => {
        if (!cancelled) setRead({ state: "failed", error });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [kind, id, attempt]);
  if (read.state === "loading") return <LoadingSkeleton variant="rows" rows={2} label={r("impact_loading")} />;
  if (read.state === "ready") return <ImpactBody impact={read.impact} lead={false} />;
  if (read.state === "missing")
    return <EmptyState kind="empty" layout="inline" announce="polite" title={r("impact_missing")} data-testid="impact-state" />;
  // Only the server's own refusal is a permission problem; anything else (offline, a proxy page, a server fault) can
  // pass on a second try.
  const forbidden = read.error instanceof ApiError && read.error.status === 403 && !read.error.nonApiResponse;
  const offline = !(read.error instanceof ApiError);
  return (
    <div className={styles.impactFailed}>
      <EmptyState
        kind="error"
        layout="inline"
        title={r(forbidden ? "impact_forbidden" : offline ? "impact_failed_offline" : "impact_failed")}
        primaryAction={forbidden ? undefined : { label: t("retry"), onClick: () => setAttempt((value) => value + 1) }}
        data-testid="impact-state"
      />
      <ErrorDiagnosticsInline error={read.error} surface="settings" />
    </div>
  );
}

export function countAgents(impact: DisableImpact): number {
  return impact.system_agents.length + impact.team_agents.length;
}

/** Impact preview body (B5/B6): affected system Agents, team Agents and scheduled tasks. */
export function ImpactBody({
  impact,
  reportsWarning = false,
  lead = true,
  effect = "disable",
}: {
  impact: DisableImpact | null;
  reportsWarning?: boolean;
  /** False in details panels, which list usage without the "turning this off affects" sentence. */
  lead?: boolean;
  /**
   * `enable` reads the same lists before a team-level turn-on: the Agents that already include it start using it with
   * their next run.
   */
  effect?: "disable" | "enable";
}): ReactNode {
  const r = useTranslations("sidebar.centers.resources");
  const builtinLabel = useBuiltinAgentLabel();
  const enable = effect === "enable";
  if (!impact) return <p>{r(enable ? "impact_enable_unavailable" : "impact_unavailable")}</p>;
  const systemName = (name: string) => (agentKeyFor(name) === "generic" ? name : builtinLabel(agentKeyFor(name)));
  const leadKey = countAgents(impact) > 0 ? (enable ? "impact_enable_lead" : "impact_lead") : enable ? "impact_enable_none" : "impact_none";
  return (
    <div className={styles.impact}>
      {reportsWarning ? <p role="note">{r("reports_warning")}</p> : null}
      {lead || countAgents(impact) === 0 ? <p>{r(leadKey)}</p> : null}
      {impact.system_agents.length > 0 ? (
        <>
          <h3>{r("impact_system", { count: impact.system_agents.length })}</h3>
          <ul>
            {impact.system_agents.map((agent) => (
              <li key={agent.name}>{systemName(agent.name)}</li>
            ))}
          </ul>
        </>
      ) : null}
      {impact.team_agents.length > 0 ? (
        <>
          <h3>{r("impact_team", { count: impact.team_agents.length })}</h3>
          <ul>
            {impact.team_agents.map((agent) => (
              <li key={agent.id}>{agent.display_name || agent.name}</li>
            ))}
          </ul>
        </>
      ) : null}
      <h3>{r("impact_schedules", { count: impact.scheduled_tasks.length })}</h3>
      {impact.scheduled_tasks.length > 0 ? (
        <ul>
          {impact.scheduled_tasks.map((job) => (
            <li key={job.id}>{job.name}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
