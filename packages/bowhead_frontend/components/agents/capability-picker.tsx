"use client";

/**
 * CapabilityPicker: the one dialog that adds Plugins, Tools and Skills to an Agent (capability picker technical
 * design §4 S3; design canvas boards ⑲–㉒ under the twelve unified rules of board ㉔).
 *
 * - The list on the left only chooses what the detail on the right explains: a click, Enter, Space or the arrow keys
 *   never stage anything. 加入 puts an item into the 待加入 tray, and only 加入 N 项 hands the staged ids to
 *   `onConfirm`. 取消, × and Esc change nothing.
 * - What can be added comes first; what the Agent already has sits last under 这个智能体已经有的, collapsed.
 *   Built-in Tools are grouped by the built-in Plugin that brings them; a Team Tool connection is one group and is
 *   added whole from its detail.
 * - My connections never enter the tray: their detail is the caller's own editor with its own save.
 * - Below 640 px the dialog is a bottom sheet: the list first, then a detail view with a back control.
 *
 * Props are display-ready (localized names and lock reasons). The pure helpers are exported for tests and callers.
 */

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronLeft, Plus } from "lucide-react";

import { X } from "@/components/icons";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AppLink } from "@/components/ui/button-link";
import { Dialog } from "@/components/ui/dialog";
import { DisclosureChevron } from "@/components/ui/disclosure";
import { FilterChipGroup, type FilterChipOption } from "@/components/ui/filter-chip";
import { IconButton } from "@/components/ui/icon-button";
import { Notice } from "@/components/ui/notice";
import type { PickerPlugin } from "@/components/ui/resource-picker";
import { SearchField } from "@/components/ui/search-field";
import { useNarrowViewport } from "@/components/ui/sheet";
import { EmptyState } from "@/components/ui/state-block";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import type { ToolConnectionGroup } from "@/lib/agent-tool-connections";
import type { AgentAuthoringSkill, AgentAuthoringTool } from "@/lib/agents-api";
import { authoringSkillDescription, authoringSkillTitle } from "@/lib/skills-meta";
import { localizedToolText, toolDisplay } from "@/lib/tool-display";

import styles from "./capability-picker.module.css";

// ── Props ──────────────────────────────────────────────────────────────────────────────────────────────────────

export type CapabilityTab = "plugins" | "tools" | "skills";
export type PickerToolRisk = AgentAuthoringTool["risk"];

export interface PickerToolItem {
  ref: string;
  name: string;
  description: string;
  risk: PickerToolRisk;
  selectable: boolean;
  /** Why it cannot be added; shown under the name and in the detail. */
  lockedLabel?: string | null;
}

export interface PickerConnectionItem {
  id: string;
  name: string;
  tools: PickerToolItem[];
  selectable: boolean;
  lockedLabel?: string | null;
}

export interface PickerSkillItem {
  name: string;
  title: string;
  description: string;
  source: "builtin" | "team" | "user";
  /** `name`s of the Skills this one needs. Staging it stages those that the Agent does not have yet. */
  requiredSkillNames: string[];
  linkedToolNames: string[];
  /** Why it cannot be added (audience, a missing dependency); shown instead of 加入. */
  unavailableLabel?: string | null;
  scriptsDisabled?: boolean;
}

export interface PickerPersonalItem {
  id: string;
  name: string;
  /** One line under the name, such as how many Tools are bound. */
  meta: string;
}

export interface CapabilityPickerSelection {
  pluginIds: ReadonlySet<string>;
  toolRefs: ReadonlySet<string>;
  connectionIds: ReadonlySet<string>;
  skillNames: ReadonlySet<string>;
}

export interface CapabilityPickerStaged {
  pluginIds: string[];
  toolRefs: string[];
  connectionIds: string[];
  skillNames: string[];
}

export interface CapabilityPickerProps {
  /** The tabs to show, in any order; they are drawn 插件 / 工具 / 技能. `["skills"]` gives the Skills-only picker. */
  tabs: CapabilityTab[];
  /** Built-in then team Plugins in catalog order, already filtered to the ones this person may see; `tools` are Tool refs. */
  plugins: PickerPlugin[];
  /** Why a locked Plugin cannot be added. Defaults to the shared Plugin lock reasons. */
  pluginLockedLabel?: (plugin: PickerPlugin) => string | null;
  /** Every built-in Tool of the catalog, selected ones included. */
  builtinTools: PickerToolItem[];
  /** Every Team Tool connection, selected ones included. */
  connections: PickerConnectionItem[];
  skills: PickerSkillItem[];
  /** What the Agent already has. */
  selected: CapabilityPickerSelection;
  /** My connections: never staged; their detail is the caller's editor. `unavailableNote` replaces the items. */
  personal?: { items: PickerPersonalItem[]; renderDetail: (id: string) => ReactNode; unavailableNote?: string | null };
  manageLinks?: { plugins?: string; connections?: string; skills?: string; personal?: string };
  /** How many built-in Tools the catalog leaves out (turned off by the team, not provided here); the Tools tab says so. */
  hiddenToolCount?: number;
  onConfirm: (staged: CapabilityPickerStaged) => void;
  onClose: () => void;
}

// ── Pure helpers ───────────────────────────────────────────────────────────────────────────────────────────────

const TAB_ORDER: CapabilityTab[] = ["plugins", "tools", "skills"];
const SKILL_SOURCES = ["builtin", "team", "user"] as const;
/** Long Skill groups show this many rows, then 显示更多. */
export const SKILL_GROUP_LIMIT = 8;

/** The built-in Plugin a Tool is listed under: the first built-in Plugin, in catalog order, that brings it. */
export function pluginOwnerOf(ref: string, plugins: readonly PickerPlugin[]): PickerPlugin | null {
  return plugins.find((plugin) => plugin.kind === "builtin" && plugin.tools.includes(ref)) ?? null;
}

/** The first Plugin among `ids`, in catalog order, that brings the Tool. */
function pluginBringing(ref: string, plugins: readonly PickerPlugin[], ids: ReadonlySet<string>): PickerPlugin | null {
  return plugins.find((plugin) => ids.has(plugin.id) && plugin.tools.includes(ref)) ?? null;
}

function addableFirst<T>(items: readonly T[], locked: (item: T) => boolean): T[] {
  return [...items.filter((item) => !locked(item)), ...items.filter(locked)];
}

function byName(a: { name: string }, b: { name: string }): number {
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
}

function stubTool(ref: string): PickerToolItem {
  return { ref, name: toolDisplay(ref).label, description: "", risk: "unknown", selectable: true };
}

export function isWriteRisk(risk: PickerToolRisk): boolean {
  return risk === "external_write" || risk === "destructive";
}

export type ToolGroup =
  | { kind: "plugin"; id: string; plugin: PickerPlugin; tools: PickerToolItem[] }
  | { kind: "unowned"; id: "unowned"; tools: PickerToolItem[] }
  | { kind: "connection"; id: string; connection: PickerConnectionItem }
  | { kind: "personal"; id: "personal"; items: PickerPersonalItem[] }
  | {
      kind: "present";
      id: "present";
      /** Distinct Tools the Agent already has, connections' Tools included. */
      count: number;
      /** Built-in Tools added on their own. */
      individual: PickerToolItem[];
      /** Tools each selected Plugin brings, without the ones listed earlier. */
      byPlugin: Array<{ plugin: PickerPlugin; tools: PickerToolItem[] }>;
      connections: PickerConnectionItem[];
    };

