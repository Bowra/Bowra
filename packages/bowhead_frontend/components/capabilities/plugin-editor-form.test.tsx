import { createRef, useState } from "react";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderIntl } from "@/__tests__/intl-render";
import {
  getAgentAuthoringCatalog,
  type AgentAuthoringBuiltinPlugin,
  type AgentAuthoringCatalog,
  type AgentAuthoringTool,
  type AgentExactSkillGrant,
} from "@/lib/agents-api";
import { fetchBuiltinTools, fetchDisableImpact } from "@/lib/builtin-resources-api";
import { confirmCanvasNavigation, registerSubagentDraftNavigationGuard } from "@/lib/canvas-navigation-guard";
import { createTeamPlugin, listTeamPluginTemplates, updateTeamPlugin, type TeamPlugin, type TeamPluginTemplate } from "@/lib/team-plugins-api";
import { readApiError } from "@/lib/api-client";
import { CanvasToolbarSlotContext } from "@/components/canvas/object/toolbar";
import { NARROW_SHEET_MEDIA_QUERY } from "@/components/ui/sheet";
import { PluginEditorForm } from "./plugin-editor-form";

vi.mock("@/lib/agents-api", () => ({ getAgentAuthoringCatalog: vi.fn() }));
vi.mock("@/lib/team-plugins-api", () => ({ listTeamPluginTemplates: vi.fn(), createTeamPlugin: vi.fn(), updateTeamPlugin: vi.fn(), setTeamPluginEnabled: vi.fn() }));
vi.mock("@/lib/builtin-resources-api", () => ({ fetchBuiltinTools: vi.fn(), fetchDisableImpact: vi.fn() }));
const auth = vi.hoisted(() => ({ session: null as null | { me: { capabilities: Record<string, boolean> } } }));
vi.mock("@/lib/auth/auth-session-context", () => ({ useOptionalAuthSession: () => auth.session }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn() }) }));

const grant: AgentExactSkillGrant = { skill_ref: { kind: "builtin", id: "builtin:method", name: "method" }, permissions: ["read"], revision: `sha256:${"a".repeat(64)}`, distribution: "reference" };
const newerGrant = { ...grant, revision: `sha256:${"b".repeat(64)}` };
const plugin: TeamPlugin = { id: "tcap_original", team_id: "team_1", name: "Original Plugin", description: "Original purpose", status: "active", revision: 1, row_version: 1, content_hash: "original", tool_refs: [], skill_grants: [grant], agent_count: 1 };
const methodSkill = { name: "method", description: "Method", source_kind: "builtin", grant, allowed_audiences: ["teamwide"], linked_tools: [] };
const catalog = { tools: [], skills: [methodSkill] } as unknown as AgentAuthoringCatalog;

function teamTool(operation: string, overrides: Partial<AgentAuthoringTool> = {}): AgentAuthoringTool {
  return {
    stable_ref: `teammcp.ots_pet.${operation}`, display_name: operation, description: `${operation} description`, source_kind: "team_mcp",
    source_display_name: "Petstore", connection_id: "ots_pet", capability_classes: [], risk: "read", selectable: true, locked_reason: null,
    approval_required: false, confirmation_summary: null, ...overrides,
  };
}
function withCatalog(overrides: Partial<AgentAuthoringCatalog>) {
  vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({ ...catalog, ...overrides } as AgentAuthoringCatalog);
}
function builtinPlugin(name: string, label: string, tools: string[]): AgentAuthoringBuiltinPlugin {
  return { id: `builtin:${name}`, name, version: 1, tools, ready: true, unavailable_tools: [], selectable: true, locked_reason: null, team_disabled: false, family: "general", listing: { "zh-CN": { name: label, description: "" } }, prompt_modules: [] } as AgentAuthoringBuiltinPlugin;
}

beforeEach(() => {
  vi.mocked(getAgentAuthoringCatalog).mockResolvedValue(catalog);
  vi.mocked(listTeamPluginTemplates).mockResolvedValue({ templates: [] });
  vi.mocked(fetchBuiltinTools).mockResolvedValue([]);
  vi.mocked(fetchDisableImpact).mockResolvedValue(null);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  auth.session = null;
});

