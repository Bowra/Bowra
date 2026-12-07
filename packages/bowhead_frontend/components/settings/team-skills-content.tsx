"use client";

/**
 * The Skills page's 团队技能 tab (`/skills/team/`): team Skills for owners and team administrators.
 * `/team/settings/workflows/` redirects here (P1 S6).
 *
 * Skills page S3 (docs/sprints/skills-pages-2026-12-05/tech-design-s3.md): the 全部技能 page head, the approvals
 * section, then one table with search and the 状态 / 受众 filters in the address. A row opens the team drawer in
 * management mode; `?skill=<id>` names the open Skill (Back closes it), or marks a waiting approval card when a link
 * names one.
 *
 * Data = listTeamSkills() (flag off → 404, shown as “功能未开启”, not an empty list). Writes:
 *   - Team switch: patchTeamSkill(status). Turning off with FEATURE_RESOURCE_IMPACT_GUARD on previews the impact first.
 *   - Delete: deleteTeamSkill(id), after a confirmation or the impact confirmation.
 *   - Share: ShareDialog(kind=team_skill). Copy: copyTeamSkillToPersonal, asking before overwriting.
 *
 * Access: owners and team administrators (the tab is not shown to others, and a direct visit says who may open it).
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus as LucidePlus, Upload as LucideUpload } from "lucide-react";

import {
  approveTeamSkill,
  copyTeamSkillToPersonal,
  deleteTeamSkill,
  getTeamSkill,
  listTeamSkills,
  patchTeamSkill,
  previewTeamSkillImpact,
  rejectTeamSkill,
  type ApprovalCasKeys,
  type TeamSkillDetail,
  type TeamSkillPublic,
} from "@/lib/workflow-solidify-api";
import { teamSkillOwnerName } from "@/lib/team-skill-owner";
import type { SkillResourceChangeImpact } from "@/lib/api";
import { ApiError } from "@/lib/api-client";
import type { ErrorPresentation } from "@/lib/error-presentation";
import { isWorkflowCreatorDisabled, skillWorkflowErrorPresentation } from "@/lib/skill-workflow-error";
import { fetchMe, type MeUser } from "@/lib/auth-api";
import { PageActionButton, PageFrameMobileActions, PageHeader, PageMobileAction } from "@/components/shell/page-frame";
import { SkillsPageTabs } from "@/components/capabilities/skills-page-tabs";
import { skillHref, skillsHref } from "@/lib/skills-paths";
import { useSkillsAddress } from "@/lib/skills-address";
import {
  TEAM_SKILL_LIST_ADDRESS,
  filterTeamSkills,
  keepRowOrder,
  teamSkillApproval,
  teamSkillTitle,
  waitingApprovals,
} from "@/lib/team-skill-list";
import { useAppRouter } from "@/lib/use-app-router";
import { toast } from "@/lib/use-toast";
import { ErrorNotice } from "@/components/error-notice";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { Notice } from "@/components/ui/notice";
import { RowActionsMenu, type RowAction } from "@/components/ui/row-actions-menu";
import { EmptyState } from "@/components/ui/state-block";
import { formatDateYMD } from "@/lib/format";
import { SkillVerificationBadge } from "@/components/settings/skill-verification-badge";
import { TeamSkillsList } from "@/components/settings/team-skills-list";
import { ShareDialog } from "@/components/share/share-dialog";
import { SkillDrawer } from "@/components/skill-drawer";
import { SkillCreateModal } from "@/components/skill-create-modal";
import { SkillUploadModal } from "@/components/skill-upload-modal";
import { randomUuid } from "@/lib/random-id";
import pageStyles from "./skills-page.module.css";
import styles from "./team-skills-list.module.css";

type PendingImpact = {
  skill: TeamSkillPublic;
  action: "disable" | "delete";
  impact: SkillResourceChangeImpact;
  idempotencyKey: string;
};

function newIdempotencyKey(): string {
  return randomUuid();
}

function ImpactDescription({ pending }: { pending: PendingImpact }) {
  const t = useTranslations("settings.workflows");
  const summary = pending.impact.summary;
  return (
    <div className={pageStyles.impact}>
      <span>{t(pending.action === "delete" ? "impact_delete_lead" : "impact_disable_lead")}</span>
      <span className={pageStyles.impactFacts}>
        <span>{t("impact_current_agents", { n: summary.current_agent_count })}</span>
        <span>{t("impact_draft_agents", { n: summary.draft_agent_count })}</span>
        <span>{t("impact_running_tasks", { n: summary.running_task_count })}</span>
        <span>{t("impact_schedules", { n: summary.scheduled_binding_count })}</span>
      </span>
      <span>{t("impact_runtime_note")}</span>
      {pending.impact.required_follow_up.length ? <span>{t("impact_schedules_note")}</span> : null}
    </div>
  );
}

/* ───────── approval (skill-team-governance P3, PRD §3.6 C) ───────── */