export interface ToolGroupsInput {
  plugins: readonly PickerPlugin[];
  builtinTools: readonly PickerToolItem[];
  connections: readonly PickerConnectionItem[];
  personal?: readonly PickerPersonalItem[] | null;
  selected: CapabilityPickerSelection;
  /** Search filters; what does not match is left out. Everything matches by default. */
  matchTool?: (tool: PickerToolItem) => boolean;
  matchConnection?: (connection: PickerConnectionItem) => boolean;
  matchPersonal?: (item: PickerPersonalItem) => boolean;
}

/**
 * The Tools tab, in display order (rule 7): built-in Tools grouped under the built-in Plugin that owns them (catalog
 * order), then 不属于插件, then one group per Team Tool connection (by name, unavailable ones last), then My connections,
 * then 这个智能体已经有的. Inside a group, addable Tools come first and locked ones last. A Tool the Agent already has
 * (added on its own or brought by a selected Plugin) and a selected connection appear only in the last group.
 */
export function orderToolGroups({
  plugins,
  builtinTools,
  connections,
  personal,
  selected,
  matchTool = () => true,
  matchConnection = () => true,
  matchPersonal = () => true,
}: ToolGroupsInput): ToolGroup[] {
  const known = new Map<string, PickerToolItem>();
  for (const connection of connections) for (const tool of connection.tools) known.set(tool.ref, tool);
  for (const tool of builtinTools) known.set(tool.ref, tool);
  const present = (ref: string) => selected.toolRefs.has(ref) || pluginBringing(ref, plugins, selected.pluginIds) !== null;

  const owned = new Map<string, PickerToolItem[]>();
  const unowned: PickerToolItem[] = [];
  for (const tool of builtinTools) {
    if (present(tool.ref) || !matchTool(tool)) continue;
    const owner = pluginOwnerOf(tool.ref, plugins);
    if (owner) owned.set(owner.id, [...(owned.get(owner.id) ?? []), tool]);
    else unowned.push(tool);
  }
  const locked = (tool: PickerToolItem) => !tool.selectable;
  const groups: ToolGroup[] = [];
  for (const plugin of plugins) {
    const tools = owned.get(plugin.id);
    if (tools?.length) groups.push({ kind: "plugin", id: `plugin:${plugin.id}`, plugin, tools: addableFirst(tools, locked) });
  }
  if (unowned.length) groups.push({ kind: "unowned", id: "unowned", tools: addableFirst(unowned, locked) });
  const open = connections.filter((connection) => !selected.connectionIds.has(connection.id) && matchConnection(connection)).sort(byName);
  for (const connection of addableFirst(open, (item) => !item.selectable)) {
    groups.push({ kind: "connection", id: `connection:${connection.id}`, connection });
  }
  const personalItems = (personal ?? []).filter(matchPersonal);
  if (personalItems.length) groups.push({ kind: "personal", id: "personal", items: personalItems });

  const listed = new Set<string>();
  const individual = builtinTools.filter((tool) => selected.toolRefs.has(tool.ref) && matchTool(tool));
  for (const tool of individual) listed.add(tool.ref);
  const byPlugin: Array<{ plugin: PickerPlugin; tools: PickerToolItem[] }> = [];
  for (const plugin of plugins) {
    if (!selected.pluginIds.has(plugin.id)) continue;
    const tools = plugin.tools
      .filter((ref) => !listed.has(ref))
      .map((ref) => known.get(ref) ?? stubTool(ref))
      .filter(matchTool);
    for (const tool of tools) listed.add(tool.ref);
    if (tools.length) byPlugin.push({ plugin, tools });
  }
  const presentConnections = connections.filter((connection) => selected.connectionIds.has(connection.id) && matchConnection(connection)).sort(byName);
  for (const connection of presentConnections) for (const tool of connection.tools) listed.add(tool.ref);
  if (individual.length || byPlugin.length || presentConnections.length) {
    groups.push({ kind: "present", id: "present", count: listed.size, individual, byPlugin, connections: presentConnections });
  }
  return groups;
}

export interface StageItem {
  kind: "plugin" | "tool" | "connection" | "skill";
  /** Plugin id, Tool ref, connection id or Skill name. */
  id: string;
}

export type StageNote =
  /** A staged Tool was dropped because a Plugin staged after it brings it. */
  | { kind: "tool_in_plugin"; by: string; tool: string; plugin: string }
  /** Staging a Skill also staged the Skills it needs. */
  | { kind: "skill_requires"; by: string; skill: string; required: string[] };

export interface StageState {
  items: StageItem[];
  notes: StageNote[];
}

export interface StageContext {
  plugins: readonly PickerPlugin[];
  skills: readonly PickerSkillItem[];
  selected: CapabilityPickerSelection;
}

export const EMPTY_STAGE: StageState = { items: [], notes: [] };

export function stageKey(item: StageItem): string {
  return `${item.kind}:${item.id}`;
}

function isStaged(state: StageState, kind: StageItem["kind"], id: string): boolean {
  return state.items.some((item) => item.kind === kind && item.id === id);
}

/**
 * Put an item into the tray (rule 8). A Plugin replaces the staged Tools it brings and says so in a note; a Tool a
 * staged Plugin already brings is not staged again; a Skill also stages the Skills it needs (transitively) that the
 * Agent does not have yet.
 */
export function stageWithDedupe(state: StageState, item: StageItem, context: StageContext): StageState {
  if (isStaged(state, item.kind, item.id)) return state;
  const key = stageKey(item);
  if (item.kind === "plugin") {
    const plugin = context.plugins.find((candidate) => candidate.id === item.id);
    const brought = new Set(plugin?.tools ?? []);
    const dropped = state.items.filter((staged) => staged.kind === "tool" && brought.has(staged.id));
    return {
      items: [...state.items.filter((staged) => !dropped.includes(staged)), item],
      notes: [...state.notes, ...dropped.map((tool): StageNote => ({ kind: "tool_in_plugin", by: key, tool: tool.id, plugin: item.id }))],
    };
  }
  if (item.kind === "tool") {
    const stagedPlugins = new Set(state.items.filter((staged) => staged.kind === "plugin").map((staged) => staged.id));
    if (pluginBringing(item.id, context.plugins, stagedPlugins)) return state;
    return { ...state, items: [...state.items, item] };
  }
  if (item.kind === "skill") {
    const skills = new Map(context.skills.map((skill) => [skill.name, skill]));
    const added: string[] = [];
    const queue = [...(skills.get(item.id)?.requiredSkillNames ?? [])];
    while (queue.length) {
      const name = queue.shift()!;
      const skill = skills.get(name);
      if (!skill || skill.unavailableLabel || name === item.id || added.includes(name)) continue;
      if (context.selected.skillNames.has(name) || isStaged(state, "skill", name)) continue;
      added.push(name);
      queue.push(...skill.requiredSkillNames);
    }
    return {
      items: [...state.items, item, ...added.map((name): StageItem => ({ kind: "skill", id: name }))],
      notes: added.length ? [...state.notes, { kind: "skill_requires", by: key, skill: item.id, required: added }] : state.notes,
    };
  }
  return { ...state, items: [...state.items, item] };
}

/**
 * Take an item out of the tray, with its notes. A Skill takes along the staged Skills that need it and the Skills it
 * alone brought in.
 */
