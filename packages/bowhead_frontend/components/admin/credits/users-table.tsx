"use client";

/**
 * UsersTable — admin credits user list.
 *
 * Columns: Email / Tier / Balance/Quota / 30d consumption / Activity / [⋯] menu
 * Filters: email / Tier / Space / "显示已停用用户"
 * Sort: Attention needed (default) / consumption↓ / balance%↑ / Email A-Z / recent activity
 * [⋯]: edit quota/tier/balance · Grant credit · usage details · reset this user's balance
 */

import { useEffect, useState } from "react";
import { Pagination } from "@/components/ui/pagination";
import { useTranslations } from "next-intl";

import {
  fetchCreditUsers,
  patchCreditUser,
  trackCreditAttentionActionClicked,
  type CreditUserRow,
} from "@/lib/admin-credits-api";
import { adminCreditsErrorKey } from "@/lib/admin-credits-error";
import { Banner } from "@/components/ui/banner";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FilterChip } from "@/components/ui/filter-chip";
import { FilterMenuButton } from "@/components/ui/filter-menu-button";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { ListTime } from "@/components/ui/list-time";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { SearchField } from "@/components/ui/search-field";
import { EmptyState } from "@/components/ui/state-block";
import { Table, TableActionsCell, TableRow } from "@/components/ui/table";
import type { CreditCapabilities } from "@/lib/auth-api";
import { useAppRouter } from "@/lib/use-app-router";

import { AttentionSeverityBadge, CreditTierBadge } from "./credit-badges";
import { EditUserModal } from "./edit-user-modal";
import { GrantCreditModal } from "./grant-credit-modal";

interface Props {
  refreshTick: number;
  onAfterMutate: () => void;
  capabilities: CreditCapabilities | null;
  onAdjustTeamQuota: () => void;
}

type SortKey = "attention" | "spend" | "balance_pct" | "email" | "last_activity";

const PAGE_SIZE = 20;

