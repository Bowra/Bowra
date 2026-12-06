"use client";

/**
 * Pieces of the redesigned Configure tab (design §4, slices-2-5-tech-design §3.1; FEATURE_AGENT_RELEASE_BAR): what the
 * Agent has, as rows with 移除 / 修改, instead of the catalogs inline. The state stays in AgentReleaseManager; these
 * render it.
 */

import { useEffect, useId, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { OTHER_TOOL_GROUP, toolGroupOrder, toolGroups, type PickerPlugin } from "@/components/ui/resource-picker";
import { getAgentKnowledgeBaseSources, getAgentKnowledgeSources, type AgentAuthoringTool } from "@/lib/agents-api";
import { readKnowledgeAccess, selectedKnowledgeBaseIds, type KnowledgeBaseSourceGroup } from "@/lib/agent-knowledge-sources";
import { knowledgeBaseName } from "@/lib/knowledge-base-display";
import type { DraftFieldChip } from "@/lib/agent-draft-changes";
import { CopyButton } from "@/components/ui/copy-button";

/** 你改过 / Coach 改过 / AI 优化过 beside a field label. */
export function FieldChip({ chip }: { chip: DraftFieldChip | null }) {
  const t = useTranslations("agent_config_v2");
  if (!chip) return null;
  return <Badge size="sm" tone={chip === "manual" ? "neutral" : "accent"} className="am-cfg2-chip">{t(`chip_${chip}` as never)}</Badge>;
}

/**
 * One selected Plugin, connection, Tool or Skill (or a knowledge / methods row) with its action. Inside a
 * `ConfigGroup` the kind is the group title, so the row leaves `kind` out (config-form R3).
 */
export function ConfigRow({ kind, title, meta, action, tone, children }: {
  kind?: string;
  title: ReactNode;
  meta?: ReactNode;
  action?: ReactNode;
  tone?: "warning";
  children?: ReactNode;
}) {
  return (
    <li className="am-cfg2-row" data-tone={tone} data-kindless={kind ? undefined : true}>
      {kind ? <span className="am-cfg2-row-kind">{kind}</span> : null}
      <span className="am-cfg2-row-body">
        <strong>{title}</strong>
        {meta ? <small>{meta}</small> : null}
        {children}
      </span>
      {action ? <span className="am-cfg2-row-action">{action}</span> : null}
    </li>
  );
}

/**
 * Rows of one kind under one title with their count (config-form R3: 工具 · 5 instead of 工具 on every row).
 * `countLabel` replaces the bare number when the count is not the number of rows (工具 · 能用 10 个).
 */
export function ConfigGroup({ id, title, count, countLabel, children }: { id: string; title: string; count: number; countLabel?: string; children: ReactNode }) {
  return (
    <section className="am-cfg2-group" aria-labelledby={id}>
      <h4 id={id} className="am-cfg2-group-title">
        {title}
        <span className="am-cfg2-group-count">{countLabel ?? count}</span>
      </h4>
      <ul className="am-cfg2-rows" aria-labelledby={id}>{children}</ul>
    </section>
  );
}

/** A source line inside a ConfigGroup's rows (内置 · <插件> / 团队连接 / 我的连接 / 只在任务里指定时使用), above the rows it names. */
export function ConfigSubhead({ children }: { children: ReactNode }) {
  return <li className="am-cfg2-subhead">{children}</li>;
}

type UsesToolRisk = AgentAuthoringTool["risk"];

/** A Tool's risk beside its name, shown only when it is not read-only (config-form R2). */
export function UsesRiskBadge({ risk }: { risk: UsesToolRisk | undefined }) {
  const t = useTranslations("agents_marketplace");
  if (!risk || risk === "read") return null;
  return <Badge size="sm" tone={risk === "external_write" || risk === "destructive" ? "warning" : "neutral"}>{t(`release_risk_${risk}` as never)}</Badge>;
}

export interface UsesContentTool { ref: string; name: string; risk?: UsesToolRisk }

/** What a Plugin or connection row brings (看看带来什么 / 看看有哪些工具), folded under the row. */
export function UsesContents({ summary, tools, children }: { summary: string; tools: readonly UsesContentTool[]; children?: ReactNode }) {
  return (
    <Disclosure summary={summary}>
      <ul className="am-cfg2-contents">
        {tools.map((tool) => <li key={tool.ref}><span>{tool.name}</span><UsesRiskBadge risk={tool.risk} /></li>)}
        {children}
      </ul>
    </Disclosure>
  );
}

/** A Plugin row's contents: its Tools, then how many Skills and whether it brings guidance; nothing when it brings none. */
export function UsesPluginContents({ plugin, tools }: { plugin: PickerPlugin; tools: readonly UsesContentTool[] }) {
  const t = useTranslations("agent_config_v2");
  if (!plugin.tools.length && !plugin.skillCount && !plugin.guidance) return null;
  return (
    <UsesContents summary={t("plugin_contents")} tools={tools}>
      {plugin.skillCount ? <li>{t("plugin_contents_skills", { count: plugin.skillCount })}</li> : null}
      {plugin.guidance ? <li>{t("plugin_contents_guidance")}</li> : null}
    </UsesContents>
  );
}

/**
 * Selected built-in Tools by the built-in Plugin that brings them, in the Tools page's order (IA P1 tech design §8); a
 * Tool no built-in Plugin brings falls in the "other" group.
 */
export function builtinToolSections<T>(plugins: readonly PickerPlugin[], tools: readonly T[], refOf: (tool: T) => string): Array<{ key: string; name: string | null; tools: T[] }> {
  const groupOf = toolGroups(plugins);
  const names = new Map(plugins.filter((plugin) => plugin.kind === "builtin").map((plugin) => [plugin.id.replace(/^builtin:/, ""), plugin.name]));
  return toolGroupOrder(plugins)
    .map((key) => ({ key, name: names.get(key) ?? null, tools: tools.filter((tool) => groupOf(refOf(tool)) === key) }))
    .filter((group) => group.tools.length > 0);
}

export interface UsesBuiltinSection { key: string; name: string | null; rows: ReactNode[] }

/**
 * 它能用什么 as Configure shows it (config-form R3, IA P1 S7): 插件, then 工具 under source subheads (内置 · <插件>,
 * then 团队连接, then whatever the host adds), then 技能. Configure and the creation form render the same groups (IA
 * P3 F2); each host builds the rows from its own state and passes the counts it states.
 */
export function AgentUsesGroups({ idBase, label, plugins, tools, skills, children }: {
  idBase: string;
  label: string;
  plugins: { count: number; rows: ReactNode[] };
  tools: { count: number; countLabel?: string; builtin: UsesBuiltinSection[]; missing?: ReactNode[]; connections: ReactNode[]; trailing?: ReactNode[] };
  skills: { count: number; rows: ReactNode[]; trailing?: ReactNode[] };
  children?: ReactNode;
}) {
  const t = useTranslations("agent_config_v2");
  const toolRows = [
    ...tools.builtin.flatMap((section) => [
      <ConfigSubhead key={`sub:builtin:${section.key}`}>{section.key === OTHER_TOOL_GROUP ? t("tools_group_builtin_other") : t("tools_group_builtin", { group: section.name ?? section.key })}</ConfigSubhead>,
      ...section.rows,
    ]),
    ...(tools.missing ?? []),
    ...(tools.connections.length ? [<ConfigSubhead key="sub:connections">{t("tools_from_connections")}</ConfigSubhead>, ...tools.connections] : []),
    ...(tools.trailing ?? []),
  ];
  const groups = [
    { key: "plugins", title: t("kind_plugin"), count: plugins.count, rows: plugins.rows },
    { key: "tools", title: t("kind_tool"), count: tools.count, countLabel: tools.countLabel, rows: toolRows },
    { key: "skills", title: t("kind_skill"), count: skills.count, rows: [...skills.rows, ...(skills.trailing ?? [])] },
  ];
  return (
    <div className="am-cfg2-groups" role="group" aria-label={label}>
      {groups.map((group) => group.rows.length ? <ConfigGroup key={group.key} id={`${idBase}-${group.key}`} title={group.title} count={group.count} countLabel={group.countLabel}>{group.rows}</ConfigGroup> : null)}
      {children}
    </div>
  );
}

export function RemoveButton({ name, disabled, reason, onRemove }: { name: string; disabled?: boolean; reason?: string; onRemove: () => void }) {
  const t = useTranslations("agent_config_v2");
  const reasonId = useId();
  return <>
    <Button size="sm" variant="ghost" disabled={disabled} aria-label={t("remove_named", { name })} aria-describedby={reason ? reasonId : undefined} onClick={onRemove}>{t("remove")}</Button>
    {reason ? <small id={reasonId} className="am-cfg2-row-reason">{reason}</small> : null}
  </>;
}

export interface KnowledgeSummary {
  /** The knowledge source setting exists for this Team (or the Agent already has a policy). */
  available: boolean;
  /** "当前上下文中能读到的知识 · 每次搜索结果数用团队默认值" and similar. */
  line: string;
  /** Names the AI 优化 request lists; file names when the Agent reads selected files. */
  names: string[];
}

/**
 * The 知识来源 row: the mode, the file count and the search setting in words. It reads the same catalog the
 * knowledge panel reads (file names for selected files), once per selection.
 */
export function useKnowledgeSummary(agentId: string, value: unknown, enabled = true): KnowledgeSummary {
  const t = useTranslations("agent_config_v2");
  const tBases = useTranslations("knowledge_bases.common");
  const policy = readKnowledgeAccess(value);
  const selected = policy && policy !== "unsupported" ? policy.file_ids ?? [] : [];
  const selectedBases = selectedKnowledgeBaseIds(policy);
  const key = JSON.stringify(selected);
  const [catalog, setCatalog] = useState<{ key: string; enabled: boolean; names: Map<string, string> } | null>(null);
  const [bases, setBases] = useState<KnowledgeBaseSourceGroup[] | null>(null);
  const readBases = enabled && selectedBases.length > 0;
  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    void getAgentKnowledgeSources(agentId, "", JSON.parse(key) as string[]).then((page) => {
      if (active) setCatalog({ key, enabled: page.enabled, names: new Map(page.selected_items.map((item) => [item.id, item.name])) });
    }).catch(() => {
      if (active) setCatalog({ key, enabled: false, names: new Map() });
    });
    return () => { active = false; };
  }, [agentId, enabled, key]);
  useEffect(() => {
    // Selected knowledge bases only: the names of those the editor can use.
    if (!readBases) return undefined;
    let active = true;
    void getAgentKnowledgeBaseSources(agentId).then((result) => {
      if (active) setBases(result.groups);
    }).catch(() => { if (active) setBases([]); });
    return () => { active = false; };
  }, [agentId, readBases]);
  if (policy === "unsupported") return { available: true, line: t("knowledge_unsupported"), names: [] };
  if (policy === null && !(catalog?.enabled ?? false)) return { available: false, line: "", names: [] };
  const mode = policy?.mode ?? "context_readable";
  const topK = policy?.defaults?.top_k;
  const search = topK ? t("knowledge_top_k", { count: topK }) : t("knowledge_top_k_default");
  if (mode === "context_readable") {
    return { available: true, line: `${t("knowledge_context")}${t("separator")}${search}`, names: [t("knowledge_context")] };
  }
  if (mode === "selected_knowledge_bases") {
    const spaceName = (spaceId: string) => bases?.find((group) => group.home === "space" && group.home_id === spaceId)?.name ?? null;
    const known = new Map((bases ?? []).flatMap((group) => group.items).map((item) => [item.id, knowledgeBaseName(item, tBases, spaceName)]));
    const baseNames = selectedBases.map((id, index) => {
      const name = known.get(id);
      return name ? t("knowledge_base_name", { name }) : t("knowledge_base_unavailable", { number: index + 1 });
    });
    return {
      available: true,
      line: `${t("knowledge_bases", { count: selectedBases.length })}${t("separator")}${search}`,
      names: baseNames.length ? baseNames : [t("knowledge_bases_none")],
    };
  }
  const names = selected.map((id, index) => catalog?.key === key ? catalog.names.get(id) ?? t("knowledge_file_unavailable", { number: index + 1 }) : t("knowledge_file_unavailable", { number: index + 1 }));
  return {
    available: true,
    line: `${t("knowledge_files", { count: selected.length })}${t("separator")}${search}`,
    names: names.length ? names.map((name) => t("knowledge_file_name", { name })) : [t("knowledge_files_none")],
  };
}

