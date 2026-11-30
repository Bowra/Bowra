"use client";

/** The impact preview shown before a team-level disable, and in details panels as "who uses it". */
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import { agentKeyFor, useBuiltinAgentLabel } from "@/components/chat/step-list/agent-meta";
import type { DisableImpact } from "@/lib/builtin-resources-api";
import styles from "./capability-center.module.css";

export function countAgents(impact: DisableImpact): number {
  return impact.system_agents.length + impact.team_agents.length;
}

/** Impact preview body (B5/B6): affected system Agents, team Agents and scheduled tasks. */
export function ImpactBody({
  impact,
  reportsWarning = false,
  lead = true,
}: {
  impact: DisableImpact | null;
  reportsWarning?: boolean;
  /** False in details panels, which list usage without the "turning this off affects" sentence. */
  lead?: boolean;
}): ReactNode {
  const r = useTranslations("sidebar.centers.resources");
  const builtinLabel = useBuiltinAgentLabel();
  if (!impact) return <p>{r("impact_unavailable")}</p>;
  const systemName = (name: string) => (agentKeyFor(name) === "generic" ? name : builtinLabel(agentKeyFor(name)));
  return (
    <div className={styles.impact}>
      {reportsWarning ? <p role="note">{r("reports_warning")}</p> : null}
      {lead || countAgents(impact) === 0 ? <p>{countAgents(impact) > 0 ? r("impact_lead") : r("impact_none")}</p> : null}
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
