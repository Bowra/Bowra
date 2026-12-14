"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Dialog } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { ApiError, apiJson } from "@/lib/api-client";
import { teamSettingsPath } from "@/lib/team-settings-paths";
import { useAppRouter } from "@/lib/use-app-router";
import layout from "./feishu-team-connection.module.css";
import rawStyles from "./integration-pages.module.css";
import { withUiHooks } from "./ui-hook-classes";

const styles = withUiHooks(rawStyles, "ui-integ");

const endpoint = "/api/v1/integrations/feishu/admin/connection";
const feishuPermissions = [
  ["permission_direct_message", "im:message.p2p_msg:readonly"],
  ["permission_group_mention", "im:message.group_at_msg:readonly"],
  ["permission_send_message", "im:message:send_as_bot"],
  ["permission_reactions", "im:message.reactions:write_only"],
  ["permission_streaming_card", "cardkit:card:write"],
  ["permission_upload_file", "im:resource:upload"],
  ["permission_read_contacts", "contact:contact:readonly_as_app"],
  ["permission_read_email", "contact:user.email:readonly"],
] as const;
type Ingress = "webhook" | "long_connection";
type Connection = {
  revision: number;
  app_id: string;
  enabled: boolean;
  event_ingress: Ingress;
  group_public_answers_enabled?: boolean;
  app_secret_configured?: boolean;
  verification_token_configured?: boolean;
  encrypt_key_configured?: boolean;
  api_verified?: boolean;
  event_verified?: boolean;
  card_verified?: boolean;
  test_message_received?: boolean;
  test_card_received?: boolean;
  event_url?: string;
  card_url?: string;
  binding_callback_url?: string;
  login_public_base?: string | null;
  login_allowed?: boolean;
  login_revision?: number;
  long_connection?: {
    phase?: "starting" | "connected" | "reconnecting" | "failed" | "stopped" | "stopping";
    start_error?: string;
  };
};

type Binding = { user_id: string; name: string; email?: string | null; version: string; invalid?: boolean };

function bindingDisplayName(binding: Binding): string {
  return binding.name === binding.user_id ? binding.email || binding.name : binding.name;
}

function mutate<T>(path: string, method: string, body?: object): Promise<T> {
  return apiJson<T>(path, {
    method,
    ...(body && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
}

export function FeishuTeamConnection() {
  const t = useTranslations("settings.feishu_team");
  const [config, setConfig] = useState<Connection | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    apiJson<Connection>(endpoint, { signal: abort.signal })
      .then(setConfig)
      .catch((failure: unknown) => {
        if (abort.signal.aborted) return;
        setError(failure instanceof Error ? failure.message : t("error"));
      });
    return () => abort.abort();
  }, [attempt, t]);

  if (config) return <ConnectionEditor config={config} onChange={setConfig} />;
  if (error)
    return (
      <div role="alert">
        {error}{" "}
        <Button
          onClick={() => {
            setError("");
            setAttempt(attempt + 1);
          }}
        >
          {t("refresh")}
        </Button>
      </div>
    );
  return <p role="status">{t("loading")}</p>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className={styles.teamsField}>
      <span>{label}</span>
      {children}
    </label>
  );
}

