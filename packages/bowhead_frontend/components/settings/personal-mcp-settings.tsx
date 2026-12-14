"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  personalMcpApi,
  type PersonalMcpConnection,
  type PersonalMcpAgent,
} from "@/lib/personal-mcp-api";
import { Dialog, DialogShell } from "@/components/ui/dialog";
import { useDirtyCloseGuard } from "@/components/ui/use-dirty-close";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { SourceKindBadge, SourceRow, SourceStatusToggle } from "@/components/settings/tools/source-row";
import { SourceToolSelectionDialog, type ToolSelectionBackend } from "@/components/settings/tools/source-tool-selection-dialog";
import { ChevronDown } from "@/components/icons";
import { appPath } from "@/lib/base-path";
import { myConnectionLanding } from "@/lib/connections-paths";
import { withoutNextRouterHistoryMarkers } from "@/lib/url-session-nav";
import { formatDateTime } from "@/lib/locale";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { codedErrorMessage } from "@/lib/user-facing-error";
import { toolDescriptionText } from "@/lib/tool-labels";
import { CreateToolCard } from "@/components/canvas/sections/create-tool-card";
import { personalCreateToolBackend } from "@/lib/create-tool-backend";
import { useConnectorPresets } from "@/lib/use-connector-presets";

type PersonalMcpTab = "connections" | "agents" | "history";
type SlackNotice =
  | "connected"
  | "authorizationDenied"
  | "authorizationFailed"
  | "sessionExpired"
  | "connectionUnavailable"
  | "oauthExchangeFailed"
  | "toolDiscoveryFailed"
  | "failed";

type OAuthNotice =
  | "signedIn"
  | "signedInAgain"
  | "authorizationDenied"
  | "sessionExpired"
  | "oauthExchangeFailed"
  | "toolDiscoveryFailed"
  | "connectionUnavailable"
  | "unavailable"
  | "failed";

const OAUTH_FAILURE_NOTICES: Record<string, OAuthNotice> = {
  authorization_denied: "authorizationDenied",
  session_expired: "sessionExpired",
  oauth_exchange_failed: "oauthExchangeFailed",
  tool_discovery_failed: "toolDiscoveryFailed",
  connection_unavailable: "connectionUnavailable",
  unavailable: "unavailable",
};

/** The return from a service's sign-in page (`/personal-mcp/oauth/callback`). */
function oauthNoticeFromQuery(result: string | null, reason: string | null): OAuthNotice | null {
  if (result === "connected") return reason === "signed_in_again" ? "signedInAgain" : "signedIn";
  if (result !== "failed") return null;
  return OAUTH_FAILURE_NOTICES[reason ?? ""] ?? "failed";
}

/** Coded personal MCP errors carry catalog copy; anything else keeps the generic message. */
function personalMcpError(cause: unknown, fallback: string): string {
  return codedErrorMessage(cause, fallback, ["personal_mcp_"]);
}

/** Notices that name the service or the connection the member just signed in to. */
const OAUTH_NOTICES_NAMING_CONNECTION = new Set<OAuthNotice>([
  "authorizationDenied",
  "oauthExchangeFailed",
  "toolDiscoveryFailed",
]);

function OAuthReturnNotice({
  notice,
  connection,
  loaded,
}: {
  notice: OAuthNotice;
  connection: PersonalMcpConnection | undefined;
  loaded: boolean;
}) {
  const t = useTranslations("personalMcp");
  const namesConnection = OAUTH_NOTICES_NAMING_CONNECTION.has(notice);
  if (namesConnection && !loaded) return null;
  // The connection may be gone by now; say what happened without naming it.
  const shown: OAuthNotice = namesConnection && !connection ? "failed" : notice;
  return (
    <p role={shown === "signedIn" || shown === "signedInAgain" ? "status" : "alert"}>
      {t(`oauthNotice.${shown}`, { host: connection?.provider_host ?? "", name: connection?.name ?? "" })}
    </p>
  );
}

function slackNoticeFromQuery(result: string | null, reason: string | null): SlackNotice | null {
  if (result === "connected") return "connected";
  if (result !== "failed") return null;
  if (reason === "authorization_denied") return "authorizationDenied";
  if (reason === "authorization_failed") return "authorizationFailed";
  if (reason === "session_expired") return "sessionExpired";
  if (reason === "connection_unavailable") return "connectionUnavailable";
  if (reason === "oauth_exchange_failed") return "oauthExchangeFailed";
  if (reason === "tool_discovery_failed") return "toolDiscoveryFailed";
  return "failed";
}

