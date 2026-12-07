"use client";

import { Suspense, createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type MouseEvent } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";

import { PageActionLink, PageFrame, PageHeader, PageMobileAction } from "@/components/shell/page-frame";
import { RowActionsMenu, type RowAction } from "@/components/ui/row-actions-menu";
import { useAuthSession, useOptionalAuthSession } from "@/lib/auth/auth-session-context";
import { teamRoleForUser } from "@/lib/settings-navigation";
import { agentManagementWorkbenchForPath, agentDetailOrigin, agentManagementHref, type AgentDetailOrigin } from "@/lib/agent-navigation";
import { agentDashboardHref } from "@/lib/agent-dashboard";
import { appPath } from "@/lib/base-path";
import { shouldHandleAppLinkClick } from "@/lib/navigation-click";
import { useAppRouter } from "@/lib/use-app-router";

/** Page whose name titles the phone top bar (P2 batch 6, brand appears once). */
export type AgentPageName = "marketplace" | "manage" | "create" | "charts" | "dashboard" | "detail";

/** Independent Agent pages available from the sidebar. */
export type AgentMainPage = "marketplace" | "manage" | "charts";

const AGENT_MAIN_PAGES: readonly AgentMainPage[] = ["marketplace", "manage", "charts"];

function isMainPage(page: AgentPageName): page is AgentMainPage {
  return (AGENT_MAIN_PAGES as readonly string[]).includes(page);
}

const PAGE_TITLE_KEYS: Record<Exclude<AgentPageName, AgentMainPage | "detail">, "create_agent" | "dashboard_title"> = {
  create: "create_agent",
  dashboard: "dashboard_title",
};

/** The page header reports whether Create Agent is allowed; the frame mirrors it into the phone top bar. */
const AgentHeaderContext = createContext<((canCreate: boolean) => void) | null>(null);

// Layout effects do nothing during the static prerender; use a passive effect there to avoid React's warning.
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * Reads the details page's return parameters. It sits in its own Suspense boundary so the static prerender
 * keeps the frame, and reports before paint so the title never shows another page first.
 */
function AgentDetailOriginReader({ onChange }: { onChange: (origin: AgentDetailOrigin) => void }) {
  const params = useSearchParams();
  const search = params?.toString() ?? (typeof window === "undefined" ? "" : window.location.search);
  const origin = agentDetailOrigin(search);
  useIsomorphicLayoutEffect(() => {
    onChange(origin);
  }, [origin, onChange]);
  return null;
}