export function UsersTable({ refreshTick, onAfterMutate, capabilities, onAdjustTeamQuota }: Props) {
  const t = useTranslations("admin.credits");
  const router = useAppRouter();

  const [items, setItems] = useState<CreditUserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [tier, setTier] = useState<"" | "pro" | "ultra">("");
  const [workspace, setWorkspace] = useState("");
  const [includeRemoved, setIncludeRemoved] = useState(false);
  const [sort, setSort] = useState<SortKey>("attention");

  const [editingUser, setEditingUser] = useState<CreditUserRow | null>(null);
  const [grantingUser, setGrantingUser] = useState<CreditUserRow | null>(null);
  const [resetUser, setResetUser] = useState<CreditUserRow | null>(null);
  const [resettingUserId, setResettingUserId] = useState<string | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);
  // Mobile (<640): the table becomes list rows (decision 12).
  const listLayout = useListRowsLayout();

  // debounce search input
  useEffect(() => {
    const h = setTimeout(() => setDebouncedQ(q), 300);
    return () => clearTimeout(h);
  }, [q]);

  // load users
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchCreditUsers({
      page, size: PAGE_SIZE, sort,
      q: debouncedQ || undefined,
      tier: tier || undefined,
      workspace: workspace || undefined,
      include_removed: includeRemoved,
    })
      .then((d) => {
        if (cancelled) return;
        setItems(d.items);
        setTotal(d.total);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(t(adminCreditsErrorKey(e)));
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [
    page,
    sort,
    debouncedQ,
    tier,
    workspace,
    includeRemoved,
    refreshTick,
    t,
  ]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const handleResetBalance = async (u: CreditUserRow) => {
    if (!capabilities?.credit_user_quota_write) return;
    setResettingUserId(u.user_id);
    setResetError(null);
    try {
      await patchCreditUser(u.user_id, { credit_balance: u.credit_quota });
      setResetUser(null);
      onAfterMutate();
    } catch (e: unknown) {
      setResetError(t(adminCreditsErrorKey(e)));
    } finally {
      setResettingUserId(null);
    }
  };

  const rowProps = (u: CreditUserRow): UserRowProps => ({
    user: u,
    onEdit: () => setEditingUser(u),
    onGrant: () => setGrantingUser(u),
    onDrilldown: () => router.push(`/admin/credits/users?user_id=${encodeURIComponent(u.user_id)}`),
    onAdjustTeamQuota,
    onResetBalance: () => setResetUser(u),
    capabilities,
    t,
  });

  return (
    <section className="legacy-credits-card credits-users">
      <h2 className="legacy-credits-section-title">{t("users_table_title")}</h2>

      {/* Filter toolbar. */}
      <div className="legacy-credits-toolbar">
        <SearchField
          type="text"
          label={t("search_placeholder")}
          value={q}
          onChange={(next) => { setQ(next); setPage(1); }}
          className="legacy-credits-search"
        />
        <FilterMenuButton<"" | "pro" | "ultra">
          value={tier}
          onChange={(next) => { setTier(next); setPage(1); }}
          options={[
            { value: "", label: t("filter_tier_all") },
            { value: "pro", label: t("tier_pro") },
            { value: "ultra", label: t("tier_ultra") },
          ]}
          format={(value) => t("filter_tier_value", { value })}
          menuLabel={t("filter_tier")}
          active={tier !== ""}
        />
        <FilterMenuButton<SortKey>
          value={sort}
          onChange={(next) => { setSort(next); setPage(1); }}
          options={[
            { value: "attention", label: t("sort_attention") },
            { value: "spend", label: t("sort_spend") },
            { value: "balance_pct", label: t("sort_balance_pct") },
            { value: "email", label: t("sort_email") },
            { value: "last_activity", label: t("sort_last_activity") },
          ]}
          format={(value) => t("sort_value", { value })}
          menuLabel={t("sort_label")}
          active={false}
        />
        <FilterChip
          check
          pressed={includeRemoved}
          onPressedChange={(next) => { setIncludeRemoved(next); setPage(1); }}
        >
          {t("filter_show_removed")}
        </FilterChip>
      </div>

      {/* table */}
      {resetError ? (
        <Banner tone="error" layout="inline">
          {resetError}
        </Banner>
      ) : null}
      {listLayout ? (
        <div className="ui-table-frame legacy-credits-users-frame">
          {loading ? (
            <LoadingSkeleton rows={4} label={t("loading")} />
          ) : error ? (
            <EmptyState kind="error" layout="list" title={error} />
          ) : items.length === 0 ? (
            <EmptyState layout="list" title={t("empty_users")} />
          ) : (
            <ListRows label={t("users_table_title")} className="credits-user-rows">
              {items.map((u) => <UserListRow key={u.user_id} {...rowProps(u)} />)}
            </ListRows>
          )}
        </div>
      ) : (
      <div className="ui-table-frame legacy-credits-users-frame">
        <Table frame={false} className="legacy-credits-users-table" label={t("users_table_title")}>
          <thead>
                <tr>
                  <Th>{t("col_email")}</Th>
                  <Th>{t("col_attention")}</Th>
                  <Th>{t("col_tier")}</Th>
                  <Th align="right" num>{t("col_balance_quota")}</Th>
                  <Th align="right" num>{t("col_spend_30d")}</Th>
                  <Th>{t("col_last_activity")}</Th>
              <Th align="right">{t("col_actions")}</Th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
                  <tr><td colSpan={7} className="legacy-credits-state legacy-credits-state--loading">
                    <LoadingSkeleton rows={4} label={t("loading")} />
                  </td></tr>
                ) : error ? (
                  <tr><td colSpan={7}>
                    <EmptyState kind="error" layout="list" title={error} />
                  </td></tr>
                ) : items.length === 0 ? (
                  <tr><td colSpan={7}>
                    <EmptyState layout="list" title={t("empty_users")} />
                  </td></tr>
            ) : (
              items.map((u) => <UserRow key={u.user_id} {...rowProps(u)} />)
            )}
          </tbody>
        </Table>
      </div>
      )}

      <Pagination mode="steps" page={page} pageCount={totalPages} onPageChange={setPage} loading={loading} />

      {editingUser ? (
        <EditUserModal
          user={editingUser}
          capabilities={capabilities}
          onClose={() => setEditingUser(null)}
          onSaved={() => { setEditingUser(null); onAfterMutate(); }}
        />
      ) : null}
      {grantingUser ? (
        <GrantCreditModal
          user={grantingUser}
          onClose={() => setGrantingUser(null)}
          onSuccess={() => { setGrantingUser(null); onAfterMutate(); }}
        />
      ) : null}
      {resetUser ? (
        <ConfirmDialog
          title={t("row_action_reset_user")}
          description={t("reset_confirm_desc", { email: resetUser.email, quota: resetUser.credit_quota.toLocaleString() })}
          confirmLabel={t("row_action_reset_user")}
          cancelLabel={t("cancel_button")}
          tone="danger"
          busy={resettingUserId === resetUser.user_id}
          onCancel={() => setResetUser(null)}
          onConfirm={() => void handleResetBalance(resetUser)}
        />
      ) : null}
    </section>
  );
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

