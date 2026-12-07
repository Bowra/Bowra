import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import messages from "@/messages/en-US.json";
import { renderIntl } from "@/__tests__/intl-render";
import { listConnections as listDataSources, type DatarcConnection } from "@/lib/admin-datarc-connections-api";
import { fetchScheduledJobs } from "@/lib/api";
import type { MeUser } from "@/lib/auth-api";
import type { AuthSessionValue } from "@/lib/auth/auth-session-context";
import {
  fetchCapabilityDiscoveryCatalog,
  type CapabilityDiscoveryCatalog,
} from "@/lib/capability-catalog-api";
import { fetchBuiltinPlugins, fetchBuiltinTools } from "@/lib/builtin-resources-api";
import { fetchGoogleConnection, type GoogleConnectionState } from "@/lib/google-workspace-api";
import { personalMcpApi } from "@/lib/personal-mcp-api";
import { listBuiltinTools, type TeamBuiltinTool } from "@/lib/team-builtin-tools-api";
import { listSources, type TeamToolSourcePublic } from "@/lib/team-tool-sources-api";
import { listTeamSkills, type TeamSkillPublic } from "@/lib/workflow-solidify-api";
import { CapabilityCatalogPage } from "./capability-catalog-page";
import { CapabilityCenter, catalogRedirect } from "./capability-center";

const state = vi.hoisted(() => ({
  query: "",
  session: null as AuthSessionValue | null,
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(state.query), useRouter: () => state.router }));
vi.mock("@/lib/auth/auth-session-context", () => ({ useOptionalAuthSession: () => state.session }));
vi.mock("@/components/shell/AppShell", () => ({
  AppShell: ({ children, mobileTitle }: { children: React.ReactNode; mobileTitle: string }) => (
    <>
      <div data-testid="bar-title">{mobileTitle}</div>
      {children}
    </>
  ),
}));
vi.mock("@/components/shell/Topbar", () => ({ Topbar: () => null }));
vi.mock("@/lib/capability-catalog-api", () => ({ fetchCapabilityDiscoveryCatalog: vi.fn() }));
vi.mock("@/lib/builtin-resources-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/builtin-resources-api")>()),
  fetchBuiltinPlugins: vi.fn(),
  fetchBuiltinTools: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  fetchScheduledJobs: vi.fn(),
}));
vi.mock("@/lib/personal-mcp-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/personal-mcp-api")>()),
  personalMcpApi: vi.fn(),
}));
vi.mock("@/lib/team-tool-sources-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/team-tool-sources-api")>()),
  listSources: vi.fn(),
}));
vi.mock("@/lib/team-builtin-tools-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/team-builtin-tools-api")>()),
  listBuiltinTools: vi.fn(),
}));
vi.mock("@/lib/google-workspace-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/google-workspace-api")>()),
  fetchGoogleConnection: vi.fn(),
}));
vi.mock("@/lib/admin-datarc-connections-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin-datarc-connections-api")>()),
  listConnections: vi.fn(),
}));
vi.mock("@/lib/workflow-solidify-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workflow-solidify-api")>()),
  listTeamSkills: vi.fn(),
}));
vi.mock("@/lib/use-skills", () => ({
  useSkills: () => ({
    data: { builtin: [{ name: "b1" }, { name: "b2" }], user_upload: [{ name: "u1" }], user_generated: [] },
    counts: {},
    loading: false,
    refresh: vi.fn(),
  }),
}));

const member = {
  id: "u_1",
  team_id: "team_1",
  team_role: "member",
  capabilities: {
    subagent_creator: true,
    subagent_management_v2: true,
    personal_mcp: true,
  },
} as MeUser;
const owner = { ...member, team_role: "owner", capabilities: { ...member.capabilities, workflow_creator: true } } as MeUser;
function authenticate(me: MeUser) {
  state.session = {
    me,
    status: "authenticated",
    error: null,
    retry: vi.fn(),
    revalidateCapabilities: vi.fn(),
  };
}
function source(extra: Partial<TeamToolSourcePublic>): TeamToolSourcePublic {
  return {
    id: "tts_1",
    team_id: "team_1",
    name: "GitHub",
    base_url: "https://example.test/mcp",
    kind: "mcp",
    selected_op_ids: [],
    auth_type: "oauth",
    has_auth: false,
    visibility: "team",
    status: "enabled",
    tools_count: 0,
    op_count: 0,
    created_at: "",
    updated_at: "",
    ...extra,
  };
}

