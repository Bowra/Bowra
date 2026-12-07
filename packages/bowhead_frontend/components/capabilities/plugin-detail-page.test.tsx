import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIntl } from "@/__tests__/intl-render";
import { getAgentAuthoringCatalog, type AgentAuthoringCatalog } from "@/lib/agents-api";
import { ApiError } from "@/lib/api-client";
import type { MeUser } from "@/lib/auth-api";
import type { AuthSessionValue } from "@/lib/auth/auth-session-context";
import {
  fetchBuiltinPlugins,
  fetchBuiltinTools,
  fetchDisableImpact,
  fetchUsageDetail,
  fetchUsageSummary,
  setBuiltinPluginToolStates,
  type BuiltinPluginState,
  type UsageDetail,
} from "@/lib/builtin-resources-api";
import { deleteTeamPlugin, getTeamPlugin, listTeamPluginRevisions, setTeamPluginEnabled, type TeamPlugin } from "@/lib/team-plugins-api";
import { toast } from "@/lib/use-toast";
import { PluginDetailPage } from "./plugin-detail-page";

const state = vi.hoisted(() => ({ session: null as AuthSessionValue | null }));
const pushMock = vi.fn();
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push: pushMock, replace: vi.fn() }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: pushMock, replace: vi.fn(), prefetch: vi.fn() }) }));
vi.mock("@/lib/auth/auth-session-context", () => ({ useOptionalAuthSession: () => state.session }));
vi.mock("@/components/shell/AppShell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/shell/Topbar", () => ({ Topbar: () => null }));
vi.mock("@/lib/use-toast", () => ({ toast: vi.fn() }));
vi.mock("@/lib/agents-api", () => ({ getAgentAuthoringCatalog: vi.fn() }));
vi.mock("@/lib/team-plugins-api", () => ({
  getTeamPlugin: vi.fn(),
  listTeamPluginRevisions: vi.fn(),
  setTeamPluginEnabled: vi.fn(),
  deleteTeamPlugin: vi.fn(),
}));
vi.mock("@/lib/builtin-resources-api", () => ({
  fetchBuiltinPlugins: vi.fn(),
  fetchBuiltinTools: vi.fn(),
  fetchDisableImpact: vi.fn(),
  fetchUsageDetail: vi.fn(),
  fetchUsageSummary: vi.fn(),
  setBuiltinPluginToolStates: vi.fn(),
  setBuiltinToolTeamState: vi.fn(),
}));

function authenticate(role: "owner" | "member") {
  state.session = {
    me: { id: "u_1", team_id: "team_1", team_role: role, capabilities: {} } as MeUser,
    status: "authenticated",
    error: null,
    retry: vi.fn(),
    revalidateCapabilities: vi.fn(),
  };
}

const webResearch: BuiltinPluginState = {
  name: "web-research",
  version: 3,
  family: "general",
  selectable: true,
  listing: { "en-US": { name: "Web research", description: "Search and read the web" } },
  tools: ["web_search", "web_fetch"],
  tool_count: 2,
  skill_count: 0,
  skill_ids: [],
  prompt_modules: [],
  availability: [],
  team_disabled: false,
};
const settingsPlugin: BuiltinPluginState = { ...webResearch, name: "people-settings", family: "settings", tools: [] };

const plugin: TeamPlugin = {
  id: "tcap_research",
  team_id: "team_1",
  name: "Desk research",
  description: "Search and cite",
  status: "active",
  revision: 2,
  row_version: 3,
  content_hash: "h",
  tool_refs: ["web_search", "teammcp.tsrc_shop.orders"],
  skill_grants: [
    { skill_ref: { kind: "team", id: "team:oskill_notes", name: "notes" }, permissions: ["read"], revision: "sha256:x", distribution: "reference" },
  ],
  agent_count: 1,
  created_at: "2026-11-01T08:00:00+00:00",
  revision_created_at: "2026-12-01T08:00:00+00:00",
  revision_created_by: "u_2",
  revision_created_by_name: "Ana",
};

const catalog = {
  tools: [
    { stable_ref: "web_search", display_name: "web_search", description: "", source_kind: "native", source_display_name: null, capability_classes: [], risk: "read", selectable: true, locked_reason: null, approval_required: false, confirmation_summary: null },
    { stable_ref: "teammcp.tsrc_shop.orders", display_name: "List orders", description: "Orders by day", source_kind: "team_mcp", source_display_name: "Shop", connection_id: "tsrc_shop", capability_classes: [], risk: "read", selectable: true, locked_reason: null, approval_required: true, confirmation_summary: null },
  ],
  skills: [
    {
      name: "notes",
      display_name: "Team notes",
      description: "How we write notes",
      source_kind: "team",
      linked_tools: ["web_search", "send_email"],
      allowed_audiences: ["teamwide"],
      grant: plugin.skill_grants[0],
      author_name: "Ben",
      approved_at: "2026-10-17T00:00:00+00:00",
    },
  ],
} as unknown as AgentAuthoringCatalog;