function host(overrides: Partial<TeamPlugin> = {}) {
  return { plugin: { ...plugin, ...overrides }, readOnly: false, controllerRef: createRef<{ requestClose: () => void }>(), onClose: vi.fn(), onActivate: vi.fn(), onSaved: vi.fn() };
}
function pageProps(current: TeamPlugin | null = plugin) {
  return { plugin: current, onSaved: vi.fn(), onDiscard: vi.fn(), onReload: vi.fn() };
}
const nameBox = () => screen.getByRole("textbox", { name: /^名称/ }) as HTMLInputElement;
const descriptionBox = () => screen.getByRole("textbox", { name: /^介绍/ }) as HTMLTextAreaElement;
/** Wait until the catalog arrived and the form can be edited. */
async function ready() {
  await waitFor(() => expect(getAgentAuthoringCatalog).toHaveBeenCalled());
  await screen.findByRole("toolbar", { name: "筛选工具和技能" });
  await waitFor(() => expect(nameBox().closest("fieldset")?.disabled).toBe(false));
}
const save = () => screen.getByRole("button", { name: "保存" });
async function answer(label: string) {
  const dialog = await screen.findByRole("dialog", { name: "放弃未保存的修改？" });
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: label })));
}
async function codedError(code: string, message: string, status = 422) {
  return readApiError(new Response(JSON.stringify({ detail: { code, message } }), { status, headers: { "Content-Type": "application/json" } }));
}

// —— Canvas (hosted) ——

it("names the Canvas toolbar's status action for the team, not as closing the editor", async () => {
  const slot = document.createElement("div");
  document.body.appendChild(slot);
  renderIntl(
    <CanvasToolbarSlotContext.Provider value={slot}>
      <PluginEditorForm hosted={host()} />
    </CanvasToolbarSlotContext.Provider>,
  );
  await ready();
  expect(within(slot).getByRole("button").textContent).toBe("为团队关闭");
  slot.remove();
});

it("lists groups in Canvas with the shared disclosure chevron, opening a group on request", async () => {
  withCatalog({ tools: [teamTool("list_pets")] });
  renderIntl(<PluginEditorForm hosted={host()} />);
  await ready();
  const toggle = screen.getAllByRole("button").find((button) => button.hasAttribute("aria-expanded") && button.textContent?.includes("Petstore"));
  expect(toggle?.getAttribute("aria-expanded")).toBe("false");
  expect(toggle?.querySelector(".ui-disclosure__chevron")?.getAttribute("data-open")).toBe("false");
  expect(screen.queryByRole("checkbox", { name: /list_pets/ })).toBeNull();
  fireEvent.click(toggle!);
  expect(toggle?.getAttribute("aria-expanded")).toBe("true");
  expect(toggle?.querySelector(".ui-disclosure__chevron")?.getAttribute("data-open")).toBe("true");
  expect(screen.getByRole("checkbox", { name: /list_pets/ })).toBeTruthy();
});

it("preserves captured Skill grants and advances only the acknowledged Plugin baseline", async () => {
  const hosted = host();
  const saved = { ...plugin, name: "Updated Plugin", row_version: 2, revision: 2 };
  vi.mocked(updateTeamPlugin).mockResolvedValueOnce(saved).mockRejectedValueOnce(new Error("Conflict"));
  renderIntl(<PluginEditorForm hosted={hosted} />);
  await ready();
  fireEvent.change(nameBox(), { target: { value: saved.name } });
  fireEvent.click(save());
  await waitFor(() => expect(hosted.onSaved).toHaveBeenCalledWith(saved));
  expect(updateTeamPlugin).toHaveBeenNthCalledWith(1, plugin.id, 1, { name: saved.name, description: plugin.description, tool_refs: [], skill_grants: [grant] });
  fireEvent.change(descriptionBox(), { target: { value: "Retain on conflict" } });
  fireEvent.click(save());
  await screen.findByTestId("plugin-editor-failure");
  expect(updateTeamPlugin).toHaveBeenNthCalledWith(2, plugin.id, 2, expect.objectContaining({ description: "Retain on conflict", skill_grants: [grant] }));
  expect(descriptionBox().value).toBe("Retain on conflict");
  expect(hosted.onClose).not.toHaveBeenCalled();
});