describe("Capability Center overview", () => {
  beforeEach(() => {
    state.query = "";
    state.router.replace.mockReset();
    authenticate(member);
    vi.mocked(fetchCapabilityDiscoveryCatalog).mockReset().mockResolvedValue({ tools: [], capabilities: [], builtin_plugins: [] });
    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({ plugins: [] });
    vi.mocked(fetchBuiltinTools).mockResolvedValue([]);
    vi.mocked(fetchScheduledJobs).mockResolvedValue({ items: [] } as never);
    vi.mocked(personalMcpApi).mockResolvedValue({ connections: [] });
    vi.mocked(listSources).mockResolvedValue([]);
    vi.mocked(listBuiltinTools).mockResolvedValue([]);
    vi.mocked(fetchGoogleConnection).mockResolvedValue(null);
    vi.mocked(listDataSources).mockResolvedValue([]);
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [] });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    delete window.__BOWHEAD_BASE_PATH__;
  });

  const teamSkill = (name: string, extra: Partial<TeamSkillPublic> = {}) =>
    ({ id: `oskill_${name}`, name, display_name: name, description: "", visibility: "team_wide", status: "enabled", verdict: null, size_bytes: 1, approval: "approved", ...extra }) as TeamSkillPublic;

  it("counts team Skills on the Skills tile and sends administrators to waiting approvals (Skills page S3 FR22)", async () => {
    authenticate(owner);
    vi.mocked(listTeamSkills).mockResolvedValue({
      items: [teamSkill("a"), teamSkill("b", { candidate_state: "pending" }), teamSkill("c", { approval: "pending" }), teamSkill("d", { approval: "rejected" })],
    });
    renderIntl(<CapabilityCenter />, { locale: "en-US" });

    const tile = await screen.findByTestId("capability-tile-skills");
    await waitFor(() => expect(within(tile).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["1 mine", "2 team", "2 built-in"]));
    const attention = await screen.findByTestId("capability-attention");
    expect(within(attention).getByText("2 Skills are waiting for approval")).toBeTruthy();
    expect(within(attention).getByRole("link", { name: "Review" }).getAttribute("href")).toBe("/skills/team/");
  });

  it("shows a member the team Skills they can use, without approvals to handle", async () => {
    authenticate({ ...member, capabilities: { ...member.capabilities, workflow_creator: true } } as MeUser);
    vi.mocked(listTeamSkills).mockResolvedValue({ items: [teamSkill("a"), teamSkill("mine", { approval: "pending" })] });
    renderIntl(<CapabilityCenter />, { locale: "en-US" });

    const tile = await screen.findByTestId("capability-tile-skills");
    await waitFor(() => expect(within(tile).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["1 mine", "1 team", "2 built-in"]));
    expect(screen.queryByText(/waiting for approval/)).toBeNull();
  });

  it("shows one tile per resource in sidebar order, with personal links and no team management for members", async () => {
    window.__BOWHEAD_BASE_PATH__ = "/bowhead";
    renderIntl(<CapabilityCenter />, { locale: "en-US" });
    const tiles = await screen.findAllByRole("article");
    expect(tiles.map((tile) => within(tile).getByRole("heading").textContent)).toEqual([
      "Skills",
      "Tools",
      "Plugins",
      "Connections",
    ]);
    // Scheduled tasks are a Work item and Agents have their own sidebar group, so neither has a tile.
    expect(fetchScheduledJobs).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: /Open Tools/ }).getAttribute("href")).toBe("/bowhead/capabilities/tools/");
    expect(screen.getByRole("link", { name: /Open Plugins/ }).getAttribute("href")).toBe("/bowhead/capabilities/plugins/");
    expect(screen.queryByRole("link", { name: "Manage team connections" })).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    // Personal counts live in the tile instead of an "Only mine" switch.
    await waitFor(() => expect(within(screen.getByTestId("capability-tile-skills")).getByText(/mine/).textContent).toBe("1 mine"));
    expect(listSources).not.toHaveBeenCalled();
    // The team connection count's other reads are for owners and team administrators too.
    expect(listBuiltinTools).not.toHaveBeenCalled();
    expect(fetchGoogleConnection).not.toHaveBeenCalled();
    expect(listDataSources).not.toHaveBeenCalled();
  });

  const builtin = (provider: TeamBuiltinTool["provider"]) => ({ id: `tbt_${provider}`, provider }) as TeamBuiltinTool;

  it("counts team connections on the 连接 tile the way the 团队连接 page head does (IA P2 §7.4)", async () => {
    authenticate({ ...owner, capabilities: { ...owner.capabilities, google_workspace: true } } as MeUser);
    vi.mocked(listSources).mockResolvedValue([source({ id: "tts_1" }), source({ id: "tts_2", kind: "openapi", status: "disabled" })]);
    // Shopify rows count only with the Shopify switch, which this account does not have.
    vi.mocked(listBuiltinTools).mockResolvedValue([builtin("tavily"), builtin("datarc"), builtin("powerbi"), builtin("shopify")]);
    vi.mocked(fetchGoogleConnection).mockResolvedValue({ connection: { id: "gwc_1" } } as GoogleConnectionState);
    vi.mocked(listDataSources).mockResolvedValue([{ id: "dc_1" } as DatarcConnection]);
    renderIntl(<CapabilityCenter />, { locale: "en-US" });
    const tile = await screen.findByTestId("capability-tile-connections");
    // 2 sources + 3 built-in services + Google Workspace + 1 data source.
    await waitFor(() => expect(within(tile).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["7 team", "0 mine", "0 connected"]));
  });

  it("counts Shopify with its switch, and leaves Google unread while the deployment does not offer it", async () => {
    authenticate({ ...owner, capabilities: { ...owner.capabilities, shopify_plugin: true } } as MeUser);
    vi.mocked(listBuiltinTools).mockResolvedValue([builtin("tavily"), builtin("shopify")]);
    renderIntl(<CapabilityCenter />, { locale: "en-US" });
    const tile = await screen.findByTestId("capability-tile-connections");
    await waitFor(() => expect(within(tile).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["2 team", "0 mine", "0 connected"]));
    expect(fetchGoogleConnection).not.toHaveBeenCalled();
  });

  it("shows no team count when one of its reads fails, as for a failed team source read", async () => {
    authenticate(owner);
    vi.mocked(listSources).mockResolvedValue([source({ id: "tts_1" })]);
    vi.mocked(listBuiltinTools).mockResolvedValue([builtin("tavily")]);
    vi.mocked(listDataSources).mockRejectedValue(new Error("secret transport detail"));
    renderIntl(<CapabilityCenter />, { locale: "en-US" });
    const tile = await screen.findByTestId("capability-tile-connections");
    await waitFor(() => expect(within(tile).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["0 mine", "0 connected"]));
    cleanup();
    // With the personal read failing too, the tile says its counts cannot be read.
    vi.mocked(personalMcpApi).mockRejectedValue(new Error("secret transport detail"));
    renderIntl(<CapabilityCenter />, { locale: "en-US" });
    const retried = await screen.findByTestId("capability-tile-connections");
    await waitFor(() => expect(within(retried).getByText("Counts can't be read right now.")).toBeTruthy());
    expect(screen.queryByText("secret transport detail")).toBeNull();
  });

  it("gives administrators the team management links of each resource", async () => {
    authenticate(owner);
    renderIntl(<CapabilityCenter />, { locale: "en-US" });
    await screen.findAllByRole("article");
    // Team connections are managed from the 连接 tile, not the Tools tile.
    const connections = screen.getByTestId("capability-tile-connections");
    expect(within(connections).getByRole("link", { name: "Manage team connections" }).getAttribute("href")).toBe("/connections/team/");
    expect(within(screen.getByTestId("capability-tile-tools")).queryByRole("link", { name: "Manage team connections" })).toBeNull();
    expect(screen.getByRole("link", { name: "Manage team Plugins" }).getAttribute("href")).toBe("/capabilities/plugins/?source=team");
  });

  it("lists only what the viewer can fix now under Needs attention", async () => {
    authenticate(owner);
    vi.mocked(personalMcpApi).mockResolvedValue({
      connections: [
        { id: "pmc_1", name: "n8n test", endpoint: "https://n8n.test/mcp", auth_type: "oauth", status: "authorizing", version: 1, tools: [] },
        { id: "pmc_2", name: "Ready one", endpoint: "https://ok.test/mcp", auth_type: "none", status: "ready", version: 1, tools: [] },
        { id: "pmc_3", name: "Paused by me", endpoint: "https://off.test/mcp", auth_type: "none", status: "disabled", version: 1, tools: [] },
      ],
    });
    vi.mocked(listSources).mockResolvedValue([
      source({ id: "tts_new", name: "GitHub" }),
      source({ id: "tts_off", name: "Switched off", status: "disabled" }),
      source({ id: "tts_ok", name: "Authorized", oauth_authorized: true, tools_count: 3 }),
    ]);
    vi.mocked(fetchBuiltinTools).mockResolvedValue([
      { name: "web_search", risk: "read", enabled: true, readiness: { state: "needs_team_setup", reason: "search_not_configured" } },
      { name: "send_email", risk: "external_write", enabled: false, readiness: { state: "needs_team_setup", reason: "email_service_not_configured" } },
    ]);
    vi.mocked(fetchScheduledJobs).mockResolvedValue({ items: [{ id: "job_1", name: "Weekly", status: "paused" }] } as never);
    renderIntl(<CapabilityCenter />, { locale: "en-US" });
    const attention = await screen.findByTestId("capability-attention");
    await waitFor(() => expect(within(attention).getAllByRole("listitem")).toHaveLength(3));
    expect(within(attention).getByText('Sign-in to your connection "n8n test" isn\'t finished')).toBeTruthy();
    expect(within(attention).getByRole("link", { name: "Continue sign-in" }).getAttribute("href")).toBe("/connections/");
    expect(within(attention).getByText('The team connection "GitHub" isn\'t authorized')).toBeTruthy();
    expect(within(attention).getByText(/can't run yet/)).toBeTruthy();
    // A paused task, a switched-off source or connection and a Tool the team turned off are choices, not problems.
    expect(within(attention).queryByText(/Weekly|Switched off|Paused by me|Send email/)).toBeNull();
  });

  it("counts built-in, team and external resources the way their pages list them", async () => {
    const tool = (stable_ref: string, source_kind: string, source_display_name: string) =>
      ({ stable_ref, display_name: stable_ref, description: "", source_kind, source_display_name, risk: "read", selectable: true, locked_reason: null }) as never;
    vi.mocked(fetchCapabilityDiscoveryCatalog).mockResolvedValue({
      tools: [tool("web_search", "native", "Bowhead"), tool("addPet", "teammcp", "pet"), tool("getPet", "teammcp", "pet"), tool("search", "mcp", "Cloudflare")],
      builtin_plugins: [],
      capabilities: [
        { id: "tcap_1", name: "Store pack", description: "", tool_count: 2, skill_count: 1, status: "active" },
        // Administrators also receive disabled team Plugins; they count as team Plugins and as off.
        { id: "tcap_2", name: "Paused pack", description: "", tool_count: 1, skill_count: 0, status: "disabled" },
      ],
    });
    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({
      plugins: [
        { name: "web-research", family: "general", team_disabled: false },
        // A built-in Plugin whose Tools are all off for the team counts as off.
        { name: "email", family: "general", team_disabled: false, tools_disabled_by_team: true },
        // The settings assistant's Plugins are switched on the configuration Agent's page, so the tile leaves them out.
        { name: "settings-space-preferences", family: "settings", team_disabled: true },
      ] as never,
    });
    // Google Workspace Tools are left out while the feature is off, as on the Tools page.
    vi.mocked(fetchBuiltinTools).mockResolvedValue([
      { name: "web_search", risk: "read", enabled: true },
      { name: "send_email", risk: "external_write", enabled: false },
      { name: "google_doc_write", risk: "external_write", enabled: false },
    ]);
    renderIntl(<CapabilityCenter />, { locale: "en-US" });
    const tools = await screen.findByTestId("capability-tile-tools");
    await waitFor(() => expect(within(tools).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["2 built-in", "3 external · 2 connections", "1 turned off by the team"]));
    const plugins = screen.getByTestId("capability-tile-plugins");
    // The Plugins list's two groups, then what is off: a Team Plugin and a built-in Plugin with all its Tools off.
    expect(within(plugins).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["2 built-in", "2 team", "2 turned off by the team"]);
  });

  it("hides Needs attention when nothing needs the viewer, and says when counts cannot be read", async () => {
    vi.mocked(fetchBuiltinPlugins).mockRejectedValue(new Error("secret transport detail"));
    renderIntl(<CapabilityCenter />, { locale: "en-US" });
    const plugins = await screen.findByTestId("capability-tile-plugins");
    await waitFor(() => expect(within(plugins).getByText("Counts can't be read right now.")).toBeTruthy());
    expect(within(plugins).getByRole("link", { name: /Open Plugins/ })).toBeTruthy();
    expect(screen.queryByText("secret transport detail")).toBeNull();
    expect(screen.queryByTestId("capability-attention")).toBeNull();
  });

  it("denies a member team view without rendering configuration links", () => {
    state.query = "view=team";
    renderIntl(<CapabilityCenter />, { locale: "en-US" });
    expect(screen.getByRole("alert").textContent).toContain("do not have access");
    expect(document.querySelector('a[href="/connections/team/"]')).toBeNull();
    expect(fetchCapabilityDiscoveryCatalog).not.toHaveBeenCalled();
  });

  it("sends old catalog links to the catalog's own route, keeping the other query parameters", () => {
    state.query = "type=tools&dependency=teammcp.ibt_1";
    renderIntl(<CapabilityCenter />, { locale: "en-US" });
    expect(state.router.replace).toHaveBeenCalledWith("/capabilities/tools/?dependency=teammcp.ibt_1");
    expect(screen.queryByTestId("capability-center")).toBeNull();
  });

  it.each([
    ["type=plugins", "/capabilities/plugins/"],
    ["type=tools", "/capabilities/tools/"],
    ["", null],
    ["type=other", null],
    ["view=my&type=tools", null],
    ["view=team&type=plugins", null],
  ])("redirects %j to %j", (query, target) => {
    expect(catalogRedirect(new URLSearchParams(query))).toBe(target);
  });
});