const usage: UsageDetail = {
  kind: "team_plugin",
  id: "tcap_research",
  agents: [
    { id: "tsa_weekly", kind: "team", name: "weekly", display_name: "Weekly helper", description: "Writes the weekly", owner_user_id: "u_3", owner_name: "Cai", href: "/agents/detail/?id=tsa_weekly", runs_30d: 12, last_run_at: "2026-12-05T08:00:00+00:00", schedule_count: 1 },
    { id: "tsa_private", kind: "team", name: "private", display_name: "Private helper", description: "", owner_user_id: "u_4", owner_name: null, href: null, runs_30d: 0, last_run_at: null, schedule_count: 0 },
  ],
  schedules: [
    { id: "job_1", name: "Monday digest", agent_id: "tsa_weekly", agent_name: "Weekly helper", cron: "0 9 * * 1", tz: "UTC", next_run_at: "2026-12-07T09:00:00+00:00", last_run_at: null, failure_count: 2, owner_user_id: "u_3", owner_name: "Cai" },
  ],
  totals: { team_agents: 2, system_agents: 1, scheduled_tasks: 1, runs_30d: 12, last_run_at: "2026-12-05T08:00:00+00:00" },
};

function open(id: string) {
  return renderIntl(<PluginDetailPage refRaw={id} />, { locale: "en-US" });
}

