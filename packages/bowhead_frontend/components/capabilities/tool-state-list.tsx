"use client";

/**
 * Built-in Tool pieces of the Tools page: its rows (Team state, or the declared Tools when that state cannot be
 * read), the row states, the Team switch of a Tool and of a built-in Plugin's group and what a failed save says,
 * readiness notes and risk tags. The details drawer is `tool-drawer.tsx`.
 */
import { useState } from "react";
import { useTranslations } from "next-intl";

import { ErrorNotice } from "@/components/error-notice";
import { Badge } from "@/components/ui/badge";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { MY_CONNECTIONS_PATH, TEAM_CONNECTIONS_PATH } from "@/lib/connections-paths";
import { fetchDisableImpact, setBuiltinPluginToolStates, setBuiltinToolTeamState, type BuiltinToolState } from "@/lib/builtin-resources-api";
import { errorDiagnosticsFrom } from "@/lib/error-presentation";
import type { Locale } from "@/lib/locale";
import { TOOL_DISPLAY_TABLE, toolDisplay, visibleBuiltinToolStates } from "@/lib/tool-display";
import { toast } from "@/lib/use-toast";
import { CapabilityLink } from "./capability-link";
import { ImpactBody } from "./impact-body";
import styles from "./capability-center.module.css";

export type ToolRow = BuiltinToolState & { label: string; blurb: string };

/**
 * One state per Tools page row, in the design's precedence (Tools management interaction design 5): team off ›
 * cannot be added › needs setup › connection needs attention › needs reconfirmation › waits for the requester ›
 * built-in helpers only. `ready` carries no mark; `always_on` is a system capability.
 */
export const TOOL_STATES = ["needs_setup", "team_off", "locked", "connection", "reconfirm", "confirm_each_call", "helper_only", "ready"] as const;
export type ToolState = (typeof TOOL_STATES)[number] | "always_on";
/** The states someone has to act on: the 需要处理 filter. Waiting for the requester and helpers-only work as designed. */
export const ATTENTION_STATES: ReadonlySet<ToolState> = new Set(["needs_setup", "team_off", "locked", "connection", "reconfirm"]);

/** A Team switch save that failed, kept so the page can say why where the switch was used (S4 tech design 4.5). */
export interface SwitchFailure {
  /** The Tool's or group's name. */
  name: string;
  /** The Tool's name or the built-in Plugin's name, to place the notice. */
  target: string;
  error: unknown;
  retry: () => void;
}

/** Every user-visible built-in Tool with its declared risk, for the read-only list shown without the Team state. */
function declaredTools(): BuiltinToolState[] {
  return Object.entries(TOOL_DISPLAY_TABLE)
    .filter(([, entry]) => entry.kind === "tool")
    .map(([name, entry]) => ({ name, risk: entry.risk ?? "read", enabled: true }));
}

/** The built-in Tool rows the Tools page lists (Team state, or declared Tools without it) and which match a search. */
export function builtinToolRows(
  tools: BuiltinToolState[] | null,
  googleWorkspace: boolean,
  locale: Locale,
  needle: string,
): { all: ToolRow[]; rows: ToolRow[] } {
  const all = visibleBuiltinToolStates(tools ?? declaredTools(), googleWorkspace).map((tool) => {
    const display = toolDisplay(tool.name, locale);
    return { ...tool, label: display.label, blurb: display.blurb };
  });
  return { all, rows: all.filter((tool) => `${tool.label} ${tool.blurb}`.toLocaleLowerCase().includes(needle)) };
}

/** "{shown} / {total}" while a search narrows a list, else the total, so a filtered count never reads as the whole. */
export function useHeadingCount() {
  const r = useTranslations("sidebar.centers.resources");
  return (shown: number, total: number, filtering: boolean) => (filtering ? r("filtered_count", { shown, total }) : String(total));
}

/** `notice`: the page shows a failed save where the switch was used (`SwitchFailureNotice`); otherwise a toast says it. */
export interface SwitchFailureOptions {
  notice?: boolean;
}

/**
 * The Team switch of a built-in Tool. Both directions ask first and list the Agents and scheduled tasks that include
 * it: turning on says it becomes available to the team's Agents (a Tool that writes externally adds its risks to the
 * same confirmation, which the save acknowledges), turning off says who loses it.
 */
