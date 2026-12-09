"use client";

/**
 * V3 admin credits drill-down — individual user usage details.
 *
 * Header: email · tier · balance/quota · 30d consumption + actions (CSV / Edit / Grant)
 * Body: LedgerTable, with complete Session and reference IDs; Turn references open Turn Replay
 * for viewers who can open it (team owners and administrators). Turn Replay checks access itself.
 */

import { Suspense, useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Download } from "lucide-react";

import { AdminShell } from "@/components/admin-shell";
import { Badge } from "@/components/ui/badge";
import { BackLink } from "@/components/ui/back-link";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { EmptyState } from "@/components/ui/state-block";
import { SettingsPageHeader } from "@/components/shell/page-frame";
import { AdminRouteState } from "@/components/shell/AdminRouteState";
import { AccessWhoCanHelpWhenEnabled } from "@/components/access/access-request-panel";
import { EditUserModal } from "@/components/admin/credits/edit-user-modal";
import { GrantCreditModal } from "@/components/admin/credits/grant-credit-modal";
import { LedgerTable } from "@/components/admin/credits/ledger-table";
import { CreditTierBadge } from "@/components/admin/credits/credit-badges";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import {
  AdminCreditsError,
  csvDownloadUrl,
  fetchCreditUserInfo,
  type CreditUserRow,
} from "@/lib/admin-credits-api";
import { adminCreditsErrorKey } from "@/lib/admin-credits-error";
import type { CreditCapabilities, MeUser } from "@/lib/auth-api";
import { useAuthRedirect } from "@/lib/auth/use-auth-redirect";
import { withHttpFailureReason } from "@/lib/user-facing-error";

/**
 * Static-export friendly: replace dynamic route /admin/credits/users/[user_id] with
 * /admin/credits/users?user_id=xxx (query string), avoiding generateStaticParams
 * failure when user_id is unknown at build time (legacy V3 admin credits routing issue).
 *
 * Next.js 15 + output:export requires useSearchParams() inside <Suspense> for
 * prerendering (avoiding CSR bailout). Top-level page default export wraps Suspense; inner uses the hook.
 */
export default function CreditUserDrilldownPage() {
  const t = useTranslations("admin.credits");
  return (
    <Suspense fallback={<LoadingSkeleton rows={4} label={t("loading")} />}>
      <CreditUserDrilldownInner />
    </Suspense>
  );
}

