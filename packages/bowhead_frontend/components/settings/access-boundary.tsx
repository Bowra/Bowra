"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { fetchMe } from "@/lib/auth-api";
import { isTeamSettingsPathTab, teamSettingsPath } from "@/lib/team-settings-paths";
import {
  SETTINGS_TAB_REQUIRED_TEAM_ROLES,
  type TeamRole,
  type Tab,
} from "@/components/settings/settings-shell";
import { PageHeader, SettingsPageHeader, usePageFrameTitle } from "@/components/shell/page-frame";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { EmptyState } from "@/components/ui/state-block";
import { AccessWhoCanHelp } from "@/components/access/access-request-panel";
import { accessRequestsEnabledFrom } from "@/lib/use-access-requests-enabled";

type AccessState =
  | { tab: Tab; status: "checking" }
  | { tab: Tab; status: "allowed"; role: TeamRole }
  | { tab: Tab; status: "denied"; role: TeamRole | "unknown" }
  | { tab: Tab; status: "error"; authRequired?: boolean };

const ROLE_LABEL_KEYS: Record<TeamRole | "unknown", string> = {
  owner: "roles.owner",
  team_admin: "roles.team_admin",
  audit_admin: "roles.audit_admin",
  member: "roles.member",
  unknown: "roles.unknown",
};

export function SettingsAccessBoundary({
  tab,
  children,
  headed = false,
  title,
}: {
  tab: Tab;
  children: ReactNode;
  /** The page already has its head (H1) above this boundary, so the checking, denied and error states draw none. */
  headed?: boolean;
  /**
   * Without a head above, the page title these states draw a head with, so the title stays in every state (the page
   * draws its own head once it loads). Inside a `PageFrame` it defaults to the frame's title.
   */
  title?: string;
}) {
  const t = useTranslations("settings.access_boundary");
  const frameTitle = usePageFrameTitle();
  const required = SETTINGS_TAB_REQUIRED_TEAM_ROLES[tab];
  const [retryTick, setRetryTick] = useState(0);
  const [accessRequestsEnabled, setAccessRequestsEnabled] = useState(false);
  const [state, setState] = useState<AccessState>(
    required?.length ? { tab, status: "checking" } : { tab, status: "allowed", role: "member" },
  );

  useEffect(() => {
    let cancelled = false;
    if (!required?.length) {
      setState({ tab, status: "allowed", role: "member" });
      return () => { cancelled = true; };
    }

    setState({ tab, status: "checking" });
    void fetchMe()
      .then((me) => {
        if (cancelled) return;
        const role = (me.team_role || (me.is_team_admin ? "team_admin" : "member")) as TeamRole;
        setAccessRequestsEnabled(accessRequestsEnabledFrom(me));
        setState(required.includes(role)
          ? { tab, status: "allowed", role }
          : { tab, status: "denied", role });
      })
      .catch(() => {
        if (!cancelled) setState({ tab, status: "error" });
      });

    return () => { cancelled = true; };
  }, [required, retryTick, tab]);

  if (!required?.length) {
    return <>{children}</>;
  }

  const labelRole = (role: TeamRole | "unknown") => t(ROLE_LABEL_KEYS[role]);
  const roles = required.map(labelRole).join(", ");
  const nextPath = isTeamSettingsPathTab(tab)
    ? teamSettingsPath(tab)
    : `/settings/${tab}/`;

  if (state.status === "allowed" && state.tab === tab) {
    return <>{children}</>;
  }

  // The page's own head has not rendered yet: keep its title above the state (one H1 in every state).
  const pageTitle = headed ? null : title ?? frameTitle;
  const head = pageTitle === null || pageTitle === undefined ? null
    : frameTitle !== null && title === undefined ? <PageHeader /> : <SettingsPageHeader title={pageTitle} />;
  const retry = { label: t("retry"), onClick: () => setRetryTick((value) => value + 1) };

  if (state.tab !== tab || state.status === "checking") {
    return (
      <>
        {head}
        <LoadingSkeleton variant="form" label={t("checking")} />
      </>
    );
  }

  return (
    <>
      {head}
      {state.status === "denied" ? (
        // Announced as an alert: the answer to the role check that replaced the page.
        <EmptyState
          kind="forbidden"
          announce="assertive"
          title={t("denied_title")}
          body={t("denied_body", { roles, role: labelRole(state.role) })}
          secondaryActions={[retry]}
          aside={accessRequestsEnabled ? <AccessWhoCanHelp scope="team" /> : null}
          data-testid="settings-access-denied"
        />
      ) : (
        <EmptyState
          kind="error"
          title={t("error_title")}
          body={t("error_body", { roles })}
          primaryAction={retry}
          // Signing in again is a full page load through the public sign-in page, back to this page afterwards.
          secondaryActions={[{
            label: t("sign_in"),
            href: `/login/?next=${encodeURIComponent(nextPath)}`,
            navigation: "document",
          }]}
          data-testid="settings-access-error"
        />
      )}
    </>
  );
}
