"use client";

/**
 * The Configure form of an Agent (IA P3 F4): 它做什么 / 它能用什么 / 谁能用 / 更多设置, used to edit an Agent (`mode="edit"`,
 * hosted by AgentReleaseManager on its working copy) and to create one (`mode="new"`, hosted by the creation section on
 * its draft). The form is controlled: it owns layout, labels, required rules, limits, the capability picker and the
 * 它能用什么 grouping, and does no loading or saving. Parts that need a released Agent (knowledge sources, optional
 * read-only methods, my connections, listing, copy settings, AI 优化, Coach's strip) come from the edit host.
 */

import { useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Plus } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Disclosure, DisclosureChevron } from "@/components/ui/disclosure";
import { Field } from "@/components/ui/field";
import { HelpPopover } from "@/components/ui/help-popover";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import { SearchField } from "@/components/ui/search-field";
import { FieldRow } from "@/components/ui/section-heading";
import { Segment, SegmentedControl } from "@/components/ui/segmented-control";
import { EmptyState } from "@/components/ui/state-block";
import { pluginToolOwners, pluginsFromCatalog, visiblePlugins, type PickerPlugin } from "@/components/ui/resource-picker";
import { canManageTeamConnections } from "@/components/capabilities/connections-page-tabs";
import { useOptionalAuthSession } from "@/lib/auth/auth-session-context";
import { TEAM_CONNECTIONS_PATH } from "@/lib/connections-paths";
import { pluginsHref } from "@/lib/plugins-paths";
import { MAX_PROMPT_CHARS_TEAM } from "@/lib/agent-prompt-budget";
import { KNOWLEDGE_PLUGIN_ID } from "@/lib/agent-knowledge-sources";
import { optionalSkillsNeedPrivateAudience } from "@/lib/agent-runtime-extensions";
import { groupToolConnections, type ToolConnectionGroup } from "@/lib/agent-tool-connections";
import { agentResourceCounts, keptOnlyReasonKey, keptOnlyToolRefs, toolSelectionLockedReasonKey } from "@/lib/agent-tool-selection";
import { authoringSkillDescription, authoringSkillTitle } from "@/lib/skills-meta";
import { localizedToolText } from "@/lib/tool-display";
import { toolLabel } from "@/lib/tool-labels";
import type { DirectoryGroup, DirectoryUser } from "@/lib/content-share-api";
import type { AgentConfigSectionKey } from "@/lib/agent-draft-changes";
import type { TeamPlugin } from "@/lib/team-plugins-api";
import type {
  AgentAudienceSnapshot,
  AgentAuthoringCatalog,
  AgentAuthoringPrimaryCapability,
  AgentAuthoringSkill,
  AgentAuthoringTool,
  AgentExactSkillGrant,
} from "@/lib/agents-api";
import { PromptBudgetHint } from "./prompt-budget-hint";
import { CapabilityPicker, pickerConnectionFromGroup, pickerSkillFromAuthoring, pickerToolFromAuthoring, type CapabilityPickerProps, type CapabilityPickerStaged } from "./capability-picker";
import { AgentUsesGroups, ConfigRow, RemoveButton, ShareConsequences, UsesContents, UsesPluginContents, builtinToolSections } from "./agent-config-v2";

export type AgentConfigFormMode = "new" | "edit";
export type AgentConfigSection = AgentConfigSectionKey;
export type AudienceMode = AgentAudienceSnapshot["effective_mode"];

/** The radio value of 暂不指定主职责: a Radio value is a string, the value keeps null. */
const NO_PRIMARY_CAPABILITY = "";
/** 标识名: lowercase, starts with a letter, 2–32 characters (the server's rule for a new Agent's name). */
export const AGENT_IDENTIFIER_PATTERN = /^[a-z][a-z0-9_-]{1,31}$/;
/** Limits of the form's text fields, the same when creating and when editing (IA P3 F1). */
export const AGENT_CONFIG_LIMITS = { displayName: 40, description: 200, systemPrompt: MAX_PROMPT_CHARS_TEAM } as const;

/** One Agent's configuration as the form edits it: the working copy's fields, or a creation draft's through its adapter. */
export interface AgentConfigFormValue {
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
  /** 标识名: only a new Agent has one to choose; it cannot change after creation. */
  identifier?: string;
}

/** Whether the value has anything the Agent can use (a Plugin, connection, Tool, Skill or main responsibility). */
export function agentConfigHasResources(value: AgentConfigFormValue | null): boolean {
  return Boolean(
    value?.primaryCapabilityRef
    || value?.pluginIds.length
    || value?.builtinPluginIds.length
    || value?.toolConnectionIds.length
    || value?.toolRefs.length
    || value?.skillNames.length,
  );
}

/** Whether a structured-output text is not a JSON object (empty is valid: no structured output). */
export function agentOutputSchemaInvalid(text: string): boolean {
  if (!text.trim()) return false;
  try {
    const value = JSON.parse(text) as unknown;
    return !value || typeof value !== "object" || Array.isArray(value);
  } catch {
    return true;
  }
}

/** What the value selects, read against the authoring catalog: the rows of 它能用什么 and what blocks a save. */
export interface AgentConfigFacts {
  toolsByRef: Map<string, AgentAuthoringTool>;
  skillsByName: Map<string, AgentAuthoringSkill>;
  toolConnections: ToolConnectionGroup[];
  toolConnectionsById: Map<string, ToolConnectionGroup>;
  keptOnlyTools: Set<string>;
  missingTools: string[];
  missingSkills: string[];
  missingToolConnections: string[];
  audienceBlockedSkills: string[];
  selectedTools: AgentAuthoringTool[];
  selectedToolConnections: ToolConnectionGroup[];
  selectedSkills: AgentAuthoringSkill[];
  pickerPlugins: PickerPlugin[];
  selectedPluginIds: Set<string>;
  pluginToolOwner: Map<string, string>;
  pickedPlugins: PickerPlugin[];
  /** Team Plugins picked on a server without the Plugin catalog. */
  legacyPickedTeamPlugins: TeamPlugin[];
  hasCapability: boolean;
  missingDependency: boolean;
  selectedPrimaryCapability: AgentAuthoringPrimaryCapability | undefined;
  missingPrimaryCapability: boolean;
  outputSchemaInvalid: boolean;
}

