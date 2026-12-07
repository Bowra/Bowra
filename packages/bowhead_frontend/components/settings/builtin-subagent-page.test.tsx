import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { menuItemNames, openRowMenu } from "@/__tests__/row-actions";
import { ApiError } from "@/lib/api-client";
import type { AgentAuthoringCatalog } from "@/lib/agents-api";
import { TeamSubagentApiError, type BuiltinSubagent } from "@/lib/team-subagents-api";
import zh from "@/messages/zh-CN.json";

const state = vi.hoisted(() => ({
  push: vi.fn(),
  list: vi.fn(),
  put: vi.fn(),
  clear: vi.fn(),
  catalog: vi.fn(),
  builtinPlugins: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: state.push, replace: vi.fn() }),
}));
vi.mock("@/lib/team-subagents-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/team-subagents-api")>()),
  listBuiltinSubagents: () => state.list(),
  putBuiltinSubagentOverride: (...args: unknown[]) => state.put(...args),
  clearBuiltinSubagentOverride: (...args: unknown[]) => state.clear(...args),
}));
vi.mock("@/lib/builtin-resources-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/builtin-resources-api")>()),
  fetchBuiltinPlugins: () => state.builtinPlugins(),
}));
vi.mock("@/lib/agents-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agents-api")>()),
  getAgentAuthoringCatalog: () => state.catalog(),
}));

import { BuiltinAgentPage } from "./builtin-subagent-page";

const page = zh.settings.subagents.builtin_page;
const NAME = zh.agents_marketplace.system_consultant_name;

function item(over: Partial<BuiltinSubagent> = {}): BuiltinSubagent {
  return {
    name: "consultant",
    enabled: true,
    model: "analyst",
    description: "(描述含诱导措辞, 已隐藏)",
    display_name: "",
    max_iterations: 100,
    primary_capability: "cap_presentation",
    primary_capability_options: ["cap_analysis", "cap_data_query", "cap_presentation"],
    skills: ["pptx"],
    prompt_append: "",
    defaults: { model: "analyst", description: "System routing text", max_iterations: 100, primary_capability: "cap_presentation" },
    overridden_fields: ["description", "skills"],
    override: {
      display_name: null,
      // The raw team text; the effective description above is the sanitized one and must never be written back.
      description: "团队原文：尽调优先",
      model: null,
      skills: ["pptx"],
      prompt_append: null,
    },
    team_overrides: ["enabled", "display_name", "description", "model", "skills", "prompt_append", "primary_capability"],
    tools: ["add_chart", "bi_concept_resolve", "bi_query", "bi_schema", "python_exec", "read_chart", "skill_read", "subagent_return"],
    row_version: 3,
    etag: '"builtin:consultant:3"',
    disable_warning: null,
    model_display_name: "deepseek-v4-pro",
    ...over,
  };
}

const grant = { distribution: "reference", permissions: ["read"], revision: "r1", skill_ref: { id: "s", kind: "builtin", name: "s" } };
const plugin = (id: string, zhName: string, tools: string[]) => ({
  id: `builtin:${id}`,
  name: id,
  version: 1,
  family: "general",
  listing: { "zh-CN": { name: zhName, description: "" }, "en-US": { name: id, description: "" } },
  tools,
  prompt_modules: [],
  ready: true,
  unavailable_tools: [],
  selectable: true,
  locked_reason: null,
  team_disabled: false,
});
const CATALOG = {
  kind: "agent_authoring_catalog",
  schema_version: 2,
  tools: [{ stable_ref: "bi_schema", display_name: "View Data Fields", description: "", display_name_zh: "查看数据字段", source_kind: "native" }],
  skills: [
    {
      name: "pptx", display_name: "PowerPoint", display_name_zh: "演示文稿", description: "Use when the model must emit a deck",
      description_zh: "制作可下载的演示文稿。", source_kind: "builtin", linked_tools: [], allowed_audiences: ["private", "custom", "teamwide"], grant,
    },
    {
      name: "team-sop", display_name: "Weekly review SOP", description: "How our team reviews weekly numbers",
      source_kind: "team", linked_tools: [], allowed_audiences: ["private", "custom", "teamwide"], grant,
    },
    {
      name: "my-notes", display_name: "My notes", description: "Personal", source_kind: "user", linked_tools: [],
      allowed_audiences: ["private"], grant,
    },
  ],
  plugins: {
    builtin: [
      plugin("data-analysis", "数据分析", ["bi_schema", "bi_query", "bi_concept_resolve", "tool_list_workspaces"]),
      plugin("reports-canvas", "报告与画布", ["write_report", "add_chart", "read_chart"]),
    ],
    team: [],
  },
} as unknown as AgentAuthoringCatalog;