it("keeps current input and prevents a pending discard from approving newer edits", async () => {
  const hosted = host();
  let replace!: (value: typeof hosted) => void;
  function Workbench() {
    const [current, setCurrent] = useState(hosted);
    replace = setCurrent;
    return <PluginEditorForm hosted={current} />;
  }
  renderIntl(<Workbench />);
  await ready();
  fireEvent.change(nameBox(), { target: { value: "Local draft" } });
  act(() => replace({ ...hosted, plugin: { ...plugin, name: "New server label", revision: 3 } }));
  expect(nameBox().value).toBe("Local draft");
  const input = nameBox();
  act(() => hosted.controllerRef.current?.requestClose());
  fireEvent.change(input, { target: { value: "Newer local draft" } });
  await answer("放弃修改");
  expect(hosted.onClose).not.toHaveBeenCalled();
  expect(nameBox().value).toBe("Newer local draft");
});

it("does not discard a Plugin buffer when another Canvas editor cancels navigation", async () => {
  const hosted = host();
  renderIntl(<PluginEditorForm hosted={hosted} />);
  await ready();
  fireEvent.change(nameBox(), { target: { value: "Keep original input" } });
  const unregister = registerSubagentDraftNavigationGuard({ hasUnsaved: () => true, confirmLeave: async () => false });
  try {
    let departure!: Promise<boolean>;
    act(() => {
      departure = confirmCanvasNavigation();
    });
    await answer("放弃修改");
    expect(await departure).toBe(false);
    expect(nameBox().value).toBe("Keep original input");
    expect(hosted.onClose).not.toHaveBeenCalled();
  } finally {
    unregister();
  }
});

it("blocks close and editing during a save and ignores a disposed completion", async () => {
  const hosted = host();
  let finish!: (value: TeamPlugin) => void;
  vi.mocked(updateTeamPlugin).mockReturnValue(new Promise((resolve) => (finish = resolve)));
  const view = renderIntl(<PluginEditorForm hosted={hosted} />);
  await ready();
  fireEvent.change(nameBox(), { target: { value: "Pending save" } });
  fireEvent.click(save());
  expect(nameBox().closest("fieldset")?.disabled).toBe(true);
  await act(async () => hosted.controllerRef.current?.requestClose());
  expect(hosted.onClose).not.toHaveBeenCalled();
  view.unmount();
  await act(async () => finish({ ...plugin, name: "Pending save", row_version: 2, revision: 2 }));
  expect(hosted.onSaved).not.toHaveBeenCalled();
  expect(hosted.controllerRef.current).toBeNull();
});

it("shows the contents but cannot save once write access becomes read only", async () => {
  const hosted = host();
  let replace!: (value: typeof hosted) => void;
  function Workbench() {
    const [current, setCurrent] = useState(hosted);
    replace = setCurrent;
    return <PluginEditorForm hosted={current} />;
  }
  renderIntl(<Workbench />);
  await ready();
  fireEvent.change(nameBox(), { target: { value: "Retained text" } });
  act(() => replace({ ...hosted, readOnly: true }));
  expect(nameBox().closest("fieldset")?.disabled).toBe(true);
  expect(nameBox().value).toBe("Retained text");
  fireEvent.submit(nameBox().closest("form")!);
  expect(updateTeamPlugin).not.toHaveBeenCalled();
});

it("reads a Plugin's contents by readable name without the authoring catalog", async () => {
  vi.mocked(getAgentAuthoringCatalog).mockRejectedValue(new Error("Authoring is unavailable"));
  renderIntl(<PluginEditorForm hosted={{ ...host({ tool_refs: ["teammcp.ots_pet.getPetById"] }), readOnly: true }} />);
  expect(screen.getByRole("heading", { name: "团队工具" })).toBeTruthy();
  expect(screen.getByText("getPetById")).toBeTruthy();
  expect(screen.queryByText("teammcp.ots_pet.getPetById")).toBeNull();
  expect(screen.getByText("method")).toBeTruthy();
  expect(nameBox().value).toBe(plugin.name);
  await act(async () => {});
  expect(getAgentAuthoringCatalog).not.toHaveBeenCalled();
  expect(fetchBuiltinTools).not.toHaveBeenCalled();
  expect(screen.queryByTestId("plugin-editor-failure")).toBeNull();
});

