"use client";

/**
 * /settings/tools — unified Tools management (tools-management-page sprint WP3)
 *
 * Manage team external tool sources available to agents (OpenAPI sources + remote MCP servers).
 * User terms (Q3 decision 2026-07-14): Data sources managed in team settings; currently Datarc supported.
 * Tool source = team_tool_source (this page); never conflate the terms.
 * Mental model: one source = N operations; admin manages source/selects imported operations.
 * OpenAPI/MCP cards share actions: enable/disable / validate / edit / delete / expand operation list.
 * MCP cards also offer Refresh Tool List (source-refresh-dialog.tsx: preview the server diff, then apply)
 * and Choose Tools (source-tool-selection-dialog.tsx: re-pick imported tools from the latest snapshot).
 * OAuth MCP also has Authorize (WP2b-3): click → backend initiates authorization → browser to OAuth provider
 * → callback redirects here with ?oauth=success|error (top banner; success refreshes tools).
 *
 * Covers list / patch(enable·rename·credentials) / validate / delete / authorize; creation uses existing CreateToolCard
 * (OpenAPI/open MCP connected; OAuth MCP create-and-authorize wizard awaiting design).
 *
 * Page footer also shows read-only **built-in Tools** (capability-surface-audit 2026-09-06 step 2):
 * previously external sources only, no place to see Bowhead's own capabilities,
 * so zero built-in usage was no demand signal (7 of 35 had zero calls over 120 days).
 * Data from `tool_aliases.yaml` generated table, shared with steps/chips/agent creation options;
 * only manifest entries with `kind: "tool"` are listed (system parts are hidden).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { fetchMe } from "@/lib/auth-api";
import type { UsageCounts } from "@/lib/builtin-resources-api";
import { formatDateTime } from "@/lib/locale";
import { DatarcMark, PowerBiMark, TavilyMark } from "@/components/settings/data-source-icons";
import { SettingsDatarcConnections } from "@/components/settings/datarc-connections";
import { TEAM_DATA_SOURCE_FOCUS, connectionLanding } from "@/lib/connections-paths";
import { withoutNextRouterHistoryMarkers } from "@/lib/url-session-nav";
import { BackLink } from "@/components/ui/back-link";
import { ShopifyToolSection } from "@/components/settings/tools/shopify-tool-section";
import { PowerBiToolSection } from "@/components/settings/tools/powerbi-tool-section";
import { GoogleMark, GoogleWorkspaceToolSection } from "@/components/settings/tools/google-workspace-tool-section";
import { SourceRefreshDialog } from "@/components/settings/tools/source-refresh-dialog";
import {
  SourceToolSelectionDialog,
  type ToolSelectionSaved,
} from "@/components/settings/tools/source-tool-selection-dialog";
import { SourceN8nWorkflowsDialog } from "@/components/settings/tools/source-n8n-workflows-dialog";
import { SourceToolCategoryDialog } from "@/components/settings/tools/source-tool-category-dialog";
import type { ToolSourceRefreshResult } from "@/lib/team-tool-source-refresh-api";
import {
  configureTavily,
  createDatarcTool,
  deleteDatarcTool,
  listBuiltinTools,
  refreshDatarcScope,
  setDatarcEnabled,
  setTavilyEnabled,
  updateDatarcTool,
  type TeamBuiltinTool,
} from "@/lib/team-builtin-tools-api";

import {
  authorizeSource,
  deleteSource,
  getSourceUsage,
  listSources,
  patchSource,
  previewSourceImpact,
  validateSource,
  TeamToolApiError,
  teamMcpOAuthRecovery,
  type AuthType,
  type TeamToolSourcePublic,
  type ResourceChangeImpact,
  type ValidateResult,
} from "@/lib/team-tool-sources-api";
import {
  ResourceUsageDrawer,
  UsageSummaryInline,
} from "@/components/settings/resource-usage";
import { CapabilityRepairContext } from "@/components/settings/capability-repair-context";
import { CreateToolCard } from "@/components/canvas/sections/create-tool-card";
import { useConnectorPresets } from "@/lib/use-connector-presets";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { focusFirstInvalid } from "@/components/ui/field-context";
import { Input } from "@/components/ui/input";
import { SecretInput } from "@/components/ui/secret-input";
import { Segment, SegmentedControl } from "@/components/ui/segmented-control";
import { useDirtyCloseGuard } from "@/components/ui/use-dirty-close";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { Notice } from "@/components/ui/notice";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { SourceKindBadge, SourceRow, SourceStatusToggle } from "./source-row";
import { formatDateYMD } from "@/lib/format";
import { DialogShell, Dialog } from "@/components/ui/dialog";
import { FilterMenuButton } from "@/components/ui/filter-menu-button";
import { SettingsPageHeader } from "@/components/shell/page-frame";
import { useSettingsHeaderSlot } from "@/components/shell/settings-header-slot";
import { AppLink } from "@/components/ui/button-link";
import {
  AlertTriangle,
  Check,
  Lock,
  RefreshCw,
  Search,
} from "@/components/icons";
import { useAppRouter } from "@/lib/use-app-router";
import { appPath } from "@/lib/base-path";
import { teamSettingsPath } from "@/lib/team-settings-paths";
import { randomUuid } from "@/lib/random-id";
import { CharIconText } from "@/components/char-icon";
import { withHttpFailureReason } from "@/lib/user-facing-error";
import { builtinServiceCount, teamConnectionCount } from "@/lib/team-connection-count";

// Semantic colors (mockup: MCP blue/OpenAPI purple, low-saturation strokes). All user-facing technical identifiers mono.
// Kind badges (MCP --c-info, OpenAPI --c-accent) moved to styles/ui-controls-legacy.css .legacy-badge-tool-kind.

type SourceEditPatch = { name?: string; auth_type?: AuthType; auth?: Record<string, string> | null };

type PendingImpact = {
  source: TeamToolSourcePublic;
  // "remove_auth": an edit that switches credentials to none, which the server protects.
  action: "disable" | "delete" | "remove_auth";
  impact: ResourceChangeImpact;
  idempotencyKey: string;
  patch?: SourceEditPatch;
};

function newIdempotencyKey(): string {
  return randomUuid();
}

function formatScopeTimestamp(value: string | null | undefined, locale: string): string | null {
  if (!value) return null;
  return formatDateTime(value, locale, { dateStyle: "medium" }) || value;
}

function ScopeChips({ values, empty }: { values: string[]; empty: string }) {
  if (values.length === 0) return <span className="legacy-tools-scope-empty">{empty}</span>;
  return (
    <div className="legacy-tools-scope-chips">
      {values.map((value, index) => (
        <span
          key={`${value}-${index}`}
          translate="no"
          className="legacy-badge-tool-scope"
        >
          {value}
        </span>
      ))}
    </div>
  );
}

function DatarcScopePanel({
  tool,
  refreshing,
  onRefresh,
}: {
  tool: TeamBuiltinTool;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const t = useTranslations("settings.tools");
  const locale = useLocale();
  const verified = tool.scope_state === "verified";
  const permissions = tool.scope.permissions?.length
    ? tool.scope.permissions
    : [t("datarc_scope_unrestricted")];
  const toolNames = tool.supported_tools.map((name) => t(`datarc_tool_${name}`));
  const workspaces = tool.scope.workspaces ?? [];
  const visibleWorkspaces = workspaces.slice(0, 50);
  const hiddenWorkspaceCount = workspaces.length - visibleWorkspaces.length;
  const expiry = formatScopeTimestamp(tool.scope.expired_at, locale);
  const checked = formatScopeTimestamp(tool.scope_checked_at, locale);

  return (
    <section
      aria-labelledby="datarc-scope-title" className="legacy-tools-scope"
    >
      <div className={`legacy-tools-scope-head${verified ? " is-verified" : ""}`}>
        <div className="legacy-tools-scope-headmain">
          <span aria-hidden="true" className={`legacy-tools-scope-mark${verified ? " is-verified" : ""}`}>
            {verified ? <Check size={14} /> : <Lock size={14} />}
          </span>
          <div className="legacy-tools-scope-headtext">
            <strong id="datarc-scope-title" className="legacy-tools-scope-title">{t("datarc_scope_title")}</strong>
            <span aria-live="polite" className={`legacy-tools-scope-status${verified ? " is-verified" : ""}`}>
              {verified ? t("datarc_scope_verified") : t(`datarc_scope_status_${tool.scope_state}`)}
            </span>
          </div>
        </div>
        <Button variant="secondary" onClick={onRefresh} disabled={refreshing}>
          <span className="legacy-tools-inline-icon"><RefreshCw size={12} aria-hidden="true" />{refreshing ? t("datarc_scope_refreshing") : t("datarc_scope_refresh")}</span>
        </Button>
      </div>

      {!verified ? (
        <p className="legacy-tools-scope-status-text">
          {t(`datarc_scope_${tool.scope_state}`)}
        </p>
      ) : (
        <div className="legacy-tools-scope-body">
          <div className="legacy-tools-scope-grid">
            <div>
              <div className="legacy-tools-scope-label">{t("datarc_scope_permissions")}</div>
              <ScopeChips values={permissions} empty={t("datarc_scope_no_tools")} />
            </div>
            <div>
              <div className="legacy-tools-scope-label">{t("datarc_scope_tools")}</div>
              <ScopeChips values={toolNames} empty={t("datarc_scope_no_tools")} />
            </div>
          </div>

          <details className="legacy-tools-scope-ws">
            <summary className="legacy-tools-scope-ws-summary">
              {t("datarc_scope_workspace_count", { count: workspaces.length })}
            </summary>
            <div className="legacy-tools-scope-ws-list">
              <ScopeChips values={visibleWorkspaces.map((workspace) => workspace.name)} empty={t("datarc_scope_no_workspaces")} />
              {hiddenWorkspaceCount > 0 ? <p className="legacy-tools-scope-ws-more">{t("datarc_scope_workspace_more", { count: hiddenWorkspaceCount })}</p> : null}
            </div>
          </details>

          <dl className="legacy-tools-scope-meta">
            {expiry ? <div><dt className="legacy-tools-scope-meta-term">{t("datarc_scope_expiry")}</dt><dd className="legacy-tools-scope-meta-value">{expiry}</dd></div> : null}
            {checked ? <div><dt className="legacy-tools-scope-meta-term">{t("datarc_scope_checked")}</dt><dd className="legacy-tools-scope-meta-value">{checked}</dd></div> : null}
          </dl>
        </div>
      )}
    </section>
  );
}

function AuthBadge({ source }: { source: TeamToolSourcePublic }) {
  const t = useTranslations("settings.tools");
  if (source.auth_type === "oauth" && (source.oauth_authorized === false || source.oauth_sign_in_ended)) {
    return null;
  }
  if (source.auth_type === "none" || !source.has_auth) {
    return <span className="legacy-ai-tools-auth ai-tools-auth">{t("auth_none")}</span>;
  }
  const label = source.auth_type === "oauth" ? t("auth_oauth") : t("auth_configured");
  return (
    <span className="legacy-ai-tools-auth is-set ai-tools-auth">
      <Lock size={10} /> {label}
    </span>
  );
}

/** The element id of a connection's row, for a landing link to scroll to. */
function sourceAnchor(id: string): string {
  return `team-connection-${id}`;
}

