"use client";

/**
 * SkillDrawer — /skills right-side detail drawer (IA redesign, 2026-07-10).
 *
 * Replaces centered SkillPreviewModal. Visuals verbatim from Claude Design handoff:
 * header (title + switch + close; slug·source·version·size·creation time) → "使用的工具" chips
 * (⚠ declaration only, not enforced; never label as "允许") → reverse "被子代理使用" rows →
 * 4 tabs (Markdown description / trigger examples / files [every package file, click for nested content view] / evaluation).
 * Files in references/, scripts/ and evals/ are edited through .../files/{kind}/{f}; every other file of the package
 * (other folders, root files, hidden names) through .../package-files/{path}. A file that is not text is renamed or
 * deleted there, never edited.
 * Team-shared skills use the same tabs (GET /team-skills/{id}, files via .../files/{kind}/{f});
 * team data has no trigger_examples field, so that tab is naturally absent.
 * The shell is the shared Dialog drawer (a bottom sheet below 640 px); in Canvas (`hosted`) the same content renders
 * without a shell. Styles: skill-drawer.module.css (Skills page S4).
 */

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";

import {
  changeSkillFile,
  changeSkillPackageFile,
  putSkillPackageFile,
  type SkillFileChange,
  type SkillPackageFileChange,
  fetchSkillDetail,
  overrideSkillImport,
  fetchSkillFile,
  fetchSkillPackageFile,
  fetchSkillUsage,
  putSkillBody,
  putSkillFile,
  type SkillDetailDTO,
  type SkillFileContentDTO,
  type SkillPackageFileContentDTO,
  type SkillPackageFileInfo,
  type SkillSummaryDTO,
} from "@/lib/api";
import { ApiError } from "@/lib/api-client";
import type { ErrorPresentation } from "@/lib/error-presentation";
import { skillWorkflowErrorPresentation } from "@/lib/skill-workflow-error";
import {
  changeTeamSkillFile,
  copyTeamSkillToPersonal,
  getTeamSkill,
  getTeamSkillFile,
  getTeamSkillPackageFile,
  changeTeamSkillPackageFile,
  putTeamSkillPackageFile,
  getTeamSkillUsage,
  promoteSkill,
  putTeamSkillBody,
  putTeamSkillFile,
  withdrawTeamSkill,
  type TeamSkillDetail,
  type TeamSkillPublic,
} from "@/lib/workflow-solidify-api";
import { teamSkillOwnerName } from "@/lib/team-skill-owner";
import { deriveTeamSyncStatus, type TeamSyncStatus } from "@/lib/team-skill-approval";
import { useListDate } from "@/components/ui/list-time";
import { skillTitle } from "@/lib/skills-meta";
import { useAppRouter } from "@/lib/use-app-router";
import { formatByteSize, formatDateYMD, formatMegabytes } from "@/lib/format";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { SaveBar } from "@/components/ui/save-bar";
import { CanvasToolbarActions, canvasCloseGuardOptions } from "@/components/canvas/object";
import { registerSubagentDraftNavigationGuard } from "@/lib/canvas-navigation-guard";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Badge, StatusDot } from "@/components/ui/badge";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { RowActionsMenu, type RowAction } from "@/components/ui/row-actions-menu";
import { teamSkillAudienceLabel } from "@/lib/team-skill-list";
import { Tab as UiTab, TabList, Tabs } from "@/components/ui/tabs";
import { ResourceUsageDetails } from "@/components/settings/resource-usage";
import { FeedbackPrefillPanel } from "@/components/agents/feedback-prefill-panel";
import { ErrorNotice } from "@/components/error-notice";
import { SkillImportFindings, skillImportSummary } from "@/components/skill-import-findings";
import { SkillCoachDraftPanel } from "@/components/skill-coach-draft-panel";
import { requestSkillCoachDraft, type SkillCoachDraft } from "@/lib/skill-coach-api";
import { ArrowLeft, ChevronRight, FileCode, FileText, Trash } from "@/components/icons";
import { Markdown } from "@/lib/md";
import { clearFeedbackPrefill, type FeedbackPrefillHandoff } from "@/lib/feedback-candidates-api";
import type { ResourceUsageResponse } from "@/lib/resource-usage";
import { skillVerificationState } from "@/lib/skill-verification";
import type { CoachEditorPort, CoachEditorSnapshot } from "@/lib/coach-canvas-target";
import type { CoachResourceReference } from "@/lib/coach-resource-editors";
import { CharIconText } from "@/components/char-icon";

import styles from "./skill-drawer.module.css";

/* Drawer target: built-in/mine (skill name) or space-shared (team skill row). */
export type SkillDrawerTarget =
  | { kind: "skill"; skill: SkillSummaryDTO; initialTab?: "usage" }
  /** canEdit: may edit team skill content (manageable ∧ [not broadcast ∨ admin], calculated by parent from roles). */
  | {
      kind: "team";
      skill: TeamSkillPublic;
      canManage: boolean;
      canEdit: boolean;
      initialTab?: "usage";
      /** agent-feedback-loop FE batch C: skill-body draft handed off by inbox "采纳并预填" (passed after page-level peek). */
      prefill?: FeedbackPrefillHandoff | null;
    };

type Tab = "desc" | "usage" | "trig" | "files" | "evals";

export type SkillEditorPort = CoachEditorPort;

interface Props {
  hosted?: boolean;
  readOnly?: boolean;
  controllerRef?: React.RefObject<SkillEditorPort | null>;
  chatReference?: CoachResourceReference;
  onActivate?: () => void;
  target: SkillDrawerTarget;
  onClose: () => void;
  /** Built-in/mine: per-user enable/disable (parent updates after server confirmation). */
  onToggle?: (name: string, enabled: boolean) => void;
  /** Team-shared: per-user enable/disable (self only; team governance on workflows page). */
  onTeamPerUserToggle?: (s: TeamSkillPublic, enabled: boolean) => void;
  /** My skill: delete (parent confirmation dialog). */
  onDelete?: (skill: SkillSummaryDTO) => void;
  // ── skill-team-governance P3（PRD §3.6 B/D）──
  /** Current user ID (team status distinguishes same name owned by someone else). */
  meId?: string | null;
  /** Same-name team row (author sees approval/candidate details; absent → unsubmitted). */
  teamRow?: TeamSkillPublic | null;
  /** Callback after promote/withdraw/copy persists (parent refreshes personal + team lists). */
  onTeamStateChanged?: () => void;
  /** "用对话修改" CTA (parent prefills composer and navigates). */
  onEditInChat?: (name: string) => void;
  /** 打开团队版本: the parent opens the same-name Team Skill's drawer (Skills page FR16). */
  onOpenTeamSkill?: (row: TeamSkillPublic) => void;
  /** Host may dismiss modal before leaving settings; standalone pages default to app router. */
  onNavigateAway?: (href: string) => void;
  /** skill-import batch 4: /me feedback_loop capability — off hides "让教练改";
   * server gate also returns 404, using the same bit on both sides; rendering an unusable action falsely promises execution. */
  coachEnabled?: boolean;
  /**
   * 团队技能 tab (Skills page S3 FR13): the team switch, the row's team actions and the 团队信息 block, for owners and
   * administrators. Other pages leave it out and keep the per-user switch or the read-only state.
   */
  teamManage?: TeamManage;
  /** workflow_creator capability (/me capabilities) — off hides the entire team-status region
   * (review P2: otherwise flag-off shows an always-404 "提交到团队" button, violating zero behavior change). */
  workflowCreatorEnabled?: boolean;
}

export interface TeamManage {
  onToggleTeam: (enabled: boolean) => void;
  busy?: boolean;
  /** The row menu's team actions without 复制为我的技能, which the drawer's copy bar already offers; shown as the head's ⋯ menu. */
  actions: RowAction[];
}

function SkillErrorNotice({ error }: { error: ErrorPresentation }) {
  return <ErrorNotice message={error.message} diagnostics={error.diagnostics} surface="settings" diagnosticsEnabled />;
}

const EDITABLE_FILE_KINDS = ["references", "scripts", "evals"] as const;

/** A file view. `packageFile` files are addressed by their path from the Skill root and may have no previewable text. */
type FileView = SkillFileContentDTO & { packageFile?: boolean; unavailable?: SkillPackageFileContentDTO["unavailable"] };

function packageFileView(file: SkillPackageFileContentDTO): FileView {
  return { ...file, content: file.content ?? "", packageFile: true, unavailable: file.unavailable ?? null };
}

