"use client";

/** The impact preview shown before a team-level disable, and in details panels as "who uses it". */
import { useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { agentKeyFor, useBuiltinAgentLabel } from "@/components/chat/step-list/agent-meta";
import { ErrorDiagnosticsInline } from "@/components/error-notice";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/state-block";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { ApiError } from "@/lib/api-client";
import { fetchDisableImpact, type DisableImpact, type ImpactAgent, type ImpactKind, type ToolVia } from "@/lib/builtin-resources-api";
import { CapabilityLink } from "./capability-link";
import styles from "./capability-center.module.css";

/** A details panel lists this many enabled Agents before 显示另外 N 个. */
const SHOWN_AGENTS = 3;

type ImpactRead =
  | { state: "loading" }
  | { state: "ready"; impact: DisableImpact }
  | { state: "missing" }
  | { state: "failed"; error: unknown };

/**
 * "Who uses it" in a details panel (the Tool drawer, an opened Plugin row): a skeleton while it loads, a note when the
 * server no longer knows the resource, the failed read with what to do and Retry, then the lists.
 */
export function ImpactSection({
  kind,
  id,
  pluginLabel,
}: {
  kind: ImpactKind;
  id: string;
  /** Names a built-in Plugin in 来自插件「…」; its id otherwise. */
  pluginLabel?: (name: string) => string;
}) {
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
  if (read.state === "ready") return <ImpactBody impact={read.impact} lead={false} pluginLabel={pluginLabel} />;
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

/**
 * Impact preview body (B5/B6): affected built-in helpers, enabled and disabled team Agents and scheduled tasks. In a
 * details panel (`lead={false}`) Agents link to their page and a Tool's Agents say how they got it.
 */
export function ImpactBody({
  impact,
  reportsWarning = false,
  lead = true,
  effect = "disable",
  pluginLabel = (name) => name,
}: {
  impact: DisableImpact | null;
  reportsWarning?: boolean;
  /** False in details panels, which list usage without the "turning this off affects" sentence. */
  lead?: boolean;
  /**
   * `enable` reads the same lists before a team-level turn-on: the Agents that already include it start using it with
   * their next run. `delete` reads them before a Team Plugin is deleted: they lose it at once.
   */
  effect?: "disable" | "enable" | "delete";
  pluginLabel?: (name: string) => string;
}): ReactNode {
  const r = useTranslations("sidebar.centers.resources");
  const pd = useTranslations("sidebar.centers.plugin_detail");
  const builtinLabel = useBuiltinAgentLabel();
  const [showAll, setShowAll] = useState(false);
  const enable = effect === "enable";
  if (!impact) return <p>{r(enable ? "impact_enable_unavailable" : "impact_unavailable")}</p>;
  const details = !lead;
  const disabled = impact.disabled_team_agents ?? [];
  const systemName = (name: string) => (agentKeyFor(name) === "generic" ? name : builtinLabel(agentKeyFor(name)));
  const agentNames = new Map([
    ...impact.team_agents.map((agent) => [agent.id, agent.display_name || agent.name] as const),
    ...impact.system_agents.map((agent) => [`system:${agent.name}`, systemName(agent.name)] as const),
  ]);
  const affected = countAgents(impact) + disabled.length > 0;
  const leadKey = enable
    ? affected
      ? "impact_enable_lead"
      : "impact_enable_none"
    : affected
      ? effect === "delete"
        ? "impact_delete_lead"
        : "impact_lead"
      : "impact_none";
  const viaLabel = (via: ToolVia): string => {
    if (via.kind === "connection") return r("impact_via_connection");
    if (via.kind === "builtin_plugin") return r("impact_via_plugin", { name: pluginLabel(via.name) });
    if (via.kind === "team_plugin") return r("impact_via_plugin", { name: via.name });
    return r("impact_via_selected");
  };
  const agentItem = (agent: ImpactAgent) => {
    const name = agent.display_name || agent.name;
    if (!details) return <li key={agent.id}>{name}</li>;
    const notes = [...(agent.via ?? []).map(viaLabel), ...(agent.href ? [] : [pd("agent_no_access")])];
    return (
      <li key={agent.id}>
        {agent.href ? <CapabilityLink href={agent.href}>{name}</CapabilityLink> : name}
        {notes.length ? <span className={styles.impactNote}> · {notes.join(" · ")}</span> : null}
      </li>
    );
  };
  const shownTeam = details && !showAll ? impact.team_agents.slice(0, SHOWN_AGENTS) : impact.team_agents;
  const hiddenTeam = impact.team_agents.length - shownTeam.length;
  return (
    <div className={styles.impact}>
      {reportsWarning ? <p role="note">{r("reports_warning")}</p> : null}
      {lead || !affected ? <p>{r(leadKey)}</p> : null}
      {impact.team_agents.length > 0 ? (
        <>
          <h3>{r("impact_team", { count: impact.team_agents.length })}</h3>
          <ul>{shownTeam.map(agentItem)}</ul>
          {hiddenTeam > 0 ? (
            <Button variant="plain" size="sm" onClick={() => setShowAll(true)}>
              {r("impact_show_more", { count: hiddenTeam })}
            </Button>
          ) : null}
        </>
      ) : null}
      {disabled.length > 0 ? (
        <>
          <h3>{r("impact_team_disabled", { count: disabled.length })}</h3>
          <ul>{disabled.map(agentItem)}</ul>
        </>
      ) : null}
      {impact.system_agents.length > 0 ? (
        <>
          <h3>{r("impact_system", { count: impact.system_agents.length })}</h3>
          <ul>
            {impact.system_agents.map((agent) => (
              <li key={agent.name}>
                {details ? <CapabilityLink href={`/agents/manage/builtin/${encodeURIComponent(agent.name)}/`}>{systemName(agent.name)}</CapabilityLink> : systemName(agent.name)}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {impact.builtin_helpers ? <p>{r("impact_helpers_can_use")}</p> : null}
      {/* A zero count is left out (no "Scheduled tasks · 0"). */}
      {impact.scheduled_tasks.length > 0 ? (
        <>
          <h3>{r("impact_schedules", { count: impact.scheduled_tasks.length })}</h3>
          <ul>
            {impact.scheduled_tasks.map((job) => (
              <li key={job.id}>
                {job.name}
                {details && agentNames.has(job.agent_id) ? <span className={styles.impactNote}> · {agentNames.get(job.agent_id)}</span> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}