describe("Tools page", () => {
  beforeEach(() => {
    authenticate(member);
    vi.mocked(fetchCapabilityDiscoveryCatalog).mockReset();
    // The Tool catalog keeps its read-only list without the built-in Tools' state.
    vi.mocked(fetchBuiltinPlugins).mockResolvedValue({ plugins: [] });
    vi.mocked(fetchBuiltinTools).mockResolvedValue(null);
  });
  afterEach(() => {
    cleanup();
  });

  it("supports catalog failure and retry without showing transport diagnostics", async () => {
    vi.mocked(fetchCapabilityDiscoveryCatalog)
      .mockRejectedValueOnce(new Error("secret transport detail"))
      .mockResolvedValueOnce({ tools: [], capabilities: [] });
    renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Unable to load"));
    expect(screen.queryByText("secret transport detail")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(fetchCapabilityDiscoveryCatalog).toHaveBeenCalledTimes(2);
  });

  it("keeps unconfigured third-party operations out of discovery", async () => {
    vi.mocked(fetchCapabilityDiscoveryCatalog).mockResolvedValue({ tools: [], capabilities: [], builtin_plugins: [] });
    renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
    await waitFor(() => expect(fetchCapabilityDiscoveryCatalog).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Read Google Docs, Sheets and Slides")).toBeNull();
    expect(screen.queryByText("Query Power BI")).toBeNull();
  });

  it("shows and searches operations returned for enabled third-party connections", async () => {
    vi.mocked(fetchCapabilityDiscoveryCatalog).mockResolvedValue({
      capabilities: [], builtin_plugins: [],
      tools: [
        { stable_ref: "teammcp.ibt_finance.pbi_execute_dax", display_name: "Query Power BI", description: "Query the selected semantic model", source_display_name: "Power BI - Finance" },
        { stable_ref: "teammcp.ibt_google.gworkspace_read", display_name: "Read Google Docs, Sheets and Slides", description: "Read linked files", source_display_name: "Google Workspace - Team" },
      ].map((tool) => ({ ...tool, display_name_en: tool.display_name, description_en: tool.description, display_name_de: "", description_de: "", display_name_fr: "", description_fr: "", source_kind: "team_mcp", risk: "read", selectable: true, locked_reason: null })),
    });
    renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
    await waitFor(() => expect(screen.getByText("Query Power BI")).toBeTruthy());
    expect(screen.getByRole("rowgroup", { name: "Team connection · Power BI - Finance" })).toBeTruthy();
    expect(screen.getByText("Read Google Docs, Sheets and Slides")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Power BI - Finance" } });
    expect(screen.getByText("Query Power BI")).toBeTruthy();
    expect(screen.queryByText("Read Google Docs, Sheets and Slides")).toBeNull();
  });

  it.each([
    ["tools", "Tools"],
    ["plugins", "Plugins"],
  ] as const)("shows the top-bar title as the page H1 on the %s page", async (type, title) => {
    vi.mocked(fetchCapabilityDiscoveryCatalog).mockResolvedValue({ tools: [], capabilities: [], builtin_plugins: [] });
    renderIntl(<CapabilityCatalogPage type={type} />, { locale: "en-US" });
    // Equal text lets the large-title pattern show the title once.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(title);
    expect(screen.getByTestId("bar-title").textContent).toBe(title);
  });

  it("puts team management in the page header for administrators only", async () => {
    vi.mocked(fetchCapabilityDiscoveryCatalog).mockResolvedValue({ tools: [], capabilities: [], builtin_plugins: [] });
    renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
    expect(screen.queryByRole("link", { name: "Manage team connections" })).toBeNull();
    cleanup();
    authenticate(owner);
    renderIntl(<CapabilityCatalogPage type="tools" />, { locale: "en-US" });
    expect(screen.getByRole("link", { name: "Manage team connections" }).getAttribute("href")).toBe("/connections/team/");
  });
});