function ConnectionEditor({ config, onChange }: { config: Connection; onChange: (value: Connection) => void }) {
  const t = useTranslations("settings.feishu_team");
  const router = useAppRouter();
  const common = useTranslations("common");
  const [tab, setTab] = useState("configuration");
  const [appId, setAppId] = useState(config.app_id);
  const [mode, setMode] = useState(config.event_ingress);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!dirty) return;
    function guard(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);

  function discard() {
    formRef.current?.reset();
    setAppId(config.app_id);
    setMode(config.event_ingress);
    setDirty(false);
    setError("");
  }

  const sameApp = appId.trim() === config.app_id;

  function secretField(name: "app_secret" | "verification_token" | "encrypt_key", label: string, configured?: boolean) {
    const saved = sameApp && configured;
    return (
      <Field label={label}>
        <input
          type="password"
          name={name}
          required={!saved && (name === "app_secret" || mode === "webhook")}
          maxLength={4096}
          placeholder={saved ? t("saved_secret") : undefined}
          autoComplete="new-password"
        />
      </Field>
    );
  }

  async function run(action: () => Promise<Connection>, feedback = "") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const next = await action();
      setAppId(next.app_id);
      setMode(next.event_ingress);
      onChange(next);
      setNotice(feedback);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("error"));
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body: Record<string, string | number | boolean> = {
      app_id: appId.trim(),
      revision: config.revision,
      event_ingress: mode,
      group_public_answers_enabled: form.has("group_public_answers_enabled"),
    };
    for (const name of ["app_secret", "verification_token", "encrypt_key"]) {
      const value = String(form.get(name) ?? "").trim();
      if (value) body[name] = value;
    }
    await run(async () => {
      const result = await mutate<Connection>(endpoint, "PATCH", body);
      setDirty(false);
      setTab("verification");
      return result;
    }, t("saved"));
  }

  async function changeLoginStatus(allowed: boolean) {
    await run(async () => {
      try {
        return await mutate<Connection>(endpoint + "/login", "PATCH", {
          revision: config.revision,
          login_revision: config.login_revision,
          allowed,
        });
      } catch (failure) {
        const code = failure instanceof ApiError ? failure.code : null;
        switch (code) {
          case "feishu_login_application_disabled":
            throw new Error(t("login_application_required"));
          case "feishu_login_https_required":
            throw new Error(t("oauth_https_hint"));
          case "feishu_login_settings_changed":
            throw new Error(t("login_settings_changed"));
          default:
            throw new Error(t("login_save_failed"));
        }
      }
    }, t("saved"));
  }

  const phase = config.long_connection?.phase ?? "stopped";
  const canEnable = config.api_verified && (config.event_ingress === "long_connection" || (config.event_verified && config.card_verified));
  const canEnableLogin = Boolean(config.enabled && config.api_verified && config.login_public_base);
  return (
    <div className={styles.page}>
      <Button
        type="button"
        className={layout.back}
        disabled={busy}
        onClick={() => {
          if (dirty && !window.confirm(t("discard"))) return;
          router.push(teamSettingsPath("integrations"));
        }}
      >
        {t("back")}
      </Button>
      <header>
        <h1 className="ui-page-title">{t("title")}</h1>
      </header>
      {error ? (
        <p className={`${styles.statusBanner} ${styles.statusBannerWarn}`} role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className={layout.note} role="status">
          {notice}
        </p>
      ) : null}
      <Tabs
        value={tab}
        onValueChange={(next) => {
          if (busy) return;
          if (dirty && !window.confirm(t("discard"))) return;
          if (dirty) discard();
          setTab(next);
        }}
      >
        <TabList appearance="underline" className="team-openapi-tabs" aria-label={t("title")}>
          <Tab value="configuration">{t("configuration")}</Tab>
          <Tab value="verification">{t("verification")}</Tab>
          {config.revision > 0 ? <Tab value="login">{t("login_section")}</Tab> : null}
          {config.revision > 0 ? <Tab value="bindings">{t("bindings")}</Tab> : null}
        </TabList>
        <TabPanel value="configuration" keepMounted>
          <form
            ref={formRef}
            key={config.revision}
            className={layout.stack}
            onSubmit={(event) => void save(event)}
            onChange={() => {
              setDirty(true);
              setNotice("");
            }}
          >
            <fieldset disabled={busy} className={`${layout.stack} ${layout.fields}`}>
              <section className={layout.settingsSection} aria-labelledby="feishu-application">
                <h2 id="feishu-application">{t("application_section")}</h2>
                <div className={layout.pair}>
                  <Field label="App ID">
                    <input
                      name="app_id"
                      required
                      pattern={String.raw`\s*[A-Za-z0-9_\-]{1,128}\s*`}
                      title={t("app_id_format")}
                      value={appId}
                      onChange={(event) => setAppId(event.target.value)}
                      autoComplete="off"
                    />
                  </Field>
                  {secretField("app_secret", "App Secret", config.app_secret_configured)}
                </div>
              </section>
              <section className={layout.settingsSection} aria-labelledby="feishu-reception">
                <h2 id="feishu-reception">{t("reception_section")}</h2>
                <div className={layout.stack}>
                  <Field label={t("mode")}>
                    <select value={mode} onChange={(event) => setMode(event.target.value as Ingress)}>
                      <option value="webhook">Webhook</option>
                      <option value="long_connection">{t("long_connection")}</option>
                    </select>
                  </Field>
                  <p className={layout.note}>{t(mode === "webhook" ? "webhook_requirement" : "socket_requirement")}</p>
                  {mode === "webhook" ? (
                    <div className={layout.pair}>
                      {secretField("encrypt_key", "Encrypt Key", config.encrypt_key_configured)}
                      {secretField("verification_token", "Verification Token", config.verification_token_configured)}
                    </div>
                  ) : null}
                </div>
              </section>
              <section className={layout.settingsSection} aria-labelledby="feishu-group">
                <h2 id="feishu-group">{t("group_section")}</h2>
                <label className={layout.checkbox}>
                  <input type="checkbox" name="group_public_answers_enabled" defaultChecked={config.group_public_answers_enabled} />
                  {t("group_answers")}
                </label>
              </section>
            </fieldset>
            <div className={layout.actions}>
              {dirty ? (
                <Button type="button" disabled={busy} onClick={discard}>
                  {common("discard")}
                </Button>
              ) : null}
              <Button type="submit" variant="primary" loading={busy} disabled={busy || (!dirty && config.revision > 0)}>
                {t("save")}
              </Button>
            </div>
          </form>
        </TabPanel>
        <TabPanel value="verification">
          {config.revision === 0 ? (
            <p className={layout.card}>{t("save_first")}</p>
          ) : (
            <div className={layout.stack}>
              <section className={layout.card} aria-labelledby="feishu-api">
                <h2 id="feishu-api">{t("application_section")}</h2>
                <div className={layout.row}>
                  <p className={layout.note}>{t(config.api_verified ? "api_verified" : "api_pending")}</p>
                  <Button disabled={busy} onClick={() => void run(() => mutate(endpoint + "/test", "POST"))}>
                    {t("test_api")}
                  </Button>
                </div>
              </section>
              <section className={layout.card} aria-labelledby="feishu-check-transport">
                <div className={layout.row}>
                  <h2 id="feishu-check-transport">{t("reception_section")}</h2>
                  {config.event_ingress === "webhook" ? (
                    <Badge>Webhook</Badge>
                  ) : phase === "connected" ? (
                    <Badge tone="positive">{t("connected")}</Badge>
                  ) : null}
                </div>
                <p className={layout.note}>{t(config.event_ingress === "webhook" ? "webhook_help" : "socket_help")}</p>
                {config.event_ingress === "long_connection" && phase !== "connected" ? (
                  <p role="status" className={layout.note}>
                    {t(phase === "stopping" ? "reconnecting" : phase)}
                    {config.long_connection?.start_error ? ` · ${config.long_connection.start_error}` : ""}
                  </p>
                ) : null}
                {config.event_ingress === "long_connection" && !config.enabled ? <p className={layout.note}>{t("long_enable_hint")}</p> : null}
                <div className="ui-feishu-subscriptions">
                  <FeishuSetupGroup id="feishu-event-subscription" title={t("event_subscription")} consolePath={t("event_console_path")}>
                    <FeishuSetupValue label={t("message_subscription_name")} value="im.message.receive_v1" />
                    {config.event_ingress === "webhook" && config.event_url ? (
                      <FeishuSetupValue
                        label={t("event_url")}
                        value={config.event_url}
                        status={t(config.event_verified ? "verified" : "waiting")}
                      />
                    ) : null}
                    {config.enabled ? <p className={layout.note}>{t(config.test_message_received ? "message_received" : "message_pending")}</p> : null}
                  </FeishuSetupGroup>
                  <FeishuSetupGroup id="feishu-card-subscription" title={t("card_subscription")} consolePath={t("card_console_path")}>
                    <FeishuSetupValue label={t("card_subscription_name")} value="card.action.trigger" />
                    {config.event_ingress === "webhook" && config.card_url ? (
                      <FeishuSetupValue
                        label={t("card_url")}
                        value={config.card_url}
                        status={t(config.card_verified ? "verified" : "waiting")}
                      />
                    ) : null}
                    {config.enabled ? <p className={layout.note}>{t(config.test_card_received ? "card_received" : "card_pending")}</p> : null}
                  </FeishuSetupGroup>
                </div>
                <FeishuSetupGroup id="feishu-api-permissions" title={t("api_permissions")} consolePath={t("api_permissions_console_path")}>
                  {feishuPermissions.map(([label, value]) => (
                    <FeishuSetupValue key={value} label={t(label)} value={value} />
                  ))}
                  <p className={layout.note}>{t("permission_contact_data_range")}</p>
                </FeishuSetupGroup>
                <div className={layout.actions}>
                  <Button disabled={busy} onClick={() => void run(() => apiJson(endpoint))}>
                    {t("refresh")}
                  </Button>
                  {config.enabled && config.event_ingress === "long_connection" && phase === "failed" ? (
                    <Button
                      disabled={busy}
                      onClick={() => void run(() => mutate(endpoint + "/status", "PATCH", { revision: config.revision, enabled: true }))}
                    >
                      {t("retry")}
                    </Button>
                  ) : null}
                </div>
              </section>
              <section className={layout.card} aria-labelledby="feishu-authorization">
                <h2 id="feishu-authorization">{t("oauth_section")}</h2>
                {config.binding_callback_url ? (
                  <>
                    <p className={layout.note}>{t("login_setup_help")}</p>
                    <FeishuSetupValue label={t("binding_url")} value={config.binding_callback_url} />
                  </>
                ) : null}
                {config.binding_callback_url?.startsWith("https://") ? null : <p className={layout.note}>{t("oauth_https_hint")}</p>}
              </section>
              <section className={layout.card} aria-labelledby="feishu-status">
                <h2 id="feishu-status">{t("status_section")}</h2>
                <div className={layout.row}>
                  <p role="status" className={layout.status} data-enabled={config.enabled}>
                    {t(config.enabled ? "enabled" : "disabled")}
                  </p>
                  <Button
                    variant={config.enabled ? "secondary" : "primary"}
                    disabled={busy || (!config.enabled && !canEnable)}
                    onClick={() => void run(() => mutate(endpoint + "/status", "PATCH", { revision: config.revision, enabled: !config.enabled }))}
                  >
                    {t(config.enabled ? "disable" : "enable")}
                  </Button>
                </div>
                {!config.enabled && !canEnable ? <p className={layout.note}>{t("enable_checks_hint")}</p> : null}
              </section>
            </div>
          )}
        </TabPanel>
        {config.revision > 0 ? (
          <TabPanel value="login">
            <div className={layout.stack}>
              <section className={layout.card} aria-labelledby="feishu-login-setup">
                <h2 id="feishu-login-setup">{t("login_section")}</h2>
                <p className={layout.note}>{t("login_setup_help")}</p>
                {config.login_public_base && config.binding_callback_url ? (
                  <>
                    <FeishuSetupValue label={t("login_entry")} value={config.login_public_base} />
                    <FeishuSetupValue label={t("binding_url")} value={config.binding_callback_url} />
                  </>
                ) : (
                  <p className={layout.note}>{t("oauth_https_hint")}</p>
                )}
              </section>
              <section className={layout.card} aria-labelledby="feishu-login-allow">
                <div className={layout.row}>
                  <h2 id="feishu-login-allow">{t("login_allow")}</h2>
                  <Switch
                    checked={config.login_allowed === true}
                    aria-labelledby="feishu-login-allow"
                    aria-describedby="feishu-login-help"
                    busy={busy}
                    disabled={!config.login_allowed && !canEnableLogin}
                    onCheckedChange={(allowed) => void changeLoginStatus(allowed)}
                  />
                </div>
                <p id="feishu-login-help" className={layout.note}>{t("login_help")}</p>
                {!config.enabled || !config.api_verified ? <p className={layout.note}>{t("login_application_required")}</p> : null}
              </section>
            </div>
          </TabPanel>
        ) : null}
        {config.revision > 0 ? (
          <TabPanel value="bindings">
            <section className={`${layout.card} ${layout.bindingCard}`}>
              <Bindings />
            </section>
          </TabPanel>
        ) : null}
      </Tabs>
    </div>
  );
}