it("shows the server's copy for a coded save failure and a generic message otherwise", async () => {
  const copy = "所选的部分 Skill 不是可用的已审核团队 Skill。";
  vi.mocked(updateTeamPlugin).mockRejectedValueOnce(await codedError("capability_store_busy", copy, 503)).mockRejectedValueOnce(new Error("Failed to fetch"));
  renderIntl(<PluginEditorForm hosted={host()} />);
  await ready();
  fireEvent.change(nameBox(), { target: { value: "Renamed" } });
  fireEvent.click(save());
  expect((await screen.findByTestId("plugin-editor-failure")).textContent).toContain(copy);
  fireEvent.click(save());
  await waitFor(() => expect(updateTeamPlugin).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByTestId("plugin-editor-failure").textContent).not.toContain(copy));
  expect(screen.getByTestId("plugin-editor-failure").textContent).not.toContain("Failed to fetch");
});

it("offers no templates in Canvas", async () => {
  vi.mocked(listTeamPluginTemplates).mockResolvedValue({ templates: [] });
  renderIntl(<PluginEditorForm hosted={host()} />);
  await ready();
  expect(screen.queryByRole("combobox", { name: "从模板开始" })).toBeNull();
  expect(listTeamPluginTemplates).not.toHaveBeenCalled();
});

// —— Tables and groups ——

it("groups Team Tools by connection with counts, locked reasons and locked rows last", async () => {
  withCatalog({ tools: [teamTool("getPetById"), teamTool("addPet", { risk: "external_write", selectable: false, locked_reason: "approval_executor_unavailable" })] });
  renderIntl(<PluginEditorForm {...pageProps({ ...plugin, tool_refs: ["teammcp.ots_pet.getPetById"] })} />);
  await ready();

  const petstore = screen.getByRole("rowgroup", { name: "Petstore" });
  const toggle = within(petstore).getByRole("button", { name: "Petstore" });
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(within(petstore).getByText("团队连接")).toBeTruthy();
  expect(within(petstore).getByText("已选 1/2")).toBeTruthy();
  expect(screen.queryByText("teammcp.ots_pet.getPetById")).toBeNull();
  const locked = within(petstore).getByRole("checkbox", { name: /^选择 addPet / }) as HTMLInputElement;
  expect(locked.disabled).toBe(true);
  expect(within(petstore).getByText("当前部署无法确认这类写操作，暂不能添加到智能体。")).toBeTruthy();
  const order = within(petstore).getAllByRole("checkbox").map((box) => box.getAttribute("aria-label"));
  expect(order[0]).toBe("选择 getPetById");
  expect(order[1]).toMatch(/^选择 addPet/);

  // A group without a selection starts closed; the toggle opens it.
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(within(petstore).queryByRole("checkbox")).toBeNull();
});

it("groups built-in Tools by the general built-in Plugins and says what the Tools page has besides", async () => {
  withCatalog({
    tools: [teamTool("lookup"), { ...teamTool("x"), stable_ref: "web_search", source_kind: "native", connection_id: null, source_display_name: null }],
    plugins: { builtin: [builtinPlugin("web-research", "网页研究", ["web_search", "web_map"])], team: [] },
    team_disabled_tools: ["web_map"],
  } as Partial<AgentAuthoringCatalog>);
  vi.mocked(fetchBuiltinTools).mockResolvedValue([
    { name: "web_search", risk: "read", enabled: true, readiness: { state: "ready", reason: null }, agent_selectable: true },
    { name: "web_map", risk: "read", enabled: false, readiness: { state: "ready", reason: null }, agent_selectable: true },
  ] as Awaited<ReturnType<typeof fetchBuiltinTools>>);
  renderIntl(<PluginEditorForm {...pageProps()} />);
  await ready();
  const research = screen.getByRole("rowgroup", { name: "网页研究" });
  expect(within(research).getByText("内置插件")).toBeTruthy();
  expect(within(research).getByText("已选 0/1")).toBeTruthy();
  await waitFor(() => expect(within(research).getByText("团队已关闭 1 个，不能新选")).toBeTruthy());
  // Team connections come before built-in groups.
  const groups = screen.getAllByRole("rowgroup").map((group) => group.getAttribute("aria-label")).filter(Boolean);
  expect(groups.indexOf("Petstore")).toBeLessThan(groups.indexOf("网页研究"));
});

