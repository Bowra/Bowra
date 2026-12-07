/**
 * CapabilityPicker (capability picker tech design §4 S3, §5 S3): staging, confirm, cancel, Plugin-included states,
 * tray dedupe, grouping order, required Skills, My connections and the narrow list → detail navigation.
 */
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";

// The Tools tab's note links to the Tools page through the app router.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/agents/", useSearchParams: () => new URLSearchParams() }));
import type { PickerPlugin } from "@/components/ui/resource-picker";
import type { AgentAuthoringSkill, AgentAuthoringTool } from "@/lib/agents-api";
import { NARROW_SHEET_MEDIA_QUERY } from "@/components/ui/sheet";

import {
  CapabilityPicker,
  EMPTY_STAGE,
  orderToolGroups,
  pickerConnectionFromGroup,
  pickerSkillFromAuthoring,
  pickerToolFromAuthoring,
  pluginOwnerOf,
  stageWithDedupe,
  stagedSelection,
  unstageItem,
  type CapabilityPickerProps,
  type CapabilityPickerSelection,
  type PickerConnectionItem,
  type PickerSkillItem,
  type PickerToolItem,
} from "./capability-picker";

const tool = (ref: string, name: string, extra: Partial<PickerToolItem> = {}): PickerToolItem => ({
  ref,
  name,
  description: `${name}说明`,
  risk: "read",
  selectable: true,
  ...extra,
});

const plugin = (id: string, name: string, tools: string[], extra: Partial<PickerPlugin> = {}): PickerPlugin => ({
  kind: "builtin",
  id,
  name,
  description: "",
  useWhen: `要${name}时`,
  example: null,
  version: 1,
  tools,
  skillCount: 0,
  guidance: false,
  selectable: true,
  lockedReason: null,
  ...extra,
});

const DATA = plugin("builtin:data-analysis", "数据分析", ["describe_data", "query_data", "add_chart"], { guidance: true, example: "上月华东销售额是多少" });
const WEB = plugin("builtin:web-research", "联网研究", ["web_search", "fetch_url", "deep_research", "batch_fetch"]);
// add_chart is in two Plugins: it is listed under the first one in catalog order (数据分析).
const REPORT = plugin("builtin:reports-canvas", "报告与画布", ["write_report", "add_chart"]);
const EMAIL = plugin("builtin:email", "邮件", ["send_email"], { selectable: false, lockedReason: "disabled_by_team" });
const WORD = plugin("tcap_word", "Word方法", [], { kind: "team", description: "按团队模板写 Word", useWhen: "按团队模板写 Word", skillCount: 1 });
const PLUGINS = [DATA, WEB, REPORT, EMAIL, WORD];

const TOOLS: PickerToolItem[] = [
  tool("describe_data", "查看数据字段"),
  tool("query_data", "查询数据"),
  tool("add_chart", "添加图表", { risk: "artifact_write" }),
  tool("web_search", "网络搜索"),
  tool("fetch_url", "读取网页"),
  tool("deep_research", "深度研究"),
  tool("batch_fetch", "批量读取网页"),
  tool("write_report", "写入报告", { risk: "artifact_write" }),
  tool("send_email", "发送邮件", { risk: "external_write" }),
  tool("edit_template", "编辑模板文档", { selectable: false, lockedLabel: "团队关掉了这个工具" }),
  tool("wecom_notify", "发送企业微信通知", { risk: "external_write" }),
];

const NOTION: PickerConnectionItem = {
  id: "conn_notion",
  name: "Notion",
  selectable: true,
  tools: [
    tool("mcp:notion:search", "搜索页面"),
    tool("mcp:notion:read", "读取页面"),
    tool("mcp:notion:create", "创建页面", { risk: "external_write" }),
    tool("mcp:notion:update", "更新页面", { risk: "destructive" }),
  ],
};
const CLOUDFLARE: PickerConnectionItem = { id: "conn_cf", name: "Cloudflare 文档", selectable: true, tools: [tool("mcp:cf:search", "搜索文档")] };
const PET: PickerConnectionItem = { id: "conn_pet", name: "Apet", selectable: false, lockedLabel: "这个部署跑不了它要求的审批流程", tools: [tool("mcp:pet:a", "宠物查询")] };
const CONNECTIONS = [NOTION, CLOUDFLARE, PET];

