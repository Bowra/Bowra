"use client";

/**
 * SummaryCard — admin credits overview card.
 *
 * Shows: team pool / last 30d usage / active users / perspective dropdown (three views).
 * Three states: loading shows skeleton / empty shows guidance / error shows retry button.
 */

import { useId, useState } from "react";
import { useTranslations } from "next-intl";

import {
  AdminCreditsError,
  type CreditActivationAttentionItem,
  type CreditSummary,
} from "@/lib/admin-credits-api";
import { adminCreditsErrorKey } from "@/lib/admin-credits-error";
import { useAppRouter } from "@/lib/use-app-router";
import { toast } from "@/lib/use-toast";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { FilterMenuButton } from "@/components/ui/filter-menu-button";
import { EmptyState } from "@/components/ui/state-block";
import { AttentionSeverityBadge } from "./credit-badges";
import { withHttpFailureReason } from "@/lib/user-facing-error";

// Compact number formatting: 1234567 → "1.2M", 1234 → "1.2k", without Intl.NumberFormat
// (locale consistency). Matches KPI style.
function fmt(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}k`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString();
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** A credit amount with the product's credit unit; `count` picks the plural form. */
function creditAmount(t: Translate, amount: string, count: number): string {
  return t("credit_amount", { amount, count });
}

type ViewMode = "attention" | "top_users" | "top_workspaces";

interface Props {
  summary: CreditSummary | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onAttentionStateChange?: (
    item: CreditActivationAttentionItem,
    state: "dismissed",
    reason?: string,
  ) => Promise<void> | void;
  onAttentionAction?: (
    item: CreditActivationAttentionItem,
    actionKey: string,
  ) => Promise<void> | void;
}

export function SummaryCard({
  summary,
  loading,
  error,
  onRetry,
  onAttentionStateChange,
  onAttentionAction,
}: Props) {
  const t = useTranslations("admin.credits");
  const [view, setView] = useState<ViewMode>("attention");

  if (loading) {
    return (
      <section className="legacy-credits-card">
        <SkeletonStripe />
        <SkeletonStripe />
      </section>
    );
  }

  if (error) {
    return (
      <section className="legacy-credits-card">
        <EmptyState kind="error" layout="plain" title={error} primaryAction={{ label: t("error_retry"), onClick: onRetry }} />
      </section>
    );
  }

  if (!summary) {
    return (
      <section className="legacy-credits-card">
        <EmptyState layout="plain" title={t("empty_summary")} />
      </section>
    );
  }

  const usedPct = summary.team.quota > 0
    ? Math.min(100, Math.round((1 - summary.team.balance / summary.team.quota) * 100))
    : 0;
  const poolTone: StatTone = usedPct >= 95
    ? "err"
    : usedPct >= 80
    ? "warn"
    : "accent";

  return (
    <section className="legacy-credits-card credits-summary">
      <div className="legacy-credits-stats">
        <Stat
          label={t("team_pool")}
          value={creditAmount(t, `${fmt(summary.team.balance)} / ${fmt(summary.team.quota)}`, summary.team.quota)}
          subValue={t("team_pool_used_pct", { pct: usedPct })}
          tone={poolTone}
          progress={usedPct}
        />
        <Stat
          label={t("last_30d_spend")}
          value={creditAmount(t, fmt(summary.last_30d.spend), summary.last_30d.spend)}
          subValue={t("last_30d_activity", {
            turns: summary.last_30d.turns,
            tokens: fmt(summary.last_30d.tokens_in + summary.last_30d.tokens_out),
          })}
        />
        <Stat
          label={t("active_users_7d")}
          value={`${summary.active_users_7d} / ${summary.total_users_active}`}
          subValue=""
        />
      </div>

      <div className="legacy-credits-views">
        <div className="legacy-credits-views-head">
          <FilterMenuButton<ViewMode>
            value={view}
            onChange={setView}
            options={[
              { value: "attention", label: t("view_attention") },
              { value: "top_users", label: t("view_top_users") },
              { value: "top_workspaces", label: t("view_top_workspaces") },
            ]}
            format={(value) => t("attention_view_by_value", { value })}
            menuLabel={t("attention_view_by")}
            active={false}
          />
        </div>
        {view === "attention" && (
          (summary.activation_attention?.length ?? 0) > 0 ? (
            <ActivationAttentionList
              items={summary.activation_attention}
              onStateChange={onAttentionStateChange}
              onAction={onAttentionAction}
            />
          ) : (
            <AttentionList items={summary.view_attention} />
          )
        )}
        {view === "top_users" && <TopUserList items={summary.view_top_users} />}
        {view === "top_workspaces" && <TopWorkspaceList items={summary.view_top_workspaces} />}
      </div>
    </section>
  );
}

// Move original inline styles to legacy classes (styles/ui-controls-legacy.css “逐页验收 B”); replace usage-derived colors with tone modifiers.
type StatTone = "err" | "warn" | "accent";

function Stat({ label, value, subValue, tone, progress }: {
  label: string; value: string; subValue?: string;
  tone?: StatTone; progress?: number;
}) {
  return (
    <div className={`legacy-credits-stat${tone ? ` is-${tone}` : ""}`}>
      <div className="legacy-credits-label legacy-credits-stat-label">
        {label}
      </div>
      <div className="legacy-credits-stat-value">
        {value}
      </div>
      {subValue ? (
        <div className="legacy-credits-stat-sub">
          {subValue}
        </div>
      ) : null}
      {progress !== undefined ? (
        <div className="legacy-credits-stat-track">
          <div
            className="legacy-credits-stat-bar"
            style={{ width: `${Math.min(100, progress)}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}

