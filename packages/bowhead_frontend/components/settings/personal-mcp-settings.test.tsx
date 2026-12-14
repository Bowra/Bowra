import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
const mocks = vi.hoisted(() => ({ api: vi.fn(), wizard: null as null | Record<string, unknown> }));
vi.mock("next-intl", () => ({
  useLocale: () => "en-US",
  useTranslations:
    () => (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
}));
vi.mock("@/lib/personal-mcp-api", () => ({ personalMcpApi: mocks.api }));
// The add wizard is the shared CreateToolCard, tested with the personal backend in its own file.
vi.mock("@/components/canvas/sections/create-tool-card", () => ({
  CreateToolCard: (props: { onCreated?: (name: string, count: number) => void; onClose: () => void; onDirtyChange?: (dirty: boolean) => void }) => {
    mocks.wizard = props;
    return (
      <div data-testid="create-tool-card">
        <button type="button" onClick={() => props.onCreated?.("Docs", 1)}>wizard-created</button>
        <button type="button" onClick={() => props.onDirtyChange?.(true)}>wizard-edit</button>
        <button type="button" onClick={props.onClose}>wizard-close</button>
      </div>
    );
  },
}));
import { personalCreateToolBackend } from "@/lib/create-tool-backend";
import {
  PersonalMcpSettings,
  PersonalMcpAgentBindings,
} from "./personal-mcp-settings";
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  mocks.wizard = null;
  window.history.replaceState({}, "", "/");
});
/** Opens a connection's ⋯ menu and picks one item (the shared source row keeps secondary actions there). */
async function chooseFromMenu(connection: string, item: string) {
  fireEvent.click(await screen.findByRole("button", { name: `moreActionsFor {"name":"${connection}"}` }));
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}
function rowOf(name: string): HTMLElement {
  return screen.getByText(name).closest(".legacy-ai-tools-card") as HTMLElement;
}
function catalog(connections: unknown[] = []) {
  mocks.api.mockImplementation(async (path: string) => {
    if (path === "/capabilities") return { enabled: true };
    if (path === "/agents/bindings") return { agents: [] };
    if (path === "/calls/history") return { calls: [] };
    if (path === "/presets") return { items: [] };
    return { connections };
  });
}
describe("personal MCP connection form", () => {
  it("shows the Slack callback failure reason and clears callback parameters", async () => {
    window.history.replaceState(
      {},
      "",
      "/connections/?slack=failed&slack_reason=oauth_exchange_failed&keep=1",
    );
    mocks.api.mockImplementation(async (path: string) => {
      if (path === "/capabilities") {
        return { enabled: true, slack_connectable: true };
      }
      return { connections: [] };
    });

    render(<PersonalMcpSettings />);

    const alert = await screen.findByText("slackNotice.oauthExchangeFailed");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(window.location.search).toBe("?keep=1");
  });

  it("adds a connection with the team's add wizard on the personal backend and its presets", async () => {
    catalog([
      {
        id: "pmc_one",
        name: "CRM",
        endpoint: "https://crm.example/mcp",
        auth_type: "none",
        status: "ready",
        version: 1,
        tools: [],
      },
    ]);
    render(<PersonalMcpSettings />);

    await screen.findByText("CRM");
    fireEvent.click(screen.getByRole("button", { name: "addConnection" }));
    const dialog = await screen.findByRole("dialog", { name: "addConnection" });
    expect(dialog.querySelector("[data-testid=create-tool-card]")).toBeTruthy();
    expect(mocks.wizard?.backend).toBe(personalCreateToolBackend);
    // The old add form is gone; the list stays visible behind the wizard.
    expect(screen.queryByLabelText("name")).toBeNull();
    expect(screen.getByText("CRM")).toBeTruthy();
    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith("/presets"));

    // A saved connection reloads the list; the wizard stays on its success step until closed.
    const reloads = mocks.api.mock.calls.filter(([path]) => path === "").length;
    fireEvent.click(screen.getByRole("button", { name: "wizard-created" }));
    await waitFor(() => expect(mocks.api.mock.calls.filter(([path]) => path === "").length).toBe(reloads + 1));
    expect(screen.getByTestId("create-tool-card")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "wizard-close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks before closing the add wizard once something was entered or read", async () => {
    catalog([]);
    render(<PersonalMcpSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "addConnection" }));
    await screen.findByRole("dialog", { name: "addConnection" });

    fireEvent.click(screen.getByRole("button", { name: "wizard-edit" }));
    fireEvent.click(screen.getByRole("button", { name: "wizard-close" }));
    expect(await screen.findByText("discard_changes_title")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "keep_editing" }));
    await waitFor(() => expect(screen.queryByText("discard_changes_title")).toBeNull());
    expect(screen.getByTestId("create-tool-card")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "wizard-close" }));
    fireEvent.click(await screen.findByRole("button", { name: "discard_changes" }));
    await waitFor(() => expect(screen.queryByTestId("create-tool-card")).toBeNull());
  });

  it("shows each connection's state on its switch and turns a connection back on", async () => {
    catalog([
      { id: "pmc_ready", name: "Ready", endpoint: "https://ready.example/mcp", auth_type: "none", status: "ready", version: 1, tools: [] },
      { id: "pmc_disabled", name: "Disabled", endpoint: "https://disabled.example/mcp", auth_type: "none", status: "disabled", version: 1, tools: [] },
    ]);
    render(<PersonalMcpSettings />);
    await screen.findByText("Ready");
    const ready = screen.getByRole("switch", { name: 'toggleConnection {"name":"Ready"}' });
    expect(ready.getAttribute("aria-checked")).toBe("true");
    expect(rowOf("Ready").textContent).toContain("enabledState");
    const off = screen.getByRole("switch", { name: 'toggleConnection {"name":"Disabled"}' });
    expect(off.getAttribute("aria-checked")).toBe("false");
    expect(rowOf("Disabled").textContent).toContain("disabled");
    fireEvent.click(off);
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith("/pmc_disabled", "PATCH", { version: 1, status: "ready", selected_tool_ids: [] }),
    );
  });

  it("edits API key fields and freezes the form during discovery", async () => {
    catalog([
      { id: "pmc_one", name: "CRM", endpoint: "https://crm.example/mcp", auth_type: "none", status: "ready", version: 2, tools: [] },
    ]);
    render(<PersonalMcpSettings />);
    await chooseFromMenu("CRM", "editConnectionAction");
    expect(await screen.findByRole("dialog", { name: "editConnection" })).toBeTruthy();
    // Signing in is chosen when adding; editing a token connection does not offer it.
    expect(screen.queryByRole("option", { name: "authSignIn" })).toBeNull();
    fireEvent.change(screen.getByLabelText("auth"), {
      target: { value: "api_key" },
    });
    fireEvent.change(screen.getByLabelText("header"), {
      target: { value: "X-CRM-Key" },
    });
    fireEvent.change(screen.getByLabelText("credential"), {
      target: { value: "test-key" },
    });
    let finish!: (result: unknown) => void;
    mocks.api.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    fireEvent.click(screen.getByRole("button", { name: "refreshSave" }));
    expect(mocks.api).toHaveBeenCalledWith("/pmc_one", "PUT", {
      name: "CRM",
      endpoint: "https://crm.example/mcp",
      auth_type: "api_key",
      value: "test-key",
      header: "X-CRM-Key",
      version: 2,
    });
    expect(
      (screen.getByLabelText("name") as HTMLInputElement).matches(":disabled"),
    ).toBe(true);
    expect(
      (screen.getByLabelText("auth") as HTMLSelectElement).matches(":disabled"),
    ).toBe(true);
    finish({ changes: { added: ["search"], removed: [], changed: [] } });
    await screen.findByRole("status");
    expect(screen.queryByLabelText("credential")).toBeNull();
    expect(screen.queryByLabelText("name")).toBeNull();
  });
  it("starts an API key edit from the saved header and changes only the header", async () => {
    catalog([
      {
        id: "pmc_docs",
        name: "Docs",
        endpoint: "https://docs.example/mcp",
        auth_type: "api_key",
        api_key_header: "X-Docs-Key",
        status: "ready",
        version: 4,
        tools: [],
      },
    ]);
    render(<PersonalMcpSettings />);
    await chooseFromMenu("Docs", "editConnectionAction");
    const header = screen.getByLabelText("header") as HTMLInputElement;
    expect(header.value).toBe("X-Docs-Key");
    fireEvent.change(header, { target: { value: "X-Other-Key" } });
    expect((screen.getByLabelText("credential") as HTMLInputElement).required).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "refreshSave" }));
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith("/pmc_docs", "PUT", {
        name: "Docs",
        endpoint: "https://docs.example/mcp",
        auth_type: "api_key",
        header: "X-Other-Key",
        version: 4,
      }),
    );
  });
  it("requires a credential when changing an existing connection authentication type", async () => {
    catalog([
      {
        id: "pmc_one",
        name: "CRM",
        endpoint: "https://crm.example/mcp",
        auth_type: "none",
        status: "ready",
        version: 1,
        tools: [],
      },
    ]);
    render(<PersonalMcpSettings />);
    await chooseFromMenu("CRM", "editConnectionAction");
    fireEvent.change(screen.getByLabelText("auth"), {
      target: { value: "bearer" },
    });
    expect(
      (screen.getByLabelText("credential") as HTMLInputElement).required,
    ).toBe(true);
    expect(
      (screen.getByLabelText("credential") as HTMLInputElement).checkValidity(),
    ).toBe(false);
  });
  it("refreshes an existing connection with its stored credentials", async () => {
    catalog([
      {
        id: "pmc_one",
        name: "CRM",
        endpoint: "https://crm.example/mcp",
        auth_type: "api_key",
        status: "ready",
        version: 3,
        tools: [],
      },
    ]);
    render(<PersonalMcpSettings />);
    await chooseFromMenu("CRM", "refreshTools");
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith("/pmc_one", "PUT", {
        name: "CRM",
        endpoint: "https://crm.example/mcp",
        auth_type: "api_key",
        version: 3,
      }),
    );
  });
  it("shows load errors without exposing connection controls before authorization is known", async () => {
    mocks.api.mockRejectedValue(new Error("network"));
    render(<PersonalMcpSettings />);
    await screen.findByRole("alert");
    expect(screen.queryByLabelText("name")).toBeNull();
  });
});