it("selects a whole group, searches, filters to selected only and hides group actions while filtering", async () => {
  withCatalog({ tools: [teamTool("getPetById"), teamTool("addPet")] });
  renderIntl(<PluginEditorForm {...pageProps()} />);
  await ready();
  const petstore = screen.getByRole("rowgroup", { name: "Petstore" });
  fireEvent.click(within(petstore).getByRole("button", { name: "Petstore" }));
  fireEvent.click(within(petstore).getByRole("button", { name: "全选" }));
  expect(within(petstore).getByText("已选 2/2")).toBeTruthy();
  expect(screen.getByText("已选 3")).toBeTruthy();

  const search = screen.getByRole("searchbox", { name: "搜索工具和技能" });
  fireEvent.change(search, { target: { value: "addpet" } });
  expect(screen.getByRole("checkbox", { name: "选择 addPet" })).toBeTruthy();
  expect(screen.queryByRole("checkbox", { name: "选择 getPetById" })).toBeNull();
  expect(screen.queryByRole("button", { name: "全不选" })).toBeNull();
  // Skills hide too when nothing in them matches.
  expect(within(screen.getByRole("region", { name: "可选的技能" })).getByRole("status").textContent).toBe("没有匹配「addpet」的工具或技能。");

  fireEvent.change(search, { target: { value: "" } });
  fireEvent.click(within(petstore).getByRole("checkbox", { name: "选择 addPet" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "只看已选" }));
  expect(screen.getByRole("checkbox", { name: "选择 getPetById" })).toBeTruthy();
  expect(screen.queryByRole("checkbox", { name: "选择 addPet" })).toBeNull();

  fireEvent.click(screen.getByRole("radio", { name: "技能" }));
  expect(screen.queryByRole("region", { name: "可选的工具" })).toBeNull();
  expect(screen.getByRole("region", { name: "可选的技能" })).toBeTruthy();
});

it("lists a kept Tool the catalog no longer offers with why it stays, so it can be removed", async () => {
  withCatalog({ tools: [], team_disabled_tools: ["web_search"] });
  renderIntl(<PluginEditorForm {...pageProps({ ...plugin, tool_refs: ["web_search", "teammcp.ots_gone.removedOp"] })} />);
  await ready();
  const kept = screen.getAllByRole("rowgroup", { name: "已选但不能再选" })[0];
  expect(within(kept).getByText("2 项")).toBeTruthy();
  expect(within(kept).getByText(/^团队已关闭这个工具，不能新加；已经选了它的保持不变，运行时不会使用。/)).toBeTruthy();
  expect(within(kept).getByText("已不可用")).toBeTruthy();
  const gone = within(kept).getByRole("checkbox", { name: /^选择 teammcp\.ots_gone\.removedOp/ }) as HTMLInputElement;
  expect(gone.checked && !gone.disabled).toBe(true);
  fireEvent.click(gone);
  expect(within(screen.getByTestId("plugin-editor-panel")).queryByText("teammcp.ots_gone.removedOp")).toBeNull();
});

// —— Panel and checks ——

