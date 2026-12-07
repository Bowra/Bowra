/**
 * Shared Plugin picker and resource summary for Agent editing (Capability Center brief §4.10,
 * mockup "5 智能体选资源" E1 full / E2 compact).
 *
 * Built-in Plugins come first, then team Plugins (the team group is hidden when empty). Each row says
 * when to use it, gives an example and what it adds. Settings Plugins are never listed, and reasons
 * only an administrator can act on are shown only to administrators; a selected item that later
 * becomes unavailable stays selected with its reason so the owner can still clear it. Skills use `ResourceSkillPicker` (selected by exact `skill_ref.id`); built-in Tools use
 * `ResourceToolPicker`, grouped like the Tools page, with Tools a selected Plugin brings locked as included.
 */
"use client";

import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";

import { CapabilityLink } from "@/components/capabilities/capability-link";
import { teamSettingsPath } from "@/lib/team-settings-paths";
import { toolsPageHref } from "@/lib/connections-paths";
import type { AgentAuthoringPluginLockedReason, AgentAuthoringPluginSection, AgentAuthoringSkill } from "@/lib/agents-api";
import { authoringSkillDescription, authoringSkillTitle } from "@/lib/skills-meta";
import { toolDisplay } from "@/lib/tool-display";

import styles from "./resource-picker.module.css";

export type PickerPluginKind = "builtin" | "team";

export interface PickerPlugin {
  kind: PickerPluginKind;
  /** `builtin:<name>` for built-in Plugins, `tcap_*` for team Plugins. */
  id: string;
  name: string;
  description: string;
  /** Reviewed "use when" line; team Plugins use their description instead. */
  useWhen: string | null;
  example: string | null;
  version: number | null;
  tools: string[];
  skillCount: number;
  guidance: boolean;
  selectable: boolean;
  lockedReason: AgentAuthoringPluginLockedReason | null;
  /** Tools that are not set up for the team yet; they explain a `not_ready` lock. */
  unavailableTools?: string[];
}

export function pluginsFromCatalog(section: AgentAuthoringPluginSection | undefined, locale: string): PickerPlugin[] {
  if (!section) return [];
  const builtin = section.builtin.map((item): PickerPlugin => {
    const listing = item.listing[locale] ?? item.listing["en-US"];
    return {
      kind: "builtin",
      id: item.id,
      name: listing?.name ?? item.name,
      description: listing?.description ?? "",
      useWhen: listing?.use_when ?? null,
      example: listing?.example ?? null,
      version: item.version,
      tools: item.tools,
      skillCount: item.family === "settings" ? 1 : 0,
      guidance: item.prompt_modules.length > 0,
      selectable: item.selectable,
      lockedReason: item.locked_reason,
      unavailableTools: item.unavailable_tools,
    };
  });
  const team = section.team.map((item): PickerPlugin => ({
    kind: "team",
    id: item.id,
    name: item.name,
    description: item.description,
    useWhen: item.description || null,
    example: null,
    version: item.version,
    tools: item.tools,
    skillCount: item.skill_count,
    guidance: false,
    selectable: item.selectable,
    lockedReason: item.locked_reason,
    unavailableTools: item.unavailable_tools,
  }));
  return [...builtin, ...team];
}

/** Reasons only a team administrator can act on; members never see Plugins locked for them. */
const ADMIN_ONLY_REASONS = new Set<AgentAuthoringPluginLockedReason>(["disabled_by_team", "not_ready", "tools_disabled_by_team"]);

/**
 * The Plugins this person may choose from (design §7.3 item 5). Settings Plugins are never listed;
 * Plugins the team disabled or has not set up are listed only for administrators. A Plugin already
 * selected stays visible with its reason so it can still be removed.
 */
