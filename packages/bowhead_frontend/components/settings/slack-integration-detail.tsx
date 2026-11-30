"use client";

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { Check, Copy } from "@/components/icons";
import { Checkbox } from "@/components/ui/checkbox";
import { ConsoleKeyLabel, Field } from "@/components/ui/field";
import { focusFirstInvalid } from "@/components/ui/field-context";
import { Input, Select } from "@/components/ui/input";
import { SaveBar } from "@/components/ui/save-bar";
import { SecretInput } from "@/components/ui/secret-input";
import { usePageLeaveGuard } from "@/components/ui/use-dirty-close";
import { ApiError } from "@/lib/api-client";
import { copyTextWithFallback } from "@/lib/clipboard";
import { loadDeploymentFacts } from "@/lib/settings-nav-counts";
import { useAppRouter } from "@/lib/use-app-router";
import { toast } from "@/lib/use-toast";
import { beginSlackInstall, fetchSlackAdminConfig, type SlackAdminConfig, updateSlackAdminConfig } from "@/lib/slack-integration-api";

import { withUiHooks } from "./ui-hook-classes";
import rawStyles from "./integration-pages.module.css";
import { CharIcon, CharIconText } from "@/components/char-icon";
import { withHttpFailureReason } from "@/lib/user-facing-error";

// Append a global ui-integ-* hook to each class (new appearance in styles/ui-refresh-pages-settings.css).
const styles = withUiHooks(rawStyles, "ui-integ");

const empty: SlackAdminConfig = { configured: false, status: "draft", channel_answers_enabled: false };

/** A secret being edited: `replacing` only matters once one is saved (config-form design §5.2: keep = omit). */
type SecretDraft = { replacing: boolean; value: string };
const NO_SECRET: SecretDraft = { replacing: false, value: "" };
type SlackField = "client_id" | "client_secret" | "signing_secret" | "status";
const STATUSES: SlackAdminConfig["status"][] = ["draft", "verified", "enabled", "disabled"];

// Inline tags used by t.rich: bold Slack-console button names, monospace code values.
const richTags = {
  strong: (chunks: ReactNode) => <strong>{chunks}</strong>,
  code: (chunks: ReactNode) => <code>{chunks}</code>,
};