it("hides direct personal settings and does not load connections when MCP is unlicensed", async () => {
  mocks.api.mockResolvedValue({ enabled: false });
  render(<PersonalMcpSettings />);
  await waitFor(() => expect(mocks.api).toHaveBeenCalledWith("/capabilities"));
  expect(screen.queryByRole("heading", { name: "title" })).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(mocks.api.mock.calls).toEqual([["/capabilities"]]);
});
it("hides private agent binding configuration when MCP is unlicensed", async () => {
  mocks.api.mockResolvedValue({ enabled: false });
  render(<PersonalMcpAgentBindings agentId="osa_one" />);
  await waitFor(() => expect(mocks.api).toHaveBeenCalledWith("/capabilities"));
  expect(screen.queryByRole("heading", { name: "agentMcpTitle" })).toBeNull();
  expect(mocks.api.mock.calls).toEqual([["/capabilities"]]);
});

it("groups personal tool bindings under their MCP server", async () => {
  mocks.api.mockImplementation(async (path: string) => {
    if (path === "/capabilities") return { enabled: true };
    if (path === "/agents/bindings") {
      return {
        agents: [
          {
            id: "osa_one",
            display_name: "Researcher",
            revision_id: "rev_1",
            tool_ids_json: "[]",
            binding_version: 1,
          },
        ],
      };
    }
    return {
      connections: [
        {
          id: "pmc_search",
          name: "Search MCP",
          endpoint: "https://search.example/mcp",
          status: "ready",
          tools: [
            {
              id: "tool_search",
              remote_name: "web_search",
              description: "Search the web",
              selected: 1,
            },
          ],
        },
        {
          id: "pmc_calendar",
          name: "Calendar MCP",
          endpoint: "https://calendar.example/mcp",
          status: "ready",
          tools: [
            {
              id: "tool_calendar",
              remote_name: "get_events",
              description: "List events",
              selected: 1,
            },
          ],
        },
      ],
    };
  });
  render(<PersonalMcpAgentBindings agentId="osa_one" />);
  await screen.findByRole("heading", { name: "Search MCP" });
  expect(screen.getByRole("heading", { name: "Calendar MCP" })).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: /web_search/ })).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: /get_events/ })).toBeTruthy();
});

