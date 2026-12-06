"use client";

/**
 * Settings/Data Connections · team datarc connection management (ws-datarc-decouple P2b).
 *
 * team-admin manages the team's datarc BI connections (the registry the gateway resolves at
 * turn-start). Each card = one connection (name / base_url / key_hint / account / status) with
 * rotate-key + archive actions. Adding and replacing the key use one dialog with a "Test connection" dry-run (/validate).
 * The auth key is write-only — the backend never echoes it back (only key_hint = last 4).
 *
 * Backend gate is team_admin; a non-admin caller gets a 403 surfaced in the error banner.
 */

import { isNetworkFailure } from "@/lib/transport-error";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useLocale, useTranslations } from "next-intl";

import {
  type DatarcConnectionErrorCode,
  type DatarcConnection,
  type ValidateResult,
  createConnection,
  isDatarcConnectionErrorCode,
  listConnections,
  rotateConnectionKey,
  setConnectionStatus,
  validateConnection,
} from "@/lib/admin-datarc-connections-api";
import { ApiError } from "@/lib/api-client";
import { ErrorNotice } from "@/components/error-notice";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { focusFirstInvalid } from "@/components/ui/field-context";
import { Input } from "@/components/ui/input";
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import { SecretInput } from "@/components/ui/secret-input";
import { TestStatus } from "@/components/ui/test-status";
import { useDirtyCloseGuard } from "@/components/ui/use-dirty-close";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { Notice } from "@/components/ui/notice";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { SettingsHeaderSlot } from "@/components/settings/settings-shell";
import { EmptyState } from "@/components/ui/state-block";
import { DatarcMark } from "@/components/settings/data-source-icons";
import {
  projectTransportFailure,
  toErrorPresentation,
} from "@/lib/error-presentation";
import type { ErrorPresentation } from "@/lib/error-presentation";
import type { Locale } from "@/lib/locale";

type Modal =
  | { kind: "none" }
  | { kind: "add-datarc" }
  | { kind: "rotate"; conn: DatarcConnection };

type ConnectionOperation =
  | "load"
  | "update"
  | "create"
  | "rotate"
  | "validate";

const ERROR_MESSAGE_KEYS: Record<
  DatarcConnectionErrorCode,
  `errors.${DatarcConnectionErrorCode}`
> = {
  datarc_connection_auth_rejected:
    "errors.datarc_connection_auth_rejected",
  datarc_connection_configuration_invalid:
    "errors.datarc_connection_configuration_invalid",
  datarc_connection_create_failed:
    "errors.datarc_connection_create_failed",
  datarc_connection_load_failed:
    "errors.datarc_connection_load_failed",
  datarc_connection_not_found:
    "errors.datarc_connection_not_found",
  datarc_connection_secret_storage_unavailable:
    "errors.datarc_connection_secret_storage_unavailable",
  datarc_connection_store_unavailable:
    "errors.datarc_connection_store_unavailable",
  datarc_connection_unreachable:
    "errors.datarc_connection_unreachable",
  datarc_connection_update_failed:
    "errors.datarc_connection_update_failed",
  datarc_connection_url_rejected:
    "errors.datarc_connection_url_rejected",
  datarc_connection_validation_failed:
    "errors.datarc_connection_validation_failed",
};

const SHARED_ERROR_MESSAGE_KEYS: Readonly<Record<string, string>> = {
  insufficient_role: "errors.insufficient_role",
  entitlement_unavailable: "errors.entitlement_unavailable",
  over_grace: "errors.over_grace",
  suspended: "errors.suspended",
  needs_license: "errors.needs_license",
  tamper: "errors.tamper",
  clock_tamper: "errors.clock_tamper",
};

