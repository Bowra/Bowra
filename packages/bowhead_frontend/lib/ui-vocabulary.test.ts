// @vitest-environment node
import { describe, expect, it } from "vitest";

import de from "@/messages/de-DE.json";
import en from "@/messages/en-US.json";
import es from "@/messages/es-ES.json";
import fr from "@/messages/fr-FR.json";
import zh from "@/messages/zh-CN.json";

/**
 * Retired interface words for Plugins, Tools, Skills and their states (vocabulary in
 * docs/sprints/agent-resource-ia-2026-11-30/research.md, Q6). Each maps to the word the interface uses now,
 * so a failure names the replacement.
 */
const RETIRED = {
  "zh-CN": {
    技能与流程: "技能",
    结果契约: "职责",
    全公司: "全团队",
    团队已停用: "团队已关闭",
    我已停用: "我已关闭",
    你已停用: "我已关闭",
    管理员已停用: "团队已关闭",
    平台与工具: "平台辅助",
    "team 共享": "团队共享",
    "个人 skill": "个人技能",
    // Connections (IA P2 C4): one page with 我的连接 and 团队连接, one 添加连接.
    团队工具连接: "团队连接",
    工具源: "团队连接",
    工具来源: "连接",
    "添加 MCP 工具": "添加连接",
    "添加 MCP 连接": "添加连接",
    添加内置服务: "添加连接",
    新建工具: "添加连接",
    创建工具: "添加连接",
    // Skills pages PRD D5: a Skill is never a 流程 (workflow).
    团队流程: "团队技能",
    我的流程: "我的技能",
    固化流程: "技能",
    固化此流程: "存为技能",
    可复用流程: "可复用的技能",
    // Tools page S6: one risk vocabulary (the Agent editor picker's), Tools counted as 工具, connections called 连接.
    写成果: "生成产物",
    写外部: "修改外部系统",
    风险未知: "风险待确认",
    未标注: "服务没有标注",
    系统智能体: "内置智能体",
    "MCP 工具": "连接的工具",
    已导入操作: "已导入工具",
    // Turn and Session naming (terminology §4.1): one page name and complete-ID labels.
    回合重放: "对话轮次回放",
    复制轮次: "复制对话轮次",
    本轮追踪: "运行追踪",
  },
  "en-US": {
    "Skills and Workflows": "Skills",
    "Skills and workflows": "Skills",
    "Whole company": "Whole team",
    "Disabled by your team": "Off for the team",
    "Disabled by admin": "Off for the team",
    "Turned off by you": "Off for me",
    "Disabled by you": "Off for me",
    "team Tool connection": "team connection",
    "Team Tool connection": "Team connection",
    "Team Tool Connection": "Team Connection",
    "tool source": "team connection",
    "Tool source": "Team connection",
    "Tool Source": "Team Connection",
    "Add MCP tool": "Add connection",
    "Add an MCP connection": "Add connection",
    "Add built-in service": "Add connection",
    "New Tool": "Add connection",
    "Team workflows": "Team Skills",
    "My workflows": "My Skills",
    "Bound workflow": "Bound Skill or Agent",
    Solidify: "Save as Skill",
    // Tools page S6.
    "Writes externally": "Changes external systems",
    "Writes results": "Creates artifacts",
    "Unknown risk": "Risk unverified",
    "System Agent": "Built-in Agent",
    "MCP Tool": "Connection Tool",
    "imported operations": "imported tools",
    "operations imported": "tools imported",
    // Turn and Session naming (terminology §4.1).
    "Turn Replay": "Turn replay",
    "turn id": "Turn ID",
  },
} as const;

/**
 * Words retired only in Tools and Connections copy, where 来源 meant a team connection and 「{n} 个操作」 counted Tools
 * (Tools page S6). Elsewhere 来源 is a citation or model source and 操作 an action. The confirm-categories labels
 * (写入数据, 删除数据) are held by the risk label check below.
 */
const TOOLS_COPY_PREFIXES = ["settings.tools.", "sidebar.centers.", "create_tool."];
const TOOLS_COPY_RETIRED = { "} 个操作": "} 个工具", 来源: "连接" } as const;
/** Keys where 来源 means where a Tool comes from, and wizard keys that name an API operation. */
const TOOLS_COPY_KEPT = new Set([
  "sidebar.centers.tools_table.filter_source",
  "sidebar.centers.tools_table.menu_source",
  "sidebar.centers.plugin_detail.col_source",
  "sidebar.centers.plugin_editor.search_placeholder",
  "create_tool.op_count",
  "create_tool.large_warn_pre",
]);

