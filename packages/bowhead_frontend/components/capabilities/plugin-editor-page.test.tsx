import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderIntl } from "@/__tests__/intl-render";
import { getAgentAuthoringCatalog, type AgentAuthoringCatalog } from "@/lib/agents-api";
import { ApiError } from "@/lib/api-client";
import type { MeUser } from "@/lib/auth-api";
import type { AuthSessionValue } from "@/lib/auth/auth-session-context";
import { fetchBuiltinTools, fetchDisableImpact } from "@/lib/builtin-resources-api";
import { createTeamPlugin, getTeamPlugin, listTeamPluginTemplates, updateTeamPlugin, type TeamPlugin } from "@/lib/team-plugins-api";
import { toast } from "@/lib/use-toast";
import { PluginEditorPage } from "./plugin-editor-page";

const state = vi.hoisted(() => ({ session: null as AuthSessionValue | null }));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => router }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ ...router, prefetch: vi.fn() }) }));
vi.mock("@/lib/auth/auth-session-context", () => ({ useOptionalAuthSession: () => state.session }));
vi.mock("@/components/shell/AppShell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/shell/Topbar", () => ({ Topbar: () => null }));
vi.mock("@/lib/use-toast", () => ({ toast: vi.fn() }));
vi.mock("@/lib/agents-api", () => ({ getAgentAuthoringCatalog: vi.fn() }));
vi.mock("@/lib/team-plugins-api", () => ({ getTeamPlugin: vi.fn(), listTeamPluginTemplates: vi.fn(), createTeamPlugin: vi.fn(), updateTeamPlugin: vi.fn(), setTeamPluginEnabled: vi.fn() }));
vi.mock("@/lib/builtin-resources-api", () => ({ fetchBuiltinTools: vi.fn(), fetchDisableImpact: vi.fn() }));

function authenticate(role: "owner" | "admin" | "member") {
  state.session = {
    me: { id: "u_1", team_id: "team_1", team_role: role, capabilities: {} } as MeUser,
    status: "authenticated",
    error: null,
    retry: vi.fn(),
    revalidateCapabilities: vi.fn(),
  };
}

const grant = { skill_ref: { kind: "builtin", id: "builtin:method", name: "method" }, permissions: ["read"], revision: "sha256:a", distribution: "reference" } as TeamPlugin["skill_grants"][number];
const plugin: TeamPlugin = { id: "tcap_research", team_id: "team_1", name: "Desk research", description: "Search and cite", status: "active", revision: 2, row_version: 3, content_hash: "h", tool_refs: [], skill_grants: [grant], agent_count: 0 };
const catalog = { tools: [], skills: [{ name: "method", description: "Method", source_kind: "builtin", grant, allowed_audiences: ["teamwide"], linked_tools: [] }] } as unknown as AgentAuthoringCatalog;

beforeEach(() => {
  authenticate("owner");
  vi.mocked(getAgentAuthoringCatalog).mockResolvedValue(catalog);
  vi.mocked(listTeamPluginTemplates).mockResolvedValue({ templates: [] });
  vi.mocked(fetchBuiltinTools).mockResolvedValue([]);
  vi.mocked(fetchDisableImpact).mockResolvedValue(null);
  vi.mocked(getTeamPlugin).mockResolvedValue(plugin);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  state.session = null;
});

const nameBox = () => screen.getByRole("textbox", { name: /^名称/ }) as HTMLInputElement;
async function editable() {
  await screen.findByRole("toolbar", { name: "筛选工具和技能" });
  await waitFor(() => expect(nameBox().closest("fieldset")?.disabled).toBe(false));
}

it("lets only owners and team administrators open the editor", async () => {
  authenticate("member");
  renderIntl(<PluginEditorPage mode="new" idRaw={null} fromRaw={null} />);
  expect(await screen.findByTestId("plugin-editor-denied")).toBeTruthy();
  expect(screen.getByText("只有负责人和管理员能管理团队插件")).toBeTruthy();
  expect(screen.getByRole("link", { name: "返回插件" }).getAttribute("href")).toBe("/capabilities/plugins/");
  expect(getTeamPlugin).not.toHaveBeenCalled();
  expect(getAgentAuthoringCatalog).not.toHaveBeenCalled();
});