/**
 * Package files the three folder lists do not show (other folders, root files, hidden names), grouped by top-level
 * folder ("" for the package root, last). SKILL.md is the description tab, so it is not listed again.
 */
function packageFileGroups(
  packageFiles: SkillPackageFileInfo[],
  editable: Record<(typeof EDITABLE_FILE_KINDS)[number], { name: string }[]>,
): Map<string, { name: string; path: string; size: number }[]> {
  const shown = new Set(EDITABLE_FILE_KINDS.flatMap((kind) => editable[kind].map((file) => `${kind}/${file.name}`)));
  const groups = new Map<string, { name: string; path: string; size: number }[]>();
  for (const file of packageFiles) {
    if (file.path === "SKILL.md" || shown.has(file.path)) continue;
    const slash = file.path.indexOf("/");
    const folder = slash < 0 ? "" : file.path.slice(0, slash);
    const list = groups.get(folder) ?? [];
    list.push({ name: slash < 0 ? file.path : file.path.slice(slash + 1), path: file.path, size: file.size });
    groups.set(folder, list);
  }
  const folders = [...groups.keys()].filter((folder) => folder).sort();
  return new Map([...folders, ...(groups.has("") ? [""] : [])].map((folder) => [folder, groups.get(folder) ?? []]));
}

export function SkillDrawer(props: Props) {
  const { target, meId } = props;
  const key = JSON.stringify([meId, target.kind, target.skill.id, target.skill.name,
    target.kind === "skill" ? target.skill.source_type : null]);
  return <SkillDrawerInstance key={key} {...props} />;
}

