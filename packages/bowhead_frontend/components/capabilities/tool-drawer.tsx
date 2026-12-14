"use client";

/**
 * The one details drawer of the Tools page, for built-in, system and team-connection Tools (Tools page S4 tech design
 * 4.3): 它做什么, 从哪来, 能不能用 and 调用时会怎样 for everyone; 谁在用 and 开关记录 (built-in) or 团队开关 (external)
 * for owners and administrators. A built-in Tool's Team switch sits in the drawer head. Tools of the viewer's own
 * connections (S5) get the first four sections only, with their connection's account and state.
 */
import { useEffect, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";

import { AppLink } from "@/components/ui/button-link";
import { Dialog } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { fetchBuiltinToolLastChange, type BuiltinToolChange } from "@/lib/builtin-resources-api";
import type { DiscoveryTool } from "@/lib/capability-catalog-api";
import type { ConnectionAction } from "@/lib/connections-paths";
import type { PersonalMcpConnection, PersonalMcpTool } from "@/lib/personal-mcp-api";
import { formatShortDateTime } from "@/lib/locale";
import { ImpactSection } from "./impact-body";
import { ReadinessNote, lockedReason, type ToolRow, type ToolState } from "./tool-state-list";
import styles from "./capability-center.module.css";

/** The row the drawer describes. */
export interface DrawerTool {
  kind: "builtin" | "system" | "external" | "personal";
  name: string;
  description: string;
  risk: string;
  state: ToolState;
  builtin?: ToolRow;
  external?: DiscoveryTool;
  /** A Tool the viewer selected on one of their own connections. */
  personal?: { tool: PersonalMcpTool; connection: PersonalMcpConnection };
  /** The stable ref a usage read and a link name the Tool by. */
  ref: string;
}

/** Where the Tool comes from, as the table groups it. */
export interface DrawerOrigin {
  /** The group title, shown as the eyebrow ("报告与画布 · 内置插件", "团队连接 · pet"). */
  title: string;
  /** A built-in Plugin's name; null for 其他 and for external and system Tools. */
  plugin: string | null;
  /** The other Tools of the same built-in group, by name. */
  siblings: string[];
  /** A team connection's name and id. */
  connection?: { name: string; id?: string };
  /** The localized name of the Team Plugin that added this copy of a connection's Tool. */
  addedBy?: string;
  /** One of the viewer's own connections, with its place on 我的连接 and the address that asks to sign in again. */
  own?: { name: string; manageHref: string; signInHref: string };
}

/** Why one of the viewer's own connections cannot serve calls; null when it can. */
export type PersonalAttention = "sign_in_ended" | "sign_in_unfinished" | "credentials" | "unreachable";

export function personalAttention(connection: Pick<PersonalMcpConnection, "status" | "auth_type">): PersonalAttention | null {
  const signedIn = connection.auth_type === "oauth";
  if (connection.status === "authorizing") return "sign_in_unfinished";
  if (connection.status === "needs_reauth") return signedIn ? "sign_in_ended" : "credentials";
  if (connection.status === "unreachable") return "unreachable";
  return null;
}

const SIBLINGS_SHOWN = 5;

export function ToolDrawer({
  tool,
  origin,
  admin,
  canSwitch,
  usageReadable,
  busy,
  failure,
  savedVersion,
  onToggle,
  onClose,
  pluginLabel,
  connectionHref,
}: {
  tool: DrawerTool;
  origin: DrawerOrigin;
  /** Owners and team administrators: 谁在用, the switch, its record and team links. */
  admin: boolean;
  /** The Team state could be read, so the switch can be shown. */
  canSwitch: boolean;
  /** The usage read worked, so 谁在用 can be listed. */
  usageReadable: boolean;
  busy: boolean;
  /** A failed save of this drawer's switch. */
  failure?: ReactNode;
  /** Changes after each saved switch, so the record reloads. */
  savedVersion: number;
  onToggle: (enabled: boolean) => void;
  onClose: () => void;
  pluginLabel: (name: string) => string;
  connectionHref: (connectionId: string, action?: ConnectionAction) => string;
}) {
  const tt = useTranslations("sidebar.centers.tools_table");
  const d = useTranslations("sidebar.centers.tools_table.drawer");
  const r = useTranslations("sidebar.centers.resources");
  const builtin = tool.builtin;
  const external = tool.external;
  const personal = tool.personal;
  const connectionId = origin.connection?.id;
  const connectionLink = (action?: ConnectionAction): string | null => (admin && connectionId ? connectionHref(connectionId, action) : null);

  return (
    <Dialog title={tool.name} eyebrow={origin.title} onClose={onClose} variant="drawer" width={520}>
      <div className={styles.details}>
        {builtin && admin && canSwitch ? (
          <div className={styles.drawerHead}>
            <label className={styles.switchLabel}>
              <Switch checked={builtin.enabled} busy={busy} aria-label={r("tool_switch", { name: tool.name })} onCheckedChange={onToggle} />
              <span>{d("team_switch_label")}</span>
            </label>
          </div>
        ) : null}
        {failure}

        <section aria-labelledby="tool-drawer-what" className={styles.drawerSection}>
          <h3 id="tool-drawer-what">{d("section_what")}</h3>
          {personal?.tool.description_hidden ? (
            // The filter hid the service's text; the row already words that in the interface language.
            <p className={styles.hint}>{tool.description}</p>
          ) : personal ? (
            <>
              <blockquote className={styles.serviceText}>{tool.description}</blockquote>
              <span className={styles.hint}>{d("service_text")}</span>
            </>
          ) : external ? (
            <>
              <blockquote className={styles.serviceText}>{tool.description}</blockquote>
              <span className={styles.hint}>{external.description_edited ? d("edited_text") : d("service_text")}</span>
              <ExternalOperation tool={tool} />
            </>
          ) : (
            <p>{tool.description}</p>
          )}
        </section>

        <section aria-labelledby="tool-drawer-from" className={styles.drawerSection}>
          <h3 id="tool-drawer-from">{d("section_from")}</h3>
          {tool.kind === "system" ? (
            <p>{d("from_system")}</p>
          ) : personal && origin.own ? (
            <>
              <p>
                {d("from_personal", { connection: origin.own.name })} <AppLink href={origin.own.manageHref}>{d("manage_own")}</AppLink>
              </p>
              <p>{ownAccountText(d, personal.connection)}</p>
            </>
          ) : external ? (
            <>
              <p>
                {d("from_connection", { connection: origin.connection?.name ?? "" })}
                {connectionLink() ? (
                  <>
                    {" "}
                    <AppLink href={connectionLink() as string}>{tt("open_connection", { connection: origin.connection?.name ?? "" })}</AppLink>
                  </>
                ) : null}
              </p>
              {external.connection ? <p>{accountText(d, external.connection)}</p> : null}
              {origin.addedBy ? <p>{d("from_plugin_copy", { plugin: origin.addedBy })}</p> : null}
            </>
          ) : (
            <>
              <p>{origin.plugin ? d("from_plugin", { plugin: origin.plugin }) : d("from_other")}</p>
              {origin.plugin && origin.siblings.length ? <p className={styles.hint}>{d("from_siblings", { names: siblingNames(d, origin.siblings) })}</p> : null}
            </>
          )}
        </section>

        <section aria-labelledby="tool-drawer-can-use" className={styles.drawerSection}>
          <h3 id="tool-drawer-can-use">{d("section_can_use")}</h3>
          {personal && origin.own ? (
            <PersonalStateReason connection={personal.connection} own={origin.own} />
          ) : (
            <StateReason tool={tool} admin={admin} connectionLink={connectionLink} />
          )}
        </section>

        <section aria-labelledby="tool-drawer-call" className={styles.drawerSection}>
          <h3 id="tool-drawer-call">{d("section_call")}</h3>
          <p>
            {d("category", { category: tt(`risk_${riskKey(tool.risk)}` as never) })}
          </p>
          <p>{effectText(d, tool)}</p>
          {personal ? (
            personal.tool.risk === "unknown" ? <p className={styles.hint}>{d("set_by_personal")}</p> : null
          ) : (
            <p className={styles.hint}>{d(`set_by_${setBy(tool)}` as never)}</p>
          )}
          {/* A locked or reconfirm state already offers it with its reason. */}
          {external?.category_confirmable && tool.state !== "locked" && tool.state !== "reconfirm" && connectionLink("category") ? (
            <p>
              <AppLink href={connectionLink("category") as string}>{d("confirm_categories")}</AppLink>
            </p>
          ) : null}
        </section>

        {admin && usageReadable && (builtin || external) ? (
          <section aria-labelledby="tool-drawer-usage" className={styles.drawerSection}>
            <h3 id="tool-drawer-usage">{d("section_usage")}</h3>
            <ImpactSection kind={builtin ? "builtin_tool" : "external_tool"} id={tool.ref} pluginLabel={pluginLabel} />
          </section>
        ) : null}

        {admin && builtin && canSwitch ? (
          <section aria-labelledby="tool-drawer-record" className={styles.drawerSection}>
            <h3 id="tool-drawer-record">{d("section_switch_log")}</h3>
            <LastChange name={builtin.name} savedVersion={savedVersion} />
          </section>
        ) : null}
        {admin && external && connectionId ? (
          <section aria-labelledby="tool-drawer-switch" className={styles.drawerSection}>
            <h3 id="tool-drawer-switch">{d("section_team_switch")}</h3>
            <p>{d("external_switch_note")}</p>
            <p>
              <AppLink href={connectionHref(connectionId, "tools")}>{d("choose_tools")}</AppLink>
            </p>
          </section>
        ) : null}
      </div>
    </Dialog>
  );
}

type DrawerT = ReturnType<typeof useTranslations>;

const RISK_KEYS = new Set(["read", "compute", "artifact_write", "external_write", "destructive", "unknown"]);
function riskKey(risk: string): string {
  return RISK_KEYS.has(risk) ? risk : "unknown";
}

function siblingNames(d: DrawerT, names: string[]): string {
  const shown = names.slice(0, SIBLINGS_SHOWN).join(d("list_separator"));
  return names.length > SIBLINGS_SHOWN ? d("siblings_more", { names: shown, total: names.length, more: names.length - SIBLINGS_SHOWN }) : shown;
}

/** Whose account calls through one of the viewer's own connections use. */
function ownAccountText(d: DrawerT, connection: PersonalMcpConnection): string {
  if (connection.auth_type === "oauth") return connection.provider_host ? d("account_own_oauth", { host: connection.provider_host }) : d("account_own_oauth_any");
  if (connection.auth_type === "api_key" || connection.auth_type === "bearer") return d("account_own_key");
  return d("account_none");
}

/** 能不能用 for an own connection's Tool: how the owner's Agents get it, or what the connection needs. */
function PersonalStateReason({ connection, own }: { connection: PersonalMcpConnection; own: NonNullable<DrawerOrigin["own"]> }) {
  const d = useTranslations("sidebar.centers.tools_table.drawer");
  const attention = personalAttention(connection);
  if (!attention) return <p>{d("reason_personal_ready")}</p>;
  const signIn = attention === "sign_in_ended" || attention === "sign_in_unfinished";
  return (
    <p>
      {d(`reason_personal_${attention}`)} <AppLink href={signIn ? own.signInHref : own.manageHref}>{signIn ? d("sign_in") : d("open_my_connections")}</AppLink>
    </p>
  );
}

function accountText(d: DrawerT, connection: NonNullable<DiscoveryTool["connection"]>): string {
  if (connection.account === "none") return d("account_none");
  if (connection.account === "credential") return d("account_credential");
  return connection.workspace_name ? d("account_oauth_workspace", { workspace: connection.workspace_name }) : d("account_oauth");
}

/** 原始名称 when the service's name differs from the row name; 对应操作 for an OpenAPI operation. */
function ExternalOperation({ tool }: { tool: DrawerTool }) {
  const d = useTranslations("sidebar.centers.tools_table.drawer");
  const external = tool.external;
  if (!external) return null;
  const original = external.operation_id && external.operation_id !== tool.name ? external.operation_id : null;
  const operation = external.method ? [external.method, external.path].filter(Boolean).join(" ") : null;
  if (!original && !operation) return null;
  return (
    <p className={styles.hint}>
      {original ? (
        <span>
          {d("original_name")} <code className={styles.mono}>{original}</code>
        </span>
      ) : null}
      {original && operation ? " · " : null}
      {operation ? (
        <span>
          {d("operation")} <code className={styles.mono}>{operation}</code>
        </span>
      ) : null}
    </p>
  );
}

/** Who set the category, as a `set_by_*` key. */
function setBy(tool: DrawerTool): string {
  if (!tool.external) return "native_registry";
  return tool.external.risk_source ?? "unknown_default";
}

/** What a call does, from the category and whether it waits for the requester. */
function effectText(d: DrawerT, tool: DrawerTool): string {
  const risk = riskKey(tool.risk);
  // Every call to an own connection's Tool asks its owner, except a Tool stored as read-only.
  if (tool.personal) return tool.personal.tool.risk === "read" ? d("effect_read") : d("effect_personal_confirm");
  const confirms = tool.builtin ? Boolean(tool.builtin.requester_confirms) : Boolean(tool.external?.requester_confirms);
  if ((risk === "external_write" || risk === "destructive") && confirms) return d(`effect_${risk}_confirm` as never);
  return d(`effect_${risk}` as never);
}

/** 能不能用: the row's state, its reason and the next step, for administrators or members (S4 tech design 4.4). */
function StateReason({ tool, admin, connectionLink }: { tool: DrawerTool; admin: boolean; connectionLink: (action?: ConnectionAction) => string | null }) {
  const d = useTranslations("sidebar.centers.tools_table.drawer");
  const r = useTranslations("sidebar.centers.resources");
  const tt = useTranslations("sidebar.centers.tools_table");
  const external = tool.external;
  const link = (href: string | null, label: string): ReactNode =>
    href ? (
      <>
        {" "}
        <AppLink href={href}>{label}</AppLink>
      </>
    ) : null;
  switch (tool.state) {
    case "always_on":
      return <p>{d("reason_always_on")}</p>;
    case "needs_setup":
      return <ReadinessNote readiness={tool.builtin?.readiness} admin={admin} />;
    case "team_off":
      return <p>{admin ? d("reason_team_off_admin") : d("reason_team_off_member")}</p>;
    case "helper_only":
      return <p>{r("helper_only_note")}</p>;
    case "confirm_each_call":
      return <p>{admin ? d("reason_confirm_admin") : d("reason_confirm_member")}</p>;
    case "connection":
      return (
        <p>
          {admin ? d("reason_connection_admin") : d("reason_connection_member")}
          {link(connectionLink(), d("open_connection"))}
        </p>
      );
    case "reconfirm":
      return (
        <p>
          {d("reason_reconfirm", { category: tt(`risk_${riskKey(tool.risk)}` as never) })}{" "}
          {admin ? link(connectionLink("category"), d("confirm_categories")) : d("reason_reconfirm_member")}
        </p>
      );
    case "locked": {
      const code = external?.locked_reason ?? "";
      if (code === "approval_executor_unavailable") return <p>{d("reason_locked_executor")}</p>;
      if (code === "mcp_feature_unlicensed") return <p>{d("reason_locked_unlicensed")}</p>;
      if (code === "risk_metadata_unknown") {
        if (!external?.category_confirmable) return <p>{d("reason_locked_unknown_fixed")}</p>;
        const reason = external.category_needs_reconfirmation ? d("reason_locked_unknown_reconfirm") : d("reason_locked_unknown_confirm");
        return (
          <p>
            {reason} {admin ? link(connectionLink("category"), d("confirm_categories")) : d("reason_locked_unknown_member")}
          </p>
        );
      }
      return <p>{external ? lockedReason(r, external) : d("reason_ready")}</p>;
    }
    default:
      return <p>{d("reason_ready")}</p>;
  }
}

/** The newest recorded change of a built-in Tool's Team switch. */
function LastChange({ name, savedVersion }: { name: string; savedVersion: number }) {
  const d = useTranslations("sidebar.centers.tools_table.drawer");
  const locale = useLocale();
  const [change, setChange] = useState<BuiltinToolChange | null | undefined | "failed">(undefined);
  useEffect(() => {
    let cancelled = false;
    setChange(undefined);
    void fetchBuiltinToolLastChange(name)
      .then((value) => {
        if (!cancelled) setChange(value);
      })
      .catch(() => {
        if (!cancelled) setChange("failed");
      });
    return () => {
      cancelled = true;
    };
  }, [name, savedVersion]);
  if (change === undefined) return <p className={styles.hint}>{d("last_change_loading")}</p>;
  if (change === "failed") return <p className={styles.hint}>{d("last_change_failed")}</p>;
  if (change === null) return <p>{d("last_change_none")}</p>;
  const time = formatShortDateTime(change.at, locale);
  const key = `last_change_${change.enabled ? "on" : "off"}${change.actor_name ? "" : "_unknown"}` as const;
  return <p>{d(key, { name: change.actor_name ?? "", time })}</p>;
}