const skill = (name: string, title: string, extra: Partial<PickerSkillItem> = {}): PickerSkillItem => ({
  name,
  title,
  description: `${title}说明`,
  source: "builtin",
  requiredSkillNames: [],
  linkedToolNames: [],
  ...extra,
});
const SKILLS: PickerSkillItem[] = [
  skill("python", "Python 沙箱", { linkedToolNames: ["运行代码"] }),
  skill("report-writer", "报告写作", { requiredSkillNames: ["chart-style"] }),
  skill("chart-style", "图表样式"),
  skill("team-sop", "团队口径", { source: "team" }),
  skill("my-notes", "我的笔记", { source: "user", unavailableLabel: "我的技能只能加到仅自己可用的智能体" }),
];

const selection = (parts: Partial<Record<keyof CapabilityPickerSelection, string[]>> = {}): CapabilityPickerSelection => ({
  pluginIds: new Set(parts.pluginIds ?? []),
  toolRefs: new Set(parts.toolRefs ?? []),
  connectionIds: new Set(parts.connectionIds ?? []),
  skillNames: new Set(parts.skillNames ?? []),
});

function renderPicker(overrides: Partial<CapabilityPickerProps> = {}) {
  const onConfirm = vi.fn();
  const onClose = vi.fn();
  renderIntl(
    <CapabilityPicker
      tabs={["plugins", "tools", "skills"]}
      plugins={PLUGINS}
      builtinTools={TOOLS}
      connections={CONNECTIONS}
      skills={SKILLS}
      selected={selection()}
      onConfirm={onConfirm}
      onClose={onClose}
      {...overrides}
    />,
  );
  return { onConfirm, onClose };
}

const list = () => screen.getByRole("group", { name: /列表$/ });
const detail = () => screen.getByRole("region", { name: "详情" });
const row = (name: string) => within(list()).getByRole("button", { name: new RegExp(`^${name}`) });
const openTab = (name: string) => fireEvent.click(screen.getByRole("tab", { name: new RegExp(`^${name}`) }));
const tray = () => screen.queryByRole("list", { name: "待加入的项" });
const trayNames = () => within(tray()!).getAllByRole("listitem").map((item) => item.textContent);

let narrow = false;
beforeEach(() => {
  narrow = false;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === NARROW_SHEET_MEDIA_QUERY ? narrow : false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.removeAttribute("style");
});