function FeishuSetupGroup({ id, title, consolePath, children }: { id: string; title: string; consolePath: string; children: ReactNode }) {
  return (
    <section className="ui-feishu-setup-group" aria-labelledby={id}>
      <header>
        <h3 id={id}>{title}</h3>
        <p className={layout.note}>{consolePath}</p>
      </header>
      {children}
    </section>
  );
}

function FeishuSetupValue({ label, value, status }: { label: string; value: string; status?: string }) {
  const labelId = useId();
  return (
    <div className="ui-feishu-setup-value">
      <div>
        <span id={labelId}>{label}</span>
        <code>{value}</code>
        {status ? <p className={layout.note}>{status}</p> : null}
      </div>
      <CopyButton text={value} fallbackPrompt={label} size="sm" aria-describedby={labelId} />
    </div>
  );
}

function Bindings() {
  const t = useTranslations("settings.feishu_team");
  const [rows, setRows] = useState<Binding[] | null>(null);
  const [selected, setSelected] = useState<Binding | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const selectedName = selected ? bindingDisplayName(selected) : "";

  useEffect(() => {
    const abort = new AbortController();
    apiJson<(Omit<Binding, "version"> & { version: string | null })[]>(endpoint + "/bindings", { signal: abort.signal })
      .then((result) => setRows(result.filter((row): row is Binding => Boolean(row.version))))
      .catch((failure: unknown) => {
        if (!abort.signal.aborted) setError(failure instanceof Error ? failure.message : t("error"));
      });
    return () => abort.abort();
  }, [revision, t]);

  async function unbind(binding: Binding) {
    setBusy(true);
    setError("");
    try {
      await mutate(endpoint + "/bindings/" + encodeURIComponent(binding.user_id) + "/unbind", "POST", { version: binding.version });
      setSelected(null);
      setRevision((value) => value + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p className={layout.note}>{t("bindings_help")}</p>
      {error ? <p role="alert">{error}</p> : null}
      {rows?.length ? (
        <ul role="list" aria-label={t("bindings")} className={layout.bindingList}>
          {rows.map((binding) => {
            const name = bindingDisplayName(binding);
            return (
              <li key={binding.user_id} className={layout.bindingRow}>
                <div className={layout.bindingIdentity}>
                  <span className={layout.bindingName} dir="auto">
                    {name}
                  </span>
                  {binding.email && binding.email !== name ? (
                    <span className={layout.bindingEmail} dir="ltr">
                      {binding.email}
                    </span>
                  ) : null}
                </div>
                <Badge className={layout.bindingStatus} tone={binding.invalid ? "warning" : "positive"}>
                  {t(binding.invalid ? "invalid_binding" : "bound")}
                </Badge>
                <Button variant="ghost" className={layout.bindingAction} onClick={() => setSelected(binding)}>
                  {t("unbind")}
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={layout.note} role="status">
          {t(rows === null ? "loading" : "no_bindings")}
        </p>
      )}
      {selected ? (
        <Dialog title={t("unbind")} onClose={() => setSelected(null)}>
          <p className={layout.bindingIdentity}>
            {t("unbind_confirm", {
              name: selected.email && selected.email !== selectedName ? `${selectedName} (${selected.email})` : selectedName,
            })}
          </p>
          <Button disabled={busy} onClick={() => void unbind(selected)}>
            {t("unbind")}
          </Button>
        </Dialog>
      ) : null}
    </>
  );
}
