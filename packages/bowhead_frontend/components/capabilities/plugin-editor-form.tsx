"use client";

/**
 * The Team Plugin editor (plugins page S3, FR18–FR25): name and introduction, a toolbar, the Tools and Skills
 * selection tables grouped like the Tools and Skills pages, the 已选 panel with 保存前看一眼, and the save bar. The
 * editor pages host it, and so does the Canvas Plugin editor (`hosted`), which keeps its object header, close guard
 * and controller port.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { CanvasToolbarActions, canvasCloseGuardOptions } from "@/components/canvas/object";
import { ErrorDiagnosticsInline } from "@/components/error-notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { Disclosure, DisclosureChevron } from "@/components/ui/disclosure";
import { Field } from "@/components/ui/field";
import { focusFirstInvalid } from "@/components/ui/field-context";
import { FilterMenuButton } from "@/components/ui/filter-menu-button";
import { IconButton } from "@/components/ui/icon-button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { Notice } from "@/components/ui/notice";
import { SaveBar } from "@/components/ui/save-bar";
import { SearchField } from "@/components/ui/search-field";
import { Segment, SegmentedControl } from "@/components/ui/segmented-control";
import { EmptyState } from "@/components/ui/state-block";
import { Table, TableGroupRow } from "@/components/ui/table";
import { TableSelectCell } from "@/components/ui/table-select-cell";
import { usePageLeaveGuard } from "@/components/ui/use-dirty-close";
import { useListDate } from "@/components/ui/list-time";
import { getAgentAuthoringCatalog, type AgentAuthoringCatalog, type AgentAuthoringTool, type AgentExactSkillGrant } from "@/lib/agents-api";
import { groupToolConnections } from "@/lib/agent-tool-connections";
import { authoringToolMatches, keptOnlyReasonKey } from "@/lib/agent-tool-selection";
import { useOptionalAuthSession } from "@/lib/auth/auth-session-context";
import { fetchBuiltinTools, fetchDisableImpact, type BuiltinToolState, type ToolRisk } from "@/lib/builtin-resources-api";
import { registerSubagentDraftNavigationGuard } from "@/lib/canvas-navigation-guard";
import type { CoachEditorPort, CoachEditorSnapshot } from "@/lib/coach-canvas-target";
import { TEAM_CONNECTIONS_PATH } from "@/lib/connections-paths";
import type { Locale } from "@/lib/locale";
import { pluginNames, pluginToolRows, type PluginSkillRow, type PluginToolRow } from "@/lib/plugin-detail";
import {
  SELECTION_REFUSAL_CODES,
  beforeSaveItems,
  editorSkillGroups,
  editorToolGroups,
  newerSkillIds,
  refusedSelection,
  type BeforeSaveItem,
  type RefusedReason,
  type RefusedSelection,
} from "@/lib/plugin-editor";
import { authoringSkillMatches } from "@/lib/skills-meta";
import {
  createTeamPlugin,
  listTeamPluginTemplates,
  setTeamPluginEnabled,
  updateTeamPlugin,
  type TeamPlugin,
  type TeamPluginTemplates,
} from "@/lib/team-plugins-api";
import { toolDisplay } from "@/lib/tool-display";
import { codedErrorMessage, withHttpFailureReason } from "@/lib/user-facing-error";
import { CapabilityLink } from "./capability-link";
import { useRevisionChangeText } from "./plugin-change-text";
import { confirmTeamPluginStatus } from "./team-plugin-confirms";
import { lockedReason } from "./tool-state-list";
import styles from "./plugin-editor.module.css";

export type HostedPluginEditor = {
  plugin: TeamPlugin;
  readOnly: boolean;
  controllerRef: { current: CoachEditorPort | null };
  onClose: () => void;
  onActivate: () => void;
  onSaved: (plugin: TeamPlugin) => void;
};

type PageEditorProps = {
  hosted?: undefined;
  /** The saved Plugin; null creates one. */
  plugin: TeamPlugin | null;
  onSaved: (plugin: TeamPlugin) => void;
  onDiscard: () => void;
  /** Reads the Plugin again after someone else saved it (version conflict). */
  onReload?: () => Promise<TeamPlugin | null>;
};

type EditorProps = PageEditorProps | { hosted: HostedPluginEditor };

// Coded Plugin failures carry localized catalog copy from the gateway; built-in Tool refusals use `tool_` codes.
const SAVE_ERROR_CODES = ["capability_", "tool_disabled_by_team", "tool_not_in_deployment"] as const;
/** Template kinds with reviewed copy; a kind the frontend does not know is not offered. */
const TEMPLATE_KINDS: ReadonlySet<string> = new Set(["shopify_analysis", "shopify_content", "notion_knowledge", "n8n_workflows"]);
const RISKS = ["read", "compute", "artifact_write", "external_write", "destructive", "unknown"] as const;
type RiskFilter = "all" | (typeof RISKS)[number];
type View = "all" | "tools" | "skills";

interface Contents {
  name: string;
  description: string;
  tools: string[];
  skills: AgentExactSkillGrant[];
}

const BLANK: Contents = { name: "", description: "", tools: [], skills: [] };
// Fixed column widths: the table fills the editor and keeps its columns while groups open and close.
const TOOL_COLUMNS = ["2.75rem", null, "5.5rem", "9rem", "10rem"] as const;
const SKILL_COLUMNS = ["2.75rem", null, "7rem", "8rem", "10rem"] as const;

function contentsOf(plugin: TeamPlugin | null | undefined): Contents {
  return plugin ? { name: plugin.name, description: plugin.description, tools: plugin.tool_refs, skills: plugin.skill_grants } : BLANK;
}

function sameContents(left: Contents, right: Contents): boolean {
  return (
    left.name === right.name &&
    left.description === right.description &&
    JSON.stringify(left.tools) === JSON.stringify(right.tools) &&
    JSON.stringify(left.skills) === JSON.stringify(right.skills)
  );
}

/** Keys of everything selected, so the groups holding them start open. */
function selectionKeys(contents: Contents): ReadonlySet<string> {
  return new Set([...contents.tools, ...contents.skills.map((grant) => grant.skill_ref.id)]);
}

/** Read-only view without the authoring catalog: built-in Tools by display name, Team Tools by operation. */
function readableToolRef(ref: string, locale: Locale): string {
  if (ref.startsWith("teammcp.")) return ref.slice(ref.lastIndexOf(".") + 1) || ref;
  return toolDisplay(ref, locale).label;
}

interface ToolRowView {
  ref: string;
  row: PluginToolRow;
  /** Can be picked now; a selected row can always be unchecked. */
  selectable: boolean;
  /** The 状态 cell. */
  state: ReactNode;
  /** Why it cannot be picked, for the disabled checkbox. */
  lockedText: string | null;
  catalogTool: AgentAuthoringTool | null;
}

interface ToolGroupView {
  key: string;
  title: string;
  kind: string | null;
  /** Offered Tools: M in 已选 n/M (the kept group counts its rows). */
  refs: string[];
  note: string | null;
  rows: ToolRowView[];
  kept: boolean;
}