it("lists the selection in the panel with groups and New badges and removes from there", async () => {
  withCatalog({ tools: [teamTool("getPetById")] });
  renderIntl(<PluginEditorForm {...pageProps()} />);
  await ready();
  fireEvent.click(within(screen.getByRole("rowgroup", { name: "Petstore" })).getByRole("button", { name: "Petstore" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 getPetById" }));
  const panel = screen.getByTestId("plugin-editor-panel");
  expect(within(panel).getByText("已选 2")).toBeTruthy();
  expect(within(panel).getByText("1 个工具 · 1 个技能")).toBeTruthy();
  const row = within(panel).getByText("getPetById").closest("li")!;
  expect(within(row).getByText("新加")).toBeTruthy();
  expect(within(row).getByText("Petstore")).toBeTruthy();
  fireEvent.click(within(panel).getByRole("button", { name: "移除 getPetById" }));
  expect((screen.getByRole("checkbox", { name: "选择 getPetById" }) as HTMLInputElement).checked).toBe(false);
  fireEvent.click(within(panel).getByRole("button", { name: "移除 method" }));
  expect(within(panel).getByText("还没选。在表格里勾选工具和技能。")).toBeTruthy();
});

it("folds the panel into one 已选 row on a phone, with its counts in the row's meta slot", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === NARROW_SHEET_MEDIA_QUERY, media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false }));
  try {
    renderIntl(<PluginEditorForm {...pageProps()} />);
    await ready();
    const summary = screen.getByTestId("plugin-editor-panel").querySelector(".ui-disclosure__summary")!;
    expect(summary.querySelector(".ui-disclosure__label")?.textContent).toBe("已选 1");
    expect(summary.querySelector(".ui-disclosure__meta")?.textContent).toBe("0 个工具 · 1 个技能");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("says before saving who is affected, what changes and which Tools ask for approval", async () => {
  withCatalog({ tools: [teamTool("addPet", { risk: "external_write", approval_required: true })] });
  vi.mocked(fetchDisableImpact).mockResolvedValue({ kind: "team_plugin", id: plugin.id, system_agents: [], team_agents: [{ id: "sub_a", name: "a", display_name: "A" }, { id: "sub_b", name: "b", display_name: "B" }], scheduled_tasks: [] });
  renderIntl(<PluginEditorForm {...pageProps()} />);
  await ready();
  expect(screen.queryByTestId("plugin-editor-checks")).toBeNull();
  fireEvent.click(within(screen.getByRole("rowgroup", { name: "Petstore" })).getByRole("button", { name: "Petstore" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 addPet" }));
  const checks = await screen.findByTestId("plugin-editor-checks");
  await waitFor(() => expect(within(checks).getByText("保存后，选了它的 2 个智能体从下一次运行开始用新内容。")).toBeTruthy());
  expect(within(checks).getByText(/^相比当前版本（第 1 版）：/)).toBeTruthy();
  expect(within(checks).getByText("「addPet」每次调用前都要有人确认。")).toBeTruthy();
});

it("says a turned-off Plugin's save affects no Agent", async () => {
  vi.mocked(fetchDisableImpact).mockResolvedValue(null);
  renderIntl(<PluginEditorForm {...pageProps({ ...plugin, status: "disabled" })} />);
  await ready();
  fireEvent.change(descriptionBox(), { target: { value: "Edited" } });
  expect(within(await screen.findByTestId("plugin-editor-checks")).getByText("插件现在是关闭的，保存不影响任何智能体。打开后，选了它的智能体从下一次运行开始用新内容。")).toBeTruthy();
});

it("offers saving a newer Skill version on its own without asking before leaving", async () => {
  withCatalog({ skills: [{ ...methodSkill, grant: newerGrant, display_name_zh: "方法说明" }] } as unknown as Partial<AgentAuthoringCatalog>);
  const props = pageProps();
  vi.mocked(updateTeamPlugin).mockResolvedValue({ ...plugin, skill_grants: [newerGrant], row_version: 2, revision: 2 });
  renderIntl(<PluginEditorForm {...props} />);
  await ready();
  expect(screen.getByText("技能有新版本，保存后改用新版本。")).toBeTruthy();
  expect(within(screen.getByTestId("plugin-editor-checks")).getByText("「方法说明」有新版本，保存后会使用新版本。")).toBeTruthy();
  expect(screen.getByText("有新版本")).toBeTruthy();
  fireEvent.click(save());
  // The server pins each Skill to its latest approved revision on save (agent-skill-gates D2).
  await waitFor(() => expect(updateTeamPlugin).toHaveBeenCalledWith(plugin.id, 1, expect.objectContaining({ name: plugin.name, skill_grants: [grant] })));
  await waitFor(() => expect(props.onSaved).toHaveBeenCalled());
});

// —— Page saving ——

it("names a missing name and an empty selection when Save is clicked", async () => {
  renderIntl(<PluginEditorForm {...pageProps(null)} />);
  await ready();
  fireEvent.change(descriptionBox(), { target: { value: "Only a description" } });
  fireEvent.click(save());
  expect(createTeamPlugin).not.toHaveBeenCalled();
  expect(await screen.findByText("请填写「名称」。")).toBeTruthy();
  expect(screen.getByText("至少选一个工具或技能。")).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(nameBox()));
});

it("creates a Plugin and hands it to the page once the form matches what was saved", async () => {
  const props = pageProps(null);
  const created = { ...plugin, id: "tcap_new", name: "Store desk" };
  vi.mocked(createTeamPlugin).mockResolvedValue(created);
  renderIntl(<PluginEditorForm {...props} />);
  await ready();
  fireEvent.change(nameBox(), { target: { value: " Store desk " } });
  const skillsTable = screen.getByRole("region", { name: "可选的技能" });
  fireEvent.click(within(skillsTable).getAllByRole("button", { expanded: false })[0]);
  fireEvent.click(within(skillsTable).getByRole("checkbox", { name: "选择 method" }));
  fireEvent.click(save());
  await waitFor(() => expect(createTeamPlugin).toHaveBeenCalledWith({ name: "Store desk", description: "", tool_refs: [], skill_grants: [grant] }));
  await waitFor(() => expect(props.onSaved).toHaveBeenCalledWith(created));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("discards without asking and returns through the page", async () => {
  const props = pageProps();
  renderIntl(<PluginEditorForm {...props} />);
  await ready();
  fireEvent.change(nameBox(), { target: { value: "Changed" } });
  fireEvent.click(screen.getByRole("button", { name: "放弃" }));
  await waitFor(() => expect(props.onDiscard).toHaveBeenCalled());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(nameBox().value).toBe(plugin.name);
});

it("puts a name conflict on the name field", async () => {
  const copy = "团队里已经有同名插件。";
  vi.mocked(updateTeamPlugin).mockRejectedValue(await codedError("capability_name_conflict", copy, 409));
  renderIntl(<PluginEditorForm {...pageProps()} />);
  await ready();
  fireEvent.change(nameBox(), { target: { value: "Taken" } });
  fireEvent.click(save());
  await waitFor(() => expect(nameBox().getAttribute("aria-invalid")).toBe("true"));
  expect(screen.getAllByText(copy).length).toBeGreaterThan(0);
});

it("names every refused item after a refused save, from a fresh catalog", async () => {
  withCatalog({ tools: [teamTool("getPetById")] });
  renderIntl(<PluginEditorForm {...pageProps()} />);
  await ready();
  fireEvent.click(within(screen.getByRole("rowgroup", { name: "Petstore" })).getByRole("button", { name: "Petstore" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 getPetById" }));
  // Meanwhile the team turned the operation off and the Skill went away.
  vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({ ...catalog, tools: [teamTool("getPetById", { selectable: false, locked_reason: "team_disabled" })], skills: [] } as unknown as AgentAuthoringCatalog);
  vi.mocked(updateTeamPlugin).mockRejectedValue(await codedError("capability_tool_unavailable", "server copy"));
  fireEvent.click(save());
  const failure = await screen.findByTestId("plugin-editor-failure");
  await waitFor(() => expect(failure.textContent).toBe("这些内容不能再选：「getPetById」、「method」。从已选里移除后再保存。"));
  const panel = screen.getByTestId("plugin-editor-panel");
  expect(within(within(panel).getByText("getPetById").closest("li")!).getByText("已无法使用，保存前请移除")).toBeTruthy();
});

it("shows a built-in Tool refusal with its own copy instead of the generic message", async () => {
  const copy = "团队已关闭这个工具。";
  vi.mocked(updateTeamPlugin).mockRejectedValue(await codedError("tool_disabled_by_team", copy));
  vi.mocked(getAgentAuthoringCatalog).mockResolvedValueOnce(catalog).mockRejectedValueOnce(new Error("offline"));
  renderIntl(<PluginEditorForm {...pageProps()} />);
  await ready();
  fireEvent.change(nameBox(), { target: { value: "Renamed" } });
  fireEvent.click(save());
  await waitFor(() => expect(screen.getByTestId("plugin-editor-failure").textContent).toBe(copy));
});

it("offers loading the latest version after a version conflict", async () => {
  const props = pageProps();
  const latest = { ...plugin, name: "Someone else's name", row_version: 5, revision: 4 };
  props.onReload.mockResolvedValue(latest);
  vi.mocked(updateTeamPlugin).mockRejectedValue(await codedError("capability_version_conflict", "已被别人修改。", 409));
  renderIntl(<PluginEditorForm {...props} />);
  await ready();
  fireEvent.change(nameBox(), { target: { value: "Mine" } });
  fireEvent.click(save());
  fireEvent.click(await screen.findByRole("button", { name: "载入最新版本" }));
  const dialog = await screen.findByRole("dialog", { name: "放弃你的修改并载入最新版本？" });
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "放弃并载入" })));
  await waitFor(() => expect(nameBox().value).toBe(latest.name));
  expect(screen.queryByTestId("plugin-editor-failure")).toBeNull();
});

it("says when the catalog could not load and retries inside the form", async () => {
  vi.mocked(getAgentAuthoringCatalog).mockRejectedValueOnce(new Error("offline"));
  renderIntl(<PluginEditorForm {...pageProps()} />);
  const retry = await screen.findByRole("button", { name: "重试" });
  expect(screen.getByText(/可选的工具和技能暂时无法加载。/)).toBeTruthy();
  fireEvent.click(retry);
  await ready();
  expect(getAgentAuthoringCatalog).toHaveBeenCalledTimes(2);
});

// —— Templates ——

const shopTemplate: TeamPluginTemplate = {
  id: "shopify_analysis:ibt_1", kind: "shopify_analysis", connection_id: "ibt_1", connection_name: "Demo",
  tool_refs: ["teammcp.ibt_1.shopify_shop_context"], skill_grants: [newerGrant],
};
const shopContext = teamTool("shopify_shop_context", { stable_ref: "teammcp.ibt_1.shopify_shop_context", source_display_name: "Shopify - Demo", connection_id: "ibt_1" });

it("fills a new Plugin from a template, asks before replacing edits and saves through the ordinary create", async () => {
  withCatalog({ tools: [shopContext] });
  vi.mocked(listTeamPluginTemplates).mockResolvedValue({ templates: [shopTemplate] });
  vi.mocked(createTeamPlugin).mockResolvedValue({ ...plugin, id: "tcap_new" });
  renderIntl(<PluginEditorForm {...pageProps(null)} />);
  await ready();
  const choice = await screen.findByRole("combobox", { name: "从模板开始" });
  expect(within(choice).getByRole("option", { name: "Shopify 经营分析 · Demo" })).toBeTruthy();

  fireEvent.change(choice, { target: { value: shopTemplate.id } });
  await waitFor(() => expect(nameBox().value).toBe("Shopify 经营分析 - Demo"));
  expect(descriptionBox().value).toBe("只读分析该店铺的订单、商品、库存和店铺内容。");
  expect(screen.getByRole("rowgroup", { name: "Shopify - Demo" }).querySelector("[aria-expanded]")?.getAttribute("aria-expanded")).toBe("true");

  fireEvent.change(nameBox(), { target: { value: "Store desk" } });
  fireEvent.change(choice, { target: { value: "" } });
  const dialog = await screen.findByRole("dialog", { name: "替换已填写的内容？" });
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "取消" })));
  expect(nameBox().value).toBe("Store desk");

  fireEvent.click(save());
  await waitFor(() =>
    expect(createTeamPlugin).toHaveBeenCalledWith({ name: "Store desk", description: "只读分析该店铺的订单、商品、库存和店铺内容。", tool_refs: shopTemplate.tool_refs, skill_grants: [newerGrant] }),
  );
});

it("shows the Notion setup link when the team lacks a reviewed source", async () => {
  vi.mocked(listTeamPluginTemplates).mockResolvedValue({ templates: [], notion_setup_required: true });
  renderIntl(<PluginEditorForm {...pageProps(null)} />);
  expect((await screen.findByRole("link", { name: "打开团队连接" })).getAttribute("href")).toBe("/connections/team/");
});

it("says when templates could not load and retries without blocking a blank Plugin", async () => {
  vi.mocked(listTeamPluginTemplates).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ templates: [shopTemplate] });
  withCatalog({ tools: [shopContext] });
  renderIntl(<PluginEditorForm {...pageProps(null)} />);
  const status = await screen.findByText(/模板暂时无法加载。/);
  expect(nameBox()).toBeTruthy();
  fireEvent.click(within(status).getByRole("button", { name: "重试" }));
  expect(await screen.findByRole("combobox", { name: "从模板开始" })).toBeTruthy();
  expect(listTeamPluginTemplates).toHaveBeenCalledTimes(2);
});

it("links an uncategorized Team Tool to the connections page only when categories can be confirmed", async () => {
  withCatalog({ tools: [teamTool("lookup", { risk: "unknown", selectable: false, locked_reason: "risk_metadata_unknown" })] });
  const view = renderIntl(<PluginEditorForm {...pageProps()} />);
  await ready();
  fireEvent.click(within(screen.getByRole("rowgroup", { name: "Petstore" })).getByRole("button", { name: "Petstore" }));
  expect(screen.getAllByText(/风险类别未确认/).length).toBeGreaterThan(0);
  expect(screen.queryByRole("link", { name: "去工具设置确认类别" })).toBeNull();
  view.unmount();

  auth.session = { me: { capabilities: { team_tool_confirmations: true } } };
  renderIntl(<PluginEditorForm {...pageProps()} />);
  await ready();
  fireEvent.click(within(screen.getByRole("rowgroup", { name: "Petstore" })).getByRole("button", { name: "Petstore" }));
  expect(screen.getByRole("link", { name: "去工具设置确认类别" }).getAttribute("href")).toBe("/connections/team/");
});