export function SlackIntegrationDetail() {
  const router = useAppRouter();
  const t = useTranslations("settings.integrations.slack");
  const tCommon = useTranslations("settings.integrations.detail_common");
  const common = useTranslations("common");
  const [config, setConfig] = useState<SlackAdminConfig>(empty);
  const [clientId, setClientId] = useState("");
  const [channelAnswers, setChannelAnswers] = useState(false);
  const [status, setStatus] = useState<SlackAdminConfig["status"]>("draft");
  const [clientSecret, setClientSecret] = useState<SecretDraft>(NO_SECRET);
  const [signingSecret, setSigningSecret] = useState<SecretDraft>(NO_SECRET);
  const [errors, setErrors] = useState<Partial<Record<SlackField, string>>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  // The form always starts from what the server holds; secrets are never put back into an input.
  const accept = useCallback((next: SlackAdminConfig) => {
    setConfig(next);
    setClientId(next.client_id ?? "");
    setChannelAnswers(next.channel_answers_enabled);
    setStatus(next.status);
    setClientSecret(NO_SECRET);
    setSigningSecret(NO_SECRET);
    setErrors({});
    setSaveError(null);
  }, []);

  // Loading must not repeat when the router object changes: that would reset what the person is typing.
  const routerRef = useRef(router);
  routerRef.current = router;
  useEffect(() => {
    let cancelled = false;
    const leave = () => routerRef.current.replace("/team/settings/integrations/");
    // Slack is offered only in private deployments. Check the deployment kind first so other
    // deployments never request the admin config (which answers 404 slack_local_only there).
    void loadDeploymentFacts()
      .then((facts) => {
        if (cancelled) return null;
        if (facts && !facts.local) {
          leave();
          return null;
        }
        return fetchSlackAdminConfig();
      })
      .then((next) => {
        if (cancelled || !next) return;
        accept(next);
        setLoading(false);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        if (reason instanceof ApiError && reason.status === 404) {
          leave();
          return;
        }
        setLoadError(withHttpFailureReason(t("load_failed"), reason, { read: true }));
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [accept, t]);

  const dirty = !loading && (
    clientId !== (config.client_id ?? "")
    || channelAnswers !== config.channel_answers_enabled
    || status !== config.status
    || clientSecret.replacing || Boolean(clientSecret.value)
    || signingSecret.replacing || Boolean(signingSecret.value)
  );
  const leaveGuard = usePageLeaveGuard(dirty);

  if (loading) return null;

  const installed = config.status === "verified" || config.status === "enabled";
  const labels: Record<Exclude<SlackField, "status">, string> = {
    client_id: t("client_id_label"),
    client_secret: t("client_secret_label"),
    signing_secret: t("signing_secret_label"),
  };
  const clearError = (field: SlackField) => setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));

  // Field problems are named under the field when Save is clicked (config-form D1); nothing is disabled for them.
  const validate = () => {
    const found: Partial<Record<SlackField, string>> = {};
    if (!clientId.trim()) found.client_id = common("field_required", { field: labels.client_id });
    const secrets = [
      ["client_secret", clientSecret, config.client_secret_configured],
      ["signing_secret", signingSecret, config.signing_secret_configured],
    ] as const;
    for (const [field, draft, saved] of secrets) {
      if (draft.value.trim()) continue;
      if (saved && draft.replacing) {
        found[field] = common("secret_replace_required", { field: labels[field], cancel: common("secret_cancel_replace") });
      } else if (!saved && status === "enabled") {
        found[field] = common("required_to_enable", { field: labels[field] });
      }
    }
    // Enabling needs the team Bot that step 4 installs.
    if (status === "enabled" && !config.bot_token_configured) found.status = t("enable_needs_install");
    return found;
  };

  const save = async () => {
    const found = validate();
    setErrors(found);
    setSaveError(null);
    if (Object.values(found).some(Boolean)) {
      focusFirstInvalid();
      return;
    }
    setSaving(true);
    try {
      const next = await updateSlackAdminConfig({
        client_id: clientId.trim(),
        channel_answers_enabled: channelAnswers,
        status,
        ...(clientSecret.value.trim() ? { client_secret: clientSecret.value.trim() } : {}),
        ...(signingSecret.value.trim() ? { signing_secret: signingSecret.value.trim() } : {}),
      });
      accept(next);
      toast({ kind: "success", text: common("saved") });
    } catch (cause) { setSaveError(withHttpFailureReason(t("save_failed"), cause)); } finally { setSaving(false); }
  };
  const install = async () => {
    setInstalling(true); setInstallError("");
    try { window.location.assign((await beginSlackInstall()).install_url); }
    catch (cause) { setInstallError(withHttpFailureReason(t("install_failed"), cause)); setInstalling(false); }
  };
  const problems = (Object.keys(errors) as SlackField[]).filter((field) => errors[field]);
  const problemNames = problems.map((field) => (field === "status" ? tCommon("status_label") : labels[field]));

  return <div className={styles.page}>
    <button className={styles.backButton} type="button" onClick={() => router.push("/team/settings/integrations/")}><CharIconText ch="←">{tCommon("back")}</CharIconText></button>
    <header className={styles.pageHeader}><div><p className={styles.eyebrow}>{t("eyebrow")}</p><h1 className="ui-page-title">Slack</h1><p className="ui-page-desc">{t("description")}</p></div></header>
    {loadError ? <div className={`${styles.statusBanner} ${styles.statusBannerWarn}`}><strong>{t("error_title")}</strong><p>{loadError}</p></div> : null}
    <section className={styles.teamsHelp}>
      <div><p className={styles.eyebrow}>{t("step", { n: 1 })}</p><h2>{t("step1_title")}</h2></div>
      <p className={styles.teamsHelpNote}>{t("step1_note")}</p>
    </section>
    <section className={styles.teamsHelp}>
      <div><p className={styles.eyebrow}>{t("step", { n: 2 })}</p><h2>{t("step2_title")}</h2></div>
      <div className={styles.slackAppIntro}>
        <div><strong>{t("step2_intro_title")}</strong><p>{t("step2_intro_body")}</p></div>
        <a className={styles.primaryButton} href="https://api.slack.com/apps" target="_blank" rel="noreferrer">{t("step2_open")} <span aria-hidden="true"><CharIcon ch="↗" aria-hidden /></span></a>
      </div>
      <ol className={styles.slackAppCreationSteps}>
        <li><strong>{t("create_title")}</strong><p>{t.rich("create_body", richTags)}</p></li>
        <li><strong>{t("template_title")}</strong><p>{t.rich("template_body", richTags)}</p></li>
        <li><strong>{t("confirm_title")}</strong><p>{t.rich("confirm_body", richTags)}</p></li>
        <li><strong>{t("credentials_title")}</strong><p>{t.rich("credentials_body", richTags)}</p></li>
      </ol>
    </section>
    <section className="ui-group ui-integ-form-group" aria-labelledby="slack-form-title">
      <div className="ui-group-head">
        <p className={styles.eyebrow}>{t("step_connection", { n: 3 })}</p>
        <h2 id="slack-form-title" className="ui-group-title">{t("form_title")}</h2>
        <p className="ui-group-desc">{t("form_body")}</p>
      </div>
      <div className="ui-group-card">
        <Field id="slack-client-id" required label={<ConsoleKeyLabel label={labels.client_id} consoleKey="Client ID" />} error={errors.client_id}>
          <Input mono value={clientId} onValueChange={(next) => { setClientId(next); clearError("client_id"); }} />
        </Field>
        <Field id="slack-client-secret" label={<ConsoleKeyLabel label={labels.client_secret} consoleKey="Client Secret" />} error={errors.client_secret}>
          <SecretInput
            value={clientSecret.value}
            onValueChange={(value) => { setClientSecret((current) => ({ ...current, value })); clearError("client_secret"); }}
            saved={config.client_secret_configured ? {} : null}
            replacing={clientSecret.replacing}
            onReplacingChange={(replacing) => { setClientSecret({ replacing, value: "" }); clearError("client_secret"); }}
          />
        </Field>
        <Field id="slack-signing-secret" label={<ConsoleKeyLabel label={labels.signing_secret} consoleKey="Signing Secret" />} error={errors.signing_secret}>
          <SecretInput
            value={signingSecret.value}
            onValueChange={(value) => { setSigningSecret((current) => ({ ...current, value })); clearError("signing_secret"); }}
            saved={config.signing_secret_configured ? {} : null}
            replacing={signingSecret.replacing}
            onReplacingChange={(replacing) => { setSigningSecret({ replacing, value: "" }); clearError("signing_secret"); }}
          />
        </Field>
        <Field id="slack-channel-answers" label={t("channel_answers_label")} hint={t("channel_answers_hint")}>
          <Checkbox checked={channelAnswers} onCheckedChange={setChannelAnswers} label={t("channel_answers_checkbox")} />
        </Field>
        <Field id="slack-status" label={tCommon("status_label")} error={errors.status}>
          <Select
            value={status}
            onValueChange={(next) => { setStatus(next as SlackAdminConfig["status"]); clearError("status"); }}
            options={STATUSES.map((value) => ({ value, label: value === "verified" ? t("status_verified") : tCommon(`status_${value}`) }))}
          />
        </Field>
      </div>
      <p className="ui-group-footnote">{t("form_footer")}</p>
    </section>
    <section className={styles.teamsHelp}>
      <div><p className={styles.eyebrow}>{t("step", { n: 4 })}</p><h2>{t("step4_title")}</h2></div>
      {config.oauth_callback_url ? <div className={styles.slackOauthAction}>
        <ol className={styles.slackSteps}>
          <li>{t.rich("step4_item1", richTags)}</li>
          <li>{t("step4_item2")}</li>
          <li>{t("step4_item3")}</li>
        </ol>
        <div className={styles.callbackList}><Url label={t("bot_redirect_label")} value={config.oauth_callback_url} /></div>
        <button className={styles.secondaryButton} type="button" disabled={installing || !config.client_secret_configured || !config.signing_secret_configured} onClick={() => void install()}>{installing ? t("installing") : t("install")}</button>
        {installError ? <p className={styles.teamsHelpNote} role="alert">{installError}</p> : null}
      </div> : <p className={styles.teamsHelpNote}>{t("step4_pending")}</p>}
    </section>
    <section className={styles.teamsHelp}><div><p className={styles.eyebrow}>{t("step", { n: 5 })}</p><h2>{t("step5_title")}</h2></div>
      {installed && config.event_url ? <div className={styles.teamsHelpGrid}>
        <SlackSetup title="Event Subscriptions" href={config.slack_settings?.events} action={t("events_action")} description={t.rich("events_description", richTags)} values={[{ label: "Event Request URL", value: config.event_url }, { label: t("events_subscribed_label"), value: "app_mention, message.im" }]} />
        <SlackSetup title="Slash Commands" href={config.slack_settings?.slash_commands} action={t("commands_action")} description={t("commands_description")} values={[{ label: t("command_label"), value: "/bowhead" }, { label: "Request URL", value: config.command_url || "" }]} />
        <SlackSetup title="Interactivity &amp; Shortcuts" href={config.slack_settings?.interactivity} action={t("interactivity_action")} description={t("interactivity_description")} values={[{ label: "Request URL", value: config.interaction_url || "" }]} />
      </div> : <p className={styles.teamsHelpNote}>{t("step5_pending")}</p>}
    </section>
    <section className={styles.teamsHelp}>
      <div><p className={styles.eyebrow}>{t("step_optional", { n: 6 })}</p><h2>{t("step6_title")}</h2></div>
      {config.personal_mcp_oauth_callback_url ? <div className={styles.slackPersonalMcp}>
        <p>{t("step6_intro")}</p>
        <ol className={styles.slackSteps}>
          <li>{t.rich("step6_item1", richTags)}</li>
          <li>{t.rich("step6_item2", richTags)}</li>
          <li>{t("step6_item3")}</li>
        </ol>
        <div className={styles.callbackList}><Url label={t("personal_redirect_label")} value={config.personal_mcp_oauth_callback_url} /></div>
        <div className={styles.slackScopeList} aria-label={t("personal_scopes_label")}>
          {PERSONAL_SLACK_MCP_USER_SCOPES.map((scope) => <code key={scope}>{scope}</code>)}
        </div>
        <p className={styles.teamsHelpNote}>{t("personal_scopes_note")}</p>
      </div> : <p className={styles.teamsHelpNote}>{t("step6_pending")}</p>}
    </section>
    <SaveBar
      dirty={dirty}
      saving={saving}
      failed={Boolean(saveError)}
      message={saveError ?? (problems.length ? common("fields_need_fix", { count: problems.length, fields: problemNames.join(common("list_separator")) }) : undefined)}
      onSave={() => void save()}
      onDiscard={() => accept(config)}
    />
    {leaveGuard}
  </div>;
}

const PERSONAL_SLACK_MCP_USER_SCOPES = [
  "search:read.public", "search:read.private", "search:read.mpim", "search:read.im", "search:read.files", "search:read.users",
  "channels:history", "groups:history", "mpim:history", "im:history", "channels:read", "groups:read", "mpim:read", "im:read",
  "users:read", "users:read.email",
];

function Url({ label, value }: { label: string; value: string }) {
  const t = useTranslations("settings.integrations.detail_common");
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (await copyTextWithFallback(value, t("copy_fallback_prompt"))) setCopied(true);
  };

  return <div className={styles.callbackRow}>
    <span>{label}</span><code>{value}</code>
    <button className={`${styles.copyButton} ${styles.callbackCopyButton}`} type="button" aria-label={copied ? t("copied_value", { label }) : t("copy_value", { label })} onClick={() => void copy()}>
      {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
    </button>
  </div>;
}

function SlackSetup({ title, href, action, description, values }: { title: string; href?: string; action: string; description: ReactNode; values: { label: string; value: string }[] }) {
  return <article className={styles.slackSetupCard}><h3>{title}</h3><p>{description}</p>{href ? <a className={styles.secondaryButton} href={href} target="_blank" rel="noreferrer">{action}</a> : null}<div className={styles.callbackList}>{values.map((item) => <Url key={item.label} label={item.label} value={item.value} />)}</div></article>;
}