it("creates a Plugin and opens its page in place of the editor", async () => {
  const created = { ...plugin, id: "tcap_new", name: "Store desk" };
  vi.mocked(createTeamPlugin).mockResolvedValue(created);
  renderIntl(<PluginEditorPage mode="new" idRaw={null} fromRaw="list" />);
  expect(await screen.findByRole("heading", { name: "新建插件" })).toBeTruthy();
  expect(screen.getByRole("link", { name: /插件/ }).getAttribute("href")).toBe("/capabilities/plugins/?source=team");
  await editable();
  fireEvent.change(nameBox(), { target: { value: "Store desk" } });
  const skills = screen.getByRole("region", { name: "可选的技能" });
  fireEvent.click(skills.querySelector("button[aria-expanded='false']")!);
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 method" }));
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/capabilities/plugins/detail/?id=tcap_new"));
  expect(toast).toHaveBeenCalledWith({ kind: "success", text: "已保存" });
});

it("edits a Plugin, returns to its page after saving and back there on discard", async () => {
  vi.mocked(updateTeamPlugin).mockResolvedValue({ ...plugin, name: "Renamed", row_version: 4, revision: 3 });
  renderIntl(<PluginEditorPage mode="edit" idRaw="tcap_research" fromRaw={null} />);
  expect(await screen.findByRole("heading", { name: "编辑插件" })).toBeTruthy();
  await editable();
  expect(getTeamPlugin).toHaveBeenCalledWith("tcap_research");
  expect(screen.getByRole("link", { name: /Desk research/ }).getAttribute("href")).toBe("/capabilities/plugins/detail/?id=tcap_research");
  fireEvent.change(nameBox(), { target: { value: "Renamed" } });
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/capabilities/plugins/detail/?id=tcap_research"));

  router.push.mockClear();
  fireEvent.change(nameBox(), { target: { value: "Changed again" } });
  fireEvent.click(screen.getByRole("button", { name: "放弃" }));
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/capabilities/plugins/detail/?id=tcap_research"));
});

it("returns to the list's Team Plugins group when the editor was opened from the list", async () => {
  renderIntl(<PluginEditorPage mode="edit" idRaw="tcap_research" fromRaw="list" />);
  await editable();
  expect(screen.getByRole("link", { name: /^插件/ }).getAttribute("href")).toBe("/capabilities/plugins/?source=team");
  fireEvent.change(nameBox(), { target: { value: "Changed" } });
  fireEvent.click(screen.getByRole("button", { name: "放弃" }));
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/capabilities/plugins/?source=team"));
});

it("says a turned-off Plugin stays off after saving", async () => {
  vi.mocked(getTeamPlugin).mockResolvedValue({ ...plugin, status: "disabled" });
  renderIntl(<PluginEditorPage mode="edit" idRaw="tcap_research" fromRaw={null} />);
  await editable();
  expect(screen.getByText("团队已关闭")).toBeTruthy();
  expect(screen.getByText("保存后仍保持关闭，需要时在插件页打开。")).toBeTruthy();
});

it("refuses a built-in Plugin and points to its page", async () => {
  renderIntl(<PluginEditorPage mode="edit" idRaw="builtin:web-research" fromRaw={null} />);
  expect(await screen.findByTestId("plugin-editor-builtin")).toBeTruthy();
  expect(screen.getByText("内置插件不能编辑")).toBeTruthy();
  expect(screen.getByRole("link", { name: "查看这个插件" }).getAttribute("href")).toBe("/capabilities/plugins/detail/?id=builtin%3Aweb-research");
  expect(getTeamPlugin).not.toHaveBeenCalled();
});

it("says when the Plugin does not exist, and when it could not be read, with a retry", async () => {
  vi.mocked(getTeamPlugin).mockRejectedValueOnce(new ApiError(404, "Not found"));
  const view = renderIntl(<PluginEditorPage mode="edit" idRaw="tcap_gone" fromRaw={null} />);
  expect(await screen.findByTestId("plugin-editor-missing")).toBeTruthy();
  view.unmount();

  renderIntl(<PluginEditorPage mode="edit" idRaw={null} fromRaw={null} />);
  expect(await screen.findByTestId("plugin-editor-missing")).toBeTruthy();
  cleanup();

  vi.mocked(getTeamPlugin).mockRejectedValueOnce(new ApiError(500, "Server error")).mockResolvedValueOnce(plugin);
  renderIntl(<PluginEditorPage mode="edit" idRaw="tcap_research" fromRaw={null} />);
  expect(await screen.findByTestId("plugin-editor-failed")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  await editable();
  expect(nameBox().value).toBe("Desk research");
});