export function unstageItem(state: StageState, item: StageItem, context: StageContext): StageState {
  if (item.kind !== "skill") {
    const key = stageKey(item);
    return {
      items: state.items.filter((staged) => stageKey(staged) !== key),
      notes: state.notes.filter((note) => note.by !== key),
    };
  }
  const skills = new Map(context.skills.map((skill) => [skill.name, skill]));
  const needs = (name: string, required: string) => skills.get(name)?.requiredSkillNames.includes(required) ?? false;
  const visited = new Set<string>();
  const remove = (current: StageState, name: string): StageState => {
    if (visited.has(name) || !isStaged(current, "skill", name)) return current;
    visited.add(name);
    const key = `skill:${name}`;
    const own = current.notes.find((note) => note.kind === "skill_requires" && note.by === key);
    let next: StageState = {
      items: current.items.filter((staged) => !(staged.kind === "skill" && staged.id === name)),
      notes: current.notes.filter((note) => note.by !== key),
    };
    for (const staged of [...next.items]) {
      if (staged.kind === "skill" && needs(staged.id, name)) next = remove(next, staged.id);
    }
    for (const required of own?.kind === "skill_requires" ? own.required : []) {
      const stillNeeded = next.items.some((staged) => staged.kind === "skill" && needs(staged.id, required));
      if (!stillNeeded) next = remove(next, required);
    }
    return next;
  };
  return remove(state, item.id);
}

/** The arrays `onConfirm` receives, in staging order. */
export function stagedSelection(state: StageState): CapabilityPickerStaged {
  const of = (kind: StageItem["kind"]) => state.items.filter((item) => item.kind === kind).map((item) => item.id);
  return { pluginIds: of("plugin"), toolRefs: of("tool"), connectionIds: of("connection"), skillNames: of("skill") };
}

// ── Adapters from the authoring catalog ────────────────────────────────────────────────────────────────────────

export function pickerToolFromAuthoring(tool: AgentAuthoringTool, locale: string, lockedLabel?: string | null): PickerToolItem {
  const text = localizedToolText(tool, locale);
  return {
    ref: tool.stable_ref,
    name: text.name,
    description: text.description,
    risk: tool.risk,
    selectable: tool.selectable,
    lockedLabel: tool.selectable ? null : (lockedLabel ?? null),
  };
}

export function pickerConnectionFromGroup(
  group: ToolConnectionGroup,
  locale: string,
  options: { lockedLabel?: string | null; toolLockedLabel?: (tool: AgentAuthoringTool) => string | null } = {},
): PickerConnectionItem {
  return {
    id: group.id,
    name: group.name,
    selectable: group.selectable,
    lockedLabel: group.selectable ? null : (options.lockedLabel ?? null),
    tools: group.tools.map((tool) => pickerToolFromAuthoring(tool, locale, options.toolLockedLabel?.(tool))),
  };
}

export function pickerSkillFromAuthoring(
  skill: AgentAuthoringSkill,
  locale: string,
  options: { toolName?: (ref: string) => string; unavailableLabel?: string | null } = {},
): PickerSkillItem {
  return {
    name: skill.name,
    title: authoringSkillTitle(skill, locale),
    description: authoringSkillDescription(skill, locale),
    source: skill.source_kind,
    requiredSkillNames: skill.required_skills ?? [],
    linkedToolNames: skill.linked_tools.map((ref) => options.toolName?.(ref) ?? toolDisplay(ref).label),
    unavailableLabel: options.unavailableLabel ?? null,
    scriptsDisabled: skill.script_runtime === "disabled",
  };
}

// ── List model ─────────────────────────────────────────────────────────────────────────────────────────────────

interface RowModel {
  /** Detail key: `plugin:<id>`, `tool:<ref>`, `connection:<id>`, `skill:<name>` or `personal:<id>`. */
  key: string;
  title: string;
  meta?: string | null;
  /** The meta line says why it cannot be added, so it wraps instead of being cut. */
  reason?: boolean;
  muted?: boolean;
  badge?: { label: string; tone: BadgeTone } | null;
  /** Its detail offers 加入 (the first such row is selected on open). */
  addable: boolean;
  /** Drawn as a group header (a Plugin's 「插件 X 里的」 row). */
  header?: boolean;
}

interface GroupModel {
  id: string;
  title: string;
  hint?: string | null;
  collapsible: boolean;
  defaultOpen: boolean;
  /** A row in the header that shows the group's subject (a Plugin or a connection). */
  header?: RowModel;
  toggleLabel?: string;
  rows: RowModel[];
  /** Plain, non-selectable lines (a connection's Tools). */
  lines?: Array<{ key: string; title: string; risk: PickerToolRisk }>;
  children?: GroupModel[];
  limit?: number;
  note?: string | null;
  manage?: { href: string; label: string } | null;
}

interface RowEntry {
  row: RowModel;
  ancestors: string[];
}

function collectRows(
  groups: readonly GroupModel[],
  include: (group: GroupModel) => { open: boolean; limit: number },
  out: RowEntry[] = [],
  ancestors: string[] = [],
): RowEntry[] {
  for (const group of groups) {
    if (group.header) out.push({ row: group.header, ancestors });
    const { open, limit } = include(group);
    if (!open) continue;
    const inner = [...ancestors, group.id];
    for (const row of group.rows.slice(0, limit)) out.push({ row, ancestors: inner });
    if (group.children) collectRows(group.children, include, out, inner);
  }
  return out;
}

function splitKey(key: string): [string, string] {
  const at = key.indexOf(":");
  return [key.slice(0, at), key.slice(at + 1)];
}

type ToolSource = "all" | "builtin" | "connections" | "personal";
type SkillSource = "all" | (typeof SKILL_SOURCES)[number];

// ── Component ──────────────────────────────────────────────────────────────────────────────────────────────────