function SkeletonStripe() {
  return <div className="legacy-credits-skeleton-stripe" />;
}

function ActivationAttentionList({
  items,
  onStateChange,
  onAction,
}: {
  items: CreditActivationAttentionItem[];
  onStateChange?: Props["onAttentionStateChange"];
  onAction?: Props["onAttentionAction"];
}) {
  const t = useTranslations("admin.credits");
  const router = useAppRouter();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [dismissTarget, setDismissTarget] = useState<CreditActivationAttentionItem | null>(null);

  if (items.length === 0) {
    return <div className="legacy-credits-dash">—</div>;
  }

  const runAction = async (item: CreditActivationAttentionItem, actionKey: string) => {
    if (!onAction) return;
    if (actionKey === "dismiss_attention_item") {
      setDismissTarget(item);
      return;
    }
    const key = `${item.attention_item_id}:action:${actionKey}`;
    setBusyKey(key);
    try {
      await onAction(item, actionKey);
    } catch (e: unknown) {
      toast({
        kind: "error",
        text: withHttpFailureReason(
          e instanceof AdminCreditsError ? t(adminCreditsErrorKey(e)) : t("attention_action_unavailable"),
          e,
        ),
      });
    } finally {
      setBusyKey(null);
    }
  };

  const runDismiss = async (reason: string) => {
    if (!dismissTarget || !onStateChange) return;
    const item = dismissTarget;
    const key = `${item.attention_item_id}:dismissed`;
    setBusyKey(key);
    try {
      await onStateChange(item, "dismissed", reason);
      setDismissTarget(null);
    } catch (e: unknown) {
      toast({
        kind: "error",
        text: withHttpFailureReason(
          e instanceof AdminCreditsError ? t(adminCreditsErrorKey(e)) : t("err_generic"),
          e,
        ),
      });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <>
      <ul className="legacy-credits-list">
      {items.map((item) => {
        const subject = attentionSubject(item);
        const recommended = item.recommended_action;
        const actionAllowed = recommended?.allowed ?? false;
        const actionLabel = attentionActionLabel(
          t,
          recommended?.key ?? item.recommended_action_key,
          recommended?.label ?? item.recommended_action_key,
        );
        const disabledLabel = attentionDisabledLabel(t, recommended?.disabled_reason);
        const evidence = formatEvidence(item, t);
        return (
          <li key={item.attention_item_id} className="legacy-credits-attn-item">
            <div className="legacy-credits-min0">
              <div className="legacy-credits-attn-subject-row">
                <AttentionSeverityBadge severity={item.severity} />
                <span className="legacy-credits-mono legacy-credits-ellipsis">
                  {subject}
                </span>
              </div>
              <div className="legacy-credits-attn-sub">
                {attentionPolicyLabel(t, item.policy_key)}
                {evidence ? ` · ${evidence}` : ""}
              </div>
            </div>
            <div className="legacy-credits-min0">
              <div className="legacy-credits-attn-reason legacy-credits-ellipsis">
                {attentionReasonLabel(t, item)}
              </div>
              <div className="legacy-credits-attn-sub">
                {t("attention_recommended")}: {actionLabel}
                {!actionAllowed && disabledLabel
                  ? ` · ${disabledLabel}`
                  : ""}
              </div>
            </div>
            <div className="legacy-credits-attn-actions">
              {recommended ? (
                <Button
                  size="sm"
                  disabled={!actionAllowed || !onAction}
                  loading={busyKey === `${item.attention_item_id}:action:${recommended.key}`}
                  onClick={() => {
                    if (busyKey === `${item.attention_item_id}:action:${recommended.key}`) return;
                    void runAction(item, recommended.key);
                  }}
                >
                  {actionLabel}
                </Button>
              ) : null}
              {item.user_id ? (
                <Button
                  size="sm"
                  onClick={() => router.push(`/admin/credits/users?user_id=${encodeURIComponent(item.user_id || "")}`)}
                >
                  {t("attention_open_user")}
                </Button>
              ) : null}
              <Button
                size="sm"
                disabled={!onStateChange}
                loading={busyKey === `${item.attention_item_id}:dismissed`}
                onClick={() => {
                  if (busyKey === `${item.attention_item_id}:dismissed`) return;
                  setDismissTarget(item);
                }}
              >
                {t("attention_dismiss")}
              </Button>
            </div>
          </li>
        );
      })}
      </ul>
      {dismissTarget ? (
        <DismissAttentionModal
          busy={busyKey === `${dismissTarget.attention_item_id}:dismissed`}
          onCancel={() => setDismissTarget(null)}
          onDismiss={(reason) => { void runDismiss(reason); }}
        />
      ) : null}
    </>
  );
    }

function AttentionList({ items }: { items: CreditSummary["view_attention"] }) {
  const t = useTranslations("admin.credits");
  if (items.length === 0) {
    return <div className="legacy-credits-dash">—</div>;
  }
  return (
    <ul className="legacy-credits-list">
      {items.map((u) => (
        <li key={u.user_id} className="legacy-credits-list-item legacy-credits-list-item--center">
          <span className="legacy-credits-mono">{u.email}</span>
          <span className="legacy-credits-list-meta">
            {[
              t("attention_evidence_balance_pct", { pct: Math.round(u.balance_pct * 100) }),
              u.flags.includes("growth_spike")
                ? t("attention_evidence_growth_7d", { pct: Math.round(u.growth_7d * 100) })
                : null,
              u.flags.includes("new_user") ? t("attention_evidence_new_user") : null,
            ].filter(Boolean).join(" · ")}
          </span>
        </li>
      ))}
    </ul>
  );
}

function DismissAttentionModal({
  busy,
  onCancel,
  onDismiss,
}: {
  busy: boolean;
  onCancel: () => void;
  onDismiss: (reason: string) => void;
}) {
  const t = useTranslations("admin.credits");
  const reasonId = useId();
  const [reason, setReason] = useState("watch_later");
  return (
    <Dialog
      title={t("attention_dismiss_title")}
      onClose={onCancel}
      busy={busy}
      width={420}
      footer={
        <>
          <Button disabled={busy} onClick={onCancel}>
            {t("attention_dismiss_cancel")}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            onClick={() => {
              if (!busy) onDismiss(reason);
            }}
          >
            {t("attention_dismiss_confirm")}
          </Button>
        </>
      }
    >
      <Field id={reasonId} label={t("attention_dismiss_reason")}>
        <Select
          value={reason}
          onValueChange={setReason}
          options={[
            { value: "watch_later", label: t("attention_dismiss_reason_watch_later") },
            { value: "handled_offline", label: t("attention_dismiss_reason_handled_offline") },
            { value: "expected_demo", label: t("attention_dismiss_reason_expected_demo") },
            { value: "not_relevant", label: t("attention_dismiss_reason_not_relevant") },
          ]}
        />
      </Field>
    </Dialog>
  );
}

function attentionSubject(item: CreditActivationAttentionItem): string {
  const evidence = item.evidence ?? {};
  const email = typeof evidence.email === "string" ? evidence.email : item.email;
  if (email) return email;
  if (item.user_id) return item.user_id;
  if (item.workspace_id) return item.workspace_id;
  return item.team_id;
}

function attentionActionLabel(
  t: (key: string) => string,
  actionKey: string | null | undefined,
  fallback: string,
): string {
  switch (actionKey) {
    case "grant_credit":
      return t("attention_action_grant_credit");
    case "edit_user_quota":
      return t("attention_action_edit_user_quota");
    case "edit_user_tier":
      return t("attention_action_edit_user_tier");
    case "period_reset":
      return t("attention_action_period_reset");
    case "increase_team_quota":
    case "increase_team_quota_or_renew":
      return t("attention_action_increase_team_quota");
    case "open_billing":
      return t("attention_action_open_billing");
    case "dismiss_attention_item":
      return t("attention_action_dismiss_attention_item");
    case "view_ledger":
      return t("attention_action_view_ledger");
    default:
      return fallback;
  }
}

function attentionDisabledLabel(
  t: (key: string) => string,
  reason: string | null | undefined,
): string {
  switch (reason) {
    case "insufficient_capability":
      return t("attention_disabled_capability");
    case "team_pool_critical":
      return t("attention_disabled_team_pool");
    case "unknown_action":
      return t("attention_disabled_unknown_action");
    default:
      return reason ?? "";
  }
}

/**
 * The reason sentence comes from the item's stable policy key; the backend's English sentence is only the fallback
 * for a policy this client does not know yet.
 */
function attentionReasonLabel(t: Translate, item: CreditActivationAttentionItem): string {
  switch (item.policy_key) {
    case "low_balance_power_user":
      return t("attention_reason_low_balance_power_user");
    case "critical_balance_active_user":
      return t("attention_reason_critical_balance_active_user");
    case "blocked_valuable_user":
      return t("attention_reason_blocked_valuable_user");
    case "growth_spike":
      return t("attention_reason_growth_spike");
    case "new_user_activated":
      return t("attention_reason_new_user_activated");
    case "team_pool_critical":
      return t("attention_reason_team_pool_critical");
    case "team_pool_warning":
      return t("attention_reason_team_pool_warning");
    default:
      return item.attention_reason || item.action_intent?.reason || "—";
  }
}

function attentionPolicyLabel(t: (key: string) => string, policyKey: string): string {
  switch (policyKey) {
    case "low_balance_power_user":
      return t("attention_policy_low_balance_power_user");
    case "critical_balance_active_user":
      return t("attention_policy_critical_balance_active_user");
    case "blocked_valuable_user":
      return t("attention_policy_blocked_valuable_user");
    case "growth_spike":
      return t("attention_policy_growth_spike");
    case "new_user_activated":
      return t("attention_policy_new_user_activated");
    case "team_pool_critical":
      return t("attention_policy_team_pool_critical");
    case "team_pool_warning":
      return t("attention_policy_team_pool_warning");
    default:
      return policyKey;
  }
}

function formatEvidence(item: CreditActivationAttentionItem, t: Translate): string {
  const evidence = item.evidence ?? {};
  const balancePct = typeof evidence.balance_pct === "number"
    ? t("attention_evidence_balance_pct", { pct: Math.round(evidence.balance_pct * 100) })
    : null;
  const blocks = typeof evidence.exhausted_blocks_7d === "number" && evidence.exhausted_blocks_7d > 0
    ? t("attention_evidence_blocks_7d", { count: evidence.exhausted_blocks_7d })
    : null;
  const spend = typeof evidence.spend_7d === "number" && evidence.spend_7d > 0
    ? t("attention_evidence_spend_7d", { spend: fmt(evidence.spend_7d) })
    : null;
  return [balancePct, blocks, spend].filter(Boolean).join(" · ");
}


function TopUserList({ items }: { items: CreditSummary["view_top_users"] }) {
  const t = useTranslations("admin.credits");
  if (items.length === 0) return <div className="legacy-credits-dash">—</div>;
  return (
    <ul className="legacy-credits-list">
      {items.map((u) => (
        <li key={u.user_id} className="legacy-credits-list-item">
          <span className="legacy-credits-mono">{u.email}</span>
          <span>{creditAmount(t, fmt(u.spend), u.spend)}</span>
        </li>
      ))}
    </ul>
  );
}

function TopWorkspaceList({ items }: { items: CreditSummary["view_top_workspaces"] }) {
  const t = useTranslations("admin.credits");
  if (items.length === 0) return <div className="legacy-credits-dash">—</div>;
  return (
    <ul className="legacy-credits-list">
      {items.map((w) => (
        <li key={w.workspace_id ?? "_no_ws_"} className="legacy-credits-list-item">
          <span className="legacy-credits-mono">
            {w.workspace_id ?? t("top_workspace_none")}
          </span>
          <span>{creditAmount(t, fmt(w.spend), w.spend)}</span>
        </li>
      ))}
    </ul>
  );
}