it("replays each MCP tool binding for the current agent without repeating its name", async () => {
  mocks.api.mockImplementation(async (path: string) => {
    if (path === "/capabilities") return { enabled: true };
    if (path === "/agents/bindings") {
      return {
        agents: [{
          id: "osa_one",
          display_name: "Researcher",
          revision_id: "rev_1",
          tool_ids_json: '["tool_search"]',
          binding_version: 1,
        }],
      };
    }
    return {
      connections: [{
        id: "pmc_search",
        name: "Search MCP",
        endpoint: "https://search.example/mcp",
        status: "ready",
        tools: [
          { id: "tool_search", remote_name: "web_search", description: "Search the web", selected: 1 },
          { id: "tool_news", remote_name: "news_search", description: "Search the news", selected: 1 },
        ],
      }],
    };
  });

  const { container } = render(<PersonalMcpAgentBindings agentId="osa_one" />);

  expect((await screen.findByRole("checkbox", { name: /web_search/ }) as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole("checkbox", { name: /news_search/ }) as HTMLInputElement).checked).toBe(false);
  expect(container.querySelector(".personal-mcp-agent-binding > legend")).toBeNull();
  expect(container.querySelector(".personal-mcp-agent-binding")?.classList.contains("is-embedded")).toBe(true);
});

