"use client";

/**
 * Built-in Tool pieces of the Tools page: its rows (Team state, or the declared Tools when that state cannot be
 * read), the Team switch of a Tool and of a built-in Plugin's group, readiness notes, risk tags and the details drawer.
 */
import { useState } from "react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { MY_CONNECTIONS_PATH, TEAM_CONNECTIONS_PATH } from "@/lib/connections-paths";
import { fetchDisableImpact, setBuiltinPluginToolStates, setBuiltinToolTeamState, type BuiltinToolState } from "@/lib/builtin-resources-api";
import type { Locale } from "@/lib/locale";
import { TOOL_DISPLAY_TABLE, toolDisplay, visibleBuiltinToolStates } from "@/lib/tool-display";
import { toast } from "@/lib/use-toast";
import { CapabilityLink } from "./capability-link";
import { ImpactBody, ImpactSection } from "./impact-body";
import styles from "./capability-center.module.css";

export type ToolRow = BuiltinToolState & { label: string; blurb: string };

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

/**
 * The Team switch of a built-in Tool. Both directions ask first and list the Agents and scheduled tasks that include
 * it: turning on says it becomes available to the team's Agents (a Tool that writes externally adds its risks to the
 * same confirmation, which the save acknowledges), turning off says who loses it.
 */
export function useBuiltinToolToggle(onChanged: () => void) {
  const r = useTranslations("sidebar.centers.resources");
  const { confirm, dialog } = useConfirmDialog();
  const [busy, setBusy] = useState<string | null>(null);

  const save = async (tool: BuiltinToolState, enabled: boolean, acknowledgeRisk: boolean) => {
    setBusy(tool.name);
    try {
      await setBuiltinToolTeamState(tool.name, { enabled, acknowledge_risk: acknowledgeRisk });
      onChanged();
    } catch {
      toast({ kind: "error", text: r("save_failed") });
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

  return { busy, toggle, dialog };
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
export function useBuiltinGroupToggle(onChanged: () => void) {
  const r = useTranslations("sidebar.centers.resources");
  const tt = useTranslations("sidebar.centers.tools_table");
  const { confirm, dialog } = useConfirmDialog();
  const [busy, setBusy] = useState<string | null>(null);

  const save = async (group: ToolGroupSwitch, enabled: boolean, acknowledgeRisk: boolean) => {
    setBusy(group.plugin);
    try {
      await setBuiltinPluginToolStates(group.plugin, { enabled, acknowledge_risk: acknowledgeRisk });
      onChanged();
    } catch {
      toast({ kind: "error", text: r("save_failed") });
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

  return { busy, toggle, dialog };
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

/** The warning tag for Tools that write externally, destroy content or have an unknown risk; nothing for the rest. */
export function RiskTag({ risk }: { risk: string | null | undefined }) {
  const r = useTranslations("sidebar.centers.resources");
  if (risk !== "external_write" && risk !== "destructive" && risk !== "unknown") return null;
  return (
    <Badge tone="warning" size="sm" className={styles.badge}>
      {r(`risk.${risk}`)}
    </Badge>
  );
}

/** Tool details: what it does, its risk, and for administrators the Team switch and who uses it. */
export function ToolDetails({
  tool,
  admin,
  busy,
  onToggle,
  onClose,
}: {
  tool: ToolRow;
  admin: boolean;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
  onClose: () => void;
}) {
  const r = useTranslations("sidebar.centers.resources");
  return (
    <Dialog title={tool.label} onClose={onClose} variant="drawer">
      <div className={styles.details}>
        <p>{tool.blurb}</p>
        {tool.agent_selectable === false ? <p className={styles.hint}>{r("helper_only_note")}</p> : null}
        {tool.risk === "external_write" || tool.risk === "destructive" ? (
          <p>
            <RiskTag risk={tool.risk} />
          </p>
        ) : null}
        {admin ? (
          <>
            <label className={styles.switchLabel}>
              <Switch checked={tool.enabled} busy={busy} aria-label={r("tool_switch", { name: tool.label })} onCheckedChange={onToggle} />
              <span>{tool.enabled ? r("enabled") : r("not_enabled")}</span>
            </label>
            <p className={styles.hint}>{r("tool_off_effect")}</p>
            <h3>{r("tool_usage")}</h3>
            <ImpactSection kind="builtin_tool" id={tool.name} />
          </>
        ) : (
          <small>{tool.enabled ? r("enabled") : r("team_off")}</small>
        )}
      </div>
    </Dialog>
  );
}