/** Settings search aliases keep old words on purpose, so people searching for them still find the page. */
const SEARCH_ALIAS_PREFIX = "sidebar.settings_nav.search_aliases.";

/** The risk label families that must read exactly like the Agent editor picker (`capability_picker.risk_*`). */
const RISK_LABEL_FAMILIES: Record<string, readonly string[]> = {
  "sidebar.centers.tools_table.risk_": ["read", "compute", "artifact_write", "external_write", "destructive", "unknown"],
  "sidebar.centers.resources.risk.": ["external_write", "destructive", "unknown"],
  "settings.tools.category_": ["read", "external_write", "destructive", "unknown"],
  "settings.subagents.draft_risk_": ["read", "compute", "artifact_write", "external_write", "destructive", "unknown"],
  "agents_marketplace.release_risk_": ["read", "compute", "artifact_write", "external_write", "destructive", "unknown"],
};

/**
 * Agent page copy that the Agent page work owns and has not reworded yet. Remove a key once it is
 * reworded; do not add keys.
 */
const PENDING = new Set<string>([]);

/**
 * Namespaces read only by the /spike/workflow-solidify prototype page, which is not product UI. Product
 * surfaces that grew out of it (the save card, the chat chip) use their own namespaces and are checked.
 */
const PROTOTYPE_PREFIXES = [
  "workflow_solidify.card.",
  "workflow_solidify.manage.",
  "workflow_solidify.turn_card.",
  "workflow_solidify.suggestions.",
  "spike_workflow_solidify.",
];

type Catalog = { [key: string]: Catalog | string | number | boolean | null };

// The JSON imports are typed per key; read them as plain catalogs.
const zhCatalog = zh as unknown as Catalog;
const enCatalog = en as unknown as Catalog;
const CATALOGS = { "zh-CN": zhCatalog, "en-US": enCatalog, "de-DE": de, "fr-FR": fr, "es-ES": es } as unknown as Record<string, Catalog>;

function strings(value: Catalog, prefix = "", out: [string, string][] = []): [string, string][] {
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof child === "string") out.push([path, child]);
    else if (child && typeof child === "object") strings(child, path, out);
  }
  return out;
}

function retiredUses(catalog: Catalog, retired: Record<string, string>): string[] {
  return strings(catalog).flatMap(([path, text]) =>
    PENDING.has(path) || path.startsWith(SEARCH_ALIAS_PREFIX) || PROTOTYPE_PREFIXES.some((prefix) => path.startsWith(prefix))
      ? []
      : Object.entries(retired)
          .filter(([word]) => text.includes(word))
          .map(([word, use]) => `${path}: "${word}" → use "${use}"`),
  );
}

describe("interface vocabulary", () => {
  it.each([
    ["zh-CN", zhCatalog, RETIRED["zh-CN"]],
    ["en-US", enCatalog, RETIRED["en-US"]],
  ] as const)("%s copy uses the current words for resources and their states", (_locale, catalog, retired) => {
    expect(retiredUses(catalog, retired)).toEqual([]);
  });

  it("calls team connections 连接 and counts Tools as 工具 in Tools and Connections copy", () => {
    const uses = strings(zhCatalog).flatMap(([path, text]) =>
      TOOLS_COPY_PREFIXES.some((prefix) => path.startsWith(prefix)) && !TOOLS_COPY_KEPT.has(path)
        ? Object.entries(TOOLS_COPY_RETIRED)
            .filter(([word]) => text.includes(word))
            .map(([word, use]) => `${path}: "${word}" → use "${use}"`)
        : [],
    );
    expect(uses).toEqual([]);
  });

  it.each(Object.keys(CATALOGS))("%s risk labels read like the Agent editor picker", (locale) => {
    const all = Object.fromEntries(strings(CATALOGS[locale]));
    const mismatches = Object.entries(RISK_LABEL_FAMILIES).flatMap(([prefix, risks]) =>
      risks
        .filter((risk) => all[`${prefix}${risk}`] !== all[`capability_picker.risk_${risk}`])
        .map((risk) => `${prefix}${risk}: "${all[`${prefix}${risk}`]}" → use "${all[`capability_picker.risk_${risk}`]}"`),
    );
    expect(mismatches).toEqual([]);
  });

  it("keeps the pending list to keys that still need rewording", () => {
    const all = Object.fromEntries(strings(zhCatalog));
    const stillRetired = [...PENDING].filter((path) =>
      Object.keys(RETIRED["zh-CN"]).some((word) => all[path]?.includes(word)),
    );
    expect(stillRetired).toEqual([...PENDING]);
  });
});