export function agentConfigFacts(value: AgentConfigFormValue | null, catalog: AgentAuthoringCatalog | null, teamPlugins: readonly TeamPlugin[], locale: string): AgentConfigFacts {
  const toolsByRef = new Map(catalog?.tools.map((tool) => [tool.stable_ref, tool]) ?? []);
  const skillsByName = new Map(catalog?.skills.map((skill) => [skill.name, skill]) ?? []);
  const toolConnections = groupToolConnections(catalog?.tools ?? []);
  const toolConnectionsById = new Map(toolConnections.map((connection) => [connection.id, connection]));
  // Agents follow a Skill's latest approved revision, so a revision difference is an update, not a missing
  // dependency; only a Skill that is gone or now names a different Skill is.
  const missingSkills = value?.skillNames.filter((name) => {
    const catalogGrant = skillsByName.get(name)?.grant;
    if (!catalogGrant) return true;
    const existingGrant = value.skillGrants.find((grant) => grant.skill_ref.name === name);
    return Boolean(existingGrant && (
      existingGrant.skill_ref.kind !== catalogGrant.skill_ref.kind
      || existingGrant.skill_ref.id !== catalogGrant.skill_ref.id
    ));
  }) ?? [];
  // A Tool the team turned off, or one this deployment lacks, is kept as selected (the run leaves it out); it is
  // neither listed nor unavailable.
  const keptOnlyTools = keptOnlyToolRefs(catalog);
  const missingTools = value?.toolRefs.filter((ref) => !toolsByRef.has(ref) && !keptOnlyTools.has(ref)) ?? [];
  const audienceBlockedSkills = value?.skillNames.filter((name) => {
    const skill = skillsByName.get(name);
    return skill ? !skill.allowed_audiences.includes(value.audienceMode) : false;
  }) ?? [];
  const selectedTools = catalog?.tools.filter((tool) => tool.source_kind === "native" && value?.toolRefs.includes(tool.stable_ref)) ?? [];
  const selectedToolConnections = toolConnections.filter((connection) => value?.toolConnectionIds.includes(connection.id));
  const missingToolConnections = value?.toolConnectionIds.filter((id) => !toolConnectionsById.has(id)) ?? [];
  const selectedSkills = catalog?.skills.filter((skill) => value?.skillNames.includes(skill.name) && !missingSkills.includes(skill.name)) ?? [];
  const pickerPlugins = pluginsFromCatalog(catalog?.plugins, locale);
  const selectedPluginIds = new Set([...(value?.pluginIds ?? []), ...(value?.builtinPluginIds ?? [])]);
  const pluginToolOwner = pluginToolOwners(pickerPlugins, selectedPluginIds);
  const pickedPlugins = pickerPlugins.filter((plugin) => selectedPluginIds.has(plugin.id));
  const legacyPickedTeamPlugins = pickerPlugins.length ? [] : teamPlugins.filter((plugin) => value?.pluginIds.includes(plugin.id));
  const selectedPrimaryCapability = catalog?.primary_capabilities.find((capability) => capability.exact_ref === value?.primaryCapabilityRef);
  return {
    toolsByRef, skillsByName, toolConnections, toolConnectionsById, keptOnlyTools, missingTools, missingSkills, missingToolConnections,
    audienceBlockedSkills, selectedTools, selectedToolConnections, selectedSkills, pickerPlugins, selectedPluginIds, pluginToolOwner,
    pickedPlugins, legacyPickedTeamPlugins,
    hasCapability: agentConfigHasResources(value),
    missingDependency: Boolean(missingTools.length || missingSkills.length || missingToolConnections.length),
    selectedPrimaryCapability,
    missingPrimaryCapability: Boolean(value?.primaryCapabilityRef && !selectedPrimaryCapability),
    outputSchemaInvalid: agentOutputSchemaInvalid(value?.outputSchema ?? ""),
  };
}

/** The required rules of the form, the same when creating and when editing (IA P3 decision 2, F1, F3). */
export interface AgentConfigRules {
  displayNameMissing: boolean;
  descriptionMissing: boolean;
  /** Creating needs instructions; the server requires them for a release too. */
  systemPromptMissing: boolean;
  identifierInvalid: boolean;
  outputSchemaInvalid: boolean;
  /** Something to use, or text-only after its confirmation where the Team allows it. */
  capabilityOk: boolean;
  customAudienceInvalid: boolean;
  optionalAudienceInvalid: boolean;
}

export function agentConfigRules(value: AgentConfigFormValue | null, facts: AgentConfigFacts, options: {
  mode: AgentConfigFormMode;
  textOnlyAllowed: boolean;
  textOnlyConfirmed: boolean;
}): AgentConfigRules {
  return {
    displayNameMissing: !value?.displayName.trim(),
    descriptionMissing: !value?.description.trim(),
    systemPromptMissing: !value?.systemPrompt.trim(),
    identifierInvalid: options.mode === "new" && !AGENT_IDENTIFIER_PATTERN.test((value?.identifier ?? "").trim()),
    outputSchemaInvalid: facts.outputSchemaInvalid,
    capabilityOk: facts.hasCapability || (options.textOnlyAllowed && options.textOnlyConfirmed),
    customAudienceInvalid: value?.audienceMode === "custom" && value.userIds.length + value.groupIds.length === 0,
    optionalAudienceInvalid: value ? optionalSkillsNeedPrivateAudience(value.extensionFields.runtime_extensions, value.audienceMode) : false,
  };
}

// ── Edits: each control's change, shared by both hosts and Configure's original layout ─────────────────────────────

export function withPluginToggled(value: AgentConfigFormValue, plugin: PickerPlugin): Partial<AgentConfigFormValue> {
  if (plugin.kind === "builtin") {
    return { builtinPluginIds: value.builtinPluginIds.includes(plugin.id) ? value.builtinPluginIds.filter((id) => id !== plugin.id) : [...value.builtinPluginIds, plugin.id].sort() };
  }
  return { pluginIds: value.pluginIds.includes(plugin.id) ? value.pluginIds.filter((id) => id !== plugin.id) : [...value.pluginIds, plugin.id] };
}

/** A connection is picked whole: adding it adds its selectable Tools, removing it removes all of its Tools. */
export function withToolConnectionToggled(value: AgentConfigFormValue, connection: ToolConnectionGroup): Partial<AgentConfigFormValue> {
  const selected = value.toolConnectionIds.includes(connection.id);
  const connectionRefs = new Set(connection.tools.map((tool) => tool.stable_ref));
  const selectableConnectionRefs = connection.tools.filter((tool) => tool.selectable).map((tool) => tool.stable_ref);
  return {
    toolConnectionIds: selected
      ? value.toolConnectionIds.filter((id) => id !== connection.id)
      : [...value.toolConnectionIds, connection.id].sort(),
    toolRefs: selected
      ? value.toolRefs.filter((ref) => !connectionRefs.has(ref))
      : [...new Set([...value.toolRefs, ...selectableConnectionRefs])].sort(),
  };
}

export function withListToggled(value: AgentConfigFormValue, field: "toolRefs" | "userIds" | "groupIds", item: string): Partial<AgentConfigFormValue> {
  const current = value[field];
  return { [field]: current.includes(item) ? current.filter((entry) => entry !== item) : [...current, item].sort() };
}