export function PersonalMcpSettings() {
  const t = useTranslations("personalMcp");
  const [tab, setTab] = useState<PersonalMcpTab>("connections");
  const [connections, setConnections] = useState<PersonalMcpConnection[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [slackConnectable, setSlackConnectable] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  // Adding uses the same wizard as the team 「添加连接」; the form below only edits a saved connection.
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardDirty, setWizardDirty] = useState(false);
  const closeWizard = useCallback(() => {
    setWizardOpen(false);
    setWizardDirty(false);
  }, []);
  const { requestClose: requestCloseWizard, guardDialog: wizardGuardDialog } = useDirtyCloseGuard(wizardDirty, closeWizard);
  const presets = useConnectorPresets(wizardOpen, personalCreateToolBackend.listPresets);
  const [editing, setEditing] = useState<PersonalMcpConnection | null>(null);
  const [name, setName] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const [authType, setAuthType] =
    useState<PersonalMcpConnection["auth_type"]>("none");
  const [value, setValue] = useState("");
  const [header, setHeader] = useState("X-API-Key");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formMessage, setFormMessage] = useState<{ text: string; tone: "info" | "error" } | null>(null);
  const [notice, setNotice] = useState("");
  const [slackNotice, setSlackNotice] = useState<SlackNotice | null>(null);
  const [oauthNotice, setOauthNotice] = useState<OAuthNotice | null>(null);
  const [oauthNoticeConnection, setOauthNoticeConnection] = useState<string | null>(null);
  const [connectionsLoaded, setConnectionsLoaded] = useState(false);
  const [changes, setChanges] = useState<Record<string, string[]> | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<PersonalMcpConnection | null>(null);
  // A link from the Tools page names one connection, and may ask to sign in again (Tools page S5).
  const landingDone = useRef(false);
  const [landed, setLanded] = useState<string | null>(null);
  const [missingConnection, setMissingConnection] = useState(false);
  const load = useCallback(async () => {
    const data = await personalMcpApi<{ connections: PersonalMcpConnection[] }>(
      "",
    );
    setConnections(data.connections);
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const nextNotice = slackNoticeFromQuery(params.get("slack"), params.get("slack_reason"));
    const nextOAuthNotice = oauthNoticeFromQuery(params.get("mcp_oauth"), params.get("mcp_oauth_reason"));
    if (!nextNotice && !nextOAuthNotice) return;
    setSlackNotice(nextNotice);
    setOauthNotice(nextOAuthNotice);
    setOauthNoticeConnection(params.get("connection"));
    const url = new URL(window.location.href);
    for (const key of ["slack", "slack_reason", "mcp_oauth", "mcp_oauth_reason", "connection"]) {
      url.searchParams.delete(key);
    }
    window.history.replaceState({}, "", url.toString());
  }, []);
  useEffect(() => {
    let active = true;
    void personalMcpApi<{ enabled: boolean; slack_connectable?: boolean }>("/capabilities")
      .then((capability) => {
        if (!active || !capability.enabled) return null;
        setEnabled(true);
        setSlackConnectable(Boolean(capability.slack_connectable));
        return personalMcpApi<{ connections: PersonalMcpConnection[] }>("");
      })
      .then((data) => {
        if (active && data) {
          setConnections(data.connections);
          setConnectionsLoaded(true);
        }
      })
      .catch(() => {
        if (active) setError(t("error"));
      });
    return () => {
      active = false;
    };
  }, [t]);
  useEffect(() => {
    if (landingDone.current || !connectionsLoaded) return;
    landingDone.current = true;
    // Read the address once the list is in: an in-app link renders this page before the address changes. The
    // OAuth return also carries `connection` and is handled above.
    const params = new URLSearchParams(window.location.search);
    if (params.has("mcp_oauth") || params.has("slack")) return;
    const landing = myConnectionLanding(window.location.search);
    if (!landing.connectionId) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("connection");
    url.searchParams.delete("action");
    window.history.replaceState(withoutNextRouterHistoryMarkers(window.history.state), "", url);
    const connection = connections.find((item) => item.id === landing.connectionId);
    if (!connection) {
      setMissingConnection(true);
      return;
    }
    setTab("connections");
    setLanded(connection.id);
    window.requestAnimationFrame(() => {
      const row = document.getElementById(personalConnectionAnchor(connection.id));
      row?.scrollIntoView?.({ block: "center" });
      // Signing in leaves for the service's page, so it waits for the person's click on the focused button.
      if (landing.action === "signin") row?.querySelector<HTMLButtonElement>("[data-sign-in]")?.focus();
    });
  }, [connections, connectionsLoaded]);
  async function act(action: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      await action();
      await load();
      return true;
    } catch (cause) {
      setError(personalMcpError(cause, t("error")));
      return false;
    } finally {
      setBusy(false);
    }
  }
  function resetForm() {
    setFormOpen(false);
    setEditing(null);
    setValue("");
    setName("");
    setEndpoint("");
    setAuthType("none");
    setHeader("X-API-Key");
    setFormMessage(null);
  }
  function closeForm() {
    if (!busy) resetForm();
  }
  function addConnection() {
    if (busy) return;
    setWizardOpen(true);
  }
  function connectSlack() {
    if (busy) return;
    setBusy(true);
    setError(null);
    void personalMcpApi<{ authorize_url: string }>("/slack/connect", "POST")
      .then(({ authorize_url }) => window.location.assign(authorize_url))
      .catch(() => {
        setBusy(false);
        setError(t("error"));
      });
  }
  /** Sign in again, or finish signing in, for a saved connection (a new one signs in from the wizard). */
  function startSignIn(body: { connection_id: string; version: number }) {
    if (busy) return;
    setBusy(true);
    setError(null);
    void personalMcpApi<{ authorize_url: string }>("/oauth/authorize", "POST", body)
      .then(({ authorize_url }) => window.location.assign(authorize_url))
      .catch((cause) => {
        setBusy(false);
        setError(personalMcpError(cause, t("error")));
      });
  }
  async function submitConnection() {
    if (!editing) return;
    setBusy(true);
    setError(null);
    setFormMessage(null);
    setNotice("");
    try {
      const discovered = await personalMcpApi<{
        changes: Record<string, string[]>;
      }>(`/${editing.id}`, "PUT", {
        name,
        endpoint,
        auth_type: authType,
        ...(value && authType !== "oauth" ? { value } : {}),
        // Sent with or without a new key: a header-only change keeps the saved key.
        ...(authType === "api_key" ? { header } : {}),
        version: editing.version,
      });
      setChanges(discovered.changes);
      setNotice(t("discovered"));
      resetForm();
      await load();
    } catch (cause) {
      setFormMessage({ text: personalMcpError(cause, t("error")), tone: "error" });
    } finally {
      setBusy(false);
    }
  }
  function edit(connection: PersonalMcpConnection) {
    setEditing(connection);
    setName(connection.name);
    setEndpoint(connection.endpoint);
    setAuthType(connection.auth_type);
    setValue("");
    setHeader(connection.api_key_header ?? "X-API-Key");
    setFormMessage(null);
    setFormOpen(true);
  }
  function refresh(connection: PersonalMcpConnection) {
    void act(async () => {
      const discovered = await personalMcpApi<{
        changes: Record<string, string[]>;
      }>(`/${connection.id}`, "PUT", {
        name: connection.name,
        endpoint: connection.endpoint,
        auth_type: connection.auth_type,
        version: connection.version,
      });
      setChanges(discovered.changes);
      setNotice(t("discovered"));
    });
  }
  if (!enabled) return error ? <p role="alert">{error}</p> : null;
  const hasConnections = connections.length > 0;
  const selectedCount = connections.reduce((sum, connection) => sum + connection.tools.filter((tool) => tool.selected).length, 0);
  const tabs: Array<[PersonalMcpTab, string]> = [
    ["connections", t("title")],
    ["agents", t("agentBindings")],
    ["history", t("history")],
  ];
  return (
    <section className="personal-mcp-panel">
      <Tabs value={tab} onValueChange={setTab} idBase="personal-mcp">
      <TabList appearance="underline" className="personal-mcp-tabs">
        {tabs.map(([id, label]) => (
          <Tab key={id} value={id} className={tab === id ? "is-active" : undefined}>
            {label}
          </Tab>
        ))}
      </TabList>
      <TabPanel value="connections" className="personal-mcp-tab-panel">
          {/* The same row, ⋯ menu and Choose Tools dialog as the 团队连接 tab. */}
          <div className="personal-mcp-toolbar">
            <p className="personal-mcp-toolbar-summary">
              {connectionsLoaded ? t("connectionsSummary", { count: connections.length, selected: selectedCount }) : null}
            </p>
            <div className="personal-mcp-toolbar-actions">
              {slackConnectable ? (
                <Button size="sm" onClick={connectSlack} disabled={busy}>
                  {t("connectSlack")}
                </Button>
              ) : null}
              <Button size="sm" variant="primary" onClick={addConnection} disabled={busy}>
                <span aria-hidden="true">+</span> {t("addConnection")}
              </Button>
            </div>
          </div>
          <p className="personal-mcp-risk-line" role="note">
            {t("riskLine")}
          </p>
          {error ? <p role="alert">{error}</p> : null}
          {oauthNotice ? (
            <OAuthReturnNotice
              notice={oauthNotice}
              connection={connections.find((item) => item.id === oauthNoticeConnection)}
              loaded={connectionsLoaded}
            />
          ) : null}
          {slackNotice ? (
            <p role={slackNotice === "connected" ? "status" : "alert"}>
              {t(`slackNotice.${slackNotice}`)}
            </p>
          ) : null}
          {notice ? <p role="status">{notice}</p> : null}
          {missingConnection ? (
            <Banner tone="warning" onDismiss={() => setMissingConnection(false)} data-testid="personal-connection-missing">
              {t("linkedConnectionMissing")}
            </Banner>
          ) : null}
          {changes ? (
            <ul>
              {["added", "removed", "changed"].map((kind) => (
                <li key={kind}>
                  {t(kind)}: {(changes[kind] ?? []).join(", ") || t("noToolChanges")}
                </li>
              ))}
            </ul>
          ) : null}
          {!connectionsLoaded ? (
            <LoadingSkeleton rows={2} />
          ) : hasConnections ? (
            <div className="legacy-ai-ds-list ai-card-list personal-mcp-connection-stack" aria-label={t("savedConnections")} role="list">
              {connections.map((connection) => (
                <div role="listitem" key={`${connection.id}:${connection.version}`}>
                  <PersonalConnectionRow
                    connection={connection}
                    landed={landed === connection.id}
                    busy={busy}
                    expanded={expanded === connection.id}
                    onToggleExpand={() => setExpanded((current) => (current === connection.id ? null : connection.id))}
                    onSignIn={() => startSignIn({ connection_id: connection.id, version: connection.version })}
                    onEdit={() => edit(connection)}
                    onRefresh={() => refresh(connection)}
                    onChooseTools={() => setChoosing(connection)}
                    onSave={(status, selected) =>
                      act(() =>
                        personalMcpApi(`/${connection.id}`, "PATCH", {
                          version: connection.version,
                          status,
                          selected_tool_ids: selected,
                        }),
                      )
                    }
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="personal-mcp-connections-empty">
              <p>{t("noConnections")}</p>
            </div>
          )}
          {choosing ? (
            <SourceToolSelectionDialog
              source={{ id: choosing.id, name: choosing.name, base_url: choosing.endpoint }}
              title={t("chooseToolsTitle", { name: choosing.name })}
              lead={t("chooseToolsLead")}
              categories={choosing.tools.some((tool) => tool.risk !== "unknown")}
              backend={personalToolSelection(choosing, t("unavailable"), (selected) =>
                personalMcpApi(`/${choosing.id}`, "PATCH", {
                  version: choosing.version,
                  status: choosing.status === "disabled" ? "disabled" : "ready",
                  selected_tool_ids: selected,
                }),
              )}
              onClose={() => setChoosing(null)}
              onSaved={() => {
                setChoosing(null);
                void load().catch(() => setError(t("error")));
              }}
            />
          ) : null}
          {wizardOpen ? (
            <DialogShell
              onClose={requestCloseWizard}
              label={t("addConnection")}
              mount="inline"
              backdropClassName="legacy-tools-create-backdrop"
              panelClassName="legacy-tools-create-panel"
            >
              <CreateToolCard
                backend={personalCreateToolBackend}
                presets={presets}
                manageStepFocus
                onClose={requestCloseWizard}
                onDirtyChange={setWizardDirty}
                // The success step stays open: it says whether the chosen Tools were saved.
                onCreated={() => void load().catch(() => setError(t("error")))}
              />
              {wizardGuardDialog}
            </DialogShell>
          ) : null}
          {formOpen && editing ? (
            <Dialog title={t("editConnection")} onClose={closeForm} busy={busy}>
              <form
                className="personal-mcp-dialog-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submitConnection();
                }}
              >
                <p className="personal-mcp-dialog-hint">
                  {authType === "oauth" ? t("signInHint") : t("connectionFormHint")}
                </p>
                {formMessage ? (
                  <p role={formMessage.tone === "error" ? "alert" : "status"} className={`personal-mcp-dialog-message is-${formMessage.tone}`}>
                    {formMessage.text}
                  </p>
                ) : null}
                <fieldset disabled={busy} className="personal-mcp-form-fields">
                  <label>
                    {t("name")}
                    <input
                      required
                      name="connectionName"
                      autoComplete="off"
                      maxLength={40}
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                    />
                  </label>
                  <label>
                    {t("endpoint")}
                    <input
                      required
                      type="url"
                      name="endpoint"
                      autoComplete="off"
                      spellCheck={false}
                      value={endpoint}
                      // A signed-in connection keeps its address; another address is a new connection.
                      readOnly={editing.auth_type === "oauth"}
                      aria-describedby={editing.auth_type === "oauth" ? "personal-mcp-address-locked" : undefined}
                      onChange={(event) => setEndpoint(event.target.value)}
                    />
                    {editing.auth_type === "oauth" ? (
                      <small id="personal-mcp-address-locked">{t("addressLocked")}</small>
                    ) : null}
                  </label>
                  <label>
                    {t("auth")}
                    <select
                      name="authType"
                      value={authType}
                      disabled={editing.auth_type === "oauth"}
                      onChange={(event) => {
                        setAuthType(event.target.value as typeof authType);
                        setFormMessage(null);
                      }}
                    >
                      <option value="none">{t("none")}</option>
                      <option value="bearer">Bearer Token</option>
                      <option value="api_key">API Key</option>
                      {/* Signing in is chosen when adding; here it only shows a signed-in connection's method. */}
                      {editing.auth_type === "oauth" ? <option value="oauth">{t("authSignIn")}</option> : null}
                    </select>
                  </label>
                  {authType === "api_key" ? (
                    <label>
                      {t("header")}
                      <input
                        name="credentialHeader"
                        required
                        autoComplete="off"
                        spellCheck={false}
                        value={header}
                        onChange={(event) => setHeader(event.target.value)}
                      />
                    </label>
                  ) : null}
                  {authType !== "none" && authType !== "oauth" ? (
                    <label>
                      {t("credential")}
                      <input
                        type="password"
                        name="credential"
                        autoComplete="new-password"
                        required={authType !== editing.auth_type}
                        value={value}
                        onChange={(event) => setValue(event.target.value)}
                        placeholder={
                          authType === editing.auth_type
                            ? t("keepCredential")
                            : ""
                        }
                      />
                    </label>
                  ) : null}
                  <div className="personal-mcp-dialog-actions">
                    <button type="button" onClick={closeForm} disabled={busy}>
                      {t("cancel")}
                    </button>
                    <button type="submit" disabled={busy}>
                      {busy ? t("working") : t("refreshSave")}
                    </button>
                  </div>
                </fieldset>
              </form>
            </Dialog>
          ) : null}
      </TabPanel>
      <TabPanel value="agents" className="personal-mcp-tab-panel">
        <PersonalMcpAgentBindings
          connections={connections}
          onManageConnections={() => {
            setTab("connections");
            if (!hasConnections) addConnection();
          }}
        />
      </TabPanel>
      <TabPanel value="history" className="personal-mcp-tab-panel">
        <PersonalMcpHistory />
      </TabPanel>
      </Tabs>
    </section>
  );
}

