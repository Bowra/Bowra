import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIntl } from "@/__tests__/intl-render";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en-US.json";
import { ApiError } from "@/lib/api-client";
import type { MeUser } from "@/lib/auth-api";
import type { AuthSessionValue } from "@/lib/auth/auth-session-context";
import { fetchCapabilityDiscoveryCatalog } from "@/lib/capability-catalog-api";
import {
  fetchBuiltinPlugins,
  fetchBuiltinToolLastChange,
  fetchBuiltinTools,
  fetchDisableImpact,
  fetchUsageSummary,
  setBuiltinPluginTeamState,
  setBuiltinPluginToolStates,
  setBuiltinToolTeamState,
  type BuiltinPluginState,
} from "@/lib/builtin-resources-api";
import { toast } from "@/lib/use-toast";
import { listSources, type TeamToolSourcePublic } from "@/lib/team-tool-sources-api";
import { personalMcpApi, type PersonalMcpConnection, type PersonalMcpTool } from "@/lib/personal-mcp-api";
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
vi.mock("@/lib/personal-mcp-api", () => ({ personalMcpApi: vi.fn() }));
vi.mock("@/lib/builtin-resources-api", () => ({
  fetchBuiltinPlugins: vi.fn(),
  fetchBuiltinToolLastChange: vi.fn(),
  fetchBuiltinTools: vi.fn(),
  fetchDisableImpact: vi.fn(),
  fetchUsageSummary: vi.fn(),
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
    ...extra,
  };
}

/** A settings-assistant Plugin; its name comes from the product copy (e.g. Team Administration Settings). */
function settings(name: string, extra: Partial<BuiltinPluginState> = {}): BuiltinPluginState {
  return plugin(name, [], { family: "settings", selectable: false, listing: {}, skill_count: 1, ...extra });
}

function authenticate(role: "owner" | "member", capabilities: MeUser["capabilities"] = {}) {
  state.session = {
    me: { id: "u_1", team_id: "team_1", team_role: role, capabilities } as MeUser,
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
    vi.mocked(setBuiltinPluginToolStates).mockResolvedValue();
    vi.mocked(setBuiltinToolTeamState).mockResolvedValue();
    vi.mocked(fetchBuiltinToolLastChange).mockResolvedValue(null);
    vi.mocked(listSources).mockResolvedValue([]);
    vi.mocked(fetchUsageSummary).mockResolvedValue({ builtin_tools: {}, builtin_plugins: {}, team_plugins: {}, external_tools: {} });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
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
    expect(within(dialog).getByRole("heading", { name: "Who uses it" })).toBeTruthy();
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
    renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
    fireEvent.click(await screen.findByRole("button", { name: "Details for “Web Search”" }));
    const refused = await within(await screen.findByRole("dialog")).findByTestId("impact-state");
    expect(refused.textContent).toContain("Only team owners and administrators can see who uses it.");
    expect(within(refused).queryByRole("button", { name: "Retry" })).toBeNull();
    cleanup();

    // The server answers 404 when it no longer knows the resource (the reader returns null).
    vi.mocked(fetchDisableImpact).mockResolvedValueOnce(null);
    renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
    fireEvent.click(await screen.findByRole("button", { name: "Details for “Web Search”" }));
    const missing = await within(await screen.findByRole("dialog")).findByTestId("impact-state");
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
      expect(within(addPet).getByText("Changes external systems")).toBeTruthy();
      expect(within(addPet).getByText("Can't be added to Agents")).toBeTruthy();
      expect(within(addPet).getByText("This deployment can't confirm this kind of write yet, so it can't be added to Agents.")).toBeTruthy();
      expect(rowOf("findPets").textContent).toBe("findPetsfindPets description");
      expect(within(rowOf("execute_workflow")).getByText("Deletes or overwrites")).toBeTruthy();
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
      fireEvent.click(await screen.findByRole("menuitemradio", { name: "Built-in helpers only · 1" }));
      expect(screen.queryByText("Web Search")).toBeNull();
      const filtered = screen.getAllByRole("row").find((row) => row.textContent?.includes("Built-in helpers only")) as HTMLElement;
      fireEvent.click(within(filtered).getByRole("button", { name: /details/i }));
      expect(await screen.findByText("Only built-in helpers use this Tool. Agents your team builds can't add it.")).toBeTruthy();
    });

    describe("states and drawer (S4)", () => {
      // Earlier tests leave their drawer and filters in the address.
      beforeEach(() => window.history.replaceState({}, "", "/"));
      afterEach(() => window.history.replaceState({}, "", "/"));
      const facts = (extra: Partial<DiscoveryTool> = {}): Partial<DiscoveryTool> => ({
        operation_id: null,
        method: null,
        risk_source: "mcp_annotation",
        requester_confirms: false,
        category_confirmable: false,
        category_needs_reconfirmation: false,
        description_edited: false,
        connection: { account: "none", workspace_name: null, attention: null },
        ...extra,
      });

      it("marks each row with one state and filters by what needs attention, with counts", async () => {
        const ended = { account: "oauth" as const, workspace_name: "Acme", attention: "sign_in_ended" as const };
        vi.mocked(fetchCapabilityDiscoveryCatalog).mockResolvedValue({
          builtin_plugins: [],
          capabilities: [],
          tools: [
            external("findPets", "pet", facts()),
            external("run", "flows", facts({ risk: "destructive", requester_confirms: true })),
            external("lookup", "flows", facts({ category_needs_reconfirmation: true })),
            external("pages", "wiki", facts({ connection: ended })),
          ],
        });
        vi.mocked(fetchBuiltinTools).mockResolvedValue([
          { name: "web_search", risk: "read", enabled: true },
          { name: "send_email", risk: "external_write", enabled: true, requester_confirms: true },
        ]);
        authenticate("owner");
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        await screen.findByText("findPets");
        expect(within(rowOf("Send Email")).getByText("Requester confirms each call")).toBeTruthy();
        expect(within(rowOf("run")).getByText("Requester confirms each call")).toBeTruthy();
        expect(within(rowOf("lookup")).getByText("Needs reconfirmation")).toBeTruthy();
        expect(within(rowOf("pages")).getByText("Connection needs attention")).toBeTruthy();
        // The connection's group says it too, with the way to the connection.
        const wiki = screen.getByRole("rowgroup", { name: "Team connection · wiki" });
        expect(within(within(wiki).getAllByRole("row")[0]).getByText("Connection needs attention")).toBeTruthy();
        expect(rowOf("findPets").textContent).toBe("findPetsfindPets description");

        fireEvent.click(screen.getByTestId("tools-state-filter"));
        const menu = await screen.findByRole("menu");
        expect(within(menu).getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual([
          "All that need attention · 2",
          "Connection needs attention · 1",
          "Needs reconfirmation · 1",
          "Requester confirms each call · 2",
          "Usable · 3",
        ]);
        fireEvent.click(within(menu).getByRole("menuitemradio", { name: "All that need attention · 2" }));
        expect(screen.getByText("2 need attention · 7 tools in all")).toBeTruthy();
        expect(screen.queryByText("findPets")).toBeNull();
        await waitFor(() => expect(window.location.search).toBe("?state=attention"));
        fireEvent.click(screen.getByTestId("tools-state-filter"));
        fireEvent.click(await screen.findByRole("menuitem", { name: "Show all states" }));
        expect(await screen.findByText("findPets")).toBeTruthy();
      });

      it("answers the four questions for a member and adds who uses it and the switch record for an administrator", async () => {
        vi.mocked(fetchBuiltinToolLastChange).mockResolvedValue({ enabled: false, at: "2026-12-01T09:30:00Z", actor_name: "Ada" });
        vi.mocked(fetchBuiltinTools).mockResolvedValue([
          { name: "web_search", risk: "read", enabled: false },
          { name: "send_email", risk: "external_write", enabled: true, requester_confirms: true },
        ]);
        authenticate("member");
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        fireEvent.click(await screen.findByRole("button", { name: "Details for “Web Search”" }));
        let dialog = await screen.findByRole("dialog");
        // The drawer title is a heading too; the sections follow it.
        expect(within(dialog).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
          "Web Search",
          "What it does",
          "Where it comes from",
          "Can it be used",
          "What a call does",
        ]);
        expect(within(dialog).getByText("The team turned this Tool off. If you need it, ask a team owner or administrator.")).toBeTruthy();
        expect(within(dialog).getByText("Built-in Plugin “Web research”")).toBeTruthy();
        expect(within(dialog).queryByRole("switch")).toBeNull();
        expect(fetchBuiltinToolLastChange).not.toHaveBeenCalled();
        cleanup();

        authenticate("owner");
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        fireEvent.click(await screen.findByRole("button", { name: "Details for “Web Search”" }));
        dialog = await screen.findByRole("dialog");
        expect(within(dialog).getByRole("switch", { name: "Turn “Web Search” on or off" })).toBeTruthy();
        expect(within(dialog).getByText("On for the team")).toBeTruthy();
        expect(within(dialog).getByRole("heading", { name: "Who uses it" })).toBeTruthy();
        expect(await within(dialog).findByText(/^Ada turned it off on /)).toBeTruthy();
        expect(fetchBuiltinToolLastChange).toHaveBeenCalledWith("web_search");
        cleanup();

        // send_email waits for the requester on every send.
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        fireEvent.click(await screen.findByRole("button", { name: "Details for “Send Email”" }));
        dialog = await screen.findByRole("dialog");
        expect(within(dialog).getByText("Can be used. Before each call, the member who started the task is asked in the chat to confirm what it will do.")).toBeTruthy();
        expect(within(dialog).getByText("Changes data in an outside system. Before each call, the member who started the task is asked to confirm.")).toBeTruthy();
      });

      it("describes a connection's Tool with the service's words, its account and the next step for its category", async () => {
        vi.mocked(fetchCapabilityDiscoveryCatalog).mockResolvedValue({
          builtin_plugins: [],
          capabilities: [],
          tools: [
            external("lookup", "flows", {
              ...facts({ operation_id: "lookup_v2", description_edited: true, category_confirmable: true, connection: { account: "oauth", workspace_name: "Acme", attention: null } }),
              risk: "unknown",
              risk_source: "unknown_default",
              selectable: false,
              locked_reason: "risk_metadata_unknown",
            }),
            external("addPet", "pet", {
              ...facts({ operation_id: "addPet", method: "POST", path: "/pet", risk_source: "openapi_method" }),
              risk: "external_write",
              selectable: false,
              locked_reason: "approval_executor_unavailable",
            }),
          ],
        });
        authenticate("owner");
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        fireEvent.click(await screen.findByRole("button", { name: "Details for “lookup”" }));
        let dialog = await screen.findByRole("dialog");
        expect(within(dialog).getByText("The team’s rewrite of the description (what Agents read)")).toBeTruthy();
        expect(within(dialog).getByText("lookup_v2")).toBeTruthy();
        expect(within(dialog).getByText("Whose account: an account the team shares (Notion workspace: Acme)")).toBeTruthy();
        expect(within(dialog).getByText(/Once its category is confirmed it can be added to Agents/)).toBeTruthy();
        const back = encodeURIComponent("/capabilities/tools/?tool=teammcp.flows.lookup");
        // Offered once, with the reason.
        expect(within(dialog).getByRole("link", { name: "Confirm Tool categories" }).getAttribute("href")).toBe(`/connections/team/?connection=flows&action=category&back=${back}`);
        expect(within(dialog).getByRole("link", { name: "Choose Tools" }).getAttribute("href")).toBe(`/connections/team/?connection=flows&action=tools&back=${back}`);
        fireEvent.click(within(dialog).getByRole("button", { name: /close/i }));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

        fireEvent.click(screen.getByRole("button", { name: "Details for “addPet”" }));
        dialog = await screen.findByRole("dialog");
        expect(within(dialog).getByText("POST /pet")).toBeTruthy();
        expect(within(dialog).getByText(/nobody in the team can change that/)).toBeTruthy();
        expect(within(dialog).getByText("The category follows the HTTP method.")).toBeTruthy();
        expect(within(dialog).queryByRole("link", { name: "Confirm Tool categories" })).toBeNull();
      });

      it("says why a Team switch was not saved where it was used, and refreshes after someone else's change", async () => {
        vi.mocked(setBuiltinToolTeamState).mockRejectedValueOnce(new ApiError(409, "conflict", { code: "setting_changed_concurrently" }));
        authenticate("owner");
        const onChanged = vi.mocked(fetchBuiltinTools);
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        fireEvent.click(await screen.findByRole("button", { name: "Details for “Web Search”" }));
        const dialog = await screen.findByRole("dialog");
        fireEvent.click(within(dialog).getByRole("switch", { name: "Turn “Web Search” on or off" }));
        const confirm = await screen.findByRole("dialog", { name: "Turn off “Web Search”?" });
        fireEvent.click(within(confirm).getByRole("button", { name: "Turn off" }));
        const notice = await within(dialog).findByTestId("error-notice");
        expect(notice.textContent).toContain("someone else just changed the Tool switches");
        const reads = onChanged.mock.calls.length;
        fireEvent.click(within(notice).getByRole("button", { name: "Refresh" }));
        await waitFor(() => expect(onChanged.mock.calls.length).toBeGreaterThan(reads));
        expect(toast).not.toHaveBeenCalled();
        cleanup();

        // A group switch failure shows above the table, with Try again.
        vi.mocked(setBuiltinPluginToolStates).mockRejectedValueOnce(new ApiError(500, "secret server detail")).mockResolvedValueOnce();
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        fireEvent.click(await screen.findByRole("switch", { name: "Turn all Tools of “Web research” on or off for the team" }));
        fireEvent.click(within(await screen.findByRole("dialog", { name: "Turn off “Web research”?" })).getByRole("button", { name: "Turn off" }));
        const failed = await screen.findByTestId("error-notice");
        expect(failed.textContent).toContain("The switch for “Web research” was not saved, for an unknown reason.");
        expect(failed.textContent).not.toContain("secret server detail");
        fireEvent.click(within(failed).getByRole("button", { name: "Try again" }));
        await waitFor(() => expect(setBuiltinPluginToolStates).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(screen.queryByTestId("error-notice")).toBeNull());
      });
    });

    describe("my connection Tools (S5)", () => {
      beforeEach(() => window.history.replaceState({}, "", "/capabilities/tools/"));
      afterEach(() => {
        state.query = "";
        window.history.replaceState({}, "", "/");
      });
      const tool = (id: string, name: string, extra: Partial<PersonalMcpTool> = {}): PersonalMcpTool => ({
        id,
        remote_name: name,
        description: `${name} description`,
        risk: "unknown",
        selected: 1,
        schema_digest: "d",
        ...extra,
      });
      const connection = (id: string, name: string, extra: Partial<PersonalMcpConnection>): PersonalMcpConnection => ({
        id,
        name,
        endpoint: `https://${id}.example/mcp`,
        auth_type: "oauth",
        provider_host: "idp.example",
        status: "ready",
        version: 1,
        tools: [],
        ...extra,
      });
      const mine = (): PersonalMcpConnection[] => [
        connection("pcm_notes", "Notes", {
          tools: [tool("pmt_search", "search_notes"), tool("pmt_delete", "delete_notes", { selected: 0 }), tool("pmt_list", "list_notes", { risk: "read" })],
        }),
        connection("pcm_tracker", "Tracker", { status: "needs_reauth", tools: [tool("pmt_issue", "file_issue")] }),
        connection("pcm_off", "Paused", { status: "disabled", tools: [tool("pmt_hidden", "hidden_tool")] }),
      ];
      const withTeamTool = () =>
        vi.mocked(fetchCapabilityDiscoveryCatalog).mockResolvedValue({ builtin_plugins: [], capabilities: [], tools: [external("findPets", "pet")] });

      it("lists the viewer's selected Tools after the team's, without usage or switches, and links to sign in again", async () => {
        withTeamTool();
        vi.mocked(personalMcpApi).mockResolvedValue({ connections: mine() });
        authenticate("owner", { personal_mcp: true });
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        await screen.findByText("search_notes");
        const groups = screen.getAllByRole("rowgroup", { name: /connection · / }).map((group) => group.getAttribute("aria-label"));
        expect(groups).toEqual(["Team connection · pet", "My connection · Notes", "My connection · Tracker"]);
        // Only selected Tools of connections the owner has not turned off.
        expect(screen.queryByText("delete_notes")).toBeNull();
        expect(screen.queryByText("hidden_tool")).toBeNull();
        expect(within(rowOf("search_notes")).getByText("Requester confirms each call")).toBeTruthy();
        // Unverified risk is not a warning (Tools management interaction design 3).
        const unverified = within(rowOf("search_notes")).getByText("Risk unverified");
        expect(unverified.className).toContain("ui-badge--neutral");
        // A Tool stored as read-only runs without asking, so its row is plain.
        expect(rowOf("list_notes").textContent).toBe("list_noteslist_notes description");
        expect(within(rowOf("file_issue")).getByText("Connection needs attention")).toBeTruthy();
        // An administrator gets no usage or switch for someone's own Tools.
        expect(within(rowOf("search_notes")).queryByRole("switch")).toBeNull();
        expect(within(rowOf("search_notes")).queryByRole("button", { name: /In use|Not used/ })).toBeNull();

        const notes = screen.getByRole("rowgroup", { name: "My connection · Notes" });
        const notesHead = within(notes).getAllByRole("row")[0];
        expect(within(notesHead).getByText(/Only you can see it/)).toBeTruthy();
        expect(within(notesHead).getByRole("link", { name: "Manage" }).getAttribute("href")).toBe(
          "/connections/?connection=pcm_notes&back=%2Fcapabilities%2Ftools%2F",
        );
        const trackerHead = within(screen.getByRole("rowgroup", { name: "My connection · Tracker" })).getAllByRole("row")[0];
        // The problem leads the group's note, and its badge follows the title.
        expect(within(trackerHead).getByText(/^Sign-in expired · Only you can see it/)).toBeTruthy();
        expect(within(trackerHead).getByText("Connection needs attention")).toBeTruthy();
        expect(within(trackerHead).getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(
          "/connections/?connection=pcm_tracker&action=signin&back=%2Fcapabilities%2Ftools%2F",
        );
        expect(screen.getByText(/my connections 3/)).toBeTruthy();
      });

      it("filters to the viewer's connections or one of them", async () => {
        withTeamTool();
        vi.mocked(personalMcpApi).mockResolvedValue({ connections: mine() });
        state.query = "source=mine";
        authenticate("member", { personal_mcp: true });
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        expect(await screen.findByText("search_notes")).toBeTruthy();
        expect(screen.getByText("file_issue")).toBeTruthy();
        expect(screen.queryByText("findPets")).toBeNull();
        cleanup();

        state.query = "source=pcm_tracker";
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        expect(await screen.findByText("file_issue")).toBeTruthy();
        expect(screen.queryByText("search_notes")).toBeNull();
        fireEvent.click(screen.getByTestId("tools-source-filter"));
        const options = within(await screen.findByRole("menu")).getAllByRole("menuitemradio").map((item) => item.textContent);
        expect(options).toContain("My connections");
        expect(options.indexOf("Team connections")).toBeLessThan(options.indexOf("My connections"));
        expect(options.slice(-2)).toEqual(["My connection · Notes", "My connection · Tracker"]);
      });

      it("answers the four questions for an own Tool, with whose account it uses and nothing about who uses it", async () => {
        withTeamTool();
        vi.mocked(personalMcpApi).mockResolvedValue({ connections: mine() });
        authenticate("owner", { personal_mcp: true });
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        fireEvent.click(await screen.findByRole("button", { name: "Details for “search_notes”" }));
        let dialog = await screen.findByRole("dialog");
        expect(within(dialog).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
          "search_notes",
          "What it does",
          "Where it comes from",
          "Can it be used",
          "What a call does",
        ]);
        expect(within(dialog).getByText("search_notes description")).toBeTruthy();
        expect(within(dialog).getByText(/Your connection “Notes”; only you can see it\./)).toBeTruthy();
        expect(within(dialog).getByText("Whose account: your own (signed in at idp.example)")).toBeTruthy();
        expect(within(dialog).getByText(/Available when you run your own Agents/)).toBeTruthy();
        expect(within(dialog).getByText(/Before each call you are asked in the chat to confirm/)).toBeTruthy();
        expect(within(dialog).getByText(/every Tool counts as Risk unverified/)).toBeTruthy();
        expect(within(dialog).queryByRole("switch")).toBeNull();
        expect(window.location.search).toBe("?tool=pmt_search");
        fireEvent.click(within(dialog).getByRole("button", { name: /Close/ }));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

        fireEvent.click(screen.getByRole("button", { name: "Details for “file_issue”" }));
        dialog = await screen.findByRole("dialog");
        expect(within(dialog).getByText(/This connection's sign-in has ended/)).toBeTruthy();
        expect(within(dialog).getAllByRole("link", { name: "Sign in" })[0].getAttribute("href")).toContain("connection=pcm_tracker&action=signin");
      });

      it("keeps the page working when the viewer's connections cannot be read, and retries only that read", async () => {
        withTeamTool();
        vi.mocked(personalMcpApi).mockRejectedValueOnce(new ApiError(500, "boom")).mockResolvedValue({ connections: mine() });
        authenticate("member", { personal_mcp: true });
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        const note = await screen.findByText(/Your connections can't be read right now/);
        expect(screen.getByText("findPets")).toBeTruthy();
        fireEvent.click(within(note).getByRole("button", { name: "Retry" }));
        expect(await screen.findByText("search_notes")).toBeTruthy();
        expect(personalMcpApi).toHaveBeenCalledTimes(2);
        expect(fetchCapabilityDiscoveryCatalog).toHaveBeenCalledTimes(1);
        expect(screen.queryByText(/Your connections can't be read right now/)).toBeNull();
      });

      it("reads nothing without personal connections and gives members the 我的连接 header link", async () => {
        withTeamTool();
        authenticate("member");
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        await screen.findByText("findPets");
        expect(personalMcpApi).not.toHaveBeenCalled();
        expect(screen.queryByRole("link", { name: "My connections" })).toBeNull();
        cleanup();

        vi.mocked(personalMcpApi).mockResolvedValue({ connections: [] });
        authenticate("member", { personal_mcp: true });
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        await screen.findByText("findPets");
        expect(screen.getByRole("link", { name: "My connections" }).getAttribute("href")).toBe("/connections/");
        cleanup();

        authenticate("owner", { personal_mcp: true });
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        await screen.findByText("findPets");
        expect(screen.queryByRole("link", { name: "My connections" })).toBeNull();
      });
    });

    describe("address", () => {
      afterEach(() => {
        state.query = "";
        window.history.replaceState({}, "", "/");
      });
      const visit = (search: string) => {
        state.query = search;
        window.history.replaceState({}, "", `/capabilities/tools/${search ? `?${search}` : ""}`);
      };

      it("starts from the filters in the address and keeps later changes there without new history entries", async () => {
        visit("state=team_off&risk=bogus");
        authenticate("owner");
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        await screen.findByText("Send Email");
        expect(screen.queryByText("Web Search")).toBeNull();
        // An unknown value reads as All and leaves the address.
        await waitFor(() => expect(window.location.search).toBe("?state=team_off"));
        const entries = window.history.length;
        fireEvent.change(screen.getByRole("searchbox", { name: "Search Tools" }), { target: { value: "send" } });
        await waitFor(() => expect(window.location.search).toBe("?q=send&state=team_off"));
        expect(window.history.length).toBe(entries);
      });

      it("follows the address when in-app navigation changes it, such as the sidebar's Tools while filtered", async () => {
        visit("state=team_off");
        authenticate("owner");
        const view = renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        await screen.findByText("Send Email");
        expect(screen.queryByText("Web Search")).toBeNull();

        visit("");
        // A new element, so the page renders again and reads the changed address.
        view.rerender(<NextIntlClientProvider locale="en-US" messages={enMessages}><CapabilityCatalogPage type="tools" /></NextIntlClientProvider>);
        expect(await screen.findByText("Web Search")).toBeTruthy();
      });

      it("opens the Tool a link names, and adds one history entry when a row's details open", async () => {
        visit("tool=web_search");
        authenticate("owner");
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        expect(within(await screen.findByRole("dialog")).getAllByText("Web Search").length).toBeGreaterThan(0);
        cleanup();

        visit("");
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        const entries = window.history.length;
        fireEvent.click(await screen.findByRole("button", { name: "Details for “Send Email”" }));
        await screen.findByRole("dialog");
        expect(window.location.search).toBe("?tool=send_email");
        expect(window.history.length).toBe(entries + 1);
      });

      it("says a linked Tool is missing, offers its connection to administrators, and forgets it on dismiss", async () => {
        vi.mocked(fetchCapabilityDiscoveryCatalog).mockResolvedValue({ builtin_plugins: [], capabilities: [], tools: [external("findPets", "pet")] });
        vi.mocked(listSources).mockResolvedValue([{ id: "pet", name: "Pet store", status: "enabled" }] as TeamToolSourcePublic[]);
        visit("tool=teammcp.pet.gone");
        authenticate("owner");
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        const banner = await screen.findByTestId("tools-unknown-tool");
        expect(banner.textContent).toContain("The Tool teammcp.pet.gone isn't in this list");
        const back = encodeURIComponent("/capabilities/tools/?tool=teammcp.pet.gone");
        expect((await within(banner).findByRole("link", { name: "View the Pet store connection" })).getAttribute("href")).toBe(`/connections/team/?connection=pet&back=${back}`);
        expect(within(banner).getByRole("link", { name: "Manage team connections" })).toBeTruthy();
        // Each connection's group leads to that connection on the team tab.
        const group = screen.getByRole("rowgroup", { name: "Team connection · pet" });
        expect(within(group).getByRole("link", { name: "Manage connection" }).getAttribute("href")).toBe(`/connections/team/?connection=pet&back=${back}`);

        fireEvent.click(within(banner).getByRole("button", { name: "Dismiss" }));
        expect(screen.queryByTestId("tools-unknown-tool")).toBeNull();
        expect(window.location.search).toBe("");
      });

      it("gives members the missing-Tool text without team links", async () => {
        vi.mocked(fetchCapabilityDiscoveryCatalog).mockResolvedValue({ builtin_plugins: [], capabilities: [], tools: [external("findPets", "pet")] });
        visit("tool=teammcp.pet.gone");
        authenticate("member");
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        const banner = await screen.findByTestId("tools-unknown-tool");
        expect(within(banner).queryByRole("link")).toBeNull();
        expect(within(screen.getByRole("rowgroup", { name: "Team connection · pet" })).queryByRole("link")).toBeNull();
      });

      it("narrows to one connection or to all team connections from the source filter", async () => {
        vi.mocked(fetchCapabilityDiscoveryCatalog).mockResolvedValue({
          builtin_plugins: [],
          capabilities: [],
          tools: [external("findPets", "pet"), external("execute_workflow", "n8n")],
        });
        visit("source=pet");
        authenticate("member");
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        await screen.findByText("findPets");
        expect(screen.queryByText("execute_workflow")).toBeNull();
        expect(screen.queryByText("Web Search")).toBeNull();
        cleanup();

        visit("source=team");
        renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
        await screen.findByText("findPets");
        expect(screen.getByText("execute_workflow")).toBeTruthy();
        expect(screen.queryByText("Web Search")).toBeNull();
      });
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
      fireEvent.click(await screen.findByRole("menuitemradio", { name: "Changes external systems" }));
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

    it("shows who uses a connection Tool in its drawer, with how each Agent got it", async () => {
      vi.mocked(fetchCapabilityDiscoveryCatalog).mockResolvedValue({
        builtin_plugins: [],
        capabilities: [],
        tools: [external("search_docs", "Docs", { stable_ref: "teammcp.tts_docs.search_docs" })],
      });
      vi.mocked(listSources).mockResolvedValue([{ id: "tts_docs", status: "enabled" }] as TeamToolSourcePublic[]);
      vi.mocked(fetchDisableImpact).mockResolvedValue({
        kind: "external_tool",
        id: "teammcp.tts_docs.search_docs",
        system_agents: [],
        team_agents: [{ id: "osa_docs", name: "docs", display_name: "Docs reader", href: null, via: [{ kind: "connection", id: "tts_docs" }] }],
        disabled_team_agents: [],
        scheduled_tasks: [],
        builtin_helpers: true,
      });
      authenticate("owner");
      renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
      fireEvent.click(await screen.findByRole("button", { name: "Details for “search_docs”" }));
      const dialog = await screen.findByRole("dialog");
      expect(await within(dialog).findByText("Docs reader")).toBeTruthy();
      expect(within(dialog).getByText(/Through its connection/)).toBeTruthy();
      expect(within(dialog).getByText(/Built-in helpers can call this Tool directly/)).toBeTruthy();
      expect(fetchDisableImpact).toHaveBeenCalledWith("external_tool", "teammcp.tts_docs.search_docs");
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
          builtin_tools: {
            web_search: { team_agents: 2, disabled_team_agents: 1, system_agents: 1, scheduled_tasks: 1 },
            send_email: { team_agents: 0, disabled_team_agents: 0, system_agents: 0, scheduled_tasks: 0 },
          },
          builtin_plugins: {},
          team_plugins: {},
          external_tools: {
            "teammcp.tts_docs.search_docs": { team_agents: 0, disabled_team_agents: 2, system_agents: 0, scheduled_tasks: 0, builtin_helpers: true },
          },
          connections: { tts_docs: { team_agents: 0, disabled_team_agents: 2, system_agents: 0, scheduled_tasks: 0, builtin_helpers: true } },
        });
      authenticate("owner");
      renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
      expect(await screen.findByText("Usage can't be read right now.")).toBeTruthy();
      expect(screen.queryByText("secret transport detail")).toBeNull();
      expect(screen.queryByRole("columnheader", { name: "In use" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await waitFor(() => expect(within(rowOf("Web Search")).getByText("2 Agents")).toBeTruthy());
      expect(within(rowOf("Web Search")).getByText("plus 1 built-in helper · 1 scheduled task · 1 disabled")).toBeTruthy();
      // Nothing uses Send Email: its usage cell stays empty instead of saying so.
      expect(rowOf("Send Email").querySelectorAll("td")[1].textContent).toBe("");
      // Only disabled Agents use it: no enabled Agent, with the disabled count kept.
      expect(within(rowOf("search_docs")).getByText("No enabled Agent")).toBeTruthy();
      expect(within(rowOf("search_docs")).getByText("2 disabled")).toBeTruthy();
      // The built-in helper fact belongs to the connection: said once on its group row, with the connection's union.
      expect(within(rowOf("search_docs")).queryByText(/Built-in helpers can/)).toBeNull();
      const group = screen.getByRole("rowgroup", { name: "Team connection · Docs" }).querySelector("tr") as HTMLElement;
      expect(within(group).getByText(/Built-in helpers can use its available Tools/)).toBeTruthy();
      expect(within(group).getByText("No enabled Agent")).toBeTruthy();
    });
  });
});