/** 共享后会怎样: at most three bullets, shown as they apply (design §4). Newly added members get no
 * notification (Q9), so the notice bullet offers the Agent link to send them when the page can copy it. */
export function ShareConsequences({ mode, copyLink }: {
  mode: "private" | "custom" | "teamwide";
  /** The Agent link for members; read on click, since building it needs the browser's address. */
  copyLink?: { label: string; copiedLabel: string; text: () => string; fallbackPrompt: string };
}) {
  const t = useTranslations("agent_config_v2");
  const titleId = useId();
  if (mode === "private") return <p className="am-cfg2-share-note" role="note">{t("who_private_note")}</p>;
  return (
    <section className="am-cfg2-share" aria-labelledby={titleId}>
      <h4 id={titleId}>{t("who_after_title")}</h4>
      <ul>
        <li>{t("who_after_review")}</li>
        <li>
          {t("who_after_notice")}
          {copyLink ? <CopyButton size="sm" variant="ghost" text={copyLink.text} label={copyLink.label} copiedLabel={copyLink.copiedLabel} fallbackPrompt={copyLink.fallbackPrompt} /> : null}
        </li>
        <li>{t("who_after_permissions")}</li>
      </ul>
    </section>
  );
}

/** One row of 更多设置: a title, its current value and a disclosure that opens the existing panel below it. */
export function MoreRow({ id, title, value, open, onToggle, children }: {
  id: string;
  title: string;
  value?: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const t = useTranslations("agent_config_v2");
  const bodyId = `${id}-body`;
  return (
    <li className="am-cfg2-more" data-open={open || undefined}>
      <div className="am-cfg2-more-head">
        <span className="am-cfg2-more-title">{title}</span>
        {value ? <span className="am-cfg2-more-value">{value}</span> : null}
        <Button size="sm" variant="ghost" aria-expanded={open} aria-controls={bodyId} aria-label={t(open ? "more_hide_named" : "more_open_named", { name: title })} onClick={onToggle}>{t(open ? "more_hide" : "more_open")}</Button>
      </div>
      <div id={bodyId} className="am-cfg2-more-body" hidden={!open}>{children}</div>
    </li>
  );
}
