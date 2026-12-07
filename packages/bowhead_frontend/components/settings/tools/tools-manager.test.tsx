import { PRODUCT_NAME } from "@/lib/product-identity";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { catalogText, expectRefreshedGlyph } from "@/__tests__/catalog-glyph";
import { renderIntl } from "@/__tests__/intl-render";
import { chooseRowAction, expectConfirmGate, menuItemNames, openRowMenu } from "@/__tests__/row-actions";
import {
  deleteSource,
  listSources,
  listSourceTools,
  patchSource,
  previewSourceImpact,
  type ResourceChangeImpact,
  TeamToolApiError,
  type TeamToolSourcePublic,
  validateSource,
} from "@/lib/team-tool-sources-api";
import { configureTavily, createDatarcTool, listBuiltinTools, refreshDatarcScope, updateDatarcTool, type TeamBuiltinTool } from "@/lib/team-builtin-tools-api";
import { applyToolSourceRefresh, previewToolSourceRefresh } from "@/lib/team-tool-source-refresh-api";

import { SettingsHeaderHost } from "@/components/settings/settings-shell";
import { ToolsManager, ToolsSettingsHeader, landingKind } from "./tools-manager";

// The team data source list has its own tests; here it only reports one data source and shows add requests.
vi.mock("@/components/settings/datarc-connections", async () => {
  const React = await import("react");
  return {
    SettingsDatarcConnections: ({ addRequest = 0, onCount }: { addRequest?: number; onCount?: (count: number) => void }) => {
      React.useEffect(() => onCount?.(1), [onCount]);
      return <p data-testid="team-data-source">{`team data source · add ${addRequest}`}</p>;
    },
  };
});
vi.mock("@/lib/team-tool-sources-api", () => ({
  authorizeSource: vi.fn(),
  deleteSource: vi.fn(),
  getSourceUsage: vi.fn(),
  listSources: vi.fn(),
  listSourceTools: vi.fn(),
  patchSource: vi.fn(),
  previewSourceImpact: vi.fn(),
  validateSource: vi.fn(),
  TeamToolApiError: class TeamToolApiError extends Error {
    constructor(public status: number, message: string) {
      super(message);
    }
  },
}));
vi.mock("@/lib/team-builtin-tools-api", () => ({
  configureTavily: vi.fn(),
  createDatarcTool: vi.fn(),
  deleteDatarcTool: vi.fn(),
  listBuiltinTools: vi.fn().mockResolvedValue([]),
  refreshDatarcScope: vi.fn(),
  setDatarcEnabled: vi.fn(),
  setTavilyEnabled: vi.fn(),
  updateDatarcTool: vi.fn(),
}));
vi.mock("@/lib/team-tool-source-refresh-api", () => ({
  applyToolSourceRefresh: vi.fn(),
  previewToolSourceRefresh: vi.fn(),
}));
vi.mock("@/lib/use-connector-presets", () => ({
  useConnectorPresets: () => [],
}));
vi.mock("@/lib/use-app-router", () => ({
  useAppRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/components/canvas/sections/create-tool-card", () => ({
  CreateToolCard: ({ onClose }: { onClose: () => void }) => (
    <div>
      <button type="button" onClick={onClose}>关闭添加连接</button>
      <input aria-label="测试字段" />
    </div>
  ),
}));

const SOURCE: TeamToolSourcePublic = {
  id: "source_1",
  team_id: "team_1",
  name: "CRM",
  base_url: "https://api.example.com",
  kind: "openapi",
  selected_op_ids: ["listCustomers", "uploadFile"],
  auth_type: "none",
  has_auth: false,
  visibility: "team_wide",
  status: "enabled",
  tools_count: 2,
  op_count: 2,
  impact_guard_enabled: true,
  created_at: "2026-09-01T00:00:00Z",
  updated_at: "2026-09-05T00:00:00Z",
};

const IMPACT: ResourceChangeImpact = {
  kind: "resource_change_impact",
  schema_version: 1,
  action: "patch",
  blocking: false,
  summary: {
    current_agent_count: 2,
    running_task_count: 1,
    draft_agent_count: 0,
    historical_agent_count: 0,
    scheduled_binding_count: 1,
    restricted_count: 0,
    completeness: "complete",
    reason_codes: [],
  },
  new_admission: "blocked_for_affected_agents",
  running_execution: "future_dispatch_blocked",
  already_sent_effect: "not_reversible",
  required_follow_up: [{ kind: "schedule_reconfirm", job_id: "job_1" }],
  impact_token: "impact-token",
  expires_in_seconds: 300,
  command: { action: "patch", proposed_change: { status: "disabled" } },
  reason_codes: [],
};



/** The manager under the 团队连接 head, where its 添加连接 action goes (`/connections/team/`). */
function ManagerInHead() {
  return (
    <SettingsHeaderHost header={<ToolsSettingsHeader title="连接" />}>
      <ToolsManager />
    </SettingsHeaderHost>
  );
}

/** Opens 添加连接 in the head and picks one kind from the chooser. */
function chooseConnectionKind(name: RegExp | string) {
  fireEvent.click(screen.getByRole("button", { name: "＋ 添加连接" }));
  fireEvent.click(screen.getByRole("button", { name }));
}