it("shows connection configuration when the combined MCP capability is enabled", async () => {
  mocks.api.mockImplementation(async (path: string) => {
    if (path === "/capabilities") return { enabled: true };
    if (path === "/agents/bindings") return { agents: [] };
    if (path === "/calls/history") return { calls: [] };
    return { connections: [] };
  });
  render(<PersonalMcpSettings />);
  expect(await screen.findByRole("button", { name: "addConnection" })).toBeTruthy();
  // The page H1 names the page; the panel adds no heading of its own.
  expect(screen.queryByRole("heading", { name: "settingsTitle" })).toBeNull();
  await waitFor(() => expect(mocks.api).toHaveBeenCalledWith(""));
});

it("presents recent calls as readable status cards", async () => {
  mocks.api.mockImplementation(async (path: string) => {
    if (path === "/capabilities") return { enabled: true };
    if (path === "/calls/history") {
      return {
        calls: [
          {
            id: "pmi_one",
            connection_name: "Search MCP",
            tool_name: "web_search",
            status: "ok",
            created_at: "2030-01-01T00:00:00Z",
            duration_ms: 120,
          },
          {
            id: "pmi_two",
            connection_name: "CRM MCP",
            tool_name: "update_contact",
            status: "unknown",
            created_at: "2030-01-01T00:01:00Z",
            duration_ms: null,
          },
        ],
      };
    }
    return { connections: [] };
  });
  render(<PersonalMcpSettings />);
  await screen.findByRole("tab", { name: "history" });
  fireEvent.click(screen.getByRole("tab", { name: "history" }));
  await screen.findByText("Search MCP");
  expect(screen.getByText("callStatus.ok")).toBeTruthy();
  expect(screen.getByText("callStatus.unknown")).toBeTruthy();
  expect(screen.getByText("historyUnknown")).toBeTruthy();
  expect(mocks.api).toHaveBeenCalledWith("/calls/history");
});

it("separates connections, agent bindings, and call history into tabs", async () => {
  catalog();
  render(<PersonalMcpSettings />);
  await screen.findByRole("tab", { name: "title" });
  expect(
    screen.getByRole("tab", { name: "title" }).getAttribute("aria-selected"),
  ).toBe("true");
  expect(screen.queryByRole("heading", { name: "agentMcpTitle" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "history" })).toBeNull();

  fireEvent.click(screen.getByRole("tab", { name: "agentBindings" }));
  expect(
    await screen.findByRole("heading", { name: "bindingEmptyTitle" }),
  ).toBeTruthy();

  fireEvent.click(screen.getByRole("tab", { name: "history" }));
  expect(await screen.findByRole("heading", { name: "history" })).toBeTruthy();
});