function connectionStatusText(t: ReturnType<typeof useTranslations>, connection: PersonalMcpConnection): string {
  if (connection.auth_type === "oauth") {
    if (connection.status === "ready") return t("signedInAt", { host: connection.provider_host ?? "" });
    if (connection.status === "authorizing") return t("signInNotFinished");
    if (connection.status === "needs_reauth") return t("signInEnded");
  }
  if (connection.status === "ready") return t("ready");
  if (connection.status === "needs_reauth") return t("needsReauth");
  if (connection.status === "unreachable") return t("unreachable");
  return t("disabled");
}

/** The Choose Tools dialog's view of a personal connection: its Tools by name, saved as tool ids. */
function personalToolSelection(
  connection: PersonalMcpConnection,
  unavailable: string,
  save: (selectedIds: string[]) => Promise<unknown>,
): ToolSelectionBackend {
  const idOf = new Map(connection.tools.map((tool) => [tool.remote_name, tool.id]));
  return {
    list: async () => ({
      kind: "mcp",
      imports_all: false,
      updated_at: "",
      items: connection.tools.map((tool) => ({
        operation_id: tool.remote_name,
        method: "MCP",
        path: "",
        summary: toolDescriptionText(tool),
        is_write: false,
        tags: [],
        imported: Boolean(tool.selected),
        recommended: Boolean(tool.recommended),
        category: tool.risk === "write" ? ("external_write" as const) : tool.risk === "read" ? ("read" as const) : ("unknown" as const),
        ...(tool.schema_digest ? {} : { unavailable_reason: unavailable }),
      })),
    }),
    save: async (selection) => {
      const ids = selection.map((name) => idOf.get(name)).filter((id): id is string => Boolean(id));
      await save(ids);
      return { imported: ids.length };
    },
  };
}