export function visiblePlugins(plugins: PickerPlugin[], { canManage, selected }: { canManage: boolean; selected: ReadonlySet<string> }): PickerPlugin[] {
  return plugins.filter((plugin) => {
    if (selected.has(plugin.id)) return true;
    // Nobody can set these up in this deployment, so nobody is offered them (an existing selection stays visible).
    if (plugin.lockedReason === "settings_assistant_only" || plugin.lockedReason === "not_in_deployment") return false;
    return canManage || !plugin.lockedReason || !ADMIN_ONLY_REASONS.has(plugin.lockedReason);
  });
}

/** Whether a Plugin matches a search, by its name, purpose lines or the Tools it brings. */
export function pluginMatches(plugin: PickerPlugin, query: string, locale: string): boolean {
  const needle = query.trim().toLocaleLowerCase(locale);
  if (!needle) return true;
  const toolNames = plugin.tools.flatMap((ref) => [ref, toolDisplay(ref).label]);
  return [plugin.name, plugin.description, plugin.useWhen ?? "", plugin.example ?? "", ...toolNames].join(" ").toLocaleLowerCase(locale).includes(needle);
}

/** Built-in Plugins whose Tools act outside Bowhead without asking each time once selected (§7.4). */
const DIRECT_DELIVERY: Record<string, "consequence_email" | "consequence_google"> = {
  "builtin:email": "consequence_email",
  "builtin:google-delivery": "consequence_google",
};

/** Tool reference → name of the selected Plugin that brings it. */
export function pluginToolOwners(plugins: PickerPlugin[], selected: ReadonlySet<string>): Map<string, string> {
  const owners = new Map<string, string>();
  for (const plugin of plugins) {
    if (!selected.has(plugin.id)) continue;
    for (const tool of plugin.tools) if (!owners.has(tool)) owners.set(tool, plugin.name);
  }
  return owners;
}

export interface ResourcePluginPickerProps {
  plugins: PickerPlugin[];
  selected: ReadonlySet<string>;
  onToggle: (plugin: PickerPlugin) => void;
  disabled?: boolean;
  density?: "full" | "compact";
  /** Team administrators also see Plugins the team disabled or has not set up. */
  canManage?: boolean;
  /** One search over the sectioned list; Plugins that do not match are left out. */
  query?: string;
  /** Plugins the creation draft picked from the request (compact density only). */
  recommended?: ReadonlySet<string>;
}

/**
 * Display name for a picker Plugin. Built-in Plugins without a manifest listing (the settings
 * Plugins) fall back to the Capability Center's localized system Plugin name instead of the raw id.
 */
function usePluginName(): (plugin: PickerPlugin) => string {
  const centers = useTranslations("sidebar.centers");
  return (plugin) => {
    if (plugin.kind !== "builtin") return plugin.name;
    const raw = plugin.id.slice("builtin:".length);
    const key = `system_plugins.${raw}.name`;
    return plugin.name === raw && centers.has(key) ? centers(key) : plugin.name;
  };
}

/** "Adds: Run Python · guidance", or "Adds: Query data and 3 more Tools" for longer lists. */
function usePluginAdds(): (plugin: PickerPlugin) => string {
  const t = useTranslations("resource_picker");
  return (plugin) => {
    const names = plugin.tools.map((ref) => toolDisplay(ref).label);
    const tools = names.length > 2 ? t("adds_many", { first: names[0], count: names.length }) : names.join(t("list_separator"));
    const parts = [tools, plugin.skillCount ? t("skill_count", { count: plugin.skillCount }) : "", plugin.guidance ? t("with_guidance") : ""].filter(Boolean);
    return t("adds", { items: parts.join(" · ") });
  };
}

