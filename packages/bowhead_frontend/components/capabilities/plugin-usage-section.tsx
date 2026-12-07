"use client";

/**
 * Who uses a Plugin (plugins page S2, FR14): every Agent that would lose it, how it gets it, who owns it and how often it
 * ran, and the scheduled tasks that run those Agents. Owners and team administrators only; the page reads it once and
 * fills its 使用中 and 近 30 天运行 tiles from the same read. Every row is listed.
 */
import { useLocale, useTranslations } from "next-intl";

import { agentKeyFor, useBuiltinAgentLabel } from "@/components/chat/step-list/agent-meta";
import { ErrorDiagnosticsInline } from "@/components/error-notice";
import { ListTime, useListDate } from "@/components/ui/list-time";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { SectionHeading } from "@/components/ui/section-heading";
import { EmptyState } from "@/components/ui/state-block";
import { Table } from "@/components/ui/table";
import { ApiError } from "@/lib/api-client";
import type { UsageAgent, UsageDetail, UsageSchedule, UsageVia } from "@/lib/builtin-resources-api";
import { cronToHuman, type ScheduleT } from "@/lib/schedule-cadence";
import { CapabilityLink } from "./capability-link";
import styles from "./capability-center.module.css";

export type UsageRead =
  | { state: "loading" }
  | { state: "ready"; usage: UsageDetail }
  | { state: "missing" }
  | { state: "failed"; error: unknown };

export function PluginUsageSection({
  read,
  builtin,
  toolName,
  onRetry,
}: {
  read: UsageRead;
  /** A built-in Plugin: its rows say how each Agent gets its Tools. */
  builtin: boolean;
  toolName: (ref: string) => string;
  onRetry: () => void;
}) {
  const pd = useTranslations("sidebar.centers.plugin_detail");
  const r = useTranslations("sidebar.centers.resources");
  const t = useTranslations("sidebar.centers");
  return (
    <section className={styles.detailSection} aria-labelledby="plugin-usage-title" data-testid="plugin-usage">
      <SectionHeading level={2} id="plugin-usage-title" title={pd("usage_title")} />
      <p className={styles.sectionLead}>{pd(builtin ? "usage_desc_builtin" : "usage_desc_team")}</p>
      {read.state === "loading" ? (
        <LoadingSkeleton rows={3} label={pd("usage_loading")} />
      ) : read.state === "missing" ? (
        <EmptyState kind="empty" layout="inline" announce="polite" title={r("impact_missing")} />
      ) : read.state === "failed" ? (
        <UsageFailed error={read.error} onRetry={onRetry} retryLabel={t("retry")} />
      ) : (
        <>
          <UsageAgents agents={read.usage.agents} builtin={builtin} toolName={toolName} />
          {read.usage.schedules.length ? <UsageSchedules schedules={read.usage.schedules} /> : null}
        </>
      )}
    </section>
  );
}

function UsageFailed({ error, onRetry, retryLabel }: { error: unknown; onRetry: () => void; retryLabel: string }) {
  const r = useTranslations("sidebar.centers.resources");
  // Only the server's own refusal is a permission problem; anything else can pass on a second try.
  const forbidden = error instanceof ApiError && error.status === 403 && !error.nonApiResponse;
  const offline = !(error instanceof ApiError);
  return (
    <div className={styles.impactFailed}>
      <EmptyState
        kind="error"
        layout="inline"
        title={r(forbidden ? "impact_forbidden" : offline ? "impact_failed_offline" : "impact_failed")}
        primaryAction={forbidden ? undefined : { label: retryLabel, onClick: onRetry }}
        data-testid="plugin-usage-failed"
      />
      <ErrorDiagnosticsInline error={error} surface="settings" />
    </div>
  );
}

function useViaLabel(toolName: (ref: string) => string) {
  const pd = useTranslations("sidebar.centers.plugin_detail");
  return (via: UsageVia | undefined): string => {
    if (!via) return "—";
    switch (via.kind) {
      case "selected_plugin":
        return pd("via_selected_plugin");
      case "team_plugin":
        return pd("via_team_plugin", { name: via.name });
      case "selected_tools":
        return pd("via_selected_tools", {
          tools: via.tools.map((ref) => pd("item_quoted", { name: toolName(ref) })).join(pd("item_separator")),
        });
      case "builtin_plugin":
        return pd("via_builtin_plugin", { name: via.name });
      default:
        return pd("via_builtin");
    }
  };
}