/** One personal connection on the shared source row. */
/** The row's anchor, for a link that names the connection. */
function personalConnectionAnchor(connectionId: string): string {
  return `personal-connection-${connectionId}`;
}

function PersonalConnectionRow({
  connection,
  landed = false,
  busy,
  expanded,
  onToggleExpand,
  onSignIn,
  onEdit,
  onRefresh,
  onChooseTools,
  onSave,
}: {
  connection: PersonalMcpConnection;
  /** A link from the Tools page named this connection: marked like a landed team connection. */
  landed?: boolean;
  busy: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
  onSignIn: () => void;
  onEdit: () => void;
  onRefresh: () => void;
  onChooseTools: () => void;
  /** Resolves true once saved. */
  onSave: (status: string, selected: string[]) => Promise<boolean>;
}) {
  const t = useTranslations("personalMcp");
  const tools = useTranslations("settings.tools");
  const { confirm, dialog } = useConfirmDialog();
  const selected = connection.tools.filter((tool) => tool.selected);
  const chosenIds = selected.map((tool) => tool.id);
  const signedIn = connection.auth_type === "oauth";
  const authorizing = signedIn && connection.status === "authorizing";
  // A signed-in connection whose sign-in ended, or that never finished signing in, waits for the owner.
  const waitingForSignIn = authorizing || (signedIn && connection.status === "needs_reauth");
  const off = connection.status === "disabled";
  const canChoose = !waitingForSignIn && connection.tools.length > 0;
  const statusBadge = authorizing
    ? t("signInNotFinished")
    : waitingForSignIn
      ? t("signInExpired")
      : connection.status === "needs_reauth"
        ? t("credentialsExpired")
        : connection.status === "unreachable"
          ? t("unreachableBadge")
          : null;
  const remove = async () => {
    // Bound-agent list is supplementary guidance; failure keeps the generic explanation.
    const toolIds = new Set(connection.tools.map((tool) => tool.id));
    const agents = await personalMcpApi<{ agents: PersonalMcpAgent[] }>("/agents/bindings")
      .then(({ agents }) => agents.filter((agent) => [...selectedIds(agent.tool_ids_json)].some((id) => toolIds.has(id))).map(personalMcpAgentName))
      .catch(() => [] as string[]);
    const ok = await confirm({
      title: t("deleteTitle", { name: connection.name }),
      description: (
        <>
          <p>{t("deleteNotice")}</p>
          {signedIn ? <p>{t("deleteSignInNotice")}</p> : null}
          {agents.length ? <p>{t("deleteAffectsAgents", { count: agents.length, names: agents.join(t("agentNameSeparator")) })}</p> : null}
        </>
      ),
      confirmLabel: t("confirmDelete"),
      tone: "danger",
    });
    if (ok) await onSave("deleted", []);
  };
  return (
    <>
      <SourceRow
        id={personalConnectionAnchor(connection.id)}
        landed={landed}
        name={connection.name}
        off={off}
        badges={
          <>
            <SourceKindBadge kind="mcp" />
            {statusBadge ? <span className="legacy-ai-tools-pill is-accent ai-tools-pill">{statusBadge}</span> : null}
          </>
        }
        note={signedIn && connection.status === "ready" ? <p className="legacy-ai-tools-card-meta">{t("signedInAt", { host: connection.provider_host ?? "" })}</p> : null}
        meta={[
          <span key="url" className="legacy-ai-tools-card-url ai-tools-card-url">
            {connection.endpoint}
          </span>,
          <span key="count">
            {waitingForSignIn ? t("toolsAfterSignIn") : t("selectedOfTotal", { selected: selected.length, total: connection.tools.length })}
          </span>,
        ]}
        primaryAction={
          waitingForSignIn ? (
            <Button className="tool-source-card-action" size="sm" variant="primary" onClick={onSignIn} disabled={busy} data-sign-in="">
              {authorizing ? t("continueSignInAction") : t("signInAgain")}
            </Button>
          ) : canChoose && selected.length === 0 ? (
            <Button className="tool-source-card-action" size="sm" variant="primary" onClick={onChooseTools} disabled={busy}>
              {t("chooseTools")}
            </Button>
          ) : null
        }
        menu={{
          label: t("moreActionsFor", { name: connection.name }),
          pending: busy,
          actions: [
            ...(canChoose && selected.length > 0 ? [{ id: "choose-tools", label: t("chooseTools"), disabled: busy, onSelect: onChooseTools }] : []),
            ...(waitingForSignIn ? [] : [{ id: "refresh", label: t("refreshTools"), disabled: busy, onSelect: onRefresh }]),
            ...(signedIn && !waitingForSignIn ? [{ id: "sign-in", label: t("signInAgain"), disabled: busy, onSelect: onSignIn }] : []),
            ...(authorizing ? [] : [{ id: "edit", label: t("editConnectionAction"), disabled: busy, onSelect: onEdit }]),
            { id: "delete", label: t("deleteConnection"), danger: true, disabled: busy, onSelect: () => void remove() },
          ],
        }}
        availability={{
          label: authorizing ? t("notEnabled") : off ? t("disabled") : t("enabledState"),
          // Turning a connection on cannot stand in for signing in: one waiting for sign-in can only be turned off.
          control: (
            <SourceStatusToggle
              on={!off && !authorizing}
              busy={busy}
              disabled={authorizing || (off && waitingForSignIn)}
              label={t("toggleConnection", { name: connection.name })}
              onToggle={() => void onSave(off ? "ready" : "disabled", chosenIds)}
            />
          ),
        }}
        expand={{
          expanded,
          controlsId: `personal-connection-tools-${connection.id}`,
          expandLabel: tools("expand"),
          collapseLabel: tools("collapse"),
          onToggle: onToggleExpand,
        }}
        detail={
          expanded ? (
            <>
              <div className="legacy-ai-tools-ops-label ai-tools-ops-label">{t("selectedTools", { count: selected.length })}</div>
              {selected.length ? (
                <div className="legacy-ai-chip-row">
                  {selected.map((tool) => (
                    <span key={tool.id} className="legacy-ai-tools-op ai-tools-op" translate="no">
                      {tool.remote_name}
                    </span>
                  ))}
                </div>
              ) : (
                <div className="legacy-ai-tools-ops-empty">{t("noToolsSelected")}</div>
              )}
            </>
          ) : null
        }
      />
      {dialog}
    </>
  );
}

