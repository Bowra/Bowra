"use client";

/**
 * Shared Skills settings content. See docs/design/Agent-Skill-Tool概念关系.md for
 * the Skill and Tool management boundaries. The original UI handoff is at
 * docs/sprints/skills-page-redesign/design-handoff in private revision 2287df83b.
 */

import { SkillsPageTabs } from "@/components/capabilities/skills-page-tabs";
import {
  PageActionButton,
  PageFrameMobileActions,
  PageHeader,
  PageMobileAction,
} from "@/components/shell/page-frame";
import { Plus as LucidePlus, Upload as LucideUpload } from "lucide-react";
import { COMPOSER_PREFILL_KEY } from "@/lib/composer-handoff";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import {
  deleteSkill,
  fetchSkills,
  patchSkill,
  patchSkillsBulk,
  previewSkillImpact,
  type SkillResourceChangeImpact,
  type SkillListDTO,
  type SkillSummaryDTO,
} from "@/lib/api";
import {
  deleteTeamSkill,
  listTeamSkills,
  patchTeamSkill,
  previewTeamSkillImpact,
  type TeamSkillPublic,
} from "@/lib/workflow-solidify-api";
import type { ErrorPresentation } from "@/lib/error-presentation";
import { ApiError } from "@/lib/api-client";
import {
  isWorkflowCreatorDisabled,
  skillWorkflowErrorPresentation,
} from "@/lib/skill-workflow-error";
import { fetchMe, type MeUser } from "@/lib/auth-api";
import { useAppRouter } from "@/lib/use-app-router";
import { useSkillsAddress } from "@/lib/skills-address";
import { teamSkillAudience } from "@/lib/team-skill-audience";
import { SKELETON_SLUGS, skillTitle } from "@/lib/skills-meta";
import {
  buildSkillGroups,
  filterSkillGroups,
  SKILL_LIST_ADDRESS,
  type SkillGroupKey,
  type SkillListGroup,
  type SkillListRow,
} from "@/lib/skill-list";
import type { RowAction } from "@/components/ui/row-actions-menu";
import { SkillsList, type SkillOpenTab } from "@/components/settings/skills-list";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { getCurrentLocale } from "@/lib/locale";
import { ErrorNotice } from "@/components/error-notice";
import { CapabilityRepairContext } from "@/components/settings/capability-repair-context";
import { SkillCreateModal } from "@/components/skill-create-modal";
import { SkillUploadModal } from "@/components/skill-upload-modal";
import { SkillDrawer, type SkillDrawerTarget } from "@/components/skill-drawer";
import { clearFeedbackPrefill, peekFeedbackPrefill } from "@/lib/feedback-candidates-api";
import { ShareDialog } from "@/components/share/share-dialog";
import { randomUuid } from "@/lib/random-id";
import { AccessRequestPanel } from "@/components/access/access-request-panel";
import { accessRequestsEnabledFrom } from "@/lib/use-access-requests-enabled";

import pageStyles from "./skills-page.module.css";


type PendingSkillImpact = {
  scope: "personal" | "team_preference" | "team_asset";
  action: "disable" | "delete";
  skill: SkillSummaryDTO | TeamSkillPublic;
  impact: SkillResourceChangeImpact;
  idempotencyKey: string;
};

function newIdempotencyKey(): string {
  return randomUuid();
}

/* ─────────────────── page ─────────────────── */