function SourceCard({
  source,
  landed = false,
  expanded,
  matchingOperationIds,
  validateState,
  busy,
  toggleRef,
  onToggleExpand,
  onToggleStatus,
  onOpenUsage,
  onOpenOperationUsage,
  onValidate,
  onRefresh,
  onChooseTools,
  onConfirmCategories,
  onN8nWorkflows,
  onAuthorize,
  onEdit,
  onDelete,
}: {
  source: TeamToolSourcePublic;
  expanded: boolean;
  matchingOperationIds: string[];
  validateState?: "pending" | ValidateResult;
  busy: boolean;
  toggleRef: (node: HTMLButtonElement | null) => void;
  onToggleExpand: () => void;
  onToggleStatus: () => void;
  onOpenUsage: () => void;
  onOpenOperationUsage: (operationId: string) => void;
  onValidate: () => void;
  /** Open the refresh preview; `returnFocusTo` is the control that gets focus back on close. */
  onRefresh: (returnFocusTo: HTMLElement | null) => void;
  /** Open Choose Tools; `returnFocusTo` is the control that gets focus back on close. */
  onChooseTools: (returnFocusTo: HTMLElement | null) => void;
  /** Confirm tool categories; present only when requester confirmation is enabled. */
  onConfirmCategories?: (returnFocusTo: HTMLElement | null) => void;
  /** Approve n8n workflows as tools; present only for an n8n source with the feature on. */
  onN8nWorkflows?: (returnFocusTo: HTMLElement | null) => void;
  onAuthorize: () => void;
  onEdit: () => void;
  onDelete: () => void;
  /** The row a link from the Tools page opened. */
  landed?: boolean;
}) {
  const t = useTranslations("settings.tools");
  const usageText = useTranslations("resource_usage");
  const off = source.status === "disabled";
  const isOauth = source.auth_type === "oauth";
  const neverAuthorized = isOauth && !(source.oauth_authorized ?? source.tools_count > 0);
  const needsAuth = neverAuthorized || (isOauth && source.oauth_sign_in_ended === true);
  // Only MCP sources can re-list tools; an OAuth source must be authorized before it can list anything.
  const canRefresh = source.kind === "mcp" && !needsAuth;
  // Choosing needs a saved tool list to pick from.
  const canChooseTools = source.kind === "mcp" && source.tools_count > 0;
  // An n8n source may import no raw tool at all: its approved workflows are its tools.
  const canApproveN8n = Boolean(onN8nWorkflows) && !needsAuth;
  const needsSelection = isOauth && !needsAuth && source.op_count === 0 && !canApproveN8n;
  const managementActionsRef = useRef<HTMLDivElement>(null);
  const operationsId = `tool-source-operations-${source.id}`;
  const hasOperationMatches = matchingOperationIds.length > 0;
  const visibleOperationIds = expanded ? source.selected_op_ids : matchingOperationIds;
  const menuTrigger = () => managementActionsRef.current?.querySelector<HTMLElement>(".ui-row-more") ?? null;
  return (
    <SourceRow
      id={sourceAnchor(source.id)}
      landed={landed}
      name={source.name}
      off={off}
      badges={
        <>
          <SourceKindBadge kind={source.kind} />
          <AuthBadge source={source} />
          {needsAuth ? <span className="legacy-ai-tools-pill is-accent ai-tools-pill">{t("oauth_needs_auth")}</span> : null}
          {needsSelection && canChooseTools ? <span className="legacy-ai-tools-pill is-accent ai-tools-pill">{t("oauth_setup_pending")}</span> : null}
        </>
      }
      note={source.oauth_workspace_name ? <p className="legacy-ai-tools-card-meta">{t("oauth_workspace", { name: source.oauth_workspace_name })}</p> : null}
      meta={[
        <span key="url" className="legacy-ai-tools-card-url ai-tools-card-url">
          {source.base_url}
        </span>,
        // WP2b-3c: show imported/total when more tools exist than were selected for import (e.g. an authorized
        // OAuth/MCP source with 5 selected of 11 enumerated); otherwise show the imported count.
        <span key="count">
          {neverAuthorized
            ? t("exposed_pending")
            : source.tools_count > source.op_count
              ? t("exposed_of", { n: source.op_count, total: source.tools_count })
              : t("exposed", { n: source.op_count })}
        </span>,
        <span key="updated">{t("updated", { date: formatDateYMD(source.updated_at) })}</span>,
      ]}
      extra={
        <>
          <UsageSummaryInline summary={source.usage_summary} onOpen={onOpenUsage} current={toolUsageParts(source.tool_usage, usageText)} />
          {validateState ? (
            <div className="legacy-ai-tools-validate">
              {validateState === "pending" ? (
                <span className="legacy-ai-tools-vstate">{t("validating")}</span>
              ) : validateState.reachable === false ? (
                <span className="legacy-ai-tools-vstate is-icon is-err">
                  <AlertTriangle size={13} /> {t("unreachable")}
                </span>
              ) : validateState.reachable === true && validateState.result?.error_kind === "upstream_auth" ? (
                // credential-readiness §19 follow-up: an auth-rejected credential DID reach
                // the upstream (reachable), but a green check would hide exactly what the
                // admin came here to find out — split it into an amber credential state.
                <span data-testid="validate-auth-rejected" className="legacy-ai-tools-vstate is-icon is-warn">
                  <AlertTriangle size={13} /> {t("reachable_auth_rejected")}
                </span>
              ) : validateState.reachable === true ? (
                <span className="legacy-ai-tools-vstate is-icon is-ok">
                  <Check size={13} /> {t("reachable")}
                </span>
              ) : (
                // reachable === null: distinguish write-only (skipped) from inconclusive
                // (needs_params / tool_error / protocol — probe never touched the wire).
                <span className="legacy-ai-tools-vstate">
                  {validateState.result?.error_kind === "skipped_write" ? t("validate_skipped") : t("validate_inconclusive")}
                </span>
              )}
            </div>
          ) : null}
        </>
      }
      primaryAction={
        isOauth && needsAuth ? (
          <Button className="tool-source-card-action" size="sm" variant="primary" onClick={onAuthorize} disabled={busy}>
            <Lock size={13} /> {t("action_authorize")}
          </Button>
        ) : needsSelection ? (
          <Button
            className="tool-source-card-action"
            size="sm"
            variant="primary"
            disabled={busy}
            onClick={(event) => {
              if (canChooseTools) onChooseTools(event.currentTarget);
              else onRefresh(event.currentTarget);
            }}
          >
            {t(canChooseTools ? "action_choose_tools" : "action_refresh_tools")}
          </Button>
        ) : null
      }
      menu={{
        label: t("more_actions_for", { name: source.name }),
        pending: busy,
        containerRef: managementActionsRef,
        actions: [
          ...(isOauth && !needsAuth ? [{ id: "reauthorize", label: t("action_reauthorize"), disabled: busy, onSelect: onAuthorize }] : []),
          { id: "validate", label: t("action_validate"), disabled: busy, onSelect: onValidate },
          // The menu item unmounts with the menu; focus returns to the "⋯" trigger.
          ...(canRefresh && (!needsSelection || canChooseTools)
            ? [{ id: "refresh", label: t("action_refresh_tools"), disabled: busy, onSelect: () => onRefresh(menuTrigger()) }]
            : []),
          ...(canChooseTools && !needsSelection
            ? [{ id: "choose-tools", label: t("action_choose_tools"), disabled: busy, onSelect: () => onChooseTools(menuTrigger()) }]
            : []),
          ...(canApproveN8n && onN8nWorkflows
            ? [{ id: "n8n-workflows", label: t("n8n_action"), disabled: busy, onSelect: () => onN8nWorkflows(menuTrigger()) }]
            : []),
          ...(canChooseTools && onConfirmCategories
            ? [{ id: "confirm-categories", label: t("category_action"), disabled: busy, onSelect: () => onConfirmCategories(menuTrigger()) }]
            : []),
          { id: "edit", label: t("action_edit"), disabled: busy, onSelect: onEdit },
          { id: "delete", label: t("action_delete"), danger: true, disabled: busy, onSelect: onDelete },
        ],
      }}
      availability={{
        label: off || neverAuthorized ? t("status_disabled") : t("status_enabled"),
        // WP2b-3c: a never-authorized OAuth source has 0 tools → can't be enabled. An ended sign-in keeps its
        // switch: the administrator may still turn the source off while re-authorizing.
        control: (
          <SourceStatusToggle
            on={!off && !neverAuthorized}
            busy={busy}
            disabled={off && (needsAuth || needsSelection)}
            label={t("toggle_aria", { name: source.name })}
            buttonRef={toggleRef}
            onToggle={onToggleStatus}
          />
        ),
      }}
      expand={{ expanded, controlsId: operationsId, expandLabel: t("expand"), collapseLabel: t("collapse"), onToggle: onToggleExpand }}
      detail={
        expanded || hasOperationMatches ? (
          <>
            <div className="legacy-ai-tools-ops-label ai-tools-ops-label">
              {expanded ? t("expand_exposed", { n: source.op_count }) : t("search_operation_matches", { n: matchingOperationIds.length })}
            </div>
            {visibleOperationIds.length ? (
              <div className="legacy-ai-chip-row">
                {visibleOperationIds.map((op) =>
                  source.usage_summary !== undefined ? (
                    <button
                      type="button"
                      key={op}
                      onClick={() => onOpenOperationUsage(op)}
                      className={`legacy-ai-tools-op is-button ai-tools-op${matchingOperationIds.includes(op) ? " is-match" : ""}`}
                    >
                      {op}
                    </button>
                  ) : (
                    <span key={op} className={`legacy-ai-tools-op ai-tools-op${matchingOperationIds.includes(op) ? " is-match" : ""}`}>
                      {op}
                    </span>
                  ),
                )}
              </div>
            ) : (
              <div className="legacy-ai-tools-ops-empty">{t("expand_empty")}</div>
            )}
          </>
        ) : null
      }
    />
  );
}

// ── Edit dialog: the same fields as create (name, read-only address, auth, credential); tool reselection lives in Choose Tools ──
const EDIT_AUTH_TYPES: AuthType[] = ["none", "bearer", "api_key"];