function ApprovalStateBadge({ state }: { state: "pending" | "update" }) {
  const t = useTranslations("settings.workflows");
  return (
    <span className="legacy-ai-wf-state is-warn ui-badge--warning ui-badge">
      {state === "pending" ? t("badge_approval_pending") : t("badge_candidate_pending")}
    </span>
  );
}

function riskChips(src: Pick<TeamSkillPublic, "risk_report">): string[] {
  const rr = src.risk_report;
  if (!rr || typeof rr !== "object") return [];
  const chips: string[] = [];
  const langs = rr.langs;
  if (langs && typeof langs === "object") {
    for (const [ext, n] of Object.entries(langs)) chips.push(`${ext}×${n}`);
  }
  for (const kw of rr.keywords ?? []) chips.push(String(kw));
  if ((rr.shebangs ?? []).length) chips.push(`shebang×${(rr.shebangs ?? []).length}`);
  return chips.slice(0, 12);
}

function ApprovalCard({
  row,
  isAdmin,
  targeted,
  onDecided,
}: {
  row: TeamSkillPublic;
  isAdmin: boolean;
  /** A link named this Skill (the 待审批 notification): the card scrolls into view, is marked and shows its content. */
  targeted: boolean;
  onDecided: () => void;
}) {
  const t = useTranslations("settings.workflows");
  const te = useTranslations("errors");
  const ownerFallback = useTranslations("agents_marketplace")("team_member");
  const presentError = useCallback(
    (error: unknown) =>
      skillWorkflowErrorPresentation(error, {
        surface: "settings",
        copy: {
          generic: t("error_generic"),
          transport: {
            requestTimedOut: te("transport.requestTimedOut"),
            serviceUnreachable: te("transport.serviceUnreachable"),
            retry: te("transport.retry"),
          },
        },
      }),
    [t, te],
  );
  const isUpdate = row.candidate_state === "pending"; // L2 update candidate versus L1 first submission.
  const [detail, setDetail] = useState<TeamSkillDetail | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<ErrorPresentation | null>(null);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState("");
  const reasonId = useId();
  const cardRef = useRef<HTMLDivElement | null>(null);

  // CAS keys (PRD §3.2: admin approves that specific content); 409 = author overwrote, refresh and review again.
  const keys: ApprovalCasKeys = isUpdate
    ? { candidate_submitted_at: row.candidate_submitted_at, candidate_sha256: row.candidate_sha256 }
    : { source_sha256: row.source_sha256 };

  const loadDetail = useCallback(() => {
    if (detail) return;
    getTeamSkill(row.id)
      .then(setDetail)
      .catch((e) => setErr(presentError(e)));
  }, [detail, presentError, row.id]);

  const toggleExpand = useCallback(() => {
    setExpanded((e) => !e);
    loadDetail();
  }, [loadDetail]);

  useEffect(() => {
    if (!targeted) return;
    cardRef.current?.scrollIntoView?.({ block: "center" });
    setExpanded(true);
    loadDetail();
    // Once per arrival: the card stays marked while the address names it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targeted]);

  const run = useCallback(
    async (fn: () => Promise<unknown>) => {
      setBusy(true);
      setErr(null);
      try {
        await fn();
        onDecided();
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          // Only CAS update collision means “内容已更新”; other 409 (candidate rejected/disk damaged/nothing approvable) directly show server
          // wording to avoid misleading (review P3). Both refresh latest row state.
          const presentation = presentError(e);
          setErr(
            e.code === "E_SKILL_CANDIDATE_STALE"
              ? { ...presentation, message: t("approval_stale") }
              : presentation,
          );
          onDecided();
        } else {
          setErr(presentError(e));
        }
      } finally {
        setBusy(false);
      }
    },
    [onDecided, presentError, t],
  );

  const submittedAt = row.candidate_submitted_at ?? row.updated_at ?? row.created_at ?? null;
  const previewMd = isUpdate ? (detail?.candidate_body_md ?? detail?.body_md) : detail?.body_md;
  // Risk chips visible while collapsed (review P2: admin might approve without expanding); list row already includes risk_report.
  // An update is approved as its candidate, so its chips come from the candidate rather than the live content.
  const reviewed = detail ?? row;
  const chips = riskChips(isUpdate ? { risk_report: reviewed.candidate_risk_report ?? null } : reviewed);
  return (
    <div
      ref={cardRef}
      className={`legacy-ai-wf-approval ai-wf-card is-approval${targeted ? ` ${styles.approvalTarget}` : ""}`}
      data-testid={`wf-approval-${row.name}`}
      data-targeted={targeted || undefined}
    >
      <div className="legacy-ai-sa-chips">
        <ApprovalStateBadge state={isUpdate ? "update" : "pending"} />
        <SkillVerificationBadge verdict={row.verdict} />
        {chips.map((c) => (
          <span key={c} className="bh-mono legacy-ai-wf-risk ui-badge ui-badge--outline">
            {c}
          </span>
        ))}
      </div>
      <div className="legacy-ai-sa-title-row is-tight ai-sa-title-row">
        <h3 className="legacy-ai-sa-name is-approval ai-sa-name">{row.display_name || row.name}</h3>
        <code className="bh-mono legacy-ai-sa-id ai-sa-id">{row.name}</code>
        <span className="legacy-ai-wf-by ai-wf-by">
          {t("approval_meta", {
            name: teamSkillOwnerName(row, ownerFallback),
            date: submittedAt ? formatDateYMD(submittedAt) : "",
          })}
        </span>
      </div>
      {row.description ? (
        <p className="legacy-ai-sa-desc is-tight ai-sa-desc">{row.description}</p>
      ) : null}
      <div className="legacy-ai-wf-preview">
        <button
          type="button"
          onClick={toggleExpand}
          className="legacy-ai-wf-link ai-wf-link"
        >
          {expanded ? t("approval_collapse") : t("approval_expand")}
        </button>
        {expanded ? (
          previewMd === undefined ? (
            <div className="legacy-ai-wf-preview-loading">{t("loading")}</div>
          ) : (
            <pre className="legacy-ai-wf-pre ai-wf-pre">
              {previewMd || t("approval_body_empty")}
            </pre>
          )
        ) : null}
      </div>
      {err ? (
        <div className="legacy-ai-mt8">
          <ErrorNotice
            message={err.message}
            action={err.action}
            diagnostics={err.diagnostics}
            surface="settings"
            onAction={onDecided}
            diagnosticsEnabled
          />
        </div>
      ) : null}
      <div className="legacy-ai-wf-decide ai-wf-decide">
        <div className="legacy-ai-flex1" />
        {isAdmin ? (
          <>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => setRejectOpen(true)}>
              {t("approval_reject")}
            </Button>
            <Button size="sm" disabled={busy} onClick={() => void run(() => approveTeamSkill(row.id, keys))}>
              {t("approval_approve")}
            </Button>
          </>
        ) : (
          <span className="legacy-ai-wf-hint ai-wf-by">{t("approval_pending_hint")}</span>
        )}
      </div>

      {rejectOpen ? (
        <Dialog
          title={t("approval_reject_title", { name: row.display_name || row.name })}
          onClose={() => setRejectOpen(false)}
          width={420}
          footer={
            <>
              <Button onClick={() => setRejectOpen(false)}>{t("approval_cancel")}</Button>
              <Button
                variant="primary"
                disabled={busy || !reason.trim()}
                onClick={() => {
                  setRejectOpen(false);
                  void run(() => rejectTeamSkill(row.id, keys, reason.trim()));
                }}
              >
                {t("approval_reject_confirm")}
              </Button>
            </>
          }
        >
          <Field id={reasonId} label={t("approval_reject_placeholder")} required>
            <Textarea value={reason} onValueChange={setReason} rows={3} />
          </Field>
        </Dialog>
      ) : null}
    </div>
  );
}

