"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";

import { ErrorDiagnosticsInline } from "@/components/error-notice";
import { PersonSpacesPanel } from "@/components/settings/people/person-spaces-panel";
import { Dialog } from "@/components/ui/dialog";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { Notice } from "@/components/ui/notice";
import { EmptyState } from "@/components/ui/state-block";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import {
  fetchAdminMembers,
  fetchMemberWorkspaceGrants,
  type AdminMemberRow,
  type WorkspaceGrantResp,
} from "@/lib/admin-members-api";
import { formatDateTime } from "@/lib/locale";

export type PersonDrawerTab = "spaces" | "account";
const TIER_LABEL_KEY: Record<string, "tier_pro" | "tier_ultra"> = { pro: "tier_pro", ultra: "tier_ultra" };
/** People per page when a person opened from a link is looked up by email. */
const LOOKUP_PAGE_SIZE = 20;

/**
 * One person of the Team, for its owner and administrators: their Spaces, and their account. The Spaces tab works
 * from the person's Space grants alone; the account tab needs the person's row of the people list, which a link to
 * someone outside the current page reads by their email.
 */
export function PersonDrawer({
  memberId,
  row,
  tab,
  refreshKey,
  onTabChange,
  onClose,
  onChanged,
  formatError,
  account,
}: {
  memberId: string;
  /** The person's row on the current page of the list, when it is there. */
  row: AdminMemberRow | null;
  tab: PersonDrawerTab;
  /** Changes when the people list is read again; the drawer reads the person again with it. */
  refreshKey: number;
  onTabChange: (tab: PersonDrawerTab) => void;
  onClose: () => void;
  /** A Space grant changed, so the list's Space counts need reading again. */
  onChanged: () => void;
  /** The People page's sentence for a failed members request. */
  formatError: (caught: unknown) => string;
  /** The account tab's body for the person's row. */
  account: (member: AdminMemberRow) => ReactNode;
}) {
  const t = useTranslations("settings.people");
  const tCredits = useTranslations("admin.credits");
  const locale = useLocale();
  const idBase = useId();
  const [grants, setGrants] = useState<WorkspaceGrantResp | null>(null);
  const [loadFailure, setLoadFailure] = useState<{ message: string; cause: unknown } | null>(null);
  const [lookedUp, setLookedUp] = useState<AdminMemberRow | null | "missing">(null);
  const [retryTick, setRetryTick] = useState(0);
  // The page's sentence builder is a new function on every render; the read must not restart for it.
  const formatErrorRef = useRef(formatError);
  formatErrorRef.current = formatError;

  useEffect(() => {
    setGrants(null);
    setLookedUp(null);
  }, [memberId]);

  useEffect(() => {
    let cancelled = false;
    setLoadFailure(null);
    void fetchMemberWorkspaceGrants(memberId)
      .then((result) => {
        if (!cancelled) setGrants(result);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setLoadFailure({ message: t("person_load_failed", { err: formatErrorRef.current(caught) }), cause: caught });
      });
    return () => {
      cancelled = true;
    };
  }, [memberId, refreshKey, retryTick, t]);

  // Opened from a link to someone outside the current page: find their row by their email.
  const email = grants?.email ?? null;
  useEffect(() => {
    if (row || !email) return;
    let cancelled = false;
    void fetchAdminMembers({ page: 1, size: LOOKUP_PAGE_SIZE, q: email })
      .then((result) => {
        if (!cancelled) setLookedUp(result.items.find((item) => item.user_id === memberId) ?? "missing");
      })
      .catch(() => {
        if (!cancelled) setLookedUp("missing");
      });
    return () => {
      cancelled = true;
    };
  }, [email, memberId, refreshKey, row]);

  const member = row ?? (lookedUp && lookedUp !== "missing" ? lookedUp : null);
  const name = member?.display_name || member?.email || grants?.display_name || grants?.email || "";
  const reload = () => {
    setRetryTick((value) => value + 1);
    onChanged();
  };

  const meta = member ? [
    member.email,
    t(`role_${member.team_role}`),
    TIER_LABEL_KEY[member.tier] ? tCredits(TIER_LABEL_KEY[member.tier]) : member.tier,
    member.last_active_at
      ? t("person_last_active", { date: formatDateTime(member.last_active_at, locale, { dateStyle: "medium" }) || member.last_active_at })
      : t("person_never_active"),
  ].filter(Boolean).join(" · ") : grants?.email ?? "";

  const failed = loadFailure && !grants ? (
    <EmptyState kind="error" layout="list" title={loadFailure.message}
      primaryAction={{ label: t("retry"), onClick: () => setRetryTick((value) => value + 1) }}
      aside={<ErrorDiagnosticsInline error={loadFailure.cause} surface="settings" />} />
  ) : null;

  return (
    <Dialog
      title={name || (failed ? t("person_unavailable_title") : t("loading"))}
      variant="drawer"
      width={560}
      onClose={onClose}
    >
      <div className="space-drawer person-drawer">
        {meta ? <div className="space-drawer-head"><span className="space-drawer-meta">{meta}</span></div> : null}
        {failed ?? (
          <Tabs value={tab} onValueChange={(next) => onTabChange(next as PersonDrawerTab)} idBase={`${idBase}-tabs`}>
            <TabList appearance="underline" aria-label={name || t("person_unavailable_title")}>
              <Tab value="spaces">{t("person_tab_spaces")}</Tab>
              <Tab value="account">{t("person_tab_account")}</Tab>
            </TabList>
            <TabPanel value="spaces" className="space-drawer-panel">
              {grants ? (
                <PersonSpacesPanel memberId={memberId} name={name} items={grants.items} onChanged={reload} />
              ) : <LoadingSkeleton label={t("workspace_loading")} />}
            </TabPanel>
            <TabPanel value="account" className="space-drawer-panel">
              {member ? account(member) : lookedUp === "missing" ? (
                <Notice tone="muted">{t("person_account_missing")}</Notice>
              ) : <LoadingSkeleton label={t("loading")} />}
            </TabPanel>
          </Tabs>
        )}
      </div>
    </Dialog>
  );
}
