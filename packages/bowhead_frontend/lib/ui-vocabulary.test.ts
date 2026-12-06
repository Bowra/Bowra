// @vitest-environment node
import { describe, expect, it } from "vitest";

import en from "@/messages/en-US.json";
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
  },
} as const;

/**
 * Agent page copy that the Agent page work owns and has not reworded yet. Remove a key once it is
 * reworded; do not add keys.
 */
const PENDING = new Set<string>([]);

type Catalog = { [key: string]: Catalog | string | number | boolean | null };

// The JSON imports are typed per key; read them as plain catalogs.
const zhCatalog = zh as unknown as Catalog;
const enCatalog = en as unknown as Catalog;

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
    PENDING.has(path)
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

  it("keeps the pending list to keys that still need rewording", () => {
    const all = Object.fromEntries(strings(zhCatalog));
    const stillRetired = [...PENDING].filter((path) =>
      Object.keys(RETIRED["zh-CN"]).some((word) => all[path]?.includes(word)),
    );
    expect(stillRetired).toEqual([...PENDING]);
  });
});