function PluginReason({ plugin, checked }: { plugin: PickerPlugin; checked: boolean }) {
  const t = useTranslations("resource_picker");
  if (!plugin.lockedReason) return null;
  const action = plugin.lockedReason === "settings_assistant_only" || plugin.lockedReason === "not_in_deployment"
    ? null
    : plugin.lockedReason === "not_ready" ? "action_configure"
    : plugin.lockedReason === "tools_disabled_by_team" ? "action_enable_tools" : "action_enable";
  // Email needs the team's mail service, which is set up in Team settings, not in the Capability Center.
  const needsEmailService = plugin.lockedReason === "not_ready" && Boolean(plugin.unavailableTools?.includes("send_email"));
  const href = needsEmailService
    ? teamSettingsPath("email-service")
    // One Tool to set up opens its details; otherwise the Tools page lists the ones in that state.
    : plugin.lockedReason === "not_ready"
      ? toolsPageHref(plugin.unavailableTools?.length === 1 ? { tool: plugin.unavailableTools[0] } : { state: "needs_setup" })
      : plugin.lockedReason === "tools_disabled_by_team" ? toolsPageHref({ state: "team_off" }) : "/capabilities/plugins/";
  return (
    <small className={styles.reason}>
      {needsEmailService ? t("reason_email_service_missing") : t(`reason_${plugin.lockedReason}`)}
      {checked ? ` · ${t("remove_hint")}` : action ? (
        <>
          {" · "}
          <CapabilityLink href={href}>{t(action)}</CapabilityLink>
        </>
      ) : null}
    </small>
  );
}