it("does not claim there are no private agents while bindings are still loading", async () => {
  let finishBindings!: (value: unknown) => void;
  mocks.api.mockImplementation((path: string) => {
    if (path === "/capabilities") return Promise.resolve({ enabled: true });
    if (path === "/agents/bindings") {
      return new Promise((resolve) => {
        finishBindings = resolve;
      });
    }
    return Promise.resolve({ connections: [] });
  });
  render(<PersonalMcpAgentBindings />);
  await screen.findByRole("heading", { name: "agentMcpTitle" });
  await waitFor(() => expect(mocks.api).toHaveBeenCalledWith("/agents/bindings"));
  expect(screen.queryByText("noPrivateAgents")).toBeNull();

  finishBindings({ agents: [] });
  expect(await screen.findByText("bindingEmptyTitle")).toBeTruthy();
});

it("shows one setup action for all agents when no personal tools are available", async () => {
  mocks.api.mockImplementation(async (path: string) => {
    if (path === "/capabilities") return { enabled: true };
    if (path === "/agents/bindings") return { agents: Array.from({ length: 18 }, (_, index) => ({
      id: `osa_${index}`, display_name: `Private agent ${index}`, revision_id: "rev_1", tool_ids_json: "[]", binding_version: 0,
    })) };
    return { connections: [] };
  });
  render(<PersonalMcpSettings />);
  fireEvent.click(await screen.findByRole("tab", { name: "agentBindings" }));
  expect(await screen.findAllByRole("heading", { name: "bindingEmptyTitle" })).toHaveLength(1);
  expect(screen.queryByText("Private agent 0")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "addConnection" }));
  expect(await screen.findByRole("dialog", { name: "addConnection" })).toBeTruthy();
});

it("names the private agents bound to a connection before it is deleted", async () => {
  mocks.api.mockImplementation(async (path: string) => {
    if (path === "/capabilities") return { enabled: true };
    if (path === "/agents/bindings") {
      return {
        agents: [
          { id: "osa_one", display_name: "Researcher", revision_id: "rev_1", tool_ids_json: '["tool_crm"]', binding_version: 1 },
          { id: "osa_two", display_name: "Writer", revision_id: "rev_2", tool_ids_json: '["tool_other"]', binding_version: 1 },
          { id: "osa_three", display_name: "Closer", revision_id: "rev_3", tool_ids_json: '["tool_crm_write"]', binding_version: 1 },
        ],
      };
    }
    return {
      connections: [
        {
          id: "pmc_crm",
          name: "CRM",
          endpoint: "https://crm.example/mcp",
          auth_type: "none",
          status: "ready",
          version: 1,
          tools: [
            { id: "tool_crm", remote_name: "lookup", description: "", selected: 1, schema_digest: "d1" },
            { id: "tool_crm_write", remote_name: "update", description: "", selected: 1, schema_digest: "d2" },
          ],
        },
      ],
    };
  });
  render(<PersonalMcpSettings />);
  await chooseFromMenu("CRM", "deleteConnection…");
  expect(await screen.findByText("deleteNotice")).toBeTruthy();
  expect(
    await screen.findByText(
      'deleteAffectsAgents {"count":2,"names":"ResearcheragentNameSeparatorCloser"}',
    ),
  ).toBeTruthy();
});

it("titles an agent without a display name by its slug", async () => {
  mocks.api.mockImplementation(async (path: string) => {
    if (path === "/capabilities") return { enabled: true };
    if (path === "/agents/bindings") {
      return {
        agents: [
          { id: "osa_blank", display_name: "  ", slug: "sales-helper", revision_id: "rev_1", tool_ids_json: "[]", binding_version: 0 },
          { id: "osa_named", display_name: "Researcher", slug: "researcher", revision_id: "rev_2", tool_ids_json: "[]", binding_version: 0 },
        ],
      };
    }
    return { connections: [{
      id: "pmc_search", name: "Search MCP", endpoint: "https://search.example/mcp", status: "ready",
      tools: [{ id: "tool_search", remote_name: "web_search", description: "", selected: 1 }],
    }] };
  });
  const { container } = render(<PersonalMcpAgentBindings />);
  await screen.findByText("Researcher");
  const titles = [...container.querySelectorAll(".personal-mcp-binding-list summary")].map(
    (summary) => summary.textContent?.trim(),
  );
  expect(titles).toEqual(["sales-helper", "Researcher"]);
});