/** Removing a Skill drops its grant; adding one brings the Skills it requires with their grants. Null: a required Skill is unavailable. */
export function withSkillToggled(value: AgentConfigFormValue, name: string, skillsByName: ReadonlyMap<string, AgentAuthoringSkill>): Partial<AgentConfigFormValue> | null {
  if (value.skillNames.includes(name)) {
    return {
      skillNames: value.skillNames.filter((item) => item !== name),
      skillGrants: value.skillGrants.filter((grant) => grant.skill_ref.name !== name),
    };
  }
  const namesToAdd = new Set<string>();
  const visit = (skillName: string): boolean => {
    if (value.skillNames.includes(skillName) || namesToAdd.has(skillName)) return true;
    const skill = skillsByName.get(skillName);
    if (!skill) return false;
    namesToAdd.add(skillName);
    return (skill.required_skills ?? []).every(visit);
  };
  if (!visit(name)) return null;
  const nextGrants = new Map(value.skillGrants.map((grant) => [grant.skill_ref.name, grant]));
  for (const skillName of namesToAdd) {
    const grant = skillsByName.get(skillName)?.grant;
    if (!grant) return {};
    nextGrants.set(skillName, grant);
  }
  return {
    skillNames: [...new Set([...value.skillNames, ...namesToAdd])].sort(),
    skillGrants: [...nextGrants.values()].sort((left, right) => left.skill_ref.name.localeCompare(right.skill_ref.name)),
  };
}

/**
 * The capability picker's 加入 N 项 (capability design rule 5): every staged Plugin, Team Tool connection, built-in Tool
 * and Skill lands in one change, with the same expansion the single toggles apply (a connection adds its selectable
 * Tools; a Skill adds the Skills it requires and their grants).
 */
export function withStagedCapabilities(value: AgentConfigFormValue, staged: CapabilityPickerStaged, facts: Pick<AgentConfigFacts, "pickerPlugins" | "toolConnectionsById" | "skillsByName">): { patch: Partial<AgentConfigFormValue>; dependencyMissing: boolean } {
  const kindOf = new Map(facts.pickerPlugins.map((plugin) => [plugin.id, plugin.kind]));
  const builtinIds = staged.pluginIds.filter((id) => kindOf.get(id) === "builtin");
  const teamIds = staged.pluginIds.filter((id) => kindOf.get(id) === "team");
  const connectionRefs = staged.connectionIds.flatMap((id) => facts.toolConnectionsById.get(id)?.tools.filter((tool) => tool.selectable).map((tool) => tool.stable_ref) ?? []);
  const namesToAdd = new Set<string>();
  let dependencyMissing = false;
  for (const name of staged.skillNames) {
    const pending = new Set<string>();
    const visit = (skillName: string): boolean => {
      if (value.skillNames.includes(skillName) || namesToAdd.has(skillName) || pending.has(skillName)) return true;
      const skill = facts.skillsByName.get(skillName);
      if (!skill?.grant) return false;
      pending.add(skillName);
      return (skill.required_skills ?? []).every(visit);
    };
    if (visit(name)) for (const skillName of pending) namesToAdd.add(skillName);
    else dependencyMissing = true;
  }
  const nextGrants = new Map(value.skillGrants.map((grant) => [grant.skill_ref.name, grant]));
  for (const skillName of namesToAdd) nextGrants.set(skillName, facts.skillsByName.get(skillName)!.grant);
  return {
    patch: {
      builtinPluginIds: [...new Set([...value.builtinPluginIds, ...builtinIds])].sort(),
      pluginIds: [...new Set([...value.pluginIds, ...teamIds])],
      toolConnectionIds: [...new Set([...value.toolConnectionIds, ...staged.connectionIds])].sort(),
      toolRefs: [...new Set([...value.toolRefs, ...staged.toolRefs, ...connectionRefs])].sort(),
      skillNames: [...new Set([...value.skillNames, ...namesToAdd])].sort(),
      skillGrants: [...nextGrants.values()].sort((left, right) => left.skill_ref.name.localeCompare(right.skill_ref.name)),
    },
    dependencyMissing,
  };
}

// ── Layout ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** One Configure section: a toggle that names it with its problem or summary, an optional header action, its body. */
export function ConfigSectionDisclosure({ id, title, open, problem, summary, onToggle, action, children }: {
  id: string;
  title: string;
  open: boolean;
  problem: string | null;
  summary: ReactNode;
  onToggle: () => void;
  action?: ReactNode;
  children: ReactNode;
}) {
  const bodyId = `${id}-body`;
  return (
    <section id={id} className="am-config-disclosure" data-open={open} data-problem={problem ? "true" : undefined}>
      <header>
        {/* Only the toggle is drawn as the section title; a header action keeps its own button look. */}
        <button type="button" className="am-config-disclosure-toggle" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
          <DisclosureChevron open={open} />
          <span><strong>{title}</strong><small className={problem ? "am-release-inline-error" : undefined}>{problem ?? summary}</small></span>
        </button>
        {action}
      </header>
      <div id={bodyId} hidden={!open}>{children}</div>
    </section>
  );
}

export type AgentConfigFieldKey = "displayName" | "description" | "systemPrompt" | "uses" | "identifier" | "outputSchema";

/** Per field: a chip beside its label (你改过 / Coach 改过 / AI 优化过) and what sits under it (a suggestion to accept). */
export type AgentConfigFormAnnotations = Partial<Record<AgentConfigFieldKey, { chip?: ReactNode; detail?: ReactNode }>>;

/** The message under a field, when the host shows it (each host decides when a missing field is reported). */
export type AgentConfigFormErrors = Partial<Record<AgentConfigFieldKey, string | null | undefined>>;

/** What only an existing Agent has: agent-scoped panels and actions, owned and loaded by the edit host. */
export interface AgentConfigEditParts {
  /** Before the sections (Coach's changes on the full page). */
  leading?: ReactNode;
  /** A member's thumbs-down rewrite of 工作说明, above it. */
  instructionsPrefill?: ReactNode;
  /** AI 优化: its button beside the label, its waiting state and its panel under the field. */
  instructionsAction?: ReactNode;
  instructionsBusy?: boolean;
  instructionsPanel?: ReactNode;
  /** 知识来源: placed with the knowledge Plugin or Tools when selected, else after the groups. */
  knowledgeRow?: ReactNode;
  /** 我的连接 under 工具 (full page only). */
  toolsTrailing?: ReactNode[];
  /** 只在任务里指定时使用 under 技能. */
  skillsTrailing?: ReactNode[];
  /** 谁能用: the directory for 指定成员或群组 and the Agent link for 共享后会怎样. */
  audience: {
    users: readonly DirectoryUser[];
    groups: readonly DirectoryGroup[];
    query: string;
    onQueryChange: (query: string) => void;
    copyLink?: { label: string; copiedLabel: string; text: () => string; fallbackPrompt: string };
    /** Shown while the Agent is shared (personal Tools stay the Owner's). */
    notice?: ReactNode;
  };
  /** 更多设置's rows (listing, copy settings, pending proposals); no section without them. */
  more?: ReactNode;
  /** Drawers and dialogs the rows open. */
  trailing?: ReactNode;
  /** My connections in the picker (full page only). */
  pickerPersonal?: CapabilityPickerProps["personal"];
}

