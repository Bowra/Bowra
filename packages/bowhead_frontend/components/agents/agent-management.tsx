"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { usePathname } from "next/navigation";
import {
  AGENT_MANAGEMENT_TABS,
  agentManagementHref,
  agentManagementServerView,
  agentManagementTabForPath,
  agentManagementTabReadsList,
  isAgentTeamTab,
  withAgentReturnView,
  type AgentManagementTab,
} from "@/lib/agent-navigation";
import { agentDashboardHref } from "@/lib/agent-dashboard";
import { CapabilityLink } from "@/components/capabilities/capability-link";
import { useTranslations } from "next-intl";

import { DialogShell } from "@/components/ui/dialog";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { useListDate } from "@/components/ui/list-time";
import { PageTabs } from "@/components/shell/page-frame";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import {
  archiveAgent,
  getAgentUnhireImpact,
  getAgentReleaseInboxCount,
  getAgentWorkingCopy,
  hireAgent,
  listManagedAgents,
  previewAgentTeamDefault,
  removeAgentTeamDefault,
  setAgentTeamDefault,
  setAgentPersonalStatus,
  unhireAgent,
  type AgentCatalogItem,
  type AgentAssignmentMutation,
  type AgentManagementItem,
  type AgentManagementView,
  type AgentTeamDefaultPreview,
  type AgentUnhireImpact,
} from "@/lib/agents-api";
import { appPath } from "@/lib/base-path";
import { shouldHandleAppLinkClick } from "@/lib/navigation-click";
import { useAppRouter } from "@/lib/use-app-router";
import { useOptionalAuthSession } from "@/lib/auth/auth-session-context";
import { useSpaceSelection } from "@/lib/use-space";
import { handoffAgentToNewChat } from "@/lib/composer-handoff";
import {
  discardSubagentDraft,
  getManualSubagentDraft,
  getSubagentDraft,
  listManualSubagentDrafts,
  listSubagentDrafts,
  SubagentDraftApiError,
  type SubagentDraftListItem,
} from "@/lib/subagent-drafts-api";
import {
  archivedCreatedCount,
  CREATED_SEARCH_ROW_CAP,
  defaultTableQuery,
  viewRows,
  type ManageTableQuery,
} from "@/lib/agent-management-list";
import { useAgentReleaseBarCapability } from "@/lib/use-agent-release-bar-capability";
import { agentArtworkStyle } from "./agent-artwork";
import { agentMark } from "./agent-mark";
import { AgentReleaseInbox } from "./agent-release-inbox";
import { BuiltinAgentsDenied, BuiltinAgentsList, canManageBuiltinAgents } from "./builtin-agents-list";
import {
  AgentManagementTable,
  CreatedDraftStrip,
  TeamAgentsSummary,
  type BulkKind,
  type BulkOutcome,
  type ManageTableHost,
} from "./agent-management-tables";
import { AgentRolePreferencesPanel } from "./agent-role-preferences";
import { AgentTeamTagGovernance, AgentTeamTagsButton } from "./agent-team-tag-governance";
import { AgentPageHeader, useAgentDashboardAccess } from "./agent-page-frame";
import { useAgentListingText } from "./agent-listing-text";
import { LimitedStatus, ReasonRetry, ReasonStatus } from "./availability-reason";
import { useCapabilityLabel } from "./capability-label";
import { genericUserFacingErrorMessage, safeUserFacingErrorMessage, withHttpFailureReason } from "@/lib/user-facing-error";
import { ApiError } from "@/lib/api-client";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { EmptyState } from "@/components/ui/state-block";
import { LoadMore } from "@/components/ui/load-more";

const TABS = AGENT_MANAGEMENT_TABS;
/** Server views with a table (the two Team tabs share "team"). */
const VIEWS: readonly AgentManagementView[] = ["hired", "created", "shared", "archived", "team"];

const LISTING_SAFETY_REASON_KEYS: Record<string, string> = {
  credential_or_secret: "listing_safety_reason_credential_or_secret",
  pii_email: "listing_safety_reason_pii",
  pii_cn_national_id: "listing_safety_reason_pii",
  pii_cn_mobile: "listing_safety_reason_pii",
  forbidden_control_character: "listing_safety_reason_control_character",
  unsafe_url: "listing_safety_reason_unsafe_url",
  listing_content_injection: "listing_safety_reason_content_injection",
  description_routing_hijack: "listing_safety_reason_content_injection",
  listing_safety_check_failed: "listing_safety_reason_check_failed",
};

/** A view's last first-page answer, shown at once when the tab is opened again while the list revalidates. */
type CachedViewRows = {
  items: AgentManagementItem[];
  totalCount: number;
  nextCursor: string | null;
};

function rowCacheKey(owner: string, view: AgentManagementView): string {
  return `${owner}:${view}`;
}

/** Each tab's search, filters and sort, kept while the viewer moves between tabs. */
function initialTableQueries(): Record<AgentManagementView, ManageTableQuery> {
  return Object.fromEntries(VIEWS.map((view) => [view, defaultTableQuery(view)])) as Record<AgentManagementView, ManageTableQuery>;
}

/** Why one row of a bulk action did not happen: the server's message when it gave one, never a raw code. */
function bulkFailureReason(cause: unknown, fallback: string): string {
  if (cause instanceof ApiError && cause.code) {
    const message = safeUserFacingErrorMessage(cause.message, cause.code);
    if (message !== genericUserFacingErrorMessage()) return message;
  }
  return withHttpFailureReason(fallback, cause);
}

// Layout effects do nothing during the static prerender; use a passive effect there to avoid React's warning.
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

type ActiveDialog =
  | { kind: "unhire"; item: AgentCatalogItem; value: AgentUnhireImpact }
  | { kind: "team_default"; item: AgentCatalogItem; value: AgentTeamDefaultPreview }
  | null;

function applyAssignmentMutation(
  item: AgentCatalogItem,
  mutation: AgentAssignmentMutation,
): AgentCatalogItem {
  const status = mutation.assignment.status;
  const listingBlocked = item.listing_safety?.effective_status === "blocked";
  return {
    ...item,
    assignment: { ...item.assignment, ...mutation.assignment },
    availability: {
      ...item.availability,
      runnable: mutation.runnable,
      public_reason: mutation.public_reason,
    },
    actions: {
      ...item.actions,
      hire: !listingBlocked && (status === "not_hired" || status === "removed"),
      enable: !listingBlocked && status === "personal_disabled",
      disable: status === "active",
      unhire: status === "active" || status === "personal_disabled" || status === "access_revoked",
    },
  };
}

function isCatalogItem(item: AgentManagementItem): item is AgentCatalogItem {
  return item.kind !== "agent_archived_management_item";
}