export function useBuiltinToolToggle(onChanged: () => void, options: SwitchFailureOptions = {}) {
  const r = useTranslations("sidebar.centers.resources");
  const { confirm, dialog } = useConfirmDialog();
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<SwitchFailure | null>(null);
  const [savedVersion, setSavedVersion] = useState(0);

  const save = async (tool: ToolRow, enabled: boolean, acknowledgeRisk: boolean) => {
    setBusy(tool.name);
    setFailure(null);
    try {
      await setBuiltinToolTeamState(tool.name, { enabled, acknowledge_risk: acknowledgeRisk });
      setSavedVersion((value) => value + 1);
      onChanged();
    } catch (error) {
      if (options.notice) setFailure({ name: tool.label, target: tool.name, error, retry: () => void save(tool, enabled, acknowledgeRisk) });
      else toast({ kind: "error", text: r("save_failed") });
    } finally {
      setBusy(null);
    }
  };

  const toggle = async (tool: ToolRow, enabled: boolean) => {
    const impact = await fetchDisableImpact("builtin_tool", tool.name).catch(() => null);
    if (enabled) {
      const risky = tool.risk === "external_write";
      const ok = await confirm({
        title: r("enable_title", { name: tool.label }),
        description: (
          <>
            <p>{r("enable_tool_effect")}</p>
            {risky ? (
              <ul className={styles.riskList}>
                <li>{r("enable_risk_irreversible")}</li>
                <li>{r("enable_risk_audit")}</li>
              </ul>
            ) : null}
            <ImpactBody impact={impact} effect="enable" />
          </>
        ),
        confirmLabel: r("enable"),
        tone: "primary",
      });
      if (!ok) return;
      await save(tool, true, risky);
      return;
    }
    const ok = await confirm({
      title: r("disable_title", { name: tool.label }),
      description: <ImpactBody impact={impact} />,
      confirmLabel: r("disable"),
      tone: "danger",
    });
    if (!ok) return;
    await save(tool, false, false);
  };

  return { busy, toggle, dialog, failure, clearFailure: () => setFailure(null), savedVersion };
}

/** A general built-in Plugin's Tools as one group on the Tools page. */
export interface ToolGroupSwitch {
  /** The built-in Plugin's name (the API id). */
  plugin: string;
  label: string;
  tools: ToolRow[];
  /** Skills the Plugin brings; they go with it when all its Tools are off. */
  skillCount: number;
}

/**
 * The Team switch of a built-in Plugin's group: every Tool of the group on or off in one save (IA P1 tech design §2.5).
 * Like a single Tool it asks first with who includes any of them; turning on a group with a Tool that writes externally
 * lists those risks, which the save acknowledges.
 */
export function useBuiltinGroupToggle(onChanged: () => void, options: SwitchFailureOptions = {}) {
  const r = useTranslations("sidebar.centers.resources");
  const tt = useTranslations("sidebar.centers.tools_table");
  const { confirm, dialog } = useConfirmDialog();
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<SwitchFailure | null>(null);

  const save = async (group: ToolGroupSwitch, enabled: boolean, acknowledgeRisk: boolean) => {
    setBusy(group.plugin);
    setFailure(null);
    try {
      await setBuiltinPluginToolStates(group.plugin, { enabled, acknowledge_risk: acknowledgeRisk });
      onChanged();
    } catch (error) {
      if (options.notice) setFailure({ name: group.label, target: group.plugin, error, retry: () => void save(group, enabled, acknowledgeRisk) });
      else toast({ kind: "error", text: r("save_failed") });
    } finally {
      setBusy(null);
    }
  };

  const toggle = async (group: ToolGroupSwitch, enabled: boolean) => {
    const impact = await fetchDisableImpact("builtin_plugin", group.plugin).catch(() => null);
    if (enabled) {
      const risky = group.tools.some((tool) => !tool.enabled && tool.risk === "external_write");
      const ok = await confirm({
        title: r("enable_title", { name: group.label }),
        description: (
          <>
            <p>{tt("group_enable_effect")}</p>
            {risky ? (
              <ul className={styles.riskList}>
                <li>{r("enable_risk_irreversible")}</li>
                <li>{r("enable_risk_audit")}</li>
              </ul>
            ) : null}
            <ImpactBody impact={impact} effect="enable" />
          </>
        ),
        confirmLabel: r("enable"),
        tone: "primary",
      });
      if (!ok) return;
      await save(group, true, risky);
      return;
    }
    const ok = await confirm({
      title: r("disable_title", { name: group.label }),
      description: (
        <>
          <p>
            {tt("group_disable_effect")}
            {group.skillCount ? ` ${tt("group_disable_skills")}` : null}
          </p>
          <ImpactBody impact={impact} reportsWarning={group.plugin === "reports-canvas"} />
        </>
      ),
      confirmLabel: r("disable"),
      tone: "danger",
    });
    if (!ok) return;
    await save(group, false, false);
  };

  return { busy, toggle, dialog, failure, clearFailure: () => setFailure(null) };
}

/**
 * Why a Team switch was not saved and what to do (S4 tech design 4.5): no permission, changed by someone else
 * (Refresh), the risk not acknowledged, or anything else (Retry, with the request ID in the diagnostics).
 */