beforeEach(() => {
  vi.mocked(getTeamPlugin).mockResolvedValue(plugin);
  vi.mocked(fetchBuiltinPlugins).mockResolvedValue({ plugins: [webResearch, settingsPlugin] });
  vi.mocked(fetchBuiltinTools).mockResolvedValue([
    { name: "web_search", risk: "read", enabled: true, readiness: { state: "ready", reason: null } },
    { name: "web_fetch", risk: "read", enabled: false, readiness: { state: "ready", reason: null } },
  ]);
  vi.mocked(getAgentAuthoringCatalog).mockResolvedValue(catalog);
  vi.mocked(fetchUsageDetail).mockResolvedValue(usage);
  vi.mocked(fetchUsageSummary).mockResolvedValue({ builtin_tools: { web_search: { team_agents: 4, system_agents: 0, scheduled_tasks: 0 } }, builtin_plugins: {}, team_plugins: {}, external_tools: {} });
  vi.mocked(fetchDisableImpact).mockResolvedValue({ kind: "team_plugin", id: "tcap_research", system_agents: [], team_agents: [{ id: "tsa_weekly", name: "weekly", display_name: "Weekly helper" }], scheduled_tasks: [] });
  vi.mocked(listTeamPluginRevisions).mockResolvedValue({
    items: [
      {
        revision: 2,
        current: true,
        created_at: "2026-12-01T08:00:00+00:00",
        created_by: "u_2",
        created_by_name: "Ana",
        name: "Desk research",
        change: { kind: "changed", tools_added: ["teammcp.tsrc_shop.orders"], tools_removed: [], skills_added: [], skills_removed: [], skills_updated: ["team:oskill_notes"], renamed_from: "Research", description_changed: false },
      },
    ],
    next_before: 2,
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  state.session = null;
});

describe("Plugin detail page", () => {
  it("shows an administrator a Team Plugin's state, contents, who uses it and its history", async () => {
    authenticate("owner");
    open("tcap_research");
    expect(await screen.findByRole("heading", { level: 1, name: "Desk research" })).toBeTruthy();
    const head = screen.getByRole("banner");
    expect(within(head).getByText("Team Plugin")).toBeTruthy();
    expect(within(head).getByRole("link", { name: "Edit" }).getAttribute("href")).toBe("/capabilities/plugins/edit/?id=tcap_research");
    expect((within(head).getByRole("switch", { name: "Turn “Desk research” on or off for the team" }) as HTMLElement).getAttribute("aria-checked")).toBe("true");

    const tiles = screen.getByLabelText("Plugin overview");
    expect(within(tiles).getByText("Version 2")).toBeTruthy();
    expect(within(tiles).getByText(/Changed by Ana/)).toBeTruthy();
    expect(await within(tiles).findByText("Agents · 1 built-in helper · 1 scheduled task")).toBeTruthy();

    const tools = await screen.findByTestId("plugin-tools");
    const search = within(tools).getByText("Web Search").closest("tr")!;
    expect(within(search).getByRole("link", { name: "Web research · Built-in Plugin" }).getAttribute("href")).toBe("/capabilities/plugins/detail/?id=builtin%3Aweb-research");
    const orders = within(tools).getByText("List orders").closest("tr")!;
    expect(within(orders).getByRole("link", { name: "Shop · Team connection" }).getAttribute("href")).toContain("connection=tsrc_shop");
    expect(within(orders).getByText("The person who started the run confirms each call")).toBeTruthy();

    const skills = screen.getByTestId("plugin-skills");
    const notes = within(skills).getByText("Team notes").closest("tr")!;
    expect(within(notes).getByText("Ben")).toBeTruthy();
    expect(within(notes).getByText(/^Approved /)).toBeTruthy();
    expect(within(notes).getByText("Not in this Plugin; the Agent has to include it separately")).toBeTruthy();

    const people = screen.getByTestId("plugin-usage");
    expect(within(people).getByRole("link", { name: "Weekly helper" }).getAttribute("href")).toBe("/agents/detail/?id=tsa_weekly");
    expect(within(within(people).getByText("Private helper").closest("tr")!).getByText("You don't have access to open this Agent")).toBeTruthy();
    const digest = within(people).getByText("Monday digest").closest("tr")!;
    expect(within(digest).getByText(/Every Mon at/)).toBeTruthy();
    expect(within(digest).getByText("Failed 2 times in a row")).toBeTruthy();
    expect(fetchUsageDetail).toHaveBeenCalledWith("team_plugin", "tcap_research");

    const history = await screen.findByTestId("plugin-history");
    expect(await within(history).findByText("Added “List orders”; Updated “Team notes”; Renamed from “Research”")).toBeTruthy();
    expect(within(history).getByText("Current")).toBeTruthy();
    vi.mocked(listTeamPluginRevisions).mockResolvedValueOnce({
      items: [{ revision: 1, current: false, created_at: "2026-11-01T08:00:00+00:00", created_by: "u_2", created_by_name: "Ana", name: "Research", change: { kind: "created", tools: 1, skills: 1 } }],
      next_before: null,
    });
    await act(async () => fireEvent.click(within(history).getByRole("button", { name: "Show earlier" })));
    expect(listTeamPluginRevisions).toHaveBeenLastCalledWith("tcap_research", 2);
    expect(await within(history).findByText("Created: 1 Tool · 1 Skill")).toBeTruthy();
  });

  it("shows a member the contents without the switch, usage or history", async () => {
    authenticate("member");
    vi.mocked(getAgentAuthoringCatalog).mockResolvedValue({ ...catalog, skills: [{ ...catalog.skills[0], approved_at: undefined }] } as AgentAuthoringCatalog);
    open("tcap_research");
    expect(await screen.findByRole("heading", { level: 1, name: "Desk research" })).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
    const skills = await screen.findByTestId("plugin-skills");
    expect(within(skills).getByText("Reviewed")).toBeTruthy();
    expect(screen.queryByTestId("plugin-usage")).toBeNull();
    expect(screen.queryByTestId("plugin-history")).toBeNull();
    expect(fetchUsageDetail).not.toHaveBeenCalled();
    expect(listTeamPluginRevisions).not.toHaveBeenCalled();
  });

  it("says a Plugin can't be found for an unknown or settings-assistant id and offers the way back", async () => {
    authenticate("member");
    vi.mocked(getTeamPlugin).mockRejectedValue(new ApiError(404, "capability_not_found"));
    open("tcap_gone");
    const missing = await screen.findByTestId("plugin-detail-missing");
    expect(within(missing).getByText("This Plugin can't be found")).toBeTruthy();
    expect(within(missing).getByRole("link", { name: "Back to Plugins" }).getAttribute("href")).toBe("/capabilities/plugins/");
    cleanup();
    open("builtin:people-settings");
    expect(await screen.findByTestId("plugin-detail-missing")).toBeTruthy();
  });

  it("asks before turning a Team Plugin off, names who loses it, and reloads after saving", async () => {
    authenticate("owner");
    vi.mocked(setTeamPluginEnabled).mockResolvedValue({ ...plugin, status: "disabled" });
    open("tcap_research");
    fireEvent.click(await screen.findByRole("switch", { name: "Turn “Desk research” on or off for the team" }));
    const dialog = await screen.findByRole("dialog", { name: "Turning off “Desk research” affects 1 agents" });
    expect(within(dialog).getByText("Weekly helper")).toBeTruthy();
    // Nothing is saving while the question is open.
    expect(screen.getByRole("switch", { name: "Turn “Desk research” on or off for the team", hidden: true }).getAttribute("aria-busy")).toBeNull();
    vi.mocked(getTeamPlugin).mockResolvedValue({ ...plugin, status: "disabled" });
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Turn off" })));
    expect(setTeamPluginEnabled).toHaveBeenCalledWith("tcap_research", 3, false);
    await waitFor(() => expect(within(screen.getByRole("banner")).getAllByText("Off for the team").length).toBeGreaterThan(0));
  });

  it("deletes after confirmation and returns to Plugins with a note", async () => {
    authenticate("owner");
    vi.mocked(deleteTeamPlugin).mockResolvedValue(undefined);
    open("tcap_research");
    fireEvent.click(await screen.findByRole("button", { name: "More actions for “Desk research”" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Delete/ }));
    const dialog = await screen.findByRole("dialog", { name: "Permanently delete Desk research?" });
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Delete" })));
    expect(deleteTeamPlugin).toHaveBeenCalledWith("tcap_research", 3);
    expect(toast).toHaveBeenCalledWith({ kind: "success", text: "Deleted “Desk research”" });
    expect(pushMock).toHaveBeenCalledWith("/capabilities/plugins/");
  });

  it("shows a built-in Plugin with its group switch, the Tools page's counts and how each Agent gets it", async () => {
    authenticate("owner");
    vi.mocked(fetchUsageDetail).mockResolvedValue({
      ...usage,
      kind: "builtin_plugin",
      id: "web-research",
      agents: [{ ...usage.agents[0], via: { kind: "team_plugin", id: "tcap_research", name: "Desk research" } }],
      schedules: [],
    });
    open("builtin:web-research");
    expect(await screen.findByRole("heading", { level: 1, name: "Web research" })).toBeTruthy();
    const head = screen.getByRole("banner");
    expect(within(head).getByText("Built-in Plugin")).toBeTruthy();
    const group = within(head).getByRole("switch", { name: "Turn all Tools of “Web research” on or off for the team" });
    expect(group.getAttribute("aria-checked")).toBe("false");
    expect(within(head).getAllByText("1 of 2 on").length).toBeGreaterThan(0);
    expect(within(screen.getByLabelText("Plugin overview")).getByText("1 of 2 on")).toBeTruthy();
    expect(within(screen.getByLabelText("Plugin overview")).getByText("Version 3")).toBeTruthy();

    const tools = await screen.findByTestId("plugin-tools");
    expect(within(tools).queryByText("Source")).toBeNull();
    expect(within(within(tools).getByText("Web Search").closest("tr")!).getByText("4 Agents")).toBeTruthy();
    expect(within(tools).getByRole("switch", { name: "Turn “Web Search” on or off" })).toBeTruthy();
    expect(within(await screen.findByTestId("plugin-usage")).getByText("Through Team Plugin “Desk research”")).toBeTruthy();
    expect(fetchUsageDetail).toHaveBeenCalledWith("builtin_plugin", "web-research");

    vi.mocked(fetchDisableImpact).mockResolvedValue(null);
    vi.mocked(setBuiltinPluginToolStates).mockResolvedValue(undefined);
    fireEvent.click(group);
    const dialog = await screen.findByRole("dialog");
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Turn on" })));
    expect(setBuiltinPluginToolStates).toHaveBeenCalledWith("web-research", { enabled: true, acknowledge_risk: false });
  });

  it("keeps the page when the contents or usage cannot be read and retries each on its own", async () => {
    authenticate("owner");
    vi.mocked(getAgentAuthoringCatalog).mockRejectedValueOnce(new ApiError(500, "boom"));
    vi.mocked(fetchUsageDetail).mockRejectedValueOnce(new ApiError(500, "boom"));
    open("tcap_research");
    const contents = await screen.findByTestId("plugin-contents-failed");
    expect(within(contents).getByText("Couldn't load the names and states of its Tools and Skills.")).toBeTruthy();
    const people = await screen.findByTestId("plugin-usage-failed");
    expect(screen.getByRole("heading", { level: 1, name: "Desk research" })).toBeTruthy();
    expect(within(screen.getByLabelText("Plugin overview")).getAllByText("—").length).toBeGreaterThan(0);
    await act(async () => fireEvent.click(within(contents).getByRole("button", { name: "Retry" })));
    expect(await screen.findByTestId("plugin-tools")).toBeTruthy();
    await act(async () => fireEvent.click(within(people).getByRole("button", { name: "Retry" })));
    expect(await within(screen.getByTestId("plugin-usage")).findByRole("link", { name: "Weekly helper" })).toBeTruthy();
  });

  it("says the Plugin could not be read and retries", async () => {
    authenticate("member");
    vi.mocked(getTeamPlugin).mockRejectedValueOnce(new ApiError(500, "boom"));
    open("tcap_research");
    const failed = await screen.findByTestId("plugin-detail-failed");
    expect(within(failed).getByText("Couldn't load this Plugin")).toBeTruthy();
    await act(async () => fireEvent.click(within(failed).getByRole("button", { name: "Retry" })));
    expect(await screen.findByRole("heading", { level: 1, name: "Desk research" })).toBeTruthy();
  });
});