interface SkillRowView {
  id: string;
  row: PluginSkillRow;
  grant: AgentExactSkillGrant;
}

interface SkillGroupView {
  key: string;
  title: string;
  ids: string[];
  rows: SkillRowView[];
  kept: boolean;
}

type Failure = { message: string; refused: RefusedSelection | null; conflict: boolean };

export function PluginEditorForm(props: EditorProps) {
  const hosted = props.hosted;
  const page = hosted ? null : (props as PageEditorProps);
  const initial = hosted ? hosted.plugin : (props as PageEditorProps).plugin;
  const readOnly = hosted?.readOnly ?? false;
  const pe = useTranslations("sidebar.centers.plugin_editor");
  const pd = useTranslations("sidebar.centers.plugin_detail");
  const tt = useTranslations("sidebar.centers.tools_table");
  const r = useTranslations("sidebar.centers.resources");
  const nav = useTranslations("sidebar.centers");
  const t = useTranslations("settings.team_capabilities");
  const groupsT = useTranslations("skills_page.group");
  const common = useTranslations("common");
  const tObject = useTranslations("canvas_object");
  const toolT = useTranslations("settings.subagents");
  const locale = useLocale() as Locale;
  const listDate = useListDate();
  const phone = useListRowsLayout();
  const session = useOptionalAuthSession();
  const googleWorkspace = Boolean(session?.me?.capabilities?.google_workspace);
  const canSetCategory = session?.me?.capabilities?.team_tool_confirmations === true;
  const ids = useId();
  const nameId = `${ids}-name`;
  const descriptionId = `${ids}-description`;
  const templateId = `${ids}-template`;
  const { confirm, dialog } = useConfirmDialog();

  // The saved Plugin the form compares with; it moves on save.
  const original = useRef(initial);
  const [baseline, setBaseline] = useState<TeamPlugin | null>(initial ?? null);
  const [contents, setContents] = useState<Contents>(() => contentsOf(initial));
  const { name, description, tools, skills } = contents;
  const setField = (patch: Partial<Contents>) => setContents((current) => ({ ...current, ...patch }));
  const changed = !sameContents(contents, contentsOf(baseline));

  const [catalog, setCatalog] = useState<AgentAuthoringCatalog | null>(null);
  const [catalogError, setCatalogError] = useState("");
  const [catalogCause, setCatalogCause] = useState<unknown>(null);
  const [states, setStates] = useState<BuiltinToolState[] | null>(null);
  const [agents, setAgents] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<View>("all");
  const [risk, setRisk] = useState<RiskFilter>("all");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [openBaseline, setOpenBaseline] = useState<ReadonlySet<string>>(() => selectionKeys(contentsOf(initial)));
  const [groupOpen, setGroupOpen] = useState<Record<string, boolean>>({});
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; resources?: string }>({});
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [templateResult, setTemplateResult] = useState<TeamPluginTemplates | null>(null);
  const [templateError, setTemplateError] = useState("");
  const [template, setTemplate] = useState("");
  const templateBaseline = useRef(JSON.stringify(BLANK));
  const creating = page !== null && baseline === null;
  const selectionCount = tools.length + skills.length;
  const newer = useMemo(() => newerSkillIds(skills, catalog), [skills, catalog]);

  useEffect(() => {
    if (selectionCount) setFieldErrors((current) => (current.resources ? { ...current, resources: undefined } : current));
  }, [selectionCount]);

  // --- Guards ---------------------------------------------------------------------------------------------------
  const mounted = useRef(true);
  const intent = useRef(0);
  const approved = useRef<number | null>(null);
  const signature = JSON.stringify({ id: baseline?.id, contents });
  const editVersion = useRef({ signature, value: 0 });
  if (editVersion.current.signature !== signature) editVersion.current = { signature, value: editVersion.current.value + 1 };
  const generation = editVersion.current.value;
  const live = useRef({ generation, dirty: changed, busy, hosted, confirm, nav, baseline, tObject });
  live.current = { generation, dirty: changed, busy, hosted, confirm, nav, baseline, tObject };

  /** Canvas: asks with the shared close-guard copy before discarding; approval covers only the edits it saw. */
  const allowLeave = useCallback(async (action?: () => void) => {
    const attempt = ++intent.current;
    const state = live.current;
    if (!mounted.current || state.busy) return false;
    if (
      state.dirty &&
      !(await state.confirm(
        state.hosted
          ? canvasCloseGuardOptions(state.tObject, state.baseline?.name ?? "")
          : { title: state.nav("discard_title"), description: state.nav("discard_description"), confirmLabel: state.nav("discard_action"), cancelLabel: state.nav("discard_keep") },
      ))
    )
      return false;
    if (!mounted.current || attempt !== intent.current || live.current.busy || live.current.generation !== state.generation) return false;
    approved.current = state.generation;
    action?.();
    return true;
  }, []);

  useEffect(() => {
    mounted.current = true;
    if (!hosted) {
      return () => {
        mounted.current = false;
      };
    }
    const hasUnsaved = () => live.current.busy || (live.current.dirty && approved.current !== live.current.generation);
    const port: CoachEditorPort = {
      requestClose: (afterClose) => {
        void allowLeave(afterClose ?? (() => live.current.hosted?.onClose()));
      },
      capture: (): CoachEditorSnapshot | null => {
        const state = live.current;
        const plugin = state.baseline;
        if (!mounted.current || !plugin) return null;
        return {
          target: { kind: "plugin", id: plugin.id, version: plugin.row_version, revision: plugin.revision, content_hash: plugin.content_hash },
          dirty: state.dirty,
          pending_write: state.busy,
        };
      },
    };
    hosted.controllerRef.current = port;
    const unregister = registerSubagentDraftNavigationGuard({
      hasUnsaved,
      confirmLeave: async () => {
        if (!hasUnsaved()) return true;
        live.current.hosted?.onActivate();
        return allowLeave();
      },
      cancelLeave: () => {
        intent.current += 1;
        approved.current = null;
      },
    });
    const warn = (event: BeforeUnloadEvent) => {
      if (live.current.dirty || live.current.busy) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      mounted.current = false;
      intent.current += 1;
      unregister();
      window.removeEventListener("beforeunload", warn);
      if (hosted.controllerRef.current === port) hosted.controllerRef.current = null;
    };
    // The port follows the host's controller only; the host object itself changes on every render of the workbench.
  }, [hosted?.controllerRef, allowLeave]);

  // The editor pages: the shared leave guard counts real changes; a pending newer Skill version alone does not ask.
  const leaveDialog = usePageLeaveGuard(!hosted && changed);
  // Leave after a save or a discard once the form matches its baseline, so the guard has nothing to ask about.
  const [exit, setExit] = useState<(() => void) | null>(null);
  useEffect(() => {
    if (!exit || changed) return;
    const leave = exit;
    setExit(null);
    leave();
  }, [exit, changed]);

  // --- Reads ----------------------------------------------------------------------------------------------------
  const catalogRequest = useRef(0);
  const loadCatalog = useCallback(async (): Promise<AgentAuthoringCatalog | null> => {
    if (readOnly) return null;
    const request = ++catalogRequest.current;
    setCatalogError("");
    try {
      const next = await getAgentAuthoringCatalog();
      if (mounted.current && request === catalogRequest.current) setCatalog(next);
      return next;
    } catch (cause) {
      // Shown only while there is no catalog: a failed refresh keeps the one already loaded.
      if (mounted.current && request === catalogRequest.current) {
        setCatalogError(withHttpFailureReason(t("resources_load_failed"), cause, { read: true }));
        setCatalogCause(cause);
      }
      return null;
    }
  }, [readOnly, t]);
  useEffect(() => {
    void loadCatalog();
    return () => {
      catalogRequest.current += 1;
    };
  }, [loadCatalog]);
  useEffect(() => {
    if (readOnly) return;
    let cancelled = false;
    // The Tools page's rows for the group notes; without them the notes use the catalog's team-off list.
    fetchBuiltinTools().then(
      (rows) => {
        if (!cancelled) setStates(rows);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [readOnly]);
  const impactFor = original.current?.id;
  useEffect(() => {
    if (readOnly || !impactFor) return;
    let cancelled = false;
    // Who selects the Plugin: the off confirmation's read (T4). A failed read leaves the number out.
    fetchDisableImpact("team_plugin", impactFor).then(
      (impact) => {
        if (!cancelled) setAgents(impact ? impact.team_agents.length + impact.system_agents.length : null);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [readOnly, impactFor]);

  // One template request at a time; 重试 only clears the error and this effect loads again.
  const templateLoading = useRef(false);
  useEffect(() => {
    if (!creating || templateResult !== null || templateError || templateLoading.current) return;
    templateLoading.current = true;
    void listTeamPluginTemplates()
      .then((result) => {
        if (mounted.current) setTemplateResult({ ...result, templates: result.templates.filter((item) => TEMPLATE_KINDS.has(item.kind)) });
      })
      .catch((cause: unknown) => {
        if (mounted.current) setTemplateError(withHttpFailureReason(t("template_load_failed"), cause, { read: true }));
      })
      .finally(() => {
        templateLoading.current = false;
      });
  }, [creating, templateResult, templateError, t]);

  const reset = (plugin: TeamPlugin | null) => {
    approved.current = null;
    setBaseline(plugin);
    original.current = plugin ?? original.current;
    const next = contentsOf(plugin);
    setContents(next);
    setOpenBaseline(selectionKeys(next));
    setGroupOpen({});
    setFieldErrors({});
  };

  const applyTemplate = async (id: string) => {
    const chosen = templateResult?.templates.find((item) => item.id === id);
    const next: Contents = chosen
      ? {
          name: t(`templates.${chosen.kind}.name`, { connection: chosen.connection_name }).slice(0, 80),
          description: t(`templates.${chosen.kind}.description`, { connection: chosen.connection_name }),
          tools: chosen.tool_refs,
          skills: chosen.skill_grants,
        }
      : BLANK;
    const edited = JSON.stringify(contents) !== templateBaseline.current;
    if (edited && !(await confirm({ title: t("template_replace_title"), description: t("template_replace_description"), confirmLabel: t("template_replace_confirm") }))) return;
    if (!mounted.current) return;
    setContents(next);
    setOpenBaseline(selectionKeys(next));
    setGroupOpen({});
    templateBaseline.current = JSON.stringify(next);
    setTemplate(id);
  };

  // --- Save -----------------------------------------------------------------------------------------------------
  const names = useMemo(() => pluginNames(catalog, locale), [catalog, locale]);
  const explainFailure = async (cause: unknown, attempted: Contents) => {
    const code = cause && typeof cause === "object" ? (cause as { code?: unknown }).code : undefined;
    const message = codedErrorMessage(cause, t("save_failed"), SAVE_ERROR_CODES);
    if (code === "capability_name_conflict") {
      setFieldErrors({ name: message });
      setFailure({ message, refused: null, conflict: false });
      focusFirstInvalid();
      return;
    }
    if (typeof code === "string" && SELECTION_REFUSAL_CODES.has(code)) {
      // The server stops at the first refused item; a fresh catalog names every one with the server's rule.
      const fresh = await loadCatalog();
      if (!mounted.current) return;
      const refused = fresh ? refusedSelection({ catalog: fresh, tools: attempted.tools, skills: attempted.skills, savedTools: live.current.baseline?.tool_refs ?? [] }) : null;
      if (refused && (refused.tools.length || refused.skills.length)) {
        const freshNames = pluginNames(fresh, locale);
        const items = [...refused.tools.map((item) => freshNames.tool(item.ref)), ...refused.skills.map((id) => freshNames.skill(id))]
          .map((item) => pd("item_quoted", { name: item }))
          .join(pd("item_separator"));
        setFailure({ message: pe("refused", { items }), refused, conflict: false });
        return;
      }
    }
    setFailure({ message, refused: null, conflict: code === "capability_version_conflict" && Boolean(page?.onReload) });
  };

  const save = async () => {
    if (!catalog || live.current.busy || readOnly) return;
    const attempted = contents;
    live.current.busy = true;
    setBusy(true);
    setFailure(null);
    try {
      const input = { name: attempted.name.trim(), description: attempted.description.trim(), tool_refs: attempted.tools, skill_grants: attempted.skills };
      const current = live.current.baseline;
      const saved = current ? await updateTeamPlugin(current.id, current.row_version, input) : await createTeamPlugin(input);
      if (!mounted.current) return;
      reset(saved);
      if (live.current.hosted) live.current.hosted.onSaved(saved);
      else setExit(() => () => page?.onSaved(saved));
    } catch (cause) {
      if (mounted.current) await explainFailure(cause, attempted);
    } finally {
      live.current.busy = false;
      if (mounted.current) setBusy(false);
    }
  };

  const requestSave = () => {
    const found: { name?: string; resources?: string } = {};
    if (!name.trim()) found.name = common("field_required", { field: t("name") });
    if (selectionCount === 0) found.resources = t("resources_required");
    setFieldErrors(found);
    if (found.name || found.resources) {
      focusFirstInvalid();
      return;
    }
    void save();
  };

  const discard = () => {
    if (hosted) {
      void allowLeave(() => reset(live.current.baseline));
      return;
    }
    // The person chose to discard: no question, back to where the editor was opened from.
    setFailure(null);
    reset(baseline);
    setExit(() => () => page?.onDiscard());
  };

  const reloadAfterConflict = async () => {
    if (!page?.onReload) return;
    if (changed && !(await confirm({ title: pe("conflict_reload_title"), confirmLabel: pe("conflict_reload_confirm"), tone: "discard" }))) return;
    try {
      const fresh = await page.onReload();
      if (!mounted.current || !fresh) return;
      reset(fresh);
      setFailure(null);
    } catch (cause) {
      if (mounted.current) setFailure({ message: withHttpFailureReason(pe("conflict_reload_failed"), cause, { read: true }), refused: null, conflict: true });
    }
  };

  /** Canvas toolbar: turning the Plugin on or off asks first and names who it affects (S1). */
  const changeStatus = async () => {
    const plugin = live.current.baseline;
    if (!plugin || readOnly || !(await allowLeave())) return;
    const enabling = plugin.status !== "active";
    live.current.busy = true;
    setBusy(true);
    let impact: Awaited<ReturnType<typeof fetchDisableImpact>> = null;
    try {
      impact = await fetchDisableImpact("team_plugin", plugin.id).catch(() => null);
    } finally {
      live.current.busy = false;
      if (mounted.current) setBusy(false);
    }
    if (!mounted.current || !(await confirmTeamPluginStatus(confirm, r, plugin.name, enabling, impact)) || live.current.busy) return;
    live.current.busy = true;
    setBusy(true);
    setFailure(null);
    try {
      const saved = await setTeamPluginEnabled(plugin.id, plugin.row_version, enabling);
      if (!mounted.current) return;
      reset(saved);
      live.current.hosted?.onSaved(saved);
    } catch (cause) {
      if (mounted.current) setFailure({ message: codedErrorMessage(cause, t("save_failed"), SAVE_ERROR_CODES), refused: null, conflict: false });
    } finally {
      live.current.busy = false;
      if (mounted.current) setBusy(false);
    }
  };

  // --- Selection ------------------------------------------------------------------------------------------------
  const selectedTools = useMemo(() => new Set(tools), [tools]);
  const selectedSkills = useMemo(() => new Set(skills.map((grant) => grant.skill_ref.id)), [skills]);
  const editable = !busy && !readOnly;
  const setTools = (next: string[]) => setField({ tools: next });
  const toggleTool = (ref: string, on: boolean) => {
    if (!editable) return;
    setContents((current) => ({ ...current, tools: on ? (current.tools.includes(ref) ? current.tools : [...current.tools, ref]) : current.tools.filter((item) => item !== ref) }));
  };
  const toggleSkill = (grant: AgentExactSkillGrant, on: boolean) => {
    if (!editable) return;
    setContents((current) => {
      const has = current.skills.some((item) => item.skill_ref.id === grant.skill_ref.id);
      if (on === has) return current;
      return { ...current, skills: on ? [...current.skills, grant] : current.skills.filter((item) => item.skill_ref.id !== grant.skill_ref.id) };
    });
  };

  const refusedTools = useMemo(() => new Map((failure?.refused?.tools ?? []).map((item) => [item.ref, item.reason])), [failure]);
  const refusedSkills = useMemo(() => new Set(failure?.refused?.skills ?? []), [failure]);
  const refusedText = (reason: RefusedReason) => pe(`refused_${reason}`);

  const toolGroupsView = useMemo<ToolGroupView[]>(() => {
    if (!catalog) return [];
    const general = (catalog.plugins?.builtin ?? []).filter((plugin) => plugin.family === "general");
    const pluginLabel = (key: string) => {
      const plugin = general.find((item) => item.id === `builtin:${key}`);
      return plugin?.listing[locale]?.name ?? plugin?.listing["en-US"]?.name ?? key;
    };
    const builtinGroups = editorToolGroups({ catalog, states, googleWorkspace });
    const groupOfRef = new Map<string, string>();
    for (const group of builtinGroups) for (const ref of group.refs) groupOfRef.set(ref, group.plugin ?? "other");
    const byRef = new Map(catalog.tools.map((tool) => [tool.stable_ref, tool]));
    const keptOnly = new Set([...(catalog.team_disabled_tools ?? []), ...(catalog.deployment_unavailable_tools ?? [])]);
    const rowsFor = (refs: readonly string[]) => pluginToolRows({ refs, catalog, states, groupOf: (ref) => groupOfRef.get(ref) ?? "other", locale });
    const view = (row: PluginToolRow): ToolRowView => {
      const tool = byRef.get(row.ref) ?? null;
      if (!tool) {
        // Kept in the Plugin but never offered again (the run leaves it out), or gone: shown with why, so it can be removed.
        const reason = keptOnly.has(row.ref) ? toolT(keptOnlyReasonKey(catalog, row.ref)) : t("unavailable_reason");
        return { ref: row.ref, row, selectable: false, state: reason, lockedText: reason, catalogTool: null };
      }
      const turnedOff = row.state === "team_off" || row.state === "not_in_deployment";
      const locked = !tool.selectable || turnedOff;
      const reason = turnedOff ? tt("state_team_off") : !tool.selectable ? lockedReason(r, tool) : null;
      const settable = canSetCategory && tool.source_kind === "team_mcp" && tool.locked_reason === "risk_metadata_unknown";
      const state: ReactNode = locked ? (
        <span className={styles.lockedState}>
          {reason}
          {settable ? (
            <>
              {" · "}
              <CapabilityLink href={TEAM_CONNECTIONS_PATH}>{t("locked_set_category")}</CapabilityLink>
            </>
          ) : null}
        </span>
      ) : row.state === "needs_setup" ? (
        tt("state_needs_setup")
      ) : (
        tt("state_ok")
      );
      return { ref: row.ref, row, selectable: !locked, state, lockedText: reason, catalogTool: tool };
    };
    const order = (left: ToolRowView, right: ToolRowView) => Number(!left.selectable) - Number(!right.selectable) || left.row.name.localeCompare(right.row.name, locale);
    const result: ToolGroupView[] = [];
    const kept = tools.filter((ref) => !byRef.has(ref));
    if (kept.length) {
      result.push({ key: "kept:tools", title: pe("kept_title"), kind: null, refs: kept, note: pe("kept_note"), rows: rowsFor(kept).map(view), kept: true });
    }
    for (const connection of groupToolConnections(catalog.tools)) {
      const refs = connection.tools.map((tool) => tool.stable_ref);
      result.push({ key: `connection:${connection.id}`, title: connection.name, kind: pe("kind_connection"), refs, note: null, rows: rowsFor(refs).map(view).sort(order), kept: false });
    }
    for (const group of builtinGroups) {
      const notes = [
        ...(group.teamOff ? [pe("note_team_off", { count: group.teamOff })] : []),
        ...(group.needsSetup ? [pe("note_needs_setup", { count: group.needsSetup })] : []),
        ...(group.helperOnly ? [pe("note_helper_only", { count: group.helperOnly })] : []),
      ];
      result.push({
        key: group.key,
        title: group.plugin ? pluginLabel(group.plugin) : r("groups.other"),
        kind: group.plugin ? pe("kind_builtin") : null,
        refs: group.refs,
        note: notes.length ? notes.join(pe("note_separator")) : null,
        rows: rowsFor(group.refs).map(view).sort(order),
        kept: false,
      });
    }
    return result;
  }, [catalog, states, googleWorkspace, locale, tools, canSetCategory, pe, r, t, tt, toolT]);

  const skillGroupsView = useMemo<SkillGroupView[]>(() => {
    if (!catalog) return [];
    const grants = new Map(catalog.skills.map((skill) => [skill.grant.skill_ref.id, skill.grant]));
    const result: SkillGroupView[] = [];
    const kept = skills.filter((grant) => !catalog.skills.some((skill) => skill.source_kind !== "user" && skill.grant.skill_ref.id === grant.skill_ref.id));
    if (kept.length) {
      result.push({
        key: "kept:skills",
        title: pe("kept_title"),
        ids: kept.map((grant) => grant.skill_ref.id),
        rows: kept.map((grant) => ({
          id: grant.skill_ref.id,
          grant,
          row: { id: grant.skill_ref.id, name: grant.skill_ref.name, description: "", kind: grant.skill_ref.kind === "team" ? "team" : "builtin", category: "team", author: null, approvedAt: null, linkedTools: [], missing: true },
        })),
        kept: true,
      });
    }
    for (const group of editorSkillGroups({ catalog, toolRefs: tools, locale })) {
      result.push({
        key: `skills:${group.key}`,
        title: group.key === "team" ? pd("category_team") : groupsT(group.key),
        ids: group.rows.map((row) => row.id),
        rows: group.rows.map((row) => ({ id: row.id, row, grant: grants.get(row.id)! })),
        kept: false,
      });
    }
    return result;
  }, [catalog, skills, tools, locale, pd, pe, groupsT]);

  // --- Filters --------------------------------------------------------------------------------------------------
  const needle = query.trim();
  const filtering = Boolean(needle) || risk !== "all" || selectedOnly;
  const toolShown = (row: ToolRowView) =>
    (!needle || (row.catalogTool ? authoringToolMatches(row.catalogTool, needle, locale) : row.row.name.toLocaleLowerCase().includes(needle.toLocaleLowerCase()))) &&
    (risk === "all" || row.row.risk === risk) &&
    (!selectedOnly || selectedTools.has(row.ref));
  const skillShown = (row: SkillRowView) => {
    const listed = catalog?.skills.find((skill) => skill.grant.skill_ref.id === row.id);
    return (
      (!needle || (listed ? authoringSkillMatches(listed, needle, locale) : row.row.name.toLocaleLowerCase().includes(needle.toLocaleLowerCase()))) &&
      (!selectedOnly || selectedSkills.has(row.id))
    );
  };
  const isOpen = (key: string, refs: readonly string[]) => (filtering ? true : (groupOpen[key] ?? refs.some((ref) => openBaseline.has(ref))));
  const setOpen = (key: string) => (open: boolean) => setGroupOpen((current) => (current[key] === open ? current : { ...current, [key]: open }));
  const riskOptions: { value: RiskFilter; label: string }[] = [
    { value: "all", label: tt("option_all") },
    ...RISKS.filter((value) => toolGroupsView.some((group) => group.rows.some((row) => row.row.risk === value))).map((value) => ({ value, label: tt(`risk_${value}`) })),
  ];

  // --- Panel and checks -----------------------------------------------------------------------------------------
  const groupLabelOf = useMemo(() => {
    const labels = new Map<string, string>();
    for (const group of toolGroupsView) if (!group.kept) for (const row of group.rows) labels.set(row.ref, group.title);
    for (const group of skillGroupsView) if (!group.kept) for (const row of group.rows) labels.set(row.id, group.title);
    return labels;
  }, [toolGroupsView, skillGroupsView]);
  const keptReason = useMemo(() => {
    const reasons = new Map<string, string>();
    for (const group of toolGroupsView) if (group.kept) for (const row of group.rows) reasons.set(row.ref, row.lockedText ?? "");
    for (const group of skillGroupsView) if (group.kept) for (const row of group.rows) reasons.set(row.id, t("unavailable_reason"));
    return reasons;
  }, [toolGroupsView, skillGroupsView, t]);
  const checks = beforeSaveItems({ saved: baseline, draft: contents, catalog, changed, agents });
  const describeChange = useRevisionChangeText(names);
  const quotedTools = (refs: readonly string[]) => refs.map((ref) => pd("item_quoted", { name: names.tool(ref) })).join(pd("item_separator"));
  const checkText = (item: BeforeSaveItem): string => {
    switch (item.kind) {
      case "newer_skill":
        return pe("check_newer", { name: names.skill(item.skill) });
      case "agents":
        if (!item.enabled) return item.count === null ? pe("check_agents_off_unknown") : pe("check_agents_off", { count: item.count });
        if (item.count === null) return pe("check_agents_unknown");
        return item.count === 0 ? pe("check_agents_none") : pe("check_agents", { count: item.count });
      case "changes":
        return pe("check_changes", { revision: item.revision, changes: describeChange(item.change) });
      case "approval":
        return pe("check_approval", { tools: quotedTools(item.tools) });
      default:
        return pe("check_linked", { skill: names.skill(item.skill), tools: quotedTools(item.tools) });
    }
  };

  // --- Render ---------------------------------------------------------------------------------------------------
  const failureNotice = failure ? (
    <Notice tone="error" data-testid="plugin-editor-failure">
      {failure.message}
      {failure.conflict ? (
        <>
          {" "}
          <Button size="sm" onClick={() => void reloadAfterConflict()}>
            {pe("conflict_reload")}
          </Button>
        </>
      ) : null}
    </Notice>
  ) : null;

  const panelItems = (
    <>
      {selectionCount === 0 ? <p className={styles.panelEmpty}>{pe("panel_empty")}</p> : null}
      {(
        [
          ["tools", pe("panel_tools"), tools.map((ref) => ({ key: ref, name: names.tool(ref), group: groupLabelOf.get(ref), remove: () => toggleTool(ref, false), isNew: Boolean(baseline) && !baseline!.tool_refs.includes(ref), reason: refusedTools.has(ref) ? refusedText(refusedTools.get(ref)!) : keptReason.get(ref) }))],
          [
            "skills",
            pe("panel_skills"),
            skills.map((grant) => ({
              key: grant.skill_ref.id,
              name: names.skill(grant.skill_ref.id),
              group: groupLabelOf.get(grant.skill_ref.id),
              remove: () => toggleSkill(grant, false),
              isNew: Boolean(baseline) && !baseline!.skill_grants.some((item) => item.skill_ref.id === grant.skill_ref.id),
              reason: refusedSkills.has(grant.skill_ref.id) ? refusedText("unavailable") : keptReason.get(grant.skill_ref.id),
            })),
          ],
        ] as const
      ).map(([key, title, items]) =>
        items.length ? (
          <div key={key} className={styles.panelKind}>
            <h3 className={styles.panelKindTitle}>{title}</h3>
            <ul className={styles.panelList}>
              {items.map((item) => (
                <li key={item.key} className={styles.panelItem} data-refused={item.reason && (refusedTools.has(item.key) || refusedSkills.has(item.key)) ? "" : undefined}>
                  <span className={styles.panelItemText}>
                    <span className={styles.panelItemName}>
                      {item.name}
                      {item.isNew ? (
                        <Badge tone="accent" size="sm" className={styles.newBadge}>
                          {pe("new_badge")}
                        </Badge>
                      ) : null}
                    </span>
                    {item.reason ? <span className={styles.panelReason}>{item.reason}</span> : item.group ? <span className={styles.panelGroup}>{item.group}</span> : null}
                  </span>
                  {editable ? <IconButton size="sm" icon={<X size={14} />} label={pe("remove", { name: item.name })} onClick={item.remove} /> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null,
      )}
    </>
  );

  const panelTitle = <span className={styles.panelTitle}>{pe("panel_title", { count: selectionCount })}</span>;
  const panelSummary = pe("panel_summary", { tools: tools.length, skills: skills.length });

  const panel = (
    <aside className={styles.aside} aria-label={pe("panel_label")}>
      {failureNotice}
      {phone ? (
        <Disclosure appearance="row" summary={panelTitle} meta={panelSummary} data-testid="plugin-editor-panel">
          <div className={styles.panelBody}>{catalog ? panelItems : <LoadingSkeleton rows={2} label={t("resources_loading")} />}</div>
        </Disclosure>
      ) : (
        <section className={styles.card} data-testid="plugin-editor-panel">
          <div className={styles.cardHead}>
            {panelTitle}
            <span className={styles.panelSummary}>{panelSummary}</span>
          </div>
          <div className={styles.panelBody}>{catalog || readOnly ? panelItems : <LoadingSkeleton rows={3} label={t("resources_loading")} />}</div>
        </section>
      )}
      {checks.length ? (
        <section className={styles.card} aria-labelledby={`${ids}-checks`} data-testid="plugin-editor-checks">
          <h2 className={styles.cardHead} id={`${ids}-checks`}>
            <span className={styles.panelTitle}>{pe("checks_title")}</span>
          </h2>
          <ul className={styles.checks}>
            {checks.map((item, index) => (
              <li key={`${item.kind}:${index}`} className={item.kind === "newer_skill" ? styles.checkWarn : styles.check}>
                {checkText(item)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </aside>
  );

  const groupAction = (selectable: string[], selected: ReadonlySet<string>, onAll: (on: boolean) => void) => {
    if (filtering || !editable || !selectable.length) return null;
    const all = selectable.every((ref) => selected.has(ref));
    return (
      <Button size="sm" variant="plain" onClick={() => onAll(!all)}>
        {all ? pe("select_none") : pe("select_all")}
      </Button>
    );
  };
  const groupCount = (group: { refs?: string[]; ids?: string[]; kept: boolean; rows: unknown[] }, selected: ReadonlySet<string>) => {
    const refs = group.refs ?? group.ids ?? [];
    return group.kept ? pe("kept_count", { count: group.rows.length }) : pe("group_count", { selected: refs.filter((ref) => selected.has(ref)).length, total: refs.length });
  };

  const riskText = (row: ToolRowView) => tt(`risk_${row.row.risk}` as never);
  const toolsSection = () => {
    const groups = toolGroupsView.map((group) => ({ group, rows: group.rows.filter(toolShown) })).filter((item) => !filtering || item.rows.length);
    const label = pe("tools_table");
    const selectableRefs = (group: ToolGroupView) => group.rows.filter((row) => row.selectable).map((row) => row.ref);
    const setGroup = (group: ToolGroupView) => (on: boolean) => {
      const refs = selectableRefs(group);
      setTools(on ? [...tools, ...refs.filter((ref) => !selectedTools.has(ref))] : tools.filter((ref) => !refs.includes(ref)));
    };
    const offered = toolGroupsView.filter((group) => !group.kept).reduce((sum, group) => sum + group.refs.length, 0);
    const heading = (
      <h3 className={styles.tableHeading}>
        {pe("tools_heading")} <small>{pe("heading_count", { selected: tools.length, total: offered })}</small>
      </h3>
    );
    if (!groups.length) {
      return (
        <section className={styles.tableSection} aria-label={label}>
          {heading}
          <p className={styles.noMatch} role="status">
            {filtering ? (needle ? t("no_match", { query: needle }) : pe("no_match_filters")) : pe("no_tools")}
          </p>
        </section>
      );
    }
    return (
      <section className={styles.tableSection} aria-label={label}>
        {heading}
        {phone || hosted ? (
          groups.map(({ group, rows }) => {
            const open = isOpen(group.key, group.refs);
            return (
              <div key={group.key} className={styles.listGroup}>
                <div className={styles.listGroupHead}>
                  <button type="button" className={styles.listGroupToggle} aria-expanded={open} onClick={() => setOpen(group.key)(!open)} disabled={filtering}>
                    <DisclosureChevron open={open} />
                    <span className={styles.listGroupText}>
                      <span className={styles.listGroupTitle}>{group.title}</span>
                      <span className={styles.listGroupMeta}>{[group.kind, groupCount(group, selectedTools), group.note].filter(Boolean).join(" · ")}</span>
                    </span>
                  </button>
                  {group.kept ? null : groupAction(selectableRefs(group), selectedTools, setGroup(group))}
                </div>
                {open ? (
                  <ListRows label={group.title}>
                    {rows.map((row) => (
                      <ListRow
                        key={row.ref}
                        leading={
                          <Checkbox
                            checked={selectedTools.has(row.ref)}
                            onCheckedChange={(on) => toggleTool(row.ref, on)}
                            disabled={!editable || (!row.selectable && !selectedTools.has(row.ref))}
                            disabledReason={row.lockedText ?? undefined}
                            aria-label={pe("select_item", { name: row.row.name })}
                          />
                        }
                        title={row.row.name}
                        subtitle={row.row.description || undefined}
                        meta={[riskText(row), ...(row.row.approvalRequired ? [pd("approval_required")] : [])].join(" · ")}
                        status={row.state}
                        selected={selectedTools.has(row.ref)}
                        muted={!row.selectable}
                      />
                    ))}
                  </ListRows>
                ) : null}
              </div>
            );
          })
        ) : (
          <Table label={label} className={styles.selectTable} fixed columns={TOOL_COLUMNS}>
            <thead>
              <tr>
                <th scope="col" className="ui-table-select">
                  <span className="sr-only">{pe("col_select")}</span>
                </th>
                <th scope="col">{tt("col_tool")}</th>
                <th scope="col">{pd("col_risk")}</th>
                <th scope="col">{pd("col_approval")}</th>
                <th scope="col">{pd("col_state")}</th>
              </tr>
            </thead>
            {groups.map(({ group, rows }) => {
              const open = isOpen(group.key, group.refs);
              return (
                <tbody key={group.key} aria-label={group.title}>
                  <TableGroupRow
                    colSpan={5}
                    title={group.title}
                    kind={group.kind}
                    count={groupCount(group, selectedTools)}
                    note={group.note}
                    open={open}
                    onOpenChange={filtering ? undefined : setOpen(group.key)}
                    actions={group.kept ? null : groupAction(selectableRefs(group), selectedTools, setGroup(group))}
                  />
                  {open
                    ? rows.map((row) => (
                        <tr key={row.ref} aria-selected={selectedTools.has(row.ref) ? true : undefined} className={row.selectable ? undefined : styles.lockedRow} data-refused={refusedTools.has(row.ref) ? "" : undefined}>
                          <TableSelectCell
                            checked={selectedTools.has(row.ref)}
                            onChange={(on) => toggleTool(row.ref, on)}
                            label={pe("select_item", { name: row.row.name })}
                            disabled={!editable || (!row.selectable && !selectedTools.has(row.ref))}
                            disabledReason={row.lockedText ?? undefined}
                          />
                          <td>
                            <span className={row.row.mono ? `${styles.cellMain} ${styles.mono}` : styles.cellMain}>{row.row.name}</span>
                            {row.row.description ? (
                              <span className={styles.cellSub} title={row.row.description}>
                                {row.row.description}
                              </span>
                            ) : null}
                          </td>
                          <td className={styles.nowrap}>{riskText(row)}</td>
                          <td className={styles.nowrap}>{row.row.approvalRequired ? pd("approval_required") : "—"}</td>
                          <td>{refusedTools.has(row.ref) ? <span className={styles.refusedText}>{refusedText(refusedTools.get(row.ref)!)}</span> : row.state}</td>
                        </tr>
                      ))
                    : null}
                </tbody>
              );
            })}
          </Table>
        )}
      </section>
    );
  };

  const versionCell = (row: SkillRowView): ReactNode => {
    if (newer.includes(row.id) && selectedSkills.has(row.id)) {
      return (
        <>
          <Badge tone="warning" size="sm">
            {pe("newer_badge")}
          </Badge>
          <span className={styles.cellSub}>{pe("newer_note")}</span>
        </>
      );
    }
    if (row.row.missing) return "—";
    if (row.row.kind === "builtin") return pd("skill_version_builtin");
    const approved = listDate(row.row.approvedAt);
    return approved ? <span title={approved.title}>{pd("skill_version_approved", { date: approved.label })}</span> : pd("skill_version_reviewed");
  };
  const authorCell = (row: SkillRowView) => (row.row.missing ? "—" : row.row.kind === "builtin" ? pd("author_builtin") : row.row.author || "—");
  const linkedCell = (row: SkillRowView): ReactNode =>
    row.row.linkedTools.length ? (
      <ul className={styles.plainList}>
        {row.row.linkedTools.map((tool) => (
          <li key={tool.ref}>
            {names.tool(tool.ref)}
            {selectedSkills.has(row.id) && !tool.inPlugin ? <span className={styles.cellSub}>{pe("linked_missing")}</span> : null}
          </li>
        ))}
      </ul>
    ) : (
      "—"
    );

  const skillsSection = () => {
    const groups = skillGroupsView.map((group) => ({ group, rows: group.rows.filter(skillShown) })).filter((item) => !filtering || item.rows.length);
    const label = pe("skills_table");
    const setGroup = (group: SkillGroupView) => (on: boolean) => {
      setField({
        skills: on
          ? [...skills, ...group.rows.filter((row) => !selectedSkills.has(row.id)).map((row) => row.grant)]
          : skills.filter((grant) => !group.ids.includes(grant.skill_ref.id)),
      });
    };
    const offered = skillGroupsView.filter((group) => !group.kept).reduce((sum, group) => sum + group.ids.length, 0);
    const heading = (
      <h3 className={styles.tableHeading}>
        {pe("skills_heading")} <small>{pe("heading_count", { selected: skills.length, total: offered })}</small>
      </h3>
    );
    if (!groups.length) {
      return (
        <section className={styles.tableSection} aria-label={label}>
          {heading}
          <p className={styles.noMatch} role="status">
            {filtering ? (needle ? t("no_match", { query: needle }) : pe("no_match_filters")) : pe("no_skills")}
          </p>
        </section>
      );
    }
    return (
      <section className={styles.tableSection} aria-label={label}>
        {heading}
        {phone || hosted ? (
          groups.map(({ group, rows }) => {
            const open = isOpen(group.key, group.ids);
            return (
              <div key={group.key} className={styles.listGroup}>
                <div className={styles.listGroupHead}>
                  <button type="button" className={styles.listGroupToggle} aria-expanded={open} onClick={() => setOpen(group.key)(!open)} disabled={filtering}>
                    <DisclosureChevron open={open} />
                    <span className={styles.listGroupText}>
                      <span className={styles.listGroupTitle}>{group.title}</span>
                      <span className={styles.listGroupMeta}>{groupCount(group, selectedSkills)}</span>
                    </span>
                  </button>
                  {group.kept ? null : groupAction(group.ids, selectedSkills, setGroup(group))}
                </div>
                {open ? (
                  <ListRows label={group.title}>
                    {rows.map((row) => (
                      <ListRow
                        key={row.id}
                        leading={
                          <Checkbox
                            checked={selectedSkills.has(row.id)}
                            onCheckedChange={(on) => toggleSkill(row.grant, on)}
                            disabled={!editable || (group.kept && !selectedSkills.has(row.id))}
                            aria-label={pe("select_item", { name: row.row.name })}
                          />
                        }
                        title={row.row.name}
                        subtitle={row.row.description || undefined}
                        meta={authorCell(row)}
                        status={versionCell(row)}
                        selected={selectedSkills.has(row.id)}
                      />
                    ))}
                  </ListRows>
                ) : null}
              </div>
            );
          })
        ) : (
          <Table label={label} className={styles.selectTable} fixed columns={SKILL_COLUMNS}>
            <thead>
              <tr>
                <th scope="col" className="ui-table-select">
                  <span className="sr-only">{pe("col_select")}</span>
                </th>
                <th scope="col">{pd("col_skill")}</th>
                <th scope="col">{pd("col_author")}</th>
                <th scope="col">{pd("col_skill_version")}</th>
                <th scope="col">{pd("col_linked_tools")}</th>
              </tr>
            </thead>
            {groups.map(({ group, rows }) => {
              const open = isOpen(group.key, group.ids);
              return (
                <tbody key={group.key} aria-label={group.title}>
                  <TableGroupRow
                    colSpan={5}
                    title={group.title}
                    count={groupCount(group, selectedSkills)}
                    note={group.kept ? pe("kept_note") : null}
                    open={open}
                    onOpenChange={filtering ? undefined : setOpen(group.key)}
                    actions={group.kept ? null : groupAction(group.ids, selectedSkills, setGroup(group))}
                  />
                  {open
                    ? rows.map((row) => (
                        <tr key={row.id} aria-selected={selectedSkills.has(row.id) ? true : undefined} data-refused={refusedSkills.has(row.id) ? "" : undefined}>
                          <TableSelectCell
                            checked={selectedSkills.has(row.id)}
                            onChange={(on) => toggleSkill(row.grant, on)}
                            label={pe("select_item", { name: row.row.name })}
                            disabled={!editable || (group.kept && !selectedSkills.has(row.id))}
                          />
                          <td>
                            <span className={row.row.missing ? `${styles.cellMain} ${styles.mono}` : styles.cellMain}>{row.row.name}</span>
                            {refusedSkills.has(row.id) ? (
                              <span className={styles.refusedText}>{refusedText("unavailable")}</span>
                            ) : group.kept ? (
                              <span className={styles.cellSub}>{t("unavailable_reason")}</span>
                            ) : row.row.description ? (
                              <span className={styles.cellSub} title={row.row.description}>
                                {row.row.description}
                              </span>
                            ) : null}
                          </td>
                          <td>{authorCell(row)}</td>
                          <td>{versionCell(row)}</td>
                          <td>{linkedCell(row)}</td>
                        </tr>
                      ))
                    : null}
                </tbody>
              );
            })}
          </Table>
        )}
      </section>
    );
  };

  const readOnlyContents = () => {
    const teamTools = tools.filter((ref) => ref.startsWith("teammcp."));
    const builtinTools = tools.filter((ref) => !ref.startsWith("teammcp."));
    const groups: Array<[string, string[]]> = [
      [t("readonly_team_tools"), teamTools.map((ref) => readableToolRef(ref, locale))],
      [t("readonly_builtin_tools"), builtinTools.map((ref) => readableToolRef(ref, locale))],
      [pe("panel_skills"), skills.map((grant) => grant.skill_ref.name)],
    ];
    return (
      <section className={styles.readOnly} aria-label={t("selected_resources")}>
        <p>{t("read_only")}</p>
        {groups
          .filter(([, items]) => items.length)
          .map(([title, items]) => (
            <div key={title}>
              <h3 className={styles.panelKindTitle}>{title}</h3>
              <ul className={styles.plainList}>
                {items.map((item, index) => (
                  <li key={`${item}:${index}`}>{item}</li>
                ))}
              </ul>
            </div>
          ))}
      </section>
    );
  };

  const selection = readOnly ? (
    readOnlyContents()
  ) : (
    <section className={styles.selection} aria-labelledby={`${ids}-resources`}>
      <h2 className={styles.sectionTitle} id={`${ids}-resources`}>
        {t("resources_title")}
      </h2>
      <p className={styles.sectionLead}>{pe("resources_lead")}</p>
      {fieldErrors.resources ? (
        <p className="settings-field__error" role="alert">
          {fieldErrors.resources}
        </p>
      ) : null}
      {catalog ? (
        <>
          <div className={styles.toolbar} role="toolbar" aria-label={pe("toolbar_label")}>
            <SearchField label={pe("search_label")} placeholder={pe("search_placeholder")} value={query} onChange={setQuery} />
            <SegmentedControl<View> value={view} onValueChange={setView} aria-label={pe("view_label")}>
              <Segment value="all">{pe("view_all")}</Segment>
              <Segment value="tools">{pe("view_tools")}</Segment>
              <Segment value="skills">{pe("view_skills")}</Segment>
            </SegmentedControl>
            {view !== "skills" ? (
              <FilterMenuButton<RiskFilter>
                value={risk}
                options={riskOptions}
                onChange={setRisk}
                format={(value) => tt("filter_risk", { value })}
                menuLabel={tt("menu_risk")}
                active={risk !== "all"}
                testId="plugin-editor-risk"
              />
            ) : null}
            <span className={styles.toolbarEnd}>
              <Checkbox checked={selectedOnly} onCheckedChange={setSelectedOnly} label={pe("selected_only")} />
            </span>
          </div>
          {view !== "skills" ? toolsSection() : null}
          {view !== "tools" ? skillsSection() : null}
        </>
      ) : catalogError ? (
        <EmptyState
          kind="error"
          layout="inline"
          title={catalogError}
          primaryAction={{ label: common("retry"), onClick: () => void loadCatalog() }}
          aside={<ErrorDiagnosticsInline error={catalogCause} surface="settings" />}
        />
      ) : (
        <LoadingSkeleton rows={6} label={t("resources_loading")} />
      )}
    </section>
  );

  const templates = templateResult?.templates;
  const fields = (
    <div className={styles.fieldsCard}>
      {creating && templates?.length ? (
        <div className={styles.templateRow}>
          <Field id={templateId} label={pe("template_label")}>
            <Select
              value={template}
              onValueChange={(value) => void applyTemplate(value)}
              options={[{ value: "", label: t("template_blank") }, ...templates.map((item) => ({ value: item.id, label: t(`templates.${item.kind}.option`, { connection: item.connection_name }) }))]}
            />
          </Field>
        </div>
      ) : null}
      {creating && templateResult?.notion_setup_required ? (
        <p className={styles.templateNote}>
          {t("notion_setup_required")} <CapabilityLink href={TEAM_CONNECTIONS_PATH}>{t("notion_setup_action")}</CapabilityLink>
        </p>
      ) : null}
      {creating && templateError ? (
        <p className={styles.templateNote} role="status">
          {templateError}{" "}
          <Button size="sm" onClick={() => setTemplateError("")}>
            {common("retry")}
          </Button>
        </p>
      ) : null}
      <Field id={nameId} label={t("name")} hint={pe("name_hint")} error={fieldErrors.name} required>
        <Input
          value={name}
          maxLength={80}
          onValueChange={(value) => {
            setField({ name: value });
            setFieldErrors((current) => ({ ...current, name: undefined }));
          }}
        />
      </Field>
      <Field id={descriptionId} label={t("description")} marker="optional">
        <Textarea value={description} maxLength={1000} rows={2} onValueChange={(value) => setField({ description: value })} />
      </Field>
    </div>
  );

  const pendingNewer = !changed && newer.length > 0 && !hosted;
  return (
    <>
      {dialog}
      {leaveDialog}
      {hosted && baseline && !readOnly ? (
        <CanvasToolbarActions>
          <Button disabled={busy} onClick={() => void changeStatus()}>
            {baseline.status === "active" ? t("disable") : t("enable")}
          </Button>
        </CanvasToolbarActions>
      ) : null}
      <form
        noValidate
        className={hosted || phone ? `${styles.form} ${styles.compact}` : styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          if (!readOnly) requestSave();
        }}
      >
        <fieldset className={styles.fieldset} disabled={busy || readOnly}>
          <div className={styles.grid}>
            <div className={styles.main}>
              {fields}
              {selection}
            </div>
            {readOnly ? null : panel}
          </div>
        </fieldset>
        <SaveBar
          dirty={changed || pendingNewer}
          saving={busy}
          failed={Boolean(failure)}
          guard={!hosted && changed}
          message={pendingNewer ? pe("savebar_newer") : undefined}
          saveDisabled={!catalog || readOnly}
          onSave={requestSave}
          onDiscard={discard}
        />
      </form>
    </>
  );
}