export interface AgentConfigFormProps {
  mode: AgentConfigFormMode;
  /** Prefix of the field ids: Configure passes the Agent id, the creation form its own. */
  idBase: string;
  value: AgentConfigFormValue;
  onChange: (patch: Partial<AgentConfigFormValue>) => void;
  /** The authoring catalog, without Skill operation Tools: the picker and the rows read it. */
  catalog: AgentAuthoringCatalog;
  /** Team Plugins, for a server without the Plugin catalog. */
  teamPlugins?: readonly TeamPlugin[];
  disabled?: boolean;
  errors?: AgentConfigFormErrors;
  annotations?: AgentConfigFormAnnotations;
  sections: {
    closed: ReadonlySet<AgentConfigSection>;
    onToggle: (section: AgentConfigSection) => void;
    /** Open a section and bring it into view. */
    onOpen: (section: AgentConfigSection) => void;
    /** What blocks a section, shown in its header instead of the summary. */
    problems?: Partial<Record<AgentConfigSection, string | null>>;
  };
  textOnly: { confirmed: boolean; onChange: (confirmed: boolean) => void };
  picker: { open: boolean; onOpenChange: (open: boolean) => void };
  /** A Skill could not be added because a Skill it requires is unavailable. */
  onSkillDependencyMissing?: () => void;
  onFieldBlur?: (field: AgentConfigFieldKey) => void;
  /** Edit mode: the parts that need a released Agent. */
  edit?: AgentConfigEditParts;
}

function localizedCapabilityText(capability: AgentAuthoringPrimaryCapability, locale: string): { name: string; description: string } {
  return localizedToolText(capability, locale);
}