export function TeamSkillsContent() {
  const t = useTranslations("settings.workflows");
  const sp = useTranslations("skills_page");
  const router = useAppRouter();
  const [me, setMe] = useState<MeUser | null>(null);
  const te = useTranslations("errors");
  const presentError = useCallback(
    (failure: unknown) =>
      skillWorkflowErrorPresentation(failure, {
        surface: "settings",
        copy: {
          generic: t("error_generic"),
          transport: {
            requestTimedOut: te("transport.requestTimedOut"),
            serviceUnreachable: te("transport.serviceUnreachable"),
            retry: te("transport.retry"),
          },
        },
      }),
    [t, te],
  );
  const [rows, setRows] = useState<TeamSkillPublic[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [impactGuard, setImpactGuard] = useState(false);
  const [enabledFlag, setEnabledFlag] = useState<boolean | null>(null); // null = unknown (loading).
  // True once the team list has arrived; until then the page shows loading, never "0" or the empty state.
  const [listLoaded, setListLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<ErrorPresentation | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TeamSkillPublic | null>(null);
  const [shareTarget, setShareTarget] = useState<TeamSkillPublic | null>(null);
  const [copyConflict, setCopyConflict] = useState<TeamSkillPublic | null>(null);
  const [pendingImpact, setPendingImpact] = useState<PendingImpact | null>(null);
  const [deleting, setDeleting] = useState(false); // P2 (review): deletion in flight prevents double clicks (disables confirm button).
  const deletingRef = useRef(false); // Synchronous guard: state disables button next render, same-tick double click bypasses if(deleting).
  const [uploadOpen, setUploadOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

  // ── Address (PRD FR6, FR15): filters, and the open Skill as `?skill=<id>`. ──
  const { filters, updateFilters, requestedSkill, openSkill, closeSkill } = useSkillsAddress(TEAM_SKILL_LIST_ADDRESS);
  const [openId, setOpenId] = useState<string | null>(null);
  const [openTab, setOpenTab] = useState<"usage" | undefined>(undefined);
  // The Skill this page opened from a row; any other `skill` came from a link, which may name an approval card.
  const [clickedId, setClickedId] = useState<string | null>(null);
  useEffect(() => {
    // The drawer follows `skill`: Back and Forward, and a link that names a Skill.
    setOpenId(requestedSkill);
    if (!requestedSkill) setClickedId(null);
  }, [requestedSkill]);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const user = await fetchMe();
      setMe(user);
      const on = Boolean(user.capabilities?.workflow_creator);
      setEnabledFlag(on);
      setIsAdmin(Boolean(user.is_team_admin));
      const role = user.team_role ?? (user.is_team_admin ? "team_admin" : "member");
      if (!on || (role !== "owner" && role !== "team_admin")) {
        setRows([]);
        setError(null);
        return;
      }
      const teamRes = await listTeamSkills();
      setRows(teamRes.items ?? []);
      setImpactGuard(Boolean(teamRes.impact_guard_enabled));
      setListLoaded(true);
      setError(null);
    } catch (e) {
      if (isWorkflowCreatorDisabled(e)) {
        setEnabledFlag(false);
        setRows([]);
        setError(null);
      } else {
        setError(presentError(e));
      }
    } finally {
      setBusy(false);
    }
  }, [presentError]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Approvals (PRD FR12): first submissions and update candidates. A waiting first submission is not in the table;
  // an approved Skill with an update under review is, since the team keeps using the approved version.
  const waiting = useMemo(() => waitingApprovals(rows), [rows]);
  // Newest change first when the page loads or the filters change; after that rows keep their places, so the
  // viewer's own switch or edit does not move the row it acted on.
  const placed = useRef<{ filters: string; ids: string[] } | null>(null);
  const listed = useMemo(() => {
    const sorted = filterTeamSkills(rows, filters);
    const key = JSON.stringify([filters.query, filters.state, filters.audience]);
    const ordered = placed.current?.filters === key ? keepRowOrder(sorted, placed.current.ids) : sorted;
    placed.current = { filters: key, ids: ordered.map((row) => row.id) };
    return ordered;
  }, [rows, filters]);
  const hasSkills = rows.some((row) => teamSkillApproval(row) !== "pending");

  const openRow = openId ? rows.find((row) => row.id === openId) : undefined;
  const approvalTarget = openId && openRow && clickedId !== openId && waiting.includes(openRow) ? openId : null;
  const drawerRow = openRow && !approvalTarget && teamSkillApproval(openRow) !== "pending" ? openRow : null;
  const unknownRef = openId && listLoaded && !openRow ? openId : null;

  const openDrawer = (skill: TeamSkillPublic, tab?: "usage") => {
    setOpenTab(tab);
    setClickedId(skill.id);
    setOpenId(skill.id);
    openSkill(skill.id);
  };
  const closeDrawer = () => {
    setOpenId(null);
    setClickedId(null);
    closeSkill();
  };

  const openImpactConfirmation = async (skill: TeamSkillPublic, action: PendingImpact["action"]) => {
    try {
      const impact = await previewTeamSkillImpact(skill.id, {
        action: action === "delete" ? "delete" : "patch",
        proposed_change: action === "disable" ? { status: "disabled" } : {},
      });
      if (impact.blocking || !impact.impact_token) {
        setError({
          message: action === "delete" && impact.reason_codes.includes("resource_delete_has_live_dependencies")
            ? t("impact_delete_blocked")
            : t("impact_unavailable"),
        });
        return false;
      }
      setPendingImpact({ skill, action, impact, idempotencyKey: newIdempotencyKey() });
      setError(null);
      return true;
    } catch (e) {
      setError(presentError(e));
      return false;
    }
  };

  const markBusy = (id: string, on: boolean) =>
    setBusyIds((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const onToggle = async (skill: TeamSkillPublic, enabled: boolean) => {
    if (busyIds.has(skill.id)) return;
    if (!enabled && impactGuard) {
      await openImpactConfirmation(skill, "disable");
      return;
    }
    // Optimistic: the table and an open drawer read the same rows.
    markBusy(skill.id, true);
    setRows((xs) => xs.map((x) => (x.id === skill.id ? { ...x, status: enabled ? "enabled" : "disabled" } : x)));
    try {
      await patchTeamSkill(skill.id, { status: enabled ? "enabled" : "disabled" });
      await refresh();
    } catch (e) {
      await refresh(); // Roll back.
      setError(presentError(e));
    } finally {
      markBusy(skill.id, false);
    }
  };

  const afterDelete = async (skill: TeamSkillPublic) => {
    if (openId === skill.id) closeDrawer();
    await refresh();
  };

  const performDelete = async (skill: TeamSkillPublic) => {
    if (deletingRef.current) return; // P2: prevent double click (ref synchronous, no next-render wait; confirm button additionally disabled by busy).
    deletingRef.current = true;
    setDeleting(true);
    try {
      if (impactGuard) {
        setDeleteTarget(null);
        await openImpactConfirmation(skill, "delete");
        return;
      }
      await deleteTeamSkill(skill.id);
      setDeleteTarget(null);
      await afterDelete(skill);
    } catch (e) {
      setError(presentError(e));
      setDeleteTarget(null);
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };

  const confirmImpact = async () => {
    const impactToken = pendingImpact?.impact.impact_token;
    if (!pendingImpact || !impactToken) return;
    setBusy(true);
    try {
      const guard = { impactToken, idempotencyKey: pendingImpact.idempotencyKey };
      if (pendingImpact.action === "delete") {
        await deleteTeamSkill(pendingImpact.skill.id, guard);
        setPendingImpact(null);
        await afterDelete(pendingImpact.skill);
      } else {
        await patchTeamSkill(pendingImpact.skill.id, { status: "disabled" }, guard);
        setPendingImpact(null);
        await refresh();
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const stale = pendingImpact;
        setPendingImpact(null);
        const refreshed = await openImpactConfirmation(stale.skill, stale.action);
        if (refreshed) setError({ message: t("impact_changed") });
      } else {
        setError(presentError(e));
      }
    } finally {
      setBusy(false);
    }
  };

  const copyToMine = async (skill: TeamSkillPublic, overwrite: boolean) => {
    try {
      const copied = await copyTeamSkillToPersonal(skill.id, overwrite);
      setCopyConflict(null);
      toast({
        kind: "success",
        text: sp("team.copy_done", { name: teamSkillTitle(skill) }),
        link: { label: sp("team.copy_open"), href: skillHref(copied.name || skill.name) },
      });
    } catch (e) {
      if (!overwrite && e instanceof ApiError && e.code === "E_SKILL_NAME_EXISTS") {
        setCopyConflict(skill);
        return;
      }
      setCopyConflict(null);
      setError(presentError(e));
    }
  };

  const requestDelete = (skill: TeamSkillPublic) => {
    if (impactGuard) void performDelete(skill);
    else setDeleteTarget(skill);
  };

  /** The row's ⋯ menu. A rejected first submission can only be deleted (PRD FR10). */
  const rowActions = (skill: TeamSkillPublic, options: { copy: boolean } = { copy: true }): RowAction[] => {
    const remove: RowAction = { id: "delete", label: sp("team.action_delete"), danger: true, onSelect: () => requestDelete(skill) };
    if (teamSkillApproval(skill) === "rejected") return [remove];
    return [
      { id: "share", label: sp("team.action_share"), onSelect: () => setShareTarget(skill) },
      ...(options.copy ? [{ id: "copy", label: sp("team.action_copy"), onSelect: () => void copyToMine(skill, false) }] : []),
      remove,
    ];
  };

  const onApprovalDecided = (skill: TeamSkillPublic) => {
    // The decided card leaves the section; drop its address so the drawer does not open in its place.
    if (approvalTarget === skill.id) closeDrawer();
    void refresh();
  };

  const role = me ? me.team_role ?? (me.is_team_admin ? "team_admin" : "member") : null;
  const denied = role !== null && role !== "owner" && role !== "team_admin";
  const mobileMoreActions = [{ id: "create-skill", label: sp("create.title"), onSelect: () => setCreateOpen(true) }];
  return (
    <div className={pageStyles.page}>
      {/* The 全部技能 page head (S3 §3.1): one head for both tabs, so switching tabs never moves it. */}
      <PageHeader
        title={sp("title")}
        description={sp("subtitle")}
        secondary={(
          <PageActionButton variant="secondary" icon={LucidePlus} onClick={() => setCreateOpen(true)}>
            {sp("create.title")}
          </PageActionButton>
        )}
        primary={(
          <PageActionButton icon={LucideUpload} onClick={() => setUploadOpen(true)}>
            {sp("upload_btn")}
          </PageActionButton>
        )}
      />
      <PageFrameMobileActions>
        <RowActionsMenu label={sp("more_actions")} actions={mobileMoreActions} />
        <PageMobileAction label={sp("upload_btn")} icon={LucideUpload} onClick={() => setUploadOpen(true)} />
      </PageFrameMobileActions>
      <SkillsPageTabs current="team" me={me} />
      <div className={`legacy-ai-tools-root ai-tools ${pageStyles.body}`}>

        {denied ? (
          // Answer to a direct visit by someone who may not manage team Skills; the tab itself is not offered to them.
          <EmptyState
            kind="forbidden"
            title={sp("team_tab_denied_title")}
            body={sp("team_tab_denied_body")}
            primaryAction={{ label: sp("team_tab_denied_action"), onClick: () => router.push(skillsHref("all")) }}
            data-testid="team-skills-denied"
          />
        ) : null}

        {!denied && error ? (
          <ErrorNotice
            message={error.message}
            action={error.action}
            diagnostics={error.diagnostics}
            surface="settings"
            onAction={() => void refresh()}
            diagnosticsEnabled
          />
        ) : null}

        {denied ? null : enabledFlag === false ? (
          <Notice tone="muted">
            {t("disabled_notice")}
          </Notice>
        ) : !listLoaded && !error ? (
          <LoadingSkeleton label={t("loading")} />
        ) : enabledFlag && listLoaded ? (
          <>
            {unknownRef ? (
              <Banner
                tone="warning"
                title={sp("deep_link_missing_title")}
                actions={
                  <Button variant="secondary" size="sm" onClick={closeDrawer}>
                    {sp("deep_link_missing_back")}
                  </Button>
                }
                data-testid="team-skill-deep-link-missing"
              >
                {sp("team.deep_link_missing_body", { ref: unknownRef })}
              </Banner>
            ) : null}

            {waiting.length > 0 ? (
              <section className="legacy-ai-wf-approvals ai-wf-approvals" data-testid="wf-approval-section">
                <h2 className="legacy-ai-wf-h2 ui-section-title ai-section-title">
                  {t("approval_section_title", { count: waiting.length })}
                </h2>
                <div className="legacy-ai-ds-list ai-card-list">
                  {waiting.map((r) => (
                    <ApprovalCard key={r.id} row={r} isAdmin={isAdmin} targeted={approvalTarget === r.id} onDecided={() => onApprovalDecided(r)} />
                  ))}
                </div>
              </section>
            ) : null}

            <TeamSkillsList
              skills={listed}
              hasSkills={hasSkills}
              filters={filters}
              onFiltersChange={updateFilters}
              busyIds={busyIds}
              onOpen={openDrawer}
              onToggle={(skill, enabled) => void onToggle(skill, enabled)}
              rowActions={rowActions}
            />
          </>
        ) : null}
      </div>

      {drawerRow ? (
        <SkillDrawer
          target={{
            kind: "team",
            skill: drawerRow,
            canManage: true,
            // Approved or submitted broadcast content is edited by administrators only (team_skill_content_admin_required).
            canEdit: isAdmin || (drawerRow.visibility ?? "team_wide") !== "team_wide",
            ...(openTab && clickedId === drawerRow.id ? { initialTab: openTab } : {}),
          }}
          meId={me?.id ?? null}
          workflowCreatorEnabled={Boolean(me?.capabilities?.workflow_creator)}
          coachEnabled={Boolean(me?.capabilities?.feedback_loop)}
          onClose={closeDrawer}
          onTeamStateChanged={() => void refresh()}
          onNavigateAway={(href) => router.push(href)}
          teamManage={{
            onToggleTeam: (enabled) => void onToggle(drawerRow, enabled),
            busy: busyIds.has(drawerRow.id),
            actions: rowActions(drawerRow, { copy: false }),
          }}
        />
      ) : null}

      {createOpen ? (
        <SkillCreateModal
          presentError={presentError}
          onClose={() => setCreateOpen(false)}
          onCreated={(skill) => router.push(skillHref(skill.name))}
        />
      ) : null}
      <SkillUploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onUploaded={(skill) => {
          // A personal Skill: it opens on 全部技能, unless the upload receipt stays open to explain a blocked import.
          if (skill.import_status !== "pending") router.push(skillHref(skill.name));
        }}
        onEdit={(skill) => router.push(skillHref(skill.name))}
      />

      {shareTarget ? (
        <ShareDialog
          kind="team_skill"
          resourceId={shareTarget.id}
          label={teamSkillTitle(shareTarget)}
          // Broadcast locked: rows other than team_wide+approved always get 422 from put_audience(team_wide)
          // (visibility change requires approval state machine); entry retains only idempotent selection of approved broadcast state.
          teamWideLocked={!(teamSkillApproval(shareTarget) === "approved" && shareTarget.visibility === "team_wide")}
          onClose={() => setShareTarget(null)}
          onChanged={() => { void refresh(); }}
        />
      ) : null}

      {copyConflict ? (
        <ConfirmDialog
          title={sp("team.copy_conflict_title")}
          description={sp("team.copy_conflict_body", { name: copyConflict.name })}
          confirmLabel={sp("team.copy_overwrite")}
          cancelLabel={t("delete_cancel")}
          onCancel={() => setCopyConflict(null)}
          onConfirm={() => void copyToMine(copyConflict, true)}
        />
      ) : null}

      {deleteTarget ? (
        <ConfirmDialog
          title={t("delete_title")}
          description={t("delete_description", { label: teamSkillTitle(deleteTarget), name: deleteTarget.name })}
          confirmLabel={t("delete_confirm")}
          cancelLabel={t("delete_cancel")}
          busy={busy || deleting}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => void performDelete(deleteTarget)}
        />
      ) : null}

      {pendingImpact ? (
        <ConfirmDialog
          title={t(
            pendingImpact.action === "delete" ? "impact_delete_title" : "impact_disable_title",
            { name: teamSkillTitle(pendingImpact.skill) },
          )}
          description={<ImpactDescription pending={pendingImpact} />}
          confirmLabel={t(pendingImpact.action === "delete" ? "delete_confirm" : "impact_disable_confirm")}
          cancelLabel={t("delete_cancel")}
          busy={busy}
          onCancel={() => setPendingImpact(null)}
          onConfirm={() => void confirmImpact()}
        />
      ) : null}
    </div>
  );
}