describe("ToolsManager interaction boundaries", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/team/settings/tools/");
    vi.mocked(listBuiltinTools).mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  async function renderLoadedTools() {
    vi.mocked(listSources).mockResolvedValue([{ ...SOURCE }]);
    vi.mocked(patchSource).mockResolvedValue({ ...SOURCE, status: "disabled" });
    vi.mocked(previewSourceImpact).mockResolvedValue(IMPACT);
    renderIntl(<ManagerInHead />);
    expect(await screen.findByText("CRM")).toBeTruthy();
  }

  it("reveals operation matches without forcing the full source open", async () => {
    await renderLoadedTools();

    fireEvent.change(screen.getByRole("searchbox", { name: "按名称或工具过滤…" }), {
      target: { value: "upload" },
    });

    expect(screen.getByText("命中 1 个工具")).toBeTruthy();
    expect(screen.getByText("uploadFile")).toBeTruthy();
    expect(screen.queryByText("listCustomers")).toBeNull();

    const expand = screen.getByRole("button", { name: "展开工具清单" });
    expect(expand.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(expand);
    expect(screen.getByRole("button", { name: "收起工具清单" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("listCustomers")).toBeTruthy();
  });

  it("describes selected operations as imported rather than claiming they are executable", async () => {
    await renderLoadedTools();

    expect(screen.getByText("已导入 2 个工具")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "展开工具清单" }));
    expect(screen.getByText("已导入的操作 · 2")).toBeTruthy();
  });

  it("traps new-source focus and returns it to the head's 添加连接 on Escape", async () => {
    await renderLoadedTools();
    const trigger = screen.getByRole("button", { name: "＋ 添加连接" });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: /MCP 服务/ }));

    const dialog = screen.getByRole("dialog", { name: "添加连接" });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    // jsdom lacks inert; floating-ui falls back to aria-hidden + data-floating-ui-inert.
    await waitFor(() => expect(trigger.closest("[data-floating-ui-inert]")).not.toBeNull());

    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "添加连接" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("selects a built-in third-party tool before showing its configuration", async () => {
    await renderLoadedTools();

    fireEvent.click(screen.getByRole("button", { name: "＋ 添加连接" }));
    expect(await screen.findByRole("dialog", { name: "添加连接" })).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索工具…" }), { target: { value: "missing" } });
    expect(screen.getByText("没有匹配的连接类型。")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索工具…" }), { target: { value: "tav" } });

    fireEvent.click(screen.getByRole("button", { name: /Tavily/ }));
    expect(await screen.findByRole("dialog", { name: "接入 Tavily" })).toBeTruthy();
    expect(screen.getByLabelText("Tavily API Key")).toBeTruthy();
  });

  it("offers Datarc with name, endpoint, and connection key fields", async () => {
    await renderLoadedTools();

    fireEvent.click(screen.getByRole("button", { name: "＋ 添加连接" }));
    fireEvent.click(screen.getByRole("button", { name: /^北极九章工具连接/ }));

    expect(await screen.findByRole("dialog", { name: "接入北极九章" })).toBeTruthy();
    expect(screen.getByLabelText("配置名称")).toBeTruthy();
    expect(screen.getByLabelText("接入地址")).toBeTruthy();
    expect(screen.getByLabelText("连接密钥")).toBeTruthy();
  });

  it("shows 北极九章 as one family, the team data source and the Tool connections, each added from 添加连接", async () => {
    await renderLoadedTools();
    const family = screen.getByTestId("datarc-family");
    expect(within(family).getByText("团队数据源")).toBeTruthy();
    expect(family.textContent).toContain("对话和定时任务查数用 · 每个团队一个");
    expect(within(family).getByText("北极九章工具连接")).toBeTruthy();
    expect(family.textContent).toContain("选进智能体 · 可以有多个");
    expect(within(family).getByText("还没有北极九章工具连接。")).toBeTruthy();
    expect(within(family).getByTestId("team-data-source").textContent).toBe("team data source · add 0");

    fireEvent.click(screen.getByRole("button", { name: "＋ 添加连接" }));
    fireEvent.click(screen.getByRole("button", { name: /^北极九章团队数据源/ }));
    expect(within(family).getByTestId("team-data-source").textContent).toBe("team data source · add 1");
    expect(screen.queryByRole("dialog", { name: "接入北极九章" })).toBeNull();
  });

  it("shows separate Power BI connections with the existing Power BI mark", async () => {
    vi.mocked(listSources).mockResolvedValue([]);
    const base: TeamBuiltinTool = {
      id: "pbi_one", provider: "powerbi", name: "财务", display_name: "Power BI - 财务",
      endpoint: "", key_hint: "1234", status: "enabled", configured: true,
      created_at: "t", updated_at: "t", scope_state: "unknown", scope: {}, scope_checked_at: null,
      supported_tools: ["pbi_execute_dax"], workspace_id: "workspace_1", dataset_id: "dataset_1",
    };
    vi.mocked(listBuiltinTools).mockResolvedValue([base, { ...base, id: "pbi_two", name: "销售", display_name: "Power BI - 销售" }]);
    renderIntl(<ManagerInHead />);
    const first = await screen.findByText("Power BI - 财务");
    expect(screen.getByText("Power BI - 销售")).toBeTruthy();
    expect(first.closest(".legacy-tools-pbi-row")?.querySelector("span[aria-hidden='true']")?.getAttribute("style")).toContain("rgb(242, 200, 17)");
    fireEvent.click(screen.getByRole("button", { name: "＋ 添加连接" }));
    expect(screen.getByRole("button", { name: /Power BI/ })).toBeTruthy();
  });

  it("shows a Tavily save failure inside the dialog in plain words, not as a page load failure", async () => {
    await renderLoadedTools();
    vi.mocked(configureTavily).mockRejectedValueOnce(Object.assign(new Error("tavily_api_key_invalid"), { status: 422 }));

    fireEvent.click(screen.getByRole("button", { name: "＋ 添加连接" }));
    fireEvent.click(screen.getByRole("button", { name: /Tavily/ }));
    const dialog = await screen.findByRole("dialog", { name: "接入 Tavily" });
    fireEvent.change(screen.getByLabelText("Tavily API Key"), { target: { value: "tvly-wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "测试并保存" }));

    await waitFor(() => expect(dialog.textContent).toContain("Tavily 未接受这个 API Key，请检查后重新粘贴。"));
    expect(screen.getByRole("dialog", { name: "接入 Tavily" })).toBeTruthy();
    expect(document.body.textContent).not.toContain("tavily_api_key_invalid");
    expect(document.body.textContent).not.toContain("加载失败");
  });

  it("maps Datarc save failures to plain words and falls back for unknown codes", async () => {
    await renderLoadedTools();
    vi.mocked(createDatarcTool)
      .mockRejectedValueOnce(Object.assign(new Error("datarc_endpoint_rejected"), { status: 422 }))
      .mockRejectedValueOnce(Object.assign(new Error("some_new_backend_code"), { status: 500 }));

    fireEvent.click(screen.getByRole("button", { name: "＋ 添加连接" }));
    fireEvent.click(screen.getByRole("button", { name: /^北极九章工具连接/ }));
    const dialog = await screen.findByRole("dialog", { name: "接入北极九章" });
    fireEvent.change(screen.getByLabelText("配置名称"), { target: { value: "财务" } });
    fireEvent.change(screen.getByLabelText("接入地址"), { target: { value: "http://10.0.0.1" } });
    fireEvent.change(screen.getByLabelText("连接密钥"), { target: { value: "key" } });
    fireEvent.click(screen.getByRole("button", { name: "测试并保存" }));

    await waitFor(() => expect(dialog.textContent).toContain("无法使用这个接入地址"));
    expect(document.body.textContent).not.toContain("datarc_endpoint_rejected");

    fireEvent.click(screen.getByRole("button", { name: "测试并保存" }));
    await waitFor(() => expect(dialog.textContent).toContain("保存失败，请检查填写内容后重试。"));
    expect(dialog.textContent).not.toContain("无法使用这个接入地址");
    expect(document.body.textContent).not.toContain("some_new_backend_code");
    expect(document.body.textContent).not.toContain("加载失败");
  });

  it("maps new-format Datarc errors by code, not by the generic message", async () => {
    // Real production shape: backend returns {detail:{code}}; readApiError replaces message with generic copy, retaining code in .code.
    // Previous case put code in message, accidentally bypassing this gap.
    await renderLoadedTools();
    vi.mocked(createDatarcTool)
      .mockRejectedValueOnce(Object.assign(new Error("操作失败，请稍后重试。"), { status: 422, code: "datarc_connection_key_invalid" }))
      .mockRejectedValueOnce(Object.assign(new Error("操作失败，请稍后重试。"), { status: 422, code: "datarc_endpoint_unsupported" }));

    fireEvent.click(screen.getByRole("button", { name: "＋ 添加连接" }));
    fireEvent.click(screen.getByRole("button", { name: /^北极九章工具连接/ }));
    const dialog = await screen.findByRole("dialog", { name: "接入北极九章" });
    fireEvent.change(screen.getByLabelText("配置名称"), { target: { value: "财务" } });
    fireEvent.change(screen.getByLabelText("接入地址"), { target: { value: "https://demo.datarc.cn" } });
    fireEvent.change(screen.getByLabelText("连接密钥"), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "测试并保存" }));
    await waitFor(() => expect(dialog.textContent).not.toContain("保存失败，请检查填写内容后重试。"));
    await waitFor(() => expect(dialog.textContent).toMatch(/密钥/));

    fireEvent.click(screen.getByRole("button", { name: "测试并保存" }));
    await waitFor(() => expect(dialog.textContent).toContain("这个地址不是北极九章开放接口"));
    expect(document.body.textContent).not.toContain("datarc_endpoint_unsupported");
  });

  it("asks for a Tavily key under the field instead of disabling the button, and says a saved key is replaced", async () => {
    await renderLoadedTools();
    vi.mocked(listBuiltinTools).mockResolvedValue([{
      id: "tavily", provider: "tavily", name: "Tavily", display_name: "Tavily", endpoint: "", key_hint: "", status: "enabled",
      configured: true, created_at: "t", updated_at: "t", scope_state: "unknown", scope: {}, scope_checked_at: null, supported_tools: [],
    } as TeamBuiltinTool]);
    cleanup();
    renderIntl(<ManagerInHead />);
    await chooseRowAction("Tavily 的更多操作", "编辑");
    const dialog = await screen.findByRole("dialog", { name: "接入 Tavily" });
    expect(within(dialog).getByText("已经保存过一个密钥，它不能读回。保存时先测试这里填写的新密钥，再替换旧的。")).toBeTruthy();
    const save = within(dialog).getByRole("button", { name: "测试并保存" }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(await within(dialog).findByText("请填写密钥。")).toBeTruthy();
    expect(configureTavily).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText("Tavily API Key"), { target: { value: " tvly-new " } });
    fireEvent.click(save);
    await waitFor(() => expect(configureTavily).toHaveBeenCalledWith("tvly-new", true));
  });

  it("keeps a saved Datarc key unless it is replaced", async () => {
    vi.mocked(listSources).mockResolvedValue([]);
    const tool = {
      id: "dt_1", provider: "datarc", name: "财务", display_name: "北极九章 - 财务", endpoint: "https://openapi.datarc.cn", key_hint: "9a27",
      status: "enabled", configured: true, created_at: "t", updated_at: "t", scope_state: "unknown", scope: {}, scope_checked_at: null,
      supported_tools: ["datarc_query"],
    } as TeamBuiltinTool;
    vi.mocked(listBuiltinTools).mockResolvedValue([tool]);
    vi.mocked(refreshDatarcScope).mockResolvedValue(tool);
    vi.mocked(updateDatarcTool).mockResolvedValue(tool);
    renderIntl(<ManagerInHead />);
    await chooseRowAction("北极九章 - 财务 的更多操作", "编辑");
    const dialog = await screen.findByRole("dialog", { name: "编辑北极九章工具" });
    expect(within(dialog).getByText("尾号 9a27")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("配置名称"), { target: { value: "财务 2" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "测试并保存" }));
    await waitFor(() => expect(updateDatarcTool).toHaveBeenCalledWith("dt_1", { name: "财务 2", endpoint: "https://openapi.datarc.cn" }));
  });

  it("shows provider icons on configured built-in tools", async () => {
    const base: Omit<TeamBuiltinTool, "id" | "provider" | "name" | "display_name" | "endpoint"> = {
      key_hint: null,
      status: "enabled",
      configured: true,
      created_at: "2026-09-23T00:00:00Z",
      updated_at: "2026-09-23T00:00:00Z",
      scope_state: "unknown",
      scope: {},
      scope_checked_at: null,
      supported_tools: [],
    };
    vi.mocked(listSources).mockResolvedValue([]);
    vi.mocked(listBuiltinTools).mockResolvedValue([
      { ...base, id: "tavily_1", provider: "tavily", name: "Tavily", display_name: "Tavily", endpoint: "https://api.tavily.com" },
      { ...base, id: "datarc_1", provider: "datarc", name: "财务", display_name: "北极九章 - 财务", endpoint: "https://openapi.datarc.cn" },
    ]);

    const { container } = renderIntl(<ManagerInHead />);
    await screen.findByText("北极九章 - 财务");

    expect(container.querySelector("svg.bh-tavily-mark")).toBeTruthy();
    expect(container.querySelector('[data-source-icon="datarc"]')).toBeTruthy();
  });

  it("presents a verified Datarc key scope as scannable groups", async () => {
    const tool: TeamBuiltinTool = {
      id: "datarc_1",
      provider: "datarc",
      name: "财务",
      display_name: "北极九章 - 财务",
      endpoint: "https://openapi.datarc.cn",
      key_hint: "1234",
      status: "enabled",
      configured: true,
      created_at: "2026-09-23T00:00:00Z",
      updated_at: "2026-09-23T00:00:00Z",
      scope_state: "verified",
      scope: {
        permissions: ["account", "workspace", "data", "task"],
        workspaces: [{ id: "1", name: "财务" }, { id: "2", name: "销售" }],
        expired_at: "2026-12-22T23:59:59+08:00",
      },
      scope_checked_at: "2026-09-23T07:10:23+08:00",
      supported_tools: ["datarc_workspaces", "datarc_schema", "datarc_query"],
    };
    vi.mocked(listSources).mockResolvedValue([]);
    vi.mocked(listBuiltinTools).mockResolvedValue([tool]);
    vi.mocked(refreshDatarcScope).mockResolvedValue(tool);
    renderIntl(<ManagerInHead />);
    await screen.findByText("北极九章 - 财务");

    await chooseRowAction("北极九章 - 财务 的更多操作", "编辑");

    expect(await screen.findByText("范围已验证")).toBeTruthy();
    expect(screen.getByText("接口权限")).toBeTruthy();
    expect(screen.getByText("可提供工具")).toBeTruthy();
    expect(screen.getByText("允许的北极九章工作区 · 2 个")).toBeTruthy();
    expect(screen.getByText("北极九章工作区查看")).toBeTruthy();
    expect(screen.getByText("数据结构查看")).toBeTruthy();
    expect(screen.getByText("数据查询")).toBeTruthy();
  });

  it("previews disable impact, confirms it, and returns focus to the source switch", async () => {
    await renderLoadedTools();
    const toggle = screen.getByRole("switch", { name: "启停连接 CRM" });
    toggle.focus();
    fireEvent.click(toggle);

    await waitFor(() =>
      expect(previewSourceImpact).toHaveBeenCalledWith("source_1", {
        action: "patch",
        proposed_change: { status: "disabled" },
      }),
    );
    expect(await screen.findByText("2 个当前智能体")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "确认停用" }));

    await waitFor(() =>
      expect(patchSource).toHaveBeenCalledWith(
        "source_1",
        { status: "disabled" },
        expect.objectContaining({ impactToken: "impact-token" }),
      ),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("switch", { name: "启停连接 CRM" }),
      ),
    );
  });

  it("previews the impact before removing a source's credentials and patches with the token", async () => {
    // With the Impact Guard on, the server answers 412 to a credentials→none patch without a token.
    vi.mocked(listSources).mockResolvedValue([{ ...SOURCE, auth_type: "bearer", has_auth: true }]);
    vi.mocked(patchSource).mockResolvedValue({ ...SOURCE });
    vi.mocked(previewSourceImpact).mockResolvedValue({
      ...IMPACT,
      command: { action: "patch", proposed_change: { auth_type: "none" } },
    });
    renderIntl(<ManagerInHead />);
    expect(await screen.findByText("CRM")).toBeTruthy();
    await chooseRowAction("CRM 的更多操作", "编辑");
    const dialog = await screen.findByRole("dialog", { name: "编辑连接" });
    // The saved credential is shown as a state, never as an input value.
    expect(within(dialog).getByText("已保存")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("radio", { name: "无鉴权" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(previewSourceImpact).toHaveBeenCalledWith("source_1", {
        action: "patch",
        proposed_change: { auth_type: "none", auth: null },
      }),
    );
    expect(patchSource).not.toHaveBeenCalled();
    expect(await screen.findByText("2 个当前智能体")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "移除凭据" }));
    await waitFor(() =>
      expect(patchSource).toHaveBeenCalledWith(
        "source_1",
        { auth_type: "none", auth: null },
        expect.objectContaining({ impactToken: "impact-token" }),
      ),
    );
  });

  it("asks before closing the edit dialog with unsaved changes, and shows the address read-only", async () => {
    await renderLoadedTools();
    await chooseRowAction("CRM 的更多操作", "编辑");
    const dialog = await screen.findByRole("dialog", { name: "编辑连接" });
    expect(within(dialog).getByText("保存后不能修改。要换地址，请新建一个连接。")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("源名称"), { target: { value: "CRM 2" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    const confirmDialog = await screen.findByRole("dialog", { name: "放弃这些修改？" });
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "继续编辑" }));
    expect(screen.getByRole("dialog", { name: "编辑连接" })).toBeTruthy();
    expect((screen.getByLabelText("源名称") as HTMLInputElement).value).toBe("CRM 2");
    fireEvent.click(within(screen.getByRole("dialog", { name: "编辑连接" })).getByRole("button", { name: "取消" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "放弃这些修改？" })).getByRole("button", { name: "放弃修改" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "编辑连接" })).toBeNull());
    expect(patchSource).not.toHaveBeenCalled();
  });

  it("keeps a saved credential unless it is replaced, and asks for the replacement on save", async () => {
    vi.mocked(listSources).mockResolvedValue([{ ...SOURCE, auth_type: "bearer", has_auth: true }]);
    vi.mocked(patchSource).mockResolvedValue({ ...SOURCE });
    renderIntl(<ManagerInHead />);
    expect(await screen.findByText("CRM")).toBeTruthy();
    await chooseRowAction("CRM 的更多操作", "编辑");
    let dialog = await screen.findByRole("dialog", { name: "编辑连接" });
    expect(within(dialog).getByRole("group", { name: "地址" }).textContent).toContain("https://api.example.com");
    expect(within(dialog).queryByLabelText("凭据", { selector: "input" })).toBeNull();

    // Renaming leaves the credential alone.
    fireEvent.change(within(dialog).getByRole("textbox", { name: "源名称" }), { target: { value: "CRM 2" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "更换 凭据" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));
    expect(await within(dialog).findByText("请填写凭据。")).toBeTruthy();
    expect(patchSource).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText("凭据"), { target: { value: "tok_new" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(patchSource).toHaveBeenCalledWith("source_1", { name: "CRM 2", auth_type: "bearer", auth: { value: "tok_new" } }));

    // Without 更换 the patch carries no credential.
    vi.mocked(patchSource).mockClear();
    await chooseRowAction("CRM 的更多操作", "编辑");
    dialog = await screen.findByRole("dialog", { name: "编辑连接" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "源名称" }), { target: { value: "CRM 3" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(patchSource).toHaveBeenCalledWith("source_1", { name: "CRM 3" }));
  });

  it("says what is missing instead of disabling Save, and shows a save failure in the dialog", async () => {
    await renderLoadedTools();
    vi.mocked(patchSource).mockRejectedValueOnce(new Error("boom"));
    await chooseRowAction("CRM 的更多操作", "编辑");
    const dialog = await screen.findByRole("dialog", { name: "编辑连接" });
    const nameInput = within(dialog).getByRole("textbox", { name: "源名称" });
    fireEvent.change(nameInput, { target: { value: " " } });
    const save = within(dialog).getByRole("button", { name: "保存" }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(await within(dialog).findByText("请填写名称。")).toBeTruthy();
    expect(nameInput.getAttribute("aria-invalid")).toBe("true");
    expect(patchSource).not.toHaveBeenCalled();

    fireEvent.change(nameInput, { target: { value: "CRM 2" } });
    // The error clears as soon as the field is edited.
    expect(within(dialog).queryByText("请填写名称。")).toBeNull();
    fireEvent.click(save);
    await waitFor(() => expect(patchSource).toHaveBeenCalledWith("source_1", { name: "CRM 2" }));
    const failure = await within(screen.getByRole("dialog", { name: "编辑连接" })).findByRole("alert");
    expect(failure.textContent).toBeTruthy();
  });

  it("counts current use as the Tools page does, enabled and disabled Agents apart", async () => {
    const usage = { team_agents: 0, disabled_team_agents: 2, system_agents: 0, scheduled_tasks: 0, builtin_helpers: true };
    vi.mocked(listSources).mockResolvedValue([
      {
        ...SOURCE,
        usage_summary: { ...IMPACT.summary, current_agent_count: 2, running_task_count: 0, builtin_helpers: null },
        tool_usage: usage,
      },
    ]);
    vi.mocked(previewSourceImpact).mockResolvedValue({ ...IMPACT, tool_usage: usage });
    renderIntl(<ManagerInHead />);
    // The card says what the Tools page says: no enabled Agent, 2 disabled, and the built-in helper fact.
    expect(await screen.findByText("内置助手可直接使用 · 2 个已停用的智能体")).toBeTruthy();
    expect(screen.queryByText(/个当前智能体/)).toBeNull();

    fireEvent.click(screen.getByRole("switch", { name: "启停连接 CRM" }));
    expect(await screen.findByText("0 个已启用的智能体")).toBeTruthy();
    expect(screen.getByText("2 个已停用的智能体")).toBeTruthy();
    // Running tasks still come from the projection that guards the change.
    expect(screen.getByText("1 个运行中任务")).toBeTruthy();
  });

  it("does not delete a source until the server-computed impact is confirmed", async () => {
    await renderLoadedTools();
    vi.mocked(previewSourceImpact).mockResolvedValue({ ...IMPACT, action: "delete" });
    vi.mocked(deleteSource).mockResolvedValue(undefined);

    await chooseRowAction("CRM 的更多操作", "删除…");
    expect(await screen.findByText(/将从整个团队删除这条连接、凭据/)).toBeTruthy();
    expect(deleteSource).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    await waitFor(() =>
      expect(deleteSource).toHaveBeenCalledWith(
        "source_1",
        expect.objectContaining({ impactToken: "impact-token" }),
      ),
    );
  });

  it("refreshes the impact instead of retrying a stale confirmation", async () => {
    await renderLoadedTools();
    vi.mocked(previewSourceImpact)
      .mockResolvedValueOnce(IMPACT)
      .mockResolvedValue({
        ...IMPACT,
        impact_token: "fresh-token",
        summary: { ...IMPACT.summary, current_agent_count: 3 },
      });
    vi.mocked(patchSource).mockRejectedValueOnce(
      new TeamToolApiError(409, "resource_impact_stale"),
    );

    fireEvent.click(screen.getByRole("switch", { name: "启停连接 CRM" }));
    fireEvent.click(await screen.findByRole("button", { name: "确认停用" }));

    await waitFor(() => expect(previewSourceImpact).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("3 个当前智能体")).toBeTruthy();
    expect(screen.getByText(/影响范围刚刚发生变化/)).toBeTruthy();
    expect(patchSource).toHaveBeenCalledTimes(1);
  });

  it("keeps the blocking reason when a stale delete becomes unsafe", async () => {
    await renderLoadedTools();
    vi.mocked(previewSourceImpact)
      .mockResolvedValueOnce({ ...IMPACT, action: "delete" })
      .mockResolvedValue({
        ...IMPACT,
        action: "delete",
        blocking: true,
        impact_token: null,
        reason_codes: ["resource_delete_has_live_dependencies"],
      });
    vi.mocked(deleteSource).mockRejectedValueOnce(
      new TeamToolApiError(409, "resource_impact_stale"),
    );

    await chooseRowAction("CRM 的更多操作", "删除…");
    fireEvent.click(await screen.findByRole("button", { name: "删除" }));

    await waitFor(() => expect(previewSourceImpact).toHaveBeenCalledTimes(2));
    expect(screen.getByText(/仍有当前智能体、运行中任务或草稿依赖/)).toBeTruthy();
    expect(screen.queryByText(/影响范围刚刚发生变化/)).toBeNull();
  });

  it("restores legacy mutations when the server disables the impact guard", async () => {
    vi.mocked(listSources).mockResolvedValue([{ ...SOURCE, impact_guard_enabled: false }]);
    vi.mocked(patchSource).mockResolvedValue({ ...SOURCE, status: "disabled" });
    vi.mocked(deleteSource).mockResolvedValue(undefined);
    renderIntl(<ManagerInHead />);
    expect(await screen.findByText("CRM")).toBeTruthy();

    fireEvent.click(screen.getByRole("switch", { name: "启停连接 CRM" }));
    await waitFor(() =>
      expect(patchSource).toHaveBeenCalledWith("source_1", { status: "disabled" }),
    );
    expect(previewSourceImpact).not.toHaveBeenCalled();

    await chooseRowAction("CRM 的更多操作", "删除…");
    expect(await screen.findByText(/已导入工具和已保存凭据/)).toBeTruthy();
    expect(deleteSource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    await waitFor(() => expect(deleteSource).toHaveBeenCalledWith("source_1"));
    expect(previewSourceImpact).not.toHaveBeenCalled();
  });

  it("preserves Agent repair context and filters to the missing operation", async () => {
    window.history.replaceState({}, "", "/team/settings/tools/?from_agent=osa_1&dependency=uploadFile");
    await renderLoadedTools();

    expect(screen.getByText("正在筛选必要依赖“uploadFile”相关的 Tool。")).toBeTruthy();
    expect(screen.getByRole("searchbox", { name: "按名称或工具过滤…" }).getAttribute("value")).toBe("uploadFile");
    expect(screen.getByText("命中 1 个工具")).toBeTruthy();
    expect(screen.getByRole("link", { name: /返回智能体详情/ }).getAttribute("href")).toContain("id=osa_1");
  });

  // ─── Built-in capabilities (capability-surface-audit step 2) ────────────────────
});

describe("ToolsManager 卡片「⋯」（外观段第四批）", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/team/settings/tools/");
    vi.mocked(listBuiltinTools).mockResolvedValue([]);
    vi.mocked(listSources).mockResolvedValue([{ ...SOURCE, impact_guard_enabled: false }]);
    vi.mocked(deleteSource).mockResolvedValue(undefined as never);
    vi.mocked(validateSource).mockResolvedValue({ reachable: true } as never);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("offers Test Connection, Edit and Delete in the menu; Test Connection tests the saved source and Delete confirms first", async () => {
    renderIntl(<ManagerInHead />);
    expect(await screen.findByText("CRM")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "测试连接" })).toBeNull();
    expect(menuItemNames(await openRowMenu("CRM 的更多操作"))).toEqual(["测试连接", "编辑", "删除…"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "测试连接" }));
    await waitFor(() => expect(validateSource).toHaveBeenCalledWith("source_1"));
    await chooseRowAction("CRM 的更多操作", "删除…", { danger: true });
    await expectConfirmGate({
      action: vi.mocked(deleteSource),
      dialogName: "删除源「CRM」？",
      confirmName: "删除",
      reopen: () => chooseRowAction("CRM 的更多操作", "删除…"),
    });
    await waitFor(() => expect(deleteSource).toHaveBeenCalled());
  });
});