export function PersonalMcpAgentBindings({
  connections: supplied,
  agentId,
  connectionId,
  onManageConnections,
}: {
  connections?: PersonalMcpConnection[];
  agentId?: string;
  /**
   * One connection only (the capability picker's 我的连接 detail): the editor lists that connection's Tools and saving
   * replaces only them in the Agent's binding, keeping the Tools bound from the Owner's other connections.
   */
  connectionId?: string;
  onManageConnections?: () => void;
}) {
  const t = useTranslations("personalMcp");
  const agentGroup = useId();
  const [connections, setConnections] = useState<PersonalMcpConnection[]>([]);
  // null = binding list has not returned; do not render the No Bindable Agents empty state yet.
  const [agents, setAgents] = useState<PersonalMcpAgent[] | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [error, setError] = useState(false);
  const load = useCallback(async () => {
    const [catalog, bindings] = await Promise.all([
      personalMcpApi<{ connections: PersonalMcpConnection[] }>(""),
      personalMcpApi<{ agents: PersonalMcpAgent[] }>("/agents/bindings"),
    ]);
    setConnections(catalog.connections);
    setAgents(bindings.agents);
  }, []);
  useEffect(() => {
    let active = true;
    void personalMcpApi<{ enabled: boolean }>("/capabilities")
      .then(async (capability) => {
        if (!active || !capability.enabled) return;
        setEnabled(true);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [load]);
  const connectionVersions = (supplied ?? [])
    .map((connection) => `${connection.id}:${connection.version}`)
    .join(",");
  useEffect(() => {
    if (enabled) void load().catch(() => setError(true));
  }, [enabled, connectionVersions, load]);
  if (!enabled) return error ? <p role="alert">{t("error")}</p> : null;
  const usable = (supplied ?? connections)
    .filter((connection) => connection.status === "ready")
    .map((connection) => ({
      id: connection.id,
      name: connection.name,
      endpoint: connection.endpoint,
      tools: connection.tools.filter((tool) => tool.selected),
    }))
    .filter((connection) => connection.tools.length > 0)
    .filter((connection) => !connectionId || connection.id === connectionId);
  const scopeToolIds = connectionId ? new Set(usable.flatMap((connection) => connection.tools.map((tool) => tool.id))) : undefined;
  const loadingAgents = agents === null;
  const visibleAgents = (agents ?? []).filter((agent) => !agentId || agent.id === agentId);
  const editableAgents = usable.length
    ? visibleAgents
    : visibleAgents.filter((agent) => selectedIds(agent.tool_ids_json).size > 0);
  return (
    <section
      className="personal-mcp-panel personal-mcp-agent-bindings"
      aria-busy={loadingAgents || undefined}
    >
      {/* The capability picker already says what personal Tools are above a one-connection editor. */}
      {!connectionId && (loadingAgents || usable.length > 0) ? (
        <header>
          <h3>{t("agentMcpTitle")}</h3>
          <p>{t("agentMcpDescription")}</p>
        </header>
      ) : null}
      {error ? <p role="alert">{t("error")}</p> : null}
      {loadingAgents && !error ? <LoadingSkeleton rows={2} /> : null}
      {!loadingAgents && !usable.length ? (
        <div className="personal-mcp-binding-empty">
          <div>
            <h3>{t("bindingEmptyTitle")}</h3>
            <p>{t("bindingEmptyHint")}</p>
          </div>
          {onManageConnections ? (
            <Button variant="primary" onClick={onManageConnections}>
              {(supplied ?? connections).length ? t("manageConnections") : t("addConnection")}
            </Button>
          ) : (
            <a className="settings-button settings-button--primary settings-button--md" href={appPath("/connections/")}>{t("manageConnections")}</a>
          )}
        </div>
      ) : null}
      {usable.length > 0 && !loadingAgents && !visibleAgents.length ? (
        <p>{t("noPrivateAgents")}</p>
      ) : null}
      {editableAgents.length ? (
        <div className="personal-mcp-binding-list">
          {editableAgents.map((agent) => {
            const editor = <AgentBindingEditor
              key={`${agent.id}:${agent.revision_id}:${agent.binding_version}`}
              agent={agent}
              connections={usable}
              scopeToolIds={scopeToolIds}
              onSave={async (toolIds) => {
                setError(false);
                try {
                  await personalMcpApi(`/agents/${agent.id}/binding`, "PUT", {
                    revision_id: agent.revision_id,
                    tool_ids: scopeToolIds ? mergeScopedBinding(agent.tool_ids_json, scopeToolIds, toolIds) : toolIds,
                    version: agent.binding_version,
                  });
                  await load();
                } catch {
                  setError(true);
                }
              }}
            />;
            return agentId ? editor : (
              <details key={agent.id} name={agentGroup}>
                <summary>{personalMcpAgentName(agent)} <ChevronDown size={16} aria-hidden="true" /></summary>
                {editor}
              </details>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

function AgentBindingEditor({
  agent,
  connections,
  scopeToolIds,
  onSave,
}: {
  agent: PersonalMcpAgent;
  connections: {
    id: string;
    name: string;
    endpoint: string;
    tools: PersonalMcpConnection["tools"];
  }[];
  /** Set when the editor shows one connection: only these Tool ids are edited (and the rest stay bound). */
  scopeToolIds?: ReadonlySet<string>;
  onSave: (toolIds: string[]) => Promise<void>;
}) {
  const t = useTranslations("personalMcp");
  const editorId = useId();
  const selectedToolIds = agent.tool_ids_json;
  const scoped = (value: string) => {
    const ids = selectedIds(value);
    return scopeToolIds ? new Set([...ids].filter((id) => scopeToolIds.has(id))) : ids;
  };
  const [selected, setSelected] = useState<Set<string>>(() => scoped(selectedToolIds));
  const [busy, setBusy] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `scoped` only reads the scope, which keys the editor.
  useEffect(() => setSelected(scoped(selectedToolIds)), [selectedToolIds]);
  const availableToolIds = new Set(
    connections.flatMap((connection) =>
      connection.tools.map((tool) => tool.id),
    ),
  );
  // A one-connection editor cannot tell which connection an unavailable id came from, so it lists none.
  const missing = scopeToolIds ? [] : [...selected].filter((id) => !availableToolIds.has(id));
  return (
    <fieldset
      disabled={busy}
      className="personal-mcp-connection personal-mcp-agent-binding is-embedded"
    >
      <div className="personal-mcp-server-list">
        {connections.map((connection) => (
          <section
            key={connection.id}
            className="personal-mcp-server"
            aria-labelledby={`${editorId}-${connection.id}`}
          >
            <header>
              <div>
                <h4 id={`${editorId}-${connection.id}`}>
                  {connection.name}
                </h4>
                <p>{connection.endpoint}</p>
              </div>
              <small>
                {t("availableTools", { count: connection.tools.length })}
              </small>
            </header>
            <div className="personal-mcp-server-tools">
              {connection.tools.map((tool) => (
                <label key={tool.id}>
                  <input
                    type="checkbox"
                    checked={selected.has(tool.id)}
                    onChange={() =>
                      setSelected((old) => {
                        const next = new Set(old);
                        if (next.has(tool.id)) next.delete(tool.id);
                        else next.add(tool.id);
                        return next;
                      })
                    }
                  />
                  <span>
                    <strong>{tool.remote_name}</strong>
                    {tool.description || tool.description_hidden ? (
                      <small>{toolDescriptionText(tool)}</small>
                    ) : null}
                  </span>
                </label>
              ))}
            </div>
          </section>
        ))}
      </div>
      {missing.length ? (
        <div className="personal-mcp-missing-tools">
          <strong>{t("unavailableBindings")}</strong>
          <p>{t("unavailableBindingsHint")}</p>
          {missing.map((id) => (
            <label key={id}>
              <input
                type="checkbox"
                checked
                onChange={() =>
                  setSelected((old) => {
                    const next = new Set(old);
                    next.delete(id);
                    return next;
                  })
                }
              />
              <span>{t("unavailable")}</span>
            </label>
          ))}
        </div>
      ) : null}
      <div className="personal-mcp-binding-actions">
        <button
          className="personal-mcp-connection-save"
          type="button"
          onClick={() => {
            setBusy(true);
            void onSave([...selected]).finally(() => setBusy(false));
          }}
        >
          {t("saveBinding")}
        </button>
        <button
          className="personal-mcp-connection-delete"
          type="button"
          onClick={() => {
            setBusy(true);
            void onSave([]).finally(() => setBusy(false));
          }}
        >
          {/* One connection's editor removes only that connection's Tools (the save merges the rest back). */}
          {t(scopeToolIds ? "removeConnectionBindings" : "removeBindings")}
        </button>
      </div>
    </fieldset>
  );
}

/** Display name is optional (creation wizard uses slug if blank); an empty name must not render a blank heading. */
function personalMcpAgentName(agent: PersonalMcpAgent): string {
  return agent.display_name.trim() || agent.slug || agent.id;
}

/** The Agent's whole binding after editing one connection: other connections' Tools kept, this connection's replaced. */
export function mergeScopedBinding(current: string, scopeToolIds: ReadonlySet<string>, chosen: readonly string[]): string[] {
  const kept = [...selectedIds(current)].filter((id) => !scopeToolIds.has(id));
  return [...new Set([...kept, ...chosen.filter((id) => scopeToolIds.has(id))])];
}

/**
 * The Owner's ready My Connections with how many of their enabled Tools this Agent binds, for the capability picker's
 * list. `null` while loading or when personal connections are off for this deployment.
 */
export function usePersonalConnectionsForAgent(agentId: string | undefined, enabled: boolean) {
  const [state, setState] = useState<{ connections: PersonalMcpConnection[]; agent: PersonalMcpAgent | null } | null>(null);
  useEffect(() => {
    if (!agentId || !enabled) { setState(null); return; }
    let active = true;
    void personalMcpApi<{ enabled: boolean }>("/capabilities")
      .then(async (capability) => {
        if (!capability.enabled) return null;
        const [catalog, bindings] = await Promise.all([
          personalMcpApi<{ connections: PersonalMcpConnection[] }>(""),
          personalMcpApi<{ agents: PersonalMcpAgent[] }>("/agents/bindings"),
        ]);
        return { connections: catalog.connections, agent: bindings.agents.find((agent) => agent.id === agentId) ?? null };
      })
      .then((next) => { if (active) setState(next); })
      .catch(() => { if (active) setState(null); });
    return () => { active = false; };
  }, [agentId, enabled]);
  if (!state) return null;
  const bound = state.agent ? selectedIds(state.agent.tool_ids_json) : new Set<string>();
  return {
    /** False when the Agent has no published version the Owner can bind (the binding list leaves it out). */
    bindable: state.agent !== null,
    items: state.connections
      .filter((connection) => connection.status === "ready")
      .map((connection) => {
        const tools = connection.tools.filter((tool) => tool.selected);
        return { id: connection.id, name: connection.name, toolCount: tools.length, boundCount: tools.filter((tool) => bound.has(tool.id)).length };
      })
      .filter((connection) => connection.toolCount > 0),
  };
}

function selectedIds(value: string): Set<string> {
  try {
    const parsed: unknown = JSON.parse(value);
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

function PersonalMcpHistory() {
  const t = useTranslations("personalMcp");
  const locale = useLocale();
  const [calls, setCalls] = useState<
    {
      id: string;
      connection_name: string;
      tool_name: string;
      status: string;
      created_at: string;
      duration_ms: number | null;
    }[]
  >([]);
  const [error, setError] = useState(false);
  const load = useCallback(async () => {
    try {
      const data = await personalMcpApi<{ calls: typeof calls }>(
        "/calls/history",
      );
      setCalls(data.calls);
      setError(false);
    } catch {
      setError(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <section className="personal-mcp-panel personal-mcp-history">
      <header className="personal-mcp-history-heading">
        <div>
          <h3>{t("history")}</h3>
          <p>{t("historyDescription")}</p>
        </div>
        <button type="button" onClick={() => void load()}>
          {t("refreshHistory")}
        </button>
      </header>
      {error ? <p role="alert">{t("error")}</p> : null}
      {!calls.length ? (
        <p className="personal-mcp-history-empty">{t("noCalls")}</p>
      ) : null}
      <ul className="personal-mcp-history-list">
        {calls.map((call) => (
          <li key={call.id}>
            <div className="personal-mcp-history-row">
              <div className="personal-mcp-history-call">
                <p>
                  <span>{call.connection_name}</span>
                  <span aria-hidden="true"> · </span>
                  <strong>{call.tool_name}</strong>
                </p>
                <time dateTime={call.created_at}>
                  {formatDateTime(call.created_at, locale, { dateStyle: "medium" }) || call.created_at}
                  {call.duration_ms !== null ? ` · ${call.duration_ms} ms` : ""}
                </time>
              </div>
              <span className={`personal-mcp-call-status is-${call.status}`}>
                {t(`callStatus.${call.status}`)}
              </span>
            </div>
            {call.status === "unknown" ? (
              <p className="personal-mcp-history-unknown">
                {t("historyUnknown")}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