function EditDialog({
  source,
  busy,
  error,
  onClose,
  onSave,
}: {
  source: TeamToolSourcePublic;
  busy: boolean;
  /** Save failure, shown in the dialog so it is not hidden behind it. */
  error?: string | null;
  onClose: () => void;
  onSave: (patch: SourceEditPatch) => void;
}) {
  const t = useTranslations("settings.tools");
  const isOauth = source.auth_type === "oauth";
  const initialAuth = ((source.auth_type as AuthType) || "none") as AuthType;
  // Basic stays selectable only on sources that already use it; create offers none / Bearer / API Key.
  const authOptions = EDIT_AUTH_TYPES.includes(initialAuth) ? EDIT_AUTH_TYPES : [...EDIT_AUTH_TYPES, initialAuth];
  const [name, setName] = useState(source.name);
  const [authType, setAuthType] = useState<AuthType>(initialAuth);
  const [replacing, setReplacing] = useState(false);
  const [secret, setSecret] = useState("");
  const [errors, setErrors] = useState<{ name?: string; secret?: string }>({});

  const authChanged = authType !== initialAuth;
  const hasSavedSecret = source.has_auth && initialAuth !== "none" && !authChanged;
  // The server stores whatever is sent, an empty value included, so a new or replaced credential must be filled in.
  const needsSecret = authType !== "none" && (!hasSavedSecret || replacing);
  const nameChanged = name.trim() !== source.name;
  const dirty = nameChanged || authChanged || (replacing && secret !== "");
  const { requestClose, guardDialog } = useDirtyCloseGuard(dirty && !busy, onClose);
  // A field's error goes away as soon as that field is edited; Save checks again.
  const clearError = (field: "name" | "secret") => setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));

  const submit = () => {
    const nextErrors: { name?: string; secret?: string } = {};
    if (!name.trim()) nextErrors.name = t("edit_name_required");
    if (!isOauth && needsSecret && !secret.trim()) nextErrors.secret = t("edit_secret_required");
    setErrors(nextErrors);
    if (nextErrors.name || nextErrors.secret) {
      focusFirstInvalid();
      return;
    }
    const patch: SourceEditPatch = {};
    if (nameChanged) patch.name = name.trim();
    if (!isOauth && (authChanged || replacing)) {
      patch.auth_type = authType;
      patch.auth = authType === "none" ? null : { value: secret };
    }
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    onSave(patch);
  };

  const authLabel = (value: AuthType) =>
    value === "none" ? t("auth_opt_none") : value === "bearer" ? "Bearer" : value === "api_key" ? "API Key" : value === "basic" ? "Basic" : "OAuth";

  return (
    <>
      <Dialog
        title={t("edit_title_plain")}
        onClose={requestClose}
        busy={busy}
        footer={
          <>
            <Button onClick={requestClose} disabled={busy}>
              {t("cancel")}
            </Button>
            <Button variant="primary" onClick={submit} loading={busy}>
              {t("save")}
            </Button>
          </>
        }
      >
        <Field id="edit-tool-name" label={t("edit_name_label")} error={errors.name}>
          <Input
            name="edit_tool_name"
            value={name}
            onValueChange={(next) => {
              setName(next);
              clearError("name");
            }}
          />
        </Field>
        <Field id="edit-tool-address" label={t("edit_address_label")} readOnly={{ reason: t("edit_address_locked") }}>
          <span className="bh-mono">{source.base_url}</span>
        </Field>
        {isOauth ? (
          <Field id="edit-tool-auth" label={t("edit_auth_label")} readOnly={{ reason: t("edit_oauth_note") }}>
            OAuth
          </Field>
        ) : (
          <>
            <Field id="edit-tool-auth" label={t("edit_auth_label")}>
              <SegmentedControl
                value={authType}
                busy={busy}
                onValueChange={(next) => {
                  setAuthType(next as AuthType);
                  setSecret("");
                  setReplacing(false);
                  clearError("secret");
                }}
              >
                {authOptions.map((option) => (
                  <Segment key={option} value={option}>
                    {authLabel(option)}
                  </Segment>
                ))}
              </SegmentedControl>
            </Field>
            {authType !== "none" ? (
              <Field id="edit-tool-secret" label={t("edit_secret_label")} hint={t("edit_secret_hint")} error={errors.secret}>
                <SecretInput
                  value={secret}
                  onValueChange={(next) => {
                    setSecret(next);
                    clearError("secret");
                  }}
                  saved={hasSavedSecret ? {} : null}
                  replacing={replacing}
                  onReplacingChange={setReplacing}
                  placeholder={t("secret_ph")}
                  name="edit_tool_secret"
                  disabled={busy}
                />
              </Field>
            ) : null}
          </>
        )}
        {error ? (
          <Notice tone="error" className="legacy-tools-dialog-error">
            {error}
          </Notice>
        ) : null}
      </Dialog>
      {guardDialog}
    </>
  );
}

// ── Built-in services: Tavily and Datarc dialogs. Their save endpoints always test first, so the primary is 测试并保存. ──
function TavilyDialog({
  configured,
  busy,
  error,
  onClose,
  onSave,
}: {
  configured: boolean;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (key: string) => void;
}) {
  const t = useTranslations("settings.tools");
  const [key, setKey] = useState("");
  const [keyError, setKeyError] = useState<string | undefined>();
  const { requestClose, guardDialog } = useDirtyCloseGuard(key.trim() !== "" && !busy, onClose);
  const submit = () => {
    if (!key.trim()) {
      setKeyError(t("builtin_key_required"));
      focusFirstInvalid();
      return;
    }
    onSave(key.trim());
  };
  return (
    <>
      <Dialog
        title={t("tavily_title")}
        onClose={requestClose}
        busy={busy}
        footer={
          <>
            <Button onClick={requestClose} disabled={busy}>
              {t("cancel")}
            </Button>
            <Button variant="primary" onClick={submit} loading={busy}>
              {t("verify_save")}
            </Button>
          </>
        }
      >
        <p className="legacy-tools-dialog-lead">{t("tavily_desc")}</p>
        {/* The saved key can't be kept by omission (PUT always takes a key), so a saved key is only described. */}
        <Field id="tavily-api-key" label={t("tavily_key_label")} hint={configured ? t("tavily_key_replace_note") : t("tavily_key_note")} error={keyError}>
          <SecretInput
            name="tavily_api_key"
            value={key}
            onValueChange={(next) => {
              setKey(next);
              setKeyError(undefined);
            }}
            saved={null}
            replacing={false}
            onReplacingChange={() => undefined}
            placeholder={t("tavily_key_placeholder")}
            disabled={busy}
          />
        </Field>
        {error ? <Notice tone="error" className="legacy-tools-dialog-error">{error}</Notice> : null}
      </Dialog>
      {guardDialog}
    </>
  );
}

type BuiltinDatarcInput = { name: string; endpoint: string; connection_key?: string };

function BuiltinDatarcDialog({
  tool,
  busy,
  error,
  scopeRefreshing,
  onRefreshScope,
  onClose,
  onSave,
}: {
  tool: TeamBuiltinTool | null;
  busy: boolean;
  error: string | null;
  scopeRefreshing: boolean;
  onRefreshScope: () => void;
  onClose: () => void;
  onSave: (input: BuiltinDatarcInput) => void;
}) {
  const t = useTranslations("settings.tools");
  const [name, setName] = useState(tool?.name ?? "");
  const [endpoint, setEndpoint] = useState(tool?.endpoint ?? "");
  const [key, setKey] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; endpoint?: string; key?: string }>({});
  const clearError = (field: "name" | "endpoint" | "key") =>
    setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));
  const needsKey = !tool || replacing;
  const dirty = name.trim() !== (tool?.name ?? "") || endpoint.trim() !== (tool?.endpoint ?? "") || key.trim() !== "";
  const { requestClose, guardDialog } = useDirtyCloseGuard(dirty && !busy, onClose);

  const submit = () => {
    const nextErrors: { name?: string; endpoint?: string; key?: string } = {};
    if (!name.trim()) nextErrors.name = t("builtin_name_required");
    if (!endpoint.trim()) nextErrors.endpoint = t("builtin_endpoint_required");
    if (needsKey && !key.trim()) nextErrors.key = t("builtin_key_required");
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) {
      focusFirstInvalid();
      return;
    }
    // Omitting the key keeps the saved one; the server tests the connection on every save.
    onSave({ name: name.trim(), endpoint: endpoint.trim(), ...(needsKey ? { connection_key: key.trim() } : {}) });
  };

  return (
    <>
      <Dialog
        title={tool ? t("datarc_edit_title") : t("datarc_title")}
        onClose={requestClose}
        busy={busy}
        footer={
          <>
            <Button onClick={requestClose} disabled={busy}>
              {t("cancel")}
            </Button>
            <Button variant="primary" onClick={submit} loading={busy}>
              {t("verify_save")}
            </Button>
          </>
        }
      >
        <p className="legacy-tools-dialog-lead">{t("datarc_desc")}</p>
        <Field id="datarc-name" label={t("datarc_config_name_label")} error={errors.name}>
          <Input
            name="datarc_name"
            value={name}
            maxLength={60}
            placeholder={t("datarc_config_name_placeholder")}
            onValueChange={(next) => {
              setName(next);
              clearError("name");
            }}
          />
        </Field>
        <Field id="datarc-endpoint" label={t("datarc_endpoint_label")} error={errors.endpoint}>
          <Input
            name="datarc_endpoint"
            type="url"
            mono
            value={endpoint}
            placeholder={t("datarc_endpoint_placeholder")}
            onValueChange={(next) => {
              setEndpoint(next);
              clearError("endpoint");
            }}
          />
        </Field>
        <Field id="datarc-key" label={t("datarc_key_label")} hint={t("datarc_key_note")} error={errors.key}>
          <SecretInput
            name="datarc_connection_key"
            value={key}
            onValueChange={(next) => {
              setKey(next);
              clearError("key");
            }}
            saved={tool ? { hint: tool.key_hint ? t("secret_hint_last4", { hint: tool.key_hint }) : undefined } : null}
            replacing={replacing}
            onReplacingChange={(next) => {
              setReplacing(next);
              clearError("key");
            }}
            placeholder={t("datarc_key_placeholder")}
            disabled={busy}
          />
        </Field>
        {tool ? <DatarcScopePanel tool={tool} refreshing={scopeRefreshing} onRefresh={onRefreshScope} /> : null}
        {error ? <Notice tone="error" className="legacy-tools-dialog-error">{error}</Notice> : null}
      </Dialog>
      {guardDialog}
    </>
  );
}

/** System built-in capabilities: read-only display.
 *
 * Display does not mean currently usable by this team/role; permission remains in respective configuration (subagent tools,
 * team tool-source switches). Names/descriptions come from generated table; **never author wording here**.
 */
