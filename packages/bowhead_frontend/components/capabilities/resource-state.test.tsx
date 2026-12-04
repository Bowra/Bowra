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
  setBuiltinToolTeamState: vi.fn(),
  setTeamPluginMyState: vi.fn(),
}));

function plugin(name: string, tools: string[], extra: Partial<BuiltinPluginState> = {}): BuiltinPluginState {
  return {
    name,
    version: 1,
    family: "general",
    selectable: true,
    listing: { "en-US": { name: name === "web-research" ? "Web research" : "Email", description: "Desc" } },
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
      team_plugins_my_disabled: [],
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
    vi.mocked(setBuiltinToolTeamState).mockResolvedValue();
    vi.mocked(listSources).mockResolvedValue([]);
    vi.mocked(fetchUsageSummary).mockResolvedValue({ builtin_tools: {}, builtin_plugins: {}, team_plugins: {}, external_tools: {} });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("marks a Plugin whose Tools are not configured as not ready", async () => {
    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({
      plugins: [plugin("image-generation", ["image_generate"], { ready: false, unavailable_tools: ["image_generate"] })],
      team_plugins_my_disabled: [],
    });
    authenticate("member");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    expect(await screen.findByText("Not ready")).toBeTruthy();
  });

  it("previews who is affected before a team disables a Plugin", async () => {
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    await screen.findByText("Web research");
    // "Team" and "Personal use" are named once, in the header.
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Plugin", "Contents", "In use", "Team", "Personal use", "Expand"]);
    fireEvent.click(screen.getByRole("switch", { name: "Turn “Web research” on or off for the team" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Turning off “Web research” affects 2 agents")).toBeTruthy();
    expect(within(dialog).getByText("Weekly helper")).toBeTruthy();
    expect(within(dialog).getByText("Monday digest")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(setBuiltinPluginTeamState).toHaveBeenCalledWith("web-research", true));
  });

  it("asks before turning a Plugin on for the team, naming who already includes it", async () => {
    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({
      plugins: [plugin("web-research", ["web_search"], { team_disabled: true })],
      team_plugins_my_disabled: [],
    });
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    const toggle = await screen.findByRole("switch", { name: "Turn “Web research” on or off for the team" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    const dialog = await screen.findByRole("dialog", { name: "Turn on “Web research”?" });
    expect(within(dialog).getByText("Once it's on, the team's Agents can use the Tools and Skills it brings, starting with the next run.")).toBeTruthy();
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
    await waitFor(() => expect(setBuiltinPluginTeamState).toHaveBeenCalledWith("web-research", false));
    expect(fetchDisableImpact).toHaveBeenCalledWith("builtin_plugin", "web-research");
  });

  it("applies a personal disable at once and hides the team switch from members", async () => {
    authenticate("member");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    await screen.findByText("Web research");
    expect(screen.queryByRole("switch", { name: /for the team/ })).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "Turn “Web research” on or off for me" }));
    await waitFor(() => expect(setBuiltinPluginMyState).toHaveBeenCalledWith("web-research", true));
    expect(fetchDisableImpact).not.toHaveBeenCalled();
  });

  it("shows a Plugin this deployment does not provide with both switches off, unavailable and explained", async () => {
    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({
      plugins: [plugin("web-research", ["web_search"]), plugin("email", ["google_doc_write"], { not_in_deployment: true })],
      team_plugins_my_disabled: [],
    });
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    const row = (await screen.findByText("Email")).closest("tr")!;
    const reason = within(row).getByTestId("plugin-lock-reason");
    expect(reason.textContent).toContain("This deployment doesn't provide its Tools");
    for (const name of ["Turn “Email” on or off for the team", "Turn “Email” on or off for me"]) {
      const toggle = within(row).getByRole("switch", { name });
      expect(toggle.getAttribute("aria-checked")).toBe("false");
      expect(toggle.getAttribute("aria-disabled")).toBe("true");
      expect(toggle.hasAttribute("disabled")).toBe(false);
      expect(toggle.getAttribute("aria-describedby")).toBe(reason.id);
      fireEvent.click(toggle);
    }
    expect(fetchDisableImpact).not.toHaveBeenCalled();
    expect(setBuiltinPluginTeamState).not.toHaveBeenCalled();
    expect(setBuiltinPluginMyState).not.toHaveBeenCalled();
    // A provided Plugin keeps both switches usable and has no reason line.
    const provided = screen.getByText("Web research").closest("tr")!;
    expect(within(provided).queryByTestId("plugin-lock-reason")).toBeNull();
    expect(within(provided).getByRole("switch", { name: "Turn “Web research” on or off for me" }).hasAttribute("aria-disabled")).toBe(false);
  });

  it("keeps the personal switch focusable and explained while the team has the Plugin off", async () => {
    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({
      plugins: [plugin("web-research", ["web_search"], { team_disabled: true })],
      team_plugins_my_disabled: [],
    });
    authenticate("member");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    const toggle = await screen.findByRole("switch", { name: "Turn “Web research” on or off for me" });
    expect(toggle.hasAttribute("disabled")).toBe(false);
    expect(toggle.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(toggle.getAttribute("aria-describedby")!)?.textContent).toBe(
      "Your team turned this off, so you can't turn it on for yourself.",
    );
    fireEvent.click(toggle);
    expect(setBuiltinPluginMyState).not.toHaveBeenCalled();
  });

  it("keeps team Plugin management in the page head only, with a text-only note when there are none", async () => {
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    const table = await screen.findByTestId("plugins-table");
    expect(within(table).getByText(/No team Plugins yet/)).toBeTruthy();
    expect(within(table).queryByRole("link", { name: "Manage team Plugins" })).toBeNull();
    expect(screen.getAllByRole("link", { name: "Manage team Plugins" })).toHaveLength(1);
  });

  it("lists settings Plugins in a closed group of their own with their switches", async () => {
    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({
      plugins: [
        plugin("web-research", ["web_search"]),
        plugin("settings-team-administration", [], { family: "settings", selectable: false, listing: {} }),
      ],
      team_plugins_my_disabled: [],
    });
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });

    const toggle = await screen.findByRole("button", { name: /Settings assistant only/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("1");
    expect(screen.queryByText("Team Administration Settings")).toBeNull();
    expect(screen.getByRole("rowgroup", { name: "Built-in" }).textContent).toContain("Web research");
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
      plugins: [plugin("web-research", ["web_search"]), plugin("settings-space-preferences", [], { family: "settings", selectable: false, listing: {} })],
      team_plugins_my_disabled: [],
    });
    authenticate("member");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    await screen.findByText("Web research");
    expect(screen.queryByText("Space Preferences")).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "space pref" } });
    expect(screen.getByText("Space Preferences")).toBeTruthy();
    expect(screen.queryByText("Web research")).toBeNull();
    expect(screen.getByText("1 / 2 Plugins")).toBeTruthy();
  });

  it("opens one row at a time with the Tools a Plugin brings and, for administrators, who uses it", async () => {
    vi.mocked(fetchUsageSummary).mockResolvedValue({
      builtin_tools: {},
      builtin_plugins: { "web-research": { team_agents: 1, system_agents: 3, scheduled_tasks: 0 } },
      team_plugins: {},
      external_tools: {},
    });
    authenticate("owner");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    await screen.findByText("Web research");
    const row = screen.getByText("Web research").closest("tr")!;
    await waitFor(() => expect(within(row).getByText("1 Agent")).toBeTruthy());
    expect(within(row).getByText("plus 3 built-in helpers")).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: "Expand “Web research”" }));
    const detail = screen.getByTestId("plugin-detail");
    expect(within(detail).getByText("Web Search")).toBeTruthy();
    expect(within(detail).getByText("Version 1")).toBeTruthy();
    expect(await within(detail).findByText("Weekly helper")).toBeTruthy();
    expect(fetchDisableImpact).toHaveBeenCalledWith("builtin_plugin", "web-research");
    // Opening another row closes this one.
    fireEvent.click(within(screen.getByText("Email").closest("tr")!).getByRole("button", { name: "Expand “Email”" }));
    expect(screen.getAllByTestId("plugin-detail")).toHaveLength(1);
    expect(within(screen.getByTestId("plugin-detail")).getByText("Send Email")).toBeTruthy();
  });

  it("offers Undo only after a personal disable was saved", async () => {
    vi.mocked(setBuiltinPluginMyState).mockRejectedValueOnce(new Error("offline"));
    authenticate("member");
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    await screen.findByText("Web research");
    fireEvent.click(screen.getByRole("switch", { name: "Turn “Web research” on or off for me" }));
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

    vi.mocked(fetchDisableImpact).mockRejectedValueOnce(new ApiError(403, "forbidden"));
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    fireEvent.click(within((await screen.findByText("Web research")).closest("tr")!).getByRole("button", { name: "Expand “Web research”" }));
    const refused = await within(screen.getByTestId("plugin-detail")).findByTestId("impact-state");
    expect(refused.textContent).toContain("Only team owners and administrators can see who uses it.");
    expect(within(refused).queryByRole("button", { name: "Retry" })).toBeNull();
    cleanup();

    // The server answers 404 when it no longer knows the Plugin (the reader returns null).
    vi.mocked(fetchDisableImpact).mockResolvedValueOnce(null);
    renderIntl(<CapabilityCatalogPage type="plugins" />, { locale: "en-US" });
    fireEvent.click(within((await screen.findByText("Web research")).closest("tr")!).getByRole("button", { name: "Expand “Web research”" }));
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
    // Two built-in Tools plus the always-on system capability.
    expect(await screen.findByText("3 Tools")).toBeTruthy();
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
    expect(screen.queryByRole("rowgroup", { name: "Built-in" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("rowgroup", { name: "Built-in" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Turn “Web research” on or off for the team" })).toBeTruthy();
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

    it("groups every built-in Tool by its Plugin, with knowledge management under Knowledge base", async () => {
      vi.mocked(fetchBuiltinPlugins).mockResolvedValue({
        plugins: [plugin("knowledge-management", ["kb_add_file"]), plugin("web-research", ["web_search"])],
        team_plugins_my_disabled: [],
      });
      vi.mocked(fetchBuiltinTools).mockResolvedValue([
        { name: "kb_add_file", risk: "artifact_write", enabled: true },
        { name: "web_search", risk: "read", enabled: true },
      ]);
      authenticate("owner");
      renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
      const knowledge = await screen.findByRole("rowgroup", { name: "Built-in · Knowledge base" });
      expect(within(knowledge).getByText("Add to Knowledge")).toBeTruthy();
      expect(screen.queryByRole("rowgroup", { name: /Skills/ })).toBeNull();
      // The column labels appear once, in the header.
      expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Tool", "In use", "Team switch", "Details"]);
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
      const pet = await screen.findByRole("rowgroup", { name: "External · pet" });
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
      expect(note.textContent).toContain("2 more external Tool sources are not turned on, so their Tools are not listed here.");
      expect(within(note).getByRole("link", { name: "Manage team Tool connections" }).getAttribute("href")).toBe("/team/settings/tools/");
      expect(screen.getByRole("rowgroup", { name: "External · pet" }).textContent).toContain("The whole source is turned on or off together in Manage team Tool connections");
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
      await screen.findByText("3 Tools");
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
