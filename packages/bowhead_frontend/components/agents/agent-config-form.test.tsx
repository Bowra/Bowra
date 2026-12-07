import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { useState } from "react";

import { renderIntl } from "@/__tests__/intl-render";
import type { AgentAuthoringCatalog, AgentAuthoringSkill } from "@/lib/agents-api";
import {
  AgentConfigForm,
  agentConfigFacts,
  agentConfigRules,
  withSkillToggled,
  type AgentConfigFormMode,
  type AgentConfigFormProps,
  type AgentConfigFormValue,
  type AgentConfigSection,
} from "./agent-config-form";

// The picker's manage links are app links.
vi.mock("@/lib/use-app-router", () => ({
  BEFORE_APP_NAVIGATION_EVENT: "bowhead:before-app-navigation",
  useAppRouter: () => ({ push: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const HASH = `sha256:${"a".repeat(64)}`;
const grant = (name: string) => ({
  skill_ref: { kind: "builtin" as const, id: `builtin:${name}`, name },
  revision: `sha256:${"1".repeat(64)}`, permissions: ["read" as const], distribution: "reference" as const,
});
const skill = (name: string, title: string, required: string[] = []): AgentAuthoringSkill => ({
  name, display_name: title, description: `${title} 的方法`, source_kind: "builtin", linked_tools: [],
  required_skills: required, allowed_audiences: ["private", "custom", "teamwide"], grant: grant(name),
} as unknown as AgentAuthoringSkill);

function catalog(overrides: Partial<AgentAuthoringCatalog> = {}): AgentAuthoringCatalog {
  return {
    kind: "agent_authoring_catalog", schema_version: 2, fingerprint: HASH, behavior_catalog_fingerprint: HASH, risk_registry_version: "risk-v1",
    model_policy: { allowed_roles: ["analyst", "reasoning"], effective_role: "analyst", locked: false, policy_version: "v1" },
    primary_capabilities: [],
    tools: [
      { stable_ref: "bi_query", display_name: "查询数据", description: "查询当前可用数据", source_kind: "native", source_display_name: "Bowhead",
        capability_classes: ["data_query"], risk: "read", selectable: true, locked_reason: null, approval_required: false, confirmation_summary: null },
    ],
    skills: [skill("report-writer", "报告写作", ["chart-style"]), skill("chart-style", "图表样式")],
    text_only_allowed: false,
    ...overrides,
  } as AgentAuthoringCatalog;
}

function value(overrides: Partial<AgentConfigFormValue> = {}): AgentConfigFormValue {
  return {
    displayName: "", description: "", sourceLocale: "zh-CN", listingExtras: {}, systemPrompt: "", maxIterations: 12,
    capabilityProtocolBlock: false, model: "", outputSchema: "", primaryCapabilityRef: null, pluginIds: [], builtinPluginIds: [],
    toolConnectionIds: [], toolRefs: [], skillNames: [], skillGrants: [], extensionFields: {}, knowledgeAccess: undefined,
    audienceMode: "private", userIds: [], groupIds: [], ...overrides,
  };
}

/** The form under a host that keeps its value, closed sections and picker state, as both hosts do. */
function Host({ mode, initial, onChange, ...rest }: { mode: AgentConfigFormMode; initial: AgentConfigFormValue; onChange?: (patch: Partial<AgentConfigFormValue>) => void }
  & Partial<Omit<AgentConfigFormProps, "mode" | "value" | "onChange">>) {
  const [current, setCurrent] = useState(initial);
  const [closed, setClosed] = useState<ReadonlySet<AgentConfigSection>>(new Set(mode === "new" ? ["more"] : []));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const toggle = (section: AgentConfigSection) => setClosed((previous) => {
    const next = new Set(previous);
    if (next.has(section)) next.delete(section); else next.add(section);
    return next;
  });
  return (
    <AgentConfigForm
      mode={mode}
      idBase="form-test"
      value={current}
      onChange={(patch) => { onChange?.(patch); setCurrent((previous) => ({ ...previous, ...patch })); }}
      catalog={catalog()}
      sections={{ closed, onToggle: toggle, onOpen: (section) => setClosed((previous) => new Set([...previous].filter((item) => item !== section))) }}
      textOnly={{ confirmed, onChange: setConfirmed }}
      picker={{ open: pickerOpen, onOpenChange: setPickerOpen }}
      {...rest}
    />
  );
}

const sectionTitles = () => [...document.querySelectorAll(".am-config-disclosure-toggle strong")].map((node) => node.textContent);

describe("AgentConfigForm in new mode (creating)", () => {
  it("shows Configure's four sections without what needs a released Agent", () => {
    renderIntl(<Host mode="new" initial={value({ identifier: "sales-bot" })} />);
    expect(sectionTitles()).toEqual(["它做什么", "它能用什么", "谁能用", "更多设置"]);
    expect(screen.getByRole("textbox", { name: "展示名称" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "一句话介绍" })).toBeTruthy();
    expect(screen.getByText("主助手据此判断何时请它帮忙；共享后同事也会看到。")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "工作说明" }).getAttribute("maxlength")).toBe("24000");
    // No model even where the Team offers several roles, no 高级, no audience choice: creating is private.
    expect(screen.queryByRole("combobox", { name: "模型角色" })).toBeNull();
    expect(document.querySelector(".am-config-advanced")).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "谁可以发现和聘用" })).toBeNull();
    const who = document.getElementById("form-test-config-who-body")!;
    expect(within(who).getByText("仅自己")).toBeTruthy();
    expect(within(who).getByText("创建后可以在「谁能用」里分享给同事；共享前要先测试并经负责人或管理员审批。")).toBeTruthy();
    // Knowledge sources, optional read-only methods, my connections and the listing wait for v1.
    for (const absent of ["知识来源", "可选只读方法", "我的连接", "市场展示（分类、介绍翻译）"]) expect(screen.queryByText(absent)).toBeNull();
    // 更多设置 starts folded and holds the identifier and the structured output.
    expect(screen.getByRole("button", { name: /更多设置/ }).getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: /更多设置/ }));
    expect(screen.getByRole("textbox", { name: "标识名" })).toHaveProperty("value", "sales-bot");
    expect(screen.getByRole("textbox", { name: /结构化输出/ })).toBeTruthy();
  });

  it("shows a kept Tool the deployment no longer provides under 工具 with why, removable and not counted", () => {
    const onChange = vi.fn();
    renderIntl(<Host mode="new" initial={value({ toolRefs: ["bi_query", "web_crawl"] })} onChange={onChange} catalog={catalog({ deployment_unavailable_tools: ["web_crawl"] })} />);
    expect(screen.getByText("这个部署没有提供这个工具，不能新加；已经选了它的保持不变，运行时不会使用。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /移除.*抓取站点页面|抓取站点页面.*移除/ }));
    expect(onChange).toHaveBeenLastCalledWith({ toolRefs: ["bi_query"] });
  });

  it("names a missing field under it with the host's message and keeps the identifier lowercase", () => {
    const onChange = vi.fn();
    renderIntl(<Host mode="new" initial={value()} onChange={onChange} errors={{ displayName: "请填写展示名称。", identifier: "标识名不合规" }} />);
    const name = screen.getByRole("textbox", { name: "展示名称" });
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("请填写展示名称。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /更多设置/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "标识名" }), { target: { value: "Sales Bot" } });
    expect(onChange).toHaveBeenLastCalledWith({ identifier: "sales-bot" });
  });

  it("adds a Skill with the Skills it requires from the same picker as Configure", () => {
    const onChange = vi.fn();
    renderIntl(<Host mode="new" initial={value()} onChange={onChange} />);
    const uses = document.getElementById("form-test-config-uses")!;
    // The empty state has no add button of its own: the section heading carries it.
    expect(within(uses).getAllByRole("button", { name: "添加插件、工具或技能" })).toHaveLength(1);
    fireEvent.click(within(uses).getByRole("button", { name: "添加插件、工具或技能" }));
    const picker = screen.getByRole("dialog", { name: "添加插件、工具或技能" });
    fireEvent.click(within(picker).getByRole("tab", { name: /^技能/ }));
    fireEvent.click(within(picker).getByRole("button", { name: /^报告写作/ }));
    fireEvent.click(within(within(picker).getByRole("region", { name: "详情" })).getByRole("button", { name: "加入" }));
    fireEvent.click(within(picker).getByRole("button", { name: "加入 2 项" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      skillNames: ["chart-style", "report-writer"], skillGrants: [grant("chart-style"), grant("report-writer")],
    }));
    const skills = within(uses).getByRole("region", { name: /^技能/ });
    expect(within(skills).getByRole("button", { name: "移除 图表样式" }).matches(":disabled")).toBe(true);
  });

  it("renders a field's annotation under it", () => {
    renderIntl(<Host mode="new" initial={value()} annotations={{ description: { detail: <p>建议：分析每周销售</p> } }} />);
    const does = document.getElementById("form-test-config-does")!;
    expect(within(does).getByText("建议：分析每周销售")).toBeTruthy();
  });
});

describe("AgentConfigForm in edit mode (Configure)", () => {
  it("keeps the model choice, 高级, the audience and the edit host's parts", () => {
    renderIntl(<Host mode="edit" initial={value({ displayName: "经营分析师", model: "analyst", audienceMode: "custom" })}
      annotations={{ displayName: { chip: <span>Coach 改过</span> } }}
      edit={{
        audience: { users: [{ id: "u1", display_name: "Alice", email_masked: "a***@example.com" }] as never, groups: [], query: "", onQueryChange: vi.fn() },
        skillsTrailing: [<li key="methods">可选只读方法</li>],
        more: <ul><li>市场展示（分类、介绍翻译）</li></ul>,
      }} />);
    expect(sectionTitles()).toEqual(["它做什么", "它能用什么", "谁能用", "更多设置"]);
    expect(screen.getByRole("combobox", { name: "模型角色" })).toBeTruthy();
    expect(document.querySelector(".am-config-advanced")).toBeTruthy();
    expect(screen.getByText("Coach 改过")).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: /Alice/ })).toBeTruthy();
    expect(screen.getByText("可选只读方法")).toBeTruthy();
    expect(screen.getByText("市场展示（分类、介绍翻译）")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "标识名" })).toBeNull();
    // Configure's own section ids, which its links and scrolling use.
    expect(document.getElementById("agent-config-who")).toBeTruthy();
  });

  it("has no 更多设置 without the edit host's rows (the Canvas-hosted editor)", () => {
    renderIntl(<Host mode="edit" initial={value({ displayName: "经营分析师" })} edit={{ audience: { users: [], groups: [], query: "", onQueryChange: vi.fn() } }} />);
    expect(sectionTitles()).toEqual(["它做什么", "它能用什么", "谁能用"]);
  });
});