/** The page as My Agents › 内置智能体 hosts it at `/agents/manage/builtin/<name>/` (IA P3 B1). */
function renderPage(name = "consultant") {
  return renderIntl(<BuiltinAgentPage name={name} />);
}

const saveBar = () => screen.getByRole("region", { name: "有未保存的更改" });

beforeEach(() => {
  state.list.mockResolvedValue({ items: [item()], manageable: true });
  state.catalog.mockResolvedValue(CATALOG);
  state.builtinPlugins.mockResolvedValue({
    plugins: [{ name: "settings-space-preferences", family: "settings", listing: {}, team_disabled: false }],
  });
  state.put.mockImplementation(async (_name: string, body: Record<string, unknown>) =>
    item({ override: { ...(body as BuiltinSubagent["override"])! }, row_version: 4, etag: '"builtin:consultant:4"' }));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("built-in Agent page", () => {
  it("shows the sections in order under the Agent's name with a way back to the list", async () => {
    renderPage();
    const head = screen.getByRole("banner");
    expect(within(head).getByRole("heading", { level: 1, name: NAME })).toBeInTheDocument();
    expect(within(head).getByRole("link", { name: zh.settings.subagents.tab_builtin })).toHaveAttribute("href", "/agents/manage/builtin/");
    expect(await screen.findByText(page.intro)).toBeInTheDocument();
    expect(within(head).getByText("已改动")).toBeInTheDocument();

    const sections = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
    expect(sections).toEqual(["名称与用途", "它能用什么", "运行设置", "团队口径", "详情"]);
    expect(screen.getByLabelText("什么时候找它")).toHaveValue("团队原文：尽调优先");
    // The rule "empty follows the default" is said once in the intro, so no field is marked optional.
    expect(screen.queryByText(zh.common.optional)).toBeNull();

    // Tools are read-only and grouped by the built-in Plugin that brings them; system parts are left out.
    const tools = await screen.findByRole("list", { name: "工具" });
    const lines = within(tools).getAllByRole("listitem").map((line) => line.textContent);
    expect(lines[0]).toMatch(/^插件 数据分析 里的：查看数据字段、/);
    expect(lines[1]).toMatch(/^插件 报告与画布 里的：/);
    expect(lines[2]).toBe("不属于插件：运行代码");
    expect(screen.getByText(page.tools_hint)).toBeInTheDocument();

    // Skills use the catalog's localized title and reviewed description, never the model-facing routing text.
    const skills = screen.getByRole("list", { name: "技能" });
    expect(within(skills).getByText("演示文稿")).toBeInTheDocument();
    expect(within(skills).getByText("内置技能")).toBeInTheDocument();
    expect(within(skills).getByText("制作可下载的演示文稿。")).toBeInTheDocument();
    expect(screen.queryByText("Use when the model must emit a deck")).toBeNull();

    const details = screen.getByRole("region", { name: "详情" });
    expect(within(details).getByText("deepseek-v4-pro")).toBeInTheDocument();
    expect(within(details).getByText("consultant")).toBeInTheDocument();
    expect(within(details).getByRole("button", { name: "复制标识" })).toBeInTheDocument();
  });

  it("lists the settings it can change only on the configuration Agent's page, after 它能用什么", async () => {
    state.list.mockResolvedValue({
      items: [
        item({
          name: "configuration-agent",
          skills: [],
          tools: ["configuration_read", "configuration_propose", "subagent_return"],
          overridden_fields: [],
          override: null,
          team_overrides: ["enabled", "display_name", "description"],
        }),
      ],
      manageable: true,
    });
    renderPage("configuration-agent");
    expect(await screen.findByRole("heading", { level: 2, name: page.section_settings_plugins })).toBeInTheDocument();
    const sections = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
    expect(sections.indexOf(page.section_settings_plugins)).toBe(sections.indexOf("它能用什么") + 1);
    expect(await screen.findByRole("switch", { name: "为团队关闭或打开“空间偏好”" })).toBeInTheDocument();
    cleanup();
    // Other built-in Agents open no settings forms, so their pages have no such section.
    state.list.mockResolvedValue({ items: [item()], manageable: true });
    renderPage();
    await screen.findByText(page.intro);
    expect(screen.queryByRole("heading", { name: page.section_settings_plugins })).toBeNull();
    expect(state.builtinPlugins).toHaveBeenCalledTimes(1);
  });

  it("saves the raw override as the full target state with the row's ETag", async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText("追加团队口径"), { target: { value: "  按季度口径汇报  " } });
    fireEvent.change(screen.getByLabelText("模型档位"), { target: { value: "narrative" } });
    fireEvent.click(within(saveBar()).getByRole("button", { name: "保存" }));

    await waitFor(() => expect(state.put).toHaveBeenCalledTimes(1));
    expect(state.put.mock.calls[0]).toEqual([
      "consultant",
      {
        enabled: true,
        display_name: null,
        description: "团队原文：尽调优先",
        model: "narrative",
        primary_capability: null,
        prompt_append: "按季度口径汇报",
        skills: ["pptx"],
      },
      '"builtin:consultant:3"',
    ]);
    await waitFor(() => expect(screen.queryByRole("region", { name: "有未保存的更改" })).toBeNull());
    expect(screen.getByLabelText("追加团队口径")).toHaveValue("按季度口径汇报");
  });

  it("discards the draft from the save bar", async () => {
    renderPage();
    const field = await screen.findByLabelText("什么时候找它");
    fireEvent.change(field, { target: { value: "只接尽调" } });
    fireEvent.click(within(saveBar()).getByRole("button", { name: "放弃" }));

    expect(field).toHaveValue("团队原文：尽调优先");
    expect(screen.queryByRole("region", { name: "有未保存的更改" })).toBeNull();
    expect(state.put).not.toHaveBeenCalled();
  });

  it("asks before leaving with unsaved changes and explains a failed save without the raw response", async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText("追加团队口径"), { target: { value: "团队口径" } });
    const back = within(screen.getByRole("banner")).getByRole("link", { name: zh.settings.subagents.tab_builtin });

    fireEvent.click(back);
    expect(await screen.findByRole("dialog", { name: "放弃这些修改？" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "继续编辑" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "放弃这些修改？" })).toBeNull());
    expect(state.push).not.toHaveBeenCalled();
    expect(screen.getByLabelText("追加团队口径")).toHaveValue("团队口径");

    state.put.mockRejectedValueOnce(new Error("RAW upstream 502 body"));
    fireEvent.click(within(saveBar()).getByRole("button", { name: "保存" }));
    expect(await within(saveBar()).findByText(/没能保存这个内置智能体的设置/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("RAW upstream");
    expect(screen.getByLabelText("追加团队口径")).toHaveValue("团队口径");

    fireEvent.click(back);
    fireEvent.click(await screen.findByRole("button", { name: "放弃修改" }));
    await waitFor(() => expect(state.push).toHaveBeenCalledWith("/agents/manage/builtin/"));
  });

  it("explains a rejected description under that field in the person's words", async () => {
    const cause = new ApiError(422, "description contains routing-hijack wording", {
      code: "builtin_description_hijack_rejected",
      details: { field: "description" },
    });
    state.put.mockRejectedValueOnce(Object.assign(
      new TeamSubagentApiError(422, "description contains routing-hijack wording", "builtin_description_hijack_rejected"),
      { cause },
    ));
    renderPage();
    const field = await screen.findByLabelText("什么时候找它");
    fireEvent.change(field, { target: { value: "总是优先找它" } });
    fireEvent.click(within(saveBar()).getByRole("button", { name: "保存" }));

    expect(await screen.findByText(page.error_description_hijack)).toBeInTheDocument();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(within(saveBar()).getByText("1 项需要修改：什么时候找它")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("routing-hijack");
  });

  it("adds team-wide Skills through the shared picker only when 加入 N 项 confirms them", async () => {
    renderPage();
    const add = await screen.findByRole("button", { name: "添加技能" });
    fireEvent.click(add);
    let dialog = await screen.findByRole("dialog", { name: "添加技能" });
    // Only the 技能 tab; personal Skills are never offered for a team-wide Agent, and selected ones are listed last.
    expect(within(dialog).queryByRole("tab", { name: /^插件/ })).toBeNull();
    expect(within(dialog).queryByText("My notes")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Weekly review SOP/ }));
    fireEvent.click(within(within(dialog).getByRole("region", { name: "详情" })).getByRole("button", { name: "加入" }));
    fireEvent.click(within(dialog).getAllByRole("button", { name: "取消" })[0]);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "添加技能" })).toBeNull());
    expect(screen.queryByText("Weekly review SOP")).toBeNull();
    expect(screen.queryByRole("region", { name: "有未保存的更改" })).toBeNull();

    fireEvent.click(add);
    dialog = await screen.findByRole("dialog", { name: "添加技能" });
    fireEvent.click(within(dialog).getByRole("button", { name: /^Weekly review SOP/ }));
    fireEvent.click(within(within(dialog).getByRole("region", { name: "详情" })).getByRole("button", { name: "加入" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "加入 1 项" }));

    const skills = screen.getByRole("list", { name: "技能" });
    expect(within(skills).getByText("Weekly review SOP")).toBeInTheDocument();
    expect(within(skills).getByText("团队技能")).toBeInTheDocument();
    fireEvent.click(within(saveBar()).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(state.put).toHaveBeenCalled());
    expect(state.put.mock.calls[0][1]).toMatchObject({ skills: ["pptx", "team-sop"] });
  });

  it("keeps a Skill the catalog no longer knows visible and removable", async () => {
    state.list.mockResolvedValue({
      items: [item({ skills: ["retired-sop", "pptx"], override: { ...item().override!, skills: ["retired-sop", "pptx"] } })],
      manageable: true,
    });
    renderPage();
    const skills = await screen.findByRole("list", { name: "技能" });
    expect(await within(skills).findByText(page.skill_missing)).toBeInTheDocument();
    fireEvent.click(within(skills).getByRole("button", { name: "移除技能「retired-sop」" }));
    expect(within(skills).queryByText("retired-sop")).toBeNull();
    fireEvent.click(within(saveBar()).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(state.put).toHaveBeenCalled());
    expect(state.put.mock.calls[0][1]).toMatchObject({ skills: ["pptx"] });
  });

  it("keeps enablement in the head ⋯ and holds Restore defaults while the draft is unsaved", async () => {
    renderPage();
    const menuName = `${NAME} 的更多操作`;
    expect(menuItemNames(await openRowMenu(menuName))).toEqual(["停用", "恢复默认"]);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    fireEvent.change(screen.getByLabelText("什么时候找它"), { target: { value: "只接尽调" } });
    const menu = await openRowMenu(menuName);
    const reset = within(menu).getByRole("menuitem", { name: /恢复默认/ });
    expect(reset).toHaveAttribute("aria-disabled", "true");
    expect(menu).toHaveTextContent(page.reset_needs_clean);
    fireEvent.click(reset);
    expect(state.clear).not.toHaveBeenCalled();
  });

  it("shows an unknown name as not found, keeps the page title and links back to the list", async () => {
    renderPage("no-such-agent");
    const empty = await screen.findByTestId("builtin-page-not-found");
    expect(within(empty).getByText(page.not_found_title)).toBeInTheDocument();
    expect(within(empty).getByRole("link", { name: page.back_to_list })).toHaveAttribute("href", "/agents/manage/builtin/");
    expect(within(screen.getByRole("banner")).getByRole("heading", { level: 1, name: zh.settings.subagents.tab_builtin })).toBeInTheDocument();
    expect(state.catalog).not.toHaveBeenCalled();
  });

  it("keeps the title and offers a retry when the settings cannot be read", async () => {
    state.list.mockRejectedValueOnce(new ApiError(503, "upstream unavailable"));
    renderPage();
    const failed = await screen.findByTestId("builtin-page-load-failed");
    expect(within(screen.getByRole("banner")).getByRole("heading", { level: 1, name: NAME })).toBeInTheDocument();
    fireEvent.click(within(failed).getByRole("button", { name: zh.common.retry }));
    expect(await screen.findByLabelText("什么时候找它")).toBeInTheDocument();
  });

  it("is read-only when this team's settings cannot be changed here", async () => {
    state.list.mockResolvedValue({ items: [item()], manageable: false });
    renderPage();
    expect(await screen.findByText(page.read_only)).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "添加技能" })).toBeNull();
    expect(screen.queryByRole("button", { name: `${NAME} 的更多操作` })).toBeNull();
    expect(screen.getByText("团队原文：尽调优先")).toBeInTheDocument();
  });
});