describe("ToolsManager add buttons", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("puts one ＋ 添加连接 in the page head and names the dialogs without the glyph", async () => {
    vi.mocked(listSources).mockResolvedValue([{ ...SOURCE }]);
    renderIntl(<ManagerInHead />);
    await screen.findByText("CRM");
    const add = catalogText("zh-CN", "settings.tools.add_connection");
    const addButton = within(screen.getByRole("banner")).getByRole("button", { name: (name) => name.endsWith(add) });
    expectRefreshedGlyph(addButton, "＋", "start", add);
    expect(screen.getAllByRole("button", { name: (name) => name.endsWith(add) })).toHaveLength(1);

    fireEvent.click(addButton);
    const chooser = await screen.findByRole("dialog", { name: add });
    // The connection kinds, then the built-in services, in one chooser.
    expect(within(chooser).getByRole("button", { name: /MCP 服务/ })).toBeTruthy();
    expect(within(chooser).getByRole("button", { name: /Tavily/ })).toBeTruthy();
    fireEvent.click(within(chooser).getByRole("button", { name: /OpenAPI 文档/ }));
    expect(await screen.findByRole("dialog", { name: catalogText("zh-CN", "settings.tools.new_source_dialog_label") })).toBeTruthy();
  });
});

describe("ToolsManager MCP tool-list refresh", () => {
  const MCP: TeamToolSourcePublic = {
    ...SOURCE,
    id: "ots_mcp",
    name: "Remote MCP",
    kind: "mcp",
    base_url: "https://mcp.example.com/mcp",
    selected_op_ids: ["keep"],
    tools_count: 1,
    op_count: 1,
  };
  const UNAUTHORIZED_OAUTH: TeamToolSourcePublic = {
    ...MCP,
    id: "ots_oauth",
    name: "OAuth MCP",
    auth_type: "oauth",
    tools_count: 0,
    op_count: 0,
    selected_op_ids: [],
  };

  beforeEach(() => {
    window.history.replaceState({}, "", "/team/settings/tools/");
    vi.mocked(listBuiltinTools).mockResolvedValue([]);
    vi.mocked(listSources).mockResolvedValue([{ ...MCP }, { ...SOURCE }, { ...UNAUTHORIZED_OAUTH }]);
    vi.mocked(previewToolSourceRefresh).mockResolvedValue({
      kind: "mcp",
      added: ["search_docs"],
      removed: [],
      selected_dropped: [],
      tools_count: 2,
      prompts_added: [],
      prompts_removed: [],
      prompts_count: 0,
      candidate_digest: `sha256:${"b".repeat(64)}`,
      impact_token: "impact-token",
      expires_in_seconds: 300,
      summary: IMPACT.summary,
      required_follow_up: [],
    });
    vi.mocked(applyToolSourceRefresh).mockResolvedValue({
      kind: "mcp",
      added: ["search_docs"],
      removed: [],
      selected_dropped: [],
      tools_count: 2,
      prompts_added: [],
      prompts_removed: [],
      prompts_count: 0,
      paused_schedule_ids: [],
    });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("offers Refresh Tool List only in the menu of an MCP source that can list tools", async () => {
    renderIntl(<ManagerInHead />);
    expect(await screen.findByText("Remote MCP")).toBeTruthy();

    expect(menuItemNames(await openRowMenu("Remote MCP 的更多操作"))).toEqual(["测试连接", "刷新工具列表", "选择工具", "编辑", "删除…"]);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    const openApiItems = menuItemNames(await openRowMenu("CRM 的更多操作"));
    expect(openApiItems).not.toContain("刷新工具列表");
    expect(openApiItems).not.toContain("选择工具");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    const oauthItems = menuItemNames(await openRowMenu("OAuth MCP 的更多操作"));
    expect(oauthItems).not.toContain("刷新工具列表");
    expect(oauthItems).not.toContain("选择工具");
  });

  it("the menu item opens the preview and focus returns to the menu trigger on cancel", async () => {
    renderIntl(<ManagerInHead />);
    await screen.findByText("Remote MCP");

    await chooseRowAction("Remote MCP 的更多操作", "刷新工具列表", { danger: false });
    const dialog = await screen.findByRole("dialog", { name: "刷新源「Remote MCP」的工具列表" });
    expect(await within(dialog).findByText("search_docs")).toBeTruthy();
    expect(previewToolSourceRefresh).toHaveBeenCalledWith("ots_mcp");

    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(applyToolSourceRefresh).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Remote MCP 的更多操作" })));
  });
});

describe("ToolsManager ended OAuth sign-in", () => {
  const ENDED: TeamToolSourcePublic = {
    ...SOURCE,
    id: "ots_ended",
    name: "Ended OAuth",
    kind: "mcp",
    base_url: "https://mcp.example.com/mcp",
    auth_type: "oauth",
    selected_op_ids: ["search", "fetch"],
    tools_count: 3,
    op_count: 2,
    oauth_sign_in_ended: true,
  };

  beforeEach(() => {
    window.history.replaceState({}, "", "/team/settings/tools/");
    vi.mocked(listBuiltinTools).mockResolvedValue([]);
    vi.mocked(listSources).mockResolvedValue([{ ...ENDED }]);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("asks for authorization again but keeps the tool counts and the switch", async () => {
    renderIntl(<ManagerInHead />);
    const card = (await screen.findByText("Ended OAuth")).closest(".ai-tools-card") as HTMLElement;
    expect(within(card).getByText("待授权")).toBeTruthy();
    expect(within(card).getByRole("button", { name: "授权" })).toBeTruthy();
    expect(within(card).getByText("已导入 2 / 共 3 个工具")).toBeTruthy();
    expect(within(card).queryByText("尚未授权 · 工具清单待同步")).toBeNull();
    expect(within(card).getByText("已启用")).toBeTruthy();
    expect(within(card).getByRole("switch", { name: "启停连接 Ended OAuth" })).not.toBeDisabled();
    const items = menuItemNames(await openRowMenu("Ended OAuth 的更多操作"));
    expect(items).not.toContain("重新授权");
    expect(items).not.toContain("刷新工具列表");
  });
});

describe("ToolsManager Choose Tools", () => {
  const MCP: TeamToolSourcePublic = {
    ...SOURCE,
    id: "ots_mcp",
    name: "Remote MCP",
    kind: "mcp",
    base_url: "https://mcp.example.com/mcp",
    selected_op_ids: ["keep"],
    tools_count: 2,
    op_count: 1,
  };
  const CATALOG = {
    kind: "mcp",
    imports_all: false,
    updated_at: "2026-09-05T00:00:00Z",
    items: [
      { operation_id: "keep", method: "MCP", path: "", summary: "Keep me", is_write: false, approval_executable: null, tags: [], imported: true },
      { operation_id: "search_docs", method: "MCP", path: "", summary: "Search docs", is_write: false, approval_executable: null, tags: [], imported: false },
    ],
  };

  beforeEach(() => {
    window.history.replaceState({}, "", "/team/settings/tools/");
    vi.mocked(listBuiltinTools).mockResolvedValue([]);
    vi.mocked(listSources).mockResolvedValue([{ ...MCP }]);
    vi.mocked(listSourceTools).mockResolvedValue(CATALOG);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("the menu item opens the selection with the imported tools checked and saves an added tool", async () => {
    vi.mocked(patchSource).mockResolvedValue({ ...MCP, selected_op_ids: ["keep", "search_docs"], op_count: 2 });
    renderIntl(<ManagerInHead />);
    await screen.findByText("Remote MCP");

    await chooseRowAction("Remote MCP 的更多操作", "选择工具", { danger: false });
    const dialog = await screen.findByRole("dialog", { name: "选择源「Remote MCP」导入的工具" });
    expect(await within(dialog).findByRole("checkbox", { name: /keep/ })).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: /search_docs/ })).not.toBeChecked();
    expect(listSourceTools).toHaveBeenCalledWith("ots_mcp");

    fireEvent.click(within(dialog).getByRole("checkbox", { name: /search_docs/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));

    expect(await screen.findByText("已保存源「Remote MCP」的工具选择：导入 2 个工具。")).toBeTruthy();
    expect(patchSource).toHaveBeenCalledWith("ots_mcp", { selected_op_ids: ["keep", "search_docs"] });
    expect(previewSourceImpact).not.toHaveBeenCalled();
    await waitFor(() => expect(listSources).toHaveBeenCalledTimes(2));
  });

  it("opens the connection and the dialog a Tools page link names, and offers the way back", async () => {
    window.history.replaceState({}, "", "/connections/team/?connection=ots_mcp&action=tools&back=%2Fcapabilities%2Ftools%2F%3Fsource%3Dots_mcp");
    renderIntl(<ManagerInHead />);

    expect(await screen.findByRole("dialog", { name: "选择源「Remote MCP」导入的工具" })).toBeTruthy();
    expect(document.getElementById("team-connection-ots_mcp")?.hasAttribute("data-landed")).toBe(true);
    // A reload does not open the dialog again; the way back stays.
    expect(window.location.search).toBe("?back=%2Fcapabilities%2Ftools%2F%3Fsource%3Dots_mcp");
    // The open dialog hides the page from assistive tech, so the head link is looked up with hidden ones.
    expect(screen.getByRole("link", { name: "返回工具", hidden: true }).getAttribute("href")).toBe("/capabilities/tools/?source=ots_mcp");
  });

  it("lands on the connection after an in-app link, whose address arrives after the first render", async () => {
    // The router renders the new page while the address still shows the Tools page it came from.
    window.history.replaceState({}, "", "/capabilities/tools/?source=ots_mcp");
    let resolveList: (sources: TeamToolSourcePublic[]) => void = () => undefined;
    vi.mocked(listSources).mockReturnValueOnce(new Promise((resolve) => { resolveList = resolve; }));
    renderIntl(<ManagerInHead />);
    window.history.replaceState({}, "", "/connections/team/?connection=ots_mcp&action=tools&back=%2Fcapabilities%2Ftools%2F%3Fsource%3Dots_mcp");
    resolveList([{ ...MCP }]);

    expect(await screen.findByRole("dialog", { name: "选择源「Remote MCP」导入的工具" })).toBeTruthy();
    expect(document.getElementById("team-connection-ots_mcp")?.hasAttribute("data-landed")).toBe(true);
    expect(window.location.search).toBe("?back=%2Fcapabilities%2Ftools%2F%3Fsource%3Dots_mcp");
  });

  it("explains a link whose connection is gone and opens nothing", async () => {
    window.history.replaceState({}, "", "/connections/team/?connection=ots_gone&action=tools&back=https%3A%2F%2Fexample.com%2F");
    renderIntl(<ManagerInHead />);

    expect(await screen.findByTestId("team-connections-missing")).toHaveTextContent("链接里的连接已不在团队连接中");
    expect(screen.queryByRole("dialog")).toBeNull();
    // Only the app's own Tools page is a return target.
    expect(screen.queryByRole("link", { name: "返回工具" })).toBeNull();
  });

  it("offers Choose Tools after a refresh adds tools to a source that imports a subset", async () => {
    vi.mocked(previewToolSourceRefresh).mockResolvedValue({
      kind: "mcp",
      added: ["search_docs"],
      removed: [],
      changed: [],
      selected_dropped: [],
      tools_count: 2,
      prompts_added: [],
      prompts_removed: [],
      prompts_count: 0,
      candidate_digest: `sha256:${"c".repeat(64)}`,
      impact_token: "impact-token",
      expires_in_seconds: 300,
      summary: IMPACT.summary,
      required_follow_up: [],
    });
    vi.mocked(applyToolSourceRefresh).mockResolvedValue({
      kind: "mcp",
      added: ["search_docs"],
      removed: [],
      changed: [{ name: "keep", fields: ["description"], imported: true }],
      selected_dropped: [],
      tools_count: 2,
      prompts_added: [],
      prompts_removed: [],
      prompts_count: 0,
      paused_schedule_ids: [],
    });
    renderIntl(<ManagerInHead />);
    await screen.findByText("Remote MCP");

    await chooseRowAction("Remote MCP 的更多操作", "刷新工具列表");
    const refreshDialog = await screen.findByRole("dialog", { name: "刷新源「Remote MCP」的工具列表" });
    await within(refreshDialog).findByText("search_docs");
    fireEvent.click(within(refreshDialog).getByRole("button", { name: "更新工具列表" }));

    const notice = await screen.findByText(/源「Remote MCP」的工具列表已更新/);
    expect(notice).toHaveTextContent("1 个工具有变化。");
    expect(notice).toHaveTextContent("新增工具尚未导入。");
    fireEvent.click(within(notice).getByRole("button", { name: "选择工具" }));

    const dialog = await screen.findByRole("dialog", { name: "选择源「Remote MCP」导入的工具" });
    const added = await within(dialog).findByRole("checkbox", { name: /search_docs/ });
    expect(added.closest("li")).toHaveTextContent("新增");
    expect(within(dialog).getByRole("checkbox", { name: /keep/ }).closest("li")).not.toHaveTextContent("新增");
  });

  it("does not offer the shortcut when the source already imports every tool", async () => {
    vi.mocked(listSources).mockResolvedValue([{ ...MCP, selected_op_ids: [] }]);
    vi.mocked(previewToolSourceRefresh).mockResolvedValue({
      kind: "mcp",
      added: ["search_docs"],
      removed: [],
      changed: [],
      selected_dropped: [],
      tools_count: 2,
      prompts_added: [],
      prompts_removed: [],
      prompts_count: 0,
      candidate_digest: `sha256:${"d".repeat(64)}`,
      impact_token: "impact-token",
      expires_in_seconds: 300,
      summary: IMPACT.summary,
      required_follow_up: [],
    });
    vi.mocked(applyToolSourceRefresh).mockResolvedValue({
      kind: "mcp",
      added: ["search_docs"],
      removed: [],
      changed: [],
      selected_dropped: [],
      tools_count: 2,
      prompts_added: [],
      prompts_removed: [],
      prompts_count: 0,
      paused_schedule_ids: [],
    });
    renderIntl(<ManagerInHead />);
    await screen.findByText("Remote MCP");

    await chooseRowAction("Remote MCP 的更多操作", "刷新工具列表");
    const refreshDialog = await screen.findByRole("dialog", { name: "刷新源「Remote MCP」的工具列表" });
    await within(refreshDialog).findByText("search_docs");
    fireEvent.click(within(refreshDialog).getByRole("button", { name: "更新工具列表" }));

    const notice = await screen.findByText(/源「Remote MCP」的工具列表已更新/);
    expect(notice).not.toHaveTextContent("新增工具尚未导入。");
    expect(within(notice).queryByRole("button", { name: "选择工具" })).toBeNull();
  });
});

describe("ToolsManager task tabs", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/team/settings/tools/");
    vi.mocked(listSources).mockResolvedValue([{ ...SOURCE }]);
    vi.mocked(listBuiltinTools).mockResolvedValue([
      { id: "tavily", provider: "tavily", name: "Tavily", display_name: "Tavily", status: "enabled" } as TeamBuiltinTool,
    ]);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("lists sources and built-in services together, and the 类型 filter and the search narrow the list", async () => {
    renderIntl(<ManagerInHead />);
    expect(await screen.findByText("CRM")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("连接");
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.getByText("CRM")).toBeVisible();
    expect(screen.getByText("Tavily")).toBeVisible();
    expect(screen.getByRole("heading", { level: 2, name: /MCP 服务和 OpenAPI 文档/ })).toBeVisible();
    expect(screen.getByRole("heading", { level: 2, name: /内置服务/ })).toBeVisible();
    expect(screen.getByText("3 个连接 · 2 个已导入工具")).toBeTruthy();

    fireEvent.click(screen.getByTestId("team-connections-kind-filter"));
    fireEvent.click(within(await screen.findByTestId("team-connections-kind-filter-menu")).getByRole("menuitemradio", { name: "内置服务" }));
    await waitFor(() => expect(screen.queryByText("CRM")).toBeNull());
    expect(screen.getByRole("switch", { name: /Tavily/ })).toBeVisible();

    fireEvent.click(screen.getByTestId("team-connections-kind-filter"));
    fireEvent.click(within(await screen.findByTestId("team-connections-kind-filter-menu")).getByRole("menuitemradio", { name: "MCP 服务" }));
    // The only source is an OpenAPI document, so nothing is left.
    await waitFor(() => expect(screen.getByText("没有匹配的连接。")).toBeTruthy());
    expect(screen.getByText("Tavily")).not.toBeVisible();

    fireEvent.click(screen.getByTestId("team-connections-kind-filter"));
    fireEvent.click(within(await screen.findByTestId("team-connections-kind-filter-menu")).getByRole("menuitemradio", { name: "全部类型" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "按名称或工具过滤…" }), { target: { value: "tavily" } });
    await waitFor(() => expect(screen.queryByText("CRM")).toBeNull());
    expect(screen.getByText("Tavily")).toBeVisible();
  });

  it("points administrators to the Tools page for the built-in Tool switches", async () => {
    renderIntl(<ManagerInHead />);
    await screen.findByText("CRM");
    expect(screen.getByRole("link", { name: "「工具」页" }).getAttribute("href")).toBe("/capabilities/tools/");
  });

  it("shows the built-in services for a Google sign-in return and a built-in connection's repair link", () => {
    expect(landingKind("?google=connected")).toBe("builtin");
    expect(landingKind("?from_agent=osa_1&dependency=teammcp.ibt_finance.datarc_query")).toBe("builtin");
    expect(landingKind("?from_agent=osa_1&dependency=teammcp.pbi_sales.pbi_execute_dax")).toBe("builtin");
    expect(landingKind("?from_agent=osa_1&dependency=uploadFile")).toBe("all");
    expect(landingKind("?oauth=success&source=ots_1")).toBe("all");
    expect(landingKind("")).toBe("all");
    // The former 数据源 settings page leads to the team data source.
    expect(landingKind("?focus=datarc-data-source&from=setup")).toBe("builtin");
  });
});
