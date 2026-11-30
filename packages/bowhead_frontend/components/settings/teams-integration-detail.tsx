"use client";

import { type ReactNode, useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { ConsoleKeyLabel, Field } from "@/components/ui/field";
import { focusFirstInvalid } from "@/components/ui/field-context";
import { Input, Select } from "@/components/ui/input";
import { SaveBar } from "@/components/ui/save-bar";
import { SecretInput } from "@/components/ui/secret-input";
import { usePageLeaveGuard } from "@/components/ui/use-dirty-close";
import { ApiError } from "@/lib/api-client";
import { useAppRouter } from "@/lib/use-app-router";
import { toast } from "@/lib/use-toast";
import { fetchTeamsAdminConfig, TeamsAdminConfig, updateTeamsAdminConfig } from "@/lib/teams-integration-api";

import { withUiHooks } from "./ui-hook-classes";
import rawStyles from "./integration-pages.module.css";
import { CharIconText } from "@/components/char-icon";
import { withHttpFailureReason } from "@/lib/user-facing-error";

// Append a global ui-integ-* hook to each class (new appearance in styles/ui-refresh-pages-settings.css).
const styles = withUiHooks(rawStyles, "ui-integ");

// Inline tags used by t.rich: monospace API paths and scope names.
const richTags = { code: (chunks: ReactNode) => <code>{chunks}</code> };

const TEXT_FIELDS = ["entra_tenant_id", "microsoft_app_id", "teams_manifest_id", "sso_auth_app_id", "sso_audience", "sso_connection_name"] as const;
type TextField = (typeof TEXT_FIELDS)[number];
type TeamsField = TextField | "app_secret";
type Draft = Record<TextField, string>;
/** What the backend requires before the connection can be enabled (teams/store.py); SSO App ID falls back to the bot app ID. */
const REQUIRED_TO_ENABLE: TeamsField[] = ["entra_tenant_id", "microsoft_app_id", "app_secret", "teams_manifest_id", "sso_audience", "sso_connection_name"];
const STATUSES: TeamsAdminConfig["status"][] = ["draft", "verified", "enabled", "disabled"];

function draftOf(config: TeamsAdminConfig): Draft {
  return Object.fromEntries(TEXT_FIELDS.map((field) => [field, config[field] ?? ""])) as Draft;
}

/** Fields the backend named when it refused to enable an incomplete connection (422 teams_missing_configuration). */
function missingFields(cause: unknown): TeamsField[] {
  if (!(cause instanceof ApiError) || cause.code !== "teams_missing_configuration") return [];
  const body = cause.body as { detail?: { error?: { fields?: unknown } }; error?: { fields?: unknown } } | undefined;
  const fields = body?.detail?.error?.fields ?? body?.error?.fields;
  return Array.isArray(fields) ? fields.filter((field): field is TeamsField => REQUIRED_TO_ENABLE.includes(field as TeamsField)) : [];
}

export function TeamsIntegrationDetail() {
  const router = useAppRouter();
  const t = useTranslations("settings.integrations.teams");
  const tCommon = useTranslations("settings.integrations.detail_common");
  const common = useTranslations("common");
  const [config, setConfig] = useState<TeamsAdminConfig | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [status, setStatus] = useState<TeamsAdminConfig["status"]>("draft");
  const [secret, setSecret] = useState({ replacing: false, value: "" });
  const [errors, setErrors] = useState<Partial<Record<TeamsField, string>>>({});
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  // The form always starts from what the server holds; the secret is never put back into an input.
  const accept = useCallback((next: TeamsAdminConfig) => {
    setConfig(next);
    setDraft(draftOf(next));
    setStatus(next.status);
    setSecret({ replacing: false, value: "" });
    setErrors({});
    setSaveError(null);
  }, []);

  useEffect(() => {
    let current = true;
    void fetchTeamsAdminConfig().then((saved) => {
      if (current) accept(saved);
    }).catch((cause: unknown) => {
      if (current) setLoadError(withHttpFailureReason(t("load_failed"), cause, { read: true }));
    });
    return () => { current = false; };
  }, [accept, t]);

  const dirty = Boolean(config && draft) && (
    TEXT_FIELDS.some((field) => draft?.[field] !== (config?.[field] ?? ""))
    || status !== config?.status
    || secret.replacing || Boolean(secret.value)
  );
  const leaveGuard = usePageLeaveGuard(dirty);

  const labels: Record<TeamsField, string> = {
    entra_tenant_id: t("tenant_label"),
    microsoft_app_id: t("app_id_label"),
    app_secret: t("secret_label"),
    teams_manifest_id: t("manifest_label"),
    sso_auth_app_id: t("sso_app_label"),
    sso_audience: t("audience_label"),
    sso_connection_name: t("connection_label"),
  };
  const clearError = (field: TeamsField) => setErrors((currentErrors) => (currentErrors[field] ? { ...currentErrors, [field]: undefined } : currentErrors));
  const edit = (field: TextField, value: string) => {
    setDraft((currentDraft) => currentDraft && { ...currentDraft, [field]: value });
    clearError(field);
  };

  // Field problems are named under the field when Save is clicked (config-form D1); a draft may stay incomplete.
  const validate = (): Partial<Record<TeamsField, string>> => {
    const found: Partial<Record<TeamsField, string>> = {};
    if (!config || !draft) return found;
    if (config.app_secret_configured && secret.replacing && !secret.value.trim()) {
      found.app_secret = common("secret_replace_required", { field: labels.app_secret, cancel: common("secret_cancel_replace") });
    }
    if (status !== "enabled") return found;
    for (const field of REQUIRED_TO_ENABLE) {
      if (found[field]) continue;
      const filled = field === "app_secret" ? Boolean(secret.value.trim()) || Boolean(config.app_secret_configured) : Boolean(draft[field].trim());
      if (!filled) found[field] = common("required_to_enable", { field: labels[field] });
    }
    return found;
  };

  const save = async () => {
    if (!draft) return;
    const found = validate();
    setErrors(found);
    setSaveError(null);
    if (Object.values(found).some(Boolean)) {
      focusFirstInvalid();
      return;
    }
    setSaving(true);
    try {
      const next = await updateTeamsAdminConfig({
        ...Object.fromEntries(TEXT_FIELDS.map((field) => [field, draft[field].trim()])),
        app_type: "SingleTenant",
        status,
        ...(secret.value.trim() ? { app_secret: secret.value.trim() } : {}),
      });
      accept(next);
      toast({ kind: "success", text: common("saved") });
    } catch (cause) {
      const missing = missingFields(cause);
      if (missing.length) {
        setErrors(Object.fromEntries(missing.map((field) => [field, common("required_to_enable", { field: labels[field] })])));
        focusFirstInvalid();
      } else {
        setSaveError(withHttpFailureReason(t("save_failed"), cause));
      }
    } finally { setSaving(false); }
  };

  const problems = (Object.keys(errors) as TeamsField[]).filter((field) => errors[field]);
  const textField = (field: TextField, consoleKey: string | null, extra: { hint?: string; optional?: boolean } = {}) => (
    <Field
      id={`teams-${field}`}
      label={consoleKey ? <ConsoleKeyLabel label={labels[field]} consoleKey={consoleKey} /> : labels[field]}
      hint={extra.hint}
      marker={extra.optional ? "optional" : null}
      required={status === "enabled" && REQUIRED_TO_ENABLE.includes(field)}
      error={errors[field]}
    >
      <Input mono value={draft?.[field] ?? ""} onValueChange={(value) => edit(field, value)} />
    </Field>
  );

  return <div className={styles.page}>
    <button className={styles.backButton} type="button" onClick={() => router.push("/team/settings/integrations/")}><CharIconText ch="←">{tCommon("back")}</CharIconText></button>
    <header className={styles.pageHeader}>
      <div><p className={styles.eyebrow}>{t("eyebrow")}</p><h1 className="ui-page-title">Microsoft Teams</h1><p className="ui-page-desc">{t("description")}</p></div>
      <button className={styles.secondaryButton} type="button" onClick={() => setHelpOpen(!helpOpen)}>{helpOpen ? t("help_hide") : t("help_show")}</button>
    </header>
    {helpOpen ? <TeamsHelp /> : null}
    {loadError ? <div className={`${styles.statusBanner} ${styles.statusBannerWarn}`}><strong>{t("error_title")}</strong><p>{loadError}</p></div> : null}
    {config && draft ? <section className="ui-group ui-integ-form-group" aria-labelledby="teams-form-title">
      <div className="ui-group-head ui-group-head--aside">
        <div>
          <p className={styles.eyebrow}>{t("connection_eyebrow")}</p>
          <h2 id="teams-form-title" className="ui-group-title">{t("card_title")}</h2>
          <p className="ui-group-desc">{t("card_body")}</p>
        </div>
        <span className={styles.teamsScopeBadge}>{t("scope_badge")}</span>
      </div>
      <div className="ui-group-card">
        {textField("entra_tenant_id", "Directory (tenant) ID")}
        {textField("microsoft_app_id", "Application (client) ID")}
        <Field id="teams-app_secret" required={status === "enabled"} label={<ConsoleKeyLabel label={labels.app_secret} consoleKey="Client secret" />} hint={t("secret_hint")} error={errors.app_secret}>
          <SecretInput
            value={secret.value}
            onValueChange={(value) => { setSecret((currentSecret) => ({ ...currentSecret, value })); clearError("app_secret"); }}
            saved={config.app_secret_configured ? {} : null}
            replacing={secret.replacing}
            onReplacingChange={(replacing) => { setSecret({ replacing, value: "" }); clearError("app_secret"); }}
          />
        </Field>
        {textField("teams_manifest_id", null, { hint: t("manifest_hint") })}
        {textField("sso_auth_app_id", "Application (client) ID", { hint: t("sso_app_hint"), optional: true })}
        {textField("sso_audience", "Application ID URI", { hint: t("audience_hint") })}
        {textField("sso_connection_name", "OAuth Connection Settings")}
        <Field id="teams-status" label={tCommon("status_label")} hint={t("status_hint")}>
          <Select
            value={status}
            onValueChange={(next) => { setStatus(next as TeamsAdminConfig["status"]); setErrors({}); }}
            options={STATUSES.map((value) => ({ value, label: value === "verified" ? t("status_verified") : tCommon(`status_${value}`) }))}
          />
        </Field>
      </div>
      <p className="ui-group-footnote">{t("footer")}</p>
    </section> : null}
    <SaveBar
      dirty={dirty}
      saving={saving}
      failed={Boolean(saveError)}
      message={saveError ?? (problems.length ? common("fields_need_fix", { count: problems.length, fields: problems.map((field) => labels[field]).join(common("list_separator")) }) : undefined)}
      onSave={() => void save()}
      onDiscard={() => { if (config) accept(config); }}
    />
    {leaveGuard}
  </div>;
}

function TeamsHelp() { const t = useTranslations("settings.integrations.teams"); return <section className={styles.teamsHelp}><div><p className={styles.eyebrow}>{t("help_eyebrow")}</p><h2>{t("help_title")}</h2></div><div className={styles.teamsHelpGrid}>
  <article><h3>{t("prep_title")}</h3><ul><li>{t("prep_1")}</li><li>{t("prep_2")}</li><li>{t("prep_3")}</li></ul></article>
  <article><h3>{t("azure_title")}</h3><ol><li>{t("azure_1")}</li><li>{t("azure_2")}</li><li>{t.rich("azure_3", richTags)}</li><li>{t.rich("azure_4", richTags)}</li></ol></article>
  <article><h3>{t("publish_title")}</h3><ol><li>{t.rich("publish_1", richTags)}</li><li>{t("publish_2")}</li><li>{t("publish_3")}</li><li>{t("publish_4")}</li></ol></article>
</div><p className={styles.teamsHelpNote}>{t("help_warning")}</p></section>; }