export function SwitchFailureNotice({ failure, onRefresh }: { failure: SwitchFailure; onRefresh: () => void }) {
  const tt = useTranslations("sidebar.centers.tools_table");
  const error = failure.error as { status?: number; code?: string } | null;
  const status = typeof error?.status === "number" ? error.status : 0;
  const code = typeof error?.code === "string" ? error.code : "";
  const diagnostics = errorDiagnosticsFrom(failure.error);
  if (status === 403) return <ErrorNotice surface="settings" message={tt("switch_failed_forbidden", { name: failure.name })} diagnostics={diagnostics} />;
  if (code === "setting_changed_concurrently")
    return (
      <ErrorNotice
        surface="settings"
        message={tt("switch_failed_changed", { name: failure.name })}
        action={{ kind: "refresh", label: tt("switch_refresh") }}
        onAction={onRefresh}
        diagnostics={diagnostics}
      />
    );
  if (code === "risk_acknowledgement_required")
    return <ErrorNotice surface="settings" message={tt("switch_failed_risk", { name: failure.name })} diagnostics={diagnostics} />;
  return (
    <ErrorNotice
      surface="settings"
      message={tt("switch_failed_other", { name: failure.name })}
      action={{ kind: "retry", label: tt("switch_retry") }}
      onAction={failure.retry}
      diagnostics={diagnostics}
    />
  );
}

const LOCKED_REASONS = new Set(["approval_executor_unavailable", "risk_metadata_unknown", "mcp_feature_unlicensed"]);

/** Why a team connection's Tool cannot be added to Agents, in the Tools page's words (`resources.locked.*`). */
export function lockedReason(r: ReturnType<typeof useTranslations>, tool: { locked_reason?: string | null }): string {
  const code = tool.locked_reason ?? "";
  return LOCKED_REASONS.has(code) ? r(`locked.${code}`) : r("locked.other", { code: code || "unavailable" });
}

// Where the reason can be fixed; team setup links are for administrators, a person's own setup is for everyone.
const READINESS_LINKS: Record<string, { href: string; mine?: boolean }> = {
  search_not_configured: { href: "/team/settings/models/external/" },
  image_model_not_configured: { href: "/team/settings/models/external/" },
  tavily_not_configured: { href: TEAM_CONNECTIONS_PATH },
  google_connection_off: { href: TEAM_CONNECTIONS_PATH },
  email_service_not_configured: { href: "/team/settings/email-service/" },
  wecom_not_ready: { href: "/team/settings/integrations/wecom/" },
  google_not_connected: { href: MY_CONNECTIONS_PATH, mine: true },
  google_reauth_required: { href: MY_CONNECTIONS_PATH, mine: true },
};
const READINESS_REASONS = new Set([...Object.keys(READINESS_LINKS), "team_service_not_configured", "readiness_lookup_failed"]);

/**
 * Why a built-in Tool cannot run yet (a `readiness.*` message key) and, when this viewer can fix it, where;
 * null when it is ready or left out by the deployment.
 */
export function readinessFix(
  readiness: BuiltinToolState["readiness"] | undefined,
  admin: boolean,
): { reason: string; href?: string; actionKey?: "connect" | "set_up" } | null {
  if (!readiness || readiness.state === "ready" || readiness.state === "not_in_deployment") return null;
  const reason = readiness.reason && READINESS_REASONS.has(readiness.reason) ? readiness.reason : readiness.state === "unknown" ? "readiness_lookup_failed" : "team_service_not_configured";
  const link = READINESS_LINKS[reason];
  return link && (link.mine || admin) ? { reason, href: link.href, actionKey: link.mine ? "connect" : "set_up" } : { reason };
}

/** What a built-in Tool still needs before it can run, from the server's readiness; nothing when it is ready. */
export function ReadinessNote({ readiness, admin }: { readiness?: BuiltinToolState["readiness"]; admin: boolean }) {
  const r = useTranslations("sidebar.centers.resources.readiness");
  const fix = readinessFix(readiness, admin);
  if (!fix || !readiness) return null;
  return (
    <p className={styles.readiness}>
      {r(fix.reason as never)}
      {readiness.state === "needs_team_setup" && !admin ? ` ${r("ask_admin")}` : null}
      {fix.href ? (
        <>
          {" "}
          <CapabilityLink href={fix.href}>{r(fix.actionKey ?? "set_up")}</CapabilityLink>
        </>
      ) : null}
    </p>
  );
}

/**
 * The row tag for Tools that change external systems or delete and overwrite (warning) or whose risk is unverified
 * (neutral); nothing for the rest, which the drawer names (Tools management interaction design 3).
 */
export function RiskTag({ risk }: { risk: string | null | undefined }) {
  const r = useTranslations("sidebar.centers.resources");
  if (risk !== "external_write" && risk !== "destructive" && risk !== "unknown") return null;
  return (
    <Badge tone={risk === "unknown" ? "neutral" : "warning"} size="sm" className={styles.badge}>
      {r(`risk.${risk}`)}
    </Badge>
  );
}