export function CapabilityPicker({
  tabs,
  plugins,
  pluginLockedLabel,
  builtinTools,
  connections,
  skills,
  selected,
  personal,
  manageLinks,
  hiddenToolCount = 0,
  onConfirm,
  onClose,
}: CapabilityPickerProps) {
  const t = useTranslations("capability_picker");
  const reasonT = useTranslations("resource_picker");
  const locale = useLocale();
  const narrow = useNarrowViewport(true);
  const idBase = useId().replace(/[^A-Za-z0-9_-]/g, "");
  const shownTabs = TAB_ORDER.filter((tab) => tabs.includes(tab));
  const availableTabs: CapabilityTab[] = shownTabs.length ? shownTabs : TAB_ORDER;
  const skillsOnly = availableTabs.length === 1 && availableTabs[0] === "skills";

  const [tab, setTab] = useState<CapabilityTab>(availableTabs[0]);
  const [query, setQuery] = useState("");
  const [toolSource, setToolSource] = useState<ToolSource>("all");
  const [skillSource, setSkillSource] = useState<SkillSource>("all");
  const [stage, setStage] = useState<StageState>(EMPTY_STAGE);
  const [chosen, setChosen] = useState<Partial<Record<CapabilityTab, { key: string; pinned: boolean }>>>({});
  const [openMap, setOpenMap] = useState<Record<string, boolean>>({});
  const [searchOpenMap, setSearchOpenMap] = useState<Record<string, boolean>>({});
  const [shown, setShown] = useState<Record<string, number>>({});
  const [narrowView, setNarrowView] = useState<"list" | "detail">("list");
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const chipRefs = useRef(new Map<string, HTMLButtonElement>());
  const backRef = useRef<HTMLButtonElement | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const pendingFocus = useRef<string | null>(null);

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    if (target === "@back") backRef.current?.focus();
    else if (target === "@detail") headingRef.current?.focus();
    else if (target.startsWith("@chip:")) (chipRefs.current.get(target.slice(6)) ?? confirmRef.current)?.focus();
    else rowRefs.current.get(target)?.focus();
  });

  // Lookups and search.
  const pluginById = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const toolByRef = new Map<string, PickerToolItem>();
  for (const connection of connections) for (const tool of connection.tools) toolByRef.set(tool.ref, tool);
  for (const tool of builtinTools) toolByRef.set(tool.ref, tool);
  const connectionById = new Map(connections.map((connection) => [connection.id, connection]));
  const skillByName = new Map(skills.map((skill) => [skill.name, skill]));
  const personalItems = personal && !personal.unavailableNote ? personal.items : [];
  const personalById = new Map(personalItems.map((item) => [item.id, item]));
  const toolName = (ref: string) => toolByRef.get(ref)?.name ?? toolDisplay(ref).label;
  const builtinPresent = (ref: string) => selected.toolRefs.has(ref) || plugins.some((plugin) => selected.pluginIds.has(plugin.id) && plugin.tools.includes(ref));
  const skillTitle = (name: string) => skillByName.get(name)?.title ?? name;
  const listOf = (names: string[]) => names.join(t("list_separator"));

  const needle = query.trim().toLocaleLowerCase(locale);
  const hit = (...fields: Array<string | null | undefined>) =>
    !needle || fields.some((field) => Boolean(field) && field!.toLocaleLowerCase(locale).includes(needle));
  const matchPlugin = (plugin: PickerPlugin) => hit(plugin.name, plugin.description, plugin.useWhen, plugin.example, ...plugin.tools.map(toolName));
  const matchTool = (tool: PickerToolItem) => hit(tool.name, tool.description, tool.ref);
  const matchConnection = (connection: PickerConnectionItem) => hit(connection.name, ...connection.tools.flatMap((tool) => [tool.name, tool.description]));
  const matchPersonal = (item: PickerPersonalItem) => hit(item.name, item.meta);
  const matchSkill = (skill: PickerSkillItem) => hit(skill.title, skill.description, skill.name);

  const counts: Record<CapabilityTab, number> = {
    plugins: plugins.filter(matchPlugin).length,
    tools: builtinTools.filter(matchTool).length + connections.filter(matchConnection).length + personalItems.filter(matchPersonal).length,
    skills: skills.filter(matchSkill).length,
  };
  const tabLabel = (value: CapabilityTab) => t(value === "plugins" ? "tab_plugins" : value === "tools" ? "tab_tools" : "tab_skills");

  // Staging.
  const stagedKeys = new Set(stage.items.map(stageKey));
  const stagedPluginIds = new Set(stage.items.filter((item) => item.kind === "plugin").map((item) => item.id));
  const context: StageContext = { plugins, skills, selected };
  const stageItem = (item: StageItem) => setStage((current) => stageWithDedupe(current, item, context));
  const unstage = (item: StageItem) => setStage((current) => unstageItem(current, item, context));

  const pluginLock = (plugin: PickerPlugin): string | null => {
    if (plugin.selectable) return null;
    const custom = pluginLockedLabel?.(plugin);
    if (custom) return custom;
    const key = plugin.lockedReason ? `reason_${plugin.lockedReason}` : null;
    return key && reasonT.has(key) ? reasonT(key) : t("locked_fallback");
  };
  const stagedBadge = { label: t("badge_staged"), tone: "accent" as const };
  const lockedBadge = { label: t("badge_locked"), tone: "outline" as const };

  // Rows.
  const pluginRow = (plugin: PickerPlugin, header?: string): RowModel => {
    const present = selected.pluginIds.has(plugin.id);
    const lock = present ? null : pluginLock(plugin);
    const staged = stagedKeys.has(`plugin:${plugin.id}`);
    return {
      key: `plugin:${plugin.id}`,
      title: header ?? plugin.name,
      meta: header ? null : (lock ?? (plugin.useWhen || plugin.description || null)),
      reason: Boolean(lock) && !header,
      muted: Boolean(lock),
      badge: present ? null : staged ? stagedBadge : lock ? lockedBadge : null,
      addable: !present && !lock,
      header: Boolean(header),
    };
  };
  const toolRow = (tool: PickerToolItem, present = false): RowModel => {
    const key = `tool:${tool.ref}`;
    if (present) return { key, title: tool.name, meta: tool.description || null, addable: false };
    const staged = stagedKeys.has(key);
    const bringer = staged ? null : pluginBringing(tool.ref, plugins, stagedPluginIds);
    const locked = !tool.selectable;
    return {
      key,
      title: tool.name,
      meta: locked ? tool.lockedLabel || t("locked_fallback") : tool.description || null,
      reason: locked,
      muted: locked,
      badge: staged ? stagedBadge : bringer ? { label: t("badge_staged_plugin"), tone: "neutral" } : locked ? lockedBadge : null,
      addable: !locked,
    };
  };
  const connectionMeta = (connection: PickerConnectionItem) => {
    const count = connection.tools.length;
    const writes = connection.tools.filter((tool) => isWriteRisk(tool.risk)).length;
    if (writes) return t("connection_meta_writes", { count, writes });
    if (count && connection.tools.every((tool) => tool.risk === "read")) return t("connection_meta_read", { count });
    return t("connection_meta", { count });
  };
  const connectionRow = (connection: PickerConnectionItem, present = false): RowModel => {
    const key = `connection:${connection.id}`;
    const locked = !present && !connection.selectable;
    return {
      key,
      title: connection.name,
      meta: locked ? connection.lockedLabel || t("locked_fallback") : connectionMeta(connection),
      reason: locked,
      muted: locked,
      badge: present ? null : stagedKeys.has(key) ? stagedBadge : locked ? lockedBadge : null,
      addable: !present && !locked,
    };
  };
  const skillRow = (skill: PickerSkillItem, present = false): RowModel => {
    const key = `skill:${skill.name}`;
    const locked = !present && Boolean(skill.unavailableLabel);
    return {
      key,
      title: skill.title,
      meta: locked ? skill.unavailableLabel : skill.description || null,
      reason: locked,
      muted: locked,
      badge: present ? null : stagedKeys.has(key) ? stagedBadge : locked ? lockedBadge : null,
      addable: !present && !locked,
    };
  };
  const lines = (connection: PickerConnectionItem) => connection.tools.map((tool) => ({ key: tool.ref, title: tool.name, risk: tool.risk }));
  const manage = (href: string | undefined, label: string) => (href ? { href, label } : null);

  // Tab models.
  const buildPlugins = (): GroupModel[] => {
    const visible = plugins.filter(matchPlugin);
    const open = visible.filter((plugin) => !selected.pluginIds.has(plugin.id));
    const locked = (plugin: PickerPlugin) => Boolean(pluginLock(plugin));
    const builtin = addableFirst(open.filter((plugin) => plugin.kind === "builtin"), locked);
    const team = addableFirst(open.filter((plugin) => plugin.kind === "team"), locked);
    const present = visible.filter((plugin) => selected.pluginIds.has(plugin.id));
    const groups: GroupModel[] = [];
    if (builtin.length) groups.push({ id: "builtin", title: t("section_builtin_plugins", { count: builtin.length }), collapsible: false, defaultOpen: true, rows: builtin.map((plugin) => pluginRow(plugin)) });
    if (team.length) groups.push({ id: "team", title: t("section_team_plugins", { count: team.length }), collapsible: false, defaultOpen: true, rows: team.map((plugin) => pluginRow(plugin)) });
    if (present.length) groups.push({ id: "present", title: t("group_present", { count: present.length }), collapsible: true, defaultOpen: false, rows: present.map((plugin) => pluginRow(plugin)) });
    return groups;
  };

  const buildTools = (): GroupModel[] => {
    const ordered = orderToolGroups({ plugins, builtinTools, connections, personal: personalItems, selected, matchTool, matchConnection, matchPersonal });
    const showBuiltin = toolSource === "all" || toolSource === "builtin";
    const showConnections = toolSource === "all" || toolSource === "connections";
    const showPersonal = Boolean(personal) && (toolSource === "all" || toolSource === "personal");
    const groups: GroupModel[] = [];
    const builtinGroups: GroupModel[] = [];
    let builtinCount = 0;
    for (const group of ordered) {
      if (group.kind === "plugin") {
        builtinCount += group.tools.length;
        builtinGroups.push({
          id: group.id,
          title: t("group_plugin_tools", { name: group.plugin.name, count: group.tools.length }),
          collapsible: true,
          defaultOpen: false,
          header: pluginRow(group.plugin, t("group_plugin_tools", { name: group.plugin.name, count: group.tools.length })),
          toggleLabel: t("group_toggle", { name: group.plugin.name }),
          rows: group.tools.map((tool) => toolRow(tool)),
        });
      } else if (group.kind === "unowned") {
        builtinCount += group.tools.length;
        builtinGroups.push({ id: group.id, title: t("group_unowned", { count: group.tools.length }), collapsible: true, defaultOpen: false, rows: group.tools.map((tool) => toolRow(tool)) });
      }
    }
    if (showBuiltin && builtinGroups.length) {
      groups.push({ id: "builtin", title: t("section_builtin_tools", { count: builtinCount }), collapsible: false, defaultOpen: true, rows: [], children: builtinGroups });
    }
    const connectionGroups = ordered.flatMap((group): GroupModel[] =>
      group.kind === "connection"
        ? [{
            id: group.id,
            title: group.connection.name,
            collapsible: true,
            defaultOpen: false,
            header: connectionRow(group.connection),
            toggleLabel: t("group_toggle", { name: group.connection.name }),
            rows: [],
            lines: lines(group.connection),
          }]
        : [],
    );
    if (showConnections && connectionGroups.length) {
      groups.push({
        id: "connections",
        title: t("section_connections", { count: connectionGroups.length }),
        hint: t("section_connections_hint"),
        collapsible: false,
        defaultOpen: true,
        rows: [],
        children: connectionGroups,
        manage: manage(manageLinks?.connections, t("manage_connections")),
      });
    }
    const personalGroup = ordered.find((group) => group.kind === "personal");
    if (showPersonal && (personalGroup || (personal?.unavailableNote && !needle))) {
      const items = personalGroup?.kind === "personal" ? personalGroup.items : [];
      groups.push({
        id: "personal",
        title: t("section_personal", { count: items.length }),
        hint: t("section_personal_hint"),
        collapsible: false,
        defaultOpen: true,
        rows: items.map((item) => ({ key: `personal:${item.id}`, title: item.name, meta: item.meta, addable: false })),
        note: personal?.unavailableNote ?? null,
        manage: manage(manageLinks?.personal, t("manage_personal")),
      });
    }
    const present = ordered.find((group) => group.kind === "present");
    if (present?.kind === "present" && toolSource !== "personal") {
      const children: GroupModel[] = [];
      if (showBuiltin && present.individual.length) {
        children.push({ id: "present-individual", title: t("present_individual", { count: present.individual.length }), collapsible: false, defaultOpen: true, rows: present.individual.map((tool) => toolRow(tool, true)) });
      }
      if (showBuiltin) {
        for (const { plugin, tools } of present.byPlugin) {
          const title = t("present_by_plugin", { name: plugin.name, count: tools.length });
          children.push({ id: `present-plugin:${plugin.id}`, title, collapsible: false, defaultOpen: true, header: pluginRow(plugin, title), rows: tools.map((tool) => toolRow(tool, true)) });
        }
      }
      if (showConnections) {
        for (const connection of present.connections) {
          const title = t("present_connection", { name: connection.name, count: connection.tools.length });
          children.push({ id: `present-connection:${connection.id}`, title, collapsible: false, defaultOpen: true, header: { ...connectionRow(connection, true), title, meta: null, header: true }, rows: [], lines: lines(connection) });
        }
      }
      const count = new Set(children.flatMap((child) => [...child.rows.map((row) => row.key), ...(child.lines ?? []).map((line) => `tool:${line.key}`)])).size;
      if (children.length) groups.push({ id: "present", title: t("group_present", { count }), collapsible: true, defaultOpen: false, rows: [], children });
    }
    // Rule 7: the first group can be read without opening it.
    const first = groups.flatMap((group) => (group.id === "present" ? [] : group.children ?? [])).find((group) => group.collapsible);
    if (first) first.defaultOpen = true;
    return groups;
  };

  const skillSources = SKILL_SOURCES.filter((source) => skills.some((skill) => skill.source === source));
  const buildSkills = (): GroupModel[] => {
    const visible = skills.filter(matchSkill).filter((skill) => skillSource === "all" || skill.source === skillSource);
    const open = visible.filter((skill) => !selected.skillNames.has(skill.name));
    const groups: GroupModel[] = [];
    for (const source of SKILL_SOURCES) {
      const rows = addableFirst(open.filter((skill) => skill.source === source), (skill) => Boolean(skill.unavailableLabel)).map((skill) => skillRow(skill));
      if (!rows.length) continue;
      const title = t(source === "builtin" ? "section_builtin_skills" : source === "team" ? "section_team_skills" : "section_user_skills", { count: rows.length });
      groups.push({ id: source, title, collapsible: false, defaultOpen: true, rows, limit: SKILL_GROUP_LIMIT });
    }
    const present = visible.filter((skill) => selected.skillNames.has(skill.name));
    if (present.length) groups.push({ id: "present", title: t("group_present", { count: present.length }), collapsible: true, defaultOpen: false, rows: present.map((skill) => skillRow(skill, true)) });
    return groups;
  };

  const groups = tab === "plugins" ? buildPlugins() : tab === "tools" ? buildTools() : buildSkills();
  const listManage = tab === "plugins" ? manage(manageLinks?.plugins, t("manage_plugins")) : tab === "skills" ? manage(manageLinks?.skills, t("manage_skills")) : null;

  const groupKey = (groupId: string, forTab: CapabilityTab = tab) => `${forTab}:${groupId}`;
  const isOpen = (group: GroupModel) => {
    if (!group.collapsible) return true;
    const own = (needle ? searchOpenMap : openMap)[groupKey(group.id)];
    return own ?? (needle ? true : group.defaultOpen);
  };
  const limitOf = (group: GroupModel) => (needle || !group.limit ? Infinity : Math.max(group.limit, shown[groupKey(group.id)] ?? 0));
  const setGroupOpen = (groupId: string, open: boolean, forTab: CapabilityTab = tab) => {
    (needle ? setSearchOpenMap : setOpenMap)((map) => ({ ...map, [groupKey(groupId, forTab)]: open }));
  };

  const allRows = collectRows(groups, () => ({ open: true, limit: Infinity }));
  const visibleRows = collectRows(groups, (group) => ({ open: isOpen(group), limit: limitOf(group) }));
  const exists = (key: string) => {
    const [kind, id] = splitKey(key);
    if (kind === "plugin") return pluginById.has(id);
    if (kind === "tool") return toolByRef.has(id);
    if (kind === "connection") return connectionById.has(id);
    if (kind === "skill") return skillByName.has(id);
    return personalById.has(id);
  };
  const remembered = chosen[tab];
  const rememberedValid = remembered && (remembered.pinned ? exists(remembered.key) : allRows.some((entry) => entry.row.key === remembered.key));
  // On the Tools tab a Plugin group header is addable too, but the first thing to show is a Tool or a connection.
  const preferred = (entry: (typeof allRows)[number]) => entry.row.addable && (tab !== "tools" || splitKey(entry.row.key)[0] !== "plugin");
  const selectedKey =
    (rememberedValid ? remembered.key : null) ??
    visibleRows.find(preferred)?.row.key ??
    allRows.find(preferred)?.row.key ??
    visibleRows.find((entry) => entry.row.addable)?.row.key ??
    allRows.find((entry) => entry.row.addable)?.row.key ??
    visibleRows[0]?.row.key ??
    null;
  const visibleKeys = visibleRows.map((entry) => entry.row.key);
  const tabStopKey = selectedKey && visibleKeys.includes(selectedKey) ? selectedKey : visibleKeys[0];

  const select = (key: string, { open }: { open: boolean }) => {
    setChosen((current) => ({ ...current, [tab]: { key, pinned: false } }));
    if (!visibleKeys.includes(key)) {
      const entry = allRows.find((candidate) => candidate.row.key === key);
      for (const ancestor of entry?.ancestors ?? []) setGroupOpen(ancestor, true);
    }
    if (open && narrow) {
      setNarrowView("detail");
      pendingFocus.current = "@back";
    }
  };

  const viewPlugin = (pluginId: string) => {
    const key = `plugin:${pluginId}`;
    pendingFocus.current = narrow ? "@back" : "@detail";
    if (allRows.some((entry) => entry.row.key === key)) {
      select(key, { open: false });
      return;
    }
    if (availableTabs.includes("plugins") && tab !== "plugins") {
      setTab("plugins");
      setChosen((current) => ({ ...current, plugins: { key, pinned: true } }));
      if (selected.pluginIds.has(pluginId)) setGroupOpen("present", true, "plugins");
      return;
    }
    setChosen((current) => ({ ...current, [tab]: { key, pinned: true } }));
  };

  const onRowKeyDown = (event: KeyboardEvent<HTMLButtonElement>, key: string) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const index = visibleKeys.indexOf(key);
    const nextIndex =
      event.key === "ArrowDown" ? Math.min(visibleKeys.length - 1, index + 1)
      : event.key === "ArrowUp" ? Math.max(0, index - 1)
      : event.key === "Home" ? 0
      : visibleKeys.length - 1;
    const next = visibleKeys[nextIndex];
    if (!next || next === key) return;
    select(next, { open: false });
    rowRefs.current.get(next)?.focus();
  };

  const backToList = () => {
    setNarrowView("list");
    if (selectedKey) pendingFocus.current = selectedKey;
  };

  const onQuery = (value: string) => {
    setQuery(value);
    setSearchOpenMap({});
  };

  // ── Rendering: list ──

  const renderRow = (row: RowModel) => (
    <button
      key={row.key}
      ref={(node) => {
        if (node) rowRefs.current.set(row.key, node);
        else rowRefs.current.delete(row.key);
      }}
      type="button"
      className={styles.row}
      data-header={row.header || undefined}
      data-muted={row.muted || undefined}
      aria-current={row.key === selectedKey ? "true" : undefined}
      tabIndex={row.key === tabStopKey ? 0 : -1}
      onClick={() => select(row.key, { open: true })}
      onKeyDown={(event) => onRowKeyDown(event, row.key)}
    >
      <span className={styles.rowMain}>
        <span className={styles.rowTitle}>{row.title}</span>
        {row.meta ? <span className={styles.rowMeta} data-reason={row.reason || undefined}>{row.meta}</span> : null}
      </span>
      {row.badge ? <Badge tone={row.badge.tone} size="sm" className={styles.rowBadge}>{row.badge.label}</Badge> : null}
    </button>
  );

  const riskBadge = (risk: PickerToolRisk) =>
    risk === "read" ? null : (
      <Badge tone={isWriteRisk(risk) ? "warning" : risk === "unknown" ? "outline" : "neutral"} size="sm" className={styles.rowBadge}>
        {t(`risk_${risk}`)}
      </Badge>
    );

  const renderGroup = (group: GroupModel): ReactNode => {
    const open = isOpen(group);
    const panelId = `${idBase}-${tab}-${group.id}`.replace(/[^A-Za-z0-9_-]/g, "_");
    const limit = limitOf(group);
    const rows = group.rows.slice(0, limit);
    const more = group.rows.length - rows.length;
    const toggle = () => setGroupOpen(group.id, !open);
    let head: ReactNode;
    if (group.collapsible && group.header) {
      head = (
        <div className={styles.groupHead}>
          <IconButton
            size="sm"
            className={styles.toggle}
            label={group.toggleLabel ?? group.title}
            icon={<DisclosureChevron open={open} />}
            expanded={open}
            aria-controls={panelId}
            onClick={toggle}
          />
          {renderRow(group.header)}
        </div>
      );
    } else if (group.collapsible) {
      head = (
        <button type="button" className={styles.groupToggle} aria-expanded={open} aria-controls={panelId} onClick={toggle}>
          <DisclosureChevron open={open} />
          <span className={styles.groupTitle}>{group.title}</span>
        </button>
      );
    } else if (group.header) {
      head = renderRow(group.header);
    } else {
      head = <h4 className={styles.caption}>{group.title}</h4>;
    }
    return (
      <div key={group.id} className={styles.group} role="group" aria-label={group.title}>
        {head}
        {group.hint ? <p className={styles.groupHint}>{group.hint}</p> : null}
        <div id={panelId} className={styles.groupBody} data-indent={group.collapsible || undefined} hidden={!open}>
          {rows.map(renderRow)}
          {more > 0 ? (
            <Button
              variant="plain"
              size="sm"
              className={styles.more}
              onClick={() => {
                setShown((map) => ({ ...map, [groupKey(group.id)]: group.rows.length }));
                pendingFocus.current = group.rows[rows.length]?.key ?? null;
              }}
            >
              {t("show_more", { count: more })}
            </Button>
          ) : null}
          {group.lines?.length ? (
            <ul className={styles.lines}>
              {group.lines.map((line) => (
                <li key={line.key} className={styles.line}>
                  <span className={styles.lineName}>{line.title}</span>
                  {riskBadge(line.risk)}
                </li>
              ))}
            </ul>
          ) : null}
          {group.children?.map(renderGroup)}
          {group.note ? <p className={styles.groupNote}>{group.note}</p> : null}
          {group.manage ? <AppLink className={styles.manage} href={group.manage.href}>{group.manage.label}</AppLink> : null}
        </div>
      </div>
    );
  };

  let chips: ReactNode = null;
  if (tab === "tools") {
    const options: FilterChipOption[] = [
      { value: "all", label: t("source_all") },
      // The same count as the 内置工具 section: Tools the Agent does not have yet (on its own or through a Plugin).
      { value: "builtin", label: t("source_builtin"), count: builtinTools.filter((tool) => matchTool(tool) && !builtinPresent(tool.ref)).length },
      { value: "connections", label: t("source_connections"), count: connections.filter(matchConnection).length },
    ];
    if (personal) options.push({ value: "personal", label: t("source_personal"), count: personalItems.filter(matchPersonal).length });
    chips = <FilterChipGroup className={styles.chips} mode="single" size="sm" aria-label={t("source_label")} options={options} value={toolSource} onValueChange={(value) => setToolSource(value as ToolSource)} />;
  } else if (tab === "skills" && skillSources.length > 1) {
    const options: FilterChipOption[] = [
      { value: "all", label: t("source_all") },
      ...skillSources.map((source) => ({
        value: source,
        label: t(source === "builtin" ? "skill_source_builtin" : source === "team" ? "skill_source_team" : "skill_source_user"),
        count: skills.filter((skill) => skill.source === source && matchSkill(skill)).length,
      })),
    ];
    chips = <FilterChipGroup className={styles.chips} mode="single" size="sm" aria-label={t("skill_source_label")} options={options} value={skillSource} onValueChange={(value) => setSkillSource(value as SkillSource)} />;
  }

  // ── Rendering: detail ──

  const detailHead = (title: string, kind: string, extra?: ReactNode) => (
    <div className={styles.detailHead}>
      <h4 ref={headingRef} tabIndex={-1} className={styles.detailTitle}>{title}</h4>
      <Badge size="sm">{kind}</Badge>
      {extra}
    </div>
  );

  const toolList = (items: Array<PickerToolItem & { mark?: string | null }>) => (
    <div className={styles.brings}>
      <h5 className={styles.label}>{t("brings_label")}</h5>
      <ul className={styles.toolList}>
        {items.map((item) => (
          <li key={item.ref} className={styles.toolItem}>
            <span className={styles.toolText}>
              <span className={styles.toolName}>
                {item.name}
                {item.mark ? <Badge size="sm" className={styles.toolMark}>{item.mark}</Badge> : null}
              </span>
              {item.description ? <span className={styles.toolDesc}>{item.description}</span> : null}
            </span>
            {riskBadge(item.risk)}
          </li>
        ))}
      </ul>
    </div>
  );

  const note = (text: ReactNode, tone: "muted" | "warning" | "info" = "muted") => (
    <Notice tone={tone} announce="off" className={styles.box}>{text}</Notice>
  );

  const stageActions = (item: StageItem, addLabel: string, extra?: ReactNode) => {
    const staged = stagedKeys.has(stageKey(item));
    return (
      <div className={styles.actions}>
        <Button variant="secondary" icon={staged ? undefined : Plus} onClick={() => (staged ? unstage(item) : stageItem(item))}>
          {staged ? t("unstage") : addLabel}
        </Button>
        {extra}
        <span className={styles.actionHint}>{staged ? t("staged_hint") : t("add_hint")}</span>
      </div>
    );
  };

  const viewPluginButton = (plugin: PickerPlugin) => (
    <Button variant="plain" size="sm" onClick={() => viewPlugin(plugin.id)}>{t("view_plugin", { plugin: plugin.name })}</Button>
  );

  const manageLink = (href: string | undefined, label: string) =>
    href ? <AppLink className={styles.manage} href={href}>{label}</AppLink> : null;

  const pluginDetail = (plugin: PickerPlugin) => {
    const present = selected.pluginIds.has(plugin.id);
    const lock = present ? null : pluginLock(plugin);
    const overlap = plugin.tools.filter((ref) => selected.toolRefs.has(ref));
    const purpose = plugin.useWhen ? t("plugin_use_when", { text: plugin.useWhen }) : plugin.description;
    return (
      <>
        {detailHead(plugin.name, t(plugin.kind === "builtin" ? "kind_builtin_plugin" : "kind_team_plugin"))}
        {purpose ? <p className={styles.text}>{purpose}</p> : null}
        {plugin.example ? <p className={styles.text}>{t("plugin_example", { text: plugin.example })}</p> : null}
        {plugin.tools.length
          ? toolList(plugin.tools.map((ref) => ({ ...(toolByRef.get(ref) ?? stubTool(ref)), mark: selected.toolRefs.has(ref) ? t("plugin_tool_selected") : null })))
          : null}
        {plugin.skillCount ? <p className={styles.text}>{t("plugin_skills", { count: plugin.skillCount })}</p> : null}
        {plugin.guidance ? <p className={styles.text}>{t("plugin_guidance")}</p> : null}
        <p className={styles.text}>{t("plugin_audience")}</p>
        {overlap.length && !present ? <p className={styles.muted}>{t("plugin_overlap", { tools: listOf(overlap.map(toolName)) })}</p> : null}
        {present ? note(t("present")) : lock ? (
          <>
            {note(lock)}
            {manageLink(manageLinks?.plugins, t("manage_plugins"))}
          </>
        ) : stageActions({ kind: "plugin", id: plugin.id }, t("add"))}
      </>
    );
  };

  const toolDetail = (tool: PickerToolItem) => {
    const including = pluginBringing(tool.ref, plugins, selected.pluginIds);
    const stagedPlugin = pluginBringing(tool.ref, plugins, stagedPluginIds);
    const owner = pluginOwnerOf(tool.ref, plugins);
    const ownerOffered = owner && !selected.pluginIds.has(owner.id) && !pluginLock(owner) ? owner : null;
    let state: ReactNode;
    if (selected.toolRefs.has(tool.ref)) {
      state = (
        <>
          {note(t("present"))}
          {including ? <p className={styles.muted}>{t("tool_also_in_plugin", { plugin: including.name })}</p> : null}
        </>
      );
    } else if (including) {
      state = (
        <>
          {note(t("tool_included", { plugin: including.name }))}
          <div className={styles.actions}>{viewPluginButton(including)}</div>
        </>
      );
    } else if (stagedPlugin && !stagedKeys.has(`tool:${tool.ref}`)) {
      state = (
        <>
          {note(t("tool_staged_plugin", { plugin: stagedPlugin.name }))}
          <div className={styles.actions}>{viewPluginButton(stagedPlugin)}</div>
        </>
      );
    } else if (!tool.selectable) {
      state = (
        <>
          {note(tool.lockedLabel || t("locked_fallback"))}
          {ownerOffered ? <div className={styles.actions}>{viewPluginButton(ownerOffered)}</div> : null}
        </>
      );
    } else if (ownerOffered) {
      const others = ownerOffered.tools.filter((ref) => ref !== tool.ref).slice(0, 3).map(toolName);
      state = (
        <>
          {note(t("tool_in_plugin", { plugin: ownerOffered.name, tools: listOf(others), count: ownerOffered.tools.length }))}
          {stageActions({ kind: "tool", id: tool.ref }, t("add_tool_only"), viewPluginButton(ownerOffered))}
        </>
      );
    } else {
      state = stageActions({ kind: "tool", id: tool.ref }, t("add"));
    }
    return (
      <>
        {detailHead(tool.name, t("kind_builtin_tool"), riskBadge(tool.risk))}
        {tool.description ? <p className={styles.text}>{tool.description}</p> : null}
        {state}
      </>
    );
  };

  const connectionDetail = (connection: PickerConnectionItem) => {
    const present = selected.connectionIds.has(connection.id);
    const count = connection.tools.length;
    const writes = connection.tools.filter((tool) => isWriteRisk(tool.risk));
    return (
      <>
        {detailHead(connection.name, t("kind_connection"))}
        <p className={styles.text}>{t("connection_body", { count })}</p>
        {count ? toolList(connection.tools) : null}
        {writes.length ? note(t("connection_writes", { name: connection.name, tools: listOf(writes.map((tool) => tool.name)) }), "warning") : null}
        <p className={styles.muted}>{t("connection_snapshot", { count })}</p>
        {present ? note(t("present")) : !connection.selectable ? (
          <>
            {note(connection.lockedLabel || t("locked_fallback"))}
            {manageLink(manageLinks?.connections, t("manage_connections"))}
          </>
        ) : stageActions({ kind: "connection", id: connection.id }, t("connection_add"))}
      </>
    );
  };

  const skillDetail = (skill: PickerSkillItem) => {
    const present = selected.skillNames.has(skill.name);
    const required = skill.requiredSkillNames.filter((name) => !selected.skillNames.has(name)).map(skillTitle);
    const kind = skill.source === "builtin" ? "kind_builtin_skill" : skill.source === "team" ? "kind_team_skill" : "kind_user_skill";
    return (
      <>
        {detailHead(skill.title, t(kind))}
        {skill.description ? <p className={styles.text}>{skill.description}</p> : null}
        {skill.linkedToolNames.length ? <p className={styles.text}>{t("skill_linked_tools", { tools: listOf(skill.linkedToolNames) })}</p> : null}
        {required.length && !present ? <p className={styles.text}>{t("skill_required", { skills: listOf(required) })}</p> : null}
        {skill.scriptsDisabled ? note(t("skill_scripts_disabled")) : null}
        {present ? note(t("present")) : skill.unavailableLabel ? (
          <>
            {note(skill.unavailableLabel)}
            {manageLink(manageLinks?.skills, t("manage_skills"))}
          </>
        ) : stageActions({ kind: "skill", id: skill.name }, t("add"))}
      </>
    );
  };

  const personalDetail = (item: PickerPersonalItem) => (
    <>
      {detailHead(item.name, t("kind_personal"))}
      {note(t("personal_notice"), "info")}
      <div className={styles.personal}>{personal?.renderDetail(item.id)}</div>
    </>
  );

  const renderDetail = (key: string | null): ReactNode => {
    if (!key) return groups.length ? <p className={styles.muted}>{t("detail_empty")}</p> : null;
    const [kind, id] = splitKey(key);
    if (kind === "plugin") {
      const plugin = pluginById.get(id);
      return plugin ? pluginDetail(plugin) : null;
    }
    if (kind === "tool") {
      const tool = toolByRef.get(id);
      return tool ? toolDetail(tool) : null;
    }
    if (kind === "connection") {
      const connection = connectionById.get(id);
      return connection ? connectionDetail(connection) : null;
    }
    if (kind === "skill") {
      const skill = skillByName.get(id);
      return skill ? skillDetail(skill) : null;
    }
    const item = personalById.get(id);
    return item ? personalDetail(item) : null;
  };

  // ── Rendering: tray ──

  const itemName = (item: StageItem) => {
    if (item.kind === "plugin") return pluginById.get(item.id)?.name ?? item.id;
    if (item.kind === "tool") return toolName(item.id);
    if (item.kind === "connection") return connectionById.get(item.id)?.name ?? item.id;
    return skillTitle(item.id);
  };
  const noteText = (stageNote: StageNote) =>
    stageNote.kind === "tool_in_plugin"
      ? t("note_tool_in_plugin", { tool: toolName(stageNote.tool), plugin: pluginById.get(stageNote.plugin)?.name ?? stageNote.plugin })
      : t("note_skill_requires", { skill: skillTitle(stageNote.skill), skills: listOf(stageNote.required.map(skillTitle)) });
  const removeChip = (item: StageItem) => {
    const index = stage.items.findIndex((staged) => stageKey(staged) === stageKey(item));
    const neighbour = stage.items[index + 1] ?? stage.items[index - 1];
    pendingFocus.current = neighbour ? `@chip:${stageKey(neighbour)}` : "@chip:";
    unstage(item);
  };
  const confirm = () => {
    if (stage.items.length) onConfirm(stagedSelection(stage));
    onClose();
  };
  const stagedCount = stage.items.length;

  const footer = (
    <div className={styles.footer} data-narrow={narrow || undefined}>
      <div className={styles.footerRow}>
        <div className={styles.tray}>
          <span className={styles.trayLabel}>{t("tray_label")}</span>
          {stagedCount ? (
            <ul className={styles.trayChips} aria-label={t("tray_list")}>
              {stage.items.map((item) => {
                const key = stageKey(item);
                const name = itemName(item);
                return (
                  <li key={key} className={styles.trayChip}>
                    <span className={styles.trayChipName}>{name}</span>
                    <IconButton
                      ref={(node: HTMLButtonElement | null) => {
                        if (node) chipRefs.current.set(key, node);
                        else chipRefs.current.delete(key);
                      }}
                      size="sm"
                      className={styles.trayChipRemove}
                      label={t("tray_remove", { name })}
                      icon={<X />}
                      onClick={() => removeChip(item)}
                    />
                  </li>
                );
              })}
            </ul>
          ) : (
            <span className={styles.trayEmpty}>{t("tray_empty")}</span>
          )}
        </div>
        <div className={styles.footerActions}>
          <Button variant="ghost" onClick={onClose}>{t("cancel")}</Button>
          <Button ref={confirmRef} variant="primary" onClick={confirm}>
            {stagedCount ? t("confirm_count", { count: stagedCount }) : t("confirm")}
          </Button>
        </div>
      </div>
      <p className={styles.notes} role="status">
        {stage.notes.map((stageNote) => (
          <span key={`${stageNote.by}:${stageNote.kind === "tool_in_plugin" ? stageNote.tool : stageNote.skill}`} className={styles.noteLine}>
            {noteText(stageNote)}
          </span>
        ))}
      </p>
      <p className={styles.hint}>{t("draft_hint")}</p>
    </div>
  );

  // ── Layout ──

  const detailOnly = narrow && narrowView === "detail";
  const listView = (
    <div className={styles.list} role="group" aria-label={t("list_label", { tab: tabLabel(tab) })}>
      {chips}
      {groups.length ? groups.map(renderGroup) : needle ? (
        <EmptyState kind="no-match" layout="list" title={t("no_match_title", { query: query.trim() })} body={t("no_match_body")} />
      ) : (
        <EmptyState kind="empty" layout="list" title={t("empty_title")} announce="off" />
      )}
      {listManage ? <AppLink className={styles.manage} href={listManage.href}>{listManage.label}</AppLink> : null}
      {tab === "tools" && hiddenToolCount > 0 ? (
        <p className={`${styles.hint} ${styles.hiddenNote}`}>
          {t("tools_hidden_note")} <AppLink className={styles.manage} href="/capabilities/tools/">{t("tools_hidden_link")}</AppLink>
        </p>
      ) : null}
    </div>
  );
  const detailView = (
    // Keyed by the selection so another item's detail starts at its top.
    <div key={selectedKey ?? "none"} className={styles.detail} role="region" aria-label={t("detail_label")}>
      {detailOnly ? (
        <Button ref={backRef} variant="plain" size="sm" icon={ChevronLeft} className={styles.back} onClick={backToList}>
          {t("back_to_list")}
        </Button>
      ) : null}
      {renderDetail(selectedKey)}
    </div>
  );
  const pane = (
    <div className={styles.pane}>
      {!narrow ? <>{listView}{detailView}</> : detailOnly ? detailView : listView}
    </div>
  );

  return (
    <Dialog
      title={skillsOnly ? t("title_skills") : t("title_all")}
      width={960}
      presentation="sheet"
      closeLabel={t("cancel")}
      closeOnBackdrop={stagedCount === 0}
      onClose={onClose}
      footer={footer}
    >
      <div className={styles.root} data-narrow={narrow || undefined}>
        {!detailOnly ? (
          <SearchField className={styles.search} label={skillsOnly ? t("search_skills") : t("search_all")} value={query} onChange={onQuery} />
        ) : null}
        {availableTabs.length > 1 ? (
          <Tabs value={tab} onValueChange={(value) => setTab(value as CapabilityTab)} idBase={`${idBase}-capability-tabs`}>
            {!detailOnly ? (
              <TabList appearance="underline" aria-label={t("tabs_label")} className={styles.tabs}>
                {availableTabs.map((value) => (
                  <Tab key={value} value={value}>
                    <span>{tabLabel(value)}</span> <span className={styles.tabCount}>{counts[value]}</span>
                  </Tab>
                ))}
              </TabList>
            ) : null}
            <TabPanel value={tab} className={styles.panel} {...(detailOnly ? { "aria-labelledby": undefined, "aria-label": tabLabel(tab) } : {})}>
              {pane}
            </TabPanel>
          </Tabs>
        ) : (
          <div className={styles.panel}>{pane}</div>
        )}
        {/* The wide dialog's × sits in the title row; the sheet draws its own Close in its head. Same name as 取消. */}
        {!narrow ? <IconButton className={styles.close} label={t("cancel")} icon={<X />} onClick={onClose} /> : null}
      </div>
    </Dialog>
  );
}