function SkillDrawerInstance({
  target,
  hosted = false,
  readOnly = false,
  controllerRef,
  chatReference,
  onActivate,
  onClose,
  onToggle,
  onTeamPerUserToggle,
  onDelete,
  meId,
  teamRow,
  onTeamStateChanged,
  onEditInChat,
  onOpenTeamSkill,
  onNavigateAway,
  coachEnabled,
  workflowCreatorEnabled,
  teamManage,
}: Props) {
  const listDate = useListDate();
  const originalChatReference = useRef(chatReference);
  const captureEditor = useRef<() => CoachEditorSnapshot | null>(() => null);
  const tabIdentity = useId();
  const tabsId = hosted ? `skill-editor-${tabIdentity}` : "skill-drawer";
  const mounted = useRef(true);
  const pendingActions = useRef(false);
  const approvedGeneration = useRef<number | null>(null);
  const savingRef = useRef(false);
  const leaveIntent = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; leaveIntent.current += 1; };
  }, []);
  const t = useTranslations("skills_page");
  const tObject = useTranslations("canvas_object");
  const ti = useTranslations("skill_import");
  const tc = useTranslations("skill_coach");
  const locale = useLocale();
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
  const router = useAppRouter();
  const [tab, setTab] = useState<Tab>("desc");
  /** Hosted (D10): the frontmatter kept aside while only the instructions are edited; re-attached on save. */
  const hostedFront = useRef<string | null>(null);
  const [detail, setDetail] = useState<SkillDetailDTO | null>(null);
  const [teamDetail, setTeamDetail] = useState<TeamSkillDetail | null>(null);
  const [err, setErr] = useState<ErrorPresentation | null>(null);
  const [fileView, setFileView] = useState<FileView | null>(null);
  const [fileErr, setFileErr] = useState<ErrorPresentation | null>(null);
  const [evalsContent, setEvalsContent] = useState<string | null>(null);
  const [evalsErr, setEvalsErr] = useState<ErrorPresentation | null>(null);
  const [usage, setUsage] = useState<ResourceUsageResponse | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageErr, setUsageErr] = useState<string | null>(null);
  // Editing state (see Direct Editing in Settings below).
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const editing = editingPath !== null;
  const [initialDraft, setInitialDraft] = useState("");
  const [editRevision, setEditRevision] = useState<string | undefined>();
  const fileRequest = useRef(0);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<ErrorPresentation | null>(null);
  const [savedAt, setSavedAt] = useState(0);
  const [creating, setCreating] = useState(false);
  // "other": a path from the Skill root, in any other folder or at the root.
  const [newKind, setNewKind] = useState<SkillFileChange["kind"] | "other">("references");
  const [newFilename, setNewFilename] = useState("");
  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const editState = { editingPath, initialDraft, draft, creating, renameTarget, newKind, newFilename, editRevision };
  const latestEdit = useRef(editState);
  const editGeneration = useRef(0);
  if ((Object.keys(editState) as Array<keyof typeof editState>).some((key) => latestEdit.current[key] !== editState[key])) {
    editGeneration.current += 1;
    latestEdit.current = editState;
  }

  const isTeam = target.kind === "team";
  const skillName = target.skill.name;
  const loadPersonalDetail = useCallback(async () => {
    const value = await fetchSkillDetail(skillName);
    if (hosted && target.kind === "skill" && target.skill.id && value.id !== target.skill.id)
      throw new Error("The original Skill is no longer available");
    return value;
  }, [skillName, hosted, target.kind, target.skill.id]);

  const teamId = target.kind === "team" ? target.skill.id : "";
  const usageAvailable = target.skill.usage_summary !== undefined;
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const leaveEditor = useCallback(
    async (action: () => void, preserveBuffer = false) => {
      const intent = ++leaveIntent.current;
      const generation = editGeneration.current;
      if (!mounted.current || savingRef.current || pendingActions.current) return false;
      if ((editing && draft !== initialDraft) || creating || renameTarget !== null) {
        const ok = await confirm(hosted
          ? canvasCloseGuardOptions(tObject, target.skill.name)
          : {
            title: t("drawer.discard_title"),
            description: t("drawer.discard_confirm"),
            confirmLabel: t("drawer.discard_action"),
            cancelLabel: t("drawer.discard_keep"),
          });
        if (!ok) return false;
      }
      if (!mounted.current || savingRef.current || pendingActions.current || leaveIntent.current !== intent || editGeneration.current !== generation) return false;
      approvedGeneration.current = generation;
      // Another editor can still cancel whole-page navigation. Keep this input
      // until actual disposal; local close and tab changes may reset it now.
      if (preserveBuffer) return true;
      fileRequest.current += 1;
      setEditingPath(null);
      if (creating) setFileView(null);
      setCreating(false);
      setRenameTarget(null);
      setSaveErr(null);
      setSavedAt(0);
      action();
      return true;
    },
    [editing, draft, initialDraft, creating, renameTarget, t, tObject, hosted, target.skill.name, confirm],
  );
  const close = useCallback(() => void leaveEditor(onClose), [leaveEditor, onClose]);
  const host = useRef({ leaveEditor, close, onActivate });
  host.current = { leaveEditor, close, onActivate };
  useEffect(() => {
    if (!hosted) return;
    const port: SkillEditorPort = { requestClose: (afterClose) => afterClose ? void host.current.leaveEditor(afterClose) : host.current.close(), capture: () => captureEditor.current() };
    if (controllerRef) controllerRef.current = port;
    const hasUnsaved = () => {
        const edit = latestEdit.current;
        return savingRef.current || pendingActions.current || (approvedGeneration.current !== editGeneration.current
          && (edit.creating || edit.renameTarget !== null || edit.editingPath !== null && edit.draft !== edit.initialDraft));
    };
    const unregister = registerSubagentDraftNavigationGuard({
      hasUnsaved,
      confirmLeave: async () => {
        if (!hasUnsaved()) return true;
        host.current.onActivate?.();
        return host.current.leaveEditor(() => {}, true);
      },
      cancelLeave: () => { leaveIntent.current += 1; approvedGeneration.current = null; },
    });
    return () => { unregister(); if (controllerRef?.current === port) controllerRef.current = null; };
  }, [hosted, controllerRef]);

  useEffect(() => {
    if (!saving && !creating && renameTarget === null && (!editing || draft === initialDraft)) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [editing, draft, initialDraft, creating, renameTarget, saving]);

  const loadUsage = useCallback(async () => {
    setUsageLoading(true);
    setUsageErr(null);
    try {
      setUsage(await (isTeam ? getTeamSkillUsage(teamId) : fetchSkillUsage(skillName)));
    } catch (error) {
      setUsageErr(presentError(error).message);
    } finally {
      setUsageLoading(false);
    }
  }, [isTeam, presentError, skillName, teamId]);

  // ── skill-team-governance P3: team status (personal skills) / Copy to Mine (team skills) ──
  const [teamBusy, setTeamBusy] = useState(false);
  const [teamErr, setTeamErr] = useState<ErrorPresentation | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "confirm" | "done">("idle");
  const runTeamAction = useCallback(
    async (fn: () => Promise<unknown>) => {
      setTeamBusy(true);
      setTeamErr(null);
      try {
        await fn();
        onTeamStateChanged?.();
      } catch (e) {
        setTeamErr(presentError(e));
        if (e instanceof ApiError && e.code === "skill_promote_content_stale") {
          // The saved Skill changed elsewhere (chat, Coach, another tab). Reload it so the next submit sends the
          // current content instead of repeating the stale snapshot the error asks the user to refresh.
          try {
            setDetail(await loadPersonalDetail());
            onTeamStateChanged?.();
          } catch {
            // Keep the original error; the drawer's normal load path reports read failures.
          }
        }
      } finally {
        setTeamBusy(false);
      }
    },
    [onTeamStateChanged, presentError, loadPersonalDetail],
  );
  const doCopy = useCallback(
    async (overwrite: boolean) => {
      setTeamBusy(true);
      setTeamErr(null);
      try {
        await copyTeamSkillToPersonal(teamId, overwrite);
        setCopyState("done");
        onTeamStateChanged?.();
      } catch (e) {
        if (e instanceof ApiError && e.code === "E_SKILL_NAME_EXISTS") {
          setCopyState("confirm"); // Same-name personal skill exists → overwrite confirmation (PRD §3.4).
        } else {
          setTeamErr(presentError(e));
        }
      } finally {
        setTeamBusy(false);
      }
    },
    [teamId, onTeamStateChanged, presentError],
  );

  // Depend on skill identity key, not target reference: parent toggle replaces the target object
  // to synchronize switch state, but the same skill must not refetch details / reset tabs.
  useEffect(() => {
    let cancelled = false;
    fileRequest.current += 1;
    setDetail(null);
    setTeamDetail(null);
    setErr(null);
    setTab(target.initialTab === "usage" && usageAvailable ? "usage" : "desc");
    setFileView(null);
    setEvalsContent(null);
    setEvalsErr(null);
    setUsage(null);
    setUsageErr(null);
    setUsageLoading(usageAvailable);
    setEditingPath(null);
    setSaveErr(null);
    setSavedAt(0);
    // Coach state likewise: when reusing the drawer for another skill, discard edits based on the previous skill's body.
    setCoachDraft(null);
    setCoachErr(null);
    // Team-status / copy-flow state also resets by skill identity (review P3: future skill switches without unmounting
    // must not leak the previous skill's copy-confirm / error copy).
    setTeamBusy(false);
    setTeamErr(null);
    setCopyState("idle");
    (async () => {
      try {
        if (!isTeam) {
          const d = await loadPersonalDetail();
          if (!cancelled) setDetail(d);
        } else {
          const d = await getTeamSkill(teamId);
          if (!cancelled) setTeamDetail(d);
        }
      } catch (e) {
        if (!cancelled) {
          setErr(presentError(e));
        }
      }
    })();
    if (usageAvailable) void loadUsage();
    return () => {
      cancelled = true;
      fileRequest.current += 1;
    };
  }, [isTeam, skillName, teamId, presentError, target.initialTab, usageAvailable, loadUsage, loadPersonalDetail]);

  // Personal files use skill name; team files use row ID. Both return SkillFileContentDTO.
  const loadFile = useCallback(
    (kind: "references" | "scripts" | "evals", filename: string) =>
      isTeam ? getTeamSkillFile(teamId, kind, filename) : fetchSkillFile(skillName, kind, filename),
    [isTeam, teamId, skillName],
  );

  const openFile = useCallback(
    async (kind: "references" | "scripts" | "evals", filename: string) => {
      const requestId = ++fileRequest.current;
      setFileErr(null);
      setEditingPath(null);
      setSaveErr(null);
      setSavedAt(0);
      try {
        const file = await loadFile(kind, filename);
        if (requestId === fileRequest.current) setFileView(file);
      } catch (e) {
        if (requestId === fileRequest.current) setFileErr(presentError(e));
      }
    },
    [loadFile, presentError],
  );

  // A file outside the three folder lists, addressed by its path from the Skill root.
  const openPackageFile = useCallback(
    async (path: string) => {
      const requestId = ++fileRequest.current;
      setFileErr(null);
      setEditingPath(null);
      setSaveErr(null);
      setSavedAt(0);
      try {
        const file: SkillPackageFileContentDTO = isTeam ? await getTeamSkillPackageFile(teamId, path) : await fetchSkillPackageFile(skillName, path);
        if (requestId === fileRequest.current) setFileView(packageFileView(file));
      } catch (e) {
        if (requestId === fileRequest.current) setFileErr(presentError(e));
      }
    },
    [isTeam, teamId, skillName, presentError],
  );

  const hasEvals = (isTeam ? teamDetail?.has_evals : detail?.has_evals) ?? false;
  useEffect(() => {
    if (tab !== "evals" || evalsContent !== null || !hasEvals) return;
    let cancelled = false;
    setEvalsErr(null);
    (async () => {
      try {
        const f = await loadFile("evals", "evals.json");
        if (!cancelled) setEvalsContent(f.content);
      } catch (e) {
        if (!cancelled) {
          setEvalsErr(presentError(e));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tab, evalsContent, hasEvals, loadFile, presentError]);

  /* ── Editing (settings and Agent saves share target-write permissions; draft always bound to file path) ──
     Parent determines editability and passes target: personal=not built-in; team=manageable ∧ (not broadcast ∨ admin),
     same rule as backend team_skill_content_admin_required. FE controls entry visibility; server enforces the gate. */
  const canEdit = !readOnly && (target.kind === "skill" ? target.skill.source_type !== "builtin" : target.canEdit);
  const detailRevision = (isTeam ? teamDetail : detail)?.content_sha256 ?? undefined;
  const beginEdit = useCallback((path: string, initial: string, revision?: string) => {
    setEditRevision(revision);
    setInitialDraft(initial);
    setDraft(initial);
    setSaveErr(null);
    setEditingPath(path);
  }, []);
  /* ── skill-import batch 3: pending import status (personal skills) ──
     Red=ineffective (excluded from chat catalog and Agent selection). Two paths: Edit (save hook reruns inventory),
     Enable Anyway (overridden, knowingly using red results). Add "让教练改" after B-track personal-skill endpoints ship. */
  const [overriding, setOverriding] = useState(false);
  // Batch 4: coach edits. No draft object persisted; compare response on this page, apply into editor draft, save through existing body API.
  const [coachDraft, setCoachDraft] = useState<SkillCoachDraft | null>(null);
  const [coachBusy, setCoachBusy] = useState(false);
  // Separate error state: this status-region action renders errors below its button. Reusing saveErr moves them past the full manifest / tab bar,
  // leaving users with '按钮闪了一下，没事发生' (review P2-7).
  const [coachErr, setCoachErr] = useState<ErrorPresentation | null>(null);
  pendingActions.current = teamBusy || overriding || coachBusy;
  captureEditor.current = () => {
    const reference = originalChatReference.current;
    const value = isTeam ? teamDetail : detail;
    if (!mounted.current || !reference || reference.kind !== "skill" || !reference.source_kind || !value) return null;
    const revision = editing ? editRevision : fileView?.content_sha256 ?? value.content_sha256;
    if (reference.source_kind !== "builtin" && !revision) return null;
    return { target: { kind: "skill", id: reference.id, source_kind: reference.source_kind,
      revision: reference.source_kind === "builtin" ? reference.revision : `sha256:${revision}` },
      dirty: creating || renameTarget !== null || editing && draft !== initialDraft,
      pending_write: savingRef.current || pendingActions.current };
  };
  const askCoach = useCallback(async () => {
    setCoachBusy(true);
    setCoachErr(null);
    try {
      setCoachDraft(await requestSkillCoachDraft(skillName));
    } catch (e) {
      // 429 / 409 / 404 mean different things: return tomorrow, configure models, or this path is currently unavailable.
      // Calling all of them "稍后重试" would consume the remaining daily limit waiting for recovery that never comes.
      if (e instanceof ApiError && (e.status === 429 || e.status === 409 || e.status === 404)) {
        setCoachErr({ message: e.status === 429 ? tc("throttled") : e.status === 409 ? tc("unavailable") : tc("gone") });
        if (e.status === 404) {
          // It may no longer be editable; refetch instead of retaining an unusable button.
          try {
            setDetail(await fetchSkillDetail(skillName));
          } catch {
            /* Keep current state if refetch fails. */
          }
        }
      } else {
        setCoachErr(presentError(e));
      }
    } finally {
      setCoachBusy(false);
    }
  }, [skillName, tc, presentError]);
  const importStatus = isTeam ? null : (detail?.import_status ?? target.skill.import_status ?? null);
  const doOverride = useCallback(async () => {
    const ok = await confirm({
      title: ti("override_confirm_title"),
      description: ti("override_confirm"),
      confirmLabel: ti("override"),
    });
    if (!ok) return;
    setOverriding(true);
    try {
      await overrideSkillImport(skillName);
      setDetail(await fetchSkillDetail(skillName));
      onTeamStateChanged?.(); // Parent refreshes the list so badges follow changes.
    } catch (e) {
      setSaveErr(presentError(e));
      // 409 means server no longer considers it pending (changed elsewhere). Without refetch, this region retains a button
      // that always returns 409 (review P2-3).
      if (e instanceof ApiError && e.status === 409) {
        try {
          setDetail(await fetchSkillDetail(skillName));
          // Successful refetch changes this region's message; retaining '无需仍然启用' above contradicts it (re-review P2-6).
          setSaveErr(null);
          onTeamStateChanged?.();
        } catch {
          /* Keep current state if refetch fails; error is already visible. */
        }
      }
    } finally {
      setOverriding(false);
    }
  }, [skillName, ti, onTeamStateChanged, presentError, confirm]);
  // Prefill enters editor draft only (initialDraft remains current body ⇒ immediately dirty); save retains putTeamSkillBody's original gate.
  const [feedbackPrefill, setFeedbackPrefill] = useState<FeedbackPrefillHandoff | null>(null);
  const targetPrefill = target.kind === "team" ? (target.prefill ?? null) : null;
  useEffect(() => {
    // Follow target: reusing the drawer for another skill must discard the old handoff.
    // Dependency is object identity: parent target updates must keep prefill reference stable (spread cur in functional update),
    // otherwise applied/discarded handoffs reappear in the panel.
    setFeedbackPrefill(targetPrefill);
  }, [targetPrefill, isTeam, teamId, skillName]);
  const applyFeedbackPrefill = useCallback((edited: string, current: string) => {
    setEditRevision(current === (isTeam ? teamDetail : detail)?.body_raw ? detailRevision : undefined);
    setInitialDraft(current);
    setDraft(edited);
    setSaveErr(null);
    setEditingPath("SKILL.md");
    setFeedbackPrefill(null);
    clearFeedbackPrefill();
  }, [detail, detailRevision, isTeam, teamDetail]);
  const cancelEdit = useCallback(() => {
    void leaveEditor(() => {});
  }, [leaveEditor]);
  const runSave = useCallback(
    async (save: () => Promise<SkillFileContentDTO>, apply: (saved: SkillFileContentDTO) => void | Promise<void>) => {
      if (!mounted.current || savingRef.current || readOnly) return;
      savingRef.current = true;
      setSaving(true);
      setSaveErr(null);
      try {
        const saved = await save();
        if (!mounted.current) return;
        await apply(saved);
        if (!mounted.current) return;
        setEditingPath(null);
        setCreating(false);
        setRenameTarget(null);
        setSavedAt(Date.now());
        onTeamStateChanged?.(); // Body changes update description / size; parent must refetch list.
      } catch (e) {
        // Preserve the buffer and baseline; an interrupted write or readback may follow a successful save.
        if (mounted.current) setSaveErr(presentError(e));
      } finally {
        savingRef.current = false;
        if (mounted.current) setSaving(false);
      }
    },
    [onTeamStateChanged, presentError, readOnly],
  );
  const changeFile = useCallback(
    (change: SkillFileChange) => (isTeam ? changeTeamSkillFile(teamId, change) : changeSkillFile(skillName, { ...change, ...(target.skill.id ? { expected_instance_id: target.skill.id } : {}) })),
    [isTeam, teamId, skillName, target.skill.id],
  );
  const changePackageFile = useCallback(
    async (change: SkillPackageFileChange) =>
      packageFileView(
        isTeam
          ? await changeTeamSkillPackageFile(teamId, change)
          : await changeSkillPackageFile(skillName, { ...change, ...(target.skill.id ? { expected_instance_id: target.skill.id } : {}) }),
      ),
    [isTeam, teamId, skillName, target.skill.id],
  );
  const refreshDetail = useCallback(async () => {
    if (isTeam) setTeamDetail(await getTeamSkill(teamId));
    else setDetail(await loadPersonalDetail());
    setEvalsContent(null);
  }, [isTeam, teamId, skillName, loadPersonalDetail]);
  const manageFile = async (operation: "rename" | "delete") => {
    if (!fileView) return;
    if (!fileView.content_sha256) {
      setSaveErr({ message: t("drawer.version_unavailable") });
      return;
    }
    if (operation === "delete") {
      const ok = await confirm({
        title: t("drawer.delete_file_title", { path: fileView.path }),
        description: t("drawer.delete_file_confirm"),
        confirmLabel: t("drawer.delete_file"),
      });
      if (!ok) return;
    }
    const [kind, ...parts] = fileView.path.split("/");
    void runSave(
      () =>
        fileView.packageFile
          ? changePackageFile({
              operation,
              path: fileView.path,
              target: renameTarget ?? undefined,
              expected_content_sha256: fileView.content_sha256 ?? undefined,
            })
          : changeFile({
              operation,
              kind: kind as SkillFileChange["kind"],
              filename: parts.join("/"),
              target: renameTarget ?? undefined,
              expected_content_sha256: fileView.content_sha256 ?? undefined,
            }),
      async (saved) => {
        setFileView(operation === "delete" ? null : saved);
        await refreshDetail();
      },
    );
  };
  const saveFile = useCallback(() => {
    if (!editingPath || editingPath === "SKILL.md") return;
    if (!editRevision) {
      setSaveErr({ message: t("drawer.version_unavailable") });
      return;
    }
    const slash = editingPath.indexOf("/");
    const kind = editingPath.slice(0, slash) as "references" | "scripts" | "evals";
    const filename = editingPath.slice(slash + 1);
    if (fileView?.packageFile) {
      return runSave(
        async () =>
          creating
            ? changePackageFile({ operation: "create", path: editingPath, content: draft, expected_content_sha256: editRevision })
            : packageFileView(
                isTeam
                  ? await putTeamSkillPackageFile(teamId, editingPath, draft, editRevision)
                  : await putSkillPackageFile(skillName, editingPath, draft, editRevision, ...(target.skill.id ? [target.skill.id] : [])),
              ),
        async (saved) => {
          setFileView(saved);
          await refreshDetail();
        },
      );
    }
    return runSave(
      () =>
        creating
          ? changeFile({ operation: "create", kind, filename, content: draft, expected_content_sha256: editRevision })
          : isTeam
            ? putTeamSkillFile(teamId, kind, filename, draft, editRevision)
            : putSkillFile(skillName, kind, filename, draft, editRevision, ...(target.skill.id ? [target.skill.id] : [])),
      async (saved) => {
        setFileView(saved);
        if (isTeam) setTeamDetail(await getTeamSkill(teamId));
        else setDetail(await loadPersonalDetail());
        if (kind === "evals" && filename === "evals.json") setEvalsContent(saved.content);
      },
    );
  }, [editingPath, isTeam, teamId, skillName, draft, runSave, creating, changeFile, changePackageFile, refreshDetail, fileView, editRevision, t, target.skill.id, loadPersonalDetail]);
  const saveBody = useCallback(
    () => {
      if (!editRevision) {
        setSaveErr({ message: t("drawer.version_unavailable") });
        return;
      }
      return editingPath === "SKILL.md"
        ? runSave(
            () => {
              // Hosted editing holds the instructions only; a full manifest (e.g. a Coach draft) is saved as is.
              const content = hosted && hostedFront.current && !draft.startsWith("---") ? hostedFront.current + draft : draft;
              return isTeam ? putTeamSkillBody(teamId, content, editRevision) : putSkillBody(skillName, content, editRevision, ...(target.skill.id ? [target.skill.id] : []));
            },
            // Body changes affect displayed body / description / size / fingerprint; refetch details instead of assembling fields locally.
            async () => {
              if (isTeam) setTeamDetail(await getTeamSkill(teamId));
              else setDetail(await loadPersonalDetail());
            },
          )
        : undefined;
    },
    [editingPath, isTeam, teamId, skillName, draft, runSave, editRevision, t, target.skill.id, loadPersonalDetail, hosted],
  );

  const editBar = (onSave: () => void) => hosted ? (
    <>
      <SaveBar
        dirty={creating || renameTarget !== null || draft !== initialDraft}
        saving={saving}
        failed={saveErr !== null}
        saveDisabled={readOnly}
        guard={false}
        onSave={onSave}
        onDiscard={cancelEdit}
      />
      {saveErr ? <SkillErrorNotice error={saveErr} /> : null}
    </>
  ) : (
    <div className={styles.actions}>
      <Button variant="secondary" size="sm" disabled={saving || readOnly} onClick={onSave}>
        {saving ? t("drawer.saving") : t("drawer.save")}
      </Button>
      <Button variant="ghost" size="sm" disabled={saving} onClick={cancelEdit}>
        {t("cancel")}
      </Button>
      {saveErr ? <SkillErrorNotice error={saveErr} /> : null}
    </div>
  );

  /* ── Header data ── */
  const title = target.kind === "skill" ? skillTitle(detail ?? target.skill) : (teamDetail ?? target.skill).display_name || target.skill.name;
  const enabled = target.kind === "skill" ? target.skill.enabled : target.skill.status === "enabled";
  const sizeBytes = (isTeam ? teamDetail?.size_bytes : detail?.size_bytes) ?? target.skill.size_bytes;
  const createdAt = target.kind === "skill" ? target.skill.created_at : (target.skill.created_at ?? null);
  const sourceLabel = target.kind === "team" ? t("source.team") : t(`source.${target.skill.source_type}` as Parameters<typeof t>[0]);
  const deletable = target.kind === "skill" && target.skill.source_type !== "builtin" && !!onDelete;

  /* Both sources share detail UI (design brief §4.5 drawer is generic; team's previous description-only tab
     resulted from backend omitting bundle files, not a design tradeoff). Team data has no trigger_examples field. */
  const loaded = isTeam ? teamDetail !== null : detail !== null;
  const bodyMd = (isTeam ? teamDetail?.body_md : detail?.body_md) ?? "";
  /* Editor draft must be **complete SKILL.md** (including frontmatter); body_md is display text with frontmatter stripped,
     so saving it produces a manifest without name/description and server rejects (reproduced on real 116).
     Legacy backends without body_raw fall back to body_md: prefer readable validation errors to silent corruption. */
  const bodyRaw = (isTeam ? teamDetail?.body_raw : detail?.body_raw) || bodyMd;
  const references = (isTeam ? teamDetail?.references : detail?.references) ?? [];
  const scriptFiles = (isTeam ? teamDetail?.scripts : detail?.scripts) ?? [];
  const evalsCount = (isTeam ? teamDetail?.evals_count : detail?.evals_count) ?? 0;
  // D10 · hosted in Canvas the Skill is directly editable: the body opens in the editor and the shared
  // save bar appears once it changes (no separate “Edit → Save / Cancel” step).
  // Users edit the instructions only; the manifest header (name, description) is never shown or exposed.
  useEffect(() => {
    if (!hosted || !canEdit || !loaded || editing || fileView || tab !== "desc" || coachDraft || feedbackPrefill) return;
    const { front, body: instructions } = splitSkillManifest(bodyRaw);
    hostedFront.current = front;
    beginEdit("SKILL.md", instructions, detailRevision);
  }, [hosted, canEdit, loaded, editing, fileView, tab, coachDraft, feedbackPrefill, bodyRaw, detailRevision, beginEdit]);
  const triggerExamples = (isTeam ? undefined : detail?.trigger_examples) ?? [];
  const authoringEnabled = canEdit && !!(isTeam ? teamDetail?.authoring_enabled : detail?.authoring_enabled);
  const evalFiles = (isTeam ? teamDetail?.eval_files : detail?.eval_files) ?? [];
  const packageFiles = (isTeam ? teamDetail?.package_files : detail?.package_files) ?? [];
  const otherGroups = packageFileGroups(packageFiles, { references, scripts: scriptFiles, evals: evalFiles });
  const otherCount = [...otherGroups.values()].reduce((sum, files) => sum + files.length, 0);
  const fileCount = references.length + scriptFiles.length + evalFiles.length + otherCount;
  const tabs: { id: Tab; label: string }[] = [];
  if (loaded) {
    tabs.push({ id: "desc", label: t("drawer.tab_desc") });
    if (usageAvailable && !hosted) tabs.push({ id: "usage", label: t("drawer.tab_usage") });
    // Hosted in Canvas the segments are fixed (D10): instructions / trigger examples / files / evaluations.
    if (triggerExamples.length || hosted) tabs.push({ id: "trig", label: t("drawer.tab_trig") });
    if (fileCount > 0 || authoringEnabled || hosted)
      tabs.push({
        id: "files",
        label: t("drawer.tab_files", { count: fileCount }),
      });
    if (hasEvals || hosted) tabs.push({ id: "evals", label: t("drawer.tab_evals") });
  }

  /* One folder of the Files tab: its folder-list files, then the files addressed by path. The package root is "". */
  const fileSection = (folder: string, listed: { name: string; size: number }[], open: (name: string) => void, Icon: typeof FileText) => {
    const others = otherGroups.get(folder) ?? [];
    if (!listed.length && !others.length) return null;
    const row = (key: string, name: string, size: number, onClick: () => void, RowIcon: typeof FileText) => (
      <button key={key} type="button" className={styles.fileRow} onClick={onClick}>
        <span className={styles.fileIcon} aria-hidden>
          <RowIcon size={15} />
        </span>
        <span className={styles.fileName}>{name}</span>
        <span className={styles.fileSize}>{formatByteSize(size)}</span>
        <span className={styles.fileIcon} aria-hidden>
          <ChevronRight size={14} />
        </span>
      </button>
    );
    return (
      <div className={styles.fileSection} key={`files-${folder}`}>
        <div className={styles.fileSectionLabel}>
          {folder || t("drawer.group_root")} · {listed.length + others.length}
        </div>
        <div className={styles.fileList}>
          {listed.map((f) => row(`list-${f.name}`, f.name, f.size, () => open(f.name), Icon))}
          {others.map((f) => row(`path-${f.path}`, f.name, f.size, () => void openPackageFile(f.path), f.path.endsWith(".py") ? FileCode : FileText))}
        </div>
      </div>
    );
  };

  /* ── Switch region (same semantics as inline) ── */
  let headSwitch: ReactNode = null;
  if (target.kind === "skill" && onToggle) {
    headSwitch = (
      <Switch
        checked={enabled}
        aria-label={t("toggle_aria", { name: title })}
        title={t("scope_user_tooltip")}
        onCheckedChange={(next) => onToggle(target.skill.name, next)}
      />
    );
  } else if (target.kind === "team" && (target.skill.approval || "approved") === "approved" && teamManage) {
    // 团队技能 tab: the team switch, as on the row (Skills page S3 FR13).
    headSwitch = (
      <Switch
        checked={enabled}
        busy={teamManage.busy}
        aria-label={t("team.switch_aria", { name: title })}
        title={t("team.switch_tooltip")}
        onCheckedChange={(next) => teamManage.onToggleTeam(next)}
      />
    );
  } else if (target.kind === "team" && (target.skill.approval || "approved") === "approved" && onTeamPerUserToggle) {
    // Per-user switch (self only); team enable/disable in the 团队技能 tab /skills/team/ (admin governance).
    const perUserOn = target.skill.my_enabled !== false;
    headSwitch = (
      <Switch
        checked={perUserOn}
        aria-label={t("toggle_aria", { name: title })}
        title={t("scope_user_tooltip")}
        onCheckedChange={(next) => onTeamPerUserToggle(target.skill, next)}
      />
    );
  } else if (target.kind === "team") {
    // Read-only state for someone who cannot switch it here: approval first, then the team state.
    const appr = target.skill.approval || "approved";
    const [tone, label] =
      appr === "pending"
        ? (["warning", t("team_status.pending")] as const)
        : appr !== "approved"
          ? (["danger", t("team_status.rejected")] as const)
          : enabled
            ? (["positive", t("shared_ro_on")] as const)
            : (["neutral", t("shared_ro_off")] as const);
    headSwitch = (
      <span className={styles.readState} data-state={tone}>
        <StatusDot tone={tone} />
        {label}
      </span>
    );
  }

  /* ── Team status (PRD §3.6 B): personal skill submit/withdraw/resubmit lifecycle (not rendered with flag off) ── */
  const isMineSource = target.kind === "skill" && target.skill.source_type !== "builtin";
  const sync: TeamSyncStatus | null = isMineSource && workflowCreatorEnabled ? deriveTeamSyncStatus(teamRow, detail?.content_sha256, meId) : null;
  let teamStateBlock: ReactNode = null;
  // "用对话修改" CTA uses no backend (decision 4), retained with flag off; team status/submit require flag on (nonempty sync).
  if (isMineSource && (sync || onEditInChat)) {
    const stateLabel = sync ? t(`team_status.${sync.state}` as Parameters<typeof t>[0]) : "";
    // Which copy this person's chats read (FR16): a personal Skill always hides the same-name Team Skill for its owner.
    const state = sync?.state;
    const whichCopy =
      state === "synced"
        ? t("team_status.which_copy.synced")
        : state === "behind"
          ? t("team_status.which_copy.behind", { action: t("team_status.action_update") })
          : state === "pending" || state === "rejected"
            ? t("team_status.which_copy.first_submission")
            : state === "update_pending" || state === "update_rejected"
              ? t("team_status.which_copy.update")
              : state === "name_taken"
                ? t("team_status.which_copy.name_taken")
                : null;
    const teamVersionRow =
      sync?.row && (state === "synced" || state === "behind" || state === "update_pending" || state === "update_rejected" || state === "name_taken")
        ? sync.row
        : null;
    const teamVersionDate = teamVersionRow?.updated_at ? (listDate(teamVersionRow.updated_at)?.label ?? null) : null;
    const rowId = sync?.row?.id;
    const actions: ReactNode[] = [];
    // A pending import cannot be shared (promote answers 409 skill_import_pending); the import bar above explains how to resolve it.
    const importBlocksSubmit = importStatus === "pending";
    if (!sync) {
      // Flag off: no status region / submit button, only "用对话修改".
    } else if (sync.state === "none") {
      actions.push(
        <Button
          key="submit"
          variant="secondary"
          size="sm"
          disabled={teamBusy || editing || saving || !detail?.body_md || importBlocksSubmit}
          title={importBlocksSubmit ? t("team_status.submit_blocked_import_pending") : undefined}
          onClick={() =>
            void runTeamAction(() =>
              promoteSkill({
                name: skillName,
                title: detail!.title || skillName,
                content: detail!.body_md,
              }),
            )
          }
        >
          {t("team_status.action_submit")}
        </Button>,
      );
    } else if (sync.state === "behind") {
      actions.push(
        <Button
          key="update"
          variant="secondary"
          size="sm"
          disabled={teamBusy || editing || saving || !detail?.body_md || importBlocksSubmit}
          title={importBlocksSubmit ? t("team_status.submit_blocked_import_pending") : undefined}
          onClick={() =>
            void runTeamAction(() =>
              promoteSkill({
                name: skillName,
                title: detail!.title || skillName,
                content: detail!.body_md,
              }),
            )
          }
        >
          {t("team_status.action_update")}
        </Button>,
      );
    } else if (sync.state === "rejected" || sync.state === "update_rejected") {
      actions.push(
        <Button
          key="resubmit"
          variant="secondary"
          size="sm"
          disabled={teamBusy || editing || saving || !detail?.body_md || importBlocksSubmit}
          title={importBlocksSubmit ? t("team_status.submit_blocked_import_pending") : undefined}
          onClick={() =>
            void runTeamAction(() =>
              promoteSkill({
                name: skillName,
                title: detail!.title || skillName,
                content: detail!.body_md,
              }),
            )
          }
        >
          {t("team_status.action_resubmit")}
        </Button>,
      );
    }
    if (
      sync &&
      (sync.state === "pending" || sync.state === "update_pending" || sync.state === "rejected" || sync.state === "update_rejected") &&
      rowId
    ) {
      actions.push(
        <Button
          key="withdraw"
          variant="ghost"
          size="sm"
          disabled={teamBusy}
          onClick={() => void runTeamAction(() => withdrawTeamSkill(rowId))}
        >
          {t("team_status.action_withdraw")}
        </Button>,
      );
    }
    teamStateBlock = (
      <div className={styles.team} data-testid="skill-drawer-team-state">
        <div className={styles.teamRow}>
          {sync ? (
            <>
              <span className={styles.teamLabel}>{t("team_status.label")}</span>
              <span
                title={sync.reason || undefined}
                className={`${styles.teamState}${sync.state === "rejected" || sync.state === "update_rejected" ? ` ${styles.rejected}` : ""}`}
              >
                {stateLabel}
              </span>
            </>
          ) : null}
          <span className={styles.grow} />
          {actions}
          {onEditInChat ? (
            <Button key="chat" variant="ghost" size="sm" onClick={() => leaveEditor(() => onEditInChat(skillName))}>
              {t("team_status.action_edit_in_chat")}
            </Button>
          ) : null}
        </div>
        {sync?.reason ? (
          <div className={styles.teamReason}>
            {t("team_status.reason_label")}: {sync.reason}
          </div>
        ) : null}
        {whichCopy ? <p className={styles.note} data-testid="skill-which-copy">{whichCopy}</p> : null}
        {teamVersionRow ? (
          <div className={styles.teamRow} data-testid="skill-team-version">
            <span className={styles.note}>
              {teamVersionDate ? t("team_status.team_version", { date: teamVersionDate }) : null}
            </span>
            {onOpenTeamSkill ? (
              <Button variant="ghost" size="sm" onClick={() => leaveEditor(() => onOpenTeamSkill(teamVersionRow))}>
                {t("team_status.open_team_version")}
              </Button>
            ) : null}
          </div>
        ) : null}
        {/* Submitting matters only until a team version exists. */}
        {sync && (sync.state === "none" || sync.state === "pending" || sync.state === "rejected") ? (
          <p className={styles.note}>{t("team_status.submit_hint")}</p>
        ) : null}
        {teamErr ? <SkillErrorNotice error={teamErr} /> : null}
      </div>
    );
  }

  /* ── 团队技能 tab: who the Skill reaches, its approval and its last change (Skills page S3 FR13) ── */
  let teamInfoBlock: ReactNode = null;
  if (target.kind === "team" && teamManage) {
    const row = target.skill;
    const approval = row.approval || "approved";
    const approvedOn = listDate(row.approved_at);
    const changedOn = listDate(row.last_changed_at);
    const approver = row.approved_by_name?.trim();
    const changer = row.last_changed_by_name?.trim();
    const approvalText =
      approval === "rejected"
        ? t("team.info_rejected")
        : approval === "pending"
          ? t("team_status.pending")
          : approvedOn
            ? approver
              ? t("team.info_approved_by", { name: approver, date: approvedOn.label })
              : t("team.info_approved_on", { date: approvedOn.label })
            : t("team.info_approved");
    teamInfoBlock = (
      <dl className={`${styles.team} ${styles.teamInfo}`} data-testid="skill-drawer-team-info">
        {approval === "approved" ? (
          <div>
            <dt>{t("team.col_audience")}</dt>
            <dd>
              {teamSkillAudienceLabel(t, row)}
            </dd>
          </div>
        ) : null}
        <div>
          <dt>{t("team.info_approval")}</dt>
          <dd>
            {approvalText}
            {approval === "approved" && row.candidate_state === "pending" ? ` · ${t("team.info_update_waiting")}` : null}
          </dd>
        </div>
        {changedOn ? (
          <div>
            <dt>{t("team.col_updated")}</dt>
            <dd>
              {changer ? `${changer} · ` : null}
              <time dateTime={changedOn.dateTime} title={changedOn.title}>
                {changedOn.label}
              </time>
            </dd>
          </div>
        ) : null}
      </dl>
    );
  }

  /* ── Team skill: Copy to Mine (member improvement entry, PRD §3.6 D) + rejection reason ── */
  let teamCopyBlock: ReactNode = null;
  if (target.kind === "team") {
    teamCopyBlock = (
      <div className={styles.team} data-testid="skill-drawer-team-copy">
        <div className={styles.teamRow}>
          {copyState === "confirm" ? (
            <>
              <span className={styles.teamReason}>{t("team_status.copy_conflict")}</span>
              <Button variant="secondary" size="sm" disabled={teamBusy} onClick={() => void doCopy(true)}>
                {t("team_status.copy_overwrite")}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setCopyState("idle")}>
                {t("team_status.copy_cancel")}
              </Button>
            </>
          ) : copyState === "done" ? (
            <span className={styles.teamDone}>{t("team_status.copy_done")}</span>
          ) : (
            <Button variant="secondary" size="sm" disabled={teamBusy} onClick={() => void doCopy(false)}>
              {t("team_status.action_copy")}
            </Button>
          )}
        </div>
        {target.skill.rejected_reason ? (
          <div className={styles.teamReason}>
            {t("team_status.reason_label")}: {target.skill.rejected_reason}
          </div>
        ) : null}
        {teamErr ? <SkillErrorNotice error={teamErr} /> : null}
      </div>
    );
  }

  /* ── body ── */
  let body: ReactNode = null;
  if (tab === "usage") {
    body = (
      <ResourceUsageDetails
        data={usage}
        loading={usageLoading}
        error={usageErr}
        onRetry={() => void loadUsage()}
        onNavigate={(href) => {
          leaveEditor(() => {
            onClose();
            if (onNavigateAway) onNavigateAway(href);
            else router.push(href);
          });
        }}
      />
    );
  } else if (err) {
    body = <SkillErrorNotice error={err} />;
  } else if (!loaded) {
    body = <LoadingSkeleton rows={3} label={t("loading")} />;
  } else if (fileView) {
    const isCode = fileView.path.endsWith(".py");
    body = (
      <>
        <div>
          <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={() => leaveEditor(() => setFileView(null))}>
            {t("drawer.back_to_files")}
          </Button>
        </div>
        <div className={styles.viewTop}>
          <span className={styles.fileIcon} aria-hidden>{isCode ? <FileCode size={15} /> : <FileText size={15} />}</span>
          <span className={styles.viewName}>{fileView.path}</span>
          <span className={styles.viewSize}>{formatByteSize(fileView.size)}</span>
          {canEdit && !editing && !fileView.unavailable ? (
            <Button variant="ghost" size="sm" disabled={saving} onClick={() => beginEdit(fileView.path, fileView.content, fileView.content_sha256 ?? undefined)}>
              {t("drawer.edit")}
            </Button>
          ) : null}
          {savedAt && !editing ? <span className={styles.saved}>{t("drawer.saved")}</span> : null}
        </div>
        {authoringEnabled && !editing ? (
          <div className={styles.actions}>
            {renameTarget === null ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={saving}
                // A folder-list file renames within its folder; a package file takes a new path from the Skill root.
                onClick={() => setRenameTarget(fileView.packageFile ? fileView.path : fileView.path.slice(fileView.path.indexOf("/") + 1))}
              >
                {t("drawer.rename_file")}
              </Button>
            ) : (
              <>
                <Field id={`${tabsId}-rename`} label={fileView.packageFile ? t("drawer.file_path") : t("drawer.filename")}>
                  <Input mono size="sm" value={renameTarget} disabled={saving} onValueChange={setRenameTarget} />
                </Field>
                <Button variant="secondary" size="sm" disabled={saving || !renameTarget.trim()} onClick={() => void manageFile("rename")}>
                  {t("drawer.rename_file")}
                </Button>
                <Button variant="ghost" size="sm" disabled={saving} onClick={() => setRenameTarget(null)}>
                  {t("cancel")}
                </Button>
                <span className={styles.actionsHint}>{t("drawer.rename_hint")}</span>
              </>
            )}
            <Button variant="ghost" size="sm" disabled={saving} onClick={() => void manageFile("delete")}>
              {t("drawer.delete_file")}
            </Button>
          </div>
        ) : null}
        {editing ? (
          <>
            <Textarea
              mono
              aria-label={editingPath ?? ""}
              disabled={saving}
              rows={14}
              value={draft}
              spellCheck={false}
              onValueChange={setDraft}
            />
            {editBar(() => void saveFile())}
          </>
        ) : fileView.unavailable === "binary" ? (
          <p className={styles.note}>{t("drawer.file_not_text", { mime: fileView.mime })}</p>
        ) : fileView.unavailable === "too_large" ? (
          <p className={styles.note}>{t("drawer.file_too_large")}</p>
        ) : (
          <pre className={styles.fileBody}>{fileView.content}</pre>
        )}
      </>
    );
  } else if (tab === "desc") {
    body = editing ? (
      <>
        {hosted ? (
          <Field id={`${tabsId}-body`} label={t("drawer.body_label")}>
            <Textarea disabled={saving} rows={8} value={draft} onValueChange={setDraft} />
          </Field>
        ) : (
          <Textarea
            mono
            aria-label={editingPath ?? ""}
            disabled={saving}
            rows={14}
            value={draft}
            spellCheck={false}
            onValueChange={setDraft}
          />
        )}
        {editBar(() => void saveBody())}
      </>
    ) : (
      <>
        {feedbackPrefill && canEdit && loaded ? (
          <FeedbackPrefillPanel
            handoff={feedbackPrefill}
            baseline={bodyRaw}
            onApply={(edited) => applyFeedbackPrefill(edited, bodyRaw)}
            onDiscard={() => { setFeedbackPrefill(null); clearFeedbackPrefill(); }}
          />
        ) : null}
        {coachDraft ? (
          <SkillCoachDraftPanel
            draft={coachDraft}
            baseline={bodyRaw}
            findings={detail?.import_report?.findings ?? []}
            locale={locale}
            onApply={(edited) => {
              applyFeedbackPrefill(edited, bodyRaw);
              setCoachDraft(null);
            }}
            onDiscard={() => setCoachDraft(null)}
          />
        ) : null}
        {canEdit ? (
          <div className={styles.viewTop}>
            <span className={styles.viewName}>SKILL.md</span>
            <span className={styles.viewSize} />
            <Button variant="ghost" size="sm" disabled={saving} onClick={() => beginEdit("SKILL.md", bodyRaw, detailRevision)}>
              {t("drawer.edit")}
            </Button>
            {savedAt ? <span className={styles.saved}>{t("drawer.saved")}</span> : null}
          </div>
        ) : null}
        {bodyMd ? (
          <div className={styles.markdown}>
            <Markdown markdown={bodyMd} />
          </div>
        ) : (
          <p className={styles.note}>{t("drawer.body_empty")}</p>
        )}
      </>
    );
  } else if (tab === "trig") {
    body = !triggerExamples.length ? <p className={styles.note}>{t("drawer.trig_empty")}</p> : (
      <div className={styles.examples}>
        {triggerExamples.map((ex) => (
          <div key={ex} className={styles.example}>
            {ex}
          </div>
        ))}
      </div>
    );
  } else if (tab === "files") {
    body = (
      <>
        {authoringEnabled ? (
          <form
            className={styles.actions}
            onSubmit={(event) => {
              event.preventDefault();
              const path = newKind === "other" ? newFilename.trim() : `${newKind}/${newFilename.trim()}`;
              setCreating(true);
              setFileView({ path, content: "", size: 0, mime: "text/plain", packageFile: newKind === "other" });
              beginEdit(path, "", detailRevision);
            }}
          >
            <Field id={`${tabsId}-new-kind`} label={t("drawer.file_kind")}>
              <Select size="sm" value={newKind} onValueChange={(value) => setNewKind(value as SkillFileChange["kind"] | "other")}>
                <option value="references">{t("drawer.group_references")}</option>
                <option value="scripts">{t("drawer.group_scripts")}</option>
                <option value="evals">{t("drawer.group_evals")}</option>
                <option value="other">{t("drawer.file_kind_other")}</option>
              </Select>
            </Field>
            <Field id={`${tabsId}-new-name`} label={newKind === "other" ? t("drawer.file_path") : t("drawer.filename")}>
              <Input
                mono
                size="sm"
                required
                value={newFilename}
                placeholder={newKind === "other" ? "assets/example.json" : "nested/example.md"}
                onValueChange={setNewFilename}
              />
            </Field>
            <Button type="submit" variant="secondary" size="sm" disabled={saving || !newFilename.trim()}>
              {t("drawer.create_file")}
            </Button>
          </form>
        ) : null}
        {fileErr ? <SkillErrorNotice error={fileErr} /> : null}
        {fileSection("references", references, (name) => void openFile("references", name), FileText)}
        {fileSection("scripts", scriptFiles, (name) => void openFile("scripts", name), FileCode)}
        {fileSection("evals", evalFiles, (name) => void openFile("evals", name), FileText)}
        {[...otherGroups.keys()]
          .filter((folder) => !EDITABLE_FILE_KINDS.includes(folder as (typeof EDITABLE_FILE_KINDS)[number]))
          .map((folder) => fileSection(folder, [], () => undefined, FileText))}
      </>
    );
  } else if (tab === "evals") {
    body = !hasEvals ? <p className={styles.note}>{t("drawer.evals_empty")}</p> : (
      <>
        <p className={styles.note}>{t("drawer.evals_count", { count: evalsCount })}</p>
        {evalsErr ? (
          <SkillErrorNotice error={evalsErr} />
        ) : evalsContent === null ? (
          <LoadingSkeleton rows={2} label={t("loading")} />
        ) : (
          <pre className={styles.fileBody}>{evalsContent}</pre>
        )}
      </>
    );
  }

  /* ── badges ── */
  const badges: ReactNode[] = [];
  if (target.kind === "team") {
    badges.push(
      <Badge key="from" tone="neutral" size="sm">
        {t("badge_from", {
          name: teamSkillOwnerName(target.skill, ownerFallback),
        })}
      </Badge>,
    );
    // A badge only when a check produced a result (PRD FR17): never 未验证 for a Skill nobody checked.
    const verification = skillVerificationState((teamDetail ?? target.skill).verdict);
    if (verification === "verified") {
      badges.push(
        <Badge key="v" tone="positive" size="sm">
          <CharIconText ch="✓">{t("badge_verified")}</CharIconText>
        </Badge>,
      );
    } else if (verification === "check_failed") {
      badges.push(
        <Badge key="v" tone="danger" size="sm">
          {t("badge_check_failed")}
        </Badge>,
      );
    }
  }

  const content = (
    <>
      {hosted ? (headSwitch ? <CanvasToolbarActions>{headSwitch}</CanvasToolbarActions> : null) : (
        <>
          {/* The Dialog head holds the title and Close; the meta line and the Skill's controls come next (S4 §2.1). */}
          <div className={styles.head}>
            <span className={styles.meta} data-testid="skill-drawer-meta">
              <span className={styles.slug}>{skillName}</span>
              <span aria-hidden>·</span>
              <span>{sourceLabel}</span>
              {target.kind === "skill" && target.skill.version ? (
                <>
                  <span aria-hidden>·</span>
                  <span>v{target.skill.version}</span>
                </>
              ) : null}
              {sizeBytes ? (
                <>
                  <span aria-hidden>·</span>
                  {/* A personal Skill's size reads in MB, as the storage line and the upload limits do. */}
                  <span>{isMineSource ? formatMegabytes(sizeBytes) : formatByteSize(sizeBytes)}</span>
                </>
              ) : null}
              {createdAt ? (
                <>
                  <span aria-hidden>·</span>
                  <span>{t("drawer.created_at", { date: formatDateYMD(createdAt) })}</span>
                </>
              ) : null}
            </span>
            {headSwitch || (target.kind === "team" && teamManage?.actions.length) || deletable ? (
              <span className={styles.controls}>
                {headSwitch}
                {target.kind === "team" && teamManage?.actions.length ? (
                  <RowActionsMenu label={t("more_actions_for", { name: title })} actions={teamManage.actions} />
                ) : null}
                {deletable ? (
                  <IconButton
                    tone="danger"
                    label={`${t("delete_title")} ${title}`}
                    icon={<Trash size={15} />}
                    onClick={() =>
                      leaveEditor(() => {
                        if (target.kind === "skill") onDelete!(target.skill);
                      })
                    }
                  />
                ) : null}
              </span>
            ) : null}
          </div>
          {badges.length ? <div className={styles.badges}>{badges}</div> : null}
        </>
      )}

      {importStatus === "pending" || importStatus === "overridden" ? (
        <div className={`${styles.importBar}${importStatus === "pending" ? ` ${styles.pending}` : ""}`} data-testid="skill-import-bar">
          <div className={styles.importTitle}>
            {importStatus === "pending" ? ti("drawer_pending_title") : ti("drawer_overridden_title")}
          </div>
          <div className={styles.importText}>
            {importStatus === "pending" ? ti("drawer_pending_desc") : ti("drawer_overridden_desc")}
          </div>
          {(importStatus === "pending" || importStatus === "overridden") && canEdit ? (
            <div className={styles.importActions}>
              {coachEnabled ? (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!loaded || coachBusy}
                  // Panel renders only on "说明" outside editing mode; without switching there, requests still run but panel stays hidden,
                  // consuming one of this button's 3 daily uses even when successful output is unseen (review P1-3).
                  onClick={() =>
                    leaveEditor(() => {
                      setFileView(null);
                      setTab("desc");
                      void askCoach();
                    })
                  }
                >
                  {coachBusy ? tc("asking") : tc("ask")}
                </Button>
              ) : null}
              <Button
                variant={coachEnabled ? "secondary" : "primary"}
                size="sm"
                // Do not open editor before details return; draft would be empty, so saving clears the body (review P2-1).
                disabled={!loaded}
                onClick={() =>
                  leaveEditor(() => {
                    // Users may be on another tab / file view; without switching, clicking appears ineffective,
                    // and worse, file view holds SKILL.md draft while save silently skips (review P2-2).
                    setFileView(null);
                    setTab("desc");
                    beginEdit("SKILL.md", detail?.body_raw ?? detail?.body_md ?? "", detailRevision);
                  })
                }
              >
                {ti("go_edit")}
              </Button>
              {importStatus === "pending" ? (
                <Button variant="ghost" size="sm" disabled={overriding} onClick={() => void doOverride()}>
                  {overriding ? ti("override_busy") : ti("override")}
                </Button>
              ) : null}
            </div>
          ) : null}
          {detail?.import_report ? (
            <>
              <p className={styles.importVerdict}>{skillImportSummary(detail.import_report, ti)}</p>
              <SkillImportFindings report={detail.import_report} locale={locale} />
            </>
          ) : null}
        </div>
      ) : null}
      {coachErr ? <SkillErrorNotice error={coachErr} /> : null}

      {(isTeam ? teamDetail?.script_execution : detail?.script_execution) === "disabled" ? (
        <p className={styles.note}>{t("drawer.execution_disabled")}</p>
      ) : null}
      {isMineSource ? <p className={styles.note}>{t("drawer.personal_usage")}</p> : null}
      {target.kind === "team" &&
      canEdit &&
      (teamDetail?.approval ?? target.skill.approval) === "approved" &&
      (teamDetail?.visibility ?? target.skill.visibility) === "team_wide" ? (
        <p className={styles.note}>{t("drawer.team_live_edit_hint")}</p>
      ) : null}
      {teamInfoBlock}
      {teamStateBlock}
      {teamCopyBlock}

      {!isTeam && detail?.allowed_tools.length ? (
        <div className={styles.tools}>
          {/* ⚠ Say "使用的工具", never "允许": allowed_tools is declarative, not enforced (audit §3-4). */}
          <span className={styles.toolsLabel}>{t("drawer.tools_label")}</span>
          {detail.allowed_tools.map((tool) => (
            <Badge key={tool} tone="outline" size="sm" className={styles.tool}>
              {tool}
            </Badge>
          ))}
        </div>
      ) : null}

      {tabs.length > 1 && !fileView ? (
        <Tabs value={tab} onValueChange={(id) => leaveEditor(() => setTab(id))} idBase={tabsId}>
          <TabList appearance={hosted ? "segmented" : "underline"} aria-label={title}>
            {tabs.map(({ id, label }) => (
              <UiTab key={id} value={id} aria-controls={`${tabsId}-tabpanel`}>
                {label}
              </UiTab>
            ))}
          </TabList>
        </Tabs>
      ) : null}

      <div
        id={tabs.length > 1 && !fileView ? `${tabsId}-tabpanel` : undefined}
        role={tabs.length > 1 && !fileView ? "tabpanel" : undefined}
        aria-labelledby={tabs.length > 1 && !fileView ? `${tabsId}-tab-${tab}` : undefined}
        className={styles.panel}
      >
        {saveErr && !editing ? <SkillErrorNotice error={saveErr} /> : null}
        {body}
      </div>
      {/* Inside the shell, confirmation becomes the drawer's child dialog: Esc closes only confirmation. */}
      {confirmDialog}
    </>
  );
  return hosted ? <section className={styles.hosted} aria-label={title}>{content}</section> : (
    <Dialog variant="drawer" width={560} title={title} closeLabel={t("drawer.close")} onClose={close}>
      <div className={styles.drawer}>{content}</div>
    </Dialog>
  );
}

/** Splits SKILL.md into its frontmatter block (kept verbatim, including the closing line) and the instructions. */
export function splitSkillManifest(raw: string): { front: string; body: string } {
  const match = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(raw);
  if (!match) return { front: "", body: raw };
  return { front: match[0], body: raw.slice(match[0].length) };
}
