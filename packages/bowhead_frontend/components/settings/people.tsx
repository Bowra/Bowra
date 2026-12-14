"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";

import { useEditionMemberDetails } from "@/edition/member-details";
import { OrganizationProfileDialog } from "@/components/admin/access/local-directory-dialogs";
import { MembersTable } from "@/components/admin/members/members-table";
import { DepartmentsPanel } from "@/components/admin/access/departments";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { Segment, SegmentedControl } from "@/components/ui/segmented-control";
import { PromoteModal } from "@/components/admin/members/promote-modal";
import { TransferOwnerDialog } from "@/components/admin/members/transfer-owner-dialog";
import { Button } from "@/components/ui/button";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { ActiveFilterChips } from "@/components/ui/active-filter-chips";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { ConfirmDialog, useConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { focusFirstInvalid } from "@/components/ui/field-context";
import { Notice } from "@/components/ui/notice";
import { Banner } from "@/components/ui/banner";
import { EmptyState } from "@/components/ui/state-block";
import { Pagination } from "@/components/ui/pagination";
import { usePeopleImport } from "@/components/settings/people-import";
import { PersonAccountPanel } from "@/components/settings/people/person-account-panel";
import { PersonDrawer, type PersonDrawerTab } from "@/components/settings/people/person-drawer";
import { spaceErrorReason } from "@/components/settings/team-spaces-errors";
import { SettingsHeaderSlot } from "@/components/settings/settings-shell";
import { Plus, RefreshCw, Trash, Upload, X } from "@/components/icons";
import { fetchMe } from "@/lib/auth-api";
import { getAuthCapabilities, type AuthCapabilities } from "@/lib/invite-api";
import {
  AdminMembersError,
  type AdminMemberRow,
  type AdminMembersListResp,
  type TeamRole,
  type TeamInviteRow,
  type InitialWorkspaceGrant,
  deactivateTeamMember,
  createLocalMember,
  createCredentialRecovery,
  fetchAdminMembers,
  fetchTeamInvitesPage,
  inviteTeamMember,
  resendTeamInvite,
  revokeCredentialRecovery,
  revokeTeamInvite,
  upsertMemberWorkspaceGrant,
} from "@/lib/admin-members-api";
import {
  fetchTeamSpaces,
  type TeamSpaceRow,
} from "@/lib/admin-spaces-api";
import { appPath } from "@/lib/base-path";
import { copyTextWithFallback } from "@/lib/clipboard";
import { DEFAULT_SPACE_ROLE, SPACE_ROLES, useSpaceRoleLabel } from "@/lib/space-roles";
import { withoutNextRouterHistoryMarkers } from "@/lib/url-session-nav";
import { withHttpFailureReason } from "@/lib/user-facing-error";

const MEMBER_EMAIL_RE = /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/;
const DEFAULT_PAGE_SIZE = 25;
const MOBILE_PAGE_SIZE = 10;
const PAGE_SIZE_OPTIONS = [10, 25, 50] as const;
const MAX_BATCH_INVITES = 25;

/** One chosen Space of a person added in a local deployment: joined, or the reason it was not. */
type CreatedSpaceResult = { workspaceId: string; name: string; joined: boolean; reason?: string };

function parseBatchEmails(raw: string) {
  const entries = raw.split(/[\s,;]+/).map((value) => value.replace(/^"|"$/g, "").trim().toLowerCase())
    .filter((value) => value && value !== "email");
  const unique = [...new Set(entries)];
  return {
    emails: unique,
    duplicateCount: entries.length - unique.length,
    invalid: unique.filter((email) => !MEMBER_EMAIL_RE.test(email)),
  };
}

export function SettingsPeople() {
  const t = useTranslations("settings.people");
  const spaceRoleLabel = useSpaceRoleLabel();
  const tCommon = useTranslations("common");
  const tSpaces = useTranslations("settings.workspaces");
  const directoryText = useTranslations("localDirectory");
  const [departmentsEnabled, setDepartmentsEnabled] = useState(false);
  const [localDirectory, setLocalDirectory] = useState(false);
  const [organization, setOrganization] = useState<{ teamId: string; member: AdminMemberRow } | null>(null);
  const searchParams = useSearchParams();
  const requestedMemberId = searchParams?.get("member") ?? null;
  const requestedTeamId = searchParams?.get("team") ?? null;
  const requestedTab: PersonDrawerTab = searchParams?.get("tab") === "account" ? "account" : "spaces";
  // Whether this page pushed the history entry of the open person drawer, so closing it goes Back instead of adding one.
  const memberDrawerPushed = useRef(false);
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const [data, setData] = useState<AdminMembersListResp | null>(null);
  const [invites, setInvites] = useState<TeamInviteRow[]>([]);
  const [invitesTotal, setInvitesTotal] = useState(0);
  const [invitesError, setInvitesError] = useState(false);
  const [invitesLoading, setInvitesLoading] = useState(true);
  const [currentUserId, setCurrentUserId] = useState("");
  const [currentTeamId, setCurrentTeamId] = useState("");
  const [identityError, setIdentityError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [memberSearch, setMemberSearch] = useState("");
  const [debouncedMemberSearch, setDebouncedMemberSearch] = useState("");
  const [memberPage, setMemberPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [memberRole, setMemberRole] = useState<TeamRole | "">("");
  const [inviteSearch, setInviteSearch] = useState("");
  const [debouncedInviteSearch, setDebouncedInviteSearch] = useState("");
  const [invitePage, setInvitePage] = useState(1);
  const [queryReady, setQueryReady] = useState(false);
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [bulkRemovalOpen, setBulkRemovalOpen] = useState(false);
  const [bulkRemovalConfirm, setBulkRemovalConfirm] = useState("");
  const [bulkRemovalBusy, setBulkRemovalBusy] = useState(false);
  const [bulkRemovalResult, setBulkRemovalResult] = useState<{ removed: number; failed: string[] } | null>(null);
  const [canViewCredits, setCanViewCredits] = useState(false);
  const [activeView, setActiveView] = useState<"members" | "invites" | "departments">("members");
  // 批量添加: the Team it was opened for (a Team switch closes it), and how people are added.
  const [bulkTeamId, setBulkTeamId] = useState<string | null>(null);
  const [bulkMode, setBulkMode] = useState<"paste" | "upload">("upload");
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [onboardingDiscardOpen, setOnboardingDiscardOpen] = useState(false);
  const [inviteSpaceSearch, setInviteSpaceSearch] = useState("");
  const inviteSpaceSearchRef = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState<AdminMemberRow | null>(null);
  const [ownershipTarget, setOwnershipTarget] = useState<AdminMemberRow | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<AdminMemberRow | null>(null);
  const [recoveryTarget, setRecoveryTarget] = useState<AdminMemberRow | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [batchInviteText, setBatchInviteText] = useState("");
  const [batchInviteProgress, setBatchInviteProgress] = useState(0);
  const [batchInviteResults, setBatchInviteResults] = useState<{
    email: string; result: string; url?: string; requiresCopy: boolean;
  }[]>([]);
  const [copiedBatchInviteEmails, setCopiedBatchInviteEmails] = useState<string[]>([]);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteLink, setInviteLink] = useState<{ url: string; emailSent: boolean } | null>(null);
  const [inviteMessage, setInviteMessage] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteEmailError, setInviteEmailError] = useState<string | null>(null);
  // Field problems are named when 发送邀请 / 添加成员 is clicked (config-form D1); the buttons are not disabled for them.
  const [inviteSpaceChoiceError, setInviteSpaceChoiceError] = useState<string | null>(null);
  const [batchInviteError, setBatchInviteError] = useState<string | null>(null);
  const [createFieldErrors, setCreateFieldErrors] = useState<{ name?: string; email?: string }>({});
  const [spaceAdminV2, setSpaceAdminV2] = useState(false);
  const [inviteSpaces, setInviteSpaces] = useState<TeamSpaceRow[]>([]);
  const [inviteSpacesLoading, setInviteSpacesLoading] = useState(false);
  const [inviteSpacesError, setInviteSpacesError] = useState(false);
  const [inviteAssignmentMode, setInviteAssignmentMode] = useState<"spaces" | "team_only">("spaces");
  const [inviteWorkspaceIds, setInviteWorkspaceIds] = useState<string[]>([]);
  const [inviteWorkspaceRole, setInviteWorkspaceRole] = useState<InitialWorkspaceGrant["role"]>(DEFAULT_SPACE_ROLE);
  const [createEmail, setCreateEmail] = useState("");
  const [createName, setCreateName] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createMessage, setCreateMessage] = useState<string | null>(null);
  const [createdCredentials, setCreatedCredentials] = useState<{
    memberId: string;
    username: string;
    recoveryUrl: string;
    expiresAt: string;
    spaces: CreatedSpaceResult[];
  } | null>(null);
  const [authCapabilities, setAuthCapabilities] = useState<AuthCapabilities | null>(null);

  const reload = useCallback(() => {
    setSelectedMemberIds([]);
    setRefreshTick((value) => value + 1);
  }, []);

  function changePageSize(size: number) {
    setSelectedMemberIds([]);
    setMemberPage(1);
    setInvitePage(1);
    setPageSize(size);
  }

  useEffect(() => {
    const params = new URL(window.location.href).searchParams;
    const view = params.get("view");
    setActiveView(view === "invites" || view === "departments" ? view : "members");
    setMemberSearch((params.get("q") ?? "").slice(0, 120));
    setDebouncedMemberSearch((params.get("q") ?? "").slice(0, 120));
    setInviteSearch((params.get("invite_q") ?? "").slice(0, 120));
    setDebouncedInviteSearch((params.get("invite_q") ?? "").slice(0, 120));
    const role = params.get("role");
    if (role === "owner" || role === "team_admin" || role === "audit_admin" || role === "member") setMemberRole(role);
    const page = Number(params.get("page"));
    const pendingPage = Number(params.get("invite_page"));
    if (Number.isSafeInteger(page) && page > 1) setMemberPage(page);
    if (Number.isSafeInteger(pendingPage) && pendingPage > 1) setInvitePage(pendingPage);
    const requestedSize = Number(params.get("size"));
    if (PAGE_SIZE_OPTIONS.some((size) => size === requestedSize)) setPageSize(requestedSize);
    else if (window.matchMedia?.("(max-width: 720px)").matches) setPageSize(MOBILE_PAGE_SIZE);
    setQueryReady(true);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedMemberSearch(memberSearch.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [memberSearch]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedInviteSearch(inviteSearch.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [inviteSearch]);

  useEffect(() => {
    if (!queryReady) return;
    const url = new URL(window.location.href);
    for (const key of ["q", "role", "page", "size", "invite_q", "invite_page"]) url.searchParams.delete(key);
    if (debouncedMemberSearch) url.searchParams.set("q", debouncedMemberSearch);
    if (memberRole) url.searchParams.set("role", memberRole);
    if (memberPage > 1) url.searchParams.set("page", String(memberPage));
    url.searchParams.set("size", String(pageSize));
    if (debouncedInviteSearch) url.searchParams.set("invite_q", debouncedInviteSearch);
    if (invitePage > 1) url.searchParams.set("invite_page", String(invitePage));
    window.history.replaceState(withoutNextRouterHistoryMarkers(window.history.state), "", url);
  }, [debouncedInviteSearch, debouncedMemberSearch, invitePage, memberPage, memberRole, pageSize, queryReady]);

  useEffect(() => { setSelectedMemberIds([]); }, [debouncedMemberSearch, memberPage, memberRole]);

  function selectView(view: "members" | "invites" | "departments") {
    setActiveView(view);
    const url = new URL(window.location.href);
    if (view !== "members") url.searchParams.set("view", view);
    else url.searchParams.delete("view");
    window.history.replaceState(withoutNextRouterHistoryMarkers(window.history.state), "", url);
  }

  async function closeOnboarding() {
    if (inviteBusy || createBusy) return;
    const hasDraft = inviteEmail.trim() || createEmail.trim() || createName.trim() || inviteWorkspaceIds.length;
    if (hasDraft && !inviteMessage && !createMessage) {
      setOnboardingDiscardOpen(true);
      return;
    }
    discardOnboarding();
  }

  async function closeBulk() {
    if (inviteBusy || importer.busy) return;
    if (bulkMode === "paste") {
      if (batchInviteResults.some((item) => item.requiresCopy && !copiedBatchInviteEmails.includes(item.email))) {
        const ok = await confirm({
          title: t("batch_invite_uncopied_title"),
          description: t("batch_invite_uncopied_warning"),
          confirmLabel: t("close_anyway"),
          cancelLabel: t("back_to_copy"),
        });
        if (!ok) return;
      } else if ((batchInviteText.trim() || inviteWorkspaceIds.length) && !batchInviteResults.length) {
        setOnboardingDiscardOpen(true);
        return;
      }
    }
    discardOnboarding();
  }

  /** Closes whichever add drawer is open (one at a time) and drops its draft. */
  function discardOnboarding() {
    setOnboardingDiscardOpen(false);
    setOnboardingOpen(false);
    setBulkTeamId(null);
    importer.reset();
    setInviteEmail("");
    setBatchInviteText("");
    setBatchInviteResults([]);
    setCopiedBatchInviteEmails([]);
    setBatchInviteError(null);
    setInviteWorkspaceIds([]);
    setInviteSpaceSearch("");
    setCreateEmail("");
    setCreateName("");
    setInviteError(null);
    setInviteEmailError(null);
    setCreateError(null);
  }

  useEffect(() => {
    if (!queryReady) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void fetchAdminMembers({ page: memberPage, size: pageSize, q: debouncedMemberSearch, role: memberRole })
      .then((result) => {
        if (cancelled) return;
        setData(result);
        const lastPage = Math.max(1, Math.ceil((result.total ?? 0) / pageSize));
        if (memberPage > lastPage) {
          setMemberPage(lastPage);
        }
      })
      .catch((reason) => {
        if (!cancelled) setError(withHttpFailureReason(t("err_generic"), reason, { read: true }));
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [debouncedMemberSearch, memberPage, memberRole, pageSize, queryReady, refreshTick]);

  useEffect(() => {
    let cancelled = false;
    // A reload keeps the identity it already verified until this read answers: clearing it first would withdraw
    // every governance control, closing an open person's drawer, while the read runs. A failed read clears it below.
    setIdentityError(false);
    void Promise.allSettled([fetchMe(), getAuthCapabilities()]).then(([meResult, capabilitiesResult]) => {
      if (cancelled) return;
      if (meResult.status === "fulfilled") {
        setCurrentUserId(meResult.value.id);
        setCurrentTeamId(meResult.value.team_id);
        setDepartmentsEnabled(meResult.value.capabilities?.local_departments === true);
        setLocalDirectory(meResult.value.capabilities?.local_directory === true);
        setSpaceAdminV2(meResult.value.capabilities?.space_admin_v2 === true);
        setCanViewCredits(meResult.value.credit_capabilities?.credits_read === true);
      } else {
        setCurrentUserId("");
        setDepartmentsEnabled(false);
        setLocalDirectory(false);
        setSpaceAdminV2(false);
        setCanViewCredits(false);
        setIdentityError(true);
      }
      setAuthCapabilities(capabilitiesResult.status === "fulfilled" ? capabilitiesResult.value : null);
    });
    return () => { cancelled = true; };
  }, [refreshTick]);

  useEffect(() => {
    if (!queryReady) return;
    let cancelled = false;
    setInvitesLoading(true);
    void fetchTeamInvitesPage({ page: invitePage, size: pageSize, q: debouncedInviteSearch })
      .then((result) => {
        if (cancelled) return;
        setInvites(result.invites);
        setInvitesTotal(result.total);
        const lastPage = Math.max(1, Math.ceil(result.total / pageSize));
        if (invitePage > lastPage) {
          setInvitePage(lastPage);
        }
        setInvitesError(false);
      })
      .catch(() => {
        if (cancelled) return;
        setInvites([]);
        setInvitesTotal(0);
        setInvitesError(true);
      })
      .finally(() => { if (!cancelled) setInvitesLoading(false); });
    return () => { cancelled = true; };
  }, [debouncedInviteSearch, invitePage, pageSize, queryReady, refreshTick]);

  const identityVerified = Boolean(currentUserId) && !identityError;
  const userRoleCanManageMembers = data?.your_role === "owner" || data?.your_role === "team_admin";
  const userRoleCanEdit = data?.your_role === "owner";
  const userRoleCanDeactivate = userRoleCanManageMembers;
  const canEditRoles =
    Boolean(data) && !error && identityVerified && userRoleCanEdit;
  const canManageMembers =
    Boolean(data) && !error && identityVerified && userRoleCanManageMembers;
  const memberDetails = useEditionMemberDetails(currentTeamId, canManageMembers);
  const canDeactivateMembers =
    Boolean(data) && Boolean(authCapabilities) && !error && identityVerified && userRoleCanDeactivate;
  // Only owners and Team admins reach this page (TeamSettingsRoute), so whoever can open a person's Spaces can change them.
  const canManageWorkspaceGrants = canManageMembers;

  const requestedTeamMismatch = Boolean(requestedTeamId && currentTeamId && requestedTeamId !== currentTeamId);

  // The drawer follows the link: a notification's link (?member=&team=), a shared link, or Back/Forward to one opens
  // that person; Back past it closes it. Only Team governance reaches it.
  const [shownMember, setShownMember] = useState<{ id: string; tab: PersonDrawerTab } | null>(null);
  useEffect(() => {
    if (!requestedMemberId) {
      memberDrawerPushed.current = false;
      setShownMember(null);
      return;
    }
    setShownMember({ id: requestedMemberId, tab: requestedTab });
  }, [requestedMemberId, requestedTab]);
  const memberDrawerOpen = canManageWorkspaceGrants && Boolean(shownMember) && !requestedTeamMismatch;

  /** The page address with `member` (and `tab` for the account tab), without the notification's `team`. */
  function memberUrl(memberId: string | null, tab: PersonDrawerTab = "spaces"): URL {
    const url = new URL(window.location.href);
    for (const key of ["member", "team", "tab"]) url.searchParams.delete(key);
    if (memberId) {
      url.searchParams.set("member", memberId);
      if (tab === "account") url.searchParams.set("tab", "account");
    }
    return url;
  }
  function memberHref(member: AdminMemberRow): string {
    return memberUrl(member.user_id).href;
  }
  function openMember(memberId: string, tab: PersonDrawerTab = "spaces") {
    const url = memberUrl(memberId, tab);
    if (shownMember) {
      // Another person (or tab) while one is open: the drawer follows without a second history entry.
      window.history.replaceState(withoutNextRouterHistoryMarkers(window.history.state), "", url);
    } else {
      memberDrawerPushed.current = true;
      window.history.pushState(withoutNextRouterHistoryMarkers(window.history.state), "", url);
    }
    setShownMember({ id: memberId, tab });
  }
  function closeMember() {
    setShownMember(null);
    if (memberDrawerPushed.current) {
      memberDrawerPushed.current = false;
      window.history.back();
      return;
    }
    window.history.replaceState(withoutNextRouterHistoryMarkers(window.history.state), "", memberUrl(null));
  }
  const directCreateAvailable = authCapabilities?.deployment_mode === "local";
  const invitationCreationAvailable = authCapabilities?.deployment_mode === "saas";
  const importer = usePeopleImport({
    teamId: bulkTeamId ?? currentTeamId,
    local: directCreateAvailable,
    onApplied: reload,
    onClose: () => void closeBulk(),
  });
  const showInvites = invitationCreationAvailable || invites.length > 0 || invitesError
    || activeView === "invites" || Boolean(inviteSearch || debouncedInviteSearch);

  useEffect(() => {
    let cancelled = false;
    if (!spaceAdminV2 || !canManageMembers) {
      setInviteSpaces([]);
      setInviteWorkspaceIds([]);
      return () => {
        cancelled = true;
      };
    }
    setInviteSpacesLoading(true);
    setInviteSpacesError(false);
    void fetchTeamSpaces({ status: "active" })
      .then((spaces) => {
        if (cancelled) return;
        setInviteSpaces(spaces);
        if (spaces.length === 0) setInviteAssignmentMode("team_only");
      })
      .catch(() => {
        if (!cancelled) {
          setInviteSpaces([]);
          setInviteSpacesError(true);
        }
      })
      .finally(() => {
        if (!cancelled) setInviteSpacesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canManageMembers, refreshTick, spaceAdminV2]);

  const nonOwnerTeamAdminCount = data?.non_owner_team_admin_count ?? data?.items.filter(
    (member) => member.team_role === "team_admin" && !member.is_owner,
  ).length ?? 0;
  const memberTotal = data?.total ?? data?.items.length ?? 0;
  const memberSearchPending = memberSearch.trim() !== debouncedMemberSearch;
  const inviteSearchPending = inviteSearch.trim() !== debouncedInviteSearch;
  const memberResultsPending = loading || memberSearchPending;
  const inviteResultsPending = invitesLoading || inviteSearchPending;
  const memberFilterActive = Boolean(memberSearch.trim() || debouncedMemberSearch || memberRole);
  const inviteFilterActive = Boolean(inviteSearch.trim() || debouncedInviteSearch);
  const selectedMembers = data?.items.filter((member) => selectedMemberIds.includes(member.user_id)) ?? [];
  const batchEmails = parseBatchEmails(batchInviteText);
  const filteredInviteSpaces = inviteSpaces.filter((space) => space.name.toLowerCase()
    .includes(inviteSpaceSearch.trim().toLowerCase()));
  const hasStaleData = Boolean(error && data);
  const roleLabel = data ? t(`role_${data.your_role}`) : "";
  const showDepartments = departmentsEnabled && localDirectory && canManageMembers && Boolean(currentTeamId);
  const showTabs = showInvites || showDepartments;
  const displayView = activeView === "departments" && !showDepartments ? "members" : activeView;

  function formatActionError(e: unknown): string {
    if (e instanceof AdminMembersError) {
      if (e.code === "resend_cooldown_1min") return t("err_resend_cooldown");
      if (e.code === "last_workspace_admin") return t("err_last_workspace_admin");
      if (e.code === "workspace_not_found") return t("err_workspace_not_found");
      if (e.code === "workspace_team_mismatch") return t("err_workspace_team_mismatch");
      if (e.code === "grant_not_found") return t("err_grant_not_found");
      if (e.code === "cannot_self_deactivate") return t("err_cannot_self_deactivate");
      if (e.code === "owner_immutable") return t("err_owner_immutable");
      if (e.code === "last_team_admin") return t("err_last_team_admin");
      if (e.code === "already_inactive") return t("err_already_inactive");
      if (e.code === "account_deletion_not_ready") return t("err_account_deletion_not_ready");
      if (e.code === "deactivate_failed") return t("err_deactivate_failed");
      if (e.code === "invite_not_found") return t("err_invite_not_found");
      if (e.code === "invite_status_revoked") return t("err_invite_revoked");
      if (e.code === "invite_status_consumed") return t("err_invite_consumed");
      if (e.code === "invite_status_satisfied") return t("err_invite_satisfied");
      if (e.code === "invite_status_expired") return t("err_invite_expired");
      if (e.code === "invite_not_reissuable") return t("err_invite_not_reissuable");
      if (e.code === "target_user_not_found") return t("err_target_not_found");
      if (e.code === "member_not_found") return t("err_member_not_found");
      if (e.code === "cross_team_target_not_allowed") return t("err_cross_team");
      if (e.code === "readonly_team" || e.code === "team_readonly") return t("err_readonly");
      if (e.code === "email_already_registered") return t("err_email_already_registered");
      if (e.code === "admin_direct_password_disabled") return t("err_direct_create_disabled");
      if (e.code === "local_only") return t("err_local_only");
      if (e.code === "team_not_found") return t("err_team_not_found");
      if (e.code === "member_create_conflict") return t("err_member_create_conflict");
      if (e.code === "seat_exceeded") return t("err_seat_exceeded");
      if (e.code === "seat_full") return t("err_seat_full");
      if (e.code === "over_grace") return t("err_over_grace");
      if (e.code === "suspended") return t("err_suspended");
      if (e.code === "needs_license") return t("err_needs_license");
      if (e.code === "tamper") return t("err_license_invalid");
      if (e.code === "clock_tamper") return t("err_clock_invalid");
      if (e.code === "feature_disabled_use_direct_create") {
        return t("err_invite_activation_unavailable");
      }
      if (e.code === "user_not_found") return t("err_invite_recipient_unavailable");
      if (e.code === "self_recovery_not_allowed") return t("err_self_recovery_not_allowed");
      if (e.code === "shared_identity_recovery_requires_self_service") {
        return t("err_shared_identity_recovery");
      }
      if (e.code === "owner_recovery_requires_owner") {
        return t("err_owner_recovery_requires_owner");
      }
      if (e.code === "credential_recovery_not_allowed") {
        return t("err_credential_recovery_not_allowed");
      }
      if (e.code === "rate_limited" || e.code === "rate_limit") {
        return t("err_rate_limited");
      }
      if (e.code === "feature_disabled") return t("err_feature_disabled");
      return withHttpFailureReason(t("err_generic"), e);
    }
    return withHttpFailureReason(t("err_generic"), e);
  }

  async function sendInvite() {
    const email = inviteEmail.trim().toLowerCase();
    if (!canManageMembers) return;
    setInviteError(null);
    setInviteEmailError(null);
    setInviteSpaceChoiceError(null);
    setInviteMessage(null);
    setInviteLink(null);
    // Name every missing or wrong field at once, then move focus to the first (config-form D1).
    const emailProblem = !email
      ? tCommon("field_required", { field: t("invite_email_label") })
      : !MEMBER_EMAIL_RE.test(email) ? t("err_invite_invalid_email") : null;
    const spacesProblem = spaceAdminV2 && inviteAssignmentMode === "spaces" && inviteWorkspaceIds.length === 0
      ? t("err_invite_space_required") : null;
    if (emailProblem || spacesProblem) {
      setInviteEmailError(emailProblem);
      setInviteSpaceChoiceError(spacesProblem);
      focusFirstInvalid();
      return;
    }
    setInviteBusy(true);
    try {
      const assignment = spaceAdminV2
        ? {
            assignment_mode: inviteAssignmentMode,
            initial_workspace_grants:
              inviteAssignmentMode === "spaces"
                ? inviteWorkspaceIds.map((workspaceId) => ({
                    workspace_id: workspaceId,
                    role: inviteWorkspaceRole,
                  }))
                : [],
          }
        : undefined;
      const resp = assignment
        ? await inviteTeamMember(email, assignment)
        : await inviteTeamMember(email);
      if (resp.method === "already_member") {
        setInviteMessage(t("invite_already_member"));
      } else if (resp.method === "already_invited") {
        setInviteMessage(t("invite_already_invited"));
      } else if (resp.method === "grant_merged" || resp.method === "already_present") {
        setInviteMessage(t("invite_assignment_updated"));
      } else {
        setInviteMessage(t(resp.email_sent ? "invite_sent_email" : "invite_sent_url"));
        if (resp.invite_url) {
          setInviteLink({ url: resp.invite_url, emailSent: Boolean(resp.email_sent) });
        }
      }
      setInviteEmail("");
      setInviteWorkspaceIds([]);
      setInviteSpaceSearch("");
      reload();
    } catch (e) {
      if (e instanceof AdminMembersError && e.status === 422 && e.code === "error") {
        setInviteEmailError(t("err_invite_invalid_email"));
      } else {
        setInviteError(formatActionError(e));
      }
    } finally {
      setInviteBusy(false);
    }
  }

  async function sendBatchInvites() {
    if (!canManageMembers || inviteBusy) return;
    setBatchInviteError(null);
    setInviteSpaceChoiceError(null);
    // The list problems (invalid addresses, over the limit) are already named under the list; an empty list is named here.
    const listProblem = batchEmails.emails.length === 0
      ? tCommon("field_required", { field: t("batch_invite_label") })
      : batchEmails.invalid.length > 0 || batchEmails.emails.length > MAX_BATCH_INVITES ? "" : null;
    const spacesProblem = spaceAdminV2 && inviteAssignmentMode === "spaces" && inviteWorkspaceIds.length === 0
      ? t("err_invite_space_required") : null;
    if (listProblem !== null || spacesProblem) {
      if (listProblem) setBatchInviteError(listProblem);
      setInviteSpaceChoiceError(spacesProblem);
      focusFirstInvalid();
      return;
    }
    const assignment = spaceAdminV2 ? {
      assignment_mode: inviteAssignmentMode,
      initial_workspace_grants: inviteAssignmentMode === "spaces"
        ? inviteWorkspaceIds.map((workspaceId) => ({ workspace_id: workspaceId, role: inviteWorkspaceRole }))
        : [],
    } : undefined;
    setInviteBusy(true);
    setInviteError(null);
    setInviteMessage(null);
    setBatchInviteResults([]);
    setCopiedBatchInviteEmails([]);
    setBatchInviteProgress(0);
    for (const email of batchEmails.emails) {
      try {
        const response = await inviteTeamMember(email, assignment);
        const result = response.method === "already_member" ? t("invite_already_member")
          : response.method === "already_invited" ? t("invite_already_invited")
            : response.method === "grant_merged" || response.method === "already_present"
              ? t("invite_assignment_updated")
              : t(response.email_sent ? "invite_sent_email" : "invite_sent_url");
        setBatchInviteResults((current) => [...current, {
          email, result, url: response.invite_url,
          requiresCopy: Boolean(response.invite_url && !response.email_sent),
        }]);
      } catch (error) {
        setBatchInviteResults((current) => [...current, { email, result: formatActionError(error), requiresCopy: false }]);
      }
      setBatchInviteProgress((current) => current + 1);
    }
    setInviteBusy(false);
    reload();
  }

  async function removeSelectedMembers() {
    if (!canDeactivateMembers || bulkRemovalConfirm !== String(selectedMembers.length)
      || selectedMembers.length === 0 || bulkRemovalBusy) return;
    setBulkRemovalBusy(true);
    const failed: string[] = [];
    let removed = 0;
    for (const member of selectedMembers) {
      try {
        await deactivateTeamMember(member.user_id);
        removed += 1;
      } catch (error) {
        failed.push(`${member.display_name || member.email}: ${formatActionError(error)}`);
      }
    }
    setBulkRemovalResult({ removed, failed });
    setBulkRemovalBusy(false);
    setBulkRemovalOpen(false);
    setBulkRemovalConfirm("");
    setSelectedMemberIds([]);
    reload();
  }

  async function createMember() {
    const email = createEmail.trim().toLowerCase();
    const displayName = createName.trim();
    if (!canManageMembers) return;
    const fieldErrors = {
      name: displayName ? undefined : tCommon("field_required", { field: t("create_name_label") }),
      email: !email
        ? tCommon("field_required", { field: t("create_email_label") })
        : MEMBER_EMAIL_RE.test(email) ? undefined : t("err_create_invalid_email"),
    };
    setCreateFieldErrors(fieldErrors);
    if (fieldErrors.name || fieldErrors.email) {
      focusFirstInvalid();
      return;
    }
    if (displayName.length > 120) {
      setCreateError(t("err_create_invalid_name"));
      return;
    }
    const chosenSpaces = spaceAdminV2 && inviteAssignmentMode === "spaces" ? [...inviteWorkspaceIds] : [];
    if (spaceAdminV2 && inviteAssignmentMode === "spaces" && chosenSpaces.length === 0) {
      setInviteSpaceChoiceError(t("err_invite_space_required"));
      focusFirstInvalid();
      return;
    }
    setCreateBusy(true);
    setCreateError(null);
    setCreateMessage(null);
    try {
      const member = await createLocalMember({
        email,
        display_name: displayName,
      });
      setCreateEmail("");
      setCreateName("");
      if (member.method === "already_member") {
        setCreateMessage(t("invite_already_member"));
      } else if (member.recovery_path && member.recovery_expires_at) {
        // The account exists now: each chosen Space is granted on its own, and a Space that fails is named with its
        // reason. The account is kept either way, so trying again never creates it twice.
        const spaces: CreatedSpaceResult[] = [];
        for (const workspaceId of chosenSpaces) {
          const name = inviteSpaces.find((space) => space.workspace_id === workspaceId)?.name ?? workspaceId;
          try {
            await upsertMemberWorkspaceGrant(member.id, workspaceId, inviteWorkspaceRole);
            spaces.push({ workspaceId, name, joined: true });
          } catch (caught) {
            spaces.push({ workspaceId, name, joined: false, reason: spaceErrorReason(tSpaces, caught) ?? formatActionError(caught) });
          }
        }
        setCreatedCredentials({
          memberId: member.id,
          username: member.email,
          recoveryUrl: new URL(appPath(member.recovery_path), window.location.origin).toString(),
          expiresAt: member.recovery_expires_at,
          spaces,
        });
        setInviteWorkspaceIds([]);
        setInviteSpaceSearch("");
      }
      reload();
      setOnboardingOpen(false);
    } catch (e) {
      setCreateError(
        e instanceof AdminMembersError && e.status === 422 && e.code === "error"
          ? t("err_create_invalid_fields")
          : formatActionError(e),
      );
    } finally {
      setCreateBusy(false);
    }
  }

  async function resendInvite(inviteId: string) {
    setInviteBusy(true);
    setInviteError(null);
    try {
      const resp = await resendTeamInvite(inviteId);
      if (resp.invite_url) {
        setInviteLink({ url: resp.invite_url, emailSent: Boolean(resp.email_sent) });
      }
      setInviteMessage(t(resp.email_sent ? "invite_resent_email" : "invite_resent_url"));
      reload();
    } catch (e) {
      setInviteError(formatActionError(e));
    } finally {
      setInviteBusy(false);
    }
  }

  async function revokeInvite(inviteId: string) {
    const ok = await confirm({
      title: t("invite_revoke_title"),
      description: t("invite_revoke_confirm"),
      confirmLabel: t("invite_revoke"),
    });
    if (!ok) return;
    setInviteBusy(true);
    setInviteError(null);
    try {
      await revokeTeamInvite(inviteId);
      setInviteMessage(t("invite_revoked"));
      reload();
    } catch (e) {
      setInviteError(formatActionError(e));
    } finally {
      setInviteBusy(false);
    }
  }

  // The initial Spaces of a new person, the same field for an invitation (SaaS) and a direct account (local).
  const spacesFieldset = spaceAdminV2 ? (
                <fieldset className="people-assignment-fieldset">
                  <legend>{t("invite_assignment_title")}</legend>
                  <label className="people-assignment-choice">
                    <input type="radio" name="invite_assignment_mode" checked={inviteAssignmentMode === "spaces"}
                      disabled={inviteSpacesLoading || inviteSpaces.length === 0}
                      onChange={() => setInviteAssignmentMode("spaces")} />
                    {t(directCreateAvailable ? "create_assignment_spaces" : "invite_assignment_spaces")}
                  </label>
                  <label className="people-assignment-choice">
                    <input type="radio" name="invite_assignment_mode" checked={inviteAssignmentMode === "team_only"}
                      onChange={() => { setInviteAssignmentMode("team_only"); setInviteSpaceChoiceError(null); }} />
                    {t("invite_assignment_team_only")}
                  </label>
                  {inviteAssignmentMode === "spaces" ? (
                    <>
                      <Field id="settings-people-invite-space-role" label={t("invite_assignment_role")}>
                        <select id="settings-people-invite-space-role" className="settings-input" value={inviteWorkspaceRole}
                          onChange={(event) => setInviteWorkspaceRole(event.target.value as InitialWorkspaceGrant["role"])}>
                          {SPACE_ROLES.map((option) => <option key={option} value={option}>{spaceRoleLabel(option)}</option>)}
                        </select>
                      </Field>
                      <Field id="settings-people-space-search" label={t("space_search_label")}>
                        <input id="settings-people-space-search" className="settings-input" type="search"
                          ref={inviteSpaceSearchRef}
                          aria-invalid={inviteSpaceChoiceError ? true : undefined}
                          aria-describedby={inviteSpaceChoiceError ? "settings-people-space-error" : undefined}
                          value={inviteSpaceSearch} onChange={(event) => setInviteSpaceSearch(event.target.value)} />
                      </Field>
                      <div className="people-space-selection-meta">
                        <span>{t("space_selected_count", { count: inviteWorkspaceIds.length })}</span>
                        {!inviteSpacesLoading && !inviteSpacesError
                          ? <span>{t("space_options_count", { count: filteredInviteSpaces.length })}</span> : null}
                      </div>
                      {inviteWorkspaceIds.length ? (
                        <div className="people-selected-spaces" role="group" aria-label={t("space_selected_label")}>
                          {inviteWorkspaceIds.map((id) => {
                            const name = inviteSpaces.find((space) => space.workspace_id === id)?.name ?? id;
                            return <button key={id} type="button" aria-label={t("space_remove_selected", { name })}
                              onClick={() => {
                                setInviteWorkspaceIds((current) => current.filter((item) => item !== id));
                                inviteSpaceSearchRef.current?.focus();
                              }}>
                              <span>{name}</span><X size={12} aria-hidden="true" />
                            </button>;
                          })}
                        </div>
                      ) : null}
                      <div className="people-space-options">
                        {filteredInviteSpaces.map((space) => (
                          <label key={space.workspace_id}>
                            <input type="checkbox" checked={inviteWorkspaceIds.includes(space.workspace_id)}
                              disabled={inviteWorkspaceIds.length >= 20 && !inviteWorkspaceIds.includes(space.workspace_id)}
                              onChange={(event) => {
                                setInviteSpaceChoiceError(null);
                                setInviteWorkspaceIds((current) => event.target.checked
                                  ? [...current, space.workspace_id] : current.filter((id) => id !== space.workspace_id));
                              }} />
                            <span>{space.name}</span>
                          </label>
                        ))}
                        {inviteSpaceSearch.trim() && !inviteSpacesLoading && !inviteSpacesError
                          && !filteredInviteSpaces.length ? <div className="people-space-options__empty" role="status">
                          {t("space_search_empty")}
                        </div> : null}
                      </div>
                      {inviteSpaceChoiceError
                        ? <p id="settings-people-space-error" className="people-form-error" role="alert">{inviteSpaceChoiceError}</p>
                        : !inviteWorkspaceIds.length ? <p className="people-form-hint">{t("err_invite_space_required")}</p> : null}
                    </>
                  ) : null}
                  {inviteAssignmentMode === "team_only" ? <p className="people-form-hint">{t("invite_assignment_team_only_warning")}</p> : null}
                  {inviteSpacesLoading ? <p className="people-form-hint">{t("workspace_loading")}</p> : null}
                  {inviteSpacesError ? <Notice tone="error">{t("invite_space_load_failed")}</Notice> : null}
                </fieldset>
              ) : null;

  const inviteSpacesSummary = (
    <span>{spaceAdminV2 && inviteAssignmentMode === "spaces"
      ? t("invite_summary_spaces", { count: inviteWorkspaceIds.length, role: spaceRoleLabel(inviteWorkspaceRole) })
      : t("invite_summary_team_only")}</span>
  );
  // 批量添加 › 粘贴邮箱 (SaaS): the batch invitation, one invitation per address with the same initial Spaces.
  const pasteBody = (
    <>
      <Field id="settings-people-batch-invite" label={t("batch_invite_label")} error={batchInviteError}>
        <textarea id="settings-people-batch-invite" className="settings-input" rows={6} maxLength={8192}
          value={batchInviteText} readOnly={batchInviteResults.length > 0}
          aria-invalid={batchInviteError || batchEmails.invalid.length > 0 || batchEmails.emails.length > MAX_BATCH_INVITES ? true : undefined}
          aria-describedby={batchInviteError ? "settings-people-batch-invite-error" : undefined}
          onChange={(event) => { setBatchInviteText(event.target.value); setBatchInviteResults([]); setBatchInviteError(null); }}
          placeholder={t("batch_invite_placeholder")} />
      </Field>
      <label className={`people-batch-file${batchInviteResults.length ? " is-disabled" : ""}`}>
        <Upload size={14} aria-hidden="true" />{t("batch_invite_csv")}
        <input className="people-batch-file__input" type="file" accept=".csv,text/csv,text/plain"
          disabled={batchInviteResults.length > 0}
          onChange={(event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          if (file.size > 8192) { setInviteError(t("batch_invite_file_too_large")); return; }
          void file.text().then((value) => { setBatchInviteText(value); setInviteError(null); setBatchInviteResults([]); });
          event.target.value = "";
        }} />
      </label>
      {batchEmails.invalid.length ? <Notice tone="error">
        {t("batch_invite_invalid", { emails: batchEmails.invalid.slice(0, 3).join(", ") })}
      </Notice> : null}
      {batchEmails.emails.length > MAX_BATCH_INVITES ? <Notice tone="error">
        {t("batch_invite_limit", { max: MAX_BATCH_INVITES })}
      </Notice> : null}
      <div className="people-onboarding-team-role">{t("invite_team_role_member")}</div>
      {spacesFieldset}
      {inviteError ? <Notice tone="error">{t("invite_failed", { err: inviteError })}</Notice> : null}
      {batchInviteResults.length ? <div className="people-batch-results" role="status">
        <strong>{t("batch_invite_results", { count: batchInviteResults.length })}</strong>
        {batchInviteResults.map((item) => <div key={item.email}>
          <span>{item.email}</span><span>{item.result}</span>
          {item.url ? <Button size="sm" onClick={() => {
            void copyTextWithFallback(item.url!, t("invite_link_copy_prompt")).then((copied) => {
              if (copied) setCopiedBatchInviteEmails((current) => [...current, item.email]);
            });
          }}>
            {copiedBatchInviteEmails.includes(item.email) ? t("invite_link_copied") : t("invite_link_copy")}
          </Button> : null}
        </div>)}
      </div> : null}
    </>
  );
  const pasteFooter = (
    <div className="people-invite-footer">
      {!batchInviteResults.length ? (
        <div className="people-invite-summary" aria-live="polite">
          <strong>{t("invite_summary_title")}</strong>
          <span>{t("batch_invite_preview", { count: batchEmails.emails.length - batchEmails.invalid.length, duplicates: batchEmails.duplicateCount })}</span>
          {inviteSpacesSummary}
        </div>
      ) : null}
      <div className="people-invite-footer__actions">
        <Button onClick={() => void closeBulk()} disabled={inviteBusy}>{t("cancel")}</Button>
        <Button variant="primary" onClick={() => void sendBatchInvites()} disabled={inviteBusy || batchInviteResults.length > 0}>
          {inviteBusy ? t("batch_invite_progress", { done: batchInviteProgress, total: batchEmails.emails.length })
            : t(batchInviteResults.length ? "batch_invite_done" : "batch_invite_send")}
        </Button>
      </div>
    </div>
  );

  return (
    <div className="settings-people-page">
      {/* The route draws the head (title, eyebrow, description) through the role check; the page adds what depends on
       * its state. */}
      <SettingsHeaderSlot
        // The caller's own team role, as plain text: it explains what this page lets them change.
        meta={data ? <span className="people-role-note">{t("your_role")} <strong>{roleLabel}</strong></span> : null}
        actions={displayView !== "departments" && canManageMembers && (directCreateAvailable || invitationCreationAvailable) ? (
          <>
            <Button icon={Upload} onClick={() => {
              // A fresh start: nothing left over from a drawer a Team switch hid.
              discardOnboarding();
              setBulkMode("upload");
              setBulkTeamId(currentTeamId);
            }}>{t("bulk_add_title")}</Button>
            <Button variant="primary" onClick={() => {
              setCreateMessage(null);
              setInviteMessage(null);
              setInviteLink(null);
              setOnboardingOpen(true);
            }}>
              <Plus size={13} />{t(directCreateAvailable ? "add_member_title" : "invite_title")}
            </Button>
          </>
        ) : null}
      />
      {requestedMemberId && requestedTeamMismatch ? <Notice tone="error">{t("workspace_notification_team_mismatch")}</Notice> : null}

      {error ? (
        <Banner tone="error" actions={<Button size="sm" onClick={reload}>{t("retry")}</Button>}>
          {t(hasStaleData ? "refresh_failed_stale" : "load_failed", { err: error })}
        </Banner>
      ) : null}
      {identityError && data ? (
        <Banner actions={<Button size="sm" onClick={reload}>{t("retry")}</Button>}>{t("identity_failed")}</Banner>
      ) : null}
      {loading && !data ? <LoadingSkeleton rows={5} label={t("loading")} /> : null}
      {data && !authCapabilities && canManageMembers ? (
        <Banner announce="off">{t("onboarding_mode_unavailable")}</Banner>
      ) : null}
      {createMessage ? <Notice tone="success">{createMessage}</Notice> : null}
      {inviteMessage && !onboardingOpen && !bulkTeamId ? <Notice tone="success">{inviteMessage}</Notice> : null}
      {inviteError && !onboardingOpen && !bulkTeamId ? <Notice tone="error">{t("invite_failed", { err: inviteError })}</Notice> : null}
      {inviteLink && !onboardingOpen && !bulkTeamId ? <InviteLinkBlock link={inviteLink} onDismiss={() => setInviteLink(null)} /> : null}
      {bulkRemovalResult ? <Notice tone={bulkRemovalResult.failed.length ? "error" : "success"}>
        <div>{t("bulk_remove_result", { removed: bulkRemovalResult.removed, failed: bulkRemovalResult.failed.length })}</div>
        {bulkRemovalResult.failed.map((message, index) => <div key={`${index}:${message}`}>{message}</div>)}
      </Notice> : null}

      {data ? (
        <section className="people-list-section">
          <Tabs value={displayView} onValueChange={selectView} idBase="people">
            {showTabs && (
              <TabList appearance="underline" className="people-view-tabs" aria-label={t("view_label")}>
                <Tab value="members" aria-controls="people-panel-members">
                  {memberResultsPending ? t("view_members_searching") : memberFilterActive
                    ? t("view_members_filtered", { count: memberTotal })
                    : t("view_members", { count: memberTotal })}
                </Tab>
                {showDepartments && <Tab value="departments">{directoryText("departments")}</Tab>}
                {showInvites && <Tab value="invites" aria-controls="people-panel-invites">
                  {inviteResultsPending ? t("view_invites_searching") : invitesError
                    ? t("view_invites_unavailable") : inviteFilterActive
                      ? t("view_invites_filtered", { count: invitesTotal })
                    : t("view_invites", { count: invitesTotal })}
                </Tab>}
              </TabList>
            )}
            {showDepartments && (
              <TabPanel value="departments" className="people-view-panel">
                <DepartmentsPanel key={currentTeamId} teamId={currentTeamId} />
              </TabPanel>
            )}
          {displayView === "members" && (
            <div
              {...(showTabs ? { role: "tabpanel", "aria-labelledby": "people-tab-members" } : {})}
              id="people-panel-members"
              className="people-view-panel"
            >
              <div className="people-list-toolbar">
                <Field id="settings-people-search" label={t("search_label")}>
                  <input id="settings-people-search" className="settings-input" type="search"
                    placeholder={t("search_placeholder")} value={memberSearch} maxLength={120}
                    onChange={(event) => { setSelectedMemberIds([]); setMemberSearch(event.target.value); setMemberPage(1); }} />
                </Field>
                <Field id="settings-people-role" label={t("filter_role")}>
                  <select id="settings-people-role" className="settings-input" value={memberRole}
                    onChange={(event) => { setSelectedMemberIds([]); setMemberRole(event.target.value as TeamRole | ""); setMemberPage(1); }}>
                    <option value="">{t("filter_all_roles")}</option>
                    <option value="owner">{t("role_owner")}</option>
                    <option value="team_admin">{t("role_team_admin")}</option>
                    <option value="audit_admin">{t("role_audit_admin")}</option>
                    <option value="member">{t("role_member")}</option>
                  </select>
                </Field>
                <div className="people-list-toolbar__actions">
                  <Button size="sm" onClick={reload} disabled={loading}>
                    <RefreshCw size={13} />{t("refresh")}
                  </Button>
                </div>
              </div>
              <ActiveFilterChips filters={[
                ...(memberSearch.trim() ? [{ key: "q", label: t("filter_chip_query", { q: memberSearch.trim() }), onRemove: () => { setSelectedMemberIds([]); setMemberSearch(""); setMemberPage(1); } }] : []),
                ...(memberRole ? [{ key: "role", label: t("filter_chip_role", { role: t(`role_${memberRole}`) }), onRemove: () => { setSelectedMemberIds([]); setMemberRole(""); setMemberPage(1); } }] : []),
              ]} onClearAll={() => { setSelectedMemberIds([]); setMemberSearch(""); setMemberRole(""); setMemberPage(1); }} />
              {canDeactivateMembers && selectedMemberIds.length > 0 ? <div className="people-bulk-toolbar">
                <span>{t("selected_count", { count: selectedMemberIds.length })}</span>
                <Button size="sm" variant="ghost" onClick={() => setSelectedMemberIds([])}>{t("clear_selection")}</Button>
                <Button size="sm" onClick={() => { setBulkRemovalConfirm(""); setBulkRemovalOpen(true); }}>
                  <Trash size={13} />{t("bulk_remove_action")}
                </Button>
              </div> : null}
              <PeoplePagination position="top" page={memberPage} total={memberTotal} size={pageSize} loading={memberResultsPending}
                onPageChange={(page) => { setSelectedMemberIds([]); setMemberPage(page); }} />
              {memberResultsPending ? <Notice tone="muted">{t("searching")}</Notice> : memberTotal === 0 && (debouncedMemberSearch || memberRole) ? (
                <EmptyState kind="no-match" layout="list" title={t("search_empty")} />
              ) : (
                <MembersTable
                  items={data.items}
                  canEditRoles={canEditRoles}
                  canManageSpaces={canManageWorkspaceGrants}
                  canDeactivateMembers={canDeactivateMembers}
                  currentUserId={currentUserId}
                  selectedIds={selectedMemberIds}
                  openMemberId={memberDrawerOpen ? shownMember?.id ?? null : null}
                  onToggleSelected={(id) => setSelectedMemberIds((current) => current.includes(id)
                    ? current.filter((item) => item !== id) : [...current, id])}
                  onSelectPage={(ids) => setSelectedMemberIds(ids)}
                  memberHref={memberHref}
                  onOpen={(member) => openMember(member.user_id)}
                  onClickPromote={(member) => setTarget(member)}
                  onClickDeactivate={(member) => setDeactivateTarget(member)}
                />
              )}
              <PeoplePagination position="bottom" page={memberPage} total={memberTotal} size={pageSize} loading={memberResultsPending}
                onPageChange={(page) => { setSelectedMemberIds([]); setMemberPage(page); }} onSizeChange={changePageSize} />
            </div>
          )}
            <TabPanel value="invites" className="people-view-panel">
              <div className="people-list-toolbar">
                <Field id="settings-people-invite-search" label={t("search_invite_label")}>
                  <input id="settings-people-invite-search" className="settings-input" type="search"
                    value={inviteSearch} maxLength={120}
                    onChange={(event) => { setInviteSearch(event.target.value); setInvitePage(1); }} />
                </Field>
              </div>
              {!invitesError ? <PeoplePagination position="top" page={invitePage} total={invitesTotal} size={pageSize}
                loading={inviteResultsPending} onPageChange={setInvitePage} /> : null}
              {inviteResultsPending ? <Notice tone="muted">{t("searching")}</Notice> : invitesError ? (
                <EmptyState kind="error" layout="list" title={t("invites_load_failed")}
                  primaryAction={{ label: t("retry"), onClick: reload }} />
              ) : <PendingInvites invites={invites} spaces={inviteSpaces} isFiltered={inviteFilterActive} canEdit={canManageMembers}
                busy={inviteBusy} onResend={resendInvite} onRevoke={revokeInvite} />}
              {!invitesError ? <PeoplePagination position="bottom" page={invitePage} total={invitesTotal} size={pageSize}
                loading={inviteResultsPending} onPageChange={setInvitePage} onSizeChange={changePageSize} /> : null}
            </TabPanel>
          </Tabs>
        </section>
      ) : null}

      {bulkTeamId && bulkTeamId === currentTeamId ? (
        <Dialog variant="drawer" width={560} title={t("bulk_add_title")} closeLabel={tCommon("close")}
          busy={inviteBusy || importer.busy} onClose={() => void closeBulk()}
          footer={bulkMode === "paste" ? pasteFooter : importer.footer}>
          {invitationCreationAvailable ? (
            // Both ways stay as they were (Q4): pasting invites each address; a spreadsheet creates accounts.
            <SegmentedControl className="people-invite-mode" aria-label={t("bulk_add_mode")} value={bulkMode}
              onValueChange={(mode) => setBulkMode(mode)}>
              <Segment value="paste" disabled={inviteBusy || importer.busy || importer.step !== "choose"}>{t("bulk_mode_paste")}</Segment>
              <Segment value="upload" disabled={inviteBusy || batchInviteResults.length > 0}>{t("bulk_mode_upload")}</Segment>
            </SegmentedControl>
          ) : null}
          <p className="people-dialog-copy">
            {t(bulkMode === "paste" ? "bulk_paste_hint" : directCreateAvailable ? "bulk_upload_hint_local" : "bulk_upload_hint_saas")}
          </p>
          {bulkMode === "paste" ? pasteBody : importer.body}
        </Dialog>
      ) : null}
      {onboardingOpen && (directCreateAvailable || invitationCreationAvailable) ? (
        <Dialog variant="drawer" width={560} title={t(directCreateAvailable ? "add_member_title" : "invite_title")}
          onClose={() => void closeOnboarding()} closeLabel={tCommon("close")} busy={createBusy || inviteBusy}
          footer={<div className="people-invite-footer">
            {!directCreateAvailable && !inviteMessage ? (
              <div className="people-invite-summary" aria-live="polite">
                <strong>{t("invite_summary_title")}</strong>
                <span>{t("invite_summary_email", { email: inviteEmail.trim() || t("invite_summary_email_empty") })}</span>
                {inviteSpacesSummary}
              </div>
            ) : null}
            <div className="people-invite-footer__actions">
              <Button onClick={() => void closeOnboarding()} disabled={createBusy || inviteBusy}>{t("cancel")}</Button>
            {directCreateAvailable ? (
              <Button variant="primary" onClick={() => void createMember()} disabled={createBusy}>
                {createBusy ? t("create_busy") : t("add_member_submit")}
              </Button>
            ) : (
              <Button variant="primary" onClick={() => void sendInvite()} disabled={inviteBusy}>
                {inviteBusy ? t("invite_sending") : t("invite_send")}
              </Button>
            )}
            </div>
          </div>}>
          {directCreateAvailable ? (
            <>
              <p className="people-dialog-copy">{t("add_member_description")}</p>
              <Field id="settings-people-create-name" label={t("create_name_label")} error={createFieldErrors.name}>
                <input id="settings-people-create-name" className="settings-input" value={createName}
                  maxLength={120} aria-invalid={createFieldErrors.name ? true : undefined}
                  aria-describedby={createFieldErrors.name ? "settings-people-create-name-error" : undefined}
                  onChange={(event) => { setCreateName(event.target.value); setCreateFieldErrors((current) => ({ ...current, name: undefined })); }} />
              </Field>
              <Field id="settings-people-create-email" label={t("create_email_label")} error={createFieldErrors.email}>
                <input id="settings-people-create-email" className="settings-input" type="email" value={createEmail}
                  aria-invalid={createFieldErrors.email ? true : undefined}
                  aria-describedby={createFieldErrors.email ? "settings-people-create-email-error" : undefined}
                  onChange={(event) => { setCreateEmail(event.target.value); setCreateFieldErrors((current) => ({ ...current, email: undefined })); }} />
              </Field>
              {spacesFieldset}
              {createError ? <Notice tone="error">{createError}</Notice> : null}
            </>
          ) : (
            <>
              <p className="people-dialog-copy">{t(spaceAdminV2 ? "invite_subtitle_v2" : "invite_subtitle")}</p>
              <Field id="settings-people-team-invite" label={t("invite_email_label")} error={inviteEmailError}>
                <input id="settings-people-team-invite" className="settings-input" type="email"
                  autoComplete="email" value={inviteEmail} aria-invalid={Boolean(inviteEmailError)}
                  aria-describedby={inviteEmailError ? "settings-people-team-invite-error" : undefined}
                  onChange={(event) => { setInviteEmail(event.target.value); setInviteEmailError(null); }}
                  placeholder={t("invite_email_placeholder")} />
              </Field>
              <div className="people-onboarding-team-role">{t("invite_team_role_member")}</div>
              {spacesFieldset}
              {inviteError ? <Notice tone="error">{t("invite_failed", { err: inviteError })}</Notice> : null}
              {inviteMessage ? <Notice tone="success">{inviteMessage}</Notice> : null}
              {inviteLink ? <InviteLinkBlock link={inviteLink} onDismiss={() => setInviteLink(null)} /> : null}
            </>
          )}
        </Dialog>
      ) : null}

      {onboardingDiscardOpen ? <ConfirmDialog
        title={t("onboarding_discard_title")}
        description={t("onboarding_discard")}
        confirmLabel={t("onboarding_discard_confirm")}
        cancelLabel={t("cancel")}
        onCancel={() => setOnboardingDiscardOpen(false)}
        onConfirm={discardOnboarding}
      /> : null}

      {target && data ? (
        <PromoteModal
          member={target}
          currentRole={target.team_role}
          isOwner={target.is_owner}
          isSelf={target.user_id === currentUserId}
          onlyRemainingTeamAdmin={
            target.team_role === "team_admin" && nonOwnerTeamAdminCount <= 1
          }
          onClose={() => setTarget(null)}
          onSuccess={() => {
            setTarget(null);
            reload();
          }}
        />
      ) : null}

      {ownershipTarget ? (
        <TransferOwnerDialog
          member={ownershipTarget}
          onClose={() => setOwnershipTarget(null)}
          onSuccess={() => {
            setOwnershipTarget(null);
            reload();
          }}
        />
      ) : null}

      {memberDrawerOpen && shownMember ? (
        <PersonDrawer
          key={`person:${currentTeamId}:${shownMember.id}`}
          memberId={shownMember.id}
          row={data?.items.find((member) => member.user_id === shownMember.id) ?? null}
          tab={shownMember.tab}
          refreshKey={refreshTick}
          onTabChange={(tab) => openMember(shownMember.id, tab)}
          onClose={closeMember}
          onChanged={reload}
          formatError={formatActionError}
          account={(member) => (
            <PersonAccountPanel
              member={member}
              currentUserId={currentUserId}
              callerIsOwner={canEditRoles}
              deploymentMode={canDeactivateMembers ? authCapabilities?.deployment_mode ?? null : null}
              canViewCredits={canViewCredits}
              localDirectory={localDirectory && canManageMembers}
              editionActions={memberDetails.actions(member, canManageMembers && directCreateAvailable)}
              onChangeRole={() => setTarget(member)}
              onRecovery={() => setRecoveryTarget(member)}
              onOrganization={() => setOrganization({ teamId: currentTeamId, member })}
              onTransfer={() => setOwnershipTarget(member)}
              onDeactivate={() => setDeactivateTarget(member)}
            />
          )}
        />
      ) : null}

      {deactivateTarget && authCapabilities ? (
        <DeactivateMemberDialog
          member={deactivateTarget}
          deploymentMode={authCapabilities.deployment_mode}
          formatActionError={formatActionError}
          onClose={() => setDeactivateTarget(null)}
          onSuccess={() => {
            if (deactivateTarget.user_id === shownMember?.id) closeMember();
            setDeactivateTarget(null);
            reload();
          }}
        />
      ) : null}

      {bulkRemovalOpen && authCapabilities ? <Dialog
        title={t("bulk_remove_title", { count: selectedMembers.length })}
        onClose={() => { if (!bulkRemovalBusy) setBulkRemovalOpen(false); }}
        busy={bulkRemovalBusy}
        footer={<>
          <Button onClick={() => setBulkRemovalOpen(false)} disabled={bulkRemovalBusy}>{t("cancel")}</Button>
          <Button variant="danger" onClick={() => void removeSelectedMembers()}
            disabled={bulkRemovalBusy || bulkRemovalConfirm !== String(selectedMembers.length)}>
            {bulkRemovalBusy ? t("bulk_remove_busy") : t("bulk_remove_confirm")}
          </Button>
        </>}
      >
        <Notice tone="muted">{t(authCapabilities.deployment_mode === "local"
          ? "bulk_remove_local_effect" : "bulk_remove_saas_effect")}</Notice>
        <ul className="people-bulk-preview">
          {selectedMembers.map((member) => <li key={member.user_id}>{member.display_name || member.email} · {member.email}</li>)}
        </ul>
        <Field id="people-bulk-remove-confirm" label={t("bulk_remove_count_prompt", { count: selectedMembers.length })}>
          <input id="people-bulk-remove-confirm" className="settings-input" inputMode="numeric"
            value={bulkRemovalConfirm} onChange={(event) => setBulkRemovalConfirm(event.target.value)} />
        </Field>
      </Dialog> : null}

      {recoveryTarget ? (
        <CredentialRecoveryDialog
          member={recoveryTarget}
          formatActionError={formatActionError}
          onClose={() => setRecoveryTarget(null)}
        />
      ) : null}

      {localDirectory && canManageMembers && organization && organization.teamId === currentTeamId && (
        <OrganizationProfileDialog
          departmentsEnabled={showDepartments}
          key={`organization:${organization.teamId}:${organization.member.user_id}`}
          teamId={currentTeamId}
          memberId={organization.member.user_id}
          name={organization.member.display_name || organization.member.email}
          onClose={() => setOrganization(null)}
        />
      )}
      {memberDetails.dialog}

      {createdCredentials ? (
        <CreatedCredentialsDialog
          credentials={createdCredentials}
          spaceRole={spaceRoleLabel(inviteWorkspaceRole)}
          onClose={() => setCreatedCredentials(null)}
          onAddAnother={() => {
            setCreatedCredentials(null);
            setCreateMessage(null);
            setOnboardingOpen(true);
          }}
          onDone={() => {
            setCreatedCredentials(null);
            if (canManageWorkspaceGrants) openMember(createdCredentials.memberId);
          }}
        />
      ) : null}
      {confirmDialog}
    </div>
  );
}

/**
 * The list's pager (shared Pagination, steps mode). The top bar also holds the page size; Pagination keeps it while the
 * total is above the smallest size, so a list that fits one page at a larger size can still go back to a smaller one.
 */
function PeoplePagination({
  position,
  page,
  total,
  size,
  loading,
  onPageChange,
  onSizeChange,
}: {
  position: "top" | "bottom";
  page: number;
  total: number;
  size: number;
  loading: boolean;
  onPageChange: (page: number) => void;
  onSizeChange?: (size: number) => void;
}) {
  const t = useTranslations("settings.people");
  const start = total === 0 ? 0 : (page - 1) * size + 1;
  return <Pagination
    mode="steps"
    label={t(position === "top" ? "pagination_top_label" : "pagination_label")}
    page={page}
    pageCount={Math.max(1, Math.ceil(total / size))}
    range={total > 0 ? { start, end: Math.min(total, page * size), total } : undefined}
    loading={loading}
    onPageChange={onPageChange}
    pageSize={onSizeChange ? { value: size, options: [...PAGE_SIZE_OPTIONS], onChange: onSizeChange } : undefined}
  />;
}

function CreatedCredentialsDialog({
  credentials,
  spaceRole,
  onClose,
  onAddAnother,
  onDone,
}: {
  credentials: { memberId: string; username: string; recoveryUrl: string; expiresAt: string; spaces: CreatedSpaceResult[] };
  /** The role the chosen Spaces were granted with, as the result names it. */
  spaceRole: string;
  onClose: () => void;
  onAddAnother: () => void;
  /** Done: the new person's drawer opens, where Spaces that failed can be added. */
  onDone: () => void;
}) {
  const t = useTranslations("settings.people");
  const [copied, setCopied] = useState<"username" | "recovery" | null>(null);
  const { confirm, dialog: confirmDialog } = useConfirmDialog();

  async function leaveWithoutCopy(): Promise<boolean> {
    if (copied === "recovery") return true;
    return confirm({
      title: t("local_link_not_copied_title"),
      description: t("local_link_not_copied"),
      confirmLabel: t("close_anyway"),
      cancelLabel: t("back_to_copy"),
    });
  }

  async function close() {
    if (!(await leaveWithoutCopy())) return;
    onClose();
  }

  async function leave(next: () => void) {
    if (!(await leaveWithoutCopy())) return;
    next();
  }

  function copyCredential(kind: "username" | "recovery", value: string) {
    const prompt = kind === "recovery"
      ? t("invite_local_copy_recovery_link")
      : t("create_credentials_username_copy_prompt");
    void copyTextWithFallback(value, prompt).then((ok) => {
      if (ok) setCopied(kind);
    });
  }

  return (
    <Dialog
      title={t("invite_local_credentials_title")}
      onClose={() => void close()}
      footer={<>
        <Button onClick={() => void leave(onAddAnother)}>{t("created_add_another")}</Button>
        <Button variant="primary" onClick={() => void leave(onDone)}>{t("created_done")}</Button>
      </>}
    >
      {confirmDialog}
      <Notice tone="success">{t("invite_local_credentials_notice")}</Notice>
      <div className="people-created-credentials">
        <div className="people-credential-row">
          <div>
            <span>{t("create_credentials_username")}</span>
            <code>{credentials.username}</code>
          </div>
          <Button
            size="sm"
            onClick={() => copyCredential("username", credentials.username)}
          >
            {copied === "username" ? t("create_credentials_copied") : t("create_credentials_copy_username")}
          </Button>
        </div>
        <div className="people-credential-row">
          <div>
            <span>{t("invite_local_recovery_link")}</span>
            <code>{credentials.recoveryUrl}</code>
          </div>
          <Button
            size="sm"
            onClick={() => copyCredential("recovery", credentials.recoveryUrl)}
          >
            {copied === "recovery" ? t("create_credentials_copied") : t("invite_local_copy_recovery_link")}
          </Button>
        </div>
      </div>
      {credentials.spaces.length ? (
        <div className="people-created-spaces">
          <strong>{t("created_spaces_title")}</strong>
          <ul aria-label={t("created_spaces_title")}>
            {credentials.spaces.map((space) => (
              <li key={space.workspaceId} className={space.joined ? undefined : "is-failed"}>
                <span>{space.name}</span>
                <span>{space.joined ? t("created_space_joined", { role: spaceRole }) : space.reason}</span>
              </li>
            ))}
          </ul>
          {credentials.spaces.some((space) => !space.joined) ? <p className="people-form-hint">{t("created_spaces_retry_hint")}</p> : null}
        </div>
      ) : null}
    </Dialog>
  );
}

function InviteLinkBlock({
  link,
  onDismiss,
}: {
  link: { url: string; emailSent: boolean };
  onDismiss: () => void;
}) {
  const t = useTranslations("settings.people");
  const [copied, setCopied] = useState(false);
  return (
    <div className="people-invite-link">
      <div>
        <strong>{link.emailSent ? t("invite_link_email_sent") : t("invite_link_url_only")}</strong>
        <code>{link.url}</code>
      </div>
      <div className="people-invite-link__actions">
        <Button
          size="sm"
          onClick={() => {
            void copyTextWithFallback(link.url, t("invite_link_copy_prompt")).then((ok) => {
              if (ok) setCopied(true);
            });
          }}
        >
          {copied ? t("invite_link_copied") : t("invite_link_copy")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDismiss}>{t("invite_link_dismiss")}</Button>
      </div>
    </div>
  );
}

function PendingInvites({
  invites,
  spaces,
  isFiltered,
  canEdit,
  busy,
  onResend,
  onRevoke,
}: {
  invites: TeamInviteRow[];
  spaces: TeamSpaceRow[];
  isFiltered: boolean;
  canEdit: boolean;
  busy: boolean;
  onResend: (inviteId: string) => Promise<void>;
  onRevoke: (inviteId: string) => Promise<void>;
}) {
  const t = useTranslations("settings.people");
  const tCommon = useTranslations("common");
  if (invites.length === 0) {
    return <EmptyState kind={isFiltered ? "no-match" : "empty"} layout="list" title={t(isFiltered ? "pending_search_empty" : "pending_empty")} />;
  }
  return (
    <div className="people-pending-list" aria-label={t("pending_title")}>
      <div className="people-pending-list__title">{t("pending_title")}</div>
      {invites.map((invite) => (
        <div className="people-pending-row" key={invite.id}>
          <div>
            <strong>{invite.invited_email}</strong>
            <span>{t("pending_expires", { date: invite.expires_at.slice(0, 10) })}</span>
            {invite.assignment_mode ? (
              <span>
                {invite.assignment_mode === "spaces"
                  ? t("pending_assignment_count", { count: invite.initial_workspace_grants?.length ?? 0 })
                  : t("pending_assignment_team_only")}
              </span>
            ) : null}
            {invite.assignment_mode === "spaces" && invite.initial_workspace_grants?.length ? (
              <details className="people-pending-spaces">
                <summary>{t("pending_assignment_show")}</summary>
                <span>{invite.initial_workspace_grants.map((grant) =>
                  spaces.find((space) => space.workspace_id === grant.workspace_id)?.name ?? t("pending_assignment_unknown"),
                ).join(tCommon("list_separator"))}</span>
              </details>
            ) : null}
          </div>
          {canEdit ? (
            <div className="people-pending-row__actions">
              <RowActionsMenu
                label={t("pending_more_actions", { email: invite.invited_email })}
                pending={busy}
                actions={[
                  { id: "resend", label: t("invite_resend"), disabled: busy, onSelect: () => void onResend(invite.id) },
                  { id: "revoke", label: t("invite_revoke"), danger: true, disabled: busy, onSelect: () => void onRevoke(invite.id) },
                ]}
              />
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function DeactivateMemberDialog({
  member,
  deploymentMode,
  formatActionError,
  onClose,
  onSuccess,
}: {
  member: AdminMemberRow;
  deploymentMode: "local" | "saas";
  formatActionError: (e: unknown) => string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const t = useTranslations("settings.people");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await deactivateTeamMember(member.user_id);
      onSuccess();
    } catch (e) {
      setError(formatActionError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={t(deploymentMode === "local" ? "deactivate_local_title" : "deactivate_dialog_title")}
      onClose={onClose}
      busy={busy}
      footer={(
        <>
          <Button onClick={onClose} disabled={busy}>{t("cancel")}</Button>
          <Button variant="danger" onClick={() => void submit()} disabled={busy}>
            <Trash size={13} />
            {busy ? t("deactivate_busy") : t("deactivate_confirm")}
          </Button>
        </>
      )}
    >
      <p className="people-dialog-copy">
        {t(deploymentMode === "local" ? "deactivate_local_body" : "deactivate_dialog_body", { name: member.display_name || member.email })}
      </p>
      {error ? <Notice tone="error">{t("deactivate_failed", { err: error })}</Notice> : null}
    </Dialog>
  );
}

function CredentialRecoveryDialog({
  member,
  formatActionError,
  onClose,
}: {
  member: AdminMemberRow;
  formatActionError: (e: unknown) => string;
  onClose: () => void;
}) {
  const t = useTranslations("settings.people");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<{ url: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);

  async function generate() {
    setBusy(true);
    setError(null);
    setRecovery(null);
    try {
      const result = await createCredentialRecovery(member.user_id);
      setRecovery({ url: result.recovery_url, expiresAt: result.expires_at });
    } catch (caught) {
      setError(formatActionError(caught));
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    setBusy(true);
    setError(null);
    try {
      await revokeCredentialRecovery(member.user_id);
      setRecovery(null);
    } catch (caught) {
      setError(formatActionError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={t("recovery_dialog_title")}
      onClose={onClose}
      busy={busy}
      footer={(
        <>
          <Button onClick={onClose} disabled={busy}>{t("cancel")}</Button>
          {recovery ? (
            <Button variant="ghost" onClick={() => void revoke()} disabled={busy}>
              {t("recovery_revoke")}
            </Button>
          ) : (
            <Button variant="primary" onClick={() => void generate()} disabled={busy}>
              {busy ? t("recovery_busy") : t("recovery_generate")}
            </Button>
          )}
        </>
      )}
    >
      <p className="people-dialog-copy">
        {t("recovery_dialog_body", { name: member.display_name || member.email })}
      </p>
      {recovery ? (
        <div className="people-invite-link">
          <div>
            <strong>{t("recovery_reveal_once")}</strong>
            <code>{recovery.url}</code>
            <span>{t("recovery_expires", { date: recovery.expiresAt })}</span>
          </div>
          <Button
            size="sm"
            onClick={() => {
              void copyTextWithFallback(recovery.url, t("recovery_copy_prompt")).then((ok) => {
                if (ok) setCopied(true);
              });
            }}
          >
            {copied ? t("invite_link_copied") : t("recovery_copy")}
          </Button>
        </div>
      ) : null}
      {error ? <Notice tone="error">{t("recovery_failed", { err: error })}</Notice> : null}
    </Dialog>
  );
}
