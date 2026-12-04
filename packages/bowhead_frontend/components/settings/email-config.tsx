"use client";

import { PRODUCT_NAME } from "@/lib/product-identity";

// Team email configuration (local and SaaS): the effective-config status with 发送测试邮件 and 清除配置, then the form
// (config-form design S6): one column of Field rows per group, the password on SecretInput, the page SaveBar with
// 保存并测试 beside Save, problems under their field, and a leave guard.

import { type ReactNode, useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { fetchMe } from "@/lib/auth-api";
import { ApiError } from "@/lib/api-client";
import {
  deleteEmailConfig,
  getEmailConfig,
  putEmailConfig,
  sendTestEmail,
  type EmailConfigResponse,
  type EmailTestResult,
} from "@/lib/email-config-api";
import {
  emailConfigErrorKeys,
  emailTestErrorKey,
  type EmailConfigErrorKey,
} from "@/lib/email-config-error";
import { toast } from "@/lib/use-toast";
import { withUiHooks } from "./ui-hook-classes";
import rawStyles from "./email-service.module.css";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { focusFirstInvalid } from "@/components/ui/field-context";
import { Input, Select } from "@/components/ui/input";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { Notice } from "@/components/ui/notice";
import { NumberInput } from "@/components/ui/number-input";
import { SaveBar } from "@/components/ui/save-bar";
import { SecretInput } from "@/components/ui/secret-input";
import { TestStatus } from "@/components/ui/test-status";
import { usePageLeaveGuard } from "@/components/ui/use-dirty-close";

// Append global ui-email-* hooks to classes (styles/ui-refresh-pages-settings.css).
const styles = withUiHooks(rawStyles, "ui-email");

type Draft = {
  host: string;
  port: number;
  user: string;
  from_addr: string;
  from_name: string;
  tls: boolean;
};

type EmailField = "host" | "port" | "encryption" | "user" | "password" | "from_addr";
/** Server checks that belong to one field go under that field; the rest stay in the save bar. */
const FIELD_OF_ERROR: Partial<Record<EmailConfigErrorKey, EmailField>> = {
  email_err_smtp_host_required: "host",
  email_err_smtp_host_invalid: "host",
  email_err_smtp_host_blocked: "host",
  email_err_smtp_port_unsupported: "port",
  email_err_smtp_from_address_invalid: "from_addr",
  email_err_smtp_password_required: "password",
};
type TestOutcome = { state: "running" | "ok" | "failed"; title: string; at: Date | null; error?: unknown };

type EncryptionMode = "ssl" | "starttls" | "plain";

const EMPTY: Draft = {
  host: "", port: 587, user: "",
  from_addr: "", from_name: "", tls: true,
};

function draftOf(resp: EmailConfigResponse | null): Draft {
  const config = resp?.config;
  if (!config) return EMPTY;
  return {
    host: config.host, port: config.port, user: config.user,
    from_addr: config.from_addr, from_name: config.from_name, tls: config.tls,
  };
}

function sameDraft(a: Draft, b: Draft): boolean {
  return a.host === b.host && a.port === b.port && a.user === b.user && a.from_addr === b.from_addr
    && a.from_name === b.from_name && encryptionMode(a) === encryptionMode(b);
}

function encryptionMode(draft: Draft): EncryptionMode {
  if (draft.port === 465) return "ssl";
  return draft.tls ? "starttls" : "plain";
}

function applyEncryptionMode(mode: EncryptionMode, draft: Draft): Draft {
  if (mode === "ssl") return { ...draft, port: 465, tls: true };
  if (mode === "starttls") return { ...draft, port: 587, tls: true };
  return { ...draft, port: 25, tls: false };
}

function applyPort(port: number, draft: Draft): Draft {
  if (port === 465 || port === 587) return { ...draft, port, tls: true };
  if (port === 25) return { ...draft, port, tls: false };
  return { ...draft, port };
}

export function SettingsEmailSection() {
  const t = useTranslations("settings.integrations");
  const common = useTranslations("common");
  const [resp, setResp] = useState<EmailConfigResponse | null>(null);
  // null = confirming identity (loading skeleton).
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [password, setPassword] = useState({ replacing: false, value: "" });
  const [fromTouched, setFromTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<EmailField, string>>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [clearError, setClearError] = useState<string | null>(null);
  const [test, setTest] = useState<TestOutcome | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  // review-fix(P2): distinguish 403/404 (unauthorized/flag off → hidden) from transient errors (show retry),
  // or one genuine admin 5xx/timeout permanently hides whole section silently.
  const [loadFailed, setLoadFailed] = useState(false);

  // isRefresh=true (refetch after save/clear): failure **retains** previous resp, never clears entire form
  // (review-fix: successful save then GET 502 made form disappear, misleadingly suggesting save failure).
  const load = useCallback(async (isRefresh = false) => {
    try {
      const r = await getEmailConfig();
      setResp(r);
      setLoadFailed(false);
      // The form always starts from what the server holds; the password is never put back into an input.
      setDraft(draftOf(r));
      setPassword({ replacing: false, value: "" });
      setFromTouched(false);
      setErrors({});
      setSaveError(null);
    } catch (e) {
      if (isRefresh) return; // Retain old resp + form; mutation success/failure already reported separately.
      setResp(null);
      // 403/404 = nonadmin/flag off → silently hide; others (transient 5xx/network) → show retry.
      const status = e instanceof ApiError ? e.status : 0;
      setLoadFailed(status !== 403 && status !== 404);
    }
  }, []);

  useEffect(() => {
    // review-fix(P1): backend is_team_admin covers only creator; promoted team_admin (team_members role)
    // also passes backend gate but would lose section under is_team_admin. Same broad check as appearance.tsx.
    void fetchMe()
      .then((u) => setIsAdmin(Boolean(
        u.is_team_admin || u.team_role === "owner" || u.team_role === "team_admin",
      )))
      .catch(() => setIsAdmin(false));
  }, []);
  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin, load]);

  const passwordSaved = Boolean(resp?.config?.password_set);
  const dirty = Boolean(resp) && (
    !sameDraft(draft, draftOf(resp))
    || password.replacing || Boolean(password.value)
  );
  const leaveGuard = usePageLeaveGuard(dirty);

  // Page-acceptance finish (A gaps): skeleton during identity/initial load.
  if (isAdmin === null) return <LoadingSkeleton variant="form" rows={4} />;
  if (!isAdmin) return null;
  // Transient load failure: give genuine admin a retry entry, rather than silently hiding.
  if (!resp) {
    if (!loadFailed) return <LoadingSkeleton variant="form" rows={4} />;
    return (
      <section className="legacy-email-load-failed ui-email-load-failed">
        <Notice tone="error" className="legacy-notice--mb10">{t("email_load_failed")}</Notice>
        <Button size="sm" onClick={() => void load()}>{t("email_retry")}</Button>
      </section>
    );
  }

  const tone: "good" | "warn" | "muted" =
    resp.configured === "team" ? "good" : resp.configured === "env" ? "warn" : "muted";
  const statusLabel =
    resp.configured === "team" ? t("email_status_team")
      : resp.configured === "env" ? t("email_status_env")
        : t("email_status_none");
  const labels: Record<EmailField, string> = {
    host: t("email_field_host"),
    port: t("email_field_port"),
    encryption: t("email_field_encryption"),
    user: t("email_field_user"),
    password: t("email_field_password"),
    from_addr: t("email_field_from"),
  };
  const edit = (next: (current: Draft) => Draft, ...fields: EmailField[]) => {
    setDraft(next);
    if (fields.some((field) => errors[field])) {
      setErrors((current) => ({ ...current, ...Object.fromEntries(fields.map((field) => [field, undefined])) }));
    }
  };

  // Field problems are named under the field when Save is clicked (config-form D1).
  const validate = (): Partial<Record<EmailField, string>> => {
    const found: Partial<Record<EmailField, string>> = {};
    if (!draft.host.trim()) found.host = t("email_err_smtp_host_required");
    // Which ports are allowed depends on the deployment (the outbound policy, checked by the server); here only the range.
    if (!Number.isInteger(draft.port) || draft.port < 1 || draft.port > 65535) found.port = t("email_err_smtp_port_range");
    const typed = password.value.trim();
    if (passwordSaved && password.replacing && !typed) {
      found.password = common("secret_replace_required", { field: labels.password, cancel: common("secret_cancel_replace") });
    }
    const hasPassword = Boolean(typed) || (passwordSaved && !password.replacing);
    if (encryptionMode(draft) === "plain" && (draft.user.trim() || hasPassword)) {
      found.encryption = t("email_plain_auth_error");
    } else if (draft.user.trim() && !hasPassword && !found.password) {
      found.password = t("email_err_smtp_password_required");
    }
    return found;
  };

  const updatePayload = () => ({
    host: draft.host, port: draft.port, user: draft.user,
    // An empty password keeps the saved one (admin_email_config.py); a typed one replaces it.
    password: password.value.trim(),
    from_addr: draft.from_addr, from_name: draft.from_name,
    tls: draft.port === 465 ? true : draft.tls,
  });

  /** Saves the draft; on a rejection, puts what belongs to a field under it and the rest in the save bar. */
  const saveDraft = async (): Promise<boolean> => {
    const found = validate();
    setErrors(found);
    setSaveError(null);
    if (Object.values(found).some(Boolean)) {
      focusFirstInvalid();
      return false;
    }
    setSaving(true);
    try {
      await putEmailConfig(updatePayload());
      await load(true);
      toast({ kind: "success", text: t("email_saved") });
      return true;
    } catch (e) {
      const keys = emailConfigErrorKeys(e);
      const fieldErrors: Partial<Record<EmailField, string>> = {};
      const rest: string[] = [];
      for (const key of keys) {
        const field = FIELD_OF_ERROR[key];
        if (field) fieldErrors[field] = t(key);
        else rest.push(t(key));
      }
      setErrors(fieldErrors);
      if (rest.length) setSaveError(rest.join(t("email_error_separator")));
      if (Object.keys(fieldErrors).length) focusFirstInvalid();
      return false;
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async () => {
    setTest({ state: "running", title: t("email_testing"), at: null });
    try {
      const result: EmailTestResult = await sendTestEmail();
      setTest(result.ok
        ? { state: "ok", title: t("email_test_ok"), at: new Date() }
        : { state: "failed", title: t(emailTestErrorKey(result.error_code)), at: new Date() });
    } catch (e) {
      setTest({ state: "failed", title: emailConfigErrorKeys(e).map((key) => t(key)).join(t("email_error_separator")), at: new Date(), error: e });
    }
  };

  const onSaveAndTest = async () => {
    if (await saveDraft()) await sendTest();
  };

  const onClear = async () => {
    setClearing(true);
    setClearError(null);
    try {
      await deleteEmailConfig();
      setTest(null);
      await load(true);
    } catch (e) {
      setClearError(emailConfigErrorKeys(e).map((key) => t(key)).join(t("email_error_separator")));
    } finally {
      setClearing(false);
    }
  };

  const applyFeishuPreset = () => {
    setFromTouched(false);
    edit((d) => ({
      ...d,
      host: "smtp.feishu.cn",
      port: 465,
      tls: true,
      from_name: d.from_name || PRODUCT_NAME,
      user: d.user || d.from_addr,
      from_addr: d.from_addr || d.user,
    }), "host", "port", "encryption");
  };

  const problems = (Object.keys(errors) as EmailField[]).filter((field) => errors[field]);
  const testing = test?.state === "running";
  const group = (id: string, title: string, description: string, children: ReactNode) => (
    <section className="ui-group ui-email-group" aria-labelledby={id}>
      <div className="ui-group-head">
        <h2 id={id} className="ui-group-title">{title}</h2>
        <p className="ui-group-desc">{description}</p>
      </div>
      <div className="ui-group-card">{children}</div>
    </section>
  );

  return (
    <div className={styles.form}>
      <section className="ui-group ui-email-group" aria-labelledby="email-effective-title">
        <div className="ui-group-head ui-group-head--aside">
          <div>
            <h2 id="email-effective-title" className="ui-group-title">{t("email_effective_title")}</h2>
            <p className="ui-group-desc">{t("email_effective_description")}</p>
          </div>
          <span className="ui-group-head__aside">
            <span className={`${styles.badge} ${tone === "good" ? styles.badgeGood : tone === "warn" ? styles.badgeWarn : styles.badgeMuted}`}>
              {statusLabel}
            </span>
            <Button size="sm" onClick={() => void sendTest()} disabled={testing || saving || resp.configured === "none"}>
              {testing ? t("email_testing") : t("email_send_test")}
            </Button>
          </span>
        </div>
        {test ? (
          <TestStatus state={test.state} title={test.title} detail={test.state === "running" ? undefined : t("email_test_hint")} checkedAt={test.at} error={test.error} />
        ) : (
          <p className="ui-group-footnote">{t("email_test_hint")}</p>
        )}
        {clearError ? <Notice tone="error">{clearError}</Notice> : null}
        {resp.configured === "none" ? <Notice tone="muted">{t("email_none_warning")}</Notice> : null}
        {resp.configured === "env" ? <Notice tone="muted">{t("email_env_notice")}</Notice> : null}
        {/* Clearing the team configuration is destructive: it sits apart from 发送测试邮件, last in the group. */}
        {resp.configured === "team" ? (
          <div className="ui-group-danger">
            <Button size="sm" variant="danger" onClick={() => setConfirmClear(true)} disabled={clearing || saving}>
              {t("email_clear")}
            </Button>
          </div>
        ) : null}
      </section>

      {group("email-connection-title", t("email_connection_title"), t("email_connection_description"), (
        <>
          <Field id="smtp-host" required label={labels.host} error={errors.host}>
            <div className={styles.hostControl}>
              <Input id="smtp-host" name="smtp-host" mono value={draft.host}
                placeholder="smtp.feishu.cn"
                onValueChange={(value) => edit((d) => ({ ...d, host: value }), "host")} />
              <Button size="sm" variant="ghost" onClick={applyFeishuPreset}>
                {t("email_preset_feishu")}
              </Button>
            </div>
          </Field>
          <Field id="smtp-port" required label={labels.port} hint={t("email_field_port_hint")} error={errors.port}>
            <NumberInput id="smtp-port" name="smtp-port" inputMode="numeric" width="compact"
              value={draft.port ? String(draft.port) : ""}
              onValueChange={(raw) => edit((d) => applyPort(Number(raw) || 0, d), "port", "encryption")} />
          </Field>
          <Field id="smtp-encryption" label={labels.encryption} error={errors.encryption}>
            <Select id="smtp-encryption" name="smtp-encryption"
              value={encryptionMode(draft)}
              onValueChange={(mode) => edit((d) => applyEncryptionMode(mode as EncryptionMode, d), "encryption", "port")}
              options={[
                { value: "ssl", label: t("email_encryption_ssl") },
                { value: "starttls", label: t("email_encryption_starttls") },
                { value: "plain", label: t("email_encryption_plain") },
              ]} />
          </Field>
          {encryptionMode(draft) === "plain" ? <Notice tone="muted" className="ui-email-card-notice">{t("email_plain_warning")}</Notice> : null}
        </>
      ))}

      {group("email-authentication-title", t("email_authentication_title"), t("email_authentication_description"), (
        <>
          <Field id="smtp-user" label={labels.user} error={errors.user}>
            <Input id="smtp-user" name="smtp-user" value={draft.user}
              autoComplete="username" spellCheck={false}
              placeholder="bowhead@company.com"
              onValueChange={(value) => edit((d) => ({
                ...d,
                user: value,
                from_addr: !fromTouched && (!d.from_addr || d.from_addr === d.user) ? value : d.from_addr,
              }), "user", "encryption", "password")} />
          </Field>
          <Field id="smtp-pass" label={labels.password}
            hint={passwordSaved ? undefined : t("email_field_password_hint")} error={errors.password}>
            <SecretInput
              name="smtp-pass"
              mono={false}
              value={password.value}
              onValueChange={(value) => { setPassword((current) => ({ ...current, value })); setErrors((current) => ({ ...current, password: undefined, encryption: undefined })); }}
              saved={passwordSaved ? {} : null}
              replacing={password.replacing}
              onReplacingChange={(replacing) => { setPassword({ replacing, value: "" }); setErrors((current) => ({ ...current, password: undefined })); }}
            />
          </Field>
        </>
      ))}

      {group("email-sender-title", t("email_sender_title"), t("email_sender_description"), (
        <>
          <Field id="smtp-from" label={labels.from_addr} hint={t("email_field_from_hint")} error={errors.from_addr}>
            <Input id="smtp-from" name="smtp-from" type="email"
              autoComplete="email" spellCheck={false} value={draft.from_addr}
              placeholder="no-reply@company.com"
              onValueChange={(value) => {
                setFromTouched(true);
                edit((d) => ({ ...d, from_addr: value }), "from_addr");
              }} />
          </Field>
          <Field id="smtp-fromname" label={t("email_field_from_name")}>
            <Input id="smtp-fromname" name="smtp-fromname"
              autoComplete="organization" value={draft.from_name}
              onValueChange={(value) => edit((d) => ({ ...d, from_name: value }))} />
          </Field>
        </>
      ))}

      <SaveBar
        dirty={dirty}
        saving={saving}
        failed={Boolean(saveError)}
        message={saveError ?? (problems.length ? common("fields_need_fix", { count: problems.length, fields: problems.map((field) => labels[field]).join(common("list_separator")) }) : undefined)}
        onSave={() => void saveDraft()}
        onDiscard={() => {
          setDraft(draftOf(resp));
          setPassword({ replacing: false, value: "" });
          setFromTouched(false);
          setErrors({});
          setSaveError(null);
        }}
        actions={dirty ? (
          <Button type="button" onClick={() => void onSaveAndTest()} disabled={saving || testing}>
            {t("email_save_and_test")}
          </Button>
        ) : undefined}
      />
      {leaveGuard}
      {confirmClear ? (
        <ConfirmDialog
          title={t("email_clear_confirm_title")}
          description={t("email_clear_confirm_description")}
          confirmLabel={t("email_clear_confirm")}
          cancelLabel={t("cancel")}
          busy={clearing}
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => {
            setConfirmClear(false);
            void onClear();
          }}
        />
      ) : null}
    </div>
  );
}