describe("one set of rules for creating and editing", () => {
  it("requires the names, a valid identifier only when creating, and a resource unless text-only is confirmed", () => {
    const empty = value();
    const facts = agentConfigFacts(empty, catalog(), [], "zh-CN");
    const created = agentConfigRules(empty, facts, { mode: "new", textOnlyAllowed: false, textOnlyConfirmed: false });
    expect(created).toEqual(expect.objectContaining({ displayNameMissing: true, descriptionMissing: true, systemPromptMissing: true, identifierInvalid: true, capabilityOk: false }));
    expect(agentConfigRules({ ...empty, identifier: "sales-bot" }, facts, { mode: "new", textOnlyAllowed: false, textOnlyConfirmed: false }).identifierInvalid).toBe(false);
    expect(agentConfigRules(empty, facts, { mode: "edit", textOnlyAllowed: false, textOnlyConfirmed: false }).identifierInvalid).toBe(false);
    expect(agentConfigRules(empty, facts, { mode: "edit", textOnlyAllowed: true, textOnlyConfirmed: true }).capabilityOk).toBe(true);
    expect(agentConfigRules(empty, facts, { mode: "edit", textOnlyAllowed: false, textOnlyConfirmed: true }).capabilityOk).toBe(false);
  });

  it("refuses a Skill whose required Skill is unavailable", () => {
    const skillsByName = new Map([["report-writer", skill("report-writer", "报告写作", ["missing"])]]);
    expect(withSkillToggled(value(), "report-writer", skillsByName)).toBeNull();
  });
});