function useDatarcConnectionErrorPresentation() {
  const t = useTranslations("settings.datarc");
  // Pass the UI language unchanged: authorization-error explanations use that language's catalog (German no longer falls back to Chinese).
  const locale = useLocale() as Locale;

  return useCallback(
    (
      error: unknown,
      operation: ConnectionOperation,
    ): ErrorPresentation => {
      const genericMessage = t(`errors.${operation}_failed`);
      let presentation: ErrorPresentation;
      if (error instanceof ApiError) {
        presentation = toErrorPresentation(error, {
          locale,
          surface: "connection",
          allowedDisclosures: ["admin"],
          genericMessage,
          messageForCode: (code) => {
            if (isDatarcConnectionErrorCode(code)) {
              return t(ERROR_MESSAGE_KEYS[code]);
            }
            const sharedKey = SHARED_ERROR_MESSAGE_KEYS[code];
            return sharedKey ? t(sharedKey) : null;
          },
        });
      } else if (isNetworkFailure(error)) {
        presentation =
          projectTransportFailure(
            {
              phase: operation === "load" ? "receive" : "send",
              timeoutTriggered: false,
              userAborted: false,
              onlineHint:
                typeof navigator === "undefined"
                  ? undefined
                  : navigator.onLine,
            },
            {
              requestTimedOut: t("errors.request_timed_out"),
              serviceUnreachable: t("errors.service_unreachable"),
              retry: t("retry"),
            },
          ) ?? { message: genericMessage };
      } else {
        presentation = { message: genericMessage };
      }

      if (operation === "load") {
        return {
          ...presentation,
          action: {
            kind: "retry",
            label: t("retry"),
          },
        };
      }
      const { action: _discardedAction, ...withoutAction } = presentation;
      return withoutAction;
    },
    [locale, t],
  );
}

/**
 * The team's Datarc data sources. On its own route it puts 添加数据源 in the settings head; `embedded` inside the
 * Connections page's 团队连接 list (IA P2 C3) it leaves the head to that page, opens its add dialog when `addRequest`
 * changes, and reports how many data sources it lists through `onCount`.
 */