export function ResourcePluginPicker({
  plugins,
  selected,
  onToggle,
  disabled = false,
  density = "full",
  canManage = false,
  query = "",
  recommended,
}: ResourcePluginPickerProps) {
  const t = useTranslations("resource_picker");
  const locale = useLocale();
  const pluginName = usePluginName();
  const pluginAdds = usePluginAdds();
  const visible = visiblePlugins(plugins, { canManage, selected }).filter((plugin) => pluginMatches(plugin, query, locale));
  if (density === "compact") {
    const picked = visible.filter((plugin) => selected.has(plugin.id));
    const open = visible.filter((plugin) => !selected.has(plugin.id) && plugin.selectable);
    return (
      <div className={styles.compact}>
        {picked.length ? (
          <ul className={styles.compactList} aria-label={t("selected_plugins")}>
            {picked.map((plugin) => (
              <li key={plugin.id} className={styles.compactRow}>
                <span className={styles.body}>
                  <strong>
                    {pluginName(plugin)}
                    {recommended?.has(plugin.id) ? <span className={styles.badge}>{t("recommended")}</span> : null}
                  </strong>
                  {plugin.useWhen ? <small>{t("use_when", { text: plugin.useWhen })}</small> : null}
                  <small>{pluginAdds(plugin)}</small>
                  {DIRECT_DELIVERY[plugin.id] ? <small className={styles.consequence}>{t(DIRECT_DELIVERY[plugin.id])}</small> : null}
                  <PluginReason plugin={plugin} checked />
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {open.length ? (
          <div className={styles.chips} role="group" aria-label={t("plugins")}>
            {open.map((plugin) => (
              <button
                key={plugin.id}
                type="button"
                className={styles.chip}
                aria-pressed={false}
                data-selected={false}
                disabled={disabled}
                title={plugin.useWhen ?? plugin.description}
                onClick={() => onToggle(plugin)}
              >
                {t("add_named", { name: pluginName(plugin) })}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    );
  }
  const groups: Array<[PickerPluginKind, PickerPlugin[]]> = (
    [
      ["builtin", visible.filter((plugin) => plugin.kind === "builtin")],
      ["team", visible.filter((plugin) => plugin.kind === "team")],
    ] as Array<[PickerPluginKind, PickerPlugin[]]>
  ).filter(([, items]) => items.length > 0);
  if (!groups.length) {
    return (
      <div className={styles.emptyState} role="status">
        <strong>{query.trim() ? t("no_match_title", { query: query.trim() }) : t("none_title")}</strong>
        <span>{query.trim() ? t("no_match_body") : t("none_body")}</span>
      </div>
    );
  }
  return (
    <div className={styles.picker}>
      {groups.map(([kind, items]) => (
        <section key={kind} className={styles.group} aria-label={t(kind === "builtin" ? "builtin_plugins" : "team_plugins")}>
          <h4 className={styles.groupTitle}>{t(kind === "builtin" ? "builtin_plugins" : "team_plugins")}</h4>
          <div className={styles.grid}>
            {items.map((plugin) => {
              const checked = selected.has(plugin.id);
              const locked = !plugin.selectable && !checked;
              return (
                <label key={plugin.id} className={styles.card} data-selected={checked} data-disabled={locked}>
                  <input type="checkbox" name="agent-plugin" checked={checked} disabled={disabled || locked} onChange={() => onToggle(plugin)} />
                  <span className={styles.body}>
                    <strong>{pluginName(plugin)}</strong>
                    {plugin.useWhen ? (
                      <small>{plugin.example ? t("use_when_example", { text: plugin.useWhen, example: plugin.example }) : t("use_when", { text: plugin.useWhen })}</small>
                    ) : null}
                    <small>{pluginAdds(plugin)}</small>
                    {checked && DIRECT_DELIVERY[plugin.id] ? <small className={styles.consequence}>{t(DIRECT_DELIVERY[plugin.id])}</small> : null}
                    <PluginReason plugin={plugin} checked={checked} />
                  </span>
                </label>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

export interface ResourceSummaryProps {
  tools: number;
  skills: number;
  needsConfirmation: number;
  guidance: string[];
}

export function ResourceSummary({ tools, skills, needsConfirmation, guidance }: ResourceSummaryProps) {
  const t = useTranslations("resource_picker");
  const locale = useLocale();
  const list = new Intl.ListFormat(locale, { style: "short", type: "conjunction" });
  return (
    <aside className={styles.summary} aria-label={t("summary_title")}>
      <h4>{t("summary_title")}</h4>
      <dl>
        <div>
          <dt>{t("summary_tools")}</dt>
          <dd>{tools}</dd>
        </div>
        <div>
          <dt>{t("summary_skills")}</dt>
          <dd>{skills}</dd>
        </div>
        <div data-tone={needsConfirmation ? "warning" : undefined}>
          <dt>{t("summary_confirm")}</dt>
          <dd>{needsConfirmation}</dd>
        </div>
      </dl>
      {guidance.length ? (
        <p className={styles.guidance}>
          <strong>{t("summary_guidance")}</strong>
          <span>{list.format(guidance)}</span>
        </p>
      ) : null}
      <p className={styles.note}>{t("summary_note")}</p>
    </aside>
  );
}

export interface ResourceSkillPickerProps {
  skills: AgentAuthoringSkill[];
  /** Selected exact Skill ids (`skill_ref.id`). */
  selected: ReadonlySet<string>;
  onToggle: (skill: AgentAuthoringSkill) => void;
  disabled?: boolean;
}

export function ResourceSkillPicker({ skills, selected, onToggle, disabled = false }: ResourceSkillPickerProps) {
  const t = useTranslations("resource_picker");
  const locale = useLocale();
  return (
    <section className={styles.group} aria-label={t("skills")}>
      <h4 className={styles.groupTitle}>{t("skills")}</h4>
      {skills.length ? (
        <div className={styles.grid}>
          {skills.map((skill) => {
            const checked = selected.has(skill.grant.skill_ref.id);
            const name = authoringSkillTitle(skill, locale);
            const description = authoringSkillDescription(skill, locale);
            return (
              <label key={`${skill.source_kind}:${skill.grant.skill_ref.id}`} className={styles.card} data-selected={checked}>
                <input type="checkbox" name="agent-skill" checked={checked} disabled={disabled} onChange={() => onToggle(skill)} />
                <span className={styles.body}>
                  <strong>{name}</strong>
                  {description ? <small>{description}</small> : null}
                </span>
              </label>
            );
          })}
        </div>
      ) : (
        <p className={styles.empty}>{t("skills_empty")}</p>
      )}
    </section>
  );
}

/**
 * A built-in Tool group: the name of the general built-in Plugin that brings the Tool (without `builtin:`), or
 * `other` for Tools no built-in Plugin brings (IA P1 tech design §2.5). One group per Plugin, so the Tools page can
 * switch a group as a whole.
 */
export type ToolGroupKey = string;
export const OTHER_TOOL_GROUP = "other";

export interface PickerTool {
  ref: string;
  name: string;
  description: string;
  selectable: boolean;
  /** Localized reason shown when the Tool cannot be selected. */
  lockedLabel?: string | null;
  /** A way to resolve the lock, such as a link to the setting; shown after the reason. */
  lockedAction?: ReactNode;
  /** Localized risk tag, e.g. "Writes externally". */
  riskLabel?: string | null;
}

type GroupPlugin = Pick<PickerPlugin, "kind" | "id" | "tools">;

/**
 * Tool reference → its group: the built-in Plugin that brings it, else `other`. The Tools page, the Agent editor
 * and the Plugin editor all group built-in Tools with this one rule.
 */
export function toolGroups(plugins: readonly GroupPlugin[]): (ref: string) => ToolGroupKey {
  const byPlugin = new Map<string, ToolGroupKey>();
  for (const plugin of plugins) {
    if (plugin.kind !== "builtin") continue;
    for (const tool of plugin.tools) if (!byPlugin.has(tool)) byPlugin.set(tool, plugin.id.replace(/^builtin:/, ""));
  }
  return (ref) => byPlugin.get(ref) ?? OTHER_TOOL_GROUP;
}

/** Group keys in catalog order (built-in Plugins as listed), with `other` last. */
export function toolGroupOrder(plugins: readonly GroupPlugin[]): ToolGroupKey[] {
  const keys = plugins.filter((plugin) => plugin.kind === "builtin" && plugin.tools.length > 0).map((plugin) => plugin.id.replace(/^builtin:/, ""));
  return [...new Set(keys), OTHER_TOOL_GROUP];
}

export interface ResourceGroupProps {
  title: string;
  /** Short label after the title naming what kind of group this is, e.g. "Team connection". */
  kind?: string | null;
  /** Shown after the title; defaults to the number of items. */
  count?: string;
  items: PickerTool[];
  selected: ReadonlySet<string>;
  onToggle: (ref: string) => void;
  /** Item reference → name of the selected Plugin that already brings it. */
  owners?: ReadonlyMap<string, string>;
  disabled?: boolean;
  showRef?: boolean;
  inputName?: string;
  /** Render as a native disclosure that people can collapse, instead of a plain section. */
  collapsible?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * One group of selectable resource cards. A selected item that became unavailable stays removable and
 * says so; a locked reason keeps full contrast while the rest of its card is dimmed.
 */
export function ResourceGroup({
  title,
  kind,
  count,
  items,
  selected,
  onToggle,
  owners,
  disabled = false,
  showRef = false,
  inputName = "agent-tool",
  collapsible = false,
  open = false,
  onOpenChange,
}: ResourceGroupProps) {
  const t = useTranslations("resource_picker");
  const heading = (
    <>
      {title}
      {kind ? <span className={styles.groupKind}>{kind}</span> : null} <span className={styles.version}>{count ?? items.length}</span>
    </>
  );
  const cards = (
    <div className={styles.grid}>
      {items.map((item) => {
        const owner = owners?.get(item.ref);
        const checked = selected.has(item.ref) || owner !== undefined;
        const locked = owner !== undefined || (!item.selectable && !selected.has(item.ref));
        return (
          <label key={item.ref} className={styles.card} data-selected={checked} data-disabled={locked}>
            <input type="checkbox" name={inputName} checked={checked} disabled={disabled || locked} onChange={() => onToggle(item.ref)} />
            <span className={styles.body}>
              <strong>{item.name}</strong>
              {showRef ? <code className={styles.ref}>{item.ref}</code> : null}
              {item.description ? (
                <small className={styles.clamp} title={item.description}>
                  {item.description}
                </small>
              ) : null}
              {item.riskLabel ? <small>{item.riskLabel}</small> : null}
              {owner !== undefined ? (
                <small className={styles.reason}>{t("included_in", { name: owner })}</small>
              ) : item.lockedLabel ? (
                <small className={styles.reason}>
                  {item.lockedLabel}
                  {selected.has(item.ref) ? ` · ${t("remove_hint")}` : ""}
                  {item.lockedAction ? <> {item.lockedAction}</> : null}
                </small>
              ) : null}
            </span>
          </label>
        );
      })}
    </div>
  );
  if (collapsible) {
    return (
      <details className={styles.group} open={open} onToggle={(event) => onOpenChange?.(event.currentTarget.open)}>
        <summary className={`${styles.groupTitle} ${styles.groupSummary}`}>{heading}</summary>
        {cards}
      </details>
    );
  }
  return (
    <section className={styles.group} aria-label={title}>
      <h4 className={styles.groupTitle}>{heading}</h4>
      {cards}
    </section>
  );
}

export interface ResourceToolPickerProps {
  tools: PickerTool[];
  plugins: PickerPlugin[];
  selected: ReadonlySet<string>;
  selectedPluginIds: ReadonlySet<string>;
  onToggle: (ref: string) => void;
  disabled?: boolean;
  /** Also show the Tool identifier (the value written into `tool_refs`), useful for support. */
  showRef?: boolean;
  /** Short label after each group title, e.g. "Built-in Tools". */
  kind?: string | null;
  /** Each group's count; defaults to the number of Tools in it. */
  countLabel?: (items: PickerTool[]) => string;
  /** Collapsible groups (see `ResourceGroup`); `isOpen` and `onOpenChange` keep their state. */
  collapsible?: boolean;
  isOpen?: (key: ToolGroupKey) => boolean;
  onOpenChange?: (key: ToolGroupKey, open: boolean) => void;
}

/**
 * Built-in Tools grouped like the Tools page: one group per built-in Plugin, titled with its name, then 其他. A Tool a selected Plugin brings is shown as included in
 * that Plugin and cannot be removed on its own; a selected Tool that became unavailable stays removable.
 */
export function ResourceToolPicker({
  tools,
  plugins,
  selected,
  selectedPluginIds,
  onToggle,
  disabled = false,
  showRef = false,
  kind,
  countLabel,
  collapsible = false,
  isOpen,
  onOpenChange,
}: ResourceToolPickerProps) {
  const r = useTranslations("sidebar.centers.resources");
  const owners = pluginToolOwners(plugins, selectedPluginIds);
  const groupOf = toolGroups(plugins);
  const titles = new Map(plugins.filter((plugin) => plugin.kind === "builtin").map((plugin) => [plugin.id.replace(/^builtin:/, ""), plugin.name]));
  const groups = toolGroupOrder(plugins)
    .map((key) => ({ key, items: tools.filter((tool) => groupOf(tool.ref) === key) }))
    .filter((group) => group.items.length > 0);
  return (
    <div className={styles.picker}>
      {groups.map((group) => (
        <ResourceGroup
          key={group.key}
          title={titles.get(group.key) ?? r("groups.other")}
          kind={kind}
          count={countLabel?.(group.items)}
          items={group.items}
          selected={selected}
          onToggle={onToggle}
          owners={owners}
          disabled={disabled}
          showRef={showRef}
          collapsible={collapsible}
          open={isOpen?.(group.key) ?? false}
          onOpenChange={(open) => onOpenChange?.(group.key, open)}
        />
      ))}
    </div>
  );
}