// Built-in third-party save failure: backend HTTPException(detail="<code>") returns machine code;
// map to readable text, unknown code uses generic fallback; never display raw machine codes.
const BUILTIN_SAVE_ERROR_KEYS = {
  tavily_api_key_invalid: "builtin_save_error_tavily_api_key_invalid",
  tavily_verification_unreachable: "builtin_save_error_tavily_verification_unreachable",
  tavily_verification_failed: "builtin_save_error_tavily_verification_failed",
  datarc_endpoint_rejected: "builtin_save_error_datarc_endpoint_rejected",
  datarc_endpoint_must_be_service_root: "builtin_save_error_datarc_endpoint_must_be_service_root",
  datarc_name_required: "builtin_save_error_datarc_name_required",
  datarc_name_conflict: "builtin_save_error_datarc_name_conflict",
  datarc_connection_key_required: "builtin_save_error_datarc_connection_key_required",
  datarc_connection_key_invalid: "builtin_save_error_datarc_connection_key_invalid",
  datarc_verification_unreachable: "builtin_save_error_datarc_verification_unreachable",
  datarc_verification_failed: "builtin_save_error_datarc_verification_failed",
  datarc_endpoint_unsupported: "builtin_save_error_datarc_endpoint_unsupported",
  datarc_tool_not_found: "builtin_save_error_datarc_tool_not_found",
  builtin_tool_encryption_required: "builtin_save_error_builtin_tool_encryption_required",
} as const;

type BuiltinSaveErrorKey = (typeof BUILTIN_SAVE_ERROR_KEYS)[keyof typeof BUILTIN_SAVE_ERROR_KEYS] | "builtin_save_error_generic";

function builtinSaveErrorKey(error: unknown): BuiltinSaveErrorKey {
  const candidates: unknown[] = [];
  if (error && typeof error === "object") {
    candidates.push((error as { code?: unknown }).code, (error as { message?: unknown }).message);
  }
  for (const candidate of candidates) {
    if (typeof candidate === "string" && Object.hasOwn(BUILTIN_SAVE_ERROR_KEYS, candidate)) {
      return BUILTIN_SAVE_ERROR_KEYS[candidate as keyof typeof BUILTIN_SAVE_ERROR_KEYS];
    }
  }
  return "builtin_save_error_generic";
}

/** The 类型 filter of the one team connection list: MCP and OpenAPI sources, or the built-in services. */
type ConnectionKindFilter = "all" | "mcp" | "openapi" | "builtin";
const KIND_FILTERS: readonly ConnectionKindFilter[] = ["all", "mcp", "openapi", "builtin"];
/** A repair link for a Tool of a built-in connection (`teammcp.ibt_…`, `teammcp.pbi_…`). */
const BUILTIN_DEPENDENCY = /^teammcp\.(ibt|pbi)_/;
const TOOLS_PAGE = "/capabilities/tools/";

/**
 * The 团队连接 tab's head under the Connections page title (`/connections/team/`): the description points to the Tools
 * page, where built-in Tools are turned on or off. `ToolsManager` adds its 添加连接 action to it through the head slot.
 */
export function ToolsSettingsHeader({ title }: { title: string }) {
  const t = useTranslations("settings.tools");
  // Opened from the Tools page: 返回工具 goes back to that list with its filters (Tools management design §6).
  const [toolsReturn, setToolsReturn] = useState<string | null>(null);
  useEffect(() => setToolsReturn(connectionLanding(window.location.search).back), []);
  return (
    <SettingsPageHeader
      title={title}
      crumb={toolsReturn ? <BackLink href={toolsReturn} label={t("back_to_tools")} /> : undefined}
      description={t.rich("subtitle", {
        tools: (chunks) => <AppLink className="legacy-tools-desc-link" href={TOOLS_PAGE}>{chunks}</AppLink>,
      })}
    />
  );
}

/**
 * The 类型 a landing URL opens on: the Google Workspace sign-in return (`?google=`), the team data source entry
 * (`?focus=datarc-data-source`, where the former 数据源 settings page leads) and a repair link for a Tool of a built-in
 * connection show the built-in services; everything else, including team source sign-in returns (`?oauth=`),
 * shows the whole list.
 */
export function landingKind(search: string): ConnectionKindFilter {
  const params = new URLSearchParams(search);
  if (params.has("google") || params.get("focus") === TEAM_DATA_SOURCE_FOCUS) return "builtin";
  return BUILTIN_DEPENDENCY.test(params.get("dependency") ?? "") ? "builtin" : "all";
}

/** Which source kind a team tool source is, for the 类型 filter. */
function sourceKindOf(source: TeamToolSourcePublic): "mcp" | "openapi" {
  return source.kind === "mcp" ? "mcp" : "openapi";
}