interface UserRowProps {
  user: CreditUserRow;
  onEdit: () => void;
  onGrant: () => void;
  onDrilldown: () => void;
  onAdjustTeamQuota: () => void;
  onResetBalance: () => void;
  capabilities: CreditCapabilities | null;
  t: Translate;
}

/** Email, removed/admin markers, and display name (first table column). */
function UserIdentity({ user, t }: { user: CreditUserRow; t: (key: string) => string }) {
  const isRemoved = user.status === "removed";
  return (
    <>
      <div className="legacy-credits-identity">
        <span className="legacy-credits-email">{user.email}</span>
        {isRemoved ? <Badge tone="outline" size="sm">{t("removed_user_badge")}</Badge> : null}
        {user.is_team_admin ? <Badge size="sm">{t("admin_badge")}</Badge> : null}
      </div>
      {user.display_name ? (
        <div className="legacy-credits-display-name">
          {user.display_name}
        </div>
      ) : null}
    </>
  );
}

function UserBalance({ user }: { user: CreditUserRow }) {
  const balancePct = user.credit_quota > 0 ? user.credit_balance / user.credit_quota : 0;
  const lowBalance = isLowBalance(user);
  return (
    <>
      <div className="legacy-credits-balance">
        <span className={lowBalance ? "legacy-credits-balance-low" : undefined}>
          {user.credit_balance.toLocaleString()}
        </span>
        <span className="legacy-credits-balance-quota"> / {user.credit_quota.toLocaleString()}</span>
      </div>
      <div className="legacy-credits-balance-track">
        <div
          className={`legacy-credits-balance-bar${lowBalance ? " is-low" : ""}`}
          style={{ width: `${Math.max(2, balancePct * 100)}%` }}
        />
      </div>
    </>
  );
}

/** Balance below 20% of quota is red (same table/mobile-row rule). */
function isLowBalance(user: CreditUserRow): boolean {
  const balancePct = user.credit_quota > 0 ? user.credit_balance / user.credit_quota : 0;
  return balancePct < 0.20;
}

/**
 * Removed team users without any activity have no usage details: every “⋯” item is unavailable with its reason,
 * and the mobile whole-row click never navigates (the reason shows under the row).
 */
function hasNoUsageToView(user: CreditUserRow): boolean {
  return user.status === "removed" && !user.last_activity_at;
}

/**
 * Mobile list row (<640). Retain information even at 320px:
 * - Title: email (ellipsis; full value in whole-row button accessible name/hover hint);
 * - Second: nonshrinking plan badge/disabled/admin markers + ellipsized name; plan stays off trailing edge for text width;
 * - Third (at most two lines): balance/quota (red <20%, table rule) · 30d consumption · recent activity;
 * - Trailing: original “⋯” menu;
 * - Whole-row click opens usage details (same “看用量明细” menu action); removed inactive users cannot click, explanation below.
 * Attention items/suggested actions sit below row.
 */