export function AgentPageFrame({
  children,
  allowOwnerDeepLink = false,
  adminOnly = false,
  page = "marketplace",
}: {
  children: React.ReactNode;
  allowOwnerDeepLink?: boolean;
  adminOnly?: boolean;
  page?: AgentPageName;
}) {
  const t = useTranslations("agents_marketplace");
  const pageT = useTranslations("agents_page");
  const router = useAppRouter();
  const session = useAuthSession();
  const marketplaceEnabled = Boolean(
    session.me?.capabilities?.subagent_management_v2,
  );
  const role = teamRoleForUser(session.me);
  const adminAllowed = !adminOnly || (session.status === "authenticated" && (role === "owner" || role === "team_admin"));
  const [ownerDeepLink, setOwnerDeepLink] = useState(false);
  const [headerCanCreate, setHeaderCanCreate] = useState(false);
  const [detailOrigin, setDetailOrigin] = useState<AgentDetailOrigin>("marketplace");
  const menuActions = useAgentHeaderMenuActions(page);
  // A layout keeps this frame mounted across the My Agents routes; read the owner deep link again per route.
  const pathname = usePathname();

  useEffect(() => {
    if (adminOnly && session.status !== "authenticated") return;
    if (!adminAllowed) {
      router.replace("/agents/");
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const hasAgentId = allowOwnerDeepLink
      && agentManagementWorkbenchForPath(pathname ?? window.location.pathname) === "configure"
      && Boolean(params.get("agent_id")?.trim());
    setOwnerDeepLink(hasAgentId);
    // Every deployment runs the marketplace cutover at start (IA P3 decision 5); without it the Agent pages are not
    // there, whatever the role.
    if (!marketplaceEnabled && !hasAgentId) {
      router.replace("/capabilities/");
    }
  }, [adminOnly, adminAllowed, session.status, allowOwnerDeepLink, marketplaceEnabled, router, pathname]);

  // Every independent page names itself in the top bar. A details page is titled by the page it was opened
  // from, the same one its "‹ Parent" link and the sidebar name (My agents, Top Charts, overview or Marketplace).
  const titlePage: Exclude<AgentPageName, "detail"> = page === "detail" ? detailOrigin : page;
  const mobileTitle = isMainPage(titlePage) ? titlePage === "charts" ? t("charts_title") : pageT(titlePage === "manage" ? "tab_mine" : "tab_market") : t(PAGE_TITLE_KEYS[titlePage]);
  // A details page keeps the header ⋯ of the Agent pages in the phone top bar.
  const mainActions = isMainPage(page) || page === "detail";

  return (
    // Independent Agent pages share the same frame and action placement.
    <PageFrame
      title={mobileTitle}
      mobileActions={mainActions && (headerCanCreate || menuActions.length) ? (
        <>
          {menuActions.length ? <RowActionsMenu className="am-mobile-more" label={pageT("more_actions")} actions={menuActions} /> : null}
          {headerCanCreate ? <PageMobileAction href="/agents/new/" label={t("create_agent")} icon={Plus} /> : null}
        </>
      ) : undefined}
    >
      {page === "detail" ? <Suspense fallback={null}><AgentDetailOriginReader onChange={setDetailOrigin} /></Suspense> : null}
      <AgentHeaderContext.Provider value={setHeaderCanCreate}>
        {adminAllowed && (marketplaceEnabled || ownerDeepLink) ? (
          children
        ) : (
          <div className="am-page am-detail-page" aria-busy="true">
            <div className="am-detail-loading" />
          </div>
        )}
      </AgentHeaderContext.Provider>
    </PageFrame>
  );
}

/** Whether the viewer may open the Agent overview (`/agents/dashboard/`, an owner and team admin page). */
export function useAgentDashboardAccess(): boolean {
  const session = useOptionalAuthSession();
  const role = teamRoleForUser(session?.me);
  return session?.status === "authenticated"
    && Boolean(session.me?.capabilities?.subagent_management_v2)
    && (role === "owner" || role === "team_admin");
}

/**
 * Header ⋯ items (D2): Agent overview and built-in configuration, each with its existing visibility. 管理内置智能体
 * opens My Agents › 内置智能体; on My Agents itself the tab is there, so the item is not repeated (IA P3 B1).
 */
export function useAgentHeaderMenuActions(page?: AgentPageName): RowAction[] {
  const pageT = useTranslations("agents_page");
  const centers = useTranslations("sidebar.centers");
  const router = useAppRouter();
  const session = useOptionalAuthSession();
  const role = teamRoleForUser(session?.me);
  const admin = role === "owner" || role === "team_admin";
  const dashboardVisible = useAgentDashboardAccess();
  const builtinsVisible = page !== "manage" && admin && Boolean(session?.me?.capabilities?.subagent_creator);
  // The overview's back link returns to the page it was opened from (a My Agents tab, the marketplace or the charts).
  const dashboardPath = agentDashboardHref(usePathname() ?? "");
  // Navigation items are real links (menu contract): a plain click navigates in-app, modified clicks open new tabs.
  const link = (path: string) => ({
    href: appPath(path),
    onSelect: (event: MouseEvent<HTMLElement>) => {
      // The menu may already have prevented the default action while closing, so judge only the modifiers here.
      if (!shouldHandleAppLinkClick({ ...event, defaultPrevented: false, button: event.button ?? 0 })) return;
      event.preventDefault();
      router.push(path);
    },
  });
  return useMemo(() => [
    ...(dashboardVisible ? [{ id: "dashboard", label: pageT("menu_overview"), ...link(dashboardPath) }] : []),
    ...(builtinsVisible ? [{ id: "builtins", label: centers("manage_builtins"), ...link(agentManagementHref("builtin")) }] : []),
  ], [builtinsVisible, centers, dashboardPath, dashboardVisible, pageT, router]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Shared page actions with a distinct title for each Agent destination. */
export function AgentPageHeader({
  page,
  canCreate,
  description,
}: {
  page: AgentMainPage;
  canCreate: boolean;
  description: string;
}) {
  const t = useTranslations("agents_marketplace");
  const pageT = useTranslations("agents_page");
  const setHeaderCanCreate = useContext(AgentHeaderContext);
  const menuActions = useAgentHeaderMenuActions(page);

  useEffect(() => {
    setHeaderCanCreate?.(canCreate);
  }, [canCreate, setHeaderCanCreate]);
  useEffect(() => () => setHeaderCanCreate?.(false), [setHeaderCanCreate]);

  return (
    <>
      <PageHeader
        title={page === "charts" ? t("charts_title") : pageT(page === "manage" ? "tab_mine" : "tab_market")}
        description={description}
        moreActions={menuActions.length ? (
          <RowActionsMenu className="am-page-header-more" label={pageT("more_actions")} actions={menuActions} />
        ) : null}
        primary={canCreate ? (
          <PageActionLink href="/agents/new/" icon={Plus} className="am-page-create">
            {t("create_agent")}
          </PageActionLink>
        ) : null}
      />
    </>
  );
}