it("labels empty tool change lists as no changes, not as the no-auth option", async () => {
  catalog([
    {
      id: "pmc_one",
      name: "CRM",
      endpoint: "https://crm.example/mcp",
      auth_type: "none",
      status: "ready",
      version: 3,
      tools: [],
    },
  ]);
  render(<PersonalMcpSettings />);
  await screen.findByText("CRM");
  mocks.api.mockImplementationOnce(async () => ({
    changes: { added: ["search"], removed: [], changed: [] },
  }));
  await chooseFromMenu("CRM", "refreshTools");
  await screen.findByText("added: search");
  expect(screen.getByText("removed: noToolChanges")).toBeTruthy();
  expect(screen.getByText("changed: noToolChanges")).toBeTruthy();
  expect(screen.queryByText(/: none$/)).toBeNull();
});

describe("signing in to a service with the member's own account", () => {
  function signInCatalog(
    connections: unknown[],
    { onPost }: { onPost?: (path: string, body: unknown) => unknown } = {},
  ) {
    mocks.api.mockImplementation(async (path: string, method?: string, body?: unknown) => {
      if (path === "/capabilities") return { enabled: true };
      if (method === "POST" && onPost) return onPost(path, body);
      return { connections };
    });
  }
  const oauthConnection = (status: string) => ({
    id: `pcm_${status}`,
    name: `Notes ${status}`,
    endpoint: "https://notes.example/mcp",
    auth_type: "oauth",
    provider_host: "idp.example",
    status,
    version: 3,
    tools: [],
  });

  it("shows each signed-in state with its own next step", async () => {
    signInCatalog([oauthConnection("ready"), oauthConnection("authorizing"), oauthConnection("needs_reauth")]);
    render(<PersonalMcpSettings />);
    expect(await screen.findByText('signedInAt {"host":"idp.example"}')).toBeTruthy();
    const primary = (status: string) => Array.from(rowOf(`Notes ${status}`).querySelectorAll(".tool-source-card-action")).map((button) => button.textContent);
    expect(primary("authorizing")).toEqual(["continueSignInAction"]);
    expect(primary("needs_reauth")).toEqual(["signInAgain"]);
    expect(primary("ready")).toEqual([]);
    expect(rowOf("Notes needs_reauth").textContent).toContain("signInExpired");
    // Turning a connection on cannot stand in for signing in.
    expect((screen.getByRole("switch", { name: 'toggleConnection {"name":"Notes authorizing"}' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: 'moreActionsFor {"name":"Notes ready"}' }));
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual([
      "refreshTools",
      "signInAgain",
      "editConnectionAction",
      "deleteConnection…",
    ]);
  });

  it("signs in again from the card with the connection's version", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, search: "", href: "http://app.example/connections/" });
    const posted: Array<[string, unknown]> = [];
    signInCatalog([oauthConnection("needs_reauth")], {
      onPost: (path, body) => {
        posted.push([path, body]);
        return { authorize_url: "https://idp.example/authorize?again" };
      },
    });
    render(<PersonalMcpSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "signInAgain" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://idp.example/authorize?again"));
    expect(posted).toEqual([["/oauth/authorize", { connection_id: "pcm_needs_reauth", version: 3 }]]);
    vi.unstubAllGlobals();
  });

  it("reports the return from the service and clears its parameters", async () => {
    window.history.replaceState({}, "", "/connections/?mcp_oauth=connected&mcp_oauth_reason=signed_in_again&connection=pcm_x&keep=1");
    signInCatalog([]);
    render(<PersonalMcpSettings />);
    const status = await screen.findByText('oauthNotice.signedInAgain {"host":"","name":""}');
    expect(status.getAttribute("role")).toBe("status");
    expect(window.location.search).toBe("?keep=1");
  });

  it("names the service in a refused return as an alert", async () => {
    window.history.replaceState({}, "", "/connections/?mcp_oauth=failed&mcp_oauth_reason=authorization_denied&connection=pcm_authorizing");
    signInCatalog([oauthConnection("authorizing")]);
    render(<PersonalMcpSettings />);
    const alert = await screen.findByText('oauthNotice.authorizationDenied {"host":"idp.example","name":"Notes authorizing"}');
    expect(alert.getAttribute("role")).toBe("alert");
  });

  it("says the sign-in did not complete when the returned connection is gone", async () => {
    window.history.replaceState({}, "", "/connections/?mcp_oauth=failed&mcp_oauth_reason=oauth_exchange_failed&connection=pcm_gone");
    signInCatalog([]);
    render(<PersonalMcpSettings />);
    expect((await screen.findByText('oauthNotice.failed {"host":"","name":""}')).getAttribute("role")).toBe("alert");
  });
  it("lands on a connection named by a Tools page link and focuses its sign-in without starting it", async () => {
    window.history.replaceState({}, "", "/connections/?connection=pcm_needs_reauth&action=signin&back=%2Fcapabilities%2Ftools%2F%3Fsource%3Dmine");
    signInCatalog([oauthConnection("ready"), oauthConnection("needs_reauth")]);
    render(<PersonalMcpSettings />);
    await screen.findByText("Notes needs_reauth");
    const row = rowOf("Notes needs_reauth");
    await waitFor(() => expect(row.getAttribute("data-landed")).toBe("true"));
    expect(rowOf("Notes ready").hasAttribute("data-landed")).toBe(false);
    await waitFor(() => expect(document.activeElement?.textContent).toBe("signInAgain"));
    // The way back to the Tools list stays; the landing itself is used up.
    expect(window.location.search).toBe("?back=%2Fcapabilities%2Ftools%2F%3Fsource%3Dmine");
    expect(mocks.api.mock.calls.some(([path]) => path === "/oauth/authorize")).toBe(false);
  });

  it("says when the linked connection no longer exists", async () => {
    window.history.replaceState({}, "", "/connections/?connection=pcm_gone&action=signin");
    signInCatalog([oauthConnection("ready")]);
    render(<PersonalMcpSettings />);
    expect((await screen.findByTestId("personal-connection-missing")).textContent).toContain("linkedConnectionMissing");
    expect(window.location.search).toBe("");
  });
});