export function SettingsDatarcConnections({ embedded = false, addRequest = 0, onCount }: {
  embedded?: boolean;
  addRequest?: number;
  onCount?: (count: number) => void;
} = {}) {
  const t = useTranslations("settings.datarc");
  const presentError = useDatarcConnectionErrorPresentation();
  const presentErrorRef = useRef(presentError);
  presentErrorRef.current = presentError;
  const [items, setItems] = useState<DatarcConnection[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ErrorPresentation | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [modal, setModal] = useState<Modal>({ kind: "none" });

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    setLoadFailed(false);
    try {
      setItems(await listConnections(showArchived));
    } catch (e) {
      setError(presentErrorRef.current(e, "load"));
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, [showArchived]);

  useEffect(() => {
    refresh();
  }, [refresh]);
  useEffect(() => {
    if (!loading && !loadFailed) onCount?.(items.length);
  }, [items, loading, loadFailed, onCount]);
  // 添加连接 › 北极九章团队数据源 on the 团队连接 tab; the first render's value opens nothing.
  const lastAddRequest = useRef(addRequest);
  useEffect(() => {
    if (addRequest === lastAddRequest.current) return;
    lastAddRequest.current = addRequest;
    setModal({ kind: "add-datarc" });
  }, [addRequest]);

  const showActiveRule = !loading && !loadFailed && items.some((item) => item.status === "active");

  async function handleArchiveToggle(conn: DatarcConnection) {
    setError(null);
    setLoadFailed(false);
    try {
      await setConnectionStatus(conn.id, conn.status === "active" ? "archived" : "active");
      await refresh();
    } catch (e) {
      setError(presentError(e, "update"));
    }
  }

  const addButton = (
    <Button
      variant="primary"
      onClick={() => setModal({ kind: "add-datarc" })}
      disabled={loading}
    >
      {t("add_btn")}
    </Button>
  );
  return (
    <div className="legacy-ai-ds-root ai-ds">
      {/* The route draws the head (title, description) through the role check; Add Data Source is its only primary
       * action. */}
      {embedded ? null : <SettingsHeaderSlot actions={addButton} />}
      {showActiveRule ? (
        <Notice tone="info">
          {t("active_rule")}
        </Notice>
      ) : null}

      <div className="legacy-ai-ds-toolbar ai-toolbar">
        <label className="legacy-ai-ds-archived ai-check">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
          />
          {t("show_archived")}
        </label>
      </div>

      {embedded ? null : <h2 className="legacy-ai-ds-h2 ui-section-title ai-section-title">{t("current_list")}</h2>}

      {error && (
        <ErrorNotice
          message={error.message}
          action={error.action}
          diagnostics={error.diagnostics}
          surface="connection"
          onAction={loadFailed ? () => void refresh() : undefined}
        />
      )}

      <div className="legacy-ai-ds-list ai-card-list">
        {loading ? (
          <LoadingSkeleton label={t("loading")} />
        ) : loadFailed && items.length === 0 ? (
          null
        ) : items.length === 0 ? (
          <EmptyState layout="list" title={t("empty")} />
        ) : (
          items.map((c) => (
            <ConnectionCard
              key={c.id}
              conn={c}
              onRotate={() => setModal({ kind: "rotate", conn: c })}
              onArchiveToggle={() => handleArchiveToggle(c)}
            />
          ))
        )}
      </div>

      {modal.kind === "add-datarc" && (
        <ConnectionDialog
          onCancel={() => setModal({ kind: "none" })}
          onSaved={() => { setModal({ kind: "none" }); refresh(); }}
          hasActiveConnection={items.some((item) => item.status === "active")}
        />
      )}
      {modal.kind === "rotate" && (
        <ConnectionDialog
          conn={modal.conn}
          onCancel={() => setModal({ kind: "none" })}
          onSaved={() => { setModal({ kind: "none" }); refresh(); }}
          hasActiveConnection={items.some((item) => item.status === "active")}
        />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Connection card
// ─────────────────────────────────────────────────────────────

function ConnectionCard({
  conn, onRotate, onArchiveToggle,
}: {
  conn: DatarcConnection;
  onRotate: () => void;
  onArchiveToggle: () => void;
}) {
  const t = useTranslations("settings.datarc");
  const isActive = conn.status === "active";
  return (
    <div className={`legacy-ai-ds-card ai-source-card${isActive ? "" : " is-archived"}`}>
      <div className="legacy-ai-ds-card-mark"><DatarcMark /></div>
      <div className="legacy-ai-ds-card-body">
        <div className="legacy-ai-ds-card-head">
          <span className="legacy-ai-ds-card-name ai-source-name">
            {conn.name}
          </span>
          <span className={`legacy-ai-ds-status ai-source-status${isActive ? " is-active" : ""}`}>
            {isActive ? t("status_active") : t("status_archived")}
          </span>
        </div>
        <div className="legacy-ai-ds-card-meta ai-source-meta">
          {t("key_hint_label")}: <code className="legacy-ai-mono">
            {conn.key_hint ? `••••${conn.key_hint}` : "—"}
          </code>
          {" · "}
          {t("account_label")}: <code className="legacy-ai-mono">
            {conn.account_uid || "—"}
          </code>
        </div>
        <div className="legacy-ai-ds-card-url ai-source-url">
          {conn.base_url}
        </div>
      </div>
      {/* Card Rotate Key and Archive actions live in the row-end “⋯” (decisions 3, 5). */}
      <RowActionsMenu
        label={t("more_actions_for", { name: conn.name })}
        actions={[
          { id: "rotate", label: t("rotate"), onSelect: onRotate },
          { id: "archive", label: isActive ? t("archive") : t("unarchive"), onSelect: onArchiveToggle },
        ]}
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Connection dialog: one form for adding a connection and replacing its key
// ─────────────────────────────────────────────────────────────

type TestState =
  | { state: "idle" }
  | { state: "running" }
  | { state: "ok"; title: string; checkedAt: Date; usedNewKey: boolean }
  | { state: "failed"; error: ErrorPresentation; checkedAt: Date }
  | { state: "stale" };

type DialogErrors = Partial<Record<"name" | "baseUrl" | "authKey" | "activation", string>>;

/**
 * Add (`conn` absent): every field can be filled in. Replace key (`conn` given): name, address and account are shown
 * read-only, because the connection keeps them (PATCH only takes the key), and the key opens in the replace state.
 * 测试连接 dry-runs what the form holds (`/validate`, no side effects); 保存 does not test.
 */
function ConnectionDialog({
  conn, onCancel, onSaved, hasActiveConnection,
}: {
  conn?: DatarcConnection;
  onCancel: () => void;
  onSaved: () => void;
  hasActiveConnection: boolean;
}) {
  const t = useTranslations("settings.datarc");
  const presentError = useDatarcConnectionErrorPresentation();
  const editing = Boolean(conn);
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [authKey, setAuthKey] = useState("");
  const [replacing, setReplacing] = useState(editing);
  const [accountUid, setAccountUid] = useState("");
  const [activation, setActivation] = useState<"active" | "archived" | null>(
    hasActiveConnection && !editing ? null : "active",
  );
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<ErrorPresentation | null>(null);
  const [errors, setErrors] = useState<DialogErrors>({});
  const [test, setTest] = useState<TestState>({ state: "idle" });

  const targetUrl = (conn?.base_url ?? baseUrl).trim();
  const targetAccount = (conn?.account_uid ?? accountUid).trim();
  const key = authKey.trim();
  const dirty = editing
    ? key !== ""
    : Boolean(name.trim() || baseUrl.trim() || key || accountUid.trim() || (hasActiveConnection && activation));
  const { requestClose, guardDialog } = useDirtyCloseGuard(dirty && !busy, onCancel);

  // A result describes the fields it was run with; editing them afterwards makes it stale.
  const markEdited = (field?: keyof DialogErrors) => {
    if (field) setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));
    setTest((current) => (current.state === "ok" || current.state === "failed" ? { state: "stale" } : current));
  };

  async function onTest() {
    const nextErrors: DialogErrors = {};
    if (!targetUrl) nextErrors.baseUrl = t("modal.base_url_required");
    if (!key) nextErrors.authKey = editing ? t("modal.auth_key_required_to_test") : t("modal.auth_key_required");
    setErrors(nextErrors);
    if (nextErrors.baseUrl || nextErrors.authKey) {
      focusFirstInvalid();
      return;
    }
    setTest({ state: "running" });
    try {
      const r: ValidateResult = await validateConnection({
        base_url: targetUrl, auth_key: key, account_uid: targetAccount || undefined,
      });
      const count = r.project_count ?? r.workspace_count ?? 0;
      // embed-via-openapi: advisory suffix — older gateways omit `embed` (no suffix then)
      const embedSuffix =
        r.embed == null
          ? ""
          : ` · ${t(r.embed.available ? "validate_embed_on" : "validate_embed_off")}`;
      setTest({ state: "ok", title: t("validate_ok", { count }) + embedSuffix, checkedAt: new Date(), usedNewKey: editing });
    } catch (e) {
      setTest({ state: "failed", error: presentError(e, "validate"), checkedAt: new Date() });
    }
  }

  async function onSave() {
    const nextErrors: DialogErrors = {};
    if (!editing) {
      if (!name.trim()) nextErrors.name = t("modal.name_required");
      if (!baseUrl.trim()) nextErrors.baseUrl = t("modal.base_url_required");
      if (activation === null) nextErrors.activation = t("modal.activation_required");
    }
    if ((!editing || replacing) && !key) nextErrors.authKey = t("modal.auth_key_required");
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) {
      focusFirstInvalid();
      return;
    }
    if (editing && !replacing) {
      onCancel();
      return;
    }
    setSaveError(null);
    setBusy(true);
    try {
      if (conn) {
        await rotateConnectionKey(conn.id, key);
      } else {
        await createConnection({
          name: name.trim(),
          base_url: baseUrl.trim(),
          auth_key: key,
          account_uid: accountUid.trim() || undefined,
          status: activation ?? "active",
        });
      }
      onSaved();
    } catch (e) {
      setSaveError(presentError(e, editing ? "rotate" : "create"));
    } finally {
      setBusy(false);
    }
  }

  const testStatus =
    test.state === "running" ? (
      <TestStatus state="running" title={t("modal.test_running")} surface="connection" />
    ) : test.state === "ok" ? (
      <TestStatus
        state="ok"
        title={test.title}
        detail={test.usedNewKey ? t("modal.test_used_new_key") : undefined}
        checkedAt={test.checkedAt}
        surface="connection"
      />
    ) : test.state === "failed" ? (
      <TestStatus state="failed" title={test.error.message} checkedAt={test.checkedAt} error={test.error} surface="connection" />
    ) : test.state === "stale" ? (
      <TestStatus state="stale" title={t("modal.test_stale")} surface="connection" />
    ) : null;

  return (
    <>
      <Dialog
        title={conn ? t("modal.rotate_title", { name: conn.name }) : t("modal.add_title")}
        onClose={requestClose}
        busy={busy}
        footer={
          <>
            <span className="ui-dialog-footer-start">
              <Button onClick={() => void onTest()} disabled={busy} loading={test.state === "running"}>
                {t("modal.validate")}
              </Button>
            </span>
            <Button onClick={requestClose} disabled={busy}>
              {t("modal.cancel")}
            </Button>
            <Button variant="primary" onClick={() => void onSave()} loading={busy}>
              {t("modal.save")}
            </Button>
          </>
        }
      >
        {testStatus}
          {!editing && hasActiveConnection ? (
            <Field id="settings-datarc-activation" label={t("modal.active_choice_title")} hint={t("modal.active_choice_hint")} error={errors.activation}>
              <RadioGroup
                className="ui-choice-list"
                orientation="vertical"
                value={activation}
                busy={busy}
                onValueChange={(next) => {
                  setActivation(next as "active" | "archived");
                  setErrors((current) => ({ ...current, activation: undefined }));
                }}
              >
                <Radio value="archived" className="ui-choice">
                  <span className="ui-choice__title">{t("modal.active_choice_preserve")}</span>
                  <span className="ui-choice__hint">{t("modal.active_choice_preserve_hint")}</span>
                </Radio>
                <Radio value="active" className="ui-choice">
                  <span className="ui-choice__title">{t("modal.active_choice_replace")}</span>
                  <span className="ui-choice__hint">{t("modal.active_choice_replace_hint")}</span>
                </Radio>
              </RadioGroup>
            </Field>
          ) : null}
          {conn ? (
            <>
              <Field id="settings-datarc-name" label={t("modal.name")} readOnly={{}}>
                {conn.name}
              </Field>
              <Field id="settings-datarc-base-url" label={t("modal.base_url")} readOnly={{ reason: t("modal.base_url_locked") }}>
                <span className="bh-mono">{conn.base_url}</span>
              </Field>
            </>
          ) : (
            <>
              <Field id="settings-datarc-name" label={t("modal.name")} error={errors.name}>
                <Input
                  name="connection_name"
                  value={name}
                  placeholder="datarc-prod"
                  onValueChange={(next) => {
                    setName(next);
                    markEdited("name");
                  }}
                />
              </Field>
              <Field id="settings-datarc-base-url" label={t("modal.base_url")} error={errors.baseUrl}>
                <Input
                  name="base_url"
                  type="url"
                  mono
                  value={baseUrl}
                  placeholder="https://your-datarc.example"
                  onValueChange={(next) => {
                    setBaseUrl(next);
                    markEdited("baseUrl");
                  }}
                />
              </Field>
            </>
          )}
          <Field
            id="settings-datarc-auth-key"
            label={t("modal.auth_key")}
            hint={conn && replacing ? t("modal.rotate_hint", { hint: conn.key_hint }) : t("modal.auth_key_hint")}
            error={errors.authKey}
          >
            <SecretInput
              name="auth_key"
              value={authKey}
              onValueChange={(next) => {
                setAuthKey(next);
                markEdited("authKey");
              }}
              saved={conn ? { hint: t("modal.key_saved_hint", { hint: conn.key_hint }) } : null}
              replacing={replacing}
              onReplacingChange={(next) => {
                setReplacing(next);
                setErrors((current) => ({ ...current, authKey: undefined }));
                // A result from a typed key says nothing about the saved one.
                setTest({ state: "idle" });
              }}
              disabled={busy}
            />
          </Field>
          {conn ? (
            <Field id="settings-datarc-account-uid" label={t("modal.account_uid")} readOnly={{}}>
              {conn.account_uid ? <span className="bh-mono">{conn.account_uid}</span> : t("modal.account_uid_empty")}
            </Field>
          ) : (
            <Field id="settings-datarc-account-uid" label={t("modal.account_uid")} marker="optional">
              <Input
                name="account_uid"
                mono
                value={accountUid}
                onValueChange={(next) => {
                  setAccountUid(next);
                  markEdited();
                }}
              />
            </Field>
          )}
          {saveError && (
            <ErrorNotice
              message={saveError.message}
              diagnostics={saveError.diagnostics}
              surface="connection"
            />
          )}
      </Dialog>
      {guardDialog}
    </>
  );
}