export function AgentConfigForm({
  mode, idBase, value, onChange, catalog, teamPlugins = [], disabled = false, errors = {}, annotations = {}, sections, textOnly, picker,
  onSkillDependencyMissing, onFieldBlur, edit,
}: AgentConfigFormProps) {
  const t = useTranslations("agents_marketplace");
  const v2t = useTranslations("agent_config_v2");
  const toolT = useTranslations("settings.subagents");
  const pickerT = useTranslations("resource_picker");
  const createT = useTranslations("create_subagent");
  const locale = useLocale();
  // 管理团队连接 opens the Connections page's team tab, which only owners and team administrators may use; the same
  // people manage team Plugins, so their Plugins link opens where Plugins are managed.
  const teamManager = canManageTeamConnections(useOptionalAuthSession()?.me);
  const teamConnectionsHref = teamManager ? TEAM_CONNECTIONS_PATH : undefined;
  // "Advanced" under What it does (Item 4): the Owner's own toggle wins; until then it stays folded.
  const [advancedOpen, setAdvancedOpen] = useState<boolean | null>(null);
  const isNew = mode === "new";
  const facts = agentConfigFacts(value, catalog, teamPlugins, locale);
  const {
    toolsByRef, skillsByName, toolConnections, missingTools, missingSkills, missingToolConnections, audienceBlockedSkills, selectedTools,
    selectedToolConnections, selectedSkills, pickerPlugins, selectedPluginIds, pluginToolOwner, pickedPlugins, legacyPickedTeamPlugins,
    hasCapability, missingDependency, selectedPrimaryCapability, missingPrimaryCapability, outputSchemaInvalid,
  } = facts;
  const textOnlyAllowed = catalog.text_only_allowed === true;
  const sharedAgent = value.audienceMode !== "private";
  const listFormatter = new Intl.ListFormat(locale, { style: "short", type: "conjunction" });
  const sectionId = (section: AgentConfigSection) => isNew ? `${idBase}-config-${section}` : `agent-config-${section}`;
  const usesIdBase = isNew ? `${idBase}-uses` : "agent-uses";
  const fieldId = (name: string) => `${idBase}-${name}`;

  const toggleSkill = (name: string) => {
    const patch = withSkillToggled(value, name, skillsByName);
    if (patch === null) { onSkillDependencyMissing?.(); return; }
    if (Object.keys(patch).length) onChange(patch);
  };
  const applyStaged = (staged: CapabilityPickerStaged) => {
    const { patch, dependencyMissing } = withStagedCapabilities(value, staged, facts);
    onChange(patch);
    if (dependencyMissing) onSkillDependencyMissing?.();
  };
  const toolConnectionSummary = (connection: ToolConnectionGroup) => {
    const locked = connection.tools.find((tool) => !tool.selectable && tool.locked_reason);
    const base = t("version_config_connection_capabilities", { count: connection.tools.length });
    return locked ? `${base} · ${toolT(toolSelectionLockedReasonKey(locked.locked_reason ?? ""))}` : base;
  };

  // Name only the kinds that are present ("2 Plugins · 4 Tools"), with the rule the creation draft and receipt use
  // (agentResourceCounts): a Plugin counts once, not as the Tools it brings.
  const pickedCounts = agentResourceCounts({
    // Kept-only Tools are not listed, so the count leaves them out too.
    tool_refs: value.toolRefs.filter((ref) => !ref.startsWith("teammcp.") && !facts.keptOnlyTools.has(ref)),
    skill_grants: value.skillNames.map((name) => ({ skill_ref: { name } })),
    builtin_plugin_ids: [...selectedPluginIds],
  });
  // Capability design rules 7, 8 and 11: Tools grouped by where they come from, Plugin-brought Tools last, and one
  // count of the Tools the Agent can use (Plugin-brought included, an overlap counted once).
  const pluginBroughtBy = new Map<string, string>();
  for (const plugin of pickedPlugins) for (const ref of plugin.tools) if (!pluginBroughtBy.has(ref)) pluginBroughtBy.set(ref, plugin.name);
  const usableToolCount = new Set([
    ...selectedTools.map((tool) => tool.stable_ref),
    ...selectedToolConnections.flatMap((connection) => connection.tools.map((tool) => tool.stable_ref)),
    ...pluginBroughtBy.keys(),
  ]).size;
  const resourceTotal = pickedPlugins.length
    + (pickerPlugins.length ? pickedPlugins.reduce((total, plugin) => total + plugin.skillCount, 0) + value.skillNames.length : value.skillNames.length)
    + (pickerPlugins.length ? new Set([...value.toolRefs, ...pluginToolOwner.keys()]).size : selectedTools.length)
    + value.toolConnectionIds.length;
  const hasResources = resourceTotal > 0;
  const refName = (ref: string) => { const tool = toolsByRef.get(ref); return tool ? localizedToolText(tool).name : toolLabel(ref).name; };
  const sectionSummary: Record<AgentConfigSection, ReactNode> = {
    does: [
      t(value.systemPrompt.trim() ? "version_config_section_prompt_ready" : "version_config_section_prompt_empty"),
      selectedPrimaryCapability ? t("version_config_section_primary", { name: localizedCapabilityText(selectedPrimaryCapability, locale).name }) : null,
    ].filter(Boolean).join(t("version_list_separator")),
    uses: [
      pickedCounts.plugins ? t("version_config_count_plugins", { count: pickedCounts.plugins }) : null,
      usableToolCount ? v2t("summary_tools_usable", { count: usableToolCount }) : null,
      pickedCounts.skills ? t("version_config_count_skills", { count: pickedCounts.skills }) : null,
    ].filter(Boolean).join(" · ") || t("version_config_count_none"),
    who: t(`release_audience_${value.audienceMode}` as never),
    more: isNew ? createT("section_more_count") : v2t("more_summary"),
  };
  const section = (key: AgentConfigSection, title: string, body: ReactNode, action?: ReactNode) => (
    <ConfigSectionDisclosure id={sectionId(key)} title={title} open={!sections.closed.has(key)} problem={sections.problems?.[key] ?? null}
      summary={sectionSummary[key]} onToggle={() => sections.onToggle(key)} action={action}>{body}</ConfigSectionDisclosure>
  );

  // Shown only when the server offers a real choice. Today Team Agents run on one role (analyst), so there is nothing to
  // pick and the page shows no model line at all (the user, 2026-11-30). Creating never shows it (IA P3 F1).
  const modelField = !isNew && !catalog.model_policy.locked && catalog.model_policy.allowed_roles.length > 1 ? (
    <Field id={fieldId("model-role")} label={t("release_model_role")}>
      <Select name="agent-model-role" disabled={disabled} value={value.model} onValueChange={(model) => onChange({ model })}>{catalog.model_policy.allowed_roles.map((role) => <option key={role} value={role}>{role === "analyst" ? t("release_model_analyst") : role}</option>)}</Select>
    </Field>
  ) : null;
  const selectablePrimaryCapabilities = catalog.primary_capabilities.filter(
    (capability) => capability.selectable || capability.exact_ref === value.primaryCapabilityRef,
  );
  const unavailablePrimaryCapabilities = catalog.primary_capabilities.filter(
    (capability) => !capability.selectable && capability.exact_ref !== value.primaryCapabilityRef,
  );
  const primaryCapabilityFields = <>
    {sharedAgent ? <p className="am-config-advanced-note" role="note">{t("release_advanced_reviewer_note")}</p> : null}
    <header><div><h3>{t("release_primary_title")}</h3><p>{t(sharedAgent ? "release_primary_body" : "release_primary_body_private")}</p></div></header>
    {/* The stored responsibility is no longer in the catalog: shown as a read-only value with what to do instead. */}
    {missingPrimaryCapability ? <div className="am-release-stale-list">
      <Field id={fieldId("primary-unavailable")} label={t("release_primary_unavailable")} readOnly={{ reason: t("release_primary_clear_to_save") }}>
        <span translate="no">{value.primaryCapabilityRef}</span>
      </Field>
    </div> : null}
    {/* A choice that cannot be made says why on its card, so it stays focusable (aria-disabled) and selecting it is ignored. */}
    <RadioGroup
      className="ui-choice-list am-release-primary-grid"
      aria-label={t("release_primary_title")}
      orientation="both"
      value={value.primaryCapabilityRef ?? NO_PRIMARY_CAPABILITY}
      onValueChange={(choice) => {
        const next = choice === NO_PRIMARY_CAPABILITY ? null : choice;
        if (next === value.primaryCapabilityRef) return;
        if (next !== null && !selectablePrimaryCapabilities.some((capability) => capability.exact_ref === next && capability.selectable)) return;
        onChange({ primaryCapabilityRef: next });
      }}
    >
      <Radio value={NO_PRIMARY_CAPABILITY} className="ui-choice" disabled={disabled}>
        <span className="ui-choice__title">{t("release_primary_none")}</span><span className="ui-choice__hint">{t("release_primary_none_body")}</span><em>{t("release_primary_optional")}</em>
      </Radio>
      {selectablePrimaryCapabilities.map((capability) => {
        const copy = localizedCapabilityText(capability, locale);
        return (
          <Radio key={capability.exact_ref} value={capability.exact_ref} className="ui-choice" disabled={disabled} aria-disabled={!capability.selectable || undefined}>
            <span className="ui-choice__title">{copy.name}</span><span className="ui-choice__hint">{copy.description}</span><em>{capability.selectable ? t("release_primary_verified") : t(`release_primary_${capability.verification_state}` as never)}</em>
          </Radio>
        );
      })}
    </RadioGroup>
    {!catalog.primary_capabilities.some((capability) => capability.selectable) ? (
      <EmptyState layout="list" title={t("version_config_capability_empty")} body={t("release_primary_catalog_pending")} secondaryActions={[{ label: t("version_config_capability_configure_resources"), onClick: () => sections.onOpen("uses") }]} />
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
  const advancedParts: Array<[string, string | null]> = [
    [t("release_capability_protocol_block"), value.capabilityProtocolBlock ? v2t("advanced_value_on") : null],
    [v2t("advanced_primary"), selectedPrimaryCapability ? localizedCapabilityText(selectedPrimaryCapability, locale).name : missingPrimaryCapability ? t("release_advanced_needs_attention") : null],
    [v2t("advanced_output"), value.outputSchema.trim() ? v2t("advanced_value_set") : null],
  ];
  const advancedSummary = advancedParts.every(([, part]) => !part)
    ? v2t("advanced_none")
    : advancedParts.map(([name, part]) => part ? v2t("advanced_value", { name, value: part }) : v2t("advanced_unset", { name })).join(v2t("separator"));
  const writeToolNames = [...new Set([...value.toolRefs, ...pluginToolOwner.keys()])]
    .filter((ref) => ["external_write", "destructive"].includes(toolsByRef.get(ref)?.risk ?? ""))
    .map((ref) => { const tool = toolsByRef.get(ref); return tool ? localizedToolText(tool).name : toolLabel(ref).name; });

  // 它能用什么, grouped by kind (config-form R3). A missing item stays in its kind's group, marked to remove before
  // publishing. A Tool's risk is shown only when it is not 只读 (R2): 只读 is the common case, and the summary under the
  // list names everything that writes.
  const toolMeta = (tool: AgentAuthoringTool) => [
    tool.risk !== "read" ? t(`release_risk_${tool.risk}` as never) : null,
    !tool.selectable ? toolT(toolSelectionLockedReasonKey(tool.locked_reason ?? "")) : null,
  ].filter(Boolean).join(" · ") || undefined;
  const pluginContents = (plugin: PickerPlugin) => (
    <UsesPluginContents plugin={plugin} tools={plugin.tools.map((ref) => ({ ref, name: refName(ref), risk: toolsByRef.get(ref)?.risk }))} />
  );
  // Built-in Tools sit in their built-in Plugin's group, like the Tools page (IA P1 tech design §8); a Plugin's own Tools
  // are listed in its row's 包含, so they get no rows of their own here.
  const builtinToolGroups = builtinToolSections(pickerPlugins, selectedTools, (tool) => tool.stable_ref);
  // Knowledge sources narrow the knowledge Tools, so they sit with them: under the Knowledge base Plugin's row when it is
  // picked, else under the knowledge Tool group; with neither they stay in the settings list below, with the warning.
  const knowledgeRow = edit?.knowledgeRow ?? null;
  const knowledgeGroupKey = KNOWLEDGE_PLUGIN_ID.replace(/^builtin:/, "");
  const knowledgeHome: "plugin" | "tools" | null = pickedPlugins.some((plugin) => plugin.id === KNOWLEDGE_PLUGIN_ID) ? "plugin"
    : builtinToolGroups.some((group) => group.key === knowledgeGroupKey) ? "tools" : null;
  const toolRow = (tool: AgentAuthoringTool) => {
    const plugin = pluginBroughtBy.get(tool.stable_ref);
    const meta = [toolMeta(tool), plugin ? v2t("tool_also_in_plugin", { name: plugin }) : null].filter(Boolean).join(" · ") || undefined;
    return <ConfigRow key={`tool:${tool.stable_ref}`} title={localizedToolText(tool).name} meta={meta} action={!disabled ? <RemoveButton name={localizedToolText(tool).name} onRemove={() => onChange(withListToggled(value, "toolRefs", tool.stable_ref))} /> : null} />;
  };
  // `count` is what the group holds; subheads and the rows of settings that sit with a group are not counted.
  const usesGroups = {
    plugins: { count: pickedPlugins.length + legacyPickedTeamPlugins.length, rows: [
      ...pickedPlugins.flatMap((plugin) => [
        <ConfigRow key={`plugin:${plugin.id}`} title={plugin.name} meta={v2t(plugin.guidance ? "plugin_meta_guidance" : "plugin_meta", { count: plugin.tools.length })} action={!disabled ? <RemoveButton name={plugin.name} onRemove={() => onChange(withPluginToggled(value, plugin))} /> : null}>{pluginContents(plugin)}</ConfigRow>,
        ...(plugin.id === KNOWLEDGE_PLUGIN_ID && knowledgeHome === "plugin" && knowledgeRow ? [knowledgeRow] : []),
      ]),
      ...legacyPickedTeamPlugins.map((plugin) => <ConfigRow key={`team-plugin:${plugin.id}`} title={plugin.name} meta={plugin.description} action={!disabled ? <RemoveButton name={plugin.name} onRemove={() => onChange({ pluginIds: value.pluginIds.filter((id) => id !== plugin.id) })} /> : null} />),
    ] },
    tools: {
      count: selectedTools.length + missingTools.length + selectedToolConnections.length + missingToolConnections.length,
      countLabel: v2t("tools_usable", { count: usableToolCount }),
      builtin: builtinToolGroups.map((group) => ({ key: group.key, name: group.name, rows: [
        ...group.tools.map(toolRow),
        ...(group.key === knowledgeGroupKey && knowledgeHome === "tools" && knowledgeRow ? [knowledgeRow] : []),
      ] })),
      missing: [
        ...missingTools.map((ref) => <ConfigRow key={`missing-tool:${ref}`} tone="warning" title={ref} meta={t("release_remove_to_publish")} action={!disabled ? <RemoveButton name={ref} onRemove={() => onChange(withListToggled(value, "toolRefs", ref))} /> : null} />),
        // Kept as selected but never offered again (turned off by the team, not provided here): said once, removable,
        // and not counted, since the run leaves them out.
        ...value.toolRefs.filter((ref) => facts.keptOnlyTools.has(ref)).map((ref) => <ConfigRow key={`kept-tool:${ref}`} title={toolLabel(ref).name} meta={toolT(keptOnlyReasonKey(catalog, ref))} action={!disabled ? <RemoveButton name={toolLabel(ref).name} onRemove={() => onChange(withListToggled(value, "toolRefs", ref))} /> : null} />),
      ],
      connections: [
        ...selectedToolConnections.map((connection) => <ConfigRow key={`connection:${connection.id}`} title={connection.name} meta={toolConnectionSummary(connection)} action={!disabled ? <RemoveButton name={connection.name} onRemove={() => onChange(withToolConnectionToggled(value, connection))} /> : null}>
          <UsesContents summary={v2t("connection_contents")} tools={connection.tools.map((tool) => ({ ref: tool.stable_ref, name: localizedToolText(tool).name, risk: tool.risk }))} />
        </ConfigRow>),
        ...missingToolConnections.map((id) => <ConfigRow key={`missing-connection:${id}`} tone="warning" title={id} meta={t("release_remove_to_publish")} action={!disabled ? <RemoveButton name={id} onRemove={() => onChange({ toolConnectionIds: value.toolConnectionIds.filter((item) => item !== id) })} /> : null} />),
      ],
      // My connections: only the Owner's own runs assemble them, so they are not counted in 能用 N 个 (rule 10, 11).
      trailing: edit?.toolsTrailing ?? [],
    },
    skills: {
      count: selectedSkills.length + missingSkills.length,
      rows: [
        ...selectedSkills.map((skill) => {
          const requiredByNames = selectedSkills.filter((candidate) => (candidate.required_skills ?? []).includes(skill.name)).map((candidate) => authoringSkillTitle(candidate));
          const name = authoringSkillTitle(skill, locale);
          return <ConfigRow key={`skill:${skill.name}`} title={name} meta={authoringSkillDescription(skill, locale) || t("release_skill_fallback")} action={!disabled ? <RemoveButton name={name} disabled={requiredByNames.length > 0} reason={requiredByNames.length ? t("release_required_by_skills", { skills: listFormatter.format(requiredByNames) }) : undefined} onRemove={() => toggleSkill(skill.name)} /> : null}>
            {skill.script_runtime === "disabled" ? <small role="note" data-testid="skill-scripts-disabled">{t("release_skill_scripts_disabled")}</small> : null}
          </ConfigRow>;
        }),
        ...missingSkills.map((name) => <ConfigRow key={`missing-skill:${name}`} tone="warning" title={name} meta={t("release_remove_to_publish")} action={!disabled ? <RemoveButton name={name} onRemove={() => toggleSkill(name)} /> : null} />),
      ],
      // Optional read-only methods are Skills loaded only when someone picks one for a single task (owner decision 5,
      // 2026-12-04): a sub-list of 技能 with its own add and remove in the methods panel, not an option on each Skill.
      trailing: edit?.skillsTrailing ?? [],
    },
  };
  const openPicker = () => { if (sections.closed.has("uses")) sections.onToggle("uses"); picker.onOpenChange(true); };
  const audience = edit?.audience;
  const selectedAudienceUsers = new Set(value.userIds);
  const selectedAudienceGroups = new Set(value.groupIds);
  const unresolvedPrincipals = audience ? [...value.groupIds.filter((id) => !audience.groups.some((group) => group.id === id)), ...value.userIds.filter((id) => !audience.users.some((user) => user.id === id))] : [];
  const customAudienceInvalid = value.audienceMode === "custom" && value.userIds.length + value.groupIds.length === 0;
  const annotation = (field: AgentConfigFieldKey) => annotations[field]?.detail ?? null;

  const instructions = isNew ? (
    <div className="am-release-field-wide am-cfg2-prompt">
      <Field id={fieldId("system-prompt")} label={<span className="am-cfg2-label">{v2t("field_instructions")}{annotations.systemPrompt?.chip}</span>} required error={errors.systemPrompt ?? undefined}>
        <Textarea name="agent-system-prompt" className="am-release-prompt" maxLength={AGENT_CONFIG_LIMITS.systemPrompt} rows={10} disabled={disabled} value={value.systemPrompt}
          onValueChange={(systemPrompt) => onChange({ systemPrompt })} onBlur={() => onFieldBlur?.("systemPrompt")} />
      </Field>
      <PromptBudgetHint text={value.systemPrompt} t={t} />
      {annotation("systemPrompt")}
    </div>
  ) : (
    <div className="am-release-field-wide am-cfg2-prompt">
      <div className="am-cfg2-label-row">
        <label className="am-cfg2-label" htmlFor={fieldId("system-prompt")}>{v2t("field_instructions")}{annotations.systemPrompt?.chip}</label>
        {edit?.instructionsAction}
      </div>
      <Textarea id={fieldId("system-prompt")} aria-label={v2t("field_instructions")} name="agent-system-prompt" className="am-release-prompt" maxLength={AGENT_CONFIG_LIMITS.systemPrompt} rows={14} disabled={disabled} busy={edit?.instructionsBusy} value={value.systemPrompt} onValueChange={(systemPrompt) => onChange({ systemPrompt })} />
      <PromptBudgetHint text={value.systemPrompt} t={t} />
      {edit?.instructionsPanel}
    </div>
  );

  return <>
    {edit?.leading}
    {section("does", v2t("section_does"), <>
      <section className="am-release-section">
        <div className="am-release-form-grid">
          <Field id={fieldId("display-name")} label={<span className="am-cfg2-label">{t("release_display_name")}{annotations.displayName?.chip}</span>} required={isNew} error={errors.displayName ?? undefined}>
            <Input aria-label={t("release_display_name")} name="agent-display-name" maxLength={AGENT_CONFIG_LIMITS.displayName} disabled={disabled} value={value.displayName} onValueChange={(displayName) => onChange({ displayName })} />
          </Field>
          {annotation("displayName") ? <div className="am-release-field-wide">{annotation("displayName")}</div> : null}
          <Field id={fieldId("description")} className="am-release-field-wide" label={<span className="am-cfg2-label">{t("release_description")}{annotations.description?.chip}</span>} required={isNew}
            hint={v2t(isNew || sharedAgent ? "description_helper_shared" : "description_helper")} error={errors.description ?? undefined}>
            <Textarea aria-label={t("release_description")} name="agent-description" maxLength={AGENT_CONFIG_LIMITS.description} rows={3} disabled={disabled} value={value.description} onValueChange={(description) => onChange({ description })} />
            <small className="am-release-counter">{value.description.length}/{AGENT_CONFIG_LIMITS.description}</small>
          </Field>
          {annotation("description") ? <div className="am-release-field-wide">{annotation("description")}</div> : null}
        </div>
      </section>
      <section className="am-release-section am-config-prompt-section">
        {edit?.instructionsPrefill ? <div className="am-release-field-wide">{edit.instructionsPrefill}</div> : null}
        {instructions}
        {modelField ? <div className="am-release-form-grid am-release-compact-fields">{modelField}</div> : null}
      </section>
      {!isNew ? <section className="am-release-section am-config-advanced">
        <Disclosure
          appearance="row"
          open={advancedOpen ?? false}
          onOpenChange={setAdvancedOpen}
          summary={v2t("advanced_title")}
          meta={<>{advancedSummary}{missingPrimaryCapability || outputSchemaInvalid ? <> <Badge size="sm" tone="warning">{t("release_advanced_needs_attention")}</Badge></> : null}</>}
        >
        <div className="am-config-advanced-body">
          <Checkbox className="am-release-field-wide" name="agent-capability-protocol-block" disabled={disabled} checked={value.capabilityProtocolBlock} onCheckedChange={(capabilityProtocolBlock) => onChange({ capabilityProtocolBlock })} label={t("release_capability_protocol_block")} description={t("release_capability_protocol_block_help")} />
          {primaryCapabilityFields}
          <div className="am-cfg2-output">
            <h3>{t("release_output_contract_title")}</h3>
            <p>{t("release_output_contract_body")}</p>
            <Field id={fieldId("output-contract")} label={t("release_output_contract_json")} error={outputSchemaInvalid ? t("release_output_schema_invalid") : undefined}>
              <Textarea name="agent-output-contract" mono className="am-release-prompt" rows={8} disabled={disabled} value={value.outputSchema} onValueChange={(outputSchema) => onChange({ outputSchema })} placeholder={'{\n  "type": "object"\n}'} />
            </Field>
          </div>
        </div>
        </Disclosure>
      </section> : null}
    </>)}
    {section("uses", v2t("section_uses"), <section className="am-release-section am-cfg2-uses">
      <div className="am-cfg2-uses-actions">
        {/* Decision 21: the Tool / Skill / Plugin explanations sit in one popover, on its own line under the title so the
            add button (in the section header) never reads as part of this sentence. */}
        <span className="am-cfg2-help">{v2t("uses_help")}<HelpPopover label={v2t("uses_help")} title={pickerT("guide_title")}><ul><li>{pickerT("concept_tool")}</li><li>{pickerT("concept_skill")}</li><li>{pickerT("concept_plugin")}</li></ul></HelpPopover></span>
      </div>
      {errors.uses ? <p className="am-release-inline-error">{errors.uses}</p> : null}
      {missingDependency ? <p className="am-release-inline-error">{t("release_dependency_stale")}</p> : null}
      {audienceBlockedSkills.length ? <p className="am-release-inline-error">{t("release_personal_skill_private_only")}</p> : null}
      {annotation("uses")}
      {/* Config-form R3: rows of one kind sit under one title with their count, instead of a kind column on every row. */}
      <AgentUsesGroups idBase={usesIdBase} label={v2t("uses_selected")} {...usesGroups}>
        {knowledgeHome === null && knowledgeRow ? <ul className="am-cfg2-rows am-cfg2-settings-rows">{knowledgeRow}</ul> : null}
      </AgentUsesGroups>
      {!hasResources && !pickedPlugins.length && !legacyPickedTeamPlugins.length ? (
        // At creation the section heading carries the add button, so the empty state has none of its own (IA P3 F3).
        <EmptyState layout="list" title={v2t("empty_title")} body={v2t(textOnlyAllowed ? "empty_body" : "empty_body_required")} announce="off"
          primaryAction={!disabled && !isNew ? { label: v2t("uses_add"), onClick: () => picker.onOpenChange(true) } : undefined} />
      ) : null}
      {!hasCapability && textOnlyAllowed ? <Checkbox name="agent-text-only" checked={textOnly.confirmed} disabled={disabled} onCheckedChange={textOnly.onChange} label={v2t("text_only_confirm")} /> : null}
      <ul className="am-cfg2-summary">
        <li>{writeToolNames.length ? v2t("summary_writes", { names: listFormatter.format(writeToolNames) }) : v2t("summary_writes_none")}</li>
        <li>{v2t("summary_scope")}</li>
      </ul>
    </section>, !disabled ? (
      // The add action sits in the section header with a plus, like the other sections' actions (capability design rule 3).
      <Button variant="secondary" size="sm" icon={Plus} onClick={openPicker}>{v2t("uses_add")}</Button>
    ) : undefined)}
    {section("who", v2t("section_who"), isNew ? <section className="am-release-section">
      {/* Creation releases a private v1; sharing is a Configure change that is tested and approved (FR4). */}
      <FieldRow title={t("release_audience_private")} description={createT("create_who_note")} control={null} />
    </section> : <section className="am-release-section">
      <SegmentedControl<AudienceMode> className="am-release-segments" aria-label={t("release_audience_title")} value={value.audienceMode} onValueChange={(audienceMode) => { if (audienceMode !== value.audienceMode) onChange({ audienceMode }); }}>{(["private", "custom", "teamwide"] as const).map((audienceMode) => <Segment key={audienceMode} value={audienceMode} disabled={disabled}>{t(`release_audience_${audienceMode}` as never)}</Segment>)}</SegmentedControl>
      {value.audienceMode !== "private" ? <p className="am-release-audience-explanation">{t(`release_audience_${value.audienceMode}_body` as never)}</p> : null}
      {value.audienceMode === "custom" && audience ? <div className="am-release-directory">
        <SearchField name="agent-audience-search" label={t("release_find_people")} placeholder={t("release_find_people_placeholder")} disabled={disabled} value={audience.query} onChange={audience.onQueryChange} />
        {customAudienceInvalid ? <p className="am-release-inline-error">{t("release_custom_required")}</p> : null}
        {/* Config-form R3: groups and members each under one title with their count, instead of mixed in one grid. */}
        <div className="am-release-directory-list">
          {audience.groups.length ? <AudienceGroup id="agent-audience-groups" title={t("release_audience_groups_title")} count={audience.groups.length}>
            {audience.groups.map((group) => <Checkbox key={`group:${group.id}`} name="agent-audience-group" checked={selectedAudienceGroups.has(group.id)} disabled={disabled} onCheckedChange={() => onChange(withListToggled(value, "groupIds", group.id))} label={<strong>{group.name}</strong>} description={<small>{t("release_group_members", { count: group.member_count })}</small>} />)}
          </AudienceGroup> : null}
          {audience.users.length ? <AudienceGroup id="agent-audience-users" title={t("release_audience_users_title")} count={audience.users.length}>
            {audience.users.map((user) => <Checkbox key={`user:${user.id}`} name="agent-audience-user" checked={selectedAudienceUsers.has(user.id)} disabled={disabled} onCheckedChange={() => onChange(withListToggled(value, "userIds", user.id))} label={<strong>{user.display_name}</strong>} description={<small>{user.email_masked}</small>} />)}
          </AudienceGroup> : null}
          {unresolvedPrincipals.length ? <AudienceGroup id="agent-audience-other" title={t("release_audience_other_title")} count={unresolvedPrincipals.length}>
            {unresolvedPrincipals.map((id) => <Checkbox key={`unresolved:${id}`} name="agent-audience-principal" checked disabled={disabled} onCheckedChange={() => onChange(withListToggled(value, value.groupIds.includes(id) ? "groupIds" : "userIds", id))} label={<strong>{id}</strong>} description={<small>{t("release_selected_principal")}</small>} />)}
          </AudienceGroup> : null}
        </div>
      </div> : null}
      <ShareConsequences mode={value.audienceMode} copyLink={audience?.copyLink} />
      {value.audienceMode !== "private" ? audience?.notice : null}
    </section>)}
    {isNew ? section("more", v2t("section_more"), <section className="am-release-section">
      <div className="am-release-form-grid">
        <Field id={fieldId("identifier")} className="am-release-field-wide" label={createT("slug_label")} hint={createT("slug_hint")} required error={errors.identifier ?? undefined}>
          <Input mono name="agent-identifier" disabled={disabled} value={value.identifier ?? ""} onValueChange={(identifier) => onChange({ identifier: identifier.replace(/\s+/g, "-").toLowerCase() })} onBlur={() => onFieldBlur?.("identifier")} />
        </Field>
        {annotation("identifier") ? <div className="am-release-field-wide">{annotation("identifier")}</div> : null}
        <Field id={fieldId("output-contract")} className="am-release-field-wide" label={v2t("advanced_output")} marker="optional"
          hint={outputSchemaInvalid ? undefined : createT("schema_valid_hint")} error={outputSchemaInvalid ? (errors.outputSchema ?? createT("schema_invalid_hint")) : undefined}>
          <Textarea name="agent-output-contract" mono rows={6} disabled={disabled} value={value.outputSchema} onValueChange={(outputSchema) => onChange({ outputSchema })} placeholder={'{\n  "type": "object"\n}'} />
        </Field>
        {annotation("outputSchema") ? <div className="am-release-field-wide">{annotation("outputSchema")}</div> : null}
      </div>
    </section>) : edit?.more ? section("more", v2t("section_more"), edit.more) : null}
    {edit?.trailing}
    {picker.open ? (
      <CapabilityPicker
        tabs={["plugins", "tools", "skills"]}
        plugins={visiblePlugins(pickerPlugins, { canManage: Boolean(catalog.plugins?.viewer_can_manage), selected: selectedPluginIds })}
        builtinTools={catalog.tools.filter((tool) => tool.source_kind === "native").map((tool) => pickerToolFromAuthoring(tool, locale, toolT(toolSelectionLockedReasonKey(tool.locked_reason ?? ""))))}
        connections={toolConnections.map((group) => pickerConnectionFromGroup(group, locale, {
          lockedLabel: toolConnectionSummary(group),
          toolLockedLabel: (tool) => toolT(toolSelectionLockedReasonKey(tool.locked_reason ?? "")),
        }))}
        skills={catalog.skills.map((skill) => {
          const audienceAllowed = skill.allowed_audiences.includes(value.audienceMode);
          const dependenciesAvailable = (skill.required_skills ?? []).every((name) => skillsByName.has(name));
          return pickerSkillFromAuthoring(skill, locale, {
            toolName: (ref) => { const hit = toolsByRef.get(ref); return hit ? localizedToolText(hit).name : ref; },
            unavailableLabel: !audienceAllowed ? t("release_skill_audience_reason", { audience: t(`release_audience_${value.audienceMode}`) })
              : !dependenciesAvailable ? t("release_skill_dependency_unavailable_short") : null,
          });
        })}
        selected={{
          pluginIds: selectedPluginIds,
          toolRefs: new Set(value.toolRefs),
          connectionIds: new Set(value.toolConnectionIds),
          skillNames: new Set(value.skillNames),
        }}
        personal={edit?.pickerPersonal}
        manageLinks={{ plugins: pluginsHref(teamManager ? "team" : "all"), connections: teamConnectionsHref, skills: "/skills/", personal: "/connections/" }}
        hiddenToolCount={keptOnlyToolRefs(catalog).size}
        onConfirm={applyStaged}
        onClose={() => picker.onOpenChange(false)}
      />
    ) : null}
  </>;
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