function UserListRow(props: UserRowProps) {
  const { user, t } = props;
  const isRemoved = user.status === "removed";
  const noUsage = hasNoUsageToView(user);
  return (
    <ListRow
      className="credits-user-listrow"
      muted={isRemoved}
      title={<span title={user.email}>{user.email}</span>}
      subtitle={
        <span className="credits-user-listrow-sub">
          <CreditTierBadge tier={user.tier} size="sm" />
          {isRemoved ? <Badge tone="outline" size="sm">{t("removed_user_badge")}</Badge> : null}
          {user.is_team_admin ? <Badge size="sm">{t("admin_badge")}</Badge> : null}
          {user.display_name ? <span className="credits-user-listrow-name">{user.display_name}</span> : null}
        </span>
      }
      openLabel={noUsage ? undefined : user.email}
      onOpen={noUsage ? undefined : props.onDrilldown}
      meta={
        <span className="ui-tabular">
          <span className={isLowBalance(user) ? "legacy-credits-balance-low" : undefined}>
            {user.credit_balance.toLocaleString()}
          </span>
          {" / "}{t("credit_amount", { amount: user.credit_quota.toLocaleString(), count: user.credit_quota })}
          {" · "}
          {user.spend_30d > 0 ? user.spend_30d.toLocaleString() : "—"}
          {" · "}
          <ListTime value={user.last_activity_at} />
        </span>
      }
      actions={<UserRowMenu {...props} />}
      detail={noUsage || user.activation_attention ? (
        <>
          {noUsage ? <p className="credits-user-listrow-reason">{t("row_reason_no_usage")}</p> : null}
          {user.activation_attention ? (
            <AttentionCell
              user={user}
              onGrant={props.onGrant}
              onEdit={props.onEdit}
              onDrilldown={props.onDrilldown}
              onAdjustTeamQuota={props.onAdjustTeamQuota}
              t={t}
            />
          ) : null}
        </>
      ) : undefined}
    />
  );
}

function UserRow(props: UserRowProps) {
  const {
    user,
    onEdit,
    onGrant,
    onDrilldown,
    onAdjustTeamQuota,
    t,
  } = props;
  const isRemoved = user.status === "removed";
  return (
    <TableRow className={`legacy-credits-user-row${isRemoved ? " is-removed" : ""}`}>
      <td className="legacy-credits-td">
        <UserIdentity user={user} t={t} />
      </td>
      <td className="legacy-credits-td">
        <AttentionCell
          user={user}
          onGrant={onGrant}
          onEdit={onEdit}
          onDrilldown={onDrilldown}
          onAdjustTeamQuota={onAdjustTeamQuota}
          t={t}
        />
      </td>
      <td className="legacy-credits-td">
        <CreditTierBadge tier={user.tier} size="sm" />
      </td>
      <td className="legacy-credits-td legacy-credits-td--right ui-num">
        <UserBalance user={user} />
      </td>
      <td className="legacy-credits-td legacy-credits-td--right legacy-credits-td--mono ui-num">
        {user.spend_30d > 0 ? user.spend_30d.toLocaleString() : "—"}
      </td>
      <td className="legacy-credits-td legacy-credits-td--meta ui-tabular">
        <ListTime value={user.last_activity_at} />
      </td>
      <TableActionsCell className="legacy-credits-td legacy-credits-td--right legacy-credits-td--rel">
        <UserRowMenu {...props} />
      </TableActionsCell>
    </TableRow>
  );
}

/**
 * Row "⋯" (RowActionsMenu: portalled, closes once the whole row leaves view). Disabled items keep their reason on a
 * second line: removed from the team first, then missing permission. A removed member without activity has no usage
 * details, so every item is unavailable and says why.
 */