function UsageAgents({ agents, builtin, toolName }: { agents: UsageAgent[]; builtin: boolean; toolName: (ref: string) => string }) {
  const pd = useTranslations("sidebar.centers.plugin_detail");
  const agentLabel = useBuiltinAgentLabel();
  const viaLabel = useViaLabel(toolName);
  const phone = useListRowsLayout();
  const label = pd("agents_title");
  if (!agents.length) return <EmptyState kind="empty" layout="inline" announce="off" title={pd("agents_empty")} data-testid="plugin-usage-empty" />;

  const nameOf = (agent: UsageAgent) => (agent.kind === "system" ? agentLabel(agentKeyFor(agent.name)) : agent.display_name || agent.name);
  const nameCell = (agent: UsageAgent) => (
    <>
      <span className={styles.cellMain}>{agent.href ? <CapabilityLink href={agent.href}>{nameOf(agent)}</CapabilityLink> : nameOf(agent)}</span>
      {agent.href ? (
        agent.description ? <span className={`${styles.cellSub} ${styles.clampOne}`} title={agent.description}>{agent.description}</span> : null
      ) : (
        <span className={styles.cellSub}>{pd("agent_no_access")}</span>
      )}
    </>
  );
  const typeOf = (agent: UsageAgent) => pd(agent.kind === "system" ? "type_system" : "type_team");
  const ownerOf = (agent: UsageAgent) => (agent.kind === "system" ? pd("owner_builtin") : agent.owner_name || "—");
  const schedulesOf = (agent: UsageAgent) => (agent.schedule_count ? String(agent.schedule_count) : "—");

  return (
    <div className={styles.detailBlock}>
      <SectionHeading level={3} title={label} count={agents.length} />
      {phone ? (
        <ListRows label={label}>
          {agents.map((agent) => (
            <ListRow
              key={agent.id}
              title={agent.href ? <CapabilityLink href={agent.href}>{nameOf(agent)}</CapabilityLink> : nameOf(agent)}
              subtitle={agent.href ? agent.description || undefined : pd("agent_no_access")}
              meta={[typeOf(agent), ...(builtin ? [viaLabel(agent.via)] : []), ownerOf(agent), `${pd("col_runs")} ${agent.runs_30d}`].join(" · ")}
              status={<ListTime value={agent.last_run_at} />}
            />
          ))}
        </ListRows>
      ) : (
        <Table label={label} className={styles.catalogTable} fixed columns={[null, "5rem", ...(builtin ? ["12rem"] : []), "7rem", "6rem", "6rem", "6rem"]}>
          <thead>
            <tr>
              <th scope="col">{pd("col_agent")}</th>
              <th scope="col">{pd("col_agent_type")}</th>
              {builtin ? <th scope="col">{pd("col_via")}</th> : null}
              <th scope="col">{pd("col_owner")}</th>
              <th scope="col">{pd("col_last_run")}</th>
              <th scope="col">{pd("col_runs")}</th>
              <th scope="col">{pd("col_schedules")}</th>
            </tr>
          </thead>
          <tbody>
            {agents.map((agent) => (
              <tr key={agent.id}>
                <td>{nameCell(agent)}</td>
                <td className={styles.nowrap}>{typeOf(agent)}</td>
                {builtin ? <td>{viaLabel(agent.via)}</td> : null}
                <td>{ownerOf(agent)}</td>
                <td className={styles.nowrap}>
                  <ListTime value={agent.last_run_at} />
                </td>
                <td className={styles.numeric}>{agent.runs_30d}</td>
                <td className={styles.numeric}>{schedulesOf(agent)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}

function UsageSchedules({ schedules }: { schedules: UsageSchedule[] }) {
  const pd = useTranslations("sidebar.centers.plugin_detail");
  const cadence = useTranslations("settings.scheduled") as ScheduleT;
  const locale = useLocale();
  const listDate = useListDate();
  const phone = useListRowsLayout();
  const label = pd("schedules_title");
  const resultOf = (task: UsageSchedule) =>
    task.failure_count ? (
      <span className={styles.warningText}>{pd("result_failing", { count: task.failure_count })}</span>
    ) : task.last_run_at && listDate(task.last_run_at) ? (
      <span title={listDate(task.last_run_at)?.title}>{pd("result_ok", { date: listDate(task.last_run_at)?.label ?? "" })}</span>
    ) : (
      pd("result_never")
    );
  const cadenceOf = (task: UsageSchedule) => (task.cron ? cronToHuman(task.cron, cadence, locale) : "—");
  return (
    <div className={styles.detailBlock}>
      <SectionHeading level={3} title={label} count={schedules.length} />
      {phone ? (
        <ListRows label={label}>
          {schedules.map((task) => (
            <ListRow
              key={task.id}
              title={task.name}
              subtitle={task.agent_name}
              meta={[cadenceOf(task), task.owner_name || "—"].join(" · ")}
              status={resultOf(task)}
            />
          ))}
        </ListRows>
      ) : (
        <Table label={label} className={styles.catalogTable} fixed columns={[null, "10rem", "9rem", "7rem", "8rem", "7rem"]}>
          <thead>
            <tr>
              <th scope="col">{pd("col_schedule")}</th>
              <th scope="col">{pd("col_schedule_agent")}</th>
              <th scope="col">{pd("col_cadence")}</th>
              <th scope="col">{pd("col_next_run")}</th>
              <th scope="col">{pd("col_last_result")}</th>
              <th scope="col">{pd("col_owner")}</th>
            </tr>
          </thead>
          <tbody>
            {schedules.map((task) => (
              <tr key={task.id}>
                <td>{task.name}</td>
                <td>{task.agent_name}</td>
                <td>{cadenceOf(task)}</td>
                <td className={styles.nowrap}>
                  <ListTime value={task.next_run_at ?? null} />
                </td>
                <td>{resultOf(task)}</td>
                <td>{task.owner_name || "—"}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