describe("choosing a connection's Tools", () => {
  const connection = {
    id: "pmc_crm",
    name: "CRM",
    endpoint: "https://crm.example/mcp",
    auth_type: "none",
    status: "ready",
    version: 4,
    tools: [
      { id: "tool_lookup", remote_name: "lookup", description: "Find a customer", risk: "unknown", selected: 0, schema_digest: "d1" },
      { id: "tool_update", remote_name: "update", description: "Change a customer", risk: "write", selected: 0, schema_digest: "d2" },
      { id: "tool_old", remote_name: "old_tool", description: "Gone", risk: "unknown", selected: 0, schema_digest: "" },
    ],
  };

  it("never says there are no connections while they are still loading", async () => {
    let answer!: (value: unknown) => void;
    mocks.api.mockImplementation((path: string) =>
      path === "/capabilities" ? Promise.resolve({ enabled: true }) : new Promise((resolve) => (answer = resolve)),
    );
    render(<PersonalMcpSettings />);
    await waitFor(() => expect(mocks.api).toHaveBeenCalledWith(""));
    expect(screen.queryByText("noConnections")).toBeNull();
    answer({ connections: [] });
    expect(await screen.findByText("noConnections")).toBeTruthy();
  });

  it("chooses Tools in the shared dialog and saves them by id", async () => {
    catalog([connection]);
    render(<PersonalMcpSettings />);
    // Nothing is selected yet, so choosing Tools is the row's one action.
    fireEvent.click(await screen.findByRole("button", { name: "chooseTools" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("chooseToolsLead");
    const lookup = screen.getByRole("checkbox", { name: /lookup/ }) as HTMLInputElement;
    expect((screen.getByRole("checkbox", { name: /old_tool/ }) as HTMLInputElement).disabled).toBe(true);
    expect(dialog.textContent).toContain("unavailable");
    fireEvent.click(lookup);
    fireEvent.click(screen.getByRole("button", { name: "save" }));
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith("/pmc_crm", "PATCH", { version: 4, status: "ready", selected_tool_ids: ["tool_lookup"] }),
    );
  });

  it("starts from the service's reviewed core tools while none is chosen, and keeps a member's own choice", async () => {
    const zapier = {
      ...connection,
      name: "Zapier",
      tools: [
        { id: "tool_inspect", remote_name: "inspect_zapier_actions", description: "", risk: "read", selected: 0, schema_digest: "d1", recommended: true },
        { id: "tool_write", remote_name: "execute_zapier_write_action", description: "", risk: "write", selected: 0, schema_digest: "d2", recommended: true },
        { id: "tool_workflow", remote_name: "create_workflow", description: "", risk: "unknown", selected: 0, schema_digest: "d3" },
      ],
    };
    catalog([zapier]);
    render(<PersonalMcpSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "chooseTools" }));
    await screen.findByRole("dialog");
    expect((screen.getByRole("checkbox", { name: /inspect_zapier_actions/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: /execute_zapier_write_action/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: /create_workflow/ }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "save" }));
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith("/pmc_crm", "PATCH", { version: 4, status: "ready", selected_tool_ids: ["tool_inspect", "tool_write"] }),
    );
    cleanup();

    // A member who already chose tools gets their own choice back, not the recommendation.
    catalog([{ ...zapier, tools: [zapier.tools[0], { ...zapier.tools[2], selected: 1 }, zapier.tools[1]] }]);
    render(<PersonalMcpSettings />);
    await screen.findByText("Zapier");
    await chooseFromMenu("Zapier", "chooseTools");
    await screen.findByRole("dialog");
    expect((screen.getByRole("checkbox", { name: /create_workflow/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: /inspect_zapier_actions/ }) as HTMLInputElement).checked).toBe(false);
  });

  it("lists the selected Tools when the row is opened", async () => {
    catalog([{ ...connection, tools: [{ ...connection.tools[0], selected: 1 }, connection.tools[1]] }]);
    render(<PersonalMcpSettings />);
    await screen.findByText("CRM");
    expect(rowOf("CRM").textContent).toContain('selectedOfTotal {"selected":1,"total":2}');
    fireEvent.click(screen.getByRole("button", { name: "expand" }));
    expect(rowOf("CRM").textContent).toContain('selectedTools {"count":1}');
    expect(screen.getByText("lookup")).toBeTruthy();
  });
});


