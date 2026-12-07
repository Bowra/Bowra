import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import {
  fetchBuiltinPlugins,
  fetchDisableImpact,
  setBuiltinPluginTeamState,
  type BuiltinPluginState,
} from "@/lib/builtin-resources-api";
import { toast } from "@/lib/use-toast";
import zh from "@/messages/zh-CN.json";
import { SettingsPluginsSection } from "./settings-plugins-section";

vi.mock("@/lib/use-toast", () => ({ toast: vi.fn() }));
vi.mock("@/lib/builtin-resources-api", () => ({
  fetchBuiltinPlugins: vi.fn(),
  fetchDisableImpact: vi.fn(),
  setBuiltinPluginTeamState: vi.fn(),
}));

const page = zh.settings.subagents.builtin_page;

/** A built-in Plugin as `GET /builtin-plugins` sends it; settings Plugins take their names from the product copy. */
function plugin(name: string, extra: Partial<BuiltinPluginState> = {}): BuiltinPluginState {
  return {
    name,
    version: 1,
    family: "settings",
    selectable: false,
    listing: {},
    tools: [],
    tool_count: 0,
    skill_count: 1,
    prompt_modules: [],
    availability: [],
    team_disabled: false,
    ...extra,
  };
}

const IMPACT = {
  kind: "builtin_plugin" as const,
  id: "settings-space-preferences",
  system_agents: [{ name: "configuration-agent" }],
  team_agents: [{ id: "ts_1", name: "weekly", display_name: "每周助手" }],
  scheduled_tasks: [{ id: "job_1", name: "周一摘要", agent_id: "ts_1" }],
};

const row = (name: string) => screen.getByText(name).closest("li")!;

beforeEach(() => {
  vi.mocked(fetchBuiltinPlugins).mockResolvedValue({
    plugins: [
      plugin("web-research", { family: "general", selectable: true, tools: ["web_search"] }),
      plugin("settings-space-preferences"),
      plugin("settings-team-administration", { team_disabled: true }),
    ],
  });
  vi.mocked(fetchDisableImpact).mockResolvedValue(IMPACT);
  vi.mocked(setBuiltinPluginTeamState).mockResolvedValue();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("settings the configuration Agent can change", () => {
  it("lists only the settings assistant's Plugins with a team switch each", async () => {
    renderIntl(<SettingsPluginsSection />);
    const list = await screen.findByRole("list", { name: page.section_settings_plugins });
    expect(screen.getByRole("heading", { level: 2, name: page.section_settings_plugins })).toBeInTheDocument();
    expect(screen.getByText(page.settings_plugins_desc)).toBeInTheDocument();
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(row("空间偏好")).getByText("维护当前空间的每周起始日与数据语言偏好。")).toBeInTheDocument();
    expect(within(row("空间偏好")).getByRole("switch", { name: "为团队关闭或打开“空间偏好”" })).toHaveAttribute("aria-checked", "true");
    expect(within(row("团队管理设置")).getByText("团队已关闭")).toBeInTheDocument();
    expect(within(row("团队管理设置")).getByRole("switch")).toHaveAttribute("aria-checked", "false");
    // General built-in Plugins are Tool groups on the Tools page, not settings.
    expect(screen.queryByText("web-research")).toBeNull();
  });

  it("names who is affected before turning one off, and Cancel changes nothing", async () => {
    renderIntl(<SettingsPluginsSection />);
    await screen.findByText("空间偏好");
    const toggle = within(row("空间偏好")).getByRole("switch");
    fireEvent.click(toggle);
    let dialog = await screen.findByRole("dialog", { name: "关闭“空间偏好”会影响 2 个智能体" });
    expect(within(dialog).getByText("每周助手")).toBeInTheDocument();
    expect(within(dialog).getByText("周一摘要")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(setBuiltinPluginTeamState).not.toHaveBeenCalled();

    fireEvent.click(toggle);
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(setBuiltinPluginTeamState).toHaveBeenCalledWith("settings-space-preferences", true));
    expect(fetchDisableImpact).toHaveBeenCalledWith("builtin_plugin", "settings-space-preferences");
    await waitFor(() => expect(within(row("空间偏好")).getByText("团队已关闭")).toBeInTheDocument());
    expect(within(row("空间偏好")).getByRole("switch")).toHaveAttribute("aria-checked", "false");
  });

  it("asks before turning one on, even when who-uses-it cannot be read", async () => {
    vi.mocked(fetchDisableImpact).mockRejectedValueOnce(new Error("offline"));
    renderIntl(<SettingsPluginsSection />);
    await screen.findByText("团队管理设置");
    fireEvent.click(within(row("团队管理设置")).getByRole("switch"));
    const dialog = await screen.findByRole("dialog", { name: "开启“团队管理设置”？" });
    expect(within(dialog).getByText(zh.sidebar.centers.resources.enable_settings_effect)).toBeInTheDocument();
    // A turn-on is not destructive: the confirm button is the primary one.
    const confirm = within(dialog).getByRole("button", { name: "开启" });
    expect(confirm.className).toContain("settings-button--primary");
    fireEvent.click(confirm);
    await waitFor(() => expect(setBuiltinPluginTeamState).toHaveBeenCalledWith("settings-team-administration", false));
    await waitFor(() => expect(within(row("团队管理设置")).queryByText("团队已关闭")).toBeNull());
  });

  it("keeps the stored state and says so when a save fails", async () => {
    vi.mocked(setBuiltinPluginTeamState).mockRejectedValueOnce(new Error("offline"));
    renderIntl(<SettingsPluginsSection />);
    await screen.findByText("空间偏好");
    fireEvent.click(within(row("空间偏好")).getByRole("switch"));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith({ kind: "error", text: zh.sidebar.centers.resources.save_failed }));
    expect(within(row("空间偏好")).getByRole("switch")).toHaveAttribute("aria-checked", "true");
  });

  it("explains a failed read and loads the list again on Retry", async () => {
    vi.mocked(fetchBuiltinPlugins).mockRejectedValueOnce(new Error("secret transport detail"));
    renderIntl(<SettingsPluginsSection />);
    expect(await screen.findByText(page.settings_plugins_failed)).toBeInTheDocument();
    expect(screen.queryByText("secret transport detail")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: zh.common.retry }));
    expect(await screen.findByText("空间偏好")).toBeInTheDocument();
    expect(screen.queryByText(page.settings_plugins_failed)).toBeNull();
  });
});
