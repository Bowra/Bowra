"use client";

import { SaveBar } from "@/components/ui/save-bar";
import { canvasCloseGuardOptions } from "@/components/canvas/object";
import { BEFORE_APP_NAVIGATION_EVENT, type AppNavigationDetail } from "@/lib/use-app-router";
import { useSpaceSelection } from "@/lib/use-space";
import { formatDateTime } from "@/lib/locale";
import { registerSubagentDraftNavigationGuard } from "@/lib/canvas-navigation-guard";
import type { CoachEditorSnapshot } from "@/lib/coach-canvas-target";
import type { SkillEditorPort } from "@/components/skill-drawer";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import { SearchField } from "@/components/ui/search-field";
import { Segment, SegmentedControl } from "@/components/ui/segmented-control";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { CapabilityLink } from "@/components/capabilities/capability-link";
import { PersonalMcpAgentBindings, usePersonalConnectionsForAgent } from "@/components/settings/personal-mcp-settings";
import { CapabilityPicker, pickerConnectionFromGroup, pickerSkillFromAuthoring, pickerToolFromAuthoring, type CapabilityPickerStaged } from "./capability-picker";
import { personalMcpApi, type PersonalMcpAgent } from "@/lib/personal-mcp-api";
import { DatarcMark } from "@/components/settings/data-source-icons";
import { Plus } from "lucide-react";
import { Bot } from "@/components/icons";
import { COACH_AGENT_ID } from "@/lib/coach-alignment-continue";
import { handoffAgentToNewChat } from "@/lib/composer-handoff";
import { Dialog } from "@/components/ui/dialog";
import { Tab, TabList, TabPanel, Tabs, tabPanelId } from "@/components/ui/tabs";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";

import { ErrorDiagnosticsInline } from "@/components/error-notice";
import { FeedbackPrefillPanel } from "@/components/agents/feedback-prefill-panel";
import { PromptBudgetHint } from "@/components/agents/prompt-budget-hint";
import { MAX_PROMPT_CHARS_TEAM } from "@/lib/agent-prompt-budget";
import { clearFeedbackPrefill, peekFeedbackPrefill, redraftFeedbackCandidate, stashFeedbackPrefill, type FeedbackPrefillHandoff } from "@/lib/feedback-candidates-api";
import {
  archiveAgent,
  createAgentRollback,
  getAgentEvalManager,
  getAgentForkSettings,
  getAgentAuthoringCatalog,
  getAgentWorkingCopy,
  listAgentReleases,
  getAgentVersionWorkbench,
  publishAgentWorkingCopy,
  restoreAgent,
  runAgentSafetyCheck,
  saveAgentWorkingCopy,
  setManagedAgentResourceStatus,
  updateAgentForkPolicy,
  type AgentAudienceSnapshot,
  type AgentAuthoringCatalog,
  type AgentAuthoringPrimaryCapability,
  type AgentAuthoringTool,
  type AgentExactSkillGrant,
  type AgentForkSettings,
  type AgentReleaseHistoryItem,
  type AgentSafetyCheckReport,
  type AgentWorkingCopyDetail,
} from "@/lib/agents-api";
import { ApiError } from "@/lib/api-client";
import { listTeamPlugins, type TeamPlugin } from "@/lib/team-plugins-api";
import { authoringToolMatches, keptOnlyToolRefs, toolSelectionLockedReasonKey, withoutSkillOperationToolRefs, withoutSkillOperationTools, agentResourceCounts } from "@/lib/agent-tool-selection";
import { groupToolConnections, toolConnectionId, type ToolConnectionGroup } from "@/lib/agent-tool-connections";
import { appPath } from "@/lib/base-path";
import { readReleaseSeen, releaseResultUnseen, writeReleaseSeen } from "@/lib/agent-release-seen";
import { fetchTeamDirectory, fetchTeamGroups, type DirectoryGroup, type DirectoryUser } from "@/lib/content-share-api";
import { localizedToolText, toolDisplay } from "@/lib/tool-display";
import { toolLabel } from "@/lib/tool-labels";
import { authoringSkillDescription, authoringSkillMatches, authoringSkillTitle } from "@/lib/skills-meta";
import { BackLink } from "@/components/ui/back-link";
import { agentArtworkStyle } from "./agent-artwork";
import { agentMark } from "./agent-mark";
import { AgentEvalPanel } from "./agent-eval-panel";
import type { TestChangeState } from "./agent-version-validation";
import { PluginUpdateNotice } from "./plugin-update-notice";
import { AgentLocalizationPanel } from "./agent-localization-panel";
import { AgentKnowledgeSourcesPanel } from "./agent-knowledge-sources-panel";
import { KNOWLEDGE_PLUGIN_ID, KNOWLEDGE_SEARCH_TOOL, KNOWLEDGE_TOOLS } from "@/lib/agent-knowledge-sources";
import { AgentOptionalSkillsPanel } from "./agent-optional-skills-panel";
import { optionalSkillsNeedPrivateAudience } from "@/lib/agent-runtime-extensions";
import { agentReleaseBlockedText, agentReleaseErrorKey, agentReleaseReasonKey } from "./agent-release-reason";
import { AgentTaxonomyPanel } from "./agent-taxonomy-panel";
import { AGENT_PENDING_ANCHOR, AgentVersionWorkbenchPanel } from "./agent-version-workbench";
import { AgentReleaseBar } from "./agent-release-bar";
import { releaseBarState } from "./release-bar-state";
import { useAgentReleaseBarCapability } from "@/lib/use-agent-release-bar-capability";
import { useAgentDraftTrialCapability } from "@/lib/use-agent-draft-trial-capability";
import { DRAFT_FIELD_ORDER, type DraftFieldKey } from "@/lib/agent-trial";
import { reportTrialEditorDirtyFields, reportTrialEditorSaveBlocked } from "@/lib/agent-trial-editor-state";
import type { ReleaseBarTrialHost } from "./agent-version-validation";
import { useAgentTrialLayout } from "./agent-trial-layout";
import { toast } from "@/lib/use-toast";
import { copyTextWithFallback } from "@/lib/clipboard";
import { OTHER_TOOL_GROUP, type PickerPlugin, ResourcePluginPicker, ResourceSummary, ResourceToolPicker, pluginMatches, pluginToolOwners, pluginsFromCatalog, toolGroupOrder, toolGroups, visiblePlugins } from "@/components/ui/resource-picker";
import { randomUuid } from "@/lib/random-id";
import { releaseNoteText } from "@/lib/agent-release-notes";
import { type HttpFailureReasonOptions, withHttpFailureReason } from "@/lib/user-facing-error";
import { HelpPopover } from "@/components/ui/help-popover";
import { draftFieldChip, pendingFieldProposals, pendingSuggestedCaseCount, type AgentConfigLayout } from "@/lib/agent-draft-changes";
import { AGENT_PENDING_CASES_ANCHOR } from "@/lib/agent-case-proposal-path";
import { newestOpenAiOptimizeProposal } from "@/lib/agent-optimize";
import { readRuntimeExtensions } from "@/lib/agent-runtime-extensions";
import { coachProposalIds, useAiOptimizedProposalIds } from "@/lib/use-ai-optimized-proposals";
import type { AgentVersionWorkbench } from "@/lib/agents-api";
import { ConfigGroup, ConfigRow, ConfigSubhead, FieldChip, MoreRow, RemoveButton, ShareConsequences, useKnowledgeSummary } from "./agent-config-v2";
import { useInstructionsOptimize } from "./agent-instructions-optimize";
import { Banner } from "@/components/ui/banner";
import { EmptyState } from "@/components/ui/state-block";
import { Disclosure, DisclosureChevron } from "@/components/ui/disclosure";

type AudienceMode = AgentAudienceSnapshot["effective_mode"];
/** The radio value of 暂不指定主职责: a Radio value is a string, the draft keeps null. */
const NO_PRIMARY_CAPABILITY = "";
function HostedStage({ value: _value, ...props }: HTMLAttributes<HTMLDivElement> & { value: string }) {
  return <div {...props} />;
}

export type AgentManagerTask = "config" | "evaluate" | "release";
/** `more` (更多设置) exists only in the redesigned Configure (FEATURE_AGENT_RELEASE_BAR, design §4). */
export type AgentConfigSection = "does" | "uses" | "who" | "more";

const AGENT_MANAGER_TASKS = new Set<AgentManagerTask>(["config", "evaluate", "release"]);
const AGENT_CONFIG_SECTIONS = new Set<AgentConfigSection>(["does", "uses", "who"]);
const V2_CONFIG_SECTIONS = new Set<AgentConfigSection>(["does", "uses", "who", "more"]);
// Former Configure sub-pages, by the section that now holds them.
const LEGACY_CONFIG_VIEW_SECTIONS: Record<string, AgentConfigSection> = {
  prompt: "does", capabilities: "does", resources: "uses", access: "who", market: "who",
};
// The redesigned Configure keeps the listing, copy policy and pending proposals under 更多设置.
const V2_CONFIG_VIEW_SECTIONS: Record<string, AgentConfigSection> = { ...LEGACY_CONFIG_VIEW_SECTIONS, market: "more" };
export const AGENT_HISTORY_ANCHOR = "agent-release-history";

export interface AgentManagerLocation {
  task: AgentManagerTask;
  section: AgentConfigSection | null;
  anchor: typeof AGENT_PENDING_ANCHOR | typeof AGENT_HISTORY_ANCHOR | null;
  /** The URL used an old parameter and is rewritten once, with `replace`. */
  legacy: boolean;
}

/**
 * Where a workbench URL points, including links written before the four tabs existed. `layout` "v2" is the
 * redesigned Configure, which adds `config_section=more`.
 */
export function agentManagerLocation(search: string, layout: AgentConfigLayout = "legacy"): AgentManagerLocation {
  const params = new URLSearchParams(search);
  const raw = params.get("section");
  const configView = params.get("config_view");
  const releaseView = params.get("release_view");
  const legacy = configView !== null || releaseView !== null;
  if (raw === "changes") return { task: "config", section: null, anchor: AGENT_PENDING_ANCHOR, legacy: true };
  if (raw === "history") return { task: "release", section: null, anchor: AGENT_HISTORY_ANCHOR, legacy: true };
  if (raw === "release" && releaseView === "tests") return { task: "evaluate", section: null, anchor: null, legacy: true };
  // The Automation tab was removed (design §10); its old links open Configure.
  if (raw === "automation") return { task: "config", section: null, anchor: null, legacy: true };
  const task = raw && AGENT_MANAGER_TASKS.has(raw as AgentManagerTask) ? raw as AgentManagerTask : "config";
  const requested = params.get("config_section");
  const sections = layout === "v2" ? V2_CONFIG_SECTIONS : AGENT_CONFIG_SECTIONS;
  const views = layout === "v2" ? V2_CONFIG_VIEW_SECTIONS : LEGACY_CONFIG_VIEW_SECTIONS;
  const section = task !== "config" ? null
    : requested && sections.has(requested as AgentConfigSection) ? requested as AgentConfigSection
      : configView ? views[configView] ?? null : null;
  return { task, section, anchor: null, legacy };
}

function currentManagerLocation(layout: AgentConfigLayout = "legacy"): AgentManagerLocation {
  if (typeof window === "undefined") return { task: "config", section: null, anchor: null, legacy: false };
  const location = agentManagerLocation(window.location.search, layout);
  return location.task === "config" && window.location.hash === `#${AGENT_PENDING_ANCHOR}`
    ? { ...location, anchor: AGENT_PENDING_ANCHOR } : location;
}

/** The canonical URL for a task: old parameters removed, the section or anchor kept. */
function managerTaskUrl(task: AgentManagerTask, section: AgentConfigSection | null = null, anchor: string | null = null): string {
  const url = new URL(window.location.href);
  url.searchParams.set("section", task);
  url.searchParams.delete("release_view");
  url.searchParams.delete("config_view");
  if (task === "config" && section) url.searchParams.set("config_section", section);
  else url.searchParams.delete("config_section");
  url.hash = anchor ?? "";
  return `${url.pathname}${url.search}${url.hash}`;
}

interface EditorDraft {
  displayName: string;
  description: string;
  sourceLocale: string;
  listingExtras: Record<string, unknown>;
  systemPrompt: string;
  maxIterations: number;
  capabilityProtocolBlock: boolean;
  model: string;
  outputSchema: string;
  primaryCapabilityRef: string | null;
  pluginIds: string[];
  /** Built-in Plugins (`builtin:<name>`); written only when non-empty so untouched Agents keep their version. */
  builtinPluginIds: string[];
  toolConnectionIds: string[];
  toolRefs: string[];
  skillNames: string[];
  skillGrants: AgentExactSkillGrant[];
  extensionFields: { runtime_extensions?: unknown };
  knowledgeAccess: unknown;
  audienceMode: AudienceMode;
  userIds: string[];
  groupIds: string[];
}

/** One kind of audience principal (groups, members) under its title with the count (config-form R3). */
function AudienceGroup({ id, title, count, children }: { id: string; title: string; count: number; children: ReactNode }) {
  return (
    <section className="am-release-directory-group" aria-labelledby={id}>
      <h4 id={id} className="am-release-directory-title">{title}<span>{count}</span></h4>
      <div className="am-release-directory-grid" role="group" aria-labelledby={id}>{children}</div>
    </section>
  );
}