describe("CapabilityPicker", () => {
  it("opens on the first addable row; clicking or arrowing through rows only changes the detail", () => {
    const { onConfirm } = renderPicker();
    expect(screen.getByRole("dialog", { name: "添加插件、工具或技能" })).toBeTruthy();
    expect(row("数据分析").getAttribute("aria-current")).toBe("true");
    expect(within(detail()).getByRole("heading", { name: "数据分析" })).toBeTruthy();
    expect(within(detail()).getByText("适合：要数据分析时")).toBeTruthy();
    expect(within(detail()).getByText("例如：上月华东销售额是多少")).toBeTruthy();
    expect(within(detail()).getByText(/^对谁生效：所有能用这个智能体的人。/)).toBeTruthy();

    fireEvent.click(row("联网研究"));
    expect(row("联网研究").getAttribute("aria-current")).toBe("true");
    expect(row("数据分析").getAttribute("aria-current")).toBeNull();
    expect(within(detail()).getByRole("heading", { name: "联网研究" })).toBeTruthy();

    fireEvent.keyDown(row("联网研究"), { key: "ArrowDown" });
    expect(row("报告与画布").getAttribute("aria-current")).toBe("true");
    expect(document.activeElement).toBe(row("报告与画布"));
    fireEvent.keyDown(row("报告与画布"), { key: "ArrowUp" });
    expect(row("联网研究").getAttribute("aria-current")).toBe("true");

    expect(tray()).toBeNull();
    expect(screen.getByText("还没有")).toBeTruthy();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("加入 stages into the tray, the chip's × takes it back out", () => {
    renderPicker();
    fireEvent.click(within(detail()).getByRole("button", { name: "加入" }));
    expect(trayNames()).toEqual(["数据分析"]);
    expect(within(row("数据分析")).getByText("待加入")).toBeTruthy();
    expect(within(detail()).getByRole("button", { name: "从待加入撤回" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "加入 1 项" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "从待加入撤回「数据分析」" }));
    expect(tray()).toBeNull();
    expect(screen.getByText("还没有")).toBeTruthy();
    expect(within(detail()).getByRole("button", { name: "加入" })).toBeTruthy();
  });

  it.each([0, 1])("取消 and the × (both named 取消, button %i) close without applying anything", (index) => {
    const { onConfirm, onClose } = renderPicker();
    fireEvent.click(within(detail()).getByRole("button", { name: "加入" }));
    const cancels = screen.getAllByRole("button", { name: "取消" });
    expect(cancels).toHaveLength(2);
    fireEvent.click(cancels[index]);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("says on the Tools tab that team-off and unprovided Tools are left out, only when the catalog left some out", () => {
    renderPicker({ hiddenToolCount: 2 });
    expect(screen.queryByText("团队关闭的工具和本部署没有提供的工具不在这里。")).toBeNull();
    openTab("工具");
    expect(screen.getByText(/团队关闭的工具和本部署没有提供的工具不在这里。/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "在工具页查看全部" }).getAttribute("href")).toBe("/capabilities/tools/");
    cleanup();
    renderPicker();
    openTab("工具");
    expect(screen.queryByRole("link", { name: "在工具页查看全部" })).toBeNull();
  });

  it("加入 with nothing staged only closes", () => {
    const { onConfirm, onClose } = renderPicker();
    const buttons = screen.getAllByRole("button", { name: "加入" });
    fireEvent.click(buttons[buttons.length - 1]);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("加入 N 项 hands over Plugins, Tools, whole connections and Skills, then closes", () => {
    const { onConfirm, onClose } = renderPicker();
    fireEvent.click(within(detail()).getByRole("button", { name: "加入" }));

    openTab("工具");
    fireEvent.click(row("Notion"));
    fireEvent.click(within(detail()).getByRole("button", { name: "加入整条连接" }));
    fireEvent.click(screen.getByRole("button", { name: "「联网研究」里的工具" }));
    fireEvent.click(row("网络搜索"));
    fireEvent.click(within(detail()).getByRole("button", { name: "只加这个工具" }));

    openTab("技能");
    fireEvent.click(row("Python 沙箱"));
    expect(within(detail()).getByText("需要的工具：运行代码")).toBeTruthy();
    fireEvent.click(within(detail()).getByRole("button", { name: "加入" }));

    expect(trayNames()).toEqual(["数据分析", "Notion", "网络搜索", "Python 沙箱"]);
    fireEvent.click(screen.getByRole("button", { name: "加入 4 项" }));
    expect(onConfirm).toHaveBeenCalledWith({
      pluginIds: ["builtin:data-analysis"],
      toolRefs: ["web_search"],
      connectionIds: ["conn_notion"],
      skillNames: ["python"],
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("staging a Plugin after one of its Tools drops the Tool and says so in the tray", () => {
    renderPicker();
    openTab("工具");
    fireEvent.click(row("查询数据"));
    fireEvent.click(within(detail()).getByRole("button", { name: "只加这个工具" }));
    expect(trayNames()).toEqual(["查询数据"]);

    fireEvent.click(within(detail()).getByRole("button", { name: "看插件「数据分析」" }));
    expect(within(detail()).getByRole("heading", { name: "数据分析" })).toBeTruthy();
    fireEvent.click(within(detail()).getByRole("button", { name: "加入" }));
    expect(trayNames()).toEqual(["数据分析"]);
    expect(screen.getByText("「查询数据」已含在「数据分析」里，不用单独加")).toBeTruthy();
    // The Plugin's Tools now say the staged Plugin brings them.
    fireEvent.click(row("查询数据"));
    expect(within(detail()).getByText("待加入的插件「数据分析」会带上它。")).toBeTruthy();
    expect(within(detail()).queryByRole("button", { name: /^(加入|只加这个工具)$/ })).toBeNull();
  });

  it("a Tool a selected Plugin already brings shows the included box, no 加入, and leads to the Plugin", () => {
    renderPicker({ selected: selection({ pluginIds: [DATA.id] }) });
    openTab("工具");
    const present = screen.getByRole("button", { name: /^这个智能体已经有的/ });
    expect(present.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(present);
    fireEvent.click(row("查询数据"));
    expect(within(detail()).getByText(/^已含在插件「数据分析」里。随插件一起加入、一起移除，不用单独加。/)).toBeTruthy();
    expect(within(detail()).queryByRole("button", { name: /^(加入|只加这个工具)$/ })).toBeNull();

    fireEvent.click(within(detail()).getByRole("button", { name: "看插件「数据分析」" }));
    expect(within(detail()).getByRole("heading", { name: "数据分析" })).toBeTruthy();
    expect(within(detail()).getByText("已在这个智能体里。要移除，到「它能用什么」里点移除。")).toBeTruthy();
  });

  it("a Tool owned by an unselected Plugin offers 只加这个工具 and 看插件", () => {
    renderPicker();
    openTab("工具");
    const toggle = screen.getByRole("button", { name: "「联网研究」里的工具" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    fireEvent.click(row("网络搜索"));
    expect(
      within(detail()).getByText("也在插件「联网研究」里。加插件会一起带来读取网页、深度研究、批量读取网页等 4 个工具。只要这一个，就单独加。"),
    ).toBeTruthy();
    expect(within(detail()).getByRole("button", { name: "只加这个工具" })).toBeTruthy();
    fireEvent.click(within(detail()).getByRole("button", { name: "看插件「联网研究」" }));
    expect(within(detail()).getByRole("heading", { name: "联网研究" })).toBeTruthy();
    expect(row("插件 联网研究 里的").getAttribute("aria-current")).toBe("true");
  });

  it("a connection's detail lists its Tools and names the write Tools in the warning", () => {
    renderPicker();
    openTab("工具");
    fireEvent.click(row("Notion"));
    const panel = within(detail());
    expect(panel.getByText("团队管理员接好的外部系统。整条连接一起加：加上就能用下面全部 4 个工具。")).toBeTruthy();
    expect(panel.getByText("加入后，它可以修改「Notion」里的内容：创建页面、更新页面。")).toBeTruthy();
    expect(panel.getByText("保存草稿时按现在这 4 个工具固定；连接以后新增的工具不会自动加进来。")).toBeTruthy();
    expect(panel.getAllByText("修改外部系统")).toHaveLength(1);
    expect(panel.getByText("删除或覆盖")).toBeTruthy();
    // Read-only Tools carry no badge.
    expect(panel.queryByText("只读")).toBeNull();
    expect(panel.getByRole("button", { name: "加入整条连接" })).toBeTruthy();
  });

  it("lists what the Agent already has last and collapsed, and unavailable connections last with their reason", () => {
    renderPicker({ selected: selection({ toolRefs: ["query_data"], connectionIds: ["conn_cf"] }) });
    openTab("工具");
    const groups = within(list()).getAllByRole("group").filter((group) => group.parentElement?.closest('[role="group"]') === list());
    expect(groups.map((group) => group.getAttribute("aria-label"))).toEqual([
      "内置工具 · 10",
      "团队连接 · 2",
      "这个智能体已经有的 · 2",
    ]);
    expect(screen.getByRole("button", { name: /^这个智能体已经有的/ }).getAttribute("aria-expanded")).toBe("false");
    expect(within(list()).queryByRole("button", { name: /^查询数据/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^不属于插件 · 2/ })).toBeTruthy();
    const connectionRows = within(screen.getByRole("group", { name: "团队连接 · 2" }))
      .getAllByRole("button")
      .filter((button) => !button.hasAttribute("aria-expanded"))
      .map((button) => button.textContent);
    expect(connectionRows).toEqual(["Notion4 个工具 · 其中 2 个会修改外部系统", "Apet这个部署跑不了它要求的审批流程加不了"]);
  });

  it("on the Tools tab shows a Tool first, not a Plugin header, and counts built-in Tools like their section", () => {
    renderPicker({ selected: selection({ toolRefs: ["describe_data"], pluginIds: ["builtin:web-research"] }) });
    openTab("工具");
    // The first group is a Plugin header, but the detail opens on a Tool.
    expect(within(detail()).queryByText("内置插件")).toBeNull();
    expect(within(detail()).getByText("内置工具")).toBeTruthy();
    // Tools the Agent already has (on its own or through a selected Plugin) are not counted on the 内置工具 chip.
    const chip = screen.getByRole("radio", { name: /^内置工具/ }).textContent ?? "";
    const section = screen.getByRole("heading", { name: /^内置工具 · / }).textContent ?? "";
    expect(chip.replace(/\D/g, "")).toBe(section.replace(/\D/g, ""));
  });

  it("search filters every tab and puts match counts on the tab labels", () => {
    renderPicker();
    expect(screen.getByRole("tab", { name: "插件 5" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "工具 14" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "技能 5" })).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索插件、工具或技能" }), { target: { value: "网页" } });
    expect(screen.getByRole("tab", { name: "插件 1" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "工具 2" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "技能 0" })).toBeTruthy();
    expect(within(list()).getByRole("button", { name: /^联网研究/ })).toBeTruthy();
    openTab("技能");
    expect(screen.getByText("没有找到「网页」")).toBeTruthy();
  });

  it("with only the Skills tab it is the 添加技能 picker", () => {
    renderPicker({ tabs: ["skills"] });
    expect(screen.getByRole("dialog", { name: "添加技能" })).toBeTruthy();
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    expect(screen.getByRole("searchbox", { name: "搜索技能" })).toBeTruthy();
    expect(row("Python 沙箱").getAttribute("aria-current")).toBe("true");
    expect(within(list()).queryByRole("button", { name: /^数据分析/ })).toBeNull();
    // The personal Skill that cannot be added sits last with its reason and no 加入.
    fireEvent.click(row("我的笔记"));
    expect(within(detail()).getByText("我的技能只能加到仅自己可用的智能体")).toBeTruthy();
    expect(within(detail()).queryByRole("button", { name: "加入" })).toBeNull();
  });

  it("staging a Skill also stages the Skills it needs, and says so", () => {
    const { onConfirm } = renderPicker({ tabs: ["skills"] });
    fireEvent.click(row("报告写作"));
    expect(within(detail()).getByText("会同时加入：图表样式")).toBeTruthy();
    fireEvent.click(within(detail()).getByRole("button", { name: "加入" }));
    expect(trayNames()).toEqual(["报告写作", "图表样式"]);
    expect(screen.getByText("「报告写作」需要的技能也一起放进了待加入：图表样式")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "加入 2 项" }));
    expect(onConfirm).toHaveBeenCalledWith({ pluginIds: [], toolRefs: [], connectionIds: [], skillNames: ["report-writer", "chart-style"] });
  });

  it("My connections show the caller's editor and never reach onConfirm", () => {
    const renderDetail = vi.fn((id: string) => <p>binding editor {id}</p>);
    const { onConfirm } = renderPicker({ personal: { items: [{ id: "pm_github", name: "GitHub（我的）", meta: "已绑定 2 / 5 个工具" }], renderDetail } });
    openTab("工具");
    fireEvent.click(screen.getByRole("radio", { name: /^我的连接/ }));
    fireEvent.click(row("GitHub（我的）"));
    expect(within(detail()).getByText(/^只在你自己运行时能用，每次调用先问你/)).toBeTruthy();
    expect(within(detail()).getByText("binding editor pm_github")).toBeTruthy();
    expect(renderDetail).toHaveBeenCalledWith("pm_github");
    expect(within(detail()).queryByRole("button", { name: "加入" })).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: /^团队连接/ }));
    fireEvent.click(row("Notion"));
    fireEvent.click(within(detail()).getByRole("button", { name: "加入整条连接" }));
    fireEvent.click(screen.getByRole("button", { name: "加入 1 项" }));
    expect(onConfirm).toHaveBeenCalledWith({ pluginIds: [], toolRefs: [], connectionIds: ["conn_notion"], skillNames: [] });
  });

  it("shows the unavailable note instead of My connections", () => {
    renderPicker({ personal: { items: [{ id: "pm_github", name: "GitHub（我的）", meta: "" }], renderDetail: () => null, unavailableNote: "发布后才能绑定" } });
    openTab("工具");
    fireEvent.click(screen.getByRole("radio", { name: /^我的连接/ }));
    expect(within(list()).getByText("发布后才能绑定")).toBeTruthy();
    expect(within(list()).queryByRole("button", { name: /^GitHub/ })).toBeNull();
  });

  it("below 640 shows the list first, then the detail with 返回列表", () => {
    narrow = true;
    renderPicker();
    expect(screen.queryByRole("region", { name: "详情" })).toBeNull();
    fireEvent.click(row("联网研究"));
    expect(screen.queryByRole("group", { name: /列表$/ })).toBeNull();
    expect(within(detail()).getByRole("heading", { name: "联网研究" })).toBeTruthy();
    const back = within(detail()).getByRole("button", { name: "返回列表" });
    expect(document.activeElement).toBe(back);
    fireEvent.click(back);
    expect(screen.queryByRole("region", { name: "详情" })).toBeNull();
    expect(document.activeElement).toBe(row("联网研究"));
    // The sheet's own Close is the only × and is named 取消 too.
    expect(screen.getAllByRole("button", { name: "取消" })).toHaveLength(2);
  });
});

describe("capability picker helpers", () => {
  it("pluginOwnerOf picks the first built-in Plugin in catalog order", () => {
    expect(pluginOwnerOf("add_chart", PLUGINS)?.id).toBe(DATA.id);
    expect(pluginOwnerOf("write_report", PLUGINS)?.id).toBe(REPORT.id);
    expect(pluginOwnerOf("wecom_notify", PLUGINS)).toBeNull();
  });

  it("orderToolGroups groups built-in Tools by owner, then 不属于插件, connections by name, and what is present last", () => {
    const groups = orderToolGroups({ plugins: PLUGINS, builtinTools: TOOLS, connections: CONNECTIONS, selected: selection() });
    expect(groups.map((group) => group.id)).toEqual([
      "plugin:builtin:data-analysis",
      "plugin:builtin:web-research",
      "plugin:builtin:reports-canvas",
      "plugin:builtin:email",
      "unowned",
      "connection:conn_cf",
      "connection:conn_notion",
      "connection:conn_pet",
    ]);
    const data = groups[0];
    expect(data.kind === "plugin" && data.tools.map((item) => item.ref)).toEqual(["describe_data", "query_data", "add_chart"]);
    const unowned = groups[4];
    // Locked Tools go last in their group, whatever the catalog order.
    expect(unowned.kind === "unowned" && unowned.tools.map((item) => item.ref)).toEqual(["wecom_notify", "edit_template"]);
  });

  it("orderToolGroups moves Tools and connections the Agent has into the present group", () => {
    const groups = orderToolGroups({
      plugins: PLUGINS,
      builtinTools: TOOLS,
      connections: CONNECTIONS,
      selected: selection({ pluginIds: [WEB.id], toolRefs: ["query_data", "web_search"], connectionIds: ["conn_cf"] }),
    });
    expect(groups.map((group) => group.id)).not.toContain("plugin:builtin:web-research");
    expect(groups.map((group) => group.id)).not.toContain("connection:conn_cf");
    const data = groups.find((group) => group.id === "plugin:builtin:data-analysis");
    expect(data?.kind === "plugin" && data.tools.map((item) => item.ref)).toEqual(["describe_data", "add_chart"]);
    const present = groups[groups.length - 1];
    expect(present.kind).toBe("present");
    if (present.kind !== "present") return;
    expect(present.individual.map((item) => item.ref)).toEqual(["query_data", "web_search"]);
    // web_search is listed once, under 你单独加的.
    expect(present.byPlugin.map((entry) => [entry.plugin.id, entry.tools.map((item) => item.ref)])).toEqual([
      [WEB.id, ["fetch_url", "deep_research", "batch_fetch"]],
    ]);
    expect(present.connections.map((connection) => connection.id)).toEqual(["conn_cf"]);
    expect(present.count).toBe(6);
  });

  it("stageWithDedupe drops staged Tools a Plugin brings, with a note; unstaging the Plugin removes the note", () => {
    const context = { plugins: PLUGINS, skills: SKILLS, selected: selection() };
    let state = stageWithDedupe(EMPTY_STAGE, { kind: "tool", id: "add_chart" }, context);
    state = stageWithDedupe(state, { kind: "tool", id: "wecom_notify" }, context);
    state = stageWithDedupe(state, { kind: "plugin", id: REPORT.id }, context);
    expect(stagedSelection(state)).toEqual({ pluginIds: [REPORT.id], toolRefs: ["wecom_notify"], connectionIds: [], skillNames: [] });
    expect(state.notes).toEqual([{ kind: "tool_in_plugin", by: `plugin:${REPORT.id}`, tool: "add_chart", plugin: REPORT.id }]);
    // A Tool the staged Plugin brings is not staged again.
    expect(stageWithDedupe(state, { kind: "tool", id: "write_report" }, context)).toBe(state);
    state = unstageItem(state, { kind: "plugin", id: REPORT.id }, context);
    expect(state).toEqual({ items: [{ kind: "tool", id: "wecom_notify" }], notes: [] });
  });

  it("adapters turn authoring catalog entries into localized picker items", () => {
    const authoringTool = {
      stable_ref: "mcp:notion:create",
      display_name: "Create page",
      display_name_zh: "创建页面",
      description: "Creates a page",
      description_zh: "新建一个页面",
      source_kind: "team_mcp",
      source_display_name: "Notion",
      connection_id: "conn_notion",
      capability_classes: [],
      risk: "external_write",
      selectable: false,
      locked_reason: "approval_unsupported",
      approval_required: false,
      confirmation_summary: null,
    } as AgentAuthoringTool;
    expect(pickerToolFromAuthoring(authoringTool, "zh-CN", "需要审批")).toEqual({
      ref: "mcp:notion:create",
      name: "创建页面",
      description: "新建一个页面",
      risk: "external_write",
      selectable: false,
      lockedLabel: "需要审批",
    });
    expect(pickerToolFromAuthoring(authoringTool, "en-US").name).toBe("Create page");
    expect(pickerConnectionFromGroup({ id: "conn_notion", name: "Notion", selectable: true, tools: [authoringTool] }, "zh-CN")).toMatchObject({
      id: "conn_notion",
      selectable: true,
      lockedLabel: null,
      tools: [{ ref: "mcp:notion:create", name: "创建页面" }],
    });
    const authoringSkill = {
      name: "report-writer",
      display_name: "Report writer",
      display_name_zh: "报告写作",
      description: "routing text",
      description_zh: "把结果写成报告",
      source_kind: "builtin",
      linked_tools: ["query_data"],
      required_skills: ["chart-style"],
      allowed_audiences: ["private", "custom", "teamwide"],
      script_runtime: "disabled",
    } as unknown as AgentAuthoringSkill;
    expect(pickerSkillFromAuthoring(authoringSkill, "zh-CN", { toolName: () => "查询数据", unavailableLabel: null })).toEqual({
      name: "report-writer",
      title: "报告写作",
      description: "把结果写成报告",
      source: "builtin",
      requiredSkillNames: ["chart-style"],
      linkedToolNames: ["查询数据"],
      unavailableLabel: null,
      scriptsDisabled: true,
    });
  });

  it("required Skills come and go with the Skill that brought them", () => {
    const context = { plugins: PLUGINS, skills: SKILLS, selected: selection() };
    const staged = stageWithDedupe(EMPTY_STAGE, { kind: "skill", id: "report-writer" }, context);
    expect(stagedSelection(staged).skillNames).toEqual(["report-writer", "chart-style"]);
    expect(unstageItem(staged, { kind: "skill", id: "report-writer" }, context)).toEqual(EMPTY_STAGE);
    // Taking out the required Skill also takes out the Skill that needs it.
    expect(unstageItem(staged, { kind: "skill", id: "chart-style" }, context).items).toEqual([]);
    // A required Skill the Agent already has is not staged.
    const owned = { ...context, selected: selection({ skillNames: ["chart-style"] }) };
    expect(stageWithDedupe(EMPTY_STAGE, { kind: "skill", id: "report-writer" }, owned)).toEqual({ items: [{ kind: "skill", id: "report-writer" }], notes: [] });
  });
});