function CreditUserDrilldownInner() {
  const t = useTranslations("admin.credits");
  const searchParams = useSearchParams();
  const user_id = searchParams.get("user_id") ?? "";

  const auth = useAuthRedirect({ requiredCapabilities: ["credits_read"] });
  const creditCaps = creditCapabilities(auth.me);
  // 403 from drill-down API (cross-team) still surfaces as "not_admin" in this page state.
  const [forcedNotAdmin, setForcedNotAdmin] = useState(false);
  const [user, setUser] = useState<CreditUserRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const [editing, setEditing] = useState(false);
  const [granting, setGranting] = useState(false);

  // Fetch user info via dedicated API (P0 fix: avoid list size=200, which misses users in teams larger than 200)
  useEffect(() => {
    if (auth.status !== "authed") return;
    if (forcedNotAdmin) return;
    if (!user_id) {
      setError(t("missing_user_id"));
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchCreditUserInfo(user_id)
      .then((u) => { if (!cancelled) setUser(u); })
      .catch((e: unknown) => {
        if (e instanceof AdminCreditsError && e.status === 403) {
          if (!cancelled) setForcedNotAdmin(true);
          return;
        }
        if (e instanceof AdminCreditsError && e.status === 404) {
          if (!cancelled) setError(t("user_not_found"));
          return;
        }
        if (!cancelled) setError(withHttpFailureReason(t(adminCreditsErrorKey(e)), e, { read: true }));
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [user_id, refreshTick, auth.status, forcedNotAdmin, t]);

  if (auth.status === "loading" || auth.status === "redirecting") {
    return (
      <AdminShell current="credits" mobileTitle={t("page_title")}>
        <AdminRouteState title={t("page_title")}>{t("loading")}</AdminRouteState>
      </AdminShell>
    );
  }
  if (auth.status === "not_admin" || forcedNotAdmin) {
    return (
      <AdminShell current="credits" mobileTitle={t("page_title")}>
        <AdminRouteState title={t("page_title")} tone="forbidden" aside={<AccessWhoCanHelpWhenEnabled scope="team" />}>
          {t("forbidden_prefix")}{t("credits_access_required")}
        </AdminRouteState>
      </AdminShell>
    );
  }
  if (auth.status === "error") {
    return (
      <AdminShell current="credits" mobileTitle={t("page_title")}>
        <AdminRouteState title={t("page_title")} tone="error">
          {t("err_generic")}
        </AdminRouteState>
      </AdminShell>
    );
  }

  const backLink = <BackLink href="/admin/credits/" label={t("page_title")} />;

  return (
    <AdminShell current="credits" mobileTitle={t("page_title")}>
      <div className="admin-config-page admin-credits-user-page">
        {/* The user's email is the page title, so until it loads the back link stands alone. */}
        {loading || error || !user ? backLink : null}

        {loading ? (
          <LoadingSkeleton rows={4} label={t("loading")} />
        ) : error ? (
          <EmptyState kind="error" title={error} />
        ) : user ? (
          <>
            <UserHeader
              user={user}
              crumb={backLink}
              capabilities={creditCaps}
              onEdit={() => setEditing(true)}
              onGrant={() => setGranting(true)}
            />
            <LedgerTable userId={user.user_id} refreshTick={refreshTick} canOpenTurnReplay={auth.isTeamAdmin} />

            {editing ? (
              <EditUserModal
                user={user}
                capabilities={creditCaps}
                onClose={() => setEditing(false)}
                onSaved={() => { setEditing(false); setRefreshTick((k) => k + 1); }}
              />
            ) : null}
            {granting ? (
              <GrantCreditModal
                user={user}
                onClose={() => setGranting(false)}
                onSuccess={() => { setGranting(false); setRefreshTick((k) => k + 1); }}
              />
            ) : null}
          </>
        ) : null}
      </div>
    </AdminShell>
  );
}

function UserHeader({ user, crumb, capabilities, onEdit, onGrant }: {
  user: CreditUserRow;
  crumb: ReactNode;
  capabilities: CreditCapabilities | null;
  onEdit: () => void;
  onGrant: () => void;
}) {
  const t = useTranslations("admin.credits");
  const canEdit = !!(
    capabilities?.credit_user_quota_write || capabilities?.credit_user_tier_write
  );
  return (
    <SettingsPageHeader
      crumb={crumb}
      title={user.email}
      meta={(
        <>
          {user.display_name ? (
            <span className="legacy-credits-user-name">{user.display_name}</span>
          ) : null}
          <CreditTierBadge tier={user.tier} />
          {user.status === "removed" ? <Badge tone="outline">{t("removed_user_badge")}</Badge> : null}
          <span className="legacy-credits-user-balance">
            {t("balance_label")}{" "}
            {t("credit_amount", {
              amount: `${user.credit_balance.toLocaleString()} / ${user.credit_quota.toLocaleString()}`,
              count: user.credit_quota,
            })}
            {" · "}
            {t("spend_30d_label", {
              spend: t("credit_amount", { amount: user.spend_30d.toLocaleString(), count: user.spend_30d }),
            })}
          </span>
        </>
      )}
      secondary={(
        <>
          <ButtonLink href={csvDownloadUrl("user_ledger", { user_id: user.user_id })} download icon={Download}>
            {t("csv_ledger_download")}
          </ButtonLink>
          <Button onClick={onEdit} disabled={user.status === "removed" || !canEdit}>
            {t("row_action_edit")}
          </Button>
        </>
      )}
      primary={(
        <Button variant="primary" onClick={onGrant} disabled={user.status === "removed" || !capabilities?.credit_grant}>
          {t("row_action_grant")}
        </Button>
      )}
    />
  );
}

function creditCapabilities(user: MeUser | null): CreditCapabilities | null {
  return user?.credit_capabilities ?? user?.capabilities?.credit ?? null;
}