export function SkillsSettingsContent({
  onNavigateAway,
}: {
  onNavigateAway?: (href: string) => void;
} = {}) {
  const t = useTranslations("skills_page");
  const te = useTranslations("errors");
  const router = useAppRouter();
  const navigateAway = useCallback(
    (href: string) => {
      if (onNavigateAway) {
        onNavigateAway(href);
        return;
      }
      router.push(href);
    },
    [onNavigateAway, router],
  );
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

  const [data, setData] = useState<SkillListDTO | null>(null);
  const [teamSkills, setTeamSkills] = useState<TeamSkillPublic[]>([]);
  const [teamImpactGuard, setTeamImpactGuard] = useState(false);
  const [me, setMe] = useState<MeUser | null>(null);
  const [error, setError] = useState<ErrorPresentation | null>(null);
  const [loading, setLoading] = useState(true);
  // Access requests: `/skills/?skill=<id>` for a team skill the viewer cannot see
  // shows the request panel; missing and hidden skills look the same.
  const [teamLoaded, setTeamLoaded] = useState(false);

  // Search, filters and the open Skill live in the address (q, category, state, skill; PRD FR6, FR15).
  const { filters, updateFilters, requestedSkill, openSkill, closeSkill } = useSkillsAddress(SKILL_LIST_ADDRESS);
  // An adopted suggestion's link (`feedback_prefill=1`) opens its own drawer below; the page remounts per such link.
  const [feedbackLink] = useState(
    () => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("feedback_prefill") === "1",
  );
  const skillParam = feedbackLink ? null : requestedSkill;
  // Stable on purpose: the repair context re-runs its effect whenever this callback changes.
  const applyDependencySearch = useCallback((query: string) => updateFilters({ query }), [updateFilters]);
  const [collapsed, setCollapsed] = useState<Partial<Record<SkillGroupKey, boolean>>>(() => ({
    analysis: true,
    documents: true,
    design: true,
    platform: true,
    settings_agent: true,
  }));

  const [busyRows, setBusyRows] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState<Partial<Record<SkillGroupKey, "enable" | "disable">>>({});
  const { confirm: confirmBulk, dialog: bulkConfirmDialog } = useConfirmDialog();

  const [drawerTarget, setDrawerTarget] = useState<SkillDrawerTarget | null>(null);
  // The `skill` value whose drawer is open or being opened, so its own address coming back does not reopen it.
  const skillDeepLinkRef = useRef<string | null>(null);
  /** Opens a drawer and names it in the address: a team Skill by id, a personal Skill by id (name without one), a built-in by name. */
  const showDrawer = useCallback(
    (target: SkillDrawerTarget) => {
      const ref = target.kind === "team" ? target.skill.id : target.skill.id || target.skill.name;
      skillDeepLinkRef.current = ref;
      setDrawerTarget(target);
      openSkill(ref);
    },
    [openSkill],
  );
  const hideDrawer = useCallback(() => {
    setDrawerTarget(null);
    closeSkill();
  }, [closeSkill]);
  // Back, or any address without `skill`, closes the drawer.
  useEffect(() => {
    if (requestedSkill) return;
    skillDeepLinkRef.current = null;
    setDrawerTarget(null);
  }, [requestedSkill]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SkillSummaryDTO | null>(null);
  const [teamDeleteTarget, setTeamDeleteTarget] = useState<TeamSkillPublic | null>(null);
  const [skeletonConfirm, setSkeletonConfirm] = useState<SkillSummaryDTO | null>(null);
  const [shareTarget, setShareTarget] = useState<TeamSkillPublic | null>(null);
  const [pendingImpact, setPendingImpact] = useState<PendingSkillImpact | null>(null);
  const [flashName, setFlashName] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rowSwitchRefs = useRef(new Map<string, HTMLButtonElement>());
  const bindRowSwitch = useCallback((key: string, node: HTMLButtonElement | null) => {
    if (node) rowSwitchRefs.current.set(key, node);
    else rowSwitchRefs.current.delete(key);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const r = await fetchSkills();
      setData(r);
      setError(null);
    } catch (e) {
      setError(presentError(e));
    } finally {
      setLoading(false);
    }
  }, [presentError]);

  const refreshTeam = useCallback(async () => {
    // Flag off → route 404 silently empty (group omitted); other failures diagnosable.
    try {
      const r = await listTeamSkills();
      setTeamSkills(r.items);
      setTeamImpactGuard(Boolean(r.impact_guard_enabled));
    } catch (e) {
      setTeamSkills([]);
      setTeamImpactGuard(false);
      if (!isWorkflowCreatorDisabled(e)) {
        setError(presentError(e));
      }
    } finally {
      setTeamLoaded(true);
    }
  }, [presentError]);

  useEffect(() => {
    void refresh();
    void refreshTeam();
    fetchMe()
      .then(setMe)
      .catch((e) => setError(presentError(e)));
  }, [presentError, refresh, refreshTeam]);


  useEffect(
    () => () => {
      if (flashTimer.current) clearTimeout(flashTimer.current);
    },
    [],
  );

  const openSkillImpact = useCallback(
    async (
      scope: PendingSkillImpact["scope"],
      action: PendingSkillImpact["action"],
      skill: SkillSummaryDTO | TeamSkillPublic,
    ) => {
      const key = scope === "personal"
        ? skill.name
        : "id" in skill && skill.id
          ? String(skill.id)
          : skill.name;
      setBusyRows((current) => new Set(current).add(key));
      try {
        const impact = scope === "team_asset"
          ? await previewTeamSkillImpact(String((skill as TeamSkillPublic).id), {
              action: action === "delete" ? "delete" : "patch",
              proposed_change: action === "disable" ? { status: "disabled" } : {},
            })
          : await previewSkillImpact(skill.name, {
              action: action === "delete" ? "delete" : "patch",
              proposed_change: action === "disable" ? { enabled: false } : {},
              ...(scope === "team_preference" && "id" in skill
                ? { team_skill_id: String(skill.id) }
                : {}),
            });
        if (impact.blocking || !impact.impact_token) {
          setError({
            message: t(
              action === "delete" && impact.reason_codes.includes("resource_delete_has_live_dependencies")
                ? "impact.delete_blocked"
                : "impact.unavailable",
            ),
          });
          return false;
        }
        setPendingImpact({
          scope,
          action,
          skill,
          impact,
          idempotencyKey: newIdempotencyKey(),
        });
        setError(null);
        return true;
      } catch (e) {
        setError(presentError(e));
        return false;
      } finally {
        setBusyRows((current) => {
          const next = new Set(current);
          next.delete(key);
          return next;
        });
      }
    },
    [presentError, t],
  );

  const confirmSkillImpact = useCallback(async () => {
    const pending = pendingImpact;
    const impactToken = pending?.impact.impact_token;
    if (!pending || !impactToken) return;
    const guard = {
      impactToken,
      idempotencyKey: pending.idempotencyKey,
    };
    const skillId = "id" in pending.skill && pending.skill.id
      ? String(pending.skill.id)
      : "";
    setLoading(true);
    try {
      if (pending.scope === "team_asset") {
        if (pending.action === "delete") await deleteTeamSkill(skillId, guard);
        else await patchTeamSkill(skillId, { status: "disabled" }, guard);
        await refreshTeam();
      } else if (pending.action === "delete") {
        await deleteSkill(skillId, guard);
        hideDrawer();
        await refresh();
      } else {
        await patchSkill(
          pending.skill.name,
          {
            enabled: false,
            ...(pending.scope === "team_preference"
              ? { team_skill_id: skillId }
              : {}),
          },
          guard,
        );
        if (pending.scope === "team_preference") await refreshTeam();
        else await refresh();
      }
      setPendingImpact(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setPendingImpact(null);
        const refreshed = await openSkillImpact(
          pending.scope,
          pending.action,
          pending.skill,
        );
        if (refreshed) setError({ message: t("impact.changed") });
      } else {
        setError(presentError(e));
      }
    } finally {
      setLoading(false);
    }
  }, [openSkillImpact, pendingImpact, presentError, refresh, refreshTeam, t]);

  /* ── per-user toggles: refresh after server confirms, avoiding briefly misreporting dangerous state ── */
  const applyToggle = useCallback(
    async (name: string, enabled: boolean, focusKey?: string) => {
      const restoreFocus = focusKey
        ? document.activeElement === rowSwitchRefs.current.get(focusKey)
        : false;
      setBusyRows((s) => new Set(s).add(name));
      try {
        await patchSkill(name, { enabled });
        await refresh();
        return true;
      } catch (e) {
        setError(presentError(e));
        return false;
      } finally {
        setBusyRows((s) => {
          const n = new Set(s);
          n.delete(name);
          return n;
        });
        if (restoreFocus && focusKey) {
          window.requestAnimationFrame(() => rowSwitchRefs.current.get(focusKey)?.focus());
        }
      }
    },
    [presentError, refresh],
  );

  const onToggle = useCallback(
    (skill: SkillSummaryDTO, enabled: boolean, focusKey?: string) => {
      if (!enabled && SKELETON_SLUGS.has(skill.name)) {
        setSkeletonConfirm(skill); // Foundational-skill disable guard.
        return;
      }
      if (!enabled && data?.impact_guard_enabled) {
        void openSkillImpact("personal", "disable", skill);
        return;
      }
      void applyToggle(skill.name, enabled, focusKey);
    },
    [applyToggle, data?.impact_guard_enabled, openSkillImpact],
  );

  /* ── group bulk (enable/disable all) ── */
  const runBulk = useCallback(
    async (group: SkillGroupKey, skills: SkillSummaryDTO[], enabled: boolean) => {
      const targets = skills.filter((s) => s.enabled !== enabled).map((s) => s.name);
      if (!targets.length) return;
      if (!enabled && data?.impact_guard_enabled) {
        setError({ message: t("impact.bulk_disable") });
        return;
      }
      // Switching a foundational Skill off one at a time asks first; doing it through 全部停用 asks the same question.
      const foundational = enabled ? [] : skills.filter((s) => s.enabled && SKELETON_SLUGS.has(s.name));
      if (foundational.length) {
        const names = new Intl.ListFormat(getCurrentLocale(), { type: "conjunction" })
          .format(foundational.map((s) => t("skeleton_confirm.bulk_name", { name: skillTitle(s) })));
        const ok = await confirmBulk({
          title: t("skeleton_confirm.bulk_title"),
          description: t("skeleton_confirm.bulk_body", { group: t(`group.${group}` as Parameters<typeof t>[0]), names }),
          confirmLabel: t("skeleton_confirm.bulk_confirm"),
          cancelLabel: t("cancel"),
        });
        if (!ok) return;
      }
      setBulkBusy((b) => ({ ...b, [group]: enabled ? "enable" : "disable" }));
      try {
        const result = await patchSkillsBulk(targets.map((name) => ({ name, enabled })));
        await refresh();
        if (result.errors.length) {
          setError({ message: t("bulk_failed", { count: result.errors.length }) });
        }
      } catch (e) {
        await refresh();
        setError(presentError(e));
      } finally {
        setBulkBusy((b) => ({ ...b, [group]: undefined }));
      }
    },
    [confirmBulk, data?.impact_guard_enabled, presentError, refresh, t],
  );

  /* ── team skill: per-user enable/disable (skill-team-governance P3, own user only) ──
     Write = team leg of personal PATCH (skill_instances team_shared rows); team-level toggles stay
     the 团队技能 tab /skills/team/ (admin governance surface). Refresh after server confirms. */
  const onTeamPerUserToggle = useCallback(
    async (s: TeamSkillPublic, enabled: boolean, focusKey?: string) => {
      if (!enabled && data?.impact_guard_enabled) {
        return openSkillImpact("team_preference", "disable", s);
      }
      const restoreFocus = focusKey
        ? document.activeElement === rowSwitchRefs.current.get(focusKey)
        : false;
      setBusyRows((prev) => new Set(prev).add(s.id));
      try {
        await patchSkill(s.name, { enabled, team_skill_id: s.id });
        await refreshTeam();
        return true;
      } catch (e) {
        setError(presentError(e));
        return false;
      } finally {
        setBusyRows((prev) => {
          const n = new Set(prev);
          n.delete(s.id);
          return n;
        });
        if (restoreFocus && focusKey) {
          window.requestAnimationFrame(() => rowSwitchRefs.current.get(focusKey)?.focus());
        }
      }
    },
    [data?.impact_guard_enabled, openSkillImpact, presentError, refreshTeam],
  );

  /* 团队共享给我's 全部启用 / 全部停用: the bulk route changes personal records only, so one per-user request per changed
     row. Rows the team turned off keep their lock and are skipped (G4). */
  const runSharedBulk = useCallback(
    async (skills: TeamSkillPublic[], enabled: boolean) => {
      const targets = skills.filter(
        (s) => (s.approval || "approved") === "approved" && s.status === "enabled" && (s.my_enabled !== false) !== enabled,
      );
      if (!targets.length) return;
      if (!enabled && data?.impact_guard_enabled) {
        setError({ message: t("impact.bulk_disable") });
        return;
      }
      setBulkBusy((b) => ({ ...b, shared: enabled ? "enable" : "disable" }));
      let failed = 0;
      try {
        for (const s of targets) {
          try {
            await patchSkill(s.name, { enabled, team_skill_id: s.id });
          } catch {
            failed += 1;
          }
        }
        await refreshTeam();
        if (failed) setError({ message: t("bulk_failed", { count: failed }) });
      } finally {
        setBulkBusy((b) => ({ ...b, shared: undefined }));
      }
    },
    [data?.impact_guard_enabled, refreshTeam, t],
  );

  const performDelete = useCallback(
    async (skillId: string) => {
      if (data?.impact_guard_enabled && deleteTarget) {
        setDeleteTarget(null);
        await openSkillImpact("personal", "delete", deleteTarget);
        return;
      }
      try {
        await deleteSkill(skillId);
        setDeleteTarget(null);
        hideDrawer();
        await refresh();
      } catch (e) {
        setDeleteTarget(null);
        setError(presentError(e));
      }
    },
    [data?.impact_guard_enabled, deleteTarget, openSkillImpact, presentError, refresh],
  );

  const performTeamDelete = useCallback(async () => {
    if (!teamDeleteTarget) return;
    if (teamImpactGuard) {
      const target = teamDeleteTarget;
      setTeamDeleteTarget(null);
      await openSkillImpact("team_asset", "delete", target);
      return;
    }
    try {
      await deleteTeamSkill(teamDeleteTarget.id);
      setTeamDeleteTarget(null);
      hideDrawer();
      await refreshTeam();
    } catch (e) {
      setTeamDeleteTarget(null);
      setError(presentError(e));
    }
  }, [openSkillImpact, presentError, teamDeleteTarget, teamImpactGuard, refreshTeam]);

  /* ── derivation: groups and filters (lib/skill-list, tech-design S2 §2) ── */
  const mineAll = useMemo(() => (data ? [...data.user_upload, ...data.user_generated] : []), [data]);
  const allGroups = useMemo(() => (data ? buildSkillGroups(data, teamSkills, me?.id ?? null) : []), [data, teamSkills, me?.id]);
  const shownGroups = useMemo(() => filterSkillGroups(allGroups, filters), [allGroups, filters]);

  const canManageTeam = useCallback(
    (s: TeamSkillPublic) => !!me && (s.created_by === me.id || me.is_team_admin),
    [me],
  );
  /* Whether team-skill body editable directly (drawer edit entry). Same backend
     team_skill_content_admin_required rule: submitted/approved broadcast surface editable by admins only;
     author uses “复制为我的 → edit → resubmit”; creator_only skips approval, author edits directly. */
  const canEditTeam = useCallback(
    (s: TeamSkillPublic) => {
      if (!canManageTeam(s)) return false;
      const broadcast = (s.visibility ?? "team_wide") === "team_wide";
      const governed = (s.approval ?? "approved") === "approved" || s.approval === "pending";
      return broadcast && governed ? !!me?.is_team_admin : true;
    },
    [canManageTeam, me],
  );

  // agent-feedback-loop FE batch C: adopted skill suggestion deep-links /skills/?skill=<id>&feedback_prefill=1.
  // Handoff peek/clear lives on this unconditionally mounted page (drawer conditional; see two composer-handoff incidents),
  // wait for team list and me before resolving: peek deletes mismatched target keys, never try with empty list.
  const feedbackDeepLinkRef = useRef(false);
  useEffect(() => {
    if (feedbackDeepLinkRef.current || typeof window === "undefined" || !me) return;
    const params = new URLSearchParams(window.location.search);
    const skillId = params.get("skill");
    if (!skillId) return;
    if (params.get("feedback_prefill") !== "1") {
      clearFeedbackPrefill();
      return;
    }
    const row = teamSkills.find((s) => s.id === skillId);
    if (!row) return;
    feedbackDeepLinkRef.current = true;
    const handoff = peekFeedbackPrefill(skillId);
    if (handoff?.prefill?.kind !== "team_skill_body") return;
    setDrawerTarget({ kind: "team", skill: row, canManage: Boolean(me.is_team_admin), canEdit: canEditTeam(row), prefill: handoff });
  }, [me, teamSkills, canEditTeam]);

  // `/skills/?skill=<ref>` opens that Skill's drawer (PRD FR15, FR21): notifications link here with a team Skill id,
  // scheduled bindings with a personal Skill's name, and opening a row writes its reference. A team id wins; then a
  // personal Skill by id or name; then a built-in by name. A new value (a link, Back or Forward) opens its Skill.
  const accessRequestsEnabled = accessRequestsEnabledFrom(me);
  const skillForParam = useMemo(
    () =>
      skillParam
        ? (mineAll.find((s) => s.id === skillParam || s.name === skillParam) ?? data?.builtin.find((s) => s.name === skillParam) ?? null)
        : null,
    [skillParam, mineAll, data],
  );
  useEffect(() => {
    if (!skillParam || !me || skillDeepLinkRef.current === skillParam) return;
    const row = teamSkills.find((s) => s.id === skillParam);
    if (row) {
      skillDeepLinkRef.current = skillParam;
      setDrawerTarget({ kind: "team", skill: row, canManage: canManageTeam(row), canEdit: canEditTeam(row) });
      return;
    }
    // A team id must not open a same-name personal Skill before the team list has answered.
    if (!teamLoaded || !skillForParam) return;
    skillDeepLinkRef.current = skillParam;
    setDrawerTarget({ kind: "skill", skill: skillForParam });
  }, [skillParam, me, teamSkills, teamLoaded, skillForParam, canManageTeam, canEditTeam]);
  const skillParamUnresolved =
    !!skillParam && teamLoaded && !!data && !teamSkills.some((s) => s.id === skillParam) && !skillForParam;
  // Without access requests there is nothing to ask for: say the reference was not found instead.
  const noAccessSkillId = accessRequestsEnabled && skillParamUnresolved ? skillParam : null;
  const missingSkillRef = !accessRequestsEnabled && skillParamUnresolved ? skillParam : null;
  const leaveSkillDeepLink = closeSkill;

  /* The same-name Team Skill the personal drawer's 团队状态 reads: the viewer's own first, as the list pairs them. */
  const drawerTeamRow =
    drawerTarget?.kind === "skill"
      ? (teamSkills.find((x) => x.name === drawerTarget.skill.name && x.created_by === me?.id) ??
        teamSkills.find((x) => x.name === drawerTarget.skill.name) ??
        null)
      : null;

  /* ─────────────────── list callbacks ─────────────────── */

  const openRow = (row: SkillListRow, tab?: SkillOpenTab) => {
    if (row.kind === "team") {
      showDrawer({ kind: "team", skill: row.skill, canManage: canManageTeam(row.skill), canEdit: canEditTeam(row.skill), ...(tab ? { initialTab: tab } : {}) });
    } else {
      showDrawer({ kind: "skill", skill: row.skill, ...(tab ? { initialTab: tab } : {}) });
    }
  };
  const toggleRow = (row: SkillListRow, enabled: boolean) => {
    if (row.kind === "team") void onTeamPerUserToggle(row.skill, enabled, row.key);
    else onToggle(row.skill, enabled, row.key);
  };
  const bulkGroup = (group: SkillListGroup, enabled: boolean) => {
    if (group.key === "shared") {
      void runSharedBulk(group.rows.flatMap((row) => (row.kind === "team" ? [row.skill] : [])), enabled);
      return;
    }
    void runBulk(group.key, group.rows.flatMap((row) => (row.kind === "skill" && !row.readOnly ? [row.skill] : [])), enabled);
  };
  const rowActions = (row: SkillListRow): RowAction[] => {
    if (row.kind === "skill") {
      if (row.skill.source_type === "builtin") return [];
      const skill = row.skill;
      return [{
        id: "delete",
        label: t("delete_title"),
        danger: true,
        onSelect: () => {
          if (data?.impact_guard_enabled) void openSkillImpact("personal", "delete", skill);
          else setDeleteTarget(skill);
        },
      }];
    }
    const skill = row.skill;
    if (!canManageTeam(skill)) return [];
    return [
      ...((skill.approval || "approved") === "approved" ? [{ id: "share", label: t("share_title"), onSelect: () => setShareTarget(skill) }] : []),
      {
        id: "delete",
        label: t("delete_title"),
        danger: true,
        onSelect: () => {
          if (teamImpactGuard) void openSkillImpact("team_asset", "delete", skill);
          else setTeamDeleteTarget(skill);
        },
      },
    ];
  };

  // Skill authoring is always on (its switch was removed in the 2026-09 rollout cleanup), so the page head offers
  // 新建技能 at once instead of waiting for the list to say so.
  const mobileMoreActions = [{ id: "create-skill", label: t("create.title"), onSelect: () => setCreateOpen(true) }];

  return (
    <>
      <div className={pageStyles.page}>
        {/* PageHeader (Header, Language & Paging Spec §2c, D6): primary Upload, secondary Create;
            phones put Upload in the top bar and Create in its ⋯. Team Skills are the 团队技能 tab below. */}
        <PageHeader
          title={t("title")}
          description={t("subtitle")}
          secondary={(
            <PageActionButton variant="secondary" icon={LucidePlus} onClick={() => setCreateOpen(true)}>
              {t("create.title")}
            </PageActionButton>
          )}
          primary={(
            <PageActionButton icon={LucideUpload} onClick={() => setUploadOpen(true)}>
              {t("upload_btn")}
            </PageActionButton>
          )}
        />
        <PageFrameMobileActions>
          <RowActionsMenu label={t("more_actions")} actions={mobileMoreActions} />
          <PageMobileAction label={t("upload_btn")} icon={LucideUpload} onClick={() => setUploadOpen(true)} />
        </PageFrameMobileActions>
        <SkillsPageTabs current="all" me={me} />

        <CapabilityRepairContext kind="skill" onDependency={applyDependencySearch} />

        {error ? (
          <ErrorNotice
            message={error.message}
            action={error.action}
            diagnostics={error.diagnostics}
            surface="settings"
            onAction={() => {
              void refresh();
              void refreshTeam();
            }}
            diagnosticsEnabled
          />
        ) : null}

        {loading ? (
          <LoadingSkeleton label={t("loading")} />
        ) : noAccessSkillId ? (
          <AccessRequestPanel
            kind="team_skill"
            resourceId={noAccessSkillId}
            onBack={leaveSkillDeepLink}
            onOpen={() => void refreshTeam()}
          />
        ) : data ? (
          <>
            {missingSkillRef ? (
              <Banner
                tone="warning"
                title={t("deep_link_missing_title")}
                actions={
                  <Button variant="secondary" size="sm" onClick={leaveSkillDeepLink}>
                    {t("deep_link_missing_back")}
                  </Button>
                }
                data-testid="skill-deep-link-missing"
              >
                {t("deep_link_missing_body", { ref: missingSkillRef })}
              </Banner>
            ) : null}
            <SkillsList
              groups={shownGroups}
              hasPersonalSkills={mineAll.length > 0}
              filters={filters}
              onFiltersChange={updateFilters}
              storage={data.storage}
              collapsed={collapsed}
              onCollapsedChange={(group, next) => setCollapsed((current) => ({ ...current, [group]: next }))}
              admin={Boolean(me?.is_team_admin)}
              busyRows={busyRows}
              bulkBusy={bulkBusy}
              flashName={flashName}
              bindRowSwitch={bindRowSwitch}
              onOpen={openRow}
              onToggle={toggleRow}
              onBulk={bulkGroup}
              rowActions={rowActions}
              onUpload={() => setUploadOpen(true)}
              onCreateInChat={() => navigateAway("/")}
            />
          </>
        ) : null}

        {/* ── overlays ── */}
        {createOpen ? (
          <SkillCreateModal presentError={presentError} onClose={() => setCreateOpen(false)} onCreated={(skill) => {
            void refresh();
            showDrawer({ kind: "skill", skill });
          }} />
        ) : null}
        <SkillUploadModal
          open={uploadOpen}
          onClose={() => setUploadOpen(false)}
          onUploaded={(skill) => {
            void refresh();
            setFlashName(skill.name);
            if (flashTimer.current) clearTimeout(flashTimer.current);
            flashTimer.current = setTimeout(() => setFlashName(null), 2200);
          }}
          // skill-import batch 3: receipt “去编辑” directly opens skill drawer (inventory status area there too).
          onEdit={(skill) => showDrawer({ kind: "skill", skill })}
        />

        {drawerTarget ? (
          <SkillDrawer
            target={drawerTarget}
            meId={me?.id ?? null}
            workflowCreatorEnabled={Boolean(me?.capabilities?.workflow_creator)}
            coachEnabled={Boolean(me?.capabilities?.feedback_loop)}
            teamRow={drawerTeamRow}
            onOpenTeamSkill={(row) => showDrawer({ kind: "team", skill: row, canManage: canManageTeam(row), canEdit: canEditTeam(row) })}
            onClose={hideDrawer}
            onToggle={(name, enabled) => {
              const all = [...(data?.builtin ?? []), ...mineAll];
              const s = all.find((x) => x.name === name);
              if (s) {
                if (!enabled && SKELETON_SLUGS.has(s.name)) {
                  setSkeletonConfirm(s);
                  return;
                }
                if (!enabled && data?.impact_guard_enabled) {
                  hideDrawer();
                  void openSkillImpact("personal", "disable", s);
                  return;
                }
                void (async () => {
                  if (!(await applyToggle(s.name, enabled))) return;
                  setDrawerTarget((cur) =>
                    cur && cur.kind === "skill"
                      ? { ...cur, skill: { ...cur.skill, enabled } }
                      : cur,
                  );
                })();
              }
            }}
            onTeamPerUserToggle={(s, enabled) => {
              void (async () => {
                if (!(await onTeamPerUserToggle(s, enabled))) return;
                setDrawerTarget((cur) =>
                  cur && cur.kind === "team"
                    ? { ...cur, skill: { ...cur.skill, my_enabled: enabled } }
                    : cur,
                );
              })();
            }}
            onTeamStateChanged={() => {
              void refreshTeam();
              void refresh();
            }}
            onNavigateAway={navigateAway}
            onEditInChat={(name) => {
              // “用对话修改” (PRD §3.8 decision 4: chat is editing): one-time sessionStorage handshake,
              // chat Workbench consumes on mount and prefills composer (see chat-workbench.tsx).
              try {
                sessionStorage.setItem(COMPOSER_PREFILL_KEY, t("drawer.edit_in_chat_prefill", { name }));
              } catch {
                /* Storage unavailable: navigate only. */
              }
              navigateAway("/");
            }}
            onDelete={(skill) => {
              if (data?.impact_guard_enabled) void openSkillImpact("personal", "delete", skill);
              else setDeleteTarget(skill);
            }}
          />
        ) : null}

        {skeletonConfirm ? (
          // 保留 stays the emphasized choice, so this is a Dialog with both buttons rather than a ConfirmDialog.
          <Dialog
            title={t("skeleton_confirm.title", { name: skillTitle(skeletonConfirm) })}
            onClose={() => setSkeletonConfirm(null)}
            footer={(
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    if (data?.impact_guard_enabled) {
                      void openSkillImpact("personal", "disable", skeletonConfirm);
                    } else {
                      void applyToggle(skeletonConfirm.name, false);
                    }
                    setSkeletonConfirm(null);
                  }}
                >
                  {t("skeleton_confirm.disable_anyway")}
                </Button>
                <Button variant="primary" size="sm" onClick={() => setSkeletonConfirm(null)}>
                  {t("skeleton_confirm.keep")}
                </Button>
              </>
            )}
          >
            <p>{t("skeleton_confirm.body")}</p>
          </Dialog>
        ) : null}

        {deleteTarget ? (
          <ConfirmDialog
            tone="danger"
            title={t("delete_confirm.title", { name: skillTitle(deleteTarget) })}
            description={t("delete_confirm.body")}
            confirmLabel={t("delete_confirm.confirm")}
            cancelLabel={t("cancel")}
            onCancel={() => setDeleteTarget(null)}
            onConfirm={() => {
              if (deleteTarget.id) void performDelete(deleteTarget.id);
            }}
          />
        ) : null}

        {teamDeleteTarget ? (
          <ConfirmDialog
            tone="danger"
            title={t("delete_confirm.title", { name: teamDeleteTarget.display_name || teamDeleteTarget.name })}
            description={t(
              teamSkillAudience(teamDeleteTarget) === "team_wide"
                ? "delete_confirm.team_wide_body"
                : teamSkillAudience(teamDeleteTarget) === "custom"
                  ? "delete_confirm.custom_body"
                  : "delete_confirm.private_body",
            )}
            confirmLabel={t("delete_confirm.confirm")}
            cancelLabel={t("cancel")}
            onCancel={() => setTeamDeleteTarget(null)}
            onConfirm={() => void performTeamDelete()}
          />
        ) : null}

        {pendingImpact ? (
          <ConfirmDialog
            tone="danger"
            busy={loading}
            title={t(`impact.${pendingImpact.action}_title`, {
              name: "display_name" in pendingImpact.skill
                ? pendingImpact.skill.display_name || pendingImpact.skill.name
                : skillTitle(pendingImpact.skill),
            })}
            description={(
              <div className={pageStyles.impact}>
                <span>{t(`impact.${pendingImpact.action}_lead`)}</span>
                <span className={pageStyles.impactFacts} aria-label={t("impact.scope_label")}>
                  <span>{t("impact.current_agents", { n: pendingImpact.impact.summary.current_agent_count })}</span>
                  <span>{t("impact.draft_agents", { n: pendingImpact.impact.summary.draft_agent_count })}</span>
                  <span>{t("impact.running_tasks", { n: pendingImpact.impact.summary.running_task_count })}</span>
                  <span>{t("impact.schedules", { n: pendingImpact.impact.summary.scheduled_binding_count })}</span>
                </span>
                <span>{t("impact.runtime_note")}</span>
                {pendingImpact.impact.required_follow_up.length ? <span>{t("impact.schedules_note")}</span> : null}
              </div>
            )}
            confirmLabel={t(`impact.${pendingImpact.action}_confirm`)}
            cancelLabel={t("cancel")}
            onCancel={() => setPendingImpact(null)}
            onConfirm={() => void confirmSkillImpact()}
          />
        ) : null}

        {bulkConfirmDialog}

        {shareTarget ? (
          <ShareDialog
            kind="team_skill"
            resourceId={shareTarget.id}
            label={shareTarget.display_name || shareTarget.name}
            teamWideLocked={!((shareTarget.approval || "approved") === "approved" && shareTarget.visibility === "team_wide")}
            downgradeLocked={!me?.is_team_admin}
            onClose={() => setShareTarget(null)}
            onChanged={() => {
              void refreshTeam();
            }}
          />
        ) : null}
      </div>
    </>
  );
}