function PersonalToolAudienceNotice({ agentId }: { agentId: string }) {
  const t = useTranslations("agents_marketplace");
  const [hasPersonalTools, setHasPersonalTools] = useState(false);

  useEffect(() => {
    let active = true;
    void personalMcpApi<{ agents: PersonalMcpAgent[] }>("/agents/bindings")
      .then(({ agents }) => {
        if (!active) return;
        const binding = agents.find((agent) => agent.id === agentId);
        if (!binding) return;
        try {
          const toolIds: unknown = JSON.parse(binding.tool_ids_json);
          setHasPersonalTools(Array.isArray(toolIds) && toolIds.some((id) => typeof id === "string"));
        } catch {
          setHasPersonalTools(false);
        }
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [agentId]);

  if (!hasPersonalTools) return null;
  return <div className="am-release-audience-personal-tools" role="status"><strong>{t("release_audience_personal_tools_title")}</strong><p>{t("release_audience_personal_tools_body")}</p></div>;
}

function ToolConnectionCard({
  group,
  selected,
  disabled,
  capabilityLabel,
  detailsLabel,
  typeLabel,
  removeHint,
  onToggle,
}: {
  group: ToolConnectionGroup;
  selected: boolean;
  disabled: boolean;
  capabilityLabel: string;
  detailsLabel: string;
  typeLabel: string;
  removeHint: string;
  onToggle: () => void;
}) {
  const isDatarc = group.tools.some((tool) => /\.datarc_(?:workspaces|schema|query)$/.test(tool.stable_ref));
  const summaryId = useId();
  // A connection that cannot be added carries its lock reason in the summary line (toolConnectionSummary), so the box
  // stays focusable and is described by that line.
  const lockReasonShown = !selected && !group.selectable && group.tools.some((tool) => !tool.selectable && tool.locked_reason);
  return <article className="am-tool-connection-card" data-selected={selected ? "true" : undefined} data-disabled={disabled ? "true" : undefined}>
    <label>
      <Checkbox name="agent-tool-connection" checked={selected} disabled={disabled} disabledReasonId={lockReasonShown ? summaryId : undefined} onCheckedChange={() => onToggle()} aria-label={group.name} />
      <span className="am-tool-connection-icon" aria-hidden="true">{isDatarc ? <DatarcMark size={25} /> : "⌁"}</span>
      <span><strong>{group.name}</strong><small id={summaryId}>{capabilityLabel}</small><em>{selected ? removeHint : typeLabel}</em></span>
    </label>
    <Disclosure className="am-tool-connection-tools" summary={detailsLabel}>
      <ul>{group.tools.map((tool) => <li key={tool.stable_ref}><strong>{localizedToolText(tool).name}</strong><span>{localizedToolText(tool).description}</span></li>)}</ul>
    </Disclosure>
  </article>;
}

function parseArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value !== "string") return [];
  try {
    const decoded = JSON.parse(value) as unknown;
    return Array.isArray(decoded) ? decoded.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function parseObjectText(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "string") {
    try {
      const decoded = JSON.parse(value) as unknown;
      return decoded && typeof decoded === "object" && !Array.isArray(decoded)
        ? JSON.stringify(decoded, null, 2)
        : "";
    } catch {
      return "";
    }
  }
  return typeof value === "object" && !Array.isArray(value)
    ? JSON.stringify(value, null, 2)
    : "";
}

function exactSkillGrants(definition: Record<string, unknown>): AgentExactSkillGrant[] {
  const exact = definition.skill_grants;
  if (!Array.isArray(exact)) return [];
  return exact.filter((entry): entry is AgentExactSkillGrant => {
    if (!entry || typeof entry !== "object") return false;
    const value = entry as Partial<AgentExactSkillGrant>;
    return Boolean(
      value.skill_ref
      && typeof value.skill_ref.name === "string"
      && typeof value.skill_ref.id === "string"
      && typeof value.revision === "string"
      && Array.isArray(value.permissions),
    );
  });
}

function skillNames(
  definition: Record<string, unknown>,
  grants: AgentExactSkillGrant[],
): string[] {
  if (grants.length) return grants.map((grant) => grant.skill_ref.name);
  return parseArray(definition.skills ?? definition.skills_json);
}

function editorDraft(
  detail: AgentWorkingCopyDetail,
  catalog: AgentAuthoringCatalog,
  availablePlugins: TeamPlugin[],
): EditorDraft {
  const source = detail.working_copy ?? detail.live;
  const definition = source.definition;
  const listing = source.listing;
  const audience = source.audience;
  const grants = exactSkillGrants(definition);
  // Stored Skill operation Tools are ignored by the server; the selected Skills grant them.
  const toolRefs = [...new Set(withoutSkillOperationToolRefs(parseArray(definition.tool_refs ?? definition.tool_refs_json)))].sort();
  const explicitConnectionIds = parseArray(definition.team_tool_connections);
  const derivedConnectionIds = catalog.tools
    .filter((tool) => toolRefs.includes(tool.stable_ref))
    .map(toolConnectionId)
    .filter((value): value is string => Boolean(value));
  const listingExtras = Object.fromEntries(
    Object.entries(listing).filter(([key]) => !["display_name", "description", "summary", "source_locale"].includes(key)),
  );
  return {
    displayName: typeof listing.display_name === "string" ? listing.display_name : detail.aggregate.name,
    description: typeof listing.description === "string"
      ? listing.description
      : typeof listing.summary === "string" ? listing.summary : "",
    sourceLocale: typeof listing.source_locale === "string" ? listing.source_locale : "zh-CN",
    listingExtras,
    systemPrompt: typeof definition.system_prompt === "string" ? definition.system_prompt : "",
    maxIterations: typeof definition.max_iterations === "number" ? definition.max_iterations : 10,
    capabilityProtocolBlock: definition.capability_protocol_block === true,
    model: typeof definition.model === "string" && catalog.model_policy.allowed_roles.includes(definition.model)
      ? definition.model
      : catalog.model_policy.effective_role,
    outputSchema: parseObjectText(definition.output_schema ?? definition.output_schema_json),
    primaryCapabilityRef: typeof definition.primary_capability_ref === "string"
      ? definition.primary_capability_ref
      : null,
    pluginIds: parseArray(definition.capability_ids).filter((id) => availablePlugins.some((item) => item.id === id)),
    builtinPluginIds: [...new Set(parseArray(definition.builtin_plugin_ids))].sort(),
    toolConnectionIds: [...new Set(explicitConnectionIds.length ? explicitConnectionIds : derivedConnectionIds)].sort(),
    toolRefs,
    skillNames: [...new Set(skillNames(definition, grants))].sort(),
    skillGrants: grants.sort((left, right) => left.skill_ref.name.localeCompare(right.skill_ref.name)),
    knowledgeAccess: structuredClone(definition.knowledge_access),
    extensionFields: Object.hasOwn(definition, "runtime_extensions")
      ? { runtime_extensions: structuredClone(definition.runtime_extensions) }
      : {},
    audienceMode: audience.effective_mode,
    userIds: [...audience.user_ids].sort(),
    groupIds: [...audience.group_ids].sort(),
  };
}

function fingerprint(value: EditorDraft): string {
  return JSON.stringify({
    ...value,
    toolConnectionIds: [...value.toolConnectionIds].sort(),
    toolRefs: [...value.toolRefs].sort(),
    skillNames: [...value.skillNames].sort(),
    skillGrants: [...value.skillGrants].sort((left, right) => left.skill_ref.name.localeCompare(right.skill_ref.name)),
    userIds: [...value.userIds].sort(),
    groupIds: [...value.groupIds].sort(),
  });
}

/** Each Configure field by the name the Owner sees, for the trial's save rule (only 工作说明 saves silently). */
const DRAFT_FIELD_GROUPS: Record<keyof EditorDraft, DraftFieldKey> = {
  systemPrompt: "instructions",
  displayName: "name",
  description: "description",
  sourceLocale: "listing",
  listingExtras: "listing",
  primaryCapabilityRef: "resources",
  pluginIds: "resources",
  builtinPluginIds: "resources",
  toolConnectionIds: "resources",
  toolRefs: "resources",
  skillNames: "resources",
  skillGrants: "resources",
  extensionFields: "resources",
  knowledgeAccess: "resources",
  audienceMode: "audience",
  userIds: "audience",
  groupIds: "audience",
  model: "advanced",
  maxIterations: "advanced",
  capabilityProtocolBlock: "advanced",
  outputSchema: "advanced",
};

/** The unsaved field groups between two `fingerprint`s of the editor draft. */
export function editorDraftDirtyFields(savedFingerprint: string, currentFingerprint: string): DraftFieldKey[] {
  if (savedFingerprint === currentFingerprint) return [];
  let saved: Record<string, unknown>;
  let current: Record<string, unknown>;
  try {
    saved = JSON.parse(savedFingerprint) as Record<string, unknown>;
    current = JSON.parse(currentFingerprint) as Record<string, unknown>;
  } catch {
    return ["advanced"];
  }
  const groups = new Set<DraftFieldKey>();
  for (const key of new Set([...Object.keys(saved), ...Object.keys(current)])) {
    if (JSON.stringify(saved[key]) === JSON.stringify(current[key])) continue;
    groups.add(DRAFT_FIELD_GROUPS[key as keyof EditorDraft] ?? "advanced");
  }
  return DRAFT_FIELD_ORDER.filter((field) => groups.has(field));
}

function errorText(error: unknown, fallback: string, options?: HttpFailureReasonOptions): string {
  return withHttpFailureReason(fallback, error, options);
}

function formatDate(value: string, locale: string): string {
  return formatDateTime(value, locale, { dateStyle: "medium" }) || value;
}

function audienceCount(draft: EditorDraft): number {
  if (draft.audienceMode !== "custom") return 0;
  return draft.userIds.length + draft.groupIds.length;
}

function localizedCapabilityText(
  capability: AgentAuthoringPrimaryCapability,
  locale: string,
): { name: string; description: string } {
  return localizedToolText(capability, locale);
}

type HostedAgentEditor = {
  readOnly: boolean;
  controllerRef: { current: SkillEditorPort | null };
  onActivate: () => void;
  onClose: () => void;
  onSaved: (title: string) => void;
};

export function AgentReleaseManager({ agentId, returnHref = "/agents/manage/created/", hosted }: {
  agentId: string; returnHref?: string; hosted?: HostedAgentEditor;
}) {
  const hostedMode = hosted !== undefined;
  // FEATURE_AGENT_RELEASE_BAR: one release bar above the tabs replaces the release cards and summaries; the
  // Canvas-hosted editor shows it as a band at its top, and keeps its own save bar.
  const releaseBarOn = useAgentReleaseBarCapability();
  // The same switch reorders Configure into five sections (design §4, slices-2-5-tech-design §3).
  const layout: AgentConfigLayout = releaseBarOn ? "v2" : "legacy";
  const configV2 = layout === "v2";
  const [releaseBarSlot, setReleaseBarSlot] = useState<HTMLDivElement | null>(null);
  // FEATURE_AGENT_DRAFT_TRIAL_V1 extends the release bar: 试用草稿 and 测试用例 › 试用记录.
  const trialOn = useAgentDraftTrialCapability() && releaseBarOn;
  const trialLayout = useAgentTrialLayout();
  const [trialListSlot, setTrialListSlot] = useState<HTMLDivElement | null>(null);
  const [safetyTestRequest, setSafetyTestRequest] = useState(0);
  const mounted = useRef(true);
  const loadRequest = useRef(0);
  const navigationIntent = useRef(0);
  const approvedInput = useRef<string | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; loadRequest.current += 1; navigationIntent.current += 1; }; }, []);
  const toolT = useTranslations("settings.subagents");
  const t = useTranslations("agents_marketplace");
  const tCommon = useTranslations("common");
  const v2t = useTranslations("agent_config_v2");
  const v2c = useTranslations("agent_cases_v2");
  const navT = useTranslations("sidebar.centers");
  const pickerT = useTranslations("resource_picker");
  const { confirm, dialog: navigationDialog } = useConfirmDialog();
  const locale = useLocale();
  const [detail, setDetail] = useState<AgentWorkingCopyDetail | null>(null);
  const [catalog, setCatalog] = useState<AgentAuthoringCatalog | null>(null);
  const [teamPlugins, setTeamPlugins] = useState<TeamPlugin[]>([]);
  const [releases, setReleases] = useState<AgentReleaseHistoryItem[]>([]);
  const [forkSettings, setForkSettings] = useState<AgentForkSettings | null>(null);
  const [draft, setDraft] = useState<EditorDraft | null>(null);
  const [savedFingerprint, setSavedFingerprint] = useState("");
  const [safety, setSafety] = useState<AgentSafetyCheckReport | null>(null);
  const [releaseNote, setReleaseNote] = useState("");
  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [groups, setGroups] = useState<DirectoryGroup[]>([]);
  const [directoryQuery, setDirectoryQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Raw version-workbench failure: Copy diagnostics only while its corresponding error remains visible.
  const [versionErrorCause, setVersionErrorCause] = useState<{ message: string; cause: unknown } | null>(null);
  const handleVersionError = useCallback((message: string, cause?: unknown) => {
    setError(message);
    setVersionErrorCause(message && cause !== undefined ? { message, cause } : null);
  }, []);
  // This page reports every action's failure into one banner under the hero, but most actions —
  // grants, webhooks, revocation, dependency policy, proposal merges — live far below it. Dogfooding
  // 116 showed a rejected webhook URL rendered 1,174px above the button that caused it, so the
  // Owner saw nothing happen at all. Bring the banner into view whenever a new failure arrives.
  const errorBannerId = useId();
  useEffect(() => {
    if (error) document.getElementById(errorBannerId)?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }, [error, errorBannerId]);
  const [statusMessage, setStatusMessage] = useState("");
  const [confirmArchive, setConfirmArchive] = useState(false);
  // agent-feedback-loop FE batch B: one-time Adopt and prefill inbox handoff (read-and-delete, agent validation).
  // Panel gives revised body to draft only; saving/evaluation/publishing retain pipeline/gates/page (tech-design §2.3).
  const [feedbackPrefill, setFeedbackPrefill] = useState<FeedbackPrefillHandoff | null>(null);
  const [feedbackPrefillApplied, setFeedbackPrefillApplied] = useState(false);
  const [askPublish, setAskPublish] = useState(false);
  const [realigning, setRealigning] = useState(false);
  const [versionAvailability, setVersionAvailability] = useState<"checking" | "enabled" | "disabled">("checking");
  const [evalAvailability, setEvalAvailability] = useState<"checking" | "enabled" | "disabled">("checking");
  const [evalPanelVisited, setEvalPanelVisited] = useState(false);
  // Evaluate: the suite editor and the test card above it are separate panels; these keep them in step.
  const [suitesRefreshKey, setSuitesRefreshKey] = useState(0);
  const [addCaseRequest, setAddCaseRequest] = useState(0);
  const [evaluateTestState, setEvaluateTestState] = useState<TestChangeState | null>(null);
  const [activeTask, setActiveTask] = useState<AgentManagerTask>(() => hostedMode ? "config" : currentManagerLocation(layout).task);
  // "Who can use it" starts folded; a link to a section opens it. The redesigned Configure opens 谁能用 by default.
  const [closedSections, setClosedSections] = useState<ReadonlySet<AgentConfigSection>>(() => new Set(configV2 ? [] : ["who"]));
  // Redesigned Configure (FEATURE_AGENT_RELEASE_BAR): the last workbench read (field chips, AI 优化, the cases chip),
  // a counter that makes the workbench reread itself, and which 更多设置 rows and drawers are open.
  const [workbenchFacts, setWorkbenchFacts] = useState<AgentVersionWorkbench | null>(null);
  const [workbenchRefresh, setWorkbenchRefresh] = useState(0);
  const [proposalsSlot, setProposalsSlot] = useState<HTMLDivElement | null>(null);
  const [moreOpen, setMoreOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [drawer, setDrawer] = useState<"knowledge" | "methods" | "connections" | null>(null);
  const pendingAnchorRequested = useRef(false);
  // Redesigned 测试用例: unsaved case edits (release bar, leave guard), the suite editor's save, and a counter that
  // makes it reread the suite after suggested cases were accepted.
  const [casesDirty, setCasesDirty] = useState(0);
  const casesRef = useRef<{ save: () => Promise<boolean> } | null>(null);
  const [evalReloadRequest, setEvalReloadRequest] = useState(0);
  // "Advanced" under What it does (Item 4): the Owner's own toggle wins; until then it follows the Agent.
  const [advancedOpen, setAdvancedOpen] = useState<boolean | null>(null);
  const [addResourcesOpen, setAddResourcesOpen] = useState(false);
  // My Connections for the picker's 我的连接 group: loaded only while the picker is open on the full page.
  const personalForPicker = usePersonalConnectionsForAgent(agentId, configV2 && !hostedMode && addResourcesOpen);
  const [pendingCount, setPendingCount] = useState(0);
  // A result waiting on Release, and the newest one this viewer has already seen there (S5 tab marker).
  const [releaseResult, setReleaseResult] = useState<string | null>(null);
  const [releaseSeen, setReleaseSeen] = useState<string | null>(null);
  const [coachSlot, setCoachSlot] = useState<HTMLDivElement | null>(null);
  const locationApplied = useRef(false);
  useEffect(() => { setReleaseSeen(readReleaseSeen(agentId)); }, [agentId]);
  useEffect(() => {
    // Opening Release marks the current result as seen; storing its own timestamp avoids client clock skew.
    if (activeTask !== "release" || !releaseResult) return;
    writeReleaseSeen(agentId, releaseResult);
    setReleaseSeen(releaseResult);
  }, [activeTask, agentId, releaseResult]);
  // The hosted editor's own Save and Discard, for Chat's "Save and continue" (C6-e).
  const hostedActions = useRef<{ save: () => Promise<boolean>; discard: () => Promise<boolean> }>({
    save: async () => false, discard: async () => false,
  });
  const [resourceQuery, setResourceQuery] = useState("");
  const [resourceVisibleCount, setResourceVisibleCount] = useState(8);
  const fp = useTranslations("feedback_prefill");
  const { activeId: workspaceId } = useSpaceSelection();
  const archiveConfirmationRef = useRef<HTMLElement | null>(null);
  const resourceActionsRef = useRef<HTMLDivElement | null>(null);
  const localize = useCallback((key: string, fallback: string) => (
    t.has(key as never) ? t(key as never) : fallback
  ), [t]);
  const openRecommendedTask = useCallback((task: "config" | "release") => {
    if (hostedMode) return;
    const url = new URL(window.location.href);
    if (url.searchParams.has("section") || url.searchParams.get("feedback_prefill") === "1") return;
    window.history.replaceState(null, "", managerTaskUrl(task));
    setActiveTask(task);
  }, [hostedMode]);
  const revealAnchor = useCallback((id: string) => {
    window.requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView?.({ block: "start", behavior: "smooth" }));
  }, []);
  const openSection = useCallback((section: AgentConfigSection) => {
    setClosedSections((current) => {
      if (!current.has(section)) return current;
      const next = new Set(current);
      next.delete(section);
      return next;
    });
    revealAnchor(`agent-config-${section}`);
  }, [revealAnchor]);

  const inputFingerprint = draft ? fingerprint(draft) : "";
  const latestInput = useRef({ fingerprint: inputFingerprint, savedFingerprint, hosted });
  latestInput.current = { fingerprint: inputFingerprint, savedFingerprint, hosted };
  const load = useCallback(async (savedInput?: string) => {
    if (!mounted.current) return;
    const request = ++loadRequest.current;
    const original = latestInput.current;
    setLoading(true);
    try {
      const [nextDetail, nextCatalog, history, nextForkSettings, nextTeamPlugins] = await Promise.all([
        getAgentWorkingCopy(agentId),
        getAgentAuthoringCatalog(),
        listAgentReleases(agentId),
        getAgentForkSettings(agentId).catch((cause) => {
          if (cause instanceof ApiError && cause.status === 404) return null;
          throw cause;
        }),
        listTeamPlugins(),
      ]);
      if (!mounted.current || request !== loadRequest.current) return;
      // A background read cannot absorb a different baseline under retained local input.
      if (latestInput.current.fingerprint !== original.fingerprint
        || original.fingerprint !== original.savedFingerprint && original.fingerprint !== savedInput) return;
      const catalogValue = { ...nextCatalog, tools: withoutSkillOperationTools(nextCatalog.tools) };
      const nextDraft = editorDraft(nextDetail, catalogValue, nextTeamPlugins);
      setDetail(nextDetail);
      setCatalog(catalogValue);
      setTeamPlugins(nextTeamPlugins);
      setReleases(history.items);
      setForkSettings(nextForkSettings);
      setDraft(nextDraft);
      setSavedFingerprint(fingerprint(nextDraft));
      setSafety(null);
      setError(null);
    } catch (cause) {
      if (!mounted.current || request !== loadRequest.current) return;
      if (cause instanceof ApiError && [401, 403, 404].includes(cause.status) && cause.code !== "agent_release_cutover_required") {
        setDetail(null); setDraft(null); setCatalog(null);
      }
      // "No release history yet" is a deployment state, not a missing agent. The
      // backend used to answer agent_not_found here, telling the owner of a
      // catalog-visible agent that it did not exist.
      if (cause instanceof ApiError && cause.code === "agent_release_cutover_required") {
        setError(t("release_cutover_required"));
      } else {
        setError(errorText(cause, t("release_load_failed"), { read: true }));
      }
    } finally {
      if (mounted.current && request === loadRequest.current) setLoading(false);
    }
  }, [agentId, t]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (hostedMode) return;
    let cancelled = false;
    setEvalAvailability("checking");
    void getAgentEvalManager(agentId).then(() => {
      if (!cancelled) setEvalAvailability("enabled");
    }).catch((cause) => {
      if (cancelled) return;
      setEvalAvailability(cause instanceof ApiError && cause.status === 404 ? "disabled" : "enabled");
    });
    return () => { cancelled = true; };
  }, [agentId, hostedMode]);

  useEffect(() => {
    if (hostedMode || versionAvailability === "checking") return;
    const syncNavigation = (fromHistory: boolean) => {
      const requested = currentManagerLocation(layout);
      const unavailable = requested.task === "evaluate" && evalAvailability === "disabled";
      // An evaluation link falls back to Release, the closest view that is always there.
      const task = !unavailable ? requested.task : requested.task === "evaluate" ? "release" : "config";
      if (requested.legacy || unavailable) {
        window.history.replaceState(null, "", managerTaskUrl(task, task === "config" ? requested.section : null, requested.anchor));
      }
      setActiveTask(task);
      // The URL's section and anchor apply once on arrival and on Back/Forward, not each time availability
      // settles, which would reopen a section the Owner just folded.
      if (fromHistory || !locationApplied.current) {
        locationApplied.current = true;
        if (task === "config" && requested.section) openSection(requested.section);
        // Redesigned: pending proposals wait under 更多设置 › 待处理的建议; open that row before scrolling to it.
        if (configV2 && requested.anchor === AGENT_PENDING_ANCHOR) {
          pendingAnchorRequested.current = true;
          setMoreOpen((current) => new Set(current).add("proposals"));
          openSection("more");
        }
        if (requested.anchor) revealAnchor(requested.anchor);
      }
    };
    const onPopState = () => syncNavigation(true);
    syncNavigation(false);
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [evalAvailability, versionAvailability, hostedMode, openSection, revealAnchor, configV2, layout]);

  // A Coach case receipt links to the pending list (`#agent-pending-changes`). Redesigned, suggested cases wait on
  // 测试用例 instead: when only cases are pending there, the link lands on them.
  useEffect(() => {
    if (!configV2 || hostedMode || !workbenchFacts || !pendingAnchorRequested.current) return;
    pendingAnchorRequested.current = false;
    const fields = pendingFieldProposals(workbenchFacts.change_proposals ?? []).length + (workbenchFacts.member_feedback?.length ?? 0);
    if (fields || !pendingSuggestedCaseCount(workbenchFacts.change_proposals ?? []) || evalAvailability !== "enabled") return;
    window.history.replaceState(null, "", managerTaskUrl("evaluate", null, AGENT_PENDING_CASES_ANCHOR));
    setActiveTask("evaluate");
    revealAnchor(AGENT_PENDING_CASES_ANCHOR);
  }, [configV2, evalAvailability, hostedMode, revealAnchor, workbenchFacts]);

  useEffect(() => {
    if (activeTask === "evaluate" && evalAvailability === "enabled") setEvalPanelVisited(true);
  }, [activeTask, evalAvailability]);

  useEffect(() => {
    if (hostedMode) return;
    // With feedback_prefill=1, inspect without deleting: candidate already accepted, cannot re-adopt;
    // refresh/load failure must not lose draft. Explicit clear on Apply/Discard; no flag means remnant, clear directly.
    const flagged = new URLSearchParams(window.location.search).get("feedback_prefill") === "1";
    if (!flagged) {
      clearFeedbackPrefill();
      return;
    }
    const handoff = peekFeedbackPrefill(agentId);
    if (handoff?.prefill?.kind === "agent_system_prompt") setFeedbackPrefill(handoff);
  }, [agentId, hostedMode]);

  useEffect(() => {
    if (!detail?.actions.edit) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void Promise.all([
        fetchTeamDirectory(directoryQuery.trim() || undefined, 0),
        fetchTeamGroups(),
      ]).then(([directory, groupDirectory]) => {
        if (cancelled) return;
        setUsers(directory.items);
        setGroups(groupDirectory.items.filter((group) => !directoryQuery.trim()
          || group.name.toLocaleLowerCase().includes(directoryQuery.trim().toLocaleLowerCase())));
      }).catch((cause: unknown) => {
        if (!cancelled) setError(withHttpFailureReason(t("release_directory_failed"), cause, { read: true }));
      });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [detail?.actions.edit, directoryQuery]);

  const toolsByRef = useMemo(
    () => new Map(catalog?.tools.map((tool) => [tool.stable_ref, tool]) ?? []),
    [catalog],
  );
  const toolConnections = useMemo(
    () => groupToolConnections(catalog?.tools ?? []),
    [catalog],
  );
  const toolConnectionsById = useMemo(
    () => new Map(toolConnections.map((connection) => [connection.id, connection])),
    [toolConnections],
  );
  const toolConnectionSummary = (connection: ToolConnectionGroup) => {
    const locked = connection.tools.find((tool) => !tool.selectable && tool.locked_reason);
    const base = t("version_config_connection_capabilities", { count: connection.tools.length });
    return locked ? `${base} · ${toolT(toolSelectionLockedReasonKey(locked.locked_reason ?? ""))}` : base;
  };
  const skillsByName = useMemo(
    () => new Map(catalog?.skills.map((skill) => [skill.name, skill]) ?? []),
    [catalog],
  );
  // Agents follow a Skill's latest approved revision, so a revision difference is an update, not a
  // missing dependency; only a Skill that is gone or now names a different Skill is.
  const missingSkills = draft?.skillNames.filter((name) => {
    const catalogGrant = skillsByName.get(name)?.grant;
    if (!catalogGrant) return true;
    const existingGrant = draft.skillGrants.find((grant) => grant.skill_ref.name === name);
    return Boolean(existingGrant && (
      existingGrant.skill_ref.kind !== catalogGrant.skill_ref.kind
      || existingGrant.skill_ref.id !== catalogGrant.skill_ref.id
    ));
  }) ?? [];
  // A Tool the team turned off, or one this deployment lacks, is kept as selected (the run leaves it out); it is
  // neither listed nor unavailable.
  const keptOnlyTools = keptOnlyToolRefs(catalog);
  const missingTools = draft?.toolRefs.filter((ref) => !toolsByRef.has(ref) && !keptOnlyTools.has(ref)) ?? [];
  const audienceBlockedSkills = draft?.skillNames.filter((name) => {
    const skill = skillsByName.get(name);
    return skill ? !skill.allowed_audiences.includes(draft.audienceMode) : false;
  }) ?? [];
  const dirty = draft !== null && fingerprint(draft) !== savedFingerprint;
  const draftDirtyFields = useMemo(
    () => (dirty ? editorDraftDirtyFields(savedFingerprint, inputFingerprint) : []),
    [dirty, inputFingerprint, savedFingerprint],
  );
  // The Canvas editor tells a trial chat what is unsaved, for the hint above its composer.
  useEffect(() => {
    if (!hostedMode) return undefined;
    reportTrialEditorDirtyFields(agentId, draftDirtyFields);
    return () => reportTrialEditorDirtyFields(agentId, []);
  }, [agentId, draftDirtyFields, hostedMode]);
  const needsSave = dirty || !detail?.working_copy;
  const hasCapability = Boolean(
    draft?.primaryCapabilityRef
    || draft?.pluginIds.length
    || draft?.builtinPluginIds.length
    || draft?.toolConnectionIds.length
    || draft?.toolRefs.length
    || draft?.skillNames.length,
  );
  const selectedPrimaryCapability = catalog?.primary_capabilities.find(
    (capability) => capability.exact_ref === draft?.primaryCapabilityRef,
  );
  const missingPrimaryCapability = Boolean(
    draft?.primaryCapabilityRef && !selectedPrimaryCapability,
  );
  const customAudienceInvalid = draft?.audienceMode === "custom" && audienceCount(draft) === 0;
  const optionalAudienceInvalid = draft ? optionalSkillsNeedPrivateAudience(draft.extensionFields.runtime_extensions, draft.audienceMode) : false;
  const displayNameInvalid = !draft?.displayName.trim();
  const outputSchemaInvalid = useMemo(() => {
    if (!draft?.outputSchema.trim()) return false;
    try {
      const value = JSON.parse(draft.outputSchema) as unknown;
      return !value || typeof value !== "object" || Array.isArray(value);
    } catch {
      return true;
    }
  }, [draft?.outputSchema]);
  const listFormatter = useMemo(
    () => new Intl.ListFormat(locale, { style: "short", type: "conjunction" }),
    [locale],
  );
  const pickerPlugins = useMemo(() => pluginsFromCatalog(catalog?.plugins, locale), [catalog?.plugins, locale]);
  const selectedPluginIds = useMemo(
    () => new Set([...(draft?.pluginIds ?? []), ...(draft?.builtinPluginIds ?? [])]),
    [draft?.pluginIds, draft?.builtinPluginIds],
  );
  const pluginToolOwner = useMemo(() => pluginToolOwners(pickerPlugins, selectedPluginIds), [pickerPlugins, selectedPluginIds]);
  const resourceSummary = useMemo(() => {
    const tools = new Set([...(draft?.toolRefs ?? []), ...pluginToolOwner.keys()]);
    const selectedPlugins = pickerPlugins.filter((plugin) => selectedPluginIds.has(plugin.id));
    return {
      tools: tools.size,
      skills: (draft?.skillNames.length ?? 0) + selectedPlugins.reduce((total, plugin) => total + plugin.skillCount, 0),
      needsConfirmation: [...tools].filter((ref) => {
        const risk = toolsByRef.get(ref)?.risk;
        return risk === "external_write" || risk === "destructive";
      }).length,
      guidance: selectedPlugins.filter((plugin) => plugin.guidance).map((plugin) => plugin.name),
    };
  }, [draft?.toolRefs, draft?.skillNames, pickerPlugins, pluginToolOwner, selectedPluginIds, toolsByRef]);
  // The Tools this Agent can call (its own and its Plugins'), by the names the Configure picker shows: the
  // only Tools a required action on Evaluate can name.
  const evalPointTools = useMemo(() => {
    const refs = [...new Set([...(draft?.toolRefs ?? []), ...pluginToolOwner.keys()])];
    return refs.map((ref) => {
      const tool = toolsByRef.get(ref);
      return { ref, name: tool ? localizedToolText(tool).name : toolLabel(ref).name };
    }).sort((a, b) => a.name.localeCompare(b.name, locale));
  }, [draft?.toolRefs, locale, pluginToolOwner, toolsByRef]);
  const selectablePrimaryCapabilities = catalog?.primary_capabilities.filter(
    (capability) => capability.selectable || capability.exact_ref === draft?.primaryCapabilityRef,
  ) ?? [];
  const unavailablePrimaryCapabilities = catalog?.primary_capabilities.filter(
    (capability) => !capability.selectable && capability.exact_ref !== draft?.primaryCapabilityRef,
  ) ?? [];
  const selectedTools = catalog?.tools.filter((tool) => tool.source_kind === "native" && draft?.toolRefs.includes(tool.stable_ref)) ?? [];
  const selectedToolConnections = toolConnections.filter((connection) => draft?.toolConnectionIds.includes(connection.id));
  const missingToolConnections = draft?.toolConnectionIds.filter((id) => !toolConnectionsById.has(id)) ?? [];
  const selectedSkills = catalog?.skills.filter((skill) => draft?.skillNames.includes(skill.name) && !missingSkills.includes(skill.name)) ?? [];
  // One count of what the Agent can use, Plugin-provided Tools and Skills included, for every place that states it
  // (the "can do" summary, the added-resources heading and the save card), so they never disagree.
  const pickedPlugins = pickerPlugins.filter((plugin) => selectedPluginIds.has(plugin.id));
  const resourceCounts = {
    plugins: pickedPlugins.length,
    skills: pickerPlugins.length ? resourceSummary.skills : (draft?.skillNames.length ?? 0),
    tools: pickerPlugins.length ? resourceSummary.tools : selectedTools.length,
    connections: draft?.toolConnectionIds.length ?? 0,
  };
  const hasResources = resourceCounts.plugins + resourceCounts.skills + resourceCounts.tools + resourceCounts.connections > 0;
  const normalizedResourceQuery = resourceQuery.trim().toLocaleLowerCase(locale);
  const availableTools = catalog?.tools.filter((tool) => {
    if (tool.source_kind !== "native") return false;
    if (draft?.toolRefs.includes(tool.stable_ref)) return false;
    return authoringToolMatches(tool, resourceQuery, locale);
  }) ?? [];
  const availableToolConnections = toolConnections.filter((connection) => {
    if (draft?.toolConnectionIds.includes(connection.id)) return false;
    if (!normalizedResourceQuery) return true;
    const searchable = [connection.name, connection.id, ...connection.tools.flatMap((tool) => {
      const copy = localizedToolText(tool);
      return [copy.name, copy.description, tool.stable_ref];
    })].join(" ");
    return searchable.toLocaleLowerCase(locale).includes(normalizedResourceQuery);
  });
  const availableSkills = catalog?.skills.filter((skill) => {
    if (draft?.skillNames.includes(skill.name) || missingSkills.includes(skill.name)) return false;
    return authoringSkillMatches(skill, resourceQuery, locale);
  }) ?? [];
  const visibleAvailableSkills = availableSkills.slice(0, resourceVisibleCount);
  // One search over the sectioned catalog (Plugins → Tools → Skills); selected Plugins stay in the main panel.
  const pluginCanManage = Boolean(catalog?.plugins?.viewer_can_manage);
  const libraryPlugins = visiblePlugins(pickerPlugins, { canManage: pluginCanManage, selected: new Set() })
    .filter((plugin) => !selectedPluginIds.has(plugin.id) && pluginMatches(plugin, resourceQuery, locale));
  const libraryEmpty = Boolean(normalizedResourceQuery) && !libraryPlugins.length && !availableToolConnections.length && !availableTools.length && !availableSkills.length;

  // The leave guard also covers unsaved test cases on the redesigned page (S13).
  const unsavedCasesGuard = configV2 && casesDirty > 0;
  useEffect(() => {
    if (hostedMode || !dirty && !releaseNote.trim() && !unsavedCasesGuard) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const guard = (event: Event) => {
      event.preventDefault();
      const { proceed } = (event as CustomEvent<AppNavigationDetail>).detail;
      void confirm({ title: navT("discard_title"), description: navT("discard_description"), confirmLabel: navT("discard_action"), cancelLabel: navT("discard_keep") })
        .then((leave) => { if (leave) proceed(); });
    };
    window.addEventListener("beforeunload", warn);
    window.addEventListener(BEFORE_APP_NAVIGATION_EVENT, guard);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener(BEFORE_APP_NAVIGATION_EVENT, guard);
    };
  }, [dirty, releaseNote, confirm, navT, hostedMode, unsavedCasesGuard]);

  const tObject = useTranslations("canvas_object");
  const hostedState = useRef({ dirty, busy, inputFingerprint, hosted, confirm, navT, detail, tObject, name: draft?.displayName ?? "", dirtyFields: draftDirtyFields });
  hostedState.current = { dirty, busy, inputFingerprint, hosted, confirm, navT, detail, tObject, name: draft?.displayName ?? "", dirtyFields: draftDirtyFields };
  // Set below, once the reasons Configure can't be saved are known; the trial chat names it before sending.
  const hostedSaveBlocked = useRef<string | null>(null);
  useEffect(() => {
    if (!hostedMode) return;
    const hasUnsaved = () => Boolean(hostedState.current.busy
      || hostedState.current.dirty && approvedInput.current !== hostedState.current.inputFingerprint);
    const allowLeave = async (afterClose?: () => void) => {
      const intent = ++navigationIntent.current;
      const state = hostedState.current;
      if (!mounted.current || state.busy) return false;
      if (state.dirty && !await state.confirm(canvasCloseGuardOptions(state.tObject, state.name))) return false;
      if (!mounted.current || intent !== navigationIntent.current || hostedState.current.busy
        || state.inputFingerprint !== hostedState.current.inputFingerprint) return false;
      approvedInput.current = state.inputFingerprint;
      afterClose?.();
      return true;
    };
    const port: SkillEditorPort = { requestClose: (afterClose) => { void allowLeave(afterClose ?? (() => hostedState.current.hosted?.onClose())); }, capture: (): CoachEditorSnapshot | null => {
      const state = hostedState.current; const value = state.detail;
      if (!mounted.current || !value) return null;
      const copy = value.working_copy;
      return { target: { kind: "agent", id: value.agent_id, version: value.aggregate_row_version, live_release_id: value.live.release_id,
        working_copy: copy ? { id: copy.id, version: copy.row_version, base_release_id: [null, "", "None"].includes(copy.base_release_id) ? null : copy.base_release_id } : null },
        dirty: state.dirty, pending_write: state.busy !== null };
    }, save: () => hostedActions.current.save(), discard: () => hostedActions.current.discard(),
    // A trial chat saves per the trial rule before each message: only 工作说明 without asking.
    dirtyFields: () => hostedState.current.dirtyFields, saveBlockedProblem: () => hostedSaveBlocked.current };
    if (hosted?.controllerRef) hosted.controllerRef.current = port;
    const unregister = registerSubagentDraftNavigationGuard({ hasUnsaved,
      confirmLeave: async () => { if (!hasUnsaved()) return true; hostedState.current.hosted?.onActivate(); return allowLeave(); },
      cancelLeave: () => { navigationIntent.current += 1; approvedInput.current = null; },
    });
    const warn = (event: BeforeUnloadEvent) => { if (hostedState.current.dirty || hostedState.current.busy) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => { unregister(); window.removeEventListener("beforeunload", warn);
      if (hosted?.controllerRef.current === port) hosted.controllerRef.current = null; };
  }, [hostedMode, hosted?.controllerRef]);

  useEffect(() => {
    if (confirmArchive) archiveConfirmationRef.current?.focus();
  }, [confirmArchive]);

  const togglePlugin = (plugin: PickerPlugin) => {
    if (!draft) return;
    if (plugin.kind === "builtin") {
      update({ builtinPluginIds: draft.builtinPluginIds.includes(plugin.id) ? draft.builtinPluginIds.filter((id) => id !== plugin.id) : [...draft.builtinPluginIds, plugin.id].sort() });
    } else {
      update({ pluginIds: draft.pluginIds.includes(plugin.id) ? draft.pluginIds.filter((id) => id !== plugin.id) : [...draft.pluginIds, plugin.id] });
    }
  };
  const update = (values: Partial<EditorDraft>) => {
    setDraft((current) => current ? { ...current, ...values } : current);
    setSafety(null);
    setError(null);
    setAskPublish(false); // Editing prevents direct publish (evaluation gate requires saved state); hide prompt, ask again after save.
  };

  const toggleToolConnection = (connection: ToolConnectionGroup) => {
    if (!draft) return;
    const selected = draft.toolConnectionIds.includes(connection.id);
    const connectionRefs = new Set(connection.tools.map((tool) => tool.stable_ref));
    const selectableConnectionRefs = connection.tools.filter((tool) => tool.selectable).map((tool) => tool.stable_ref);
    update({
      toolConnectionIds: selected
        ? draft.toolConnectionIds.filter((id) => id !== connection.id)
        : [...draft.toolConnectionIds, connection.id].sort(),
      toolRefs: selected
        ? draft.toolRefs.filter((ref) => !connectionRefs.has(ref))
        : [...new Set([...draft.toolRefs, ...selectableConnectionRefs])].sort(),
    });
  };

  const toggle = (field: "toolRefs" | "userIds" | "groupIds", value: string) => {
    if (!draft) return;
    const current = draft[field];
    update({ [field]: current.includes(value) ? current.filter((item) => item !== value) : [...current, value].sort() });
  };

  const toggleSkill = (name: string) => {
    if (!draft || !catalog) return;
    if (draft.skillNames.includes(name)) {
      update({
        skillNames: draft.skillNames.filter((item) => item !== name),
        skillGrants: draft.skillGrants.filter((grant) => grant.skill_ref.name !== name),
      });
      return;
    }
    const namesToAdd = new Set<string>();
    const visit = (skillName: string): boolean => {
      if (draft.skillNames.includes(skillName) || namesToAdd.has(skillName)) return true;
      const skill = skillsByName.get(skillName);
      if (!skill) return false;
      namesToAdd.add(skillName);
      return (skill.required_skills ?? []).every(visit);
    };
    if (!visit(name)) {
      setError(t("release_skill_dependency_unavailable"));
      return;
    }
    const nextGrants = new Map(draft.skillGrants.map((grant) => [grant.skill_ref.name, grant]));
    for (const skillName of namesToAdd) {
      const grant = skillsByName.get(skillName)?.grant;
      if (!grant) return;
      nextGrants.set(skillName, grant);
    }
    update({
      skillNames: [...new Set([...draft.skillNames, ...namesToAdd])].sort(),
      skillGrants: [...nextGrants.values()].sort((left, right) => (
        left.skill_ref.name.localeCompare(right.skill_ref.name)
      )),
    });
  };

  /**
   * The capability picker's 加入 N 项 (capability design rule 5): every staged Plugin, Team Tool connection, built-in
   * Tool and Skill lands in the draft in one update, with the same expansion the single toggles apply (a connection
   * adds its selectable Tools; a Skill adds the Skills it requires and their grants).
   */
  const applyStagedCapabilities = (staged: CapabilityPickerStaged) => {
    if (!draft || !catalog) return;
    const kindOf = new Map(pickerPlugins.map((plugin) => [plugin.id, plugin.kind]));
    const builtinIds = staged.pluginIds.filter((id) => kindOf.get(id) === "builtin");
    const teamIds = staged.pluginIds.filter((id) => kindOf.get(id) === "team");
    const connectionRefs = staged.connectionIds.flatMap((id) => toolConnectionsById.get(id)?.tools.filter((tool) => tool.selectable).map((tool) => tool.stable_ref) ?? []);
    const namesToAdd = new Set<string>();
    let dependencyMissing = false;
    for (const name of staged.skillNames) {
      const pending = new Set<string>();
      const visit = (skillName: string): boolean => {
        if (draft.skillNames.includes(skillName) || namesToAdd.has(skillName) || pending.has(skillName)) return true;
        const skill = skillsByName.get(skillName);
        if (!skill?.grant) return false;
        pending.add(skillName);
        return (skill.required_skills ?? []).every(visit);
      };
      if (visit(name)) for (const skillName of pending) namesToAdd.add(skillName);
      else dependencyMissing = true;
    }
    const nextGrants = new Map(draft.skillGrants.map((grant) => [grant.skill_ref.name, grant]));
    for (const skillName of namesToAdd) nextGrants.set(skillName, skillsByName.get(skillName)!.grant);
    update({
      builtinPluginIds: [...new Set([...draft.builtinPluginIds, ...builtinIds])].sort(),
      pluginIds: [...new Set([...draft.pluginIds, ...teamIds])],
      toolConnectionIds: [...new Set([...draft.toolConnectionIds, ...staged.connectionIds])].sort(),
      toolRefs: [...new Set([...draft.toolRefs, ...staged.toolRefs, ...connectionRefs])].sort(),
      skillNames: [...new Set([...draft.skillNames, ...namesToAdd])].sort(),
      skillGrants: [...nextGrants.values()].sort((left, right) => left.skill_ref.name.localeCompare(right.skill_ref.name)),
    });
    if (dependencyMissing) setError(t("release_skill_dependency_unavailable"));
  };

  const buildPayload = () => {
    if (!detail || !draft || !catalog) throw new Error(t("release_load_failed"));
    let outputSchema: Record<string, unknown> | null = null;
    if (draft.outputSchema.trim()) {
      const parsed = JSON.parse(draft.outputSchema) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error(t("release_output_schema_invalid"));
      }
      outputSchema = parsed as Record<string, unknown>;
    }
    // The catalog grant already carries every permission the Skill grants (run included for a Skill
    // with scripts) at its latest approved revision; a stored grant is kept only when the catalog lacks it.
    const grants = draft.skillNames.map((name) => (
      skillsByName.get(name)?.grant
      ?? draft.skillGrants.find((grant) => grant.skill_ref.name === name)
    ));
    if (grants.some((grant) => !grant)) throw new Error(t("release_dependency_stale"));
    const selectedGrants = grants.filter((grant): grant is AgentExactSkillGrant => Boolean(grant));
    // Selecting the Python sandbox Tool requires the catalog's exact invoke grant on its built-in Skill.
    const sandboxGrant = draft.toolRefs.includes("python_sandbox") ? skillsByName.get("python_sandbox")?.grant : undefined;
    const exactGrants = sandboxGrant
      ? [...selectedGrants.filter((grant) => grant.skill_ref.name !== "python_sandbox"), sandboxGrant]
      : selectedGrants;
    const nativeToolRefs = withoutSkillOperationToolRefs(draft.toolRefs.filter((ref) => !ref.startsWith("teammcp.")));
    const resolvedConnectionToolRefs = draft.toolConnectionIds.flatMap(
      (id) => toolConnectionsById.get(id)?.tools
        .filter((tool) => tool.selectable || draft.toolRefs.includes(tool.stable_ref))
        .map((tool) => tool.stable_ref) ?? [],
    );
    const resolvedToolRefs = [...new Set([...nativeToolRefs, ...resolvedConnectionToolRefs])].sort();
    // An Agent without a stored model follows the team's effective role. Keep it unset while the role shown is
    // that default, so saving another field neither pins the role nor counts as a model change.
    const storedModel = (detail.working_copy ?? detail.live).definition.model;
    const model = draft.model && (typeof storedModel === "string" || draft.model !== catalog.model_policy.effective_role) ? draft.model : null;
    return {
      definition: {
        ...draft.extensionFields,
        ...(draft.knowledgeAccess === undefined ? {} : { knowledge_access: draft.knowledgeAccess }),
        max_iterations: draft.maxIterations,
        // Written only when on, so saving an untouched Agent keeps its definition (and version) unchanged.
        ...(draft.capabilityProtocolBlock ? { capability_protocol_block: true } : {}),
        model,
        output_schema: outputSchema,
        primary_capability_ref: draft.primaryCapabilityRef,
        capability_ids: draft.pluginIds,
        ...(draft.builtinPluginIds.length ? { builtin_plugin_ids: [...draft.builtinPluginIds].sort() } : {}),
        skill_grants: exactGrants,
        system_prompt: draft.systemPrompt,
        team_tool_connections: [...draft.toolConnectionIds].sort(),
        tool_refs: resolvedToolRefs,
      },
      listing: {
        ...draft.listingExtras,
        description: draft.description,
        display_name: draft.displayName,
        source_locale: draft.sourceLocale,
      },
      audience: {
        schema_version: 1 as const,
        effective_mode: draft.audienceMode,
        user_ids: draft.audienceMode === "custom" ? [...draft.userIds].sort() : [],
        group_ids: draft.audienceMode === "custom" ? [...draft.groupIds].sort() : [],
      },
      expected_row_version: detail.working_copy?.row_version ?? null,
    };
  };

  const save = async (): Promise<boolean> => {
    if (hosted?.readOnly || !detail || !draft || busy || !hasCapability || missingPrimaryCapability || customAudienceInvalid || optionalAudienceInvalid || displayNameInvalid || outputSchemaInvalid) return false;
    setBusy("save");
    setStatusMessage("");
    try {
      await saveAgentWorkingCopy(agentId, buildPayload());
      if (!mounted.current) return false;
      setStatusMessage(t("release_saved", { version: detail.live.release_sequence }));
      if (feedbackPrefillApplied) {
        // One journey: after adopted prefill saves, ask whether to publish now, no separate path.
        // Retain applied flag until publish/decline/discard; edit and save again after saving must ask again.
        setAskPublish(true);
      }
      await load(inputFingerprint);
      // The release bar and cards read the workbench, which says whether the saved draft was tested.
      setWorkbenchRefresh((value) => value + 1);
      if (mounted.current) latestInput.current.hosted?.onSaved(draft.displayName);
      return true;
    } catch (cause) {
      if (!mounted.current) return false;
      const releaseErrorKey = agentReleaseErrorKey(cause instanceof ApiError ? cause.code : undefined);
      const blockedText = cause instanceof ApiError ? agentReleaseBlockedText(cause, (key, values) => t(key as never, values as never)) : null;
      setError(cause instanceof ApiError && (cause.code === "approval_executor_unavailable" || cause.code === "tool_disabled_by_team" || cause.code === "tool_not_in_deployment")
        ? toolT(toolSelectionLockedReasonKey(cause.code))
        : blockedText ?? (releaseErrorKey ? t(releaseErrorKey as never) : errorText(cause, t("release_save_failed"))));
      return false;
    } finally {
      setBusy(null);
    }
  };
  const discardHosted = async (): Promise<boolean> => {
    if (!detail || !catalog || !draft) return false;
    // Nothing is closed here: the copy says the unsaved edits go and the saved draft stays.
    if (!await confirm({ ...canvasCloseGuardOptions(tObject, draft.displayName), description: t("release_bar_discard_body", { name: draft.displayName }) })) return false;
    setDraft(editorDraft(detail, catalog, teamPlugins));
    return true;
  };
  hostedActions.current = { save, discard: discardHosted };

  const checkSafety = async (): Promise<AgentSafetyCheckReport | null> => {
    const working = detail?.working_copy;
    if (!working || busy || dirty) return null;
    setBusy("safety");
    try {
      const report = await runAgentSafetyCheck(agentId, working.id, working.row_version);
      setSafety(report);
      setStatusMessage(t("release_safety_finished"));
      setError(null);
      return report;
    } catch (cause) {
      setError(errorText(cause, t("release_safety_failed")));
      return null;
    } finally {
      setBusy(null);
    }
  };

  // Whether this publish becomes a pending candidate is the server's call --
  // `requires_admin_review` comes back from the safety check.  The old guess
  // (audience === "teamwide") was wrong for `custom` as soon as the Eval gate went
  // in, and the button kept saying "Release new version" for something the server
  // queued for approval.  Before a safety check has run there is no server answer,
  // so fall back to the audience, which is all the old code ever had.
  const willRequireReview = safety?.requires_admin_review ?? draft?.audienceMode === "teamwide";
  // Only shared Agents have reviewers, so only they hear about what reviewers see and about Lead.
  const sharedAgent = draft?.audienceMode !== "private";

  const publish = async (report: AgentSafetyCheckReport | null = safety) => {
    const working = detail?.working_copy;
    if (!working || !report?.actions.publish || busy || dirty || detail.pending_candidate) return;
    setAskPublish(false);
    setFeedbackPrefillApplied(false); // Manual publish also completes journey; never keep prompting later new drafts.
    // The server freezes the candidate together with its Evaluation Plan, which
    // needs an explicit Space (data scope); without one it always answers 422
    // agent_eval_workspace_required.
    if (!workspaceId) {
      setError(t("version_workspace_required"));
      return;
    }
    setBusy("publish");
    try {
      // Once the Agent has an evaluation Policy, freezing a candidate must name it or the server refuses (409).
      let policy = workbenchFacts?.current_eval_policy_revision_id ?? null;
      try {
        policy = (await getAgentVersionWorkbench(agentId)).current_eval_policy_revision_id ?? null;
      } catch {
        /* Keep the last workbench read; the server names a conflict if it moved on. */
      }
      const result = await publishAgentWorkingCopy(
        agentId,
        {
          working_copy_id: working.id,
          expected_eval_policy_revision_id: policy,
          // Safety check increments working-copy row_version (116: 1→2); report
          // subject.working_copy_row_version is correct publish version; detail's precheck value always yields 409.
          working_copy_row_version: report.subject?.working_copy_row_version ?? working.row_version,
          release_note: releaseNote.trim() || null,
          workspace_id: workspaceId,
        },
        randomUuid(),
      );
      setReleaseNote("");
      // A prepared candidate is not live yet: it is compared and released from the Release task.
      setStatusMessage(t(result.state === "prepared" ? "release_prepared" : result.state === "pending" ? "release_submitted" : "release_published"));
      await load();
    } catch (cause) {
      // Once Agent Eval is on, every non-private release goes through review, so a
      // team with no admin hits `qualified_reviewer_unavailable` on a path that used
      // to publish directly.  The generic copy tells them to fix safety or versions,
      // which is not the problem.
      const key = agentReleaseErrorKey(cause instanceof ApiError ? cause.code : undefined);
      const blockedText = cause instanceof ApiError ? agentReleaseBlockedText(cause, (name, values) => t(name as never, values as never)) : null;
      setError(blockedText ?? (key ? t(key as never) : errorText(cause, t("release_publish_failed"))));
    } finally {
      setBusy(null);
    }
  };

  // §2.3 ⑤: handoff drafting working-copy version ≠ current → baseline mismatch, panel read-only;
  // Realign with new baseline reruns server coach against current baseline, replacing handoff.
  const feedbackPrefillStale = Boolean(
    feedbackPrefill
    && feedbackPrefill.base.working_copy_row_version != null
    && detail?.working_copy
    && Number(feedbackPrefill.base.working_copy_row_version) !== detail.working_copy.row_version,
  );
  const realignFeedbackPrefill = async () => {
    if (!feedbackPrefill || realigning) return;
    setRealigning(true);
    try {
      const result = await redraftFeedbackCandidate(feedbackPrefill.candidate_id);
      if (!result.prefill || result.prefill.kind !== "agent_system_prompt") {
        setError(fp(result.degrade_reason ? `degrade_${result.degrade_reason}` as never : "realign_failed"));
        return;
      }
      const next: FeedbackPrefillHandoff = { ...feedbackPrefill, prefill: result.prefill, base: result.base ?? {} };
      stashFeedbackPrefill(next);
      setFeedbackPrefill(next);
      setError(null);
    } catch (cause) {
      setError(errorText(cause, fp("realign_failed")));
    } finally {
      setRealigning(false);
    }
  };

  // Publish-now followup retains evaluation/publishing pipeline order (safety → publish), just removes journey break.
  const publishFromPrompt = async () => {
    const report = await checkSafety();
    if (report?.actions.publish) await publish(report);
    setAskPublish(false);
    setFeedbackPrefillApplied(false);
  };

  const changeResourceStatus = async (status: "enabled" | "disabled") => {
    if (!detail || busy) return;
    if (dirty) {
      setError(t("release_save_before_resource_action"));
      return;
    }
    setBusy("status");
    try {
      await setManagedAgentResourceStatus(agentId, status, detail.aggregate_row_version);
      setStatusMessage(t(status === "enabled" ? "release_agent_enabled" : "release_agent_disabled"));
      await load();
    } catch (cause) {
      setError(errorText(cause, t("action_failed")));
    } finally {
      setBusy(null);
    }
  };

  const changeForkPolicy = async (policy: AgentForkSettings["policy"]["policy"]) => {
    if (!forkSettings || busy) return;
    setBusy("fork-policy");
    try {
      const next = await updateAgentForkPolicy(
        agentId,
        policy,
        forkSettings.policy.row_version,
      );
      setForkSettings((current) => current ? {
        ...current,
        policy: {
          policy: next.policy,
          row_version: next.row_version,
          updated_at: next.updated_at,
        },
      } : current);
      setStatusMessage(t("fork_policy_saved"));
      setError(null);
    } catch (cause) {
      setError(errorText(cause, t("fork_policy_failed")));
    } finally {
      setBusy(null);
    }
  };

  const archive = async () => {
    if (!detail || busy) return;
    if (dirty) {
      setConfirmArchive(false);
      setError(t("release_save_before_resource_action"));
      return;
    }
    setBusy("archive");
    try {
      const result = await archiveAgent(agentId, detail.aggregate_row_version);
      setConfirmArchive(false);
      setStatusMessage(t("release_archived", { count: result.paused_schedule_count }));
      await load();
    } catch (cause) {
      setError(errorText(cause, t("release_archive_failed")));
    } finally {
      setBusy(null);
    }
  };

  const restore = async () => {
    if (!detail || busy) return;
    setBusy("restore");
    try {
      await restoreAgent(agentId, detail.aggregate_row_version);
      setStatusMessage(t("release_restored"));
      await load();
    } catch (cause) {
      setError(errorText(cause, t("release_restore_failed")));
    } finally {
      setBusy(null);
    }
  };

  const rollback = async (release: AgentReleaseHistoryItem) => {
    if (!detail || busy || detail.pending_candidate) return;
    setAskPublish(false);
    setFeedbackPrefillApplied(false);
    if (dirty) {
      setError(t("release_save_before_resource_action"));
      return;
    }
    setBusy(`rollback:${release.release_id}`);
    try {
      await createAgentRollback(
        agentId,
        release.release_id,
        detail.aggregate_row_version,
        detail.working_copy?.row_version ?? null,
      );
      setStatusMessage(t("release_rollback_ready", { version: release.release_sequence }));
      await load();
    } catch (cause) {
      setError(errorText(cause, t("release_rollback_failed")));
    } finally {
      setBusy(null);
    }
  };

  // What each section still needs before the draft can be saved; the redesigned layout holds the output contract
  // under 它做什么 › 高级 (S10).
  const missingDependency = Boolean(missingTools.length || missingSkills.length || missingToolConnections.length);
  const sectionProblems: Record<AgentConfigSection, string | null> = {
    does: displayNameInvalid ? t("release_display_name_required") : missingPrimaryCapability ? t("release_primary_unavailable")
      : configV2 && outputSchemaInvalid ? t("release_output_schema_invalid") : null,
    uses: !hasCapability ? t("release_capability_required")
      : missingDependency ? t("release_dependency_stale")
        : audienceBlockedSkills.length ? t("release_personal_skill_private_only") : null,
    who: customAudienceInvalid ? t("release_custom_required") : !configV2 && outputSchemaInvalid ? t("release_output_schema_invalid") : null,
    more: null,
  };
  const saveBlockedNow = !hasCapability || missingPrimaryCapability || customAudienceInvalid || optionalAudienceInvalid || displayNameInvalid || outputSchemaInvalid
    || missingDependency || audienceBlockedSkills.length > 0;
  const firstProblemSection = (["does", "uses", "who"] as const).find((section) => sectionProblems[section]) ?? null;
  const saveBlockedInfo = saveBlockedNow
    ? { problem: firstProblemSection ? sectionProblems[firstProblemSection]! : t("release_bar_meta_unsaved_blocked"), section: firstProblemSection ?? "uses" as const }
    : null;
  hostedSaveBlocked.current = saveBlockedInfo?.problem ?? null;
  // A trial chat beside the Canvas editor names this reason above its composer instead of promising a save (G8).
  const hostedSaveBlockedProblem = hostedMode ? saveBlockedInfo?.problem ?? null : null;
  useEffect(() => {
    if (!hostedMode) return undefined;
    reportTrialEditorSaveBlocked(agentId, hostedSaveBlockedProblem);
    return () => reportTrialEditorSaveBlocked(agentId, null);
  }, [agentId, hostedMode, hostedSaveBlockedProblem]);

  // Redesigned Configure: field chips and the AI 优化 strip label read the same AI 优化 proposal ids.
  const aiProposalIds = useAiOptimizedProposalIds(agentId, coachProposalIds(workbenchFacts?.draft_changes), workbenchFacts?.change_proposals ?? [], configV2);
  const knowledgeSummary = useKnowledgeSummary(agentId, draft?.knowledgeAccess, configV2);
  const selectedPluginNames = pickedPlugins.length
    ? pickedPlugins.map((plugin) => plugin.name)
    : teamPlugins.filter((plugin) => draft?.pluginIds.includes(plugin.id)).map((plugin) => plugin.name);
  const optimize = useInstructionsOptimize({
    agentId,
    agentName: draft?.displayName || detail?.aggregate.name || "",
    enabled: configV2 && Boolean(detail && draft) && detail?.aggregate.lifecycle_state !== "archived" && Boolean(detail?.actions.edit)
      && !hosted?.readOnly && versionAvailability === "enabled",
    text: draft?.systemPrompt ?? "",
    dirtyFields: draftDirtyFields,
    hasDraft: Boolean(detail?.working_copy),
    save,
    saveBlocked: saveBlockedInfo,
    onOpenSection: openSection,
    live: `v${detail?.live.release_sequence ?? 0}`,
    // Facts come from the page's own state, never from the text (§3.2).
    facts: async () => ({
      tools: evalPointTools.map((tool) => tool.name),
      plugins: selectedPluginNames,
      skills: selectedSkills.map((skill) => authoringSkillTitle(skill, locale)),
      knowledge: knowledgeSummary.available ? knowledgeSummary.names : [],
    }),
    pending: configV2 ? newestOpenAiOptimizeProposal(workbenchFacts?.change_proposals) : null,
    onChanged: async (afterApply) => {
      await load(afterApply ? latestInput.current.fingerprint : undefined);
      setWorkbenchRefresh((value) => value + 1);
    },
  });

  if (loading && !detail) {
    return <div className="am-page am-release-page" aria-busy="true"><div className="am-detail-loading" /></div>;
  }
  if (!detail || !draft || !catalog) {
    return <div className="am-page am-release-page"><BackLink href={returnHref} label={t("back_to_manage")} /><Banner tone="error" actions={<Button size="sm" onClick={() => void load()}>{t("retry")}</Button>}>{error ?? t("release_load_failed")}</Banner></div>;
  }

  const archived = detail.aggregate.lifecycle_state === "archived";
  // Knowledge sources take effect only when the draft being edited (unsaved changes count) has a knowledge Tool: its own
  // Tools or its Plugins' (IA P1 tech design §8). Otherwise the knowledge row and panel say so, and where it is added.
  const draftToolRefs = new Set([
    ...draft.toolRefs,
    ...pluginToolOwner.keys(),
    ...(pickerPlugins.length ? [] : teamPlugins.filter((plugin) => draft.pluginIds.includes(plugin.id)).flatMap((plugin) => plugin.tool_refs)),
  ]);
  const knowledgeSearchWarning = [...draftToolRefs].some((ref) => KNOWLEDGE_TOOLS.has(ref)) ? null : t("knowledge_sources_search_missing", {
    plugin: pickerPlugins.find((plugin) => plugin.kind === "builtin" && plugin.tools.includes(KNOWLEDGE_SEARCH_TOOL))?.name ?? t("knowledge_sources_search_plugin"),
    section: configV2 ? v2t("section_uses") : t("version_config_section_uses"),
    action: configV2 ? v2t("uses_add") : t("version_config_resources_add_action"),
  });
  const selectedAudienceUsers = new Set(draft.userIds);
  const selectedAudienceGroups = new Set(draft.groupIds);
  const releaseLabel = t(releaseBarOn ? "release_bar_tab_versions" : "version_task_validation");
  // Redesigned 测试用例 carries its waiting suggestions as a chip ("N 条建议", Q5).
  const suggestedCaseCount = configV2 ? pendingSuggestedCaseCount(workbenchFacts?.change_proposals ?? []) : 0;
  const liveRelease = releases.find((release) => release.release_id === detail.live.release_id) ?? null;
  const taskItems: Array<{ id: AgentManagerTask; label: string; count?: number; marker?: boolean; chip?: string }> = [
    { id: "config", label: t("version_task_config"), count: pendingCount },
    ...(evalAvailability === "enabled" ? [{ id: "evaluate" as const, label: t(releaseBarOn ? "release_bar_tab_cases" : "version_task_eval"), chip: suggestedCaseCount ? v2c("tab_chip", { count: suggestedCaseCount }) : undefined }] : []),
    { id: "release", label: releaseLabel, marker: activeTask !== "release" && releaseResultUnseen(releaseResult, releaseSeen) },
  ];
  const goToTask = (task: AgentManagerTask, section: AgentConfigSection | null = null, anchor: string | null = null) => {
    if (hostedMode) { setActiveTask(task); return; }
    window.history.pushState(null, "", managerTaskUrl(task, section, anchor));
    setActiveTask(task);
    if (section) openSection(section);
    if (anchor) revealAnchor(anchor);
    else if (!section) window.requestAnimationFrame(() => document.getElementById(tabPanelId("agent-manager", task))?.focus({ preventScroll: true }));
  };
  const toggleSection = (section: AgentConfigSection) => setClosedSections((current) => {
    const next = new Set(current);
    if (next.has(section)) next.delete(section);
    else next.add(section);
    return next;
  });
  const sectionProblem = sectionProblems;
  // Name only the kinds that are present ("2 Plugins · 4 Tools"), in the interface language, with the rule the
  // creation draft and receipt use (agentResourceCounts): a Plugin counts once, not as the Tools it brings, and the
  // Python Skill that picking Run code adds on its own is not a picked Skill.
  const pickedCounts = agentResourceCounts({
    // Kept-only Tools are not listed, so the count leaves them out too.
    tool_refs: (draft?.toolRefs ?? []).filter((ref) => !ref.startsWith("teammcp.") && !keptOnlyTools.has(ref)),
    skill_grants: (draft?.skillNames ?? []).map((name) => ({ skill_ref: { name } })),
    builtin_plugin_ids: [...selectedPluginIds],
  });
  const resourceCountLine = [
    pickedCounts.plugins ? t("version_config_count_plugins", { count: pickedCounts.plugins }) : null,
    pickedCounts.skills ? t("version_config_count_skills", { count: pickedCounts.skills }) : null,
    resourceCounts.connections ? t("version_config_count_connections", { count: resourceCounts.connections }) : null,
    pickedCounts.tools ? t("version_config_count_tools", { count: pickedCounts.tools }) : null,
  ].filter(Boolean).join(" · ") || t("version_config_count_none");
  // Capability design rules 7, 8 and 11: Tools grouped by where they come from, Plugin-brought Tools last, and one
  // count of the Tools the Agent can use (Plugin-brought included, an overlap counted once).
  const pluginBroughtBy = new Map<string, string>();
  for (const plugin of pickedPlugins) for (const ref of plugin.tools) if (!pluginBroughtBy.has(ref)) pluginBroughtBy.set(ref, plugin.name);
  const usableToolCount = new Set([
    ...selectedTools.map((tool) => tool.stable_ref),
    ...selectedToolConnections.flatMap((connection) => connection.tools.map((tool) => tool.stable_ref)),
    ...pluginBroughtBy.keys(),
  ]).size;
  const refName = (ref: string) => { const tool = toolsByRef.get(ref); return tool ? localizedToolText(tool).name : toolDisplay(ref).label; };
  const sectionSummary: Record<AgentConfigSection, string> = {
    does: [
      t(draft.systemPrompt.trim() ? "version_config_section_prompt_ready" : "version_config_section_prompt_empty"),
      selectedPrimaryCapability ? t("version_config_section_primary", { name: localizedCapabilityText(selectedPrimaryCapability, locale).name }) : null,
    ].filter(Boolean).join(t("version_list_separator")),
    // The redesigned page counts Tools the way its Tools group does (能用 N 个); the original page keeps its line.
    uses: configV2 ? [
      pickedCounts.plugins ? t("version_config_count_plugins", { count: pickedCounts.plugins }) : null,
      usableToolCount ? v2t("summary_tools_usable", { count: usableToolCount }) : null,
      pickedCounts.skills ? t("version_config_count_skills", { count: pickedCounts.skills }) : null,
    ].filter(Boolean).join(" · ") || t("version_config_count_none") : resourceCountLine,
    who: t(`release_audience_${draft.audienceMode}` as never),
    more: v2t("more_summary"),
  };
  const configSection = (section: AgentConfigSection, title: string, body: ReactNode, action?: ReactNode) => {
    const open = !closedSections.has(section);
    const problem = sectionProblem[section];
    const bodyId = `agent-config-${section}-body`;
    return (
      <section id={`agent-config-${section}`} className="am-config-disclosure" data-open={open} data-problem={problem ? "true" : undefined}>
        <header>
          {/* Only the toggle is drawn as the section title; a header action keeps its own button look. */}
          <button type="button" className="am-config-disclosure-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => toggleSection(section)}>
            <DisclosureChevron open={open} />
            <span><strong>{title}</strong><small className={problem ? "am-release-inline-error" : undefined}>{problem ?? sectionSummary[section]}</small></span>
          </button>
          {action}
        </header>
        <div id={bodyId} hidden={!open}>{body}</div>
      </section>
    );
  };

  const TaskStage = hostedMode ? HostedStage : TabPanel;
  // Coach works in Chat: open a new conversation with @Coach and the request staged in the composer, sent only by the user.
  const coachAvailable = !hostedMode && !archived && detail.actions.edit && versionAvailability === "enabled";
  // Unsaved edits ask first; `beforeOpen` runs only once the Owner has chosen to leave.
  const openCoachWith = async (text: string, beforeOpen?: () => Promise<void>) => {
    const name = draft.displayName || detail.aggregate.name;
    if (dirty && !await confirm(canvasCloseGuardOptions(tObject, name))) return;
    await beforeOpen?.();
    handoffAgentToNewChat({ agentId: COACH_AGENT_ID, label: t("system_agent_coach_name"), text });
  };
  const askCoach = coachAvailable
    ? (failed: string[] = []) => {
      const name = draft.displayName || detail.aggregate.name;
      void openCoachWith(failed.length
        ? t("version_ask_coach_fix_prefill", { name, failed: failed.join(t("version_list_separator")) })
        : t("version_ask_coach_prefill", { name }));
    }
    : null;
  const saveBlocked = saveBlockedNow;
  const discardDraftEdits = () => {
    void (async () => {
      if (!await confirm({ ...canvasCloseGuardOptions(tObject, draft.displayName), description: t("release_bar_discard_body", { name: draft.displayName }) })) return;
      if (detail && catalog) setDraft(editorDraft(detail, catalog, teamPlugins));
      // 放弃修改 leaves with the dirty state; keep focus on the bar's new status instead of the page body.
      window.setTimeout(() => releaseBarSlot?.querySelector<HTMLElement>(".am-rb-status")?.focus(), 0);
    })();
  };
  const agentLink = () => new URL(appPath(`/agents/detail/?${new URLSearchParams({ id: agentId })}`), window.location.origin).toString();
  // From the release bar's ⋯ menu, which closes on select: the outcome is a toast (controls standard 复制按钮, menu
  // triggers). Where the browser refuses automatic copying, the link opens in a prompt for manual copying.
  const copyAgentLink = () => {
    void copyTextWithFallback(agentLink(), t("copy_link_prompt")).then((ok) => toast(ok
      ? { kind: "success", text: t("release_bar_link_copied") }
      : { kind: "error", text: tCommon("copy_failed_hint") }));
  };
  // Owner draft trial: the start flow saves per the rule (only 工作说明 without asking) and freezes the draft.
  const trialHost: ReleaseBarTrialHost | null = trialOn && !archived && !hosted?.readOnly && detail.actions.edit ? {
    dirtyFields: draftDirtyFields,
    savedDraftEqualsRelease: !detail.working_copy,
    saveDraft: save,
    onOpenSection: (section) => goToTask("config", section),
    listSlot: trialListSlot,
    safetyTestRequest,
  } : null;
  const releaseBarHost = releaseBarOn && !archived ? {
    slot: releaseBarSlot,
    shared: draft.audienceMode !== "private",
    liveAudience: detail.live.audience.effective_mode,
    dirty,
    saveBlocked,
    saving: busy === "save",
    onSave: () => void save(),
    onDiscard: discardDraftEdits,
    onCopyLink: copyAgentLink,
    variant: hostedMode ? "canvas" as const : "page" as const,
    trial: trialHost,
    // "Can't save yet" names what is missing and links to the section that fixes it (§3.1 "Saving").
    saveBlockedLink: saveBlockedInfo ? {
      problem: saveBlockedInfo.problem,
      label: v2t("bar_blocked_link", { section: v2t(`section_${saveBlockedInfo.section}` as never) }),
      onSelect: () => goToTask("config", saveBlockedInfo.section),
    } : null,
    // 测试这次修改 asks first while the suite editor has unsaved cases (保存并测试 saves them).
    cases: casesDirty > 0 ? { dirtyCount: casesDirty, save: () => casesRef.current?.save() ?? Promise.resolve(false) } : null,
  } : null;
  const archivedBar = releaseBarOn && archived ? releaseBarState({
    workbench: null, kind: null, test: null, hasOwnerCases: true, blockedByRegression: false, dirty: false, archived: true, shared: false,
  }) : null;
  // Shown only when the server offers a real choice. Today Team Agents run on one role (analyst), so there is nothing to
  // pick and the page shows no model line at all (the user, 2026-11-30): a locked "模型角色" read as a setting someone fixed.
  const modelField = !catalog.model_policy.locked && catalog.model_policy.allowed_roles.length > 1 ? (
    <Field id={`${agentId}-model-role`} label={t("release_model_role")}>
      <Select name="agent-model-role" disabled={archived} value={draft.model} onValueChange={(model) => update({ model })}>{catalog.model_policy.allowed_roles.map((role) => <option key={role} value={role}>{role === "analyst" ? t("release_model_analyst") : role}</option>)}</Select>
    </Field>
  ) : null;
  const primaryCapabilityFields = <>
    {sharedAgent ? <p className="am-config-advanced-note" role="note">{t("release_advanced_reviewer_note")}</p> : null}
    <header><div><h3>{t("release_primary_title")}</h3><p>{t(sharedAgent ? "release_primary_body" : "release_primary_body_private")}</p></div></header>
    {/* The stored responsibility is no longer in the catalog: shown as a read-only value with what to do instead. */}
    {missingPrimaryCapability ? <div className="am-release-stale-list">
      <Field id={`${agentId}-primary-unavailable`} label={t("release_primary_unavailable")} readOnly={{ reason: t("release_primary_clear_to_save") }}>
        <span translate="no">{draft.primaryCapabilityRef}</span>
      </Field>
    </div> : null}
    {/* A choice that cannot be made says why on its card, so it stays focusable (aria-disabled) and selecting it is ignored. */}
    <RadioGroup
      className="ui-choice-list am-release-primary-grid"
      aria-label={t("release_primary_title")}
      orientation="both"
      value={draft.primaryCapabilityRef ?? NO_PRIMARY_CAPABILITY}
      onValueChange={(value) => {
        const next = value === NO_PRIMARY_CAPABILITY ? null : value;
        if (next === draft.primaryCapabilityRef) return;
        if (next !== null && !selectablePrimaryCapabilities.some((capability) => capability.exact_ref === next && capability.selectable)) return;
        update({ primaryCapabilityRef: next });
      }}
    >
      <Radio value={NO_PRIMARY_CAPABILITY} className="ui-choice" disabled={archived}>
        <span className="ui-choice__title">{t("release_primary_none")}</span><span className="ui-choice__hint">{t("release_primary_none_body")}</span><em>{t("release_primary_optional")}</em>
      </Radio>
      {selectablePrimaryCapabilities.map((capability) => {
        const copy = localizedCapabilityText(capability, locale);
        return (
          <Radio key={capability.exact_ref} value={capability.exact_ref} className="ui-choice" disabled={archived} aria-disabled={!capability.selectable || undefined}>
            <span className="ui-choice__title">{copy.name}</span><span className="ui-choice__hint">{copy.description}</span><em>{capability.selectable ? t("release_primary_verified") : t(`release_primary_${capability.verification_state}` as never)}</em>
          </Radio>
        );
      })}
    </RadioGroup>
    {!catalog.primary_capabilities.some((capability) => capability.selectable) ? (
      <EmptyState layout="list" title={t("version_config_capability_empty")} body={t("release_primary_catalog_pending")} secondaryActions={[{ label: t("version_config_capability_configure_resources"), onClick: () => openSection("uses") }]} />
    ) : null}
    {unavailablePrimaryCapabilities.length ? (
      <Disclosure className="am-config-unavailable" summary={t("version_config_capability_unavailable", { count: unavailablePrimaryCapabilities.length })}>
        <p className="am-config-unavailable-body">{t("version_config_capability_unavailable_body")}</p>
        {/* Not choosable yet: each card says why, so the cards stay focusable (aria-disabled) and selecting one is ignored. */}
        <RadioGroup className="ui-choice-list am-release-primary-grid" aria-label={t("version_config_capability_unavailable", { count: unavailablePrimaryCapabilities.length })} orientation="both" value={null} onValueChange={() => undefined}>
          {unavailablePrimaryCapabilities.map((capability) => { const copy = localizedCapabilityText(capability, locale); return <Radio key={capability.exact_ref} value={capability.exact_ref} className="ui-choice" aria-disabled="true"><span className="ui-choice__title">{copy.name}</span><span className="ui-choice__hint">{copy.description}</span><em>{t(`release_primary_${capability.verification_state}` as never)}</em></Radio>; })}
        </RadioGroup>
      </Disclosure>
    ) : null}
  </>;
  const forkManagerSection = forkSettings ? (
    <section className="am-release-history am-fork-manager">
      <header>
        <span>{t("fork_manager_eyebrow")}</span>
        <h2>{t("fork_manager_title")}</h2>
        <p>{t("fork_manager_body")}</p>
      </header>
      <div className="am-fork-manager-explanation">
        <strong>{t("fork_manager_explanation_title")}</strong>
        <ul>
          <li>{t("fork_manager_explanation_copy")}</li>
          <li>{t("fork_manager_explanation_gaps")}</li>
          <li>{t("fork_manager_explanation_independent")}</li>
        </ul>
      </div>
      <div className="am-fork-manager-grid">
        <div className="am-fork-policy-card">
          <Field id={`${agentId}-fork-policy`} label={t("fork_policy_label")}>
            <Select value={forkSettings.policy.policy} disabled={archived || busy !== null} onValueChange={(policy) => void changeForkPolicy(policy as AgentForkSettings["policy"]["policy"])}>
              <option value="not_allowed">{t("fork_policy_not_allowed")}</option>
              <option value="recipients">{t("fork_policy_recipients")}</option>
              <option value="team_members">{t("fork_policy_team_members")}</option>
            </Select>
          </Field>
          <p>{t(`fork_policy_${forkSettings.policy.policy}_body` as never)}</p>
          <small>{t("fork_policy_future_only")}</small>
        </div>
        {forkSettings.lineage ? (
          <div className="am-fork-lineage-card">
            <span>{t("fork_lineage_label")}</span>
            <h3>{forkSettings.lineage.source_agent_id ? <a href={appPath(`/agents/detail/?id=${encodeURIComponent(forkSettings.lineage.source_agent_id)}`)}>{forkSettings.lineage.source_display_name}</a> : forkSettings.lineage.source_display_name}</h3>
            <p>{forkSettings.lineage.source_accessible ? t("fork_lineage_connected") : t("fork_lineage_tombstone")}</p>
            <dl>
              <div><dt>{t("fork_source_version")}</dt><dd>{forkSettings.lineage.source_revision_ref.slice(-8)}</dd></div>
              <div><dt>{t("fork_upstream_status")}</dt><dd>{t(forkSettings.lineage.upstream.update_available ? "fork_update_available" : "fork_up_to_date")}</dd></div>
              <div><dt>{t("fork_auto_update")}</dt><dd>{t("fork_never_auto_updates")}</dd></div>
            </dl>
            {forkSettings.lineage.upstream.comparison ? <p className="am-fork-comparison">{t("fork_change_summary", { tools: Number(forkSettings.lineage.upstream.comparison.upstream_changes.tools_added ?? 0) + Number(forkSettings.lineage.upstream.comparison.upstream_changes.tools_removed ?? 0), skills: Number(forkSettings.lineage.upstream.comparison.upstream_changes.skills_added ?? 0) + Number(forkSettings.lineage.upstream.comparison.upstream_changes.skills_removed ?? 0) })}{forkSettings.lineage.upstream.comparison.local_changed_since_fork ? ` · ${t("fork_local_changed")}` : ""}</p> : null}
            {forkSettings.lineage.dependency_gaps.length ? <small>{t("fork_manager_gaps", { count: forkSettings.lineage.dependency_gaps.length })}</small> : null}
          </div>
        ) : (
          <div className="am-fork-lineage-card">
            <span>{t("fork_lineage_label")}</span>
            <h3>{t("fork_original_agent")}</h3>
            <p>{t("fork_original_agent_body")}</p>
          </div>
        )}
      </div>
    </section>
  ) : null;

  // Redesigned Configure (FEATURE_AGENT_RELEASE_BAR, design §4): Coach's changes, then 它做什么 → 它能用什么 → 谁能用
  // → 更多设置. Every control of today's layout is kept: catalogs and panels open on demand instead of inline.
  const chipFor = (path: string) => draftFieldChip(workbenchFacts?.draft_changes, path, aiProposalIds);
  const toggleMore = (row: string) => setMoreOpen((current) => {
    const next = new Set(current);
    if (next.has(row)) next.delete(row); else next.add(row);
    return next;
  });
  const advancedParts: Array<[string, string | null]> = [
    [t("release_capability_protocol_block"), draft.capabilityProtocolBlock ? v2t("advanced_value_on") : null],
    [v2t("advanced_primary"), selectedPrimaryCapability ? localizedCapabilityText(selectedPrimaryCapability, locale).name : missingPrimaryCapability ? t("release_advanced_needs_attention") : null],
    [v2t("advanced_output"), draft.outputSchema.trim() ? v2t("advanced_value_set") : null],
  ];
  const advancedSummary = advancedParts.every(([, value]) => !value)
    ? v2t("advanced_none")
    : advancedParts.map(([name, value]) => value ? v2t("advanced_value", { name, value }) : v2t("advanced_unset", { name })).join(v2t("separator"));
  const writeToolNames = [...new Set([...draft.toolRefs, ...pluginToolOwner.keys()])]
    .filter((ref) => ["external_write", "destructive"].includes(toolsByRef.get(ref)?.risk ?? ""))
    .map((ref) => { const tool = toolsByRef.get(ref); return tool ? localizedToolText(tool).name : toolLabel(ref).name; });
  const optionalMethods = readRuntimeExtensions(draft.extensionFields.runtime_extensions);
  const optionalMethodsLine = optionalMethods === "unsupported" ? v2t("methods_unsupported")
    : optionalMethods && optionalMethods.skill_read.enabled && optionalMethods.skill_read.resource_allowlist.length
      ? v2t("methods_count", { count: optionalMethods.skill_read.resource_allowlist.length })
      : v2t("methods_none");
  const legacyPickedTeamPlugins = pickerPlugins.length ? [] : teamPlugins.filter((plugin) => draft.pluginIds.includes(plugin.id));
  // 它能用什么, grouped by kind (config-form R3). A missing item stays in its kind's group, marked to remove before
  // publishing. A Tool's risk is shown only when it is not 只读 (R2): 只读 is the common case, and the summary under the
  // list names everything that writes.
  const toolMeta = (tool: (typeof selectedTools)[number]) => [
    tool.risk !== "read" ? t(`release_risk_${tool.risk}` as never) : null,
    !tool.selectable ? toolT(toolSelectionLockedReasonKey(tool.locked_reason ?? "")) : null,
  ].filter(Boolean).join(" · ") || undefined;
  const riskBadge = (risk: AgentAuthoringTool["risk"] | undefined) => risk && risk !== "read"
    ? <Badge size="sm" tone={risk === "external_write" || risk === "destructive" ? "warning" : "neutral"}>{t(`release_risk_${risk}` as never)}</Badge>
    : null;
  const pluginContents = (plugin: PickerPlugin) => plugin.tools.length || plugin.skillCount || plugin.guidance ? (
    <Disclosure summary={v2t("plugin_contents")}>
      <ul className="am-cfg2-contents">
        {plugin.tools.map((ref) => <li key={ref}><span>{refName(ref)}</span>{riskBadge(toolsByRef.get(ref)?.risk)}</li>)}
        {plugin.skillCount ? <li>{v2t("plugin_contents_skills", { count: plugin.skillCount })}</li> : null}
        {plugin.guidance ? <li>{v2t("plugin_contents_guidance")}</li> : null}
      </ul>
    </Disclosure>
  ) : null;
  // Built-in Tools sit in their built-in Plugin's group, like the Tools page (IA P1 tech design §8); a Plugin's own Tools
  // are listed in its row's 包含, so they get no rows of their own here.
  const toolGroupOf = toolGroups(pickerPlugins);
  const toolGroupTitles = new Map(pickerPlugins.filter((plugin) => plugin.kind === "builtin").map((plugin) => [plugin.id.replace(/^builtin:/, ""), plugin.name]));
  const builtinToolGroups = toolGroupOrder(pickerPlugins)
    .map((key) => ({ key, tools: selectedTools.filter((tool) => toolGroupOf(tool.stable_ref) === key) }))
    .filter((group) => group.tools.length > 0);
  // Knowledge sources narrow the knowledge Tools, so they sit with them: under the Knowledge base Plugin's row when it is
  // picked, else under the knowledge Tool group; with neither they stay in the settings list below, with the warning.
  const knowledgeGroupKey = KNOWLEDGE_PLUGIN_ID.replace(/^builtin:/, "");
  const knowledgeHome: "plugin" | "tools" | null = pickedPlugins.some((plugin) => plugin.id === KNOWLEDGE_PLUGIN_ID) ? "plugin"
    : builtinToolGroups.some((group) => group.key === knowledgeGroupKey) ? "tools" : null;
  const knowledgeRow = knowledgeSummary.available ? <ConfigRow key="knowledge" title={t("knowledge_sources_title")} meta={knowledgeSummary.line} tone={knowledgeSearchWarning ? "warning" : undefined} action={<Button size="sm" variant="ghost" aria-label={v2t("edit_named", { name: t("knowledge_sources_title") })} onClick={() => setDrawer("knowledge")}>{v2t("edit")}</Button>}>
    {knowledgeSearchWarning ? <small role="note" data-testid="knowledge-search-warning">{knowledgeSearchWarning}</small> : null}
  </ConfigRow> : null;
  const toolRow = (tool: (typeof selectedTools)[number]) => {
    const plugin = pluginBroughtBy.get(tool.stable_ref);
    const meta = [toolMeta(tool), plugin ? v2t("tool_also_in_plugin", { name: plugin }) : null].filter(Boolean).join(" · ") || undefined;
    return <ConfigRow key={`tool:${tool.stable_ref}`} title={localizedToolText(tool).name} meta={meta} action={!archived ? <RemoveButton name={localizedToolText(tool).name} onRemove={() => toggle("toolRefs", tool.stable_ref)} /> : null} />;
  };
  // `count` is what the group holds; subheads and the rows of settings that sit with a group are not counted.
  const usesGroups: Array<{ key: string; title: string; count: number; countLabel?: string; rows: ReactNode[] }> = [
    { key: "plugins", title: v2t("kind_plugin"), count: pickedPlugins.length + legacyPickedTeamPlugins.length, rows: [
      ...pickedPlugins.flatMap((plugin) => [
        <ConfigRow key={`plugin:${plugin.id}`} title={plugin.name} meta={v2t(plugin.guidance ? "plugin_meta_guidance" : "plugin_meta", { count: plugin.tools.length })} action={!archived ? <RemoveButton name={plugin.name} onRemove={() => togglePlugin(plugin)} /> : null}>{pluginContents(plugin)}</ConfigRow>,
        ...(plugin.id === KNOWLEDGE_PLUGIN_ID && knowledgeHome === "plugin" && knowledgeRow ? [knowledgeRow] : []),
      ]),
      ...legacyPickedTeamPlugins.map((plugin) => <ConfigRow key={`team-plugin:${plugin.id}`} title={plugin.name} meta={plugin.description} action={!archived ? <RemoveButton name={plugin.name} onRemove={() => update({ pluginIds: draft.pluginIds.filter((id) => id !== plugin.id) })} /> : null} />),
    ] },
    { key: "tools", title: v2t("kind_tool"), count: selectedTools.length + missingTools.length + selectedToolConnections.length + missingToolConnections.length, countLabel: v2t("tools_usable", { count: usableToolCount }), rows: [
      ...builtinToolGroups.flatMap((group) => [
        <ConfigSubhead key={`sub:builtin:${group.key}`}>{group.key === OTHER_TOOL_GROUP ? v2t("tools_group_builtin_other") : v2t("tools_group_builtin", { group: toolGroupTitles.get(group.key) ?? group.key })}</ConfigSubhead>,
        ...group.tools.map(toolRow),
        ...(group.key === knowledgeGroupKey && knowledgeHome === "tools" && knowledgeRow ? [knowledgeRow] : []),
      ]),
      ...missingTools.map((ref) => <ConfigRow key={`missing-tool:${ref}`} tone="warning" title={ref} meta={t("release_remove_to_publish")} action={!archived ? <RemoveButton name={ref} onRemove={() => toggle("toolRefs", ref)} /> : null} />),
      ...(selectedToolConnections.length || missingToolConnections.length ? [<ConfigSubhead key="sub:connections">{v2t("tools_from_connections")}</ConfigSubhead>] : []),
      ...selectedToolConnections.map((connection) => <ConfigRow key={`connection:${connection.id}`} title={connection.name} meta={toolConnectionSummary(connection)} action={!archived ? <RemoveButton name={connection.name} onRemove={() => toggleToolConnection(connection)} /> : null}>
        <Disclosure summary={v2t("connection_contents")}>
          <ul className="am-cfg2-contents">{connection.tools.map((tool) => <li key={tool.stable_ref}><span>{localizedToolText(tool).name}</span>{riskBadge(tool.risk)}</li>)}</ul>
        </Disclosure>
      </ConfigRow>),
      ...missingToolConnections.map((id) => <ConfigRow key={`missing-connection:${id}`} tone="warning" title={id} meta={t("release_remove_to_publish")} action={!archived ? <RemoveButton name={id} onRemove={() => update({ toolConnectionIds: draft.toolConnectionIds.filter((value) => value !== id) })} /> : null} />),
      // My connections: only the Owner's own runs assemble them, so they are not counted in 能用 N 个 (rule 10, 11).
      ...(!hostedMode ? [
        <ConfigSubhead key="sub:personal">{v2t("tools_from_personal")}</ConfigSubhead>,
        <ConfigRow key="personal" title={v2t("personal_row_title")} meta={v2t("personal_row_meta")} action={<Button size="sm" variant="ghost" aria-label={v2t("manage_named", { name: v2t("personal_row_title") })} onClick={() => setDrawer("connections")}>{v2t("manage")}</Button>} />,
      ] : []),
    ] },
    { key: "skills", title: v2t("kind_skill"), count: selectedSkills.length + missingSkills.length, rows: [
      ...selectedSkills.map((skill) => {
        const requiredByNames = selectedSkills.filter((candidate) => (candidate.required_skills ?? []).includes(skill.name)).map((candidate) => authoringSkillTitle(candidate));
        const name = authoringSkillTitle(skill, locale);
        return <ConfigRow key={`skill:${skill.name}`} title={name} meta={authoringSkillDescription(skill, locale) || t("release_skill_fallback")} action={!archived ? <RemoveButton name={name} disabled={requiredByNames.length > 0} reason={requiredByNames.length ? t("release_required_by_skills", { skills: listFormatter.format(requiredByNames) }) : undefined} onRemove={() => toggleSkill(skill.name)} /> : null}>
          {skill.script_runtime === "disabled" ? <small role="note" data-testid="skill-scripts-disabled">{t("release_skill_scripts_disabled")}</small> : null}
        </ConfigRow>;
      }),
      ...missingSkills.map((name) => <ConfigRow key={`missing-skill:${name}`} tone="warning" title={name} meta={t("release_remove_to_publish")} action={!archived ? <RemoveButton name={name} onRemove={() => toggleSkill(name)} /> : null} />),
      // Optional read-only methods are Skills loaded only when someone picks one for a single task (owner decision 5,
      // 2026-12-04): a sub-list of 技能 with its own add and remove in the methods panel, not an option on each Skill.
      <ConfigSubhead key="sub:optional-methods">{v2t("methods_subhead")}</ConfigSubhead>,
      <ConfigRow key="optional-methods" title={v2t("methods_title")} meta={optionalMethodsLine} action={<Button size="sm" variant="ghost" aria-label={v2t("configure_named", { name: v2t("methods_title") })} onClick={() => setDrawer("methods")}>{v2t("configure")}</Button>} />,
    ] },
  ];
  const unresolvedPrincipals = draft ? [...draft.groupIds.filter((id) => !groups.some((group) => group.id === id)), ...draft.userIds.filter((id) => !users.some((user) => user.id === id))] : [];
  const configureV2 = <>
    {/* Coach 的修改, first and only when non-empty: the workbench portals its strip here (S9). */}
    {!hostedMode ? <div ref={setCoachSlot} className="am-cfg2-coach-slot" /> : null}
    {configSection("does", v2t("section_does"), <>
      <section className="am-release-section">
        <div className="am-release-form-grid">
          <Field id={`${agentId}-display-name`} label={<span className="am-cfg2-label">{t("release_display_name")}<FieldChip chip={chipFor("/listing/display_name")} /></span>} error={displayNameInvalid ? t("release_display_name_required") : undefined}>
            <Input aria-label={t("release_display_name")} name="agent-display-name" maxLength={40} disabled={archived} value={draft.displayName} onValueChange={(displayName) => update({ displayName })} />
          </Field>
          <Field id={`${agentId}-description`} className="am-release-field-wide" label={<span className="am-cfg2-label">{t("release_description")}<FieldChip chip={chipFor("/listing/description")} /></span>} hint={v2t(sharedAgent ? "description_helper_shared" : "description_helper")}>
            <Textarea aria-label={t("release_description")} name="agent-description" maxLength={200} rows={3} disabled={archived} value={draft.description} onValueChange={(description) => update({ description })} />
            <small className="am-release-counter">{draft.description.length}/200</small>
          </Field>
        </div>
      </section>
      <section className="am-release-section am-config-prompt-section">
        {feedbackPrefill && !archived ? (
          <div className="am-release-field-wide">
            <FeedbackPrefillPanel
              handoff={feedbackPrefill}
              baseline={draft.systemPrompt}
              stale={feedbackPrefillStale}
              realigning={realigning}
              onRealign={() => void realignFeedbackPrefill()}
              onApply={(edited) => { update({ systemPrompt: edited }); setFeedbackPrefillApplied(true); setFeedbackPrefill(null); clearFeedbackPrefill(); }}
              onDiscard={() => { setFeedbackPrefill(null); clearFeedbackPrefill(); }}
            />
          </div>
        ) : null}
        <div className="am-release-field-wide am-cfg2-prompt">
          <div className="am-cfg2-label-row">
            <label className="am-cfg2-label" htmlFor={`${agentId}-system-prompt`}>{v2t("field_instructions")}<FieldChip chip={chipFor("/definition/system_prompt")} /></label>
            {optimize.button}
          </div>
          <Textarea id={`${agentId}-system-prompt`} aria-label={v2t("field_instructions")} name="agent-system-prompt" className="am-release-prompt" maxLength={MAX_PROMPT_CHARS_TEAM} rows={14} disabled={archived} busy={optimize.waiting} value={draft.systemPrompt} onValueChange={(value) => update({ systemPrompt: value })} />
          <PromptBudgetHint text={draft.systemPrompt} t={t} />
          {optimize.panel}
        </div>
        {modelField ? <div className="am-release-form-grid am-release-compact-fields">{modelField}</div> : null}
      </section>
      <section className="am-release-section am-config-advanced">
        <Disclosure
          appearance="row"
          open={advancedOpen ?? false}
          onOpenChange={setAdvancedOpen}
          summary={v2t("advanced_title")}
          meta={<>{advancedSummary}{missingPrimaryCapability || outputSchemaInvalid ? <> <Badge size="sm" tone="warning">{t("release_advanced_needs_attention")}</Badge></> : null}</>}
        >
        <div className="am-config-advanced-body">
          <Checkbox className="am-release-field-wide" name="agent-capability-protocol-block" disabled={archived} checked={draft.capabilityProtocolBlock} onCheckedChange={(capabilityProtocolBlock) => update({ capabilityProtocolBlock })} label={t("release_capability_protocol_block")} description={t("release_capability_protocol_block_help")} />
          {primaryCapabilityFields}
          <div className="am-cfg2-output">
            <h3>{t("release_output_contract_title")}</h3>
            <p>{t("release_output_contract_body")}</p>
            <Field id={`${agentId}-output-contract`} label={t("release_output_contract_json")} error={outputSchemaInvalid ? t("release_output_schema_invalid") : undefined}>
              <Textarea name="agent-output-contract" mono className="am-release-prompt" rows={8} disabled={archived} value={draft.outputSchema} onValueChange={(outputSchema) => update({ outputSchema })} placeholder={'{\n  "type": "object"\n}'} />
            </Field>
          </div>
        </div>
        </Disclosure>
      </section>
    </>)}
    {configSection("uses", v2t("section_uses"), <section className="am-release-section am-cfg2-uses">
      <div className="am-cfg2-uses-actions">
        {/* Decision 21: the Tool / Skill / Plugin explanations sit in one popover, on its own line under the title so the
            add button (in the section header) never reads as part of this sentence. */}
        <span className="am-cfg2-help">{v2t("uses_help")}<HelpPopover label={v2t("uses_help")} title={pickerT("guide_title")}><ul><li>{pickerT("concept_tool")}</li><li>{pickerT("concept_skill")}</li><li>{pickerT("concept_plugin")}</li></ul></HelpPopover></span>
      </div>
      {!hasCapability ? <p className="am-release-inline-error">{t("release_capability_required")}</p> : null}
      {missingDependency ? <p className="am-release-inline-error">{t("release_dependency_stale")}</p> : null}
      {audienceBlockedSkills.length ? <p className="am-release-inline-error">{t("release_personal_skill_private_only")}</p> : null}
      {/* Config-form R3: rows of one kind sit under one title with their count, instead of a kind column on every row. */}
      <div className="am-cfg2-groups" role="group" aria-label={v2t("uses_selected")}>
        {usesGroups.map((group) => group.rows.length ? <ConfigGroup key={group.key} id={`agent-uses-${group.key}`} title={group.title} count={group.count} countLabel={group.countLabel}>{group.rows}</ConfigGroup> : null)}
        {knowledgeHome === null && knowledgeRow ? <ul className="am-cfg2-rows am-cfg2-settings-rows">{knowledgeRow}</ul> : null}
      </div>
      {!hasResources && !pickedPlugins.length && !legacyPickedTeamPlugins.length ? (
        <EmptyState layout="list" title={v2t("empty_title")} body={v2t("empty_body")} announce="off"
          primaryAction={!archived ? { label: v2t("uses_add"), onClick: () => setAddResourcesOpen(true) } : undefined} />
      ) : null}
      <ul className="am-cfg2-summary">
        <li>{writeToolNames.length ? v2t("summary_writes", { names: listFormatter.format(writeToolNames) }) : v2t("summary_writes_none")}</li>
        <li>{v2t("summary_scope")}</li>
      </ul>
    </section>, !archived ? (
      // The add action sits in the section header with a plus, like the other sections' actions (capability design rule 3).
      <Button variant="secondary" size="sm" icon={Plus} onClick={() => { if (closedSections.has("uses")) toggleSection("uses"); setAddResourcesOpen(true); }}>{v2t("uses_add")}</Button>
    ) : undefined)}
    {configSection("who", v2t("section_who"), <section className="am-release-section">
      <SegmentedControl<AudienceMode> className="am-release-segments" aria-label={t("release_audience_title")} value={draft.audienceMode} onValueChange={(audienceMode) => { if (audienceMode !== draft.audienceMode) update({ audienceMode }); }}>{(["private", "custom", "teamwide"] as const).map((mode) => <Segment key={mode} value={mode} disabled={archived}>{t(`release_audience_${mode}` as never)}</Segment>)}</SegmentedControl>
      {draft.audienceMode !== "private" ? <p className="am-release-audience-explanation">{t(`release_audience_${draft.audienceMode}_body` as never)}</p> : null}
      {draft.audienceMode === "custom" ? <div className="am-release-directory">
        <SearchField name="agent-audience-search" label={t("release_find_people")} placeholder={t("release_find_people_placeholder")} disabled={archived} value={directoryQuery} onChange={setDirectoryQuery} />
        {customAudienceInvalid ? <p className="am-release-inline-error">{t("release_custom_required")}</p> : null}
        {/* Config-form R3: groups and members each under one title with their count, instead of mixed in one grid. */}
        <div className="am-release-directory-list">
          {groups.length ? <AudienceGroup id="agent-audience-groups" title={t("release_audience_groups_title")} count={groups.length}>
            {groups.map((group) => <Checkbox key={`group:${group.id}`} name="agent-audience-group" checked={selectedAudienceGroups.has(group.id)} disabled={archived} onCheckedChange={() => toggle("groupIds", group.id)} label={<strong>{group.name}</strong>} description={<small>{t("release_group_members", { count: group.member_count })}</small>} />)}
          </AudienceGroup> : null}
          {users.length ? <AudienceGroup id="agent-audience-users" title={t("release_audience_users_title")} count={users.length}>
            {users.map((user) => <Checkbox key={`user:${user.id}`} name="agent-audience-user" checked={selectedAudienceUsers.has(user.id)} disabled={archived} onCheckedChange={() => toggle("userIds", user.id)} label={<strong>{user.display_name}</strong>} description={<small>{user.email_masked}</small>} />)}
          </AudienceGroup> : null}
          {unresolvedPrincipals.length ? <AudienceGroup id="agent-audience-other" title={t("release_audience_other_title")} count={unresolvedPrincipals.length}>
            {unresolvedPrincipals.map((id) => <Checkbox key={`unresolved:${id}`} name="agent-audience-principal" checked disabled={archived} onCheckedChange={() => draft.groupIds.includes(id) ? toggle("groupIds", id) : toggle("userIds", id)} label={<strong>{id}</strong>} description={<small>{t("release_selected_principal")}</small>} />)}
          </AudienceGroup> : null}
        </div>
      </div> : null}
      <ShareConsequences mode={draft.audienceMode} copyLink={{ label: t("release_bar_action_copy_link"), copiedLabel: t("release_bar_link_copied"), text: agentLink, fallbackPrompt: t("copy_link_prompt") }} />
      {draft.audienceMode !== "private" ? <PersonalToolAudienceNotice agentId={agentId} /> : null}
    </section>)}
    {!hostedMode ? configSection("more", v2t("section_more"), <ul className="am-cfg2-more-list">
      <MoreRow id="agent-more-market" title={v2t("more_market")} value={detail.working_copy ? null : v2t("more_market_save_first")} open={moreOpen.has("market")} onToggle={() => toggleMore("market")}>
        <div className="am-config-market-stack">
          <p role="note">{t("version_config_market_not_listing")}</p>
          {detail.working_copy ? <AgentLocalizationPanel agentId={agentId} archived={archived} parentDirty={dirty} refreshToken={`${detail.working_copy.id}:${detail.working_copy.row_version}`} onLocalizationChanged={() => setSafety(null)} /> : <EmptyState layout="list" title={t("version_config_market_save_first")} body={t("version_config_market_save_first_body")} />}
          {detail.working_copy ? <AgentTaxonomyPanel agentId={agentId} archived={archived} parentDirty={dirty} refreshToken={`${detail.working_copy.id}:${detail.working_copy.row_version}`} onTaxonomyChanged={() => { setSafety(null); void load(); }} /> : null}
        </div>
      </MoreRow>
      {forkSettings ? <MoreRow id="agent-more-fork" title={v2t("more_fork")} value={t(`fork_policy_${forkSettings.policy.policy}` as never)} open={moreOpen.has("fork")} onToggle={() => toggleMore("fork")}>{forkManagerSection}</MoreRow> : null}
      <MoreRow id="agent-more-proposals" title={v2t("more_pending")} value={pendingCount ? v2t("more_pending_count", { count: pendingCount }) : v2t("more_pending_none")} open={moreOpen.has("proposals")} onToggle={() => toggleMore("proposals")}>
        {/* Field proposals and members' thumbs-downs, portaled here by the workbench. */}
        <div ref={setProposalsSlot} className="am-cfg2-proposals-slot" />
        {!pendingCount ? <p className="am-ci-note">{v2t("more_pending_empty")}</p> : null}
      </MoreRow>
    </ul>) : null}
    {drawer === "knowledge" ? (
      <Dialog variant="drawer" title={t("knowledge_sources_title")} onClose={() => setDrawer(null)} closeLabel={v2t("done")}>
        <AgentKnowledgeSourcesPanel key={`knowledge:${agentId}`} agentId={agentId} value={draft.knowledgeAccess} disabled={!detail.actions.edit || busy !== null || archived} searchWarning={knowledgeSearchWarning} onChange={(knowledgeAccess) => update({ knowledgeAccess })} />
      </Dialog>
    ) : null}
    {drawer === "methods" ? (
      <Dialog variant="drawer" title={v2t("methods_title")} onClose={() => setDrawer(null)} closeLabel={v2t("done")}>
        <section className="am-release-section"><AgentOptionalSkillsPanel key={agentId} agentId={agentId} value={draft.extensionFields.runtime_extensions} audience={draft.audienceMode} disabled={!detail.actions.edit || busy !== null} onChange={(runtime_extensions) => {
          const baseline = detail.working_copy ?? detail.live;
          update({
            extensionFields: runtime_extensions === null && !Object.hasOwn(baseline.definition, "runtime_extensions")
              ? {}
              : { runtime_extensions },
          });
        }} /></section>
      </Dialog>
    ) : null}
    {drawer === "connections" && !hostedMode ? (
      <Dialog variant="drawer" title={v2t("personal_row_title")} onClose={() => setDrawer(null)} closeLabel={v2t("done")}>
        <PersonalMcpAgentBindings agentId={agentId} />
      </Dialog>
    ) : null}
    {optimize.dialogs}
  </>;
  const workbenchPanel = (
    <AgentVersionWorkbenchPanel
        // The workbench probes its availability once on mount (an archived Agent answers 404), so
        // remount it when the lifecycle changes; otherwise Restore leaves its tabs hidden until a reload.
        key={detail.aggregate.lifecycle_state}
        agentId={agentId}
        agentName={draft.displayName || detail.aggregate.name}
        view={hostedMode ? "canvas" : activeTask === "config" ? "proposals" : activeTask === "release" ? "validation" : activeTask === "evaluate" ? "evaluate" : "hidden"}
        coachSlot={coachSlot}
        workingCopy={detail.working_copy}
        released={detail.live}
        liveActivatedAt={detail.live.activated_at}
        onAvailability={setVersionAvailability}
        onRecommendedTask={openRecommendedTask}
        onPendingCount={setPendingCount}
        onResultWaiting={setReleaseResult}
        onChanged={load}
        onError={handleVersionError}
        onOpenConfig={(section) => { goToTask("config"); if (section) window.setTimeout(() => openSection(section), 0); }}
        onOpenEvaluate={evalAvailability === "enabled" ? () => goToTask("evaluate") : undefined}
        onOpenHistory={hostedMode ? undefined : () => goToTask("release", null, AGENT_HISTORY_ANCHOR)}
        onOpenRelease={hostedMode ? undefined : () => goToTask("release")}
        editorDirty={dirty}
        readOnly={Boolean(hosted?.readOnly)}
        onOpenSection={openSection}
        onAskCoach={askCoach ? (failed) => askCoach(failed) : undefined}
        onImproveWithCoach={coachAvailable ? openCoachWith : undefined}
        suitesRefreshKey={suitesRefreshKey}
        onAddCases={activeTask === "evaluate" && !archived ? () => setAddCaseRequest((value) => value + 1) : undefined}
        onTestState={activeTask === "evaluate" ? setEvaluateTestState : undefined}
        releaseBar={releaseBarHost}
        layout={layout}
        onWorkbench={configV2 ? setWorkbenchFacts : undefined}
        refreshKey={workbenchRefresh}
        proposalsSlot={proposalsSlot}
        casesDirtyCount={casesDirty}
        onCasesAccepted={() => setEvalReloadRequest((value) => value + 1)}
        lastReleaseTest={liveRelease?.release_test ? { sequence: liveRelease.release_sequence } : null}
    />
  );

  return (
    <div className="am-page am-release-page">
      {navigationDialog}
      <fieldset disabled={Boolean(hosted?.readOnly || hostedMode && busy)} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      {!hostedMode ? <BackLink href={returnHref} label={t("back_to_manage")} /> : null}
      <p className="sr-only" role="status" aria-live="polite">{statusMessage}</p>
      {!hostedMode ? (
      <header className="am-release-hero">
          <span className="am-management-mark" style={agentArtworkStyle(`${agentId}:${draft.displayName}`)}>{agentMark(draft.displayName)}</span>
          <div>
            <p>{archived ? t("release_manager_eyebrow_archived", { version: detail.live.release_sequence }) : t("release_manager_eyebrow", { version: detail.live.release_sequence, audience: t(`release_audience_${detail.live.audience.effective_mode}` as never) })}</p>
            <h1>{draft.displayName}</h1>
            <div className="am-release-state-row">
              <Badge tone={archived ? "warning" : detail.aggregate.status === "enabled" ? "positive" : "neutral"}>
                {t(archived ? "release_state_archived" : detail.aggregate.status === "enabled" ? "release_state_live" : "release_state_disabled")}
              </Badge>
              {detail.working_copy && !releaseBarOn ? <Badge tone="neutral">{t(draft.audienceMode === "private" ? "release_state_draft_private" : "release_state_draft")}</Badge> : null}
              {detail.pending_candidate && !releaseBarOn ? <Badge tone="warning">{t("release_state_pending")}</Badge> : null}
            </div>
          </div>
          <div ref={resourceActionsRef} className="am-release-resource-actions">
            {detail.actions.restore && !releaseBarOn ? <Button variant="primary" disabled={busy !== null} onClick={() => void restore()}>{t("release_restore_agent")}</Button> : null}
            {/* Page-wide, so it sits with the Agent's own actions rather than at the end of the task tabs, where it read as
                a label (116 walk, 2026-11-30). Accent, because the release bar owns the page's one primary action. */}
            {askCoach ? <Button variant="accent" icon={Bot} onClick={() => askCoach()}>{t("version_ask_coach_action")}</Button> : null}
            <RowActionsMenu
              label={t("release_agent_more", { name: draft.displayName })}
              busy={busy === "status" || busy === "archive"}
              actions={[
                ...(detail.actions.disable ? [{ id: "disable", label: t("release_disable_agent"), onSelect: () => void changeResourceStatus("disabled") }] : []),
                ...(detail.actions.enable ? [{ id: "enable", label: t("release_enable_agent"), onSelect: () => void changeResourceStatus("enabled") }] : []),
                ...(detail.actions.archive ? [{ id: "archive", label: t("release_archive_agent"), danger: true, onSelect: () => setConfirmArchive(true) }] : []),
              ]}
            />
          </div>
        </header>
      ) : null}

      {error ? <Banner id={errorBannerId} tone="error" onDismiss={() => setError(null)} dismissLabel={t("dismiss")}><span style={{ whiteSpace: "pre-line" }}>{error}</span></Banner> : null}
      {error && versionErrorCause?.message === error ? <ErrorDiagnosticsInline error={versionErrorCause.cause} surface="settings" /> : null}
      <PluginUpdateNotice
        updates={detail.live.plugin_updates}
        skillUpdates={detail.live.skill_updates}
        onReevaluate={evalAvailability === "enabled" && !archived ? () => goToTask("evaluate") : undefined}
      />
      {askPublish && !releaseBarOn && detail.working_copy && detail.actions.publish && !detail.pending_candidate && !dirty ? (
        <section className="am-release-impact" role="group" aria-labelledby="am-ask-publish-title" data-testid="feedback-ask-publish" aria-busy={busy !== null}>
          <div>
            <strong id="am-ask-publish-title">{busy === "safety" || busy === "publish" ? fp("ask_publish_progress") : fp("ask_publish_title")}</strong>
            <p>{busy === "safety" ? t("release_checking") : busy === "publish" ? t("release_publishing") : fp(draft.audienceMode === "private" ? "ask_publish_private" : "ask_publish_shared")}</p>
          </div>
          <div>
            <Button disabled={busy !== null} onClick={() => { setAskPublish(false); setFeedbackPrefillApplied(false); }}>{fp("ask_publish_later")}</Button>
            <Button variant="primary" disabled={busy !== null} onClick={() => void publishFromPrompt()}>{fp(draft.audienceMode === "private" ? "ask_publish_now" : "ask_publish_submit")}</Button>
          </div>
        </section>
      ) : null}
      {confirmArchive ? (
        <section ref={archiveConfirmationRef} tabIndex={-1} className="am-release-impact" role="group" aria-labelledby="am-archive-title">
          <div><strong id="am-archive-title">{t("release_archive_title")}</strong><p>{t("release_archive_body")}</p></div>
          <div><Button disabled={busy !== null} onClick={() => {
            setConfirmArchive(false);
            // Back to the header "⋯" that opened the confirmation.
            resourceActionsRef.current?.querySelector<HTMLElement>(".ui-row-more")?.focus();
          }}>{t("cancel")}</Button><Button variant="danger" disabled={busy !== null} onClick={() => void archive()}>{t("release_confirm_archive")}</Button></div>
        </section>
      ) : null}
      {detail.pending_candidate && !releaseBarOn ? (
        <section className="am-release-pending">
          <div><strong>{t("release_pending_title")}</strong><p>{t("release_pending_body", { version: detail.live.release_sequence })}</p></div>
          <a href={appPath(`/agents/manage/?release_candidate=${encodeURIComponent(detail.pending_candidate.candidate_id)}&agent_id=${encodeURIComponent(agentId)}`)}>{t("release_open_candidate")}</a>
        </section>
      ) : null}

      {archivedBar ? (
        <AgentReleaseBar
          state={archivedBar}
          status={t("release_bar_status_archived")}
          meta={t("release_bar_meta_archived", { live: `v${detail.live.release_sequence}` })}
          actions={detail.actions.restore && !hosted?.readOnly ? { restore: { label: t("release_bar_action_restore"), onSelect: () => void restore(), loading: busy === "restore", disabled: busy !== null } } : {}}
          variant={hostedMode ? "canvas" : "page"}
        />
      ) : releaseBarOn ? <div ref={setReleaseBarSlot} className="am-rb-slot" /> : null}
      <Tabs value={activeTask} onValueChange={(task) => goToTask(task)} idBase="agent-manager">
      {!hostedMode ? <div className="am-task-bar">
        <TabList appearance="underline" className="am-release-task-nav" aria-label={t("version_task_navigation")}>
          {taskItems.map((item) => <Tab key={item.id} value={item.id}>{item.label}{item.count ? <span className="am-task-count" aria-label={t("version_task_pending_count", { count: item.count })}>{item.count}</span> : null}{item.chip ? <span className="am-task-chip">{item.chip}</span> : null}{item.marker ? <span className="am-task-marker" role="img" aria-label={t("version_task_result_waiting")} /> : null}</Tab>)}
        </TabList>
      </div> : null}

      {/* The canvas has no tab list, so its stage is a plain region rather than a labelled tab panel. */}
      <TaskStage value={activeTask} className="am-release-task-stage" tabIndex={-1}>
      {/* The canvas puts Coach's changes first and the release check last, around the configuration. */}
      {hostedMode ? <div ref={setCoachSlot} /> : workbenchPanel}
      {activeTask === "config" ? <>
        {!hostedMode && archived ? <header className="am-release-task-heading">
          {/* Archived Agents are history-only: a read-only heading instead of the draft editor. */}
          <span>{t("version_config_eyebrow_archived")}</span><h2>{t("version_config_title_archived")}</h2><p>{t("release_archived_edit_note")}</p>
        </header> : null}
        <div className="am-release-layout">
          <div id="agent-config-view" className="am-release-editor" aria-disabled={archived} tabIndex={-1}>
            {configV2 ? configureV2 : <>
            {configSection("does", t("version_config_section_does"), <>
              <section className="am-release-section am-config-prompt-section">
                <header><div><h2>{t("release_instructions_title")}</h2><p>{t("release_instructions_body")}</p></div></header>
                {feedbackPrefill && !archived ? (
                  <div className="am-release-field-wide">
                    <FeedbackPrefillPanel
                      handoff={feedbackPrefill}
                      baseline={draft.systemPrompt}
                      stale={feedbackPrefillStale}
                      realigning={realigning}
                      onRealign={() => void realignFeedbackPrefill()}
                      onApply={(edited) => { update({ systemPrompt: edited }); setFeedbackPrefillApplied(true); setFeedbackPrefill(null); clearFeedbackPrefill(); }}
                      onDiscard={() => { setFeedbackPrefill(null); clearFeedbackPrefill(); }}
                    />
                  </div>
                ) : null}
                <Field id={`${agentId}-system-prompt`} className="am-release-field-wide" label={t("release_system_prompt")}>
                  <Textarea aria-label={t("release_system_prompt")} name="agent-system-prompt" className="am-release-prompt" maxLength={MAX_PROMPT_CHARS_TEAM} rows={14} disabled={archived} value={draft.systemPrompt} onValueChange={(systemPrompt) => update({ systemPrompt })} />
                  <PromptBudgetHint text={draft.systemPrompt} t={t} />
                </Field>
                <div className="am-release-form-grid am-release-compact-fields">
                  <Checkbox className="am-release-field-wide" name="agent-capability-protocol-block" disabled={archived} checked={draft.capabilityProtocolBlock} onCheckedChange={(capabilityProtocolBlock) => update({ capabilityProtocolBlock })} label={t("release_capability_protocol_block")} description={t("release_capability_protocol_block_help")} />
                  {modelField}
                </div>
              </section>
              <section className="am-release-section">
                <header><div><h2>{t(draft.audienceMode === "private" ? "release_listing_title_private" : "release_listing_title")}</h2><p>{t(draft.audienceMode === "private" ? "release_listing_body_private" : "release_listing_body")}</p></div></header>
                <div className="am-release-form-grid">
                  <Field id={`${agentId}-display-name`} label={t("release_display_name")} error={displayNameInvalid ? t("release_display_name_required") : undefined}>
                    <Input name="agent-display-name" maxLength={40} disabled={archived} value={draft.displayName} onValueChange={(displayName) => update({ displayName })} />
                  </Field>
                  <Field id={`${agentId}-description`} className="am-release-field-wide" label={t("release_description")}>
                    <Textarea aria-label={t("release_description")} name="agent-description" maxLength={200} rows={3} disabled={archived} value={draft.description} onValueChange={(description) => update({ description })} />
                    <small className="am-release-counter">{draft.description.length}/200</small>
                  </Field>
                </div>
              </section>
              {/* Outcome is rarely needed for a private Agent: kept, but folded (agent-release-beginner-experience.md Item 4). */}
              <section className="am-release-section am-config-advanced">
                <Disclosure
                  appearance="row"
                  open={advancedOpen ?? (sharedAgent && (draft.primaryCapabilityRef !== null || willRequireReview))}
                  onOpenChange={setAdvancedOpen}
                  summary={t("release_advanced_title")}
                  meta={<>
                    {selectedPrimaryCapability
                      ? t("release_advanced_summary_primary", { name: localizedCapabilityText(selectedPrimaryCapability, locale).name })
                      : t("release_advanced_summary_optional")}
                    {missingPrimaryCapability ? <> <Badge size="sm" tone="warning">{t("release_advanced_needs_attention")}</Badge></> : null}
                  </>}
                >
                  <div className="am-config-advanced-body">
                  {primaryCapabilityFields}
                  </div>
                </Disclosure>
              </section>
            
            </>)}
            {configSection("uses", t("version_config_section_uses"), <>
              <section className="am-release-section am-config-resources">
                <header><div><h2>{t("version_config_resources_title")}</h2><p>{t("release_capabilities_body")}</p><p>{t("release_skill_scope_body")}</p></div></header>
                <section className="am-config-capability-panel" aria-labelledby={`${agentId}-capabilities-heading`}>
                  <header><div><h3 id={`${agentId}-capabilities-heading`}>{t("version_config_capability_bundles")}</h3><p>{t("version_config_capability_auto_update")}</p></div></header>
                  <div className="am-config-resource-guide" role="note"><strong>{pickerT("guide_title")}</strong><ul><li>{pickerT("concept_tool")}</li><li>{pickerT("concept_skill")}</li><li>{pickerT("concept_plugin")}</li></ul></div>
                  {pickerPlugins.length ? <ResourcePluginPicker plugins={pickerPlugins} selected={selectedPluginIds} canManage={pluginCanManage} disabled={archived} onToggle={togglePlugin} /> : <div className="am-release-picker-grid">
                    {teamPlugins.map((plugin) => <Checkbox key={plugin.id}
                      checked={draft.pluginIds.includes(plugin.id)}
                      disabled={archived || (plugin.status !== "active" && !draft.pluginIds.includes(plugin.id))}
                      onCheckedChange={() => update({ pluginIds: draft.pluginIds.includes(plugin.id) ? draft.pluginIds.filter((id) => id !== plugin.id) : [...draft.pluginIds, plugin.id] })}
                      label={<strong>{plugin.name}</strong>}
                      description={<><small>{plugin.description}</small><em>{t("version_config_capability_resources", { count: plugin.tool_refs.length + plugin.skill_grants.length })}</em></>}
                    />)}
                  </div>}
                  {pickerPlugins.length ? <ResourceSummary {...resourceSummary} /> : null}
                </section>
                {!hostedMode ? <PersonalMcpAgentBindings agentId={agentId} /> : null}
                {!hasCapability ? <p className="am-release-inline-error">{t("release_capability_required")}</p> : null}
                {missingTools.length || missingSkills.length || missingToolConnections.length ? <p className="am-release-inline-error">{t("release_dependency_stale")}</p> : null}
                {audienceBlockedSkills.length ? <p className="am-release-inline-error">{t("release_personal_skill_private_only")}</p> : null}
                <div className="am-config-selected-resources">
                  <div className="am-release-subsection-heading am-release-responsibility-heading"><h3>{t("version_config_resources_selected")}</h3><p>{t("version_config_resources_selected_body", resourceCounts)}</p></div>
                  {missingTools.length ? <div className="am-release-stale-list"><strong>{t("release_unavailable_tools")}</strong>{missingTools.map((ref) => <Checkbox key={ref} name="agent-tool" checked disabled={archived} onCheckedChange={() => toggle("toolRefs", ref)} label={ref} description={<small>{t("release_remove_to_publish")}</small>} />)}</div> : null}
                  {missingToolConnections.length ? <div className="am-release-stale-list"><strong>{t("version_config_unavailable_connections")}</strong>{missingToolConnections.map((id) => <Checkbox key={id} name="agent-tool-connection" checked disabled={archived} onCheckedChange={() => update({ toolConnectionIds: draft.toolConnectionIds.filter((value) => value !== id) })} label={id} description={<small>{t("release_remove_to_publish")}</small>} />)}</div> : null}
                  {missingSkills.length ? <div className="am-release-stale-list"><strong>{t("release_unavailable_skills")}</strong>{missingSkills.map((name) => <Checkbox key={name} name="agent-skill" checked disabled={archived} onCheckedChange={() => toggleSkill(name)} label={name} description={<small>{t("release_remove_to_publish")}</small>} />)}</div> : null}
                  {selectedToolConnections.length ? <div className="am-tool-connection-grid">{selectedToolConnections.map((connection) => <ToolConnectionCard key={connection.id} group={connection} selected disabled={archived} capabilityLabel={toolConnectionSummary(connection)} detailsLabel={t("version_config_connection_details")} typeLabel={t("release_team_connection")} removeHint={t("version_config_resource_remove_hint")} onToggle={() => toggleToolConnection(connection)} />)}</div> : null}
                  {selectedTools.length || selectedSkills.length ? <div className="am-release-picker-grid am-config-selected-exact-resources">
                    {selectedSkills.map((skill) => {
                      const linkedToolNames = skill.linked_tools.map((ref) => { const hit = toolsByRef.get(ref); return hit ? localizedToolText(hit).name : ref; });
                      const requiredSkillNames = (skill.required_skills ?? []).map((name) => { const required = skillsByName.get(name); return required ? authoringSkillTitle(required) : name; });
                      const requiredByNames = selectedSkills.filter((candidate) => (candidate.required_skills ?? []).includes(skill.name)).map((candidate) => authoringSkillTitle(candidate));
                      // A Skill other selected Skills need cannot be removed: its reason keeps the box focusable.
                      return <Checkbox key={`selected-skill:${skill.name}`} name="agent-skill" checked
                        disabled={archived || requiredByNames.length > 0}
                        disabledReason={requiredByNames.length ? t("release_required_by_skills", { skills: listFormatter.format(requiredByNames) }) : undefined}
                        onCheckedChange={() => toggleSkill(skill.name)}
                        label={<strong>{authoringSkillTitle(skill, locale)}</strong>}
                        description={<><small>{authoringSkillDescription(skill, locale) || t("release_skill_fallback")}</small>{requiredSkillNames.length ? <small>{t("release_required_skills", { skills: listFormatter.format(requiredSkillNames) })}</small> : null}{linkedToolNames.length ? <small>{t("release_linked_tools", { tools: listFormatter.format(linkedToolNames) })}</small> : null}{skill.script_runtime === "disabled" ? <small role="note" data-testid="skill-scripts-disabled">{t("release_skill_scripts_disabled")}</small> : null}<em>Skill · {requiredByNames.length ? t("release_dependency_in_use") : t("version_config_resource_remove_hint")}</em></>}
                      />;
                    })}
                    {selectedTools.map((tool) => <Checkbox key={`selected-tool:${tool.stable_ref}`} name="agent-tool" checked disabled={archived} onCheckedChange={() => toggle("toolRefs", tool.stable_ref)}
                      label={<strong>{localizedToolText(tool).name}</strong>}
                      description={<><small>{localizedToolText(tool).description}</small><em>Tool · {t(`release_risk_${tool.risk}` as never)}{!tool.selectable ? ` · ${toolT(toolSelectionLockedReasonKey(tool.locked_reason ?? ""))}` : ""} · {t("version_config_resource_remove_hint")}</em></>}
                    />)}
                  </div> : pickedPlugins.length ? <p className="am-ci-note">{t("version_config_resources_from_plugins", { names: listFormatter.format(pickedPlugins.map((plugin) => plugin.name)) })}</p>
                    : !hasResources ? <EmptyState layout="list" title={t("version_config_resources_none")} body={t("version_config_resources_none_body")} /> : null}
                </div>

              </section>
            
            </>, !archived ? <Button variant="secondary" size="sm" onClick={() => { if (closedSections.has("uses")) toggleSection("uses"); setAddResourcesOpen(true); }}>{t("version_config_resources_add_action")}</Button> : undefined)}
            {configSection("who", t("version_config_section_who"), <>
              <section className="am-release-section">
                <header><div><h2>{t("release_audience_title")}</h2><p>{t("release_audience_body")}</p></div></header>
                <SegmentedControl<AudienceMode> className="am-release-segments" aria-label={t("release_audience_title")} value={draft.audienceMode} onValueChange={(audienceMode) => { if (audienceMode !== draft.audienceMode) update({ audienceMode }); }}>{(["private", "custom", "teamwide"] as const).map((mode) => <Segment key={mode} value={mode} disabled={archived}>{t(`release_audience_${mode}` as never)}</Segment>)}</SegmentedControl>
                <p className="am-release-audience-explanation">{t(`release_audience_${draft.audienceMode}_body` as never)}</p>
                {draft.audienceMode !== "private" ? <PersonalToolAudienceNotice agentId={agentId} /> : null}
                {draft.audienceMode === "custom" ? <div className="am-release-directory"><SearchField name="agent-audience-search" label={t("release_find_people")} placeholder={t("release_find_people_placeholder")} disabled={archived} value={directoryQuery} onChange={setDirectoryQuery} />{customAudienceInvalid ? <p className="am-release-inline-error">{t("release_custom_required")}</p> : null}<div>{groups.map((group) => <Checkbox key={`group:${group.id}`} name="agent-audience-group" checked={selectedAudienceGroups.has(group.id)} disabled={archived} onCheckedChange={() => toggle("groupIds", group.id)} label={<strong>{group.name}</strong>} description={<small>{t("release_group_members", { count: group.member_count })}</small>} />)}{users.map((user) => <Checkbox key={`user:${user.id}`} name="agent-audience-user" checked={selectedAudienceUsers.has(user.id)} disabled={archived} onCheckedChange={() => toggle("userIds", user.id)} label={<strong>{user.display_name}</strong>} description={<small>{user.email_masked}</small>} />)}{[...draft.groupIds.filter((id) => !groups.some((group) => group.id === id)), ...draft.userIds.filter((id) => !users.some((user) => user.id === id))].map((id) => <Checkbox key={`unresolved:${id}`} name="agent-audience-principal" checked disabled={archived} onCheckedChange={() => draft.groupIds.includes(id) ? toggle("groupIds", id) : toggle("userIds", id)} label={<strong>{id}</strong>} description={<small>{t("release_selected_principal")}</small>} />)}</div></div> : null}
              </section>
              <AgentKnowledgeSourcesPanel key={`knowledge:${agentId}`} agentId={agentId} value={draft.knowledgeAccess} disabled={!detail.actions.edit || busy !== null || archived} searchWarning={knowledgeSearchWarning} onChange={(knowledgeAccess) => update({ knowledgeAccess })} />
              <section className="am-release-section"><AgentOptionalSkillsPanel key={agentId} agentId={agentId} value={draft.extensionFields.runtime_extensions} audience={draft.audienceMode} disabled={!detail.actions.edit || busy !== null} onChange={(runtime_extensions) => {
                const baseline = detail.working_copy ?? detail.live;
                update({
                  extensionFields: runtime_extensions === null && !Object.hasOwn(baseline.definition, "runtime_extensions")
                    ? {}
                    : { runtime_extensions },
                });
              }} /></section>
              <section className="am-release-advanced"><Disclosure appearance="row" summary={t("release_output_contract_title")}><p>{t("release_output_contract_body")}</p><Field id={`${agentId}-output-contract`} label={t("release_output_contract_json")} error={outputSchemaInvalid ? t("release_output_schema_invalid") : undefined}><Textarea name="agent-output-contract" mono className="am-release-prompt" rows={8} disabled={archived} value={draft.outputSchema} onValueChange={(outputSchema) => update({ outputSchema })} placeholder={'{\n  "type": "object"\n}'} /></Field></Disclosure></section>
            
              {!hostedMode ? <div className="am-config-market-stack">
              <p role="note">{t("version_config_market_not_listing")}</p>
              {detail.working_copy ? <AgentLocalizationPanel agentId={agentId} archived={archived} parentDirty={dirty} refreshToken={`${detail.working_copy.id}:${detail.working_copy.row_version}`} onLocalizationChanged={() => setSafety(null)} /> : <EmptyState layout="list" title={t("version_config_market_save_first")} body={t("version_config_market_save_first_body")} />}
              {detail.working_copy ? <AgentTaxonomyPanel agentId={agentId} archived={archived} parentDirty={dirty} refreshToken={`${detail.working_copy.id}:${detail.working_copy.row_version}`} onTaxonomyChanged={() => { setSafety(null); void load(); }} /> : null}
              {forkManagerSection}
            </div> : null}
            </>)}
            </>}
            {addResourcesOpen && configV2 && (pickerPlugins.length || !teamPlugins.length) ? (
              <CapabilityPicker
                tabs={["plugins", "tools", "skills"]}
                plugins={visiblePlugins(pickerPlugins, { canManage: pluginCanManage, selected: selectedPluginIds })}
                builtinTools={(catalog?.tools ?? []).filter((tool) => tool.source_kind === "native").map((tool) => pickerToolFromAuthoring(tool, locale, toolT(toolSelectionLockedReasonKey(tool.locked_reason ?? ""))))}
                connections={toolConnections.map((group) => pickerConnectionFromGroup(group, locale, {
                  lockedLabel: toolConnectionSummary(group),
                  toolLockedLabel: (tool) => toolT(toolSelectionLockedReasonKey(tool.locked_reason ?? "")),
                }))}
                skills={(catalog?.skills ?? []).map((skill) => {
                  const audienceAllowed = skill.allowed_audiences.includes(draft.audienceMode);
                  const dependenciesAvailable = (skill.required_skills ?? []).every((name) => skillsByName.has(name));
                  return pickerSkillFromAuthoring(skill, locale, {
                    toolName: (ref) => { const hit = toolsByRef.get(ref); return hit ? localizedToolText(hit).name : ref; },
                    unavailableLabel: !audienceAllowed ? t("release_skill_audience_reason", { audience: t(`release_audience_${draft.audienceMode}`) })
                      : !dependenciesAvailable ? t("release_skill_dependency_unavailable_short") : null,
                  });
                })}
                selected={{
                  pluginIds: selectedPluginIds,
                  toolRefs: new Set(draft.toolRefs),
                  connectionIds: new Set(draft.toolConnectionIds),
                  skillNames: new Set(draft.skillNames),
                }}
                personal={!hostedMode && personalForPicker ? {
                  items: personalForPicker.items.map((connection) => ({
                    id: connection.id,
                    name: connection.name,
                    meta: connection.boundCount
                      ? v2t("personal_bound", { bound: connection.boundCount, total: connection.toolCount })
                      : v2t("personal_unbound", { total: connection.toolCount }),
                  })),
                  renderDetail: (id) => <PersonalMcpAgentBindings agentId={agentId} connectionId={id} />,
                  unavailableNote: personalForPicker.bindable ? null : v2t("personal_unbindable"),
                } : undefined}
                manageLinks={{ plugins: "/capabilities/plugins/", connections: "/capabilities/tools/", skills: "/skills/", personal: "/connections/" }}
                onConfirm={applyStagedCapabilities}
                onClose={() => setAddResourcesOpen(false)}
              />
            ) : addResourcesOpen ? (
              <Dialog variant="drawer" title={t("version_config_resources_add")} onClose={() => setAddResourcesOpen(false)} closeLabel={t("cancel")}>
                <div className="am-config-resource-library">
                  <div className="am-release-subsection-heading"><p>{t("version_config_resources_add_body")}</p></div>
                  <SearchField className="am-config-resource-search" name="agent-resource-search" label={t("version_config_search_all")} placeholder={t("version_config_search_all_placeholder")} value={resourceQuery} onChange={(query) => { setResourceQuery(query); setResourceVisibleCount(8); }} />
                  {/* Redesigned: Team Plugins of a server without the Plugin catalog are picked here too (Configure lists only the selection). */}
                  {configV2 && !pickerPlugins.length && teamPlugins.length ? <div className="am-release-picker-grid">
                    {teamPlugins.map((plugin) => <Checkbox key={plugin.id}
                      checked={draft.pluginIds.includes(plugin.id)}
                      disabled={archived || (plugin.status !== "active" && !draft.pluginIds.includes(plugin.id))}
                      onCheckedChange={() => update({ pluginIds: draft.pluginIds.includes(plugin.id) ? draft.pluginIds.filter((id) => id !== plugin.id) : [...draft.pluginIds, plugin.id] })}
                      label={<strong>{plugin.name}</strong>}
                      description={<><small>{plugin.description}</small><em>{t("version_config_capability_resources", { count: plugin.tool_refs.length + plugin.skill_grants.length })}</em></>}
                    />)}
                  </div> : null}
                  {libraryEmpty ? <EmptyState kind="no-match" layout="list" title={pickerT("no_match_title", { query: resourceQuery.trim() })} body={pickerT("no_match_body")} /> : <>
                  {libraryPlugins.length ? <>
                    <div className="am-config-library-heading"><span>{t("version_config_available_plugins", { count: libraryPlugins.length })}</span><CapabilityLink href="/capabilities/plugins/">{navT("capabilities_catalog")}</CapabilityLink></div>
                    <ResourcePluginPicker plugins={libraryPlugins} selected={selectedPluginIds} canManage={pluginCanManage} disabled={archived} onToggle={togglePlugin} />
                  </> : null}
                  {availableToolConnections.length ? <><div className="am-config-library-heading"><span>{t("version_config_available_connections", { count: availableToolConnections.length })}</span><CapabilityLink href="/capabilities/tools/">{navT("tools_catalog")}</CapabilityLink></div>
                    <div className="am-tool-connection-grid">{availableToolConnections.map((connection) => <ToolConnectionCard key={connection.id} group={connection} selected={false} disabled={archived || !connection.selectable} capabilityLabel={toolConnectionSummary(connection)} detailsLabel={t("version_config_connection_details")} typeLabel={t("release_team_connection")} removeHint={t("version_config_resource_remove_hint")} onToggle={() => toggleToolConnection(connection)} />)}</div></> : null}
                    {availableTools.length ? <><div className="am-config-library-heading am-config-native-tool-heading"><span>{t("version_config_available_tools", { count: availableTools.length })}</span></div>
                    <ResourceToolPicker
                      tools={availableTools.map((tool) => ({
                        ref: tool.stable_ref,
                        name: localizedToolText(tool).name,
                        description: localizedToolText(tool).description,
                        selectable: tool.selectable,
                        riskLabel: `${t(`release_risk_${tool.risk}` as never)} · ${t("release_bowhead_tool")}`,
                        lockedLabel: tool.selectable ? null : toolT(toolSelectionLockedReasonKey(tool.locked_reason ?? "")),
                      }))}
                      plugins={pickerPlugins}
                      selected={new Set(draft.toolRefs)}
                      selectedPluginIds={selectedPluginIds}
                      disabled={archived}
                      onToggle={(ref) => toggle("toolRefs", ref)}
                    /></> : null}
                    {availableSkills.length ? <><div className="am-config-library-heading"><span>{t("version_config_available_skills", { count: availableSkills.length })}</span><CapabilityLink href="/skills/">{t("version_config_manage_skills")}</CapabilityLink></div>
                    <div className="am-release-picker-grid">{visibleAvailableSkills.map((skill) => {
                      const audienceAllowed = skill.allowed_audiences.includes(draft.audienceMode);
                      const linkedToolNames = skill.linked_tools.map((ref) => { const hit = toolsByRef.get(ref); return hit ? localizedToolText(hit).name : ref; });
                      const requiredSkillNames = (skill.required_skills ?? []).map((name) => { const required = skillsByName.get(name); return required ? authoringSkillTitle(required) : name; });
                      const dependenciesAvailable = (skill.required_skills ?? []).every((name) => skillsByName.has(name));
                      // A Skill that cannot be added says why under it (audience or a missing dependency), so the box stays focusable.
                      const unavailableReason = !audienceAllowed ? t("release_skill_audience_reason", { audience: t(`release_audience_${draft.audienceMode}`) })
                        : !dependenciesAvailable ? t("release_skill_dependency_unavailable_short") : undefined;
                      return <Checkbox key={skill.name} name="agent-skill" checked={false}
                        disabled={archived || !audienceAllowed || !dependenciesAvailable}
                        disabledReason={unavailableReason}
                        onCheckedChange={() => toggleSkill(skill.name)}
                        label={<strong>{authoringSkillTitle(skill, locale)}</strong>}
                        description={<><small>{authoringSkillDescription(skill, locale) || t("release_skill_fallback")}</small>{requiredSkillNames.length ? <small>{t("release_required_skills", { skills: listFormatter.format(requiredSkillNames) })}</small> : null}{linkedToolNames.length ? <small>{t("release_linked_tools", { tools: listFormatter.format(linkedToolNames) })}</small> : null}{skill.script_runtime === "disabled" ? <small role="note">{t("release_skill_scripts_disabled")}</small> : null}<em>{skill.source_kind === "team" ? t("release_team_skill") : skill.source_kind === "user" ? t("release_personal_skill") : t("release_bowhead_skill")}{!audienceAllowed ? ` · ${t("release_private_only")}` : ""}</em></>}
                      />;
                    })}</div>{availableSkills.length > resourceVisibleCount ? <Button variant="plain" size="sm" className="am-config-show-more" onClick={() => setResourceVisibleCount((count) => count + 8)}>{t("version_config_show_more", { count: availableSkills.length - resourceVisibleCount })}</Button> : null}</> : null}
                  </>}
                </div>
              </Dialog>
            ) : null}
          </div>

          {hostedMode ? (
            <SaveBar
              dirty={dirty}
              saving={busy === "save"}
              failed={Boolean(error) && dirty}
              guard={false}
              saveVariant={trialLayout ? "secondary" : "primary"}
              saveDisabled={Boolean(hosted?.readOnly) || archived || !needsSave || !hasCapability || missingPrimaryCapability || customAudienceInvalid || optionalAudienceInvalid || displayNameInvalid || outputSchemaInvalid || Boolean(missingTools.length || missingSkills.length || missingToolConnections.length || audienceBlockedSkills.length)}
              onSave={() => void save()}
              onDiscard={() => {
                // Nothing is closed here either (116 acceptance pass 2, G11): same copy as discardHosted.
                void discardHosted();
              }}
            />
          ) : null}
          {/* Archived Agents are read-only: no "Next draft / Save configuration" card (the heading carries the note). */}
          {!hostedMode && !archived && !releaseBarOn ? <aside className="am-release-sidebar">
            <section className="am-release-publish-card">
              <span>{t("version_config_save_eyebrow")}</span><h2>{t("version_config_save_title")}</h2>
              <dl className="am-config-summary"><div><dt>{t("version_config_summary_prompt")}</dt><dd>{t(draft.systemPrompt.trim() ? "version_config_summary_ready" : "version_config_summary_empty")}</dd></div>{selectedPrimaryCapability || missingPrimaryCapability ? <div><dt>{t("version_config_summary_outcome")}</dt><dd>{selectedPrimaryCapability ? localizedCapabilityText(selectedPrimaryCapability, locale).name : t("release_advanced_needs_attention")}</dd></div> : null}<div><dt>{t("version_config_summary_uses")}</dt><dd>{resourceCountLine}</dd></div><div><dt>{t("version_config_summary_audience")}</dt><dd>{t(`release_audience_${draft.audienceMode}` as never)}</dd></div></dl>
              {archived ? <p>{t("release_archived_edit_note")}</p> : <><p>{t(dirty ? "version_config_unsaved" : detail.working_copy ? "version_config_saved" : "version_config_no_draft", { version: detail.live.release_sequence })}</p>{!hasCapability ? <Button variant="danger" size="sm" wrap className="am-config-blocker-link" onClick={() => openSection("uses")}>{t("release_capability_required")}</Button> : null}<Button className="am-release-wide-button" loading={busy === "save"} disabled={busy !== null || !needsSave || !hasCapability || missingPrimaryCapability || customAudienceInvalid || optionalAudienceInvalid || displayNameInvalid || outputSchemaInvalid || Boolean(missingTools.length || missingSkills.length || missingToolConnections.length || audienceBlockedSkills.length)} onClick={() => void save()}>{busy === "save" ? t("release_saving") : t("release_save_draft")}</Button></>}
            </section>
          </aside> : null}
        </div>
      </> : null}

      {hostedMode ? workbenchPanel : null}
      {activeTask === "release" ? (
        <>
          {archived ? <p className="am-ci-note am-release-archived-note">{t("release_archived_edit_note")}</p> : null}
          {!archived && versionAvailability === "disabled" ? (
            <section className="am-ci" aria-labelledby="agent-release-legacy-title">
              <div className="am-ci-card">
                <div className="am-ci-gt">
                  <h3 id="agent-release-legacy-title">{t(draft.audienceMode === "private" ? "version_workbench_title_private" : "release_publish_title")}</h3>
                </div>
                <ol className="am-release-steps">
                  <li data-done={!dirty && Boolean(detail.working_copy)}>{t("release_step_save")}</li>
                  <li data-done={Boolean(safety)}>{t("release_step_safety")}</li>
                  <li data-done={Boolean(detail.pending_candidate) || !detail.working_copy}>{t(draft.audienceMode === "private" ? "release_step_apply_private" : "release_step_publish")}</li>
                </ol>
                <Field id="agent-release-note-legacy" label={t("release_note")}>
                  <Textarea name="agent-release-note" rows={3} maxLength={2000} value={releaseNote} onValueChange={setReleaseNote} placeholder={t("release_note_placeholder")} />
                </Field>
                {needsSave ? <p className="am-ci-note">{t(dirty ? "version_release_save_first" : "version_release_no_draft")}</p> : null}
                {safety ? (
                  <div className="am-ci-ist" data-tone={safety.status === "pass" ? "success" : safety.status === "blocked" ? "error" : "info"}>
                    <span className="am-ci-ist-text" role="status"><strong>{t("release_safety_status", { status: localize(`release_safety_${safety.status}`, safety.status) })}</strong> {safety.summary.reason_codes.length ? [...new Set(safety.summary.reason_codes.map((code) => t(agentReleaseReasonKey(code) as never)))].join(t("version_list_separator")) : t("release_safety_no_findings")}</span>
                  </div>
                ) : null}
                <p className="am-ci-note">{t(draft.audienceMode === "private" ? "release_publish_private_note" : willRequireReview ? "release_publish_team_note" : "release_publish_custom_note")}</p>
                <div className="am-ci-acts">
                  <Button variant={safety?.actions.publish ? "secondary" : "primary"} disabled={busy !== null || dirty || !detail.working_copy} loading={busy === "safety"} onClick={() => void checkSafety()}>{t("release_run_safety")}</Button>
                  {safety?.actions.publish ? <Button variant="primary" disabled={busy !== null || dirty || !detail.actions.publish} loading={busy === "publish"} onClick={() => void publish()}>{t(draft.audienceMode === "private" ? "release_apply_private_action" : willRequireReview ? "release_submit_review" : "release_publish_action")}</Button> : null}
                </div>
              </div>
            </section>
          ) : null}
        </>
      ) : null}


      {evalAvailability === "enabled" && (evalPanelVisited || activeTask === "evaluate") ? (
        <div
          className="am-release-test-assets"
          hidden={activeTask !== "evaluate"}
          aria-hidden={activeTask !== "evaluate" || undefined}
        >
          <AgentEvalPanel
            agentId={agentId}
            agentName={draft.displayName || detail.aggregate.name}
            archived={archived}
            refreshToken={detail.pending_candidate?.candidate_id ?? detail.live.release_id}
            onAskCoach={coachAvailable ? (text) => void openCoachWith(text) : undefined}
            onSuiteSaved={() => setSuitesRefreshKey((value) => value + 1)}
            addCaseRequest={addCaseRequest}
            hideSafetyOnly={evaluateTestState === "no_cases"}
            tools={evalPointTools}
            privateAgent={draft.audienceMode === "private"}
            liveVersion={detail.live.release_sequence}
            onTestSafetyOnly={trialHost && draft.audienceMode === "private" ? () => setSafetyTestRequest((value) => value + 1) : undefined}
            redesigned={configV2}
            liveRevisionId={detail.live.revision_id}
            hasDraft={Boolean(detail.working_copy)}
            onUnsavedChange={configV2 ? setCasesDirty : undefined}
            casesRef={configV2 ? casesRef : undefined}
            reloadRequest={evalReloadRequest}
          />
          {trialHost ? <div ref={setTrialListSlot} className="am-trial-list-slot" /> : null}
        </div>
      ) : null}

      {activeTask === "release" && !hostedMode ? <section id={AGENT_HISTORY_ANCHOR} className="am-release-history">
        <header><span>{t("release_history_eyebrow")}</span><h2>{t("release_history_title")}</h2><p>{t("release_history_body")}</p></header>
        <ol>
          {releases.map((release) => {
            const live = release.release_id === detail.live.release_id;
            return <li key={release.release_id} data-live={live}><div className="am-release-version"><strong>v{release.release_sequence}</strong><span>{live ? t("release_current") : localize(`release_change_${release.change_kind}`, release.change_kind)}</span></div><div><h3>{release.display_name || draft.displayName}</h3><p>{releaseNoteText(release.release_note, t)}</p>{release.release_test && release.release_test.state !== "passed" ? <p className="am-release-test" data-state={release.release_test.state}>{localize(`release_history_test_${release.release_test.state}`, t("release_history_test_other"))}</p> : null}<small>{formatDate(release.activated_at, locale)} · {localize(`release_audience_${release.audience.mode}`, release.audience.mode)} · {t("release_history_risk_label", { level: localize(`risk_effect_${release.risk.level ?? "unknown"}`, release.risk.level ?? "unknown") })}</small></div>{!live && !archived ? <Button size="sm" disabled={busy !== null || Boolean(detail.pending_candidate)} onClick={() => void rollback(release)}>{t("release_restore_as_draft")}</Button> : null}</li>;
          })}
        </ol>
      </section> : null}
      </TaskStage>
      </Tabs>
      </fieldset>
    </div>
  );
}