function UserRowMenu({
  user,
  onEdit,
  onGrant,
  onDrilldown,
  onResetBalance,
  capabilities,
  t,
}: UserRowProps) {
  const isRemoved = user.status === "removed";
  const canEdit = !!(
    capabilities?.credit_user_quota_write || capabilities?.credit_user_tier_write
  );
  return (
    <RowActionsMenu
      label={t("more_actions_for", { name: user.email || user.display_name || user.user_id })}
      actions={[
        {
          id: "edit",
          label: t("row_action_edit"),
          onSelect: onEdit,
          disabled: isRemoved || !canEdit,
          disabledReason: isRemoved ? t("row_reason_removed") : t("row_reason_no_edit"),
        },
        {
          id: "grant",
          label: t("row_action_grant"),
          onSelect: onGrant,
          disabled: isRemoved || !capabilities?.credit_grant,
          disabledReason: isRemoved ? t("row_reason_removed") : t("row_reason_no_grant"),
        },
        {
          id: "drilldown",
          label: t("row_action_drilldown"),
          onSelect: onDrilldown,
          disabled: hasNoUsageToView(user),
          disabledReason: t("row_reason_no_usage"),
        },
        // Balance reset clears data, so it confirms first: a red danger item with "…".
        {
          id: "reset",
          label: t("row_action_reset_user_menu"),
          onSelect: onResetBalance,
          danger: true,
          disabled: isRemoved || !capabilities?.credit_user_quota_write,
          disabledReason: isRemoved ? t("row_reason_removed") : t("row_reason_no_reset"),
        },
      ]}
    />
  );
}

function AttentionCell({
  user,
  onGrant,
  onEdit,
  onDrilldown,
  onAdjustTeamQuota,
  t,
}: {
  user: CreditUserRow;
  onGrant: () => void;
  onEdit: () => void;
  onDrilldown: () => void;
  onAdjustTeamQuota: () => void;
  t: (key: string) => string;
}) {
  const item = user.activation_attention;
  if (!item) {
    return <span className="legacy-credits-dash">—</span>;
  }
  const recommended = user.recommended_action ?? item.recommended_action;
  const actionKey = recommended?.key ?? user.recommended_action_key ?? item.recommended_action_key;
  const actionLabel = attentionActionLabel(t, actionKey, recommended?.label ?? actionKey ?? "—");
  const disabled = recommended ? !recommended.allowed : true;
  const flags = (user.segment_flags?.length ? user.segment_flags : item.segment_flags).slice(0, 2);
  const runAction = () => {
    if (disabled) return;
    void trackCreditAttentionActionClicked(item.attention_item_id, {
      action_key: actionKey ?? "unknown",
      source_surface: "users",
      allowed: recommended?.allowed ?? true,
      disabled_reason: recommended?.disabled_reason ?? null,
    }).catch(() => undefined);
    if (actionKey === "grant_credit") {
      onGrant();
      return;
    }
    if (actionKey === "edit_user_quota" || actionKey === "edit_user_tier") {
      onEdit();
      return;
    }
    if (
      actionKey === "increase_team_quota" ||
      actionKey === "increase_team_quota_or_renew" ||
      actionKey === "open_billing"
    ) {
      onAdjustTeamQuota();
      return;
    }
    onDrilldown();
  };

  return (
    <div className="legacy-credits-attn-cell">
      <div className="legacy-credits-attn-cell-head">
        <AttentionSeverityBadge severity={item.severity} />
        <span className="legacy-credits-attn-policy">
          {attentionPolicyLabel(t, user.primary_segment ?? item.primary_segment ?? item.policy_key)}
        </span>
      </div>
      {flags.length ? (
        <div className="legacy-credits-attn-flags">
          {flags.map((flag) => (
            <Badge key={flag} size="sm">
              {attentionPolicyLabel(t, flag)}
            </Badge>
          ))}
        </div>
      ) : null}
      <Button size="sm" disabled={disabled} onClick={runAction} className="legacy-credits-attn-go">
        {actionLabel}
      </Button>
    </div>
  );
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
    case "view_ledger":
      return t("attention_action_view_ledger");
    default:
      return fallback;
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

function Th({ children, align = "left", num = false }: { children: React.ReactNode; align?: "left" | "right" | "center"; num?: boolean }) {
  // Inline styles moved to styles/ui-controls-legacy.css (appearance batch 4; page acceptance B alignment modifiers).
  return (
    <th className={`legacy-credits-th legacy-credits-th--${align}${num ? " ui-num" : ""}`}>{children}</th>
  );
}