it("edits one connection's Tools for the capability picker and keeps the Tools bound from other connections", async () => {
  mocks.api.mockImplementation(async (path: string) => {
    if (path === "/capabilities") return { enabled: true };
    if (path === "/agents/bindings") {
      return {
        agents: [{
          id: "osa_one",
          display_name: "Researcher",
          revision_id: "rev_1",
          tool_ids_json: '["tool_search","tool_calendar"]',
          binding_version: 4,
        }],
      };
    }
    if (path === "") {
      return {
        connections: [
          { id: "pmc_search", name: "Search MCP", endpoint: "https://search.example/mcp", status: "ready",
            tools: [{ id: "tool_search", remote_name: "web_search", description: "Search the web", selected: 1 },
              { id: "tool_news", remote_name: "news_search", description: "Search the news", selected: 1 }] },
          { id: "pmc_calendar", name: "Calendar MCP", endpoint: "https://calendar.example/mcp", status: "ready",
            tools: [{ id: "tool_calendar", remote_name: "get_events", description: "List events", selected: 1 }] },
        ],
      };
    }
    return {};
  });
  render(<PersonalMcpAgentBindings agentId="osa_one" connectionId="pmc_search" />);
  await screen.findByRole("heading", { name: "Search MCP" });
  // Only this connection, and no "unavailable" row for the Calendar Tool bound elsewhere.
  expect(screen.queryByRole("heading", { name: "Calendar MCP" })).toBeNull();
  expect(screen.queryByText("unavailableBindings")).toBeNull();
  // The picker explains personal Tools above it, and removing names only this connection.
  expect(screen.queryByRole("heading", { name: "agentMcpTitle" })).toBeNull();
  expect(screen.getByRole("button", { name: "removeConnectionBindings" })).toBeTruthy();
  expect((screen.getByRole("checkbox", { name: /web_search/ }) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /web_search/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /news_search/ }));
  fireEvent.click(screen.getByRole("button", { name: "saveBinding" }));
  await waitFor(() => expect(mocks.api).toHaveBeenCalledWith("/agents/osa_one/binding", "PUT", {
    revision_id: "rev_1",
    tool_ids: ["tool_calendar", "tool_news"],
    version: 4,
  }));
});