function assignmentStatusKey(item: AgentCatalogItem): string {
  if (item.assignment.status === "active" && !item.availability.runnable) {
    return "assignment_active_unavailable";
  }
  return `assignment_${item.assignment.status}`;
}

export function AgentManagement() {
  const pathname = usePathname();
  const requestedTab = agentManagementTabForPath(pathname ?? (typeof window === "undefined" ? "" : window.location.pathname));
  const router = useAppRouter();
  const t = useTranslations("agents_marketplace");
  const tList = useTranslations("agent_list_v2");
  // FEATURE_AGENT_RELEASE_BAR: the redesigned rows and groups (slices 2-5 tech design §5). The tabs, including the two
  // Team tabs 待审批 and 团队智能体, are the same with the switch on and off.
  const listV2 = useAgentReleaseBarCapability();
  const dashboardAccess = useAgentDashboardAccess();
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const listDate = useListDate();
  const canDirectUse = useOptionalAuthSession()?.me?.capabilities?.composer?.agent_start_use === true;
  const canResumeDrafts = useOptionalAuthSession()?.me?.capabilities?.subagent_authoring?.authoring === true;
  const canResumeManualDrafts = useOptionalAuthSession()?.me?.capabilities?.subagent_authoring?.unified_draft === true;
  const teamId = useOptionalAuthSession()?.me?.team_id ?? "";
  const sessionMe = useOptionalAuthSession()?.me;
  // Manual drafts are saved in a Space: wait for the resolved Space instead of asking without one.
  const spaces = useSpaceSelection();
  const manualDraftSpaceId = canResumeManualDrafts ? spaces.activeId : null;
  const manualDraftSpacePending = canResumeManualDrafts && !manualDraftSpaceId && spaces.loading;
  // A failed Space list is not "no Space": report the drafts as unreadable rather than as none.
  const manualDraftSpaceFailed = canResumeManualDrafts && !manualDraftSpaceId && Boolean(spaces.error);
  const capabilityLabel = useCapabilityLabel();
  const { displayName, summary } = useAgentListingText();
  const [tab, setTab] = useState<AgentManagementTab>(requestedTab);
  // The server view the tab reads: 待审批 and 团队智能体 both read "team"; 内置智能体 reads none.
  const view = agentManagementServerView(tab);
  const readsList = agentManagementTabReadsList(tab);
  // 内置智能体 is for owners and team admins with Agent authoring (the old Team settings page's gate).
  const builtinAccess = canManageBuiltinAgents(sessionMe);
  const [items, setItems] = useState<AgentManagementItem[]>([]);
  // The list answers views.team with the same Team-admin check /me reports as is_team_admin, and actions.create
  // with the authoring capability /me reports as subagent_creator. Start from them so the Team tabs and Create
  // Agent are there on first paint; every list answer replaces both.
  const [visibleViews, setVisibleViews] = useState<Record<AgentManagementView, boolean>>(() => ({
    hired: true, created: true, shared: true, archived: true, team: sessionMe?.is_team_admin === true,
  }));
  const [reviewCount, setReviewCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [validating, setValidating] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [bulkProgress, setBulkProgress] = useState<{ kind: BulkKind; done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeDialog, setActiveDialog] = useState<ActiveDialog>(null);
  const [canCreate, setCanCreate] = useState(() => sessionMe?.capabilities?.subagent_creator === true);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [totalCount, setTotalCount] = useState(0);
  const [statusMessage, setStatusMessage] = useState("");
  const [drafts, setDrafts] = useState<SubagentDraftListItem[]>([]);
  const [draftsError, setDraftsError] = useState<"failed" | "unavailable" | null>(null);
  const [draftsFailure, setDraftsFailure] = useState<unknown>(null);
  // The Team and Space whose drafts are listed: a view opened again keeps them while the list reloads.
  const [draftsScope, setDraftsScope] = useState<string | null>(null);
  const [rosterVersion, setRosterVersion] = useState(0);
  const [manualDraftIds, setManualDraftIds] = useState<ReadonlySet<string>>(new Set());
  const [draftBusyId, setDraftBusyId] = useState<string | null>(null);
  const [tableQueries, setTableQueries] = useState(initialTableQueries);
  const searchLoadRef = useRef(false);
  const searchLoadFailedRef = useRef(false);
  const refreshSequence = useRef(0);
  const previewSequence = useRef(0);
  const dialogTriggerRef = useRef<HTMLElement | null>(null);
  const viewRef = useRef<AgentManagementView>(view);
  const tabRef = useRef<AgentManagementTab>(tab);
  const loadedAdditionalPageRef = useRef(false);
  const listHeadingRef = useRef<HTMLHeadingElement | null>(null);
  // The layout keeps this page mounted across its tab routes; each view keeps its last rows for this user and Team.
  const rowCacheRef = useRef(new Map<string, CachedViewRows>());
  const rowCacheOwnerRef = useRef("");
  viewRef.current = view;
  tabRef.current = tab;
  rowCacheOwnerRef.current = `${sessionMe?.id ?? ""}:${teamId}`;

  const refresh = useCallback(async (
    nextView: AgentManagementView,
    options: {
      append?: boolean;
      cursor?: string | null;
      preserve?: boolean;
      mutationSucceeded?: boolean;
    } = {},
  ) => {
    const sequence = refreshSequence.current + 1;
    refreshSequence.current = sequence;
    if (options.append) setLoadingMore(true);
    else if (options.preserve) setValidating(true);
    else {
      setLoading(true);
      setLoaded(false);
      setItems([]);
      setNextCursor(null);
      setTotalCount(0);
    }
    try {
      const result = await listManagedAgents(nextView, {
        cursor: options.cursor ?? undefined,
        limit: 48,
      });
      if (
        refreshSequence.current !== sequence
        || viewRef.current !== nextView
      ) return false;
      // A table revalidating behind its rows reads every page first and swaps once, so the rows never shrink to
      // the first page and grow back (a first load shows the first page and loads the rest in the background).
      if (listV2 && options.preserve && !options.append) {
        let pageCursor = result.next_cursor ?? null;
        while (pageCursor && result.items.length < CREATED_SEARCH_ROW_CAP) {
          const more = await listManagedAgents(nextView, { cursor: pageCursor, limit: 100 });
          if (refreshSequence.current !== sequence || viewRef.current !== nextView) return false;
          result.items = [...new Map([...result.items, ...more.items].map((item) => [item.agent_id, item])).values()];
          pageCursor = more.next_cursor ?? null;
        }
        result.next_cursor = pageCursor;
      }
      setItems((current) => options.append
        ? [...new Map([...current, ...result.items].map((item) => [item.agent_id, item])).values()]
        : result.items);
      // A replaced first page drops the pages a search loaded; the search loads them again.
      if (!options.append) searchLoadFailedRef.current = false;
      setTotalCount((current) => result.total_count ?? (
        options.append ? current + result.items.length : result.items.length
      ));
      loadedAdditionalPageRef.current = Boolean(options.append);
      setNextCursor(result.next_cursor ?? null);
      if (!options.append) {
        rowCacheRef.current.set(rowCacheKey(rowCacheOwnerRef.current, result.view), {
          items: result.items,
          totalCount: result.total_count ?? result.items.length,
          nextCursor: result.next_cursor ?? null,
        });
      }
      setVisibleViews(result.views);
      setCanCreate(result.actions.create);
      if (result.view !== nextView) {
        router.replace(agentManagementHref(result.view));
        viewRef.current = result.view;
        tabRef.current = result.view;
        setTab(result.view);
      }
      setLoaded(true);
      setError(null);
      return true;
    } catch (cause) {
      if (refreshSequence.current !== sequence) return false;
      setError(withHttpFailureReason(t(options.mutationSucceeded ? "saved_refresh_failed" : "load_failed"), cause, { read: true }));
      return false;
    } finally {
      if (refreshSequence.current === sequence) {
        setLoading(false);
        setLoadingMore(false);
        setValidating(false);
      }
    }
  }, [listV2, router, t]);

  const announceFirstPageReset = useCallback(() => {
    setStatusMessage(t("manage_saved_first_page"));
    window.setTimeout(() => {
      listHeadingRef.current?.scrollIntoView?.({ block: "start" });
      listHeadingRef.current?.focus();
    }, 0);
  }, [t]);

  // Before paint, so a tab never shows the previous view's rows: the next view's last rows, or the loading state.
  useIsomorphicLayoutEffect(() => {
    const cached = rowCacheRef.current.get(rowCacheKey(rowCacheOwnerRef.current, agentManagementServerView(requestedTab)));
    setTab(requestedTab);
    setActiveDialog(null);
    previewSequence.current += 1;
    setItems(cached?.items ?? []);
    setTotalCount(cached?.totalCount ?? 0);
    setNextCursor(cached?.nextCursor ?? null);
    setLoaded(Boolean(cached));
    setLoading(!cached);
    setLoadingMore(false);
    setValidating(false);
    setError(null);
    setStatusMessage("");
    loadedAdditionalPageRef.current = false;
    searchLoadFailedRef.current = false;
  }, [requestedTab]);
  // A view shown from its last rows revalidates quietly; one never loaded here shows the loading rows. Each tab
  // revalidates when opened, also when the other Team tab already loaded the same server view.
  useEffect(() => {
    // 内置智能体 lists the built-in catalog, not a My Agents view; nothing is read for it here.
    if (!agentManagementTabReadsList(tab)) return;
    const nextView = agentManagementServerView(tab);
    void refresh(nextView, { preserve: rowCacheRef.current.has(rowCacheKey(rowCacheOwnerRef.current, nextView)) });
  }, [refresh, tab]);
  useEffect(() => {
    if (view !== "created" || !canResumeDrafts || manualDraftSpacePending) return;
    let cancelled = false;
    const scope = `${teamId}:${manualDraftSpaceId ?? ""}`;
    setDraftsError(null);
    void Promise.all([
      listSubagentDrafts(),
      // Without any Space there is no Space-bound manual draft to continue.
      manualDraftSpaceFailed
        ? Promise.reject(new Error("space_list_unavailable"))
        : manualDraftSpaceId && teamId
          ? listManualSubagentDrafts({ teamId, workspaceId: manualDraftSpaceId })
          : Promise.resolve([]),
    ]).then(([conversationDrafts, manualDrafts]) => {
      const items = [...conversationDrafts, ...manualDrafts]
        .sort((left, right) => right.updated_at.localeCompare(left.updated_at));
      if (!cancelled) {
        setDrafts(items);
        setManualDraftIds(new Set(manualDrafts.map((draft) => draft.draft_id)));
        setDraftsScope(scope);
        setDraftsError(null);
      }
    }).catch((cause: unknown) => {
      if (cancelled) return;
      // During an upgrade the draft store answers 503; say so calmly instead of alerting.
      const unavailable = cause instanceof SubagentDraftApiError && cause.code === "subagent_draft_store_unavailable";
      setDraftsError(unavailable ? "unavailable" : "failed");
      setDraftsFailure(cause);
    });
    return () => { cancelled = true; };
  }, [view, canResumeDrafts, manualDraftSpaceId, manualDraftSpacePending, manualDraftSpaceFailed, teamId]);
  useEffect(() => {
    if (!visibleViews.team) return;
    let cancelled = false;
    void getAgentReleaseInboxCount().then((result) => {
      if (!cancelled) setReviewCount(result.count);
    }).catch(() => {
      if (!cancelled) setReviewCount(0);
    });
    return () => { cancelled = true; };
  }, [visibleViews.team]);

  const draftsReady = draftsScope === `${teamId}:${manualDraftSpaceId ?? ""}`;

  // Decision SD2: the tables load the remaining pages through the cursor in the background, at most 500 rows, and
  // search, filter and sort them in the browser. 待审批 shows no table, so it leaves them to 团队智能体.
  useEffect(() => {
    if (!listV2 || tab === "pending" || !agentManagementTabReadsList(tab) || !nextCursor || loading || validating || loadingMore) return;
    if (searchLoadRef.current || searchLoadFailedRef.current || items.length >= CREATED_SEARCH_ROW_CAP) return;
    searchLoadRef.current = true;
    const sequence = refreshSequence.current;
    const requestView = viewRef.current;
    void (async () => {
      let cursor: string | null = nextCursor;
      let count = items.length;
      try {
        while (cursor && count < CREATED_SEARCH_ROW_CAP) {
          const result = await listManagedAgents(requestView, { cursor, limit: 100 });
          if (refreshSequence.current !== sequence || viewRef.current !== requestView) return;
          setItems((current) => {
            const merged = [...new Map([...current, ...result.items].map((item) => [item.agent_id, item])).values()];
            // The next visit to this tab starts from every row loaded so far.
            rowCacheRef.current.set(rowCacheKey(rowCacheOwnerRef.current, requestView), {
              items: merged,
              totalCount: result.total_count ?? merged.length,
              nextCursor: result.next_cursor ?? null,
            });
            return merged;
          });
          loadedAdditionalPageRef.current = true;
          count += result.items.length;
          cursor = result.next_cursor ?? null;
          setNextCursor(cursor);
        }
      } catch (cause) {
        if (refreshSequence.current !== sequence) return;
        searchLoadFailedRef.current = true;
        setError(withHttpFailureReason(t("load_failed"), cause, { read: true }));
      } finally {
        searchLoadRef.current = false;
      }
    })();
  }, [listV2, tab, nextCursor, loading, validating, loadingMore, items.length, t]);

  const deleteDraft = async (draft: SubagentDraftListItem, trigger: HTMLElement) => {
    const name = draft.title || t("drafts_untitled");
    const confirmed = await confirm({
      title: tList("draft_delete_title", { name }),
      description: tList("draft_delete_body"),
      confirmLabel: tList("draft_delete_confirm"),
      returnFocusRef: { current: trigger },
    });
    if (!confirmed) return;
    setStatusMessage("");
    setDraftBusyId(draft.draft_id);
    try {
      // A manual draft lives in a Space: its read and delete name that Space (the list read it there).
      const context = manualDraftIds.has(draft.draft_id) && teamId && manualDraftSpaceId
        ? { teamId, workspaceId: manualDraftSpaceId } : null;
      if (manualDraftIds.has(draft.draft_id) && !context) {
        throw new SubagentDraftApiError(400, "subagent_draft_context_required", "The draft's Space is not resolved");
      }
      const etag = context
        ? (await getManualSubagentDraft(draft.draft_id, context)).etag
        : (await getSubagentDraft(draft.draft_id)).etag;
      await discardSubagentDraft(draft.draft_id, etag, context ?? undefined);
      setDrafts((current) => current.filter((entry) => entry.draft_id !== draft.draft_id));
      setStatusMessage(tList("draft_deleted", { name }));
      window.setTimeout(() => listHeadingRef.current?.focus(), 0);
    } catch (cause) {
      const conflict = cause instanceof SubagentDraftApiError && cause.status === 409;
      setError(withHttpFailureReason(tList(conflict ? "draft_delete_conflict" : "draft_delete_failed", { name }), cause));
    } finally {
      setDraftBusyId(null);
    }
  };

  const changeTab = (next: AgentManagementTab) => {
    if (pendingId !== null || next === tabRef.current) return;
    router.push(agentManagementHref(next));
  };

  const navigate = useCallback((event: MouseEvent<HTMLAnchorElement>, path: string) => {
    if (!shouldHandleAppLinkClick(event)) return;
    event.preventDefault();
    router.push(path);
  }, [router]);

  const closeDialog = useCallback(() => {
    if (pendingId !== null) return;
    previewSequence.current += 1;
    setActiveDialog(null);
  }, [pendingId]);


  useEffect(() => {
    if (activeDialog === null) return;
    const surface = document.querySelector<HTMLElement>(".ui-page-frame-scroll");
    if (!surface) return;
    const previousOverflow = surface.style.overflow;
    surface.style.overflow = "hidden";
    return () => {
      surface.style.overflow = previousOverflow;
    };
  }, [activeDialog]);

  const setStatus = async (item: AgentCatalogItem, status: "active" | "disabled") => {
    if (!item.assignment.row_version) return;
    const actionView = viewRef.current;
    // Tables reload every page, so nothing drops back to the first page.
    const resetsPagination = !listV2 && loadedAdditionalPageRef.current;
    setStatusMessage("");
    setPendingId(item.agent_id);
    try {
      const mutation = await setAgentPersonalStatus(item.agent_id, status, item.assignment.row_version);
      if (viewRef.current === actionView) {
        setItems((current) => current.map((entry) => (
          entry.agent_id === item.agent_id && isCatalogItem(entry) ? applyAssignmentMutation(entry, mutation) : entry
        )));
      }
      const refreshed = await refresh(viewRef.current, { preserve: true, mutationSucceeded: true });
      setRosterVersion((current) => current + 1);
      if (refreshed && resetsPagination) announceFirstPageReset();
      else setStatusMessage(tList(status === "disabled" ? (listV2 ? "status_paused_short" : "status_paused") : "status_enabled", { name: displayName(item) }));
      // The row may move to another group or out of the filtered table; keep keyboard focus near it.
      window.setTimeout(() => focusMovedRow(item.agent_id, () => listHeadingRef.current), 0);
    } catch (cause) {
      setError(withHttpFailureReason(t("action_failed"), cause));
    } finally {
      setPendingId(null);
    }
  };

  const hire = async (item: AgentCatalogItem) => {
    const actionView = viewRef.current;
    // Tables reload every page, so nothing drops back to the first page.
    const resetsPagination = !listV2 && loadedAdditionalPageRef.current;
    setStatusMessage("");
    setPendingId(item.agent_id);
    try {
      const mutation = await hireAgent(item.agent_id);
      if (viewRef.current === actionView) {
        setItems((current) => current.map((entry) => (
          entry.agent_id === item.agent_id && isCatalogItem(entry) ? applyAssignmentMutation(entry, mutation) : entry
        )));
      }
      const refreshed = await refresh(viewRef.current, { preserve: true, mutationSucceeded: true });
      setRosterVersion((current) => current + 1);
      if (refreshed && resetsPagination) announceFirstPageReset();
    } catch (cause) {
      setError(withHttpFailureReason(t("action_failed"), cause));
    } finally {
      setPendingId(null);
    }
  };

  const previewUnhire = async (item: AgentCatalogItem, trigger: HTMLElement) => {
    const previewView = viewRef.current;
    const sequence = previewSequence.current + 1;
    previewSequence.current = sequence;
    dialogTriggerRef.current = trigger;
    setActiveDialog(null);
    setPendingId(item.agent_id);
    try {
      const value = await getAgentUnhireImpact(item.agent_id);
      if (previewSequence.current === sequence && viewRef.current === previewView) {
        setActiveDialog({ kind: "unhire", item, value });
      }
    } catch (cause) {
      if (previewSequence.current === sequence) setError(withHttpFailureReason(t("action_failed"), cause, { read: true }));
    } finally {
      if (previewSequence.current === sequence) setPendingId(null);
    }
  };

  const confirmUnhire = async (scheduleAction?: "pause" | "expire") => {
    if (activeDialog?.kind !== "unhire") return;
    const { item, value } = activeDialog;
    const actionView = viewRef.current;
    // Tables reload every page, so nothing drops back to the first page.
    const resetsPagination = !listV2 && loadedAdditionalPageRef.current;
    setStatusMessage("");
    setPendingId(item.agent_id);
    try {
      const mutation = await unhireAgent(item.agent_id, value, scheduleAction);
      setActiveDialog(null);
      if (viewRef.current === actionView) {
        setItems((current) => actionView === "hired"
          ? current.filter((entry) => entry.agent_id !== item.agent_id)
          : current.map((entry) => (
              entry.agent_id === item.agent_id && isCatalogItem(entry) ? applyAssignmentMutation(entry, mutation) : entry
            )));
      }
      const refreshed = await refresh(viewRef.current, { preserve: true, mutationSucceeded: true });
      setRosterVersion((current) => current + 1);
      if (refreshed && resetsPagination) announceFirstPageReset();
    } catch (cause) {
      setError(withHttpFailureReason(t("action_failed"), cause));
    } finally {
      setPendingId(null);
    }
  };

  const previewDefault = async (item: AgentCatalogItem, trigger: HTMLElement) => {
    const previewView = viewRef.current;
    const sequence = previewSequence.current + 1;
    previewSequence.current = sequence;
    dialogTriggerRef.current = trigger;
    setActiveDialog(null);
    setPendingId(item.agent_id);
    try {
      const action = item.team_default.enabled ? "remove" : "set";
      const value = await previewAgentTeamDefault(item.agent_id, action);
      if (previewSequence.current === sequence && viewRef.current === previewView) {
        setActiveDialog({ kind: "team_default", item, value });
      }
    } catch (cause) {
      if (previewSequence.current === sequence) setError(withHttpFailureReason(t("action_failed"), cause, { read: true }));
    } finally {
      if (previewSequence.current === sequence) setPendingId(null);
    }
  };

  const confirmDefault = async () => {
    if (activeDialog?.kind !== "team_default") return;
    const { item, value } = activeDialog;
    const actionView = viewRef.current;
    // Tables reload every page, so nothing drops back to the first page.
    const resetsPagination = !listV2 && loadedAdditionalPageRef.current;
    setStatusMessage("");
    setPendingId(item.agent_id);
    try {
      if (value.action === "set") {
        await setAgentTeamDefault(item.agent_id);
      } else {
        await removeAgentTeamDefault(item.agent_id);
      }
      setActiveDialog(null);
      if (viewRef.current === actionView) {
        setItems((current) => current.map((entry) => entry.agent_id === item.agent_id && isCatalogItem(entry)
          ? { ...entry, team_default: { ...entry.team_default, enabled: value.action === "set" } }
          : entry));
      }
      const refreshed = await refresh(viewRef.current, { preserve: true, mutationSucceeded: true });
      if (refreshed && resetsPagination) announceFirstPageReset();
    } catch (cause) {
      setError(withHttpFailureReason(t("action_failed"), cause));
    } finally {
      setPendingId(null);
    }
  };

  /**
   * Bulk actions (no bulk API): the existing per-Agent request for each row in turn, one refresh at the end.
   * Archive and unhire confirm first, naming the Agents; rows already in the asked state are left alone.
   */
  const runBulk = async (kind: BulkKind, chosen: AgentCatalogItem[]): Promise<BulkOutcome | null> => {
    if (!chosen.length || pendingId !== null) return null;
    const outcome: BulkOutcome = { done: [], already: [], failed: [] };
    const fail = (item: AgentCatalogItem, reason: string) => outcome.failed.push({ id: item.agent_id, name: displayName(item), reason });
    // One request per Agent: the bar counts each finished one, whatever its result.
    const progress = (total: number) => {
      let done = 0;
      setBulkProgress({ kind, done, total });
      return () => { done += 1; setBulkProgress({ kind, done, total }); };
    };
    const notAvailable = tList("bulk_reason_not_available");
    const names = (items: AgentCatalogItem[]) => <ul className="am-mt-confirm-list">{items.map((item) => <li key={item.agent_id}>{displayName(item)}</li>)}</ul>;
    const returnFocusRef = { current: document.activeElement instanceof HTMLElement ? document.activeElement : null };
    const impacts = new Map<string, AgentUnhireImpact>();
    const running: string[] = [];
    if (kind === "archive") {
      const confirmed = await confirm({
        title: chosen.length === 1 ? tList("archive_title_one", { name: displayName(chosen[0]) }) : tList("archive_title_many", { count: chosen.length }),
        description: <>{chosen.length > 1 ? names(chosen) : null}<p>{tList("archive_body")}</p></>,
        confirmLabel: tList("archive_confirm"),
        returnFocusRef,
      });
      if (!confirmed) return null;
    }
    setStatusMessage("");
    setPendingId("bulk");
    try {
      if (kind === "unhire") {
        // Preview each one first, as the single unhire does: running work keeps an Agent, active schedules pause.
        const eligible: AgentCatalogItem[] = [];
        for (const item of chosen) {
          if (!item.actions.unhire) { fail(item, notAvailable); continue; }
          try {
            const impact = await getAgentUnhireImpact(item.agent_id);
            if (impact.running_count) {
              running.push(displayName(item));
              fail(item, t("unhire_running_blocked"));
            }
            else { impacts.set(item.agent_id, impact); eligible.push(item); }
          } catch (cause) {
            fail(item, bulkFailureReason(cause, t("action_failed")));
          }
        }
        if (eligible.length) {
          const schedules = eligible.reduce((sum, item) => sum + (impacts.get(item.agent_id)?.active_count ?? 0), 0);
          setPendingId(null);
          const confirmed = await confirm({
            title: eligible.length === 1 ? t("unhire_title", { name: displayName(eligible[0]) }) : tList("unhire_title_many", { count: eligible.length }),
            description: <>
              {eligible.length > 1 ? names(eligible) : null}
              <p>{tList("unhire_body_many")}</p>
              {schedules ? <p>{tList("unhire_schedules_many", { count: schedules })}</p> : null}
              {running.length ? <p>{tList("unhire_running_many", { names: running.join(tList("review_list_separator")) })}</p> : null}
            </>,
            confirmLabel: schedules ? t("pause_and_unhire") : tList("unhire_confirm_many"),
            returnFocusRef,
          });
          if (!confirmed) return null;
          setPendingId("bulk");
        }
        const step = progress(eligible.length);
        for (const item of eligible) {
          const impact = impacts.get(item.agent_id)!;
          try {
            await unhireAgent(item.agent_id, impact, impact.active_count ? "pause" : undefined);
            outcome.done.push(item.agent_id);
          } catch (cause) {
            fail(item, bulkFailureReason(cause, t("action_failed")));
          }
          step();
        }
      } else {
        const step = progress(chosen.length);
        for (const item of chosen) {
          try {
            if (kind === "pause" || kind === "enable") {
              const target = kind === "pause" ? "personal_disabled" : "active";
              if (item.assignment.status === target) { outcome.already.push(item.agent_id); continue; }
              const allowed = kind === "pause" ? item.actions.disable : item.actions.enable;
              if (!allowed || !item.assignment.row_version) { fail(item, notAvailable); continue; }
              await setAgentPersonalStatus(item.agent_id, kind === "pause" ? "disabled" : "active", item.assignment.row_version);
            } else if (kind === "hire") {
              if (!item.actions.hire) {
                if (item.assignment.status === "active" || item.assignment.status === "personal_disabled") outcome.already.push(item.agent_id);
                else fail(item, notAvailable);
                continue;
              }
              await hireAgent(item.agent_id);
            } else {
              // Archive needs the Agent's own version, which only its workbench read carries.
              const detail = await getAgentWorkingCopy(item.agent_id);
              if (!detail.actions.archive) { fail(item, notAvailable); continue; }
              const result = await archiveAgent(item.agent_id, detail.aggregate_row_version);
              outcome.pausedSchedules = (outcome.pausedSchedules ?? 0) + result.paused_schedule_count;
            }
            outcome.done.push(item.agent_id);
          } catch (cause) {
            fail(item, bulkFailureReason(cause, kind === "archive" ? t("release_archive_failed") : t("action_failed")));
          } finally {
            step();
          }
        }
      }
      if (outcome.done.length) {
        await refresh(viewRef.current, { preserve: true, mutationSucceeded: true });
        setRosterVersion((current) => current + 1);
      }
      return outcome;
    } finally {
      setPendingId(null);
      setBulkProgress(null);
    }
  };

  const emptyState = (
    <EmptyState
      title={t(`empty_${view}_title`)}
      body={t(`empty_${view}_body`)}
      primaryAction={view === "hired" || view === "shared" ? { label: t("find_agents"), href: "/agents/marketplace/" } : undefined}
    />
  );
  const tableHost: ManageTableHost = {
    view,
    pending: pendingId !== null,
    canDirectUse,
    onNavigate: navigate,
    onOpen: (path) => router.push(path),
    onStartUse: (item) => handoffAgentToNewChat({ agentId: item.agent_id, label: displayName(item) }),
    onHire: (item) => void hire(item),
    onSetStatus: (item, status) => void setStatus(item, status),
    onUnhire: (item, trigger) => void previewUnhire(item, trigger),
    onTeamDefault: (item, trigger) => void previewDefault(item, trigger),
    onRetry: () => void refresh(view, { preserve: true }),
    onBulk: runBulk,
    bulkProgress,
  };
  const archivedInCreated = view === "created" ? archivedCreatedCount(items) : 0;
  const renderTable = () => (
    <AgentManagementTable
      key={view}
      view={view}
      items={items}
      loading={loading}
      loaded={loaded}
      error={Boolean(error)}
      totalCount={totalCount}
      nextCursor={nextCursor}
      query={tableQueries[view]}
      onQueryChange={(next) => setTableQueries((current) => ({ ...current, [view]: next }))}
      host={tableHost}
      emptyState={emptyState}
      headingRef={listHeadingRef}
      onlyArchived={archivedInCreated > 0}
      before={view === "created" && canResumeDrafts && draftsReady && !draftsError && drafts.length > 0
        ? <CreatedDraftStrip drafts={drafts} busyDraftId={draftBusyId} onNavigate={navigate} onDelete={(draft, trigger) => void deleteDraft(draft, trigger)} />
        : view === "team"
          ? <TeamAgentsSummary rows={viewRows(items, "team")} complete={loaded && !loading && !nextCursor} overviewHref={dashboardAccess ? agentDashboardHref(agentManagementHref("team")) : null} />
          : undefined}
      toolbarEnd={view === "team" ? <AgentTeamTagsButton /> : undefined}
      after={archivedInCreated ? (
        <p className="am-list-v2-pointer">
          {tList.rich(!nextCursor ? "archived_pointer" : "archived_pointer_some", {
            count: archivedInCreated,
            link: (chunks) => <a href={appPath(agentManagementHref("archived"))} onClick={(event) => navigate(event, agentManagementHref("archived"))}>{chunks}</a>,
          })}
        </p>
      ) : undefined}
    />
  );

  // 内置智能体 follows the Team group's visibility (from the session, then each list answer) and Agent authoring.
  const visibleTabs = TABS.filter((value) => value === "builtin"
    ? builtinAccess && visibleViews.team
    : visibleViews[agentManagementServerView(value)]);
  const firstTeamTab = visibleTabs.find(isAgentTeamTab);

  return (
    <div className="am-page am-manage-page">
      <div className="am-page-content" inert={activeDialog !== null ? true : undefined}>
      {/* A Team tab acts for the whole Team, so the head says so instead of the personal wording. */}
      <AgentPageHeader page="manage" canCreate={canCreate} description={t(isAgentTeamTab(tab) ? "manage_subtitle_team" : "manage_subtitle")} />
      <div inert={pendingId !== null ? true : undefined} aria-disabled={pendingId !== null || undefined}>
        <PageTabs
          label={t("manage_views")}
          items={visibleTabs.map((value) => ({
            key: value,
            // Personal tabs, then the Team group (owners and team admins): 待审批 with its count, 团队智能体 and
            // 内置智能体. The group label sits on its first visible tab.
            label: value === "pending" ? tList("view_team") : t(`view_${value}`),
            href: agentManagementHref(value),
            current: value === tab,
            count: value === "pending" && reviewCount ? reviewCount : undefined,
            groupLabel: value === firstTeamTab ? tList("tab_group_team") : undefined,
          }))}
          onNavigate={(item) => changeTab(item.key as AgentManagementTab)}
        />
      </div>
      {view === "created" && canResumeDrafts && draftsError === "failed" ? <p role="alert">{withHttpFailureReason(t("drafts_load_failed"), draftsFailure, { read: true })}</p> : null}
      {view === "created" && canResumeDrafts && draftsError === "unavailable" ? <p role="status">{t("drafts_unavailable")}</p> : null}
      {!listV2 && view === "created" && canResumeDrafts && draftsReady && !draftsError && drafts.length > 0 ? (
        <section className="am-management-context" aria-labelledby="am-resume-drafts-title">
          <div>
            <span>{t("drafts_eyebrow")}</span>
            <h2 id="am-resume-drafts-title">{t("drafts_title")}</h2>
            <p>{t("drafts_body")}</p>
            <ul className="am-resumable-drafts">
              {drafts.map((draft) => {
                const path = `/?agent_draft=${encodeURIComponent(draft.draft_id)}`;
                return <li key={draft.draft_id}>
                  <a href={appPath(path)} onClick={(event) => navigate(event, path)}>
                    {draft.title || t("drafts_untitled")} · {t("drafts_continue")}
                  </a>
                  <small className="legacy-am-muted-block">
                    {t(draft.source_mode === "manual" ? "drafts_source_manual" : "drafts_source_ai")}
                    {" · "}{t(`drafts_status_${draft.draft_status}` as never)}
                    {" · "}{t("drafts_updated", { date: listDate(draft.updated_at)?.label ?? "—" })}
                  </small>
                </li>;
              })}
            </ul>
          </div>
        </section>
      ) : null}
      {/* 待审批 shows only the approval queue, which reports its own failures; the list read there only decides the tabs. */}
      {error && tab !== "pending" && readsList ? <Banner tone="error" actions={<Button size="sm" onClick={() => void refresh(view)}>{t("retry")}</Button>}>{error}</Banner> : null}
      <p className="sr-only" role="status" aria-live="polite">{statusMessage}</p>
      {tab === "pending" ? <AgentReleaseInbox totalCount={reviewCount} /> : null}
      {/* 内置智能体: the built-in catalog's cards; anyone else who opens the route directly gets the reason. */}
      {tab === "builtin" ? builtinAccess ? <BuiltinAgentsList /> : <BuiltinAgentsDenied /> : null}
      {/* With the switch on, 团队智能体 opens the vocabulary from 管理标签 in its toolbar. */}
      {tab === "team" && !listV2 ? <AgentTeamTagGovernance /> : null}
      {listV2 || tab === "pending" || !readsList ? null : <section className="am-management-context" aria-labelledby="am-management-context-title">
        <div>
          <span>{t(`view_${view}_eyebrow` as never)}</span>
          <h2 id="am-management-context-title">{t(`view_${view}_title` as never)}</h2>
          <p>{t(`view_${view}_body` as never)}</p>
        </div>
        <strong aria-live="polite">
          {loading
            ? t("view_loading")
            : validating
              ? t("view_result_count_updating", { count: totalCount })
              : t("view_result_count", { count: totalCount })}
        </strong>
      </section>}
      {tab === "pending" || !readsList ? null : listV2 ? renderTable() : <section className="am-management-list" aria-busy={loading || validating || loadingMore}>
        <h2 ref={listHeadingRef} className="sr-only" tabIndex={-1}>{t(`view_${view}`)}</h2>
        {loading ? [0, 1, 2].map((value) => <div key={value} className="am-management-row am-skeleton" />) : items.length ? items.map((item) => !isCatalogItem(item) ? (
          <article className="am-management-row" key={item.agent_id}>
            <CapabilityLink className="am-management-identity" href={withAgentReturnView(`/agents/manage/configure/?agent_id=${encodeURIComponent(item.agent_id)}`, view)}>
              <span className="am-management-mark" style={agentArtworkStyle(`${item.agent_id}:${item.display_name}`)}>{agentMark(item.display_name)}</span>
              <div><h2>{item.display_name}</h2><p>{item.summary}</p><small>{t("release_version_label", { version: item.release_sequence })}</small></div>
            </CapabilityLink>
            <div className="am-management-status"><span data-status="relationship-archived">{t("relationship_archived")}</span><small>{t("release_archived_at", { date: listDate(item.archived_at)?.label ?? "—" })}</small></div>
            <div className="am-management-actions"><ButtonLink size="sm" href={withAgentReturnView(`/agents/manage/configure/?agent_id=${encodeURIComponent(item.agent_id)}`, view)}>{t("release_review_and_restore")}</ButtonLink></div>
          </article>
        ) : (
          <article className="am-management-row" key={item.agent_id} data-agent-id={item.agent_id}>
            {item.actions.view_detail ? (
              <a className="am-management-identity" href={appPath(withAgentReturnView(`/agents/detail/?id=${encodeURIComponent(item.agent_id)}`, view))} onClick={(event) => navigate(event, withAgentReturnView(`/agents/detail/?id=${encodeURIComponent(item.agent_id)}`, view))}>
                <span className="am-management-mark" style={agentArtworkStyle(`${item.agent_id}:${displayName(item)}`)}>{agentMark(displayName(item))}</span>
                <div><h2>{displayName(item)}</h2><p>{summary(item)}</p><small>{item.capabilities.slice(0, 3).map(capabilityLabel).join(" · ")}</small></div>
              </a>
            ) : (
              <div className="am-management-identity">
                <span className="am-management-mark" style={agentArtworkStyle(`${item.agent_id}:${displayName(item)}`)}>{agentMark(displayName(item))}</span>
                <div><h2>{displayName(item)}</h2><p>{summary(item)}</p></div>
              </div>
            )}
            <div className="am-management-status">
              {item.listing_safety?.effective_status === "blocked" ? (
                <>
                  <span data-status="listing-blocked">{t("listing_safety_blocked")}</span>
                  <small className="am-listing-safety-reason">
                    {t((LISTING_SAFETY_REASON_KEYS[item.listing_safety.reasons[0] ?? ""] ?? "listing_safety_reason_unknown") as never)}
                  </small>
                </>
              ) : null}
              <ReasonStatus item={item} enabled={view === "hired" || (view === "created" && item.assignment.status === "removed")}>
                <span data-status={view === "hired" && assignmentStatusKey(item) === "assignment_active_unavailable"
                  ? "assignment-unavailable"
                  : `relationship-${view}`}>
                  {t((view === "created"
                    ? "relationship_owner"
                    : view === "shared"
                      ? "relationship_shared"
                      : view === "team" && item.team_default.enabled
                        ? "relationship_team_default"
                        : view === "team"
                          ? "relationship_team_catalog"
                          : assignmentStatusKey(item)) as never)}
                </span>
              </ReasonStatus>
              {view === "created" && item.lifecycle_state === "archived" ? <span data-status="relationship-archived">{t("relationship_archived")}</span> : null}
              <LimitedStatus item={item} enabled={view === "hired"} />
              {view === "shared" ? <small>{t(assignmentStatusKey(item) as never)}</small> : null}
              <small>
                {item.source.owner_label ? t("by_creator", { name: item.source.owner_label }) : t("by_bowhead")}
                {item.assignment.source ? ` · ${t((item.relationship === "owned" && item.assignment.source === "user_hired" ? "source_owner_added" : item.assignment.source === "system" ? "source_assignment_system" : `source_${item.assignment.source}`) as never)}` : ""}
              </small>
            </div>
            <div className="am-management-actions">
              {canDirectUse && item.availability.runnable && item.assignment.status === "active" ? <Button variant="primary" size="sm" onClick={() => handoffAgentToNewChat({ agentId: item.agent_id, label: displayName(item) })}>{t("start_use")}</Button> : null}
              {view === "hired" ? <ReasonRetry item={item} disabled={pendingId !== null} onRetry={() => void refresh(view, { preserve: true })} /> : null}
              {(view === "shared" || view === "created") && item.actions.hire ? <Button variant="primary" size="sm" disabled={pendingId !== null} onClick={() => void hire(item)}>{t("hire")}</Button> : null}
              {(view === "hired" || view === "shared") && item.actions.disable ? <Button size="sm" disabled={pendingId !== null} onClick={() => void setStatus(item, "disabled")}>{t("pause")}</Button> : null}
              {(view === "hired" || view === "shared") && item.actions.enable ? <Button size="sm" disabled={pendingId !== null} onClick={() => void setStatus(item, "active")}>{t("enable")}</Button> : null}
              {(view === "created" || view === "team") && item.actions.manage && item.manager_url ? <ButtonLink size="sm" href={withAgentReturnView(item.manager_url, view)}>{t("configure")}</ButtonLink> : null}
              {view === "team" && item.actions.manage_team_default ? (
                <Button size="sm" disabled={pendingId !== null} onClick={(event) => void previewDefault(item, event.currentTarget)}>
                  {item.team_default.enabled ? t("remove_team_default") : t("set_team_default")}
                </Button>
              ) : null}
              {(view === "hired" || view === "shared") && item.actions.unhire ? (
                <RowActionsMenu
                  label={t("more_actions_for", { name: displayName(item) })}
                  pending={pendingId !== null}
                  actions={[{
                    id: "unhire",
                    label: t("unhire"),
                    danger: true,
                    disabled: pendingId !== null,
                    // Closing confirmation returns focus to this row's “⋯”
                    onSelect: () => void previewUnhire(item, rowMoreButton(item.agent_id)),
                  }]}
                />
              ) : null}
            </div>
          </article>
        )) : loaded && !error ? emptyState : null}
      </section>}
      {nextCursor && !loading && !listV2 && tab !== "pending" && readsList ? (
        // A row action in flight keeps the list as it is until it settles.
        <LoadMore className="am-load-more" hasMore loading={loadingMore} labels={{ more: t("load_more"), loading: t("loading_more") }}
          onLoadMore={async () => { if (pendingId === null) await refresh(viewRef.current, { append: true, cursor: nextCursor }); }} />
      ) : null}
      {/* Below the Agent list, and only once a role has two verified candidates (design §7.5). */}
      {view === "hired" && loaded ? <AgentRolePreferencesPanel rosterVersion={rosterVersion} /> : null}
      </div>

      {activeDialog?.kind === "unhire" ? (
        <DialogShell
          onClose={closeDialog}
          busy={pendingId !== null}
          mount="inline"
          returnFocusRef={dialogTriggerRef}
          labelledBy="am-unhire-title"
          backdropClassName="am-dialog-backdrop"
          panelClassName="am-dialog"
          panelProps={{ "aria-describedby": "am-unhire-description" }}
        >
          <span>{t("unhire_review")}</span>
          <h2 id="am-unhire-title">{t("unhire_title", { name: displayName(activeDialog.item) })}</h2>
          <p id="am-unhire-description">{activeDialog.value.running_count ? t("unhire_running_blocked") : activeDialog.value.active_count ? t("unhire_schedule_impact", { count: activeDialog.value.active_count }) : t("unhire_no_schedule_impact")}</p>
          {activeDialog.value.jobs.length ? <ul>{activeDialog.value.jobs.map((job) => <li key={job.id}><span>{job.name}</span><small>{job.has_in_flight_run ? t("running") : t(`schedule_${job.status}` as never)}</small></li>)}</ul> : null}
          <footer>
            <Button disabled={pendingId !== null} onClick={closeDialog}>{t("cancel")}</Button>
            {!activeDialog.value.running_count ? <Button variant="danger" disabled={pendingId !== null} onClick={() => void confirmUnhire(activeDialog.value.active_count ? "pause" : undefined)}>{activeDialog.value.active_count ? t("pause_and_unhire") : t("confirm_unhire")}</Button> : null}
          </footer>
        </DialogShell>
      ) : null}
      {activeDialog?.kind === "team_default" ? (
        <DialogShell
          onClose={closeDialog}
          busy={pendingId !== null}
          mount="inline"
          returnFocusRef={dialogTriggerRef}
          labelledBy="am-default-title"
          backdropClassName="am-dialog-backdrop"
          panelClassName="am-dialog"
          panelProps={{ "aria-describedby": "am-default-description" }}
        >
          <span>{t("team_default_review")}</span>
          <h2 id="am-default-title">
            {activeDialog.value.action === "set"
              ? t("team_default_set_title", { name: displayName(activeDialog.item) })
              : t("team_default_remove_title", { name: displayName(activeDialog.item) })}
          </h2>
          <p id="am-default-description">
            {activeDialog.value.action === "set"
              ? t("team_default_set_impact", {
                affected: activeDialog.value.affected_count,
                optedOut: activeDialog.value.opted_out_count,
              })
              : t("team_default_remove_impact", { affected: activeDialog.value.affected_count })}
          </p>
          <footer>
            <Button disabled={pendingId !== null} onClick={closeDialog}>{t("cancel")}</Button>
            <Button variant="primary" disabled={pendingId !== null} onClick={() => void confirmDefault()}>
              {activeDialog.value.action === "set" ? t("confirm_team_default") : t("confirm_remove_team_default")}
            </Button>
          </footer>
        </DialogShell>
      ) : null}
      {confirmDialog}
    </div>
  );
}

/**
 * After 停用 / 重新启用 the row re-renders elsewhere: focus the row's first action, or `fallback` (the list heading)
 * when a filter now hides it. Only while focus was lost (on the page body), never taken from where the viewer moved it.
 */
function focusMovedRow(agentId: string, fallback: () => HTMLElement | null): void {
  const active = document.activeElement;
  if (active && active !== document.body && active.isConnected) return;
  const row = Array.from(document.querySelectorAll<HTMLElement>("[data-agent-id]"))
    .find((element) => element.dataset.agentId === agentId);
  if (!row) {
    fallback()?.focus();
    return;
  }
  const folded = row.closest("details");
  if (folded && !folded.open) folded.open = true;
  row.querySelector<HTMLElement>(":is(.am-management-actions, .ui-table-actions) :is(button, a):not([disabled])")?.focus();
}

/** Management-row “⋯” trigger; fall back to page main if not found. */
function rowMoreButton(agentId: string): HTMLElement {
  const row = Array.from(document.querySelectorAll<HTMLElement>(".am-management-row[data-agent-id]"))
    .find((element) => element.dataset.agentId === agentId);
  return row?.querySelector<HTMLElement>(".ui-row-more") ?? document.body;
}
