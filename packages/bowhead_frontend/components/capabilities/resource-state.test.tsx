import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIntl } from "@/__tests__/intl-render";
import { ApiError } from "@/lib/api-client";
import type { MeUser } from "@/lib/auth-api";
import type { AuthSessionValue } from "@/lib/auth/auth-session-context";
import { fetchCapabilityDiscoveryCatalog } from "@/lib/capability-catalog-api";
import {
  fetchBuiltinPlugins,
  fetchBuiltinTools,
  fetchDisableImpact,
  fetchUsageSummary,
  setBuiltinPluginMyState,
  setBuiltinPluginTeamState,
  setBuiltinPluginToolStates,
  setBuiltinToolTeamState,
  type BuiltinPluginState,
} from "@/lib/builtin-resources-api";
import { toast } from "@/lib/use-toast";
import { listSources, type TeamToolSourcePublic } from "@/lib/team-tool-sources-api";
import type { DiscoveryTool } from "@/lib/capability-catalog-api";
import { CapabilityCatalogPage } from "./capability-catalog-page";

const state = vi.hoisted(() => ({ query: "", session: null as AuthSessionValue | null }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(state.query), useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/auth/auth-session-context", () => ({ useOptionalAuthSession: () => state.session }));
vi.mock("@/components/shell/AppShell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/shell/Topbar", () => ({ Topbar: () => null }));
vi.mock("@/lib/capability-catalog-api", () => ({ fetchCapabilityDiscoveryCatalog: vi.fn() }));
vi.mock("@/lib/use-toast", () => ({ toast: vi.fn() }));
vi.mock("@/lib/team-tool-sources-api", () => ({ listSources: vi.fn() }));
vi.mock("@/lib/builtin-resources-api", () => ({
  fetchBuiltinPlugins: vi.fn(),
  fetchBuiltinTools: vi.fn(),
  fetchDisableImpact: vi.fn(),
  fetchUsageSummary: vi.fn(),
  setBuiltinPluginMyState: vi.fn(),
  setBuiltinPluginTeamState: vi.fn(),
  setBuiltinPluginToolStates: vi.fn(),
  setBuiltinToolTeamState: vi.fn(),
}));

const LABELS: Record<string, string> = { "web-research": "Web research", email: "Email", "knowledge-management": "Knowledge management" };

function plugin(name: string, tools: string[], extra: Partial<BuiltinPluginState> = {}): BuiltinPluginState {
  return {
    name,
    version: 1,
    family: "general",
    selectable: true,
    listing: { "en-US": { name: LABELS[name] ?? name, description: "Desc" } },
    tools,
    tool_count: tools.length,
    skill_count: 0,
    prompt_modules: [],
    availability: [],
    team_disabled: false,
    my_disabled: false,
    ...extra,
  };
}

/** A settings-assistant Plugin; its name comes from the product copy (e.g. Team Administration Settings). */
function settings(name: string, extra: Partial<BuiltinPluginState> = {}): BuiltinPluginState {
  return plugin(name, [], { family: "settings", selectable: false, listing: {}, skill_count: 1, ...extra });
}

function authenticate(role: "owner" | "member") {
  state.session = {
    me: { id: "u_1", team_id: "team_1", team_role: role, capabilities: {} } as MeUser,
    status: "authenticated",
    error: null,
    retry: vi.fn(),
    revalidateCapabilities: vi.fn(),
  };
}

describe("Capability Center resource state", () => {
  beforeEach(() => {
    vi.mocked(fetchCapabilityDiscoveryCatalog).mockResolvedValue({ tools: [], builtin_plugins: [], capabilities: [] });
    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({
      plugins: [plugin("web-research", ["web_search"]), plugin("email", ["send_email"], { version: 2 })],
    });
    vi.mocked(fetchBuiltinTools).mockResolvedValue([
      { name: "web_search", risk: "read", enabled: true },
      { name: "send_email", risk: "external_write", enabled: false },
    ]);
    vi.mocked(fetchDisableImpact).mockResolvedValue({
      kind: "builtin_plugin",
      id: "web-research",
      system_agents: [{ name: "lead" }],
      team_agents: [{ id: "ts_1", name: "weekly", display_name: "Weekly helper" }],
      scheduled_tasks: [{ id: "job_1", name: "Monday digest", agent_id: "ts_1" }],
    });
    vi.mocked(setBuiltinPluginTeamState).mockResolvedValue();
    vi.mocked(setBuiltinPluginMyState).mockResolvedValue();
    vi.mocked(setBuiltinPluginToolStates).mockResolvedValue();
    vi.mocked(setBuiltinToolTeamState).mockResolvedValue();
    vi.mocked(listSources).mockResolvedValue([]);
    vi.mocked(fetchUsageSummary).mockResolvedValue({ builtin_tools: {}, builtin_plugins: {}, team_plugins: {}, external_tools: {} });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("leaves built-in Tool groups to the Tools page and says so under the table", async () => {
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    const note = await screen.findByTestId("plugins-builtin-on-tools");
    expect(note.textContent).toContain("Built-in Tool groups are on the Tools page, with their switches.");
    expect(within(note).getByRole("link", { name: "Open Tools" }).getAttribute("href")).toBe("/capabilities/tools/");
    expect(screen.queryByText("Web research")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    // Nothing is filtered, so there is no "no matching Plugins" line, only the notes.
    expect(screen.queryByText("No matching Plugins.")).toBeNull();
  });

  it("previews who is affected before a team turns a settings Plugin off", async () => {
    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({ plugins: [settings("settings-team-administration")] });
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    const group = await screen.findByRole("button", { name: /Settings assistant only/ });
    // Only settings-assistant rows have switches, so their columns appear with them.
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Plugin", "Contents", "In use", "Expand"]);
    fireEvent.click(group);
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Plugin", "Contents", "In use", "Team", "Personal use", "Expand"]);
    fireEvent.click(screen.getByRole("switch", { name: "Turn “Team Administration Settings” on or off for the team" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Turning off “Team Administration Settings” affects 2 agents")).toBeTruthy();
    expect(within(dialog).getByText("Weekly helper")).toBeTruthy();
    expect(within(dialog).getByText("Monday digest")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(setBuiltinPluginTeamState).toHaveBeenCalledWith("settings-team-administration", true));
  });

  it("asks before turning a settings Plugin on for the team, naming who already includes it", async () => {
    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({
      plugins: [settings("settings-team-administration", { team_disabled: true })],
    });
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    fireEvent.click(await screen.findByRole("button", { name: /Settings assistant only/ }));
    const toggle = screen.getByRole("switch", { name: "Turn “Team Administration Settings” on or off for the team" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    const dialog = await screen.findByRole("dialog", { name: "Turn on “Team Administration Settings”?" });
    expect(within(dialog).getByText("Once it's on, the settings assistant can change this kind of setting for team members.")).toBeTruthy();
    expect(within(dialog).getByText("These agents already include it and start using it with their next run.")).toBeTruthy();
    expect(within(dialog).getByText("Weekly helper")).toBeTruthy();
    expect(within(dialog).getByText("Monday digest")).toBeTruthy();
    // A turn-on is not destructive: the confirm button is the primary one.
    expect(within(dialog).getByRole("button", { name: "Turn on" }).className).toContain("settings-button--primary");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(setBuiltinPluginTeamState).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(setBuiltinPluginTeamState).toHaveBeenCalledWith("settings-team-administration", false));
    expect(fetchDisableImpact).toHaveBeenCalledWith("builtin_plugin", "settings-team-administration");
  });

  it("applies a personal turn-off of a settings Plugin at once and hides the team switch from members", async () => {
    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({ plugins: [settings("settings-team-administration")] });
    authenticate("member");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    fireEvent.click(await screen.findByRole("button", { name: /Settings assistant only/ }));
    expect(screen.queryByRole("switch", { name: /for the team/ })).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "Turn “Team Administration Settings” on or off for me" }));
    await waitFor(() => expect(setBuiltinPluginMyState).toHaveBeenCalledWith("settings-team-administration", true));
    expect(fetchDisableImpact).not.toHaveBeenCalled();
  });

  it("keeps the personal switch focusable and explained while the team has the settings Plugin off", async () => {
    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({ plugins: [settings("settings-team-administration", { team_disabled: true })] });
    authenticate("member");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    fireEvent.click(await screen.findByRole("button", { name: /Settings assistant only/ }));
    const toggle = screen.getByRole("switch", { name: "Turn “Team Administration Settings” on or off for me" });
    expect(toggle.hasAttribute("disabled")).toBe(false);
    expect(toggle.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(toggle.getAttribute("aria-describedby")!)?.textContent).toBe(
      "Your team turned this off, so you can't turn it on for yourself.",
    );
    fireEvent.click(toggle);
    expect(setBuiltinPluginMyState).not.toHaveBeenCalled();
  });

  it("offers team Plugin management as the 团队插件 tab to owners only, with a text-only note when there are none", async () => {
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    const table = await screen.findByTestId("plugins-table");
    expect(within(table).getByText(/No team Plugins yet/)).toBeTruthy();
    const tabs = screen.getByTestId("plugins-page-tabs");
    expect(within(tabs).getByRole("link", { name: "Team Plugins" }).getAttribute("href")).toBe("/capabilities/plugins/team/");
    expect(within(tabs).getByRole("link", { name: "All Plugins" }).getAttribute("aria-current")).toBe("page");
    // The tab replaces the head's management button.
    expect(screen.queryByRole("link", { name: "Manage team Plugins" })).toBeNull();
    cleanup();
    authenticate("member");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    await screen.findByTestId("plugins-table");
    expect(screen.queryByTestId("plugins-page-tabs")).toBeNull();
  });

  it("lists settings Plugins in a closed group of their own with their switches", async () => {
    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({
      plugins: [
        plugin("web-research", ["web_search"]),
        settings("settings-team-administration"),
      ],
    });
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });

    const toggle = await screen.findByRole("button", { name: /Settings assistant only/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("1");
    expect(screen.queryByText("Team Administration Settings")).toBeNull();
    // General built-in Plugins are Tool groups on the Tools page.
    expect(screen.queryByText("Web research")).toBeNull();
    // No empty Team group: a note under the table says where team Plugins will appear.
    expect(screen.queryByRole("rowgroup", { name: "Team" })).toBeNull();
    fireEvent.click(toggle);
    const row = screen.getByText("Team Administration Settings").closest("tr")!;
    expect(screen.queryByText("settings-team-administration")).toBeNull();
    // The switches decide which settings forms the assistant may open, so they stay.
    expect(within(row).getByRole("switch", { name: /“Team Administration Settings” on or off for the team/ })).toBeTruthy();
    fireEvent.click(within(row).getByRole("switch", { name: "Turn “Team Administration Settings” on or off for me" }));
    await waitFor(() => expect(setBuiltinPluginMyState).toHaveBeenCalledWith("settings-team-administration", true));
  });

  it("opens the settings group when a search matches one of its Plugins", async () => {
    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({
      plugins: [settings("settings-team-administration"), settings("settings-space-preferences")],
    });
    authenticate("member");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    await screen.findByRole("button", { name: /Settings assistant only/ });
    expect(screen.queryByText("Space Preferences")).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "space pref" } });
    expect(screen.getByText("Space Preferences")).toBeTruthy();
    expect(screen.queryByText("Team Administration Settings")).toBeNull();
    expect(screen.getByText("1 / 2 Plugins")).toBeTruthy();
  });

  it("opens one row at a time with its version and, for administrators, who uses it", async () => {
    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({
      plugins: [settings("settings-team-administration"), settings("settings-space-preferences", { version: 4 })],
    });
    vi.mocked(fetchUsageSummary).mockResolvedValue({
      builtin_tools: {},
      builtin_plugins: { "settings-team-administration": { team_agents: 0, system_agents: 1, scheduled_tasks: 0 } },
      team_plugins: {},
      external_tools: {},
    });
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    fireEvent.click(await screen.findByRole("button", { name: /Settings assistant only/ }));
    const row = screen.getByText("Team Administration Settings").closest("tr")!;
    await waitFor(() => expect(within(row).getByText("1 built-in helper")).toBeTruthy());
    fireEvent.click(within(row).getByRole("button", { name: "Expand “Team Administration Settings”" }));
    const detail = screen.getByTestId("plugin-detail");
    expect(within(detail).getByText("Version 1")).toBeTruthy();
    expect(await within(detail).findByText("Weekly helper")).toBeTruthy();
    expect(fetchDisableImpact).toHaveBeenCalledWith("builtin_plugin", "settings-team-administration");
    // Opening another row closes this one.
    fireEvent.click(within(screen.getByText("Space Preferences").closest("tr")!).getByRole("button", { name: "Expand “Space Preferences”" }));
    expect(screen.getAllByTestId("plugin-detail")).toHaveLength(1);
    expect(within(screen.getByTestId("plugin-detail")).getByText("Version 4")).toBeTruthy();
  });

  it("offers Undo only after a personal turn-off was saved", async () => {
    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({ plugins: [settings("settings-team-administration")] });
    vi.mocked(setBuiltinPluginMyState).mockRejectedValueOnce(new Error("offline"));
    authenticate("member");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    fireEvent.click(await screen.findByRole("button", { name: /Settings assistant only/ }));
    fireEvent.click(screen.getByRole("switch", { name: "Turn “Team Administration Settings” on or off for me" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith({ kind: "error", text: "Couldn't save. Try again." }));
    expect(vi.mocked(toast).mock.calls.some(([arg]) => (arg as { undo?: boolean }).undo)).toBe(false);
  });

  it("asks an administrator once, with the risk, before turning on a high-risk Tool", async () => {
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
    const toggle = await screen.findByRole("switch", { name: "Turn “Send Email” on or off" });
    fireEvent.click(toggle);
    const dialog = await screen.findByRole("dialog", { name: "Turn on “Send Email”?" });
    // The availability sentence and the risks share one confirmation, so nothing asks twice.
    expect(within(dialog).getByText(/the team's Agents can use this Tool/)).toBeTruthy();
    expect(within(dialog).getByText("Every call is recorded in the audit log.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Turn on" }));
    await waitFor(() =>
      expect(setBuiltinToolTeamState).toHaveBeenCalledWith("send_email", { enabled: true, acknowledge_risk: true }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks before turning a Tool on for the team, without risks for a read-only Tool", async () => {
    vi.mocked(fetchBuiltinTools).mockResolvedValue([
      { name: "web_search", risk: "read", enabled: false },
      { name: "send_email", risk: "external_write", enabled: false },
    ]);
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
    fireEvent.click(await screen.findByRole("switch", { name: "Turn “Web Search” on or off" }));
    const dialog = await screen.findByRole("dialog", { name: "Turn on “Web Search”?" });
    expect(within(dialog).getByText(/the team's Agents can use this Tool/)).toBeTruthy();
    expect(within(dialog).getByText("Weekly helper")).toBeTruthy();
    expect(within(dialog).queryByText("Every call is recorded in the audit log.")).toBeNull();
    expect(setBuiltinToolTeamState).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Turn on" }));
    await waitFor(() =>
      expect(setBuiltinToolTeamState).toHaveBeenCalledWith("web_search", { enabled: true, acknowledge_risk: false }),
    );
  });

  it("shows Tool details with who uses it and no per-call confirmation setting", async () => {
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
    fireEvent.click(await screen.findByRole("button", { name: "Details for “Web Search”" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Agents and scheduled tasks using it")).toBeTruthy();
    expect(await within(dialog).findByText("Weekly helper")).toBeTruthy();
    // Once a user grants access nothing asks again, so there is no "Always confirm" setting.
    expect(within(dialog).queryByRole("checkbox", { name: /Always confirm/ })).toBeNull();
    expect(fetchDisableImpact).toHaveBeenCalledWith("builtin_tool", "web_search");
  });

  it("says which part of who-uses-it failed in the Tool drawer, and retries in place", async () => {
    vi.mocked(fetchDisableImpact).mockRejectedValueOnce(new ApiError(500, "secret server detail"));
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
    fireEvent.click(await screen.findByRole("button", { name: "Details for “Web Search”" }));
    const dialog = await screen.findByRole("dialog");
    const failed = await within(dialog).findByTestId("impact-state");
    expect(failed.textContent).toContain("The server couldn't return which Agents and scheduled tasks use it.");
    expect(dialog.textContent).not.toContain("secret server detail");
    expect(dialog.textContent).not.toContain("Couldn't load who is affected");
    fireEvent.click(within(failed).getByRole("button", { name: "Retry" }));
    expect(await within(dialog).findByText("Weekly helper")).toBeTruthy();
    expect(within(dialog).queryByTestId("impact-state")).toBeNull();
    expect(fetchDisableImpact).toHaveBeenCalledTimes(2);
  });

  it("tells a connection failure apart from a refused or missing who-uses-it read", async () => {
    vi.mocked(fetchDisableImpact).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
    fireEvent.click(await screen.findByRole("button", { name: "Details for “Web Search”" }));
    const offline = await within(await screen.findByRole("dialog")).findByTestId("impact-state");
    expect(offline.textContent).toContain("Couldn't reach the server");
    expect(within(offline).getByRole("button", { name: "Retry" })).toBeTruthy();
    cleanup();

    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({ plugins: [settings("settings-team-administration")] });
    vi.mocked(fetchDisableImpact).mockRejectedValueOnce(new ApiError(403, "forbidden"));
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    fireEvent.click(await screen.findByRole("button", { name: /Settings assistant only/ }));
    fireEvent.click(within(screen.getByText("Team Administration Settings").closest("tr")!).getByRole("button", { name: "Expand “Team Administration Settings”" }));
    const refused = await within(screen.getByTestId("plugin-detail")).findByTestId("impact-state");
    expect(refused.textContent).toContain("Only team owners and administrators can see who uses it.");
    expect(within(refused).queryByRole("button", { name: "Retry" })).toBeNull();
    cleanup();

    // The server answers 404 when it no longer knows the Plugin (the reader returns null).
    vi.mocked(fetchDisableImpact).mockResolvedValueOnce(null);
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    fireEvent.click(await screen.findByRole("button", { name: /Settings assistant only/ }));
    fireEvent.click(within(screen.getByText("Team Administration Settings").closest("tr")!).getByRole("button", { name: "Expand “Team Administration Settings”" }));
    const missing = await within(screen.getByTestId("plugin-detail")).findByTestId("impact-state");
    expect(missing.textContent).toContain("Couldn't find its usage");
    expect(within(missing).queryByRole("button")).toBeNull();
  });

  it("leaves Google Workspace Tools out of the Tools page while the feature is off", async () => {
    vi.mocked(fetchBuiltinTools).mockResolvedValue([
      { name: "web_search", risk: "read", enabled: true },
      { name: "send_email", risk: "external_write", enabled: true },
      { name: "google_doc_write", risk: "external_write", enabled: false },
    ]);
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
    // Two built-in Tools plus the always-on system capability; the count names its parts.
    expect(await screen.findByText("3 Tools: built-in 2 · system capabilities 1")).toBeTruthy();
    expect(screen.queryByText(/Google/)).toBeNull();
  });

  it("waits for the Plugin state, and explains a failed state load with a retry", async () => {
    // On 116 the catalog answered about two seconds before the Plugin state; until then the page listed
    // only the settings-assistant Plugins, as Built-in Plugins one could choose for an Agent.
    let answer!: (value: null) => void;
    vi.mocked(fetchBuiltinPlugins).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    vi.mocked(fetchCapabilityDiscoveryCatalog).mockResolvedValue({
      tools: [],
      builtin_plugins: [{ id: "builtin:settings-space-preferences@5", name: "settings-space-preferences", tool_count: 7, skill_count: 1 }],
      capabilities: [],
    });
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    await waitFor(() => expect(fetchCapabilityDiscoveryCatalog).toHaveBeenCalled());
    expect(await screen.findByRole("status")).toBeTruthy();
    expect(screen.queryByText("Space Preferences")).toBeNull();
    answer(null);
    expect((await screen.findByRole("alert")).textContent).toContain("Unable to load capabilities");
    expect(screen.queryByTestId("plugins-table")).toBeNull();
    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({ plugins: [settings("settings-space-preferences")] });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("button", { name: /Settings assistant only/ })).toBeTruthy();
    expect(screen.getByTestId("plugins-builtin-on-tools")).toBeTruthy();
  });

  describe("Tools page", () => {
    const external = (name: string, source: string, extra: Partial<DiscoveryTool> = {}): DiscoveryTool => ({
      stable_ref: `teammcp.${source}.${name}`,
      display_name: name,
      description: `${name} description`,
      display_name_en: name,
      description_en: `${name} description`,
      display_name_de: "",
      description_de: "",
      display_name_fr: "",
      description_fr: "",
      source_kind: "team_mcp",
      source_display_name: source,
      risk: "read",
      selectable: true,
      locked_reason: null,
      ...extra,
    });

    const rowOf = (name: string) => screen.getByText(name, { selector: "span" }).closest("tr") as HTMLElement;

    it("groups every built-in Tool under the built-in Plugin that brings it", async () => {
      vi.mocked(fetchBuiltinPlugins).mockResolvedValue({
        plugins: [plugin("knowledge-management", ["kb_add_file"]), plugin("web-research", ["web_search"]), settings("settings-space-preferences")],
      });
      vi.mocked(fetchBuiltinTools).mockResolvedValue([
        { name: "kb_add_file", risk: "artifact_write", enabled: true },
        { name: "web_search", risk: "read", enabled: true },
      ]);
      authenticate("owner");
      renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
      const knowledge = await screen.findByRole("rowgroup", { name: "Knowledge management · Built-in Plugin" });
      expect(within(knowledge).getByText("Add to Knowledge")).toBeTruthy();
      expect(within(knowledge).getByText("Can be added to an Agent as a whole")).toBeTruthy();
      expect(screen.getByRole("rowgroup", { name: "Web research · Built-in Plugin" })).toBeTruthy();
      // The column labels appear once, in the header.
      expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Tool", "In use", "Team switch", "Details"]);
    });

    it("turns a built-in group off for the team after previewing who is affected", async () => {
      authenticate("owner");
      renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
      const toggle = await screen.findByRole("switch", { name: "Turn all Tools of “Web research” on or off for the team" });
      expect(toggle.getAttribute("aria-checked")).toBe("true");
      fireEvent.click(toggle);
      const dialog = await screen.findByRole("dialog", { name: "Turn off “Web research”?" });
      expect(within(dialog).getByText("These Tools are removed from every Agent, also where they were added one by one.")).toBeTruthy();
      expect(within(dialog).getByText("Weekly helper")).toBeTruthy();
      fireEvent.click(within(dialog).getByRole("button", { name: "Turn off" }));
      await waitFor(() => expect(setBuiltinPluginToolStates).toHaveBeenCalledWith("web-research", { enabled: false, acknowledge_risk: false }));
      expect(fetchDisableImpact).toHaveBeenCalledWith("builtin_plugin", "web-research");
    });

    it("names the risks once before turning on a group with a Tool that writes externally", async () => {
      authenticate("owner");
      renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
      const toggle = await screen.findByRole("switch", { name: "Turn all Tools of “Email” on or off for the team" });
      expect(toggle.getAttribute("aria-checked")).toBe("false");
      fireEvent.click(toggle);
      const dialog = await screen.findByRole("dialog", { name: "Turn on “Email”?" });
      expect(within(dialog).getByText("Once it's on, the team's Agents can use every Tool in this group, starting with the next run.")).toBeTruthy();
      expect(within(dialog).getByText("Every call is recorded in the audit log.")).toBeTruthy();
      fireEvent.click(within(dialog).getByRole("button", { name: "Turn on" }));
      await waitFor(() => expect(setBuiltinPluginToolStates).toHaveBeenCalledWith("email", { enabled: true, acknowledge_risk: true }));
    });

    it("shows a partly-on group as off with its count, and no group switch while filtering or for members", async () => {
      vi.mocked(fetchBuiltinPlugins).mockResolvedValue({ plugins: [plugin("web-research", ["web_search", "web_fetch"])] });
      vi.mocked(fetchBuiltinTools).mockResolvedValue([
        { name: "web_search", risk: "read", enabled: true },
        { name: "web_fetch", risk: "read", enabled: false },
      ]);
      authenticate("owner");
      renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
      const toggle = await screen.findByRole("switch", { name: "Turn all Tools of “Web research” on or off for the team" });
      expect(toggle.getAttribute("aria-checked")).toBe("false");
      expect(screen.getByText("1 of 2 on")).toBeTruthy();
      // A search shows part of the group, so the switch for all of it waits for the whole list.
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "search" } });
      expect(screen.queryByRole("switch", { name: /Turn all Tools of/ })).toBeNull();
      cleanup();
      authenticate("member");
      renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
      await screen.findByRole("rowgroup", { name: "Web research · Built-in Plugin" });
      expect(screen.queryByRole("switch")).toBeNull();
    });

    it("lists external Tools under their source, with a badge only on rows that have one and the reason a locked one can't be added", async () => {
      vi.mocked(fetchCapabilityDiscoveryCatalog).mockResolvedValue({
        builtin_plugins: [],
        capabilities: [],
        tools: [
          external("findPets", "pet"),
          external("addPet", "pet", { risk: "external_write", selectable: false, locked_reason: "approval_executor_unavailable" }),
          external("execute_workflow", "n8n", { risk: "destructive" }),
        ],
      });
      authenticate("member");
      renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
      const pet = await screen.findByRole("rowgroup", { name: "Team connection · pet" });
      expect(within(pet).getAllByRole("row")).toHaveLength(3);
      const addPet = rowOf("addPet");
      expect(within(addPet).getByText("Writes externally")).toBeTruthy();
      expect(within(addPet).getByText("Can't be added to Agents")).toBeTruthy();
      expect(within(addPet).getByText("This deployment can't confirm this kind of write yet, so it can't be added to Agents.")).toBeTruthy();
      expect(rowOf("findPets").textContent).toBe("findPetsfindPets description");
      expect(within(rowOf("execute_workflow")).getByText("Destructive")).toBeTruthy();
      // Members get neither the usage nor the switch column, and are not told about sources they cannot manage.
      expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Tool", "Details"]);
      expect(listSources).not.toHaveBeenCalled();
      expect(fetchUsageSummary).not.toHaveBeenCalled();
    });

    it("lists a Team Plugin's copies of a connection's Tools as their own run, and counts them apart", async () => {
      const copy = (operation: string, name: string, zh: string) =>
        external(`notion_knowledge_${operation}_initial`, "Notion", { display_name: name, display_name_en: name, display_name_zh: zh, description_zh: "", plugin_template: "notion_knowledge" });
      vi.mocked(fetchCapabilityDiscoveryCatalog).mockResolvedValue({
        builtin_plugins: [],
        capabilities: [],
        tools: [copy("search", "Search Notion content", "搜索 Notion 内容"), external("notion-fetch", "Notion"), copy("fetch", "Read a Notion page", "读取 Notion 页面")],
      });
      authenticate("owner");
      renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
      const notion = await screen.findByRole("rowgroup", { name: "Team connection · Notion" });
      expect(notion.textContent).toContain("1 from the service · 2 added by Plugins");
      const rows = within(notion).getAllByRole("row").map((row) => row.textContent ?? "");
      // The connection's own Tool first, then the Plugin's copies under their label.
      expect(rows[1]).toContain("notion-fetch");
      expect(rows[2]).toBe("Added by the Plugin “Notion Team Knowledge” · 2 · uses this connection’s account");
      expect(rows.slice(3).map((text) => text.startsWith("Search Notion content") || text.startsWith("Read a Notion page"))).toEqual([true, true]);
      expect(screen.getByText("6 Tools: built-in 2 · system capabilities 1 · team connections 3 (2 added by Plugins)")).toBeTruthy();
      cleanup();
      authenticate("owner");
      renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "zh-CN" });
      expect(await screen.findByText("搜索 Notion 内容")).toBeTruthy();
    });

    it("labels Tools only built-in helpers use, keeps their Team switch, and says why in the drawer", async () => {
      vi.mocked(fetchBuiltinPlugins).mockResolvedValue({ plugins: [plugin("web-research", ["web_search"])] });
      vi.mocked(fetchBuiltinTools).mockResolvedValue([
        { name: "web_search", risk: "read", enabled: true, agent_selectable: true },
        { name: "get_current_user", risk: "read", enabled: true, agent_selectable: false },
      ]);
      authenticate("owner");
      renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
      await screen.findByText("Web Search");
      const helperOnly = screen.getAllByRole("row").find((row) => row.textContent?.includes("Built-in helpers only")) as HTMLElement;
      expect(helperOnly).toBeTruthy();
      expect(within(helperOnly).getByRole("switch")).toBeTruthy();
      expect(within(rowOf("Web Search")).queryByText("Built-in helpers only")).toBeNull();
      fireEvent.click(screen.getByTestId("tools-state-filter"));
      fireEvent.click(await screen.findByRole("menuitemradio", { name: "Built-in helpers only" }));
      expect(screen.queryByText("Web Search")).toBeNull();
      const filtered = screen.getAllByRole("row").find((row) => row.textContent?.includes("Built-in helpers only")) as HTMLElement;
      fireEvent.click(within(filtered).getByRole("button", { name: /details/i }));
      expect(await screen.findByText("Only built-in helpers use this Tool. Agents your team builds can't add it.")).toBeTruthy();
    });

    it("tells administrators how many sources are not on, since the catalog leaves their Tools out", async () => {
      vi.mocked(fetchCapabilityDiscoveryCatalog).mockResolvedValue({ builtin_plugins: [], capabilities: [], tools: [external("findPets", "pet")] });
      vi.mocked(listSources).mockResolvedValue([
        { id: "ots_1", status: "enabled" },
        { id: "ots_2", status: "disabled" },
        { id: "ots_3", status: "disabled" },
      ] as TeamToolSourcePublic[]);
      authenticate("owner");
      renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
      const note = await screen.findByRole("note");
      expect(note.textContent).toContain("2 more team connections are not turned on, so their Tools are not listed here.");
      expect(within(note).getByRole("link", { name: "Manage team connections" }).getAttribute("href")).toBe("/connections/team/");
      expect(screen.getByRole("rowgroup", { name: "Team connection · pet" }).textContent).toContain("The whole connection is turned on or off together under Connections › Team Connections");
    });

    it("shows members a state only for Tools the team turned off, and the system capabilities as always on", async () => {
      authenticate("member");
      renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
      await screen.findByText("Send Email");
      expect(within(rowOf("Send Email")).getByText("Off for the team")).toBeTruthy();
      expect(within(rowOf("Web Search")).queryByText("Off for the team")).toBeNull();
      expect(screen.queryByRole("switch")).toBeNull();
      const system = screen.getByRole("rowgroup", { name: "System capabilities" });
      expect(within(system).getByText("Find conversation results")).toBeTruthy();
      expect(within(system).getByText("Always on")).toBeTruthy();
    });

    it("counts matches out of the total while searching or filtering, and says when nothing matches", async () => {
      authenticate("owner");
      renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
      await screen.findByText("3 Tools: built-in 2 · system capabilities 1");
      fireEvent.change(screen.getByRole("searchbox", { name: "Search Tools" }), { target: { value: "web" } });
      expect(screen.getByText("1 / 3 Tools")).toBeTruthy();
      fireEvent.change(screen.getByRole("searchbox", { name: "Search Tools" }), { target: { value: "" } });
      fireEvent.click(screen.getByTestId("tools-risk-filter"));
      fireEvent.click(await screen.findByRole("menuitemradio", { name: "Writes externally" }));
      expect(screen.getByText("1 / 3 Tools")).toBeTruthy();
      expect(screen.queryByText("Web Search")).toBeNull();
      fireEvent.change(screen.getByRole("searchbox", { name: "Search Tools" }), { target: { value: "zzz-no-tool" } });
      expect(screen.getByText("No Tools match your search.")).toBeTruthy();
    });

    it("says what a built-in Tool still needs, with the place to fix it for whoever can", async () => {
      vi.mocked(fetchBuiltinTools).mockResolvedValue([
        { name: "web_search", risk: "read", enabled: true, readiness: { state: "ready", reason: null } },
        { name: "send_email", risk: "external_write", enabled: true, readiness: { state: "needs_team_setup", reason: "email_service_not_configured" } },
      ]);
      authenticate("owner");
      const view = renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
      await screen.findByText("Send Email");
      const email = rowOf("Send Email");
      expect(within(email).getByText("Needs setup")).toBeTruthy();
      expect(within(email).getByText(/Needs your team to set up the email service\./)).toBeTruthy();
      expect(within(email).getByRole("link", { name: "Set up" }).getAttribute("href")).toBe("/team/settings/email-service/");
      expect(within(rowOf("Web Search")).queryByText(/Needs/)).toBeNull();
      view.unmount();

      authenticate("member");
      renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
      await screen.findByText("Send Email");
      const memberEmail = rowOf("Send Email");
      expect(within(memberEmail).getByText(/Ask a team owner or administrator\./)).toBeTruthy();
      expect(within(memberEmail).queryByRole("link")).toBeNull();
    });

    it("shows administrators who uses each Tool, and explains a usage read that failed", async () => {
      vi.mocked(fetchCapabilityDiscoveryCatalog).mockResolvedValue({
        builtin_plugins: [],
        capabilities: [],
        tools: [external("search_docs", "Docs", { stable_ref: "teammcp.tts_docs.search_docs" })],
      });
      vi.mocked(listSources).mockResolvedValue([
        { id: "tts_docs", status: "enabled", usage_summary: { builtin_helpers: "can_use" } },
      ] as TeamToolSourcePublic[]);
      vi.mocked(fetchUsageSummary)
        .mockRejectedValueOnce(new Error("secret transport detail"))
        .mockResolvedValue({
          builtin_tools: { web_search: { team_agents: 2, system_agents: 1, scheduled_tasks: 1 }, send_email: { team_agents: 0, system_agents: 0, scheduled_tasks: 0 } },
          builtin_plugins: {},
          team_plugins: {},
          external_tools: { "teammcp.tts_docs.search_docs": { team_agents: 1, system_agents: 0, scheduled_tasks: 0 } },
        });
      authenticate("owner");
      renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
      expect(await screen.findByText("Usage can't be read right now.")).toBeTruthy();
      expect(screen.queryByText("secret transport detail")).toBeNull();
      expect(screen.queryByRole("columnheader", { name: "In use" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await waitFor(() => expect(within(rowOf("Web Search")).getByText("2 Agents")).toBeTruthy());
      expect(within(rowOf("Web Search")).getByText("plus 1 built-in helper · 1 scheduled task")).toBeTruthy();
      // Nothing uses Send Email: its usage cell stays empty instead of saying so.
      expect(rowOf("Send Email").querySelectorAll("td")[1].textContent).toBe("");
      expect(within(rowOf("search_docs")).getByText("1 Agent")).toBeTruthy();
      expect(within(rowOf("search_docs")).getByText("Built-in helpers can use it")).toBeTruthy();
    });
  });
});