export function ToolsManager() {
  const t = useTranslations("settings.tools");
  // Chinese UI alone uses Chinese; others (English/German/French) use English.
  const english = !useLocale().startsWith("zh");
  const router = useAppRouter();
  const [data, setData] = useState<TeamToolSourcePublic[] | null>(null);
  const [builtinTools, setBuiltinTools] = useState<TeamBuiltinTool[]>([]);
  const [builtinPickerOpen, setBuiltinPickerOpen] = useState(false);
  const shopifyText = useTranslations("shopify_tool");
  const [shopifyEnabled, setShopifyEnabled] = useState(false);
  const [toolConfirmationEnabled, setToolConfirmationEnabled] = useState(false);
  const [shopifyCreateRequest, setShopifyCreateRequest] = useState(0);
  useEffect(() => {
    let active = true;
    void fetchMe()
      .then((me) => {
        if (!active) return;
        setShopifyEnabled(Boolean(me.capabilities?.shopify_plugin));
        setToolConfirmationEnabled(me.capabilities?.team_tool_confirmations === true);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setMeReady(true);
      });
    return () => { active = false; };
  }, []);
  // Whether the account's capabilities have been read (a landing link's 风险类别 dialog depends on them).
  const [meReady, setMeReady] = useState(false);
  const [powerbiCreateRequest, setPowerbiCreateRequest] = useState(0);
  const [googleCreateRequest, setGoogleCreateRequest] = useState(0);
  // The team data source (`datarc_connection`) lists itself inside the 北极九章 family; null until it has loaded.
  const [dataSourceAddRequest, setDataSourceAddRequest] = useState(0);
  const [dataSourceCount, setDataSourceCount] = useState<number | null>(null);
  // Google Workspace is a single team connection; offer it in the picker only while available and not yet configured.
  const [googlePickable, setGooglePickable] = useState(false);
  const [googleConfigured, setGoogleConfigured] = useState(false);
  const onGoogleAvailability = useCallback((available: boolean, configured: boolean) => {
    setGooglePickable(available && !configured);
    setGoogleConfigured(available && configured);
  }, []);
  const [kind, setKind] = useState<ConnectionKindFilter>("all");
  // A Google sign-in return or a repair link for a built-in connection's Tool shows the built-in services.
  useEffect(() => {
    const landing = landingKind(window.location.search);
    if (landing !== "all") setKind(landing);
  }, []);
  const [builtinPickerQuery, setBuiltinPickerQuery] = useState("");
  const [tavilyConfigOpen, setTavilyConfigOpen] = useState(false);
  const [datarcConfigOpen, setDatarcConfigOpen] = useState(false);
  const [datarcEditTarget, setDatarcEditTarget] = useState<TeamBuiltinTool | null>(null);
  const [datarcDeleteTarget, setDatarcDeleteTarget] = useState<TeamBuiltinTool | null>(null);
  // Save errors inside dialog (local display); page error banner reserved for actual load failures.
  const [builtinSaveError, setBuiltinSaveError] = useState<BuiltinSaveErrorKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  // A repair link searches for its Tool among the sources; a built-in connection's Tool is found by the 类型 instead.
  const onRepairDependency = useCallback((dependency: string) => {
    if (!BUILTIN_DEPENDENCY.test(dependency)) setQuery(dependency);
  }, []);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  // 添加连接 › MCP 服务 or OpenAPI 文档 opens the wizard on that source kind.
  const [createKind, setCreateKind] = useState<"mcp" | "openapi">("mcp");
  // The chooser and the wizard it opens return focus to the head's 添加连接 button.
  const addConnectionRef = useRef<HTMLButtonElement | null>(null);
  const [createDirty, setCreateDirty] = useState(false);
  const closeCreate = useCallback(() => {
    setCreateOpen(false);
    setCreateDirty(false);
  }, []);
  const { requestClose: requestCloseCreate, guardDialog: createGuardDialog } = useDirtyCloseGuard(createDirty, closeCreate);
  // external-capability-onboarding §3.1 — curated preset catalog, fetched when the card opens.
  const connectorPresets = useConnectorPresets(createOpen);
  const [editTarget, setEditTarget] = useState<TeamToolSourcePublic | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [pendingImpact, setPendingImpact] = useState<PendingImpact | null>(null);
  const [legacyDeleteTarget, setLegacyDeleteTarget] = useState<TeamToolSourcePublic | null>(null);
  const [validateStates, setValidateStates] = useState<Record<string, "pending" | ValidateResult>>({});
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [refreshTarget, setRefreshTarget] = useState<TeamToolSourcePublic | null>(null);
  const refreshReturnFocusRef = useRef<HTMLElement | null>(null);
  const [refreshNotice, setRefreshNotice] = useState<{
    sourceId: string;
    name: string;
    result: ToolSourceRefreshResult;
    /** The source imports a chosen subset, so newly added tools are not imported yet. */
    offerChooseTools: boolean;
  } | null>(null);
  const [chooseTarget, setChooseTarget] = useState<{ source: TeamToolSourcePublic; highlight: string[] } | null>(null);
  const chooseReturnFocusRef = useRef<HTMLElement | null>(null);
  const [categoryTarget, setCategoryTarget] = useState<TeamToolSourcePublic | null>(null);
  const [n8nTarget, setN8nTarget] = useState<TeamToolSourcePublic | null>(null);
  const n8nReturnFocusRef = useRef<HTMLElement | null>(null);
  const [categoryNotice, setCategoryNotice] = useState<string | null>(null);
  const categoryReturnFocusRef = useRef<HTMLElement | null>(null);
  const [chooseNotice, setChooseNotice] = useState<{ name: string; result: ToolSelectionSaved } | null>(null);
  const [oauthNotice, setOauthNotice] = useState<{ status: "success" | "error"; sourceId: string | null; reason: string | null } | null>(null);
  const [authorizeTarget, setAuthorizeTarget] = useState<TeamToolSourcePublic | null>(null);
  const [authorizeError, setAuthorizeError] = useState<string | null>(null);
  const [usageTarget, setUsageTarget] = useState<{
    sourceId: string;
    operationId?: string;
    title: string;
  } | null>(null);
  const sourceToggleRefs = useRef(new Map<string, HTMLButtonElement>());
  const bindSourceToggle = useCallback((id: string, node: HTMLButtonElement | null) => {
    if (node) sourceToggleRefs.current.set(id, node);
    else sourceToggleRefs.current.delete(id);
  }, []);

  // WP2b: the OAuth callback redirects back here with ?oauth=success|error. Read it client-side
  // (avoids a useSearchParams Suspense boundary), show a banner, and strip the query so a refresh
  // doesn't re-show it. On success the source's tools were just re-enumerated → reload the list.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const o = url.searchParams.get("oauth");
    if (o !== "success" && o !== "error") return;
    setOauthNotice({ status: o, sourceId: url.searchParams.get("source"), reason: url.searchParams.get("reason") });
    url.searchParams.delete("oauth");
    url.searchParams.delete("source");
    url.searchParams.delete("reason");
    window.history.replaceState({}, "", url.toString());
  }, []);

  const refresh = useCallback(async () => {
    try {
      setBusy(true);
      const [sources, builtin] = await Promise.all([listSources(), listBuiltinTools()]);
      setData(sources);
      setBuiltinTools(builtin);
      setError(null);
    } catch (e) {
      setError(withHttpFailureReason(t("load_failed_safe"), e, { read: true }));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // A link from the Tools page names one connection and, optionally, the dialog to open: once the list and the
  // account's capabilities are in, the row opens, scrolls into view and is marked, and the address forgets the
  // request so a reload does not open the dialog again. `back` stays for the head's 返回工具.
  const landingDone = useRef(false);
  const [landedSource, setLandedSource] = useState<string | null>(null);
  const [missingConnection, setMissingConnection] = useState(false);
  useEffect(() => {
    if (landingDone.current || data === null || !meReady) return;
    landingDone.current = true;
    // Read the address once the list is in, not while rendering: an in-app link renders this page before the
    // router commits the new address, so the first render still sees the previous page's query.
    const landing = connectionLanding(window.location.search);
    if (!landing.connectionId) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("connection");
    url.searchParams.delete("action");
    window.history.replaceState(withoutNextRouterHistoryMarkers(window.history.state), "", url);
    const source = data.find((item) => item.id === landing.connectionId);
    if (!source) {
      setMissingConnection(true);
      return;
    }
    setKind("all");
    setQuery("");
    setExpanded(source.id);
    setLandedSource(source.id);
    window.requestAnimationFrame(() => document.getElementById(sourceAnchor(source.id))?.scrollIntoView?.({ block: "center" }));
    if (landing.action === "tools") openChooseTools(source, null);
    else if (landing.action === "category" && toolConfirmationEnabled) setCategoryTarget(source);
    else if (landing.action === "test") void onValidate(source);
    // The dialog openers are plain functions of this render; the list and capabilities are what the landing waits for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, meReady]);

  const openImpactConfirmation = async (
    s: TeamToolSourcePublic,
    action: PendingImpact["action"],
    patch?: SourceEditPatch,
  ): Promise<boolean> => {
    setRowBusy(s.id);
    try {
      const impact = await previewSourceImpact(s.id, {
        action: action === "delete" ? "delete" : "patch",
        proposed_change: action === "disable" ? { status: "disabled" } : action === "remove_auth" ? { ...patch } : {},
      });
      if (impact.blocking || !impact.impact_token) {
        setError(t(
          action === "delete"
            && impact.reason_codes.includes("resource_delete_has_live_dependencies")
            ? "impact_delete_blocked"
            : "impact_unavailable",
        ));
        return false;
      }
      setPendingImpact({
        source: s,
        action,
        impact,
        idempotencyKey: newIdempotencyKey(),
        patch,
      });
      setError(null);
      return true;
    } catch (e) {
      setError(withHttpFailureReason(t("impact_failed_safe"), e, { read: true }));
      return false;
    } finally {
      setRowBusy(null);
    }
  };

  const onToggleStatus = async (s: TeamToolSourcePublic) => {
    if (s.status === "enabled" && s.impact_guard_enabled) {
      await openImpactConfirmation(s, "disable");
      return;
    }
    const nextStatus = s.status === "enabled" ? "disabled" : "enabled";
    const restoreFocus = document.activeElement === sourceToggleRefs.current.get(s.id);
    setRowBusy(s.id);
    try {
      await patchSource(s.id, { status: nextStatus });
      await refresh();
    } catch (e) {
      setError(withHttpFailureReason(t("change_failed_safe"), e));
    } finally {
      setRowBusy(null);
      if (restoreFocus) {
        window.requestAnimationFrame(() => sourceToggleRefs.current.get(s.id)?.focus());
      }
    }
  };

  const onValidate = async (s: TeamToolSourcePublic) => {
    setValidateStates((v) => ({ ...v, [s.id]: "pending" }));
    try {
      const res = await validateSource(s.id);
      setValidateStates((v) => ({ ...v, [s.id]: res }));
    } catch {
      setValidateStates((v) => ({ ...v, [s.id]: { operation_id: "", reachable: false, result: null } }));
    }
  };

  const onAuthorize = async (s: TeamToolSourcePublic) => {
    // WP2b: begin the OAuth flow, then hand the browser to the provider. It returns to
    // /oauth/callback (server-side) which redirects back here with ?oauth=success|error.
    setRowBusy(s.id);
    setAuthorizeError(null);
    try {
      const { authorization_url } = await authorizeSource(s.id);
      window.location.href = authorization_url; // full-page navigation → we don't return here
    } catch (e) {
      const recovery = teamMcpOAuthRecovery(e);
      setAuthorizeError(recovery ?? "oauth_start_unavailable");
      setRowBusy(null);
    }
  };

  const openAuthorize = (source: TeamToolSourcePublic) => {
    setAuthorizeError(null);
    setAuthorizeTarget(source);
  };

  const openRefresh = (source: TeamToolSourcePublic, returnFocusTo: HTMLElement | null) => {
    refreshReturnFocusRef.current = returnFocusTo;
    setRefreshNotice(null);
    setChooseNotice(null);
    setRefreshTarget(source);
  };

  const onRefreshApplied = async (source: TeamToolSourcePublic, result: ToolSourceRefreshResult) => {
    setRefreshTarget(null);
    setRefreshNotice({
      sourceId: source.id,
      name: source.name,
      result,
      offerChooseTools: result.added.length > 0 && (source.auth_type === "oauth" || source.selected_op_ids.length > 0),
    });
    await refresh();
  };

  const openChooseTools = (
    source: TeamToolSourcePublic,
    returnFocusTo: HTMLElement | null,
    highlight: string[] = [],
  ) => {
    // The refresh notice stays until a save so its Choose Tools button can take focus back on Cancel.
    chooseReturnFocusRef.current = returnFocusTo;
    setChooseNotice(null);
    setChooseTarget({ source, highlight });
  };

  const onChooseToolsSaved = async (source: TeamToolSourcePublic, result: ToolSelectionSaved) => {
    setChooseTarget(null);
    setRefreshNotice(null);
    if (oauthNotice?.sourceId === source.id) setOauthNotice(null);
    setChooseNotice({ name: source.name, result });
    await refresh();
  };

  const onSaveEdit = async (patch: SourceEditPatch) => {
    if (!editTarget) return;
    // The server protects removing credentials (operations start being called without auth):
    // with the Impact Guard on, it needs the same impact preview and confirmation as disabling.
    if (editTarget.impact_guard_enabled && patch.auth_type === "none" && editTarget.auth_type !== "none") {
      if (await openImpactConfirmation(editTarget, "remove_auth", patch)) setEditTarget(null);
      return;
    }
    setBusy(true);
    try {
      await patchSource(editTarget.id, patch);
      setEditTarget(null);
      await refresh();
    } catch (e) {
      setEditError(withHttpFailureReason(t("change_failed_safe"), e));
    } finally {
      setBusy(false);
    }
  };

  const onConfirmImpact = async () => {
    const impactToken = pendingImpact?.impact.impact_token;
    if (!pendingImpact || !impactToken) return;
    const { source, action, idempotencyKey, patch } = pendingImpact;
    const guard = { impactToken, idempotencyKey };
    setBusy(true);
    try {
      if (action === "delete") {
        await deleteSource(source.id, guard);
      } else if (action === "remove_auth") {
        await patchSource(source.id, patch ?? { auth_type: "none", auth: null }, guard);
      } else {
        await patchSource(source.id, { status: "disabled" }, guard);
      }
      setPendingImpact(null);
      await refresh();
    } catch (e) {
      if (e instanceof TeamToolApiError && e.status === 409) {
        setPendingImpact(null);
        const refreshed = await openImpactConfirmation(source, action, patch);
        if (refreshed) setError(t("impact_changed"));
      } else {
        setError(withHttpFailureReason(t("change_failed_safe"), e));
      }
    } finally {
      setBusy(false);
    }
  };

  const onConfirmLegacyDelete = async () => {
    if (!legacyDeleteTarget) return;
    setBusy(true);
    try {
      await deleteSource(legacyDeleteTarget.id);
      setLegacyDeleteTarget(null);
      await refresh();
    } catch (e) {
      setError(withHttpFailureReason(t("delete_failed_safe"), e));
    } finally {
      setBusy(false);
    }
  };

  const normalizedQuery = query.trim().toLowerCase();
  const operationMatches = useMemo(() => {
    const matches = new Map<string, string[]>();
    if (!normalizedQuery) return matches;
    for (const source of data ?? []) {
      const operations = source.selected_op_ids.filter((operation) =>
        operation.toLowerCase().includes(normalizedQuery),
      );
      if (operations.length) matches.set(source.id, operations);
    }
    return matches;
  }, [data, normalizedQuery]);

  const filtered = useMemo(() => {
    if (!data) return null;
    if (!normalizedQuery) return data;
    return data.filter(
      (s) => s.name.toLowerCase().includes(normalizedQuery) || s.base_url.toLowerCase().includes(normalizedQuery) || operationMatches.has(s.id),
    );
  }, [data, normalizedQuery, operationMatches]);

  const importedOperations = useMemo(() => (data ?? []).reduce((total, source) => total + source.op_count, 0), [data]);
  const builtinLoaded = data !== null;
  const servicesCount = builtinServiceCount({ builtinTools, shopifyEnabled, googleConfigured });
  const tavily = builtinTools.find((tool) => tool.provider === "tavily");
  const datarcTools = builtinTools.filter((tool) => tool.provider === "datarc");
  const shopifyTools = builtinTools.filter((tool) => tool.provider === "shopify");
  const shopifyMatchesPicker = shopifyEnabled && (!builtinPickerQuery.trim() || `shopify ${shopifyText("picker_desc")}`.toLowerCase().includes(builtinPickerQuery.trim().toLowerCase()));
  const powerbiTools = builtinTools.filter((tool) => tool.provider === "powerbi");
  const tavilyMatchesPicker = !builtinPickerQuery.trim() || `tavily ${t("tavily_desc")}`.toLowerCase().includes(builtinPickerQuery.trim().toLowerCase());
  const datarcMatchesPicker = !builtinPickerQuery.trim() || `${t("datarc_name")} datarc ${t("datarc_source_title")} ${t("datarc_tools_title")}`.toLowerCase().includes(builtinPickerQuery.trim().toLowerCase());
  const powerbiMatchesPicker = !builtinPickerQuery.trim() || "power bi powerbi 语义模型 semantic model".includes(builtinPickerQuery.trim().toLowerCase());
  const googleMatchesPicker = googlePickable && (!builtinPickerQuery.trim() || `google workspace gmail drive docs sheets slides calendar ${t("google_desc")}`.toLowerCase().includes(builtinPickerQuery.trim().toLowerCase()));
  const anyServiceMatches = tavilyMatchesPicker || datarcMatchesPicker || powerbiMatchesPicker || googleMatchesPicker || shopifyMatchesPicker;
  const sourceKindMatches = (["mcp", "openapi"] as const).filter((kind) => {
    const needle = builtinPickerQuery.trim().toLowerCase();
    const text = `${kind} ${t(kind === "mcp" ? "add_connection_mcp" : "add_connection_openapi")} ${t(kind === "mcp" ? "add_connection_mcp_desc" : "add_connection_openapi_desc")}`;
    return !needle || text.toLowerCase().includes(needle);
  });
  const closePicker = () => {
    setBuiltinPickerOpen(false);
    setBuiltinPickerQuery("");
  };
  // One list: the sources the 类型 and the search keep, then the built-in services the search names.
  const shownSources = (filtered ?? []).filter((source) => kind === "all" || kind === sourceKindOf(source));
  const serviceMatches = (text: string) => !normalizedQuery || text.toLowerCase().includes(normalizedQuery);
  const tavilyShown = Boolean(tavily) && serviceMatches("tavily");
  const datarcShown = datarcTools.filter((tool) => serviceMatches(`${t("datarc_name")} datarc ${t("datarc_tools_title")} ${tool.display_name} ${tool.endpoint}`));
  // 北极九章 is one family of two kinds: the team data source every conversation queries, and the Tool connections
  // Agents pick. The family stays mounted while hidden, so the data source keeps its dialogs and count.
  const datarcFamilyShown = serviceMatches(`${t("datarc_name")} datarc ${t("datarc_source_title")}`) || datarcShown.length > 0;
  const powerbiShown = serviceMatches(`power bi powerbi ${powerbiTools.map((tool) => tool.display_name).join(" ")}`);
  const shopifyShown = serviceMatches(`shopify ${shopifyTools.map((tool) => tool.display_name).join(" ")}`);
  const googleShown = serviceMatches("google workspace");
  const servicesShown = (tavilyShown ? 1 : 0) + datarcShown.length + (datarcFamilyShown ? dataSourceCount ?? 0 : 0)
    + (powerbiShown ? powerbiTools.length : 0)
    + (shopifyEnabled && shopifyShown ? shopifyTools.length : 0) + (googleConfigured && googleShown ? 1 : 0);
  const sourcesVisible = kind !== "builtin" && shownSources.length > 0;
  // The services stay mounted while hidden: their sections read their own state and callback notices once.
  const servicesVisible = kind === "builtin" || (kind === "all" && (servicesShown > 0 || datarcFamilyShown));
  const nothingYet = builtinLoaded && (data?.length ?? 0) === 0 && servicesCount === 0 && dataSourceCount === 0;
  const kindOptions = KIND_FILTERS.map((value) => ({ value, label: t(`kind_${value}`) }));
  const saveTavily = async (key: string) => {
    setBusy(true);
    setBuiltinSaveError(null);
    try {
      await configureTavily(key, true);
    } catch (e) {
      setBuiltinSaveError(builtinSaveErrorKey(e));
      setBusy(false);
      return;
    }
    setTavilyConfigOpen(false);
    try { await refresh(); } finally { setBusy(false); }
  };
  const toggleTavily = async () => {
    if (!tavily) return;
    setRowBusy("tavily");
    try { await setTavilyEnabled(tavily.status !== "enabled"); await refresh(); }
    catch (e) { setError(withHttpFailureReason(t("change_failed_safe"), e)); } finally { setRowBusy(null); }
  };
  const refreshScope = async (tool: TeamBuiltinTool) => {
    setRowBusy(tool.id);
    try {
      const refreshed = await refreshDatarcScope(tool.id);
      setBuiltinTools((items) => items.map((item) => item.id === refreshed.id ? refreshed : item));
      setDatarcEditTarget((current) => current?.id === refreshed.id ? refreshed : current);
      setError(null);
    } catch (e) {
      setError(withHttpFailureReason(t("scope_failed_safe"), e));
    } finally {
      setRowBusy(null);
    }
  };
  const openDatarcConfig = (tool?: TeamBuiltinTool) => {
    setDatarcEditTarget(tool ?? null);
    setBuiltinSaveError(null);
    setDatarcConfigOpen(true);
    if (tool) void refreshScope(tool);
  };
  const closeDatarcConfig = () => {
    setDatarcConfigOpen(false);
    setDatarcEditTarget(null);
    setBuiltinSaveError(null);
  };
  const saveDatarc = async (input: BuiltinDatarcInput) => {
    setBusy(true);
    setBuiltinSaveError(null);
    try {
      if (datarcEditTarget) {
        await updateDatarcTool(datarcEditTarget.id, input);
      } else {
        await createDatarcTool({ ...input, connection_key: input.connection_key ?? "", enabled: true });
      }
    } catch (e) {
      setBuiltinSaveError(builtinSaveErrorKey(e));
      setBusy(false);
      return;
    }
    closeDatarcConfig();
    try { await refresh(); } finally { setBusy(false); }
  };
  const toggleDatarc = async (tool: TeamBuiltinTool) => {
    setRowBusy(tool.id);
    try { await setDatarcEnabled(tool.id, tool.status !== "enabled"); await refresh(); }
    catch (e) { setError(withHttpFailureReason(t("change_failed_safe"), e)); } finally { setRowBusy(null); }
  };
  const confirmDeleteDatarc = async () => {
    if (!datarcDeleteTarget) return;
    setBusy(true);
    try { await deleteDatarcTool(datarcDeleteTarget.id); setDatarcDeleteTarget(null); await refresh(); }
    catch (e) { setError(withHttpFailureReason(t("delete_failed_safe"), e)); } finally { setBusy(false); }
  };
  const loadUsage = useCallback(() => {
    if (!usageTarget) return Promise.reject(new Error("resource_usage_target_missing"));
    return getSourceUsage(usageTarget.sourceId, usageTarget.operationId);
  }, [usageTarget]);
  const oauthNoticeSource = data?.find((source) => source.id === oauthNotice?.sourceId);
  const oauthNeedsRefresh = oauthNotice?.reason === "discovery_failed" || oauthNotice?.reason === "no_tools";
  const oauthChooseNext = oauthNotice?.status === "success" && !oauthNeedsRefresh
    && oauthNoticeSource?.op_count === 0 && oauthNoticeSource.tools_count > 0;
  const oauthNoticeAction = oauthNoticeSource?.auth_type === "oauth"
    ? oauthNotice?.status === "error"
      ? { label: "action_authorize", open: () => openAuthorize(oauthNoticeSource) } as const
      : oauthNeedsRefresh
        ? { label: "action_refresh_tools", open: (anchor: HTMLElement) => openRefresh(oauthNoticeSource, anchor) } as const
        : oauthChooseNext
          ? { label: "action_choose_tools", open: (anchor: HTMLElement) => openChooseTools(oauthNoticeSource, anchor) } as const
          : null
    : null;

  // One 添加连接 in the page head: the chooser offers MCP 服务, OpenAPI 文档 and the built-in services.
  useSettingsHeaderSlot({
    actions: (
      <Button ref={addConnectionRef} variant="primary" onClick={() => setBuiltinPickerOpen(true)} data-testid="add-team-connection">
        <CharIconText ch="＋">{t("add_connection")}</CharIconText>
      </Button>
    ),
  });

  return (
    <div data-testid="tools-manager" className="legacy-ai-tools-root ai-tools">
      <CapabilityRepairContext kind="tool" onDependency={onRepairDependency} />

      {error ? <Notice tone="error">{error}</Notice> : null}

      {data && !nothingYet ? (
        <div className="legacy-tools-toolbar" role="search">
          <div className="legacy-ai-tools-search ai-tools-search">
            <span className="legacy-ai-tools-search-icon ai-tools-search-icon">
              <Search size={15} />
            </span>
            <input
              type="search"
              name="tool_source_search"
              autoComplete="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("search_ph")}
              aria-label={t("search_ph")}
              className="ui-input legacy-input-tools legacy-ai-tools-search-input ai-tools-search-input"
            />
          </div>
          <FilterMenuButton
            value={kind}
            options={kindOptions}
            onChange={(value) => setKind(value as ConnectionKindFilter)}
            format={(value) => t("kind_filter", { value })}
            menuLabel={t("kind_menu")}
            active={kind !== "all"}
            testId="team-connections-kind-filter"
          />
          <span className="legacy-tools-toolbar-count" aria-live="polite">
            {t("connections_summary", {
              count: teamConnectionCount({ sources: data.length, builtinTools, shopifyEnabled, googleConfigured, dataSources: dataSourceCount ?? 0 }),
              tools: importedOperations,
            })}
          </span>
        </div>
      ) : null}

      {missingConnection ? (
        <div className="legacy-ai-mb12">
          <Notice tone="warning" data-testid="team-connections-missing">
            {t("landing_connection_missing")}
          </Notice>
        </div>
      ) : null}

      {oauthNotice ? (
        <div className="legacy-ai-mb12">
          <Notice tone={oauthNotice.status === "error" ? "error" : oauthNotice.reason ? "info" : "success"}>
            {oauthNotice.status === "error"
              ? t(oauthNotice.reason === "denied" ? "oauth_denied" : oauthNotice.reason === "expired" ? "oauth_expired" : "oauth_error")
              : oauthNeedsRefresh
                ? t(oauthNotice.reason === "no_tools" ? "oauth_no_tools" : "oauth_discovery_failed")
                : oauthChooseNext
                  ? t("oauth_success_choose", { name: oauthNoticeSource.name })
                  : t("oauth_success")}
            {oauthNoticeAction ? (
              <span className="legacy-tools-notice-action">
                <Button size="sm" variant="secondary" onClick={(event) => oauthNoticeAction.open(event.currentTarget)}>
                  {t(oauthNoticeAction.label)}
                </Button>
              </span>
            ) : null}
          </Notice>
        </div>
      ) : null}

      {refreshNotice ? (
        <div className="legacy-ai-mb12">
          <Notice tone="success">
            {t("refresh_success", {
              name: refreshNotice.name,
              added: refreshNotice.result.added.length,
              removed: refreshNotice.result.removed.length,
            })}
            {(refreshNotice.result.changed?.length ?? 0) > 0
              ? ` ${t("refresh_success_changed", { n: refreshNotice.result.changed?.length ?? 0 })}`
              : ""}
            {refreshNotice.result.paused_schedule_ids.length > 0
              ? ` ${t("refresh_success_paused", { n: refreshNotice.result.paused_schedule_ids.length })}`
              : ""}
            {refreshNotice.offerChooseTools ? (
              <span className="legacy-tools-notice-action">
                {t("refresh_success_choose_hint")}{" "}
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={(event) => {
                    const current = data?.find((item) => item.id === refreshNotice.sourceId);
                    if (current) openChooseTools(current, event.currentTarget, refreshNotice.result.added);
                  }}
                >
                  {t("action_choose_tools")}
                </Button>
              </span>
            ) : null}
          </Notice>
        </div>
      ) : null}

      {chooseNotice ? (
        <div className="legacy-ai-mb12">
          <Notice tone="success">
            {t("choose_tools_success", { name: chooseNotice.name, n: chooseNotice.result.imported })}
            {chooseNotice.result.paused_schedule_ids.length > 0
              ? ` ${t("refresh_success_paused", { n: chooseNotice.result.paused_schedule_ids.length })}`
              : ""}
          </Notice>
        </div>
      ) : null}

      {categoryNotice ? (
        <div className="legacy-ai-mb12">
          <Notice tone="success">{t("category_saved", { name: categoryNotice })}</Notice>
        </div>
      ) : null}

      {busy && !data ? (
        <LoadingSkeleton label={t("loading")} />
      ) : nothingYet ? (
        <EmptyState />
      ) : null}

      <section hidden={!sourcesVisible} aria-labelledby="team-connections-sources" className="legacy-tools-group">
        <h2 id="team-connections-sources" className="ui-section-title legacy-tools-group-title">
          {t("group_sources")}<span className="legacy-tools-tab-count">{shownSources.length}</span>
        </h2>
        <div className="legacy-ai-ds-list ai-card-list">
          {shownSources.map((s) => (
            <SourceCard
              key={s.id}
              source={s}
              landed={landedSource === s.id}
              expanded={expanded === s.id}
              matchingOperationIds={operationMatches.get(s.id) ?? []}
              validateState={validateStates[s.id]}
              busy={rowBusy === s.id}
              toggleRef={(node) => bindSourceToggle(s.id, node)}
              onToggleExpand={() => setExpanded((e) => (e === s.id ? null : s.id))}
              onToggleStatus={() => void onToggleStatus(s)}
              onOpenUsage={() =>
                setUsageTarget({ sourceId: s.id, title: s.name })
              }
              onOpenOperationUsage={(operationId) =>
                setUsageTarget({
                  sourceId: s.id,
                  operationId,
                  title: `${s.name} / ${operationId}`,
                })
              }
              onValidate={() => void onValidate(s)}
              onRefresh={(returnFocusTo) => openRefresh(s, returnFocusTo)}
              onChooseTools={(returnFocusTo) => openChooseTools(s, returnFocusTo)}
              onConfirmCategories={toolConfirmationEnabled
                ? (returnFocusTo) => {
                  categoryReturnFocusRef.current = returnFocusTo;
                  setCategoryNotice(null);
                  setCategoryTarget(s);
                }
                : undefined}
              onN8nWorkflows={s.n8n_workflows
                ? (returnFocusTo) => {
                  n8nReturnFocusRef.current = returnFocusTo;
                  setN8nTarget(s);
                }
                : undefined}
              onAuthorize={() => openAuthorize(s)}
              onEdit={() => {
                setEditError(null);
                setEditTarget(s);
              }}
              onDelete={() => {
                if (s.impact_guard_enabled) void openImpactConfirmation(s, "delete");
                else setLegacyDeleteTarget(s);
              }}
            />
          ))}
        </div>
      </section>

      <section hidden={!servicesVisible} aria-labelledby="team-connections-services" className="legacy-tools-group">
        <h2 id="team-connections-services" className="ui-section-title legacy-tools-group-title">
          {t("group_services")}<span className="legacy-tools-tab-count">{servicesShown}</span>
        </h2>
        <p className="ui-section-desc legacy-tools-panel-desc">{t("services_desc")}</p>
        <div hidden={!datarcFamilyShown} className="legacy-tools-family" data-testid="datarc-family">
          <h3 className="legacy-tools-family-title">{t("datarc_name")}</h3>
          <div className="legacy-tools-family-kind" id={TEAM_DATA_SOURCE_FOCUS}>
            <p className="legacy-tools-family-kind-title"><strong>{t("datarc_source_title")}</strong> · {t("datarc_source_hint")}</p>
            <SettingsDatarcConnections embedded addRequest={dataSourceAddRequest} onCount={setDataSourceCount} />
          </div>
          <div className="legacy-tools-family-kind">
            <p className="legacy-tools-family-kind-title"><strong>{t("datarc_tools_title")}</strong> · {t("datarc_tools_hint")}</p>
            {datarcShown.map((tool) => <div key={tool.id} className={`legacy-ai-tools-builtin ai-tools-builtin${tool.status === "enabled" ? "" : " is-off"}`}>
              <DatarcMark />
              <div className="legacy-ai-flex1 legacy-ai-min0">
                <strong>{tool.display_name}</strong>
                <div className="legacy-ai-tools-builtin-desc is-clip ai-tools-builtin-desc">{tool.endpoint}{tool.key_hint ? ` · ${t("datarc_key_hint", { hint: tool.key_hint })}` : ""}</div>
              </div>
              <RowActionsMenu
                label={t("more_actions_for", { name: tool.display_name })}
                actions={[
                  { id: "edit", label: t("action_edit"), onSelect: () => openDatarcConfig(tool) },
                  { id: "delete", label: t("action_delete"), danger: true, onSelect: () => setDatarcDeleteTarget(tool) },
                ]}
              />
              <SourceStatusToggle on={tool.status === "enabled"} busy={rowBusy === tool.id} label={t("toggle_datarc", { name: tool.display_name })} onToggle={() => void toggleDatarc(tool)} />
            </div>)}
            {builtinLoaded && datarcTools.length === 0 ? <div className="legacy-ai-tools-nomatch ai-tools-nomatch">{t("datarc_tools_empty")}</div> : null}
          </div>
        </div>

        {tavily && tavilyShown ? <div className="legacy-ai-tools-builtin ai-tools-builtin">
          <TavilyMark />
          <div className="legacy-ai-flex1"><strong>Tavily</strong><div className="legacy-ai-tools-builtin-desc ai-tools-builtin-desc">{t("tavily_desc")}</div></div>
          <RowActionsMenu
            label={t("more_actions_for", { name: "Tavily" })}
            actions={[{ id: "edit", label: t("action_edit"), onSelect: () => setTavilyConfigOpen(true) }]}
          />
          <SourceStatusToggle on={tavily.status === "enabled"} busy={rowBusy === "tavily"} label={t("toggle_tavily")} onToggle={() => void toggleTavily()} />
        </div> : null}


        {shopifyEnabled ? <div hidden={!shopifyShown}><ShopifyToolSection tools={shopifyTools} createRequest={shopifyCreateRequest} onChanged={refresh} /></div> : null}
        <div hidden={!powerbiShown}><PowerBiToolSection tools={powerbiTools} createRequest={powerbiCreateRequest} onChanged={refresh} /></div>
        <div hidden={!googleShown}><GoogleWorkspaceToolSection createRequest={googleCreateRequest} onAvailableChange={onGoogleAvailability} /></div>
        {builtinLoaded && servicesShown === 0 && !normalizedQuery ? <div className="legacy-ai-tools-nomatch ai-tools-nomatch">{t("services_empty")}</div> : null}
      </section>

      {builtinLoaded && !nothingYet && !sourcesVisible && !servicesVisible ? (
        <div className="legacy-ai-tools-nomatch ai-tools-nomatch">{t("no_match")}</div>
      ) : null}


      {createOpen ? (
        <DialogShell
          onClose={requestCloseCreate}
          label={t("new_source_dialog_label")}
          returnFocusRef={addConnectionRef}
          mount="inline"
          backdropClassName="legacy-tools-create-backdrop"
          panelClassName="legacy-tools-create-panel"
        >
          <CreateToolCard
            presets={connectorPresets}
            kindHint={createKind}
            manageStepFocus
            onClose={requestCloseCreate}
            onDirtyChange={setCreateDirty}
            onCreated={() => {
              closeCreate();
              void refresh();
            }}
          />
          {createGuardDialog}
        </DialogShell>
      ) : null}

      {builtinPickerOpen ? <Dialog title={t("add_connection")} onClose={closePicker} returnFocusRef={addConnectionRef}>
        <p className="legacy-tools-dialog-lead">{t("add_connection_subtitle")}</p>
        <input type="search" value={builtinPickerQuery} onChange={(event) => setBuiltinPickerQuery(event.target.value)} placeholder={t("builtin_picker_search")} aria-label={t("builtin_picker_search")} className="ui-input legacy-input-tools legacy-tools-picker-search" autoComplete="off" />
        <div className="legacy-tools-picker-list" data-testid="add-connection-chooser">
        {sourceKindMatches.length > 0 ? <p className="legacy-tools-picker-group">{t("add_connection_group_sources")}</p> : null}
        {sourceKindMatches.map((kind) => <button key={kind} type="button" className="legacy-ai-tools-picker-option" onClick={() => { closePicker(); setKind("all"); setCreateKind(kind); setCreateOpen(true); }}>
          <span><strong>{t(kind === "mcp" ? "add_connection_mcp" : "add_connection_openapi")}</strong><span className="legacy-ai-tools-picker-desc">{t(kind === "mcp" ? "add_connection_mcp_desc" : "add_connection_openapi_desc")}</span></span>
        </button>)}
        {anyServiceMatches ? <p className="legacy-tools-picker-group">{t("add_connection_group_services")}</p> : null}
        {tavilyMatchesPicker ? <button type="button" className="legacy-ai-tools-picker-option" onClick={() => { closePicker(); setKind("all"); setBuiltinSaveError(null); setTavilyConfigOpen(true); }}>
          <span className="legacy-ai-tools-picker-icon"><TavilyMark /></span><span><strong>Tavily</strong><span className="legacy-ai-tools-picker-desc">{t("tavily_desc")}</span></span>
        </button> : null}
        {datarcMatchesPicker ? <button type="button" className="legacy-ai-tools-picker-option" onClick={() => { closePicker(); setKind("all"); setDataSourceAddRequest((value) => value + 1); }}>
          <span className="legacy-ai-tools-picker-icon"><DatarcMark /></span><span><strong>{t("add_datarc_source")}</strong><span className="legacy-ai-tools-picker-desc">{t("add_datarc_source_desc")}</span></span>
        </button> : null}
        {datarcMatchesPicker ? <button type="button" className="legacy-ai-tools-picker-option" onClick={() => { closePicker(); setKind("all"); openDatarcConfig(); }}>
          <span className="legacy-ai-tools-picker-icon"><DatarcMark /></span><span><strong>{t("datarc_tools_title")}</strong><span className="legacy-ai-tools-picker-desc">{t("datarc_desc")}</span></span>
        </button> : null}
        {powerbiMatchesPicker ? <button type="button" className="legacy-ai-tools-picker-option" onClick={() => { closePicker(); setKind("all"); setPowerbiCreateRequest((value) => value + 1); }}>
          <span className="legacy-ai-tools-picker-icon"><PowerBiMark /></span><span><strong>Power BI</strong><span className="legacy-ai-tools-picker-desc">{english ? "Connect a semantic model for selected Agents." : "连接语义模型，按需分配给智能体。"}</span></span>
        </button> : null}
        {shopifyMatchesPicker ? <button type="button" className="legacy-ai-tools-picker-option" onClick={() => { closePicker(); setKind("all"); setShopifyCreateRequest((value) => value + 1); }}>
          <span><strong>Shopify</strong><span className="legacy-ai-tools-picker-desc">{shopifyText("picker_desc")}</span></span>
        </button> : null}
        {googleMatchesPicker ? <button type="button" className="legacy-ai-tools-picker-option" onClick={() => { closePicker(); setKind("all"); setGoogleCreateRequest((value) => value + 1); }}>
          <span className="legacy-ai-tools-picker-icon"><GoogleMark /></span><span><strong>Google Workspace</strong><span className="legacy-ai-tools-picker-desc">{t("google_desc")}</span></span>
        </button> : null}
        {sourceKindMatches.length === 0 && !anyServiceMatches ? <div className="legacy-tools-picker-empty">{t("add_connection_empty")}</div> : null}
        </div>
      </Dialog> : null}

      {tavilyConfigOpen ? (
        <TavilyDialog
          configured={Boolean(tavily)}
          busy={busy}
          error={builtinSaveError ? t(builtinSaveError) : null}
          onClose={() => { setTavilyConfigOpen(false); setBuiltinSaveError(null); }}
          onSave={(key) => {
            setBuiltinSaveError(null);
            void saveTavily(key);
          }}
        />
      ) : null}

      {datarcConfigOpen ? (
        <BuiltinDatarcDialog
          tool={datarcEditTarget}
          busy={busy}
          error={builtinSaveError ? t(builtinSaveError) : null}
          scopeRefreshing={datarcEditTarget ? rowBusy === datarcEditTarget.id : false}
          onRefreshScope={() => { if (datarcEditTarget) void refreshScope(datarcEditTarget); }}
          onClose={closeDatarcConfig}
          onSave={(input) => {
            setBuiltinSaveError(null);
            void saveDatarc(input);
          }}
        />
      ) : null}

      {datarcDeleteTarget ? <ConfirmDialog
        title={t("datarc_delete_title", { name: datarcDeleteTarget.display_name })}
        description={t("datarc_delete_desc")}
        confirmLabel={t("action_delete")}
        cancelLabel={t("cancel")}
        busy={busy}
        onCancel={() => setDatarcDeleteTarget(null)}
        onConfirm={() => void confirmDeleteDatarc()}
      /> : null}

      {refreshTarget ? (
        <SourceRefreshDialog
          source={refreshTarget}
          returnFocusRef={refreshReturnFocusRef}
          onClose={() => setRefreshTarget(null)}
          onApplied={(result) => void onRefreshApplied(refreshTarget, result)}
        />
      ) : null}

      {authorizeTarget ? (
        <Dialog
          title={t("oauth_authorize_title", { name: authorizeTarget.name })}
          onClose={() => setAuthorizeTarget(null)}
          busy={rowBusy === authorizeTarget.id}
          footer={
            <>
              <Button data-dialog-initial-focus="" onClick={() => setAuthorizeTarget(null)} disabled={rowBusy === authorizeTarget.id}>{t("cancel")}</Button>
              <Button variant="primary" onClick={() => void onAuthorize(authorizeTarget)} disabled={rowBusy === authorizeTarget.id}>
                {t("action_authorize")}
              </Button>
            </>
          }
        >
          <p>{t("oauth_shared_access")}</p>
          {authorizeError ? (
            <Notice tone="error">
              {t(authorizeError)}
              {authorizeError === "oauth_callback_rejected" ? (
                <> <a href={appPath(teamSettingsPath("public-entries"))} target="_blank" rel="noreferrer">{t("oauth_public_entry_action")}</a></>
              ) : null}
            </Notice>
          ) : null}
        </Dialog>
      ) : null}

      {chooseTarget ? (
        <SourceToolSelectionDialog
          source={chooseTarget.source}
          highlight={chooseTarget.highlight}
          returnFocusRef={chooseReturnFocusRef}
          onClose={() => setChooseTarget(null)}
          onSaved={(result) => void onChooseToolsSaved(chooseTarget.source, result)}
        />
      ) : null}

      {categoryTarget ? (
        <SourceToolCategoryDialog
          source={categoryTarget}
          returnFocusRef={categoryReturnFocusRef}
          onClose={() => setCategoryTarget(null)}
          onSaved={() => {
            setCategoryNotice(categoryTarget.name);
            setCategoryTarget(null);
            void refresh();
          }}
        />
      ) : null}

      {n8nTarget ? (
        <SourceN8nWorkflowsDialog
          source={n8nTarget}
          returnFocusRef={n8nReturnFocusRef}
          onClose={() => setN8nTarget(null)}
          onChanged={() => void refresh()}
        />
      ) : null}

      {editTarget ? (
        <EditDialog
          source={editTarget}
          busy={busy}
          error={editError}
          onClose={() => setEditTarget(null)}
          onSave={(p) => {
            setEditError(null);
            void onSaveEdit(p);
          }}
        />
      ) : null}

      {pendingImpact ? (
        <ConfirmDialog
          title={pendingImpact.action === "delete"
            ? t("confirm_delete_title", { name: pendingImpact.source.name })
            : pendingImpact.action === "remove_auth"
              ? t("confirm_remove_auth_title", { name: pendingImpact.source.name })
              : t("confirm_disable_title", { name: pendingImpact.source.name })}
          description={<ImpactDescription pending={pendingImpact} />}
          confirmLabel={pendingImpact.action === "delete"
            ? t("action_delete")
            : pendingImpact.action === "remove_auth"
              ? t("action_remove_auth_confirm")
              : t("action_disable_confirm")}
          cancelLabel={t("cancel")}
          busy={busy}
          onCancel={() => setPendingImpact(null)}
          onConfirm={() => void onConfirmImpact()}
        />
      ) : null}

      {legacyDeleteTarget ? (
        <ConfirmDialog
          title={t("confirm_delete_title", { name: legacyDeleteTarget.name })}
          description={t("confirm_delete_desc", { n: legacyDeleteTarget.op_count })}
          confirmLabel={t("action_delete")}
          cancelLabel={t("cancel")}
          busy={busy}
          onCancel={() => setLegacyDeleteTarget(null)}
          onConfirm={() => void onConfirmLegacyDelete()}
        />
      ) : null}

      {usageTarget ? (
        <ResourceUsageDrawer
          title={usageTarget.title}
          load={loadUsage}
          onClose={() => setUsageTarget(null)}
          onNavigate={(href) => router.push(href)}
        />
      ) : null}
    </div>
  );
}

/**
 * A connection's current use as the Tools page counts it (the union of its Tools): built-in helpers, enabled and
 * disabled Agents and scheduled tasks. Undefined when that read is not available, so the projection's parts show.
 */
function toolUsageParts(usage: UsageCounts | null | undefined, t: ReturnType<typeof useTranslations>): string[] | undefined {
  if (!usage) return undefined;
  return [
    ...(usage.builtin_helpers ? [t("summary_builtin_helpers")] : []),
    ...(usage.team_agents ? [t("summary_enabled", { count: usage.team_agents })] : []),
    ...(usage.disabled_team_agents ? [t("summary_disabled", { count: usage.disabled_team_agents })] : []),
    ...(usage.scheduled_tasks ? [t("summary_schedules", { count: usage.scheduled_tasks })] : []),
  ];
}

function ImpactDescription({ pending }: { pending: PendingImpact }) {
  const t = useTranslations("settings.tools");
  const { summary } = pending.impact;
  // Current Agents as the Tools page counts them, enabled and disabled apart; the projection keeps drafts, running
  // tasks and the schedules this change pauses.
  const usage = pending.impact.tool_usage;
  const currentCells = usage
    ? [t("impact_enabled_agents", { n: usage.team_agents }), t("impact_disabled_agents", { n: usage.disabled_team_agents ?? 0 })]
    : [t("impact_current_agents", { n: summary.current_agent_count })];
  const hasActiveImpact = (usage ? usage.team_agents + (usage.disabled_team_agents ?? 0) : summary.current_agent_count) > 0
    || summary.draft_agent_count > 0
    || summary.running_task_count > 0
    || summary.scheduled_binding_count > 0;
  return (
    <div className="legacy-tools-impact">
      <div>
        {pending.action === "delete"
          ? t("impact_delete_source_lead", { n: pending.source.op_count })
          : pending.action === "remove_auth"
            ? t("impact_remove_auth_lead", { n: pending.source.op_count })
            : t("impact_disable_lead", { n: pending.source.op_count })}
      </div>
      {summary.builtin_helpers === "can_use" ? <div>{t("impact_builtin_helpers")}</div> : null}
      {hasActiveImpact ? (
        <div className="legacy-tools-impact-grid"
        >
          {[
            ...currentCells,
            t("impact_draft_agents", { n: summary.draft_agent_count }),
            t("impact_running_tasks", { n: summary.running_task_count }),
            t("impact_schedules", { n: summary.scheduled_binding_count }),
          ].map((label, index) => (
            <div
              key={label}
              className={`legacy-tools-impact-cell${index % 2 ? " is-col2" : ""}${index >= 2 ? " is-row2" : ""}`}
            >
              {label}
            </div>
          ))}
        </div>
      ) : (
        <div className="legacy-tools-impact-none">
          {t("impact_no_active_dependencies")}
        </div>
      )}
      <div className="legacy-tools-impact-note">
        {t("impact_runtime_note")}
        {summary.scheduled_binding_count > 0 ? ` ${t("impact_schedules_note")}` : ""}
      </div>
    </div>
  );
}

function EmptyState() {
  const t = useTranslations("settings.tools");
  return (
    <div className="legacy-ai-tools-empty ai-tools-empty">
      <div className="legacy-ai-tools-empty-title ai-tools-empty-title">{t("empty_title")}</div>
      <div className="legacy-ai-tools-empty-sub ai-tools-empty-sub">{t("empty_sub")}</div>
    </div>
  );
}
