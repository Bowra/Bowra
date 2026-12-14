/**
 * The add wizard on My Connections: the same CreateToolCard, writing to the personal MCP API through
 * `personalCreateToolBackend`. The team mounts keep the default backend (create-tool-card.test.tsx).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderIntl } from "@/__tests__/intl-render";

const personalMcpApi = vi.fn();
vi.mock("@/lib/personal-mcp-api", () => ({
  personalMcpApi: (...args: unknown[]) => personalMcpApi(...args),
}));
const teamPreview = vi.fn();
const teamCreate = vi.fn();
vi.mock("@/lib/team-tool-sources-api", () => ({
  previewSource: (...args: unknown[]) => teamPreview(...args),
  createSource: (...args: unknown[]) => teamCreate(...args),
  listConnectorPresets: vi.fn(async () => []),
  proposeDescriptions: vi.fn(),
  authorizeSource: vi.fn(),
  teamMcpOAuthRecovery: vi.fn(() => null),
}));

import { CreateToolCard } from "./create-tool-card";
import { personalCreateToolBackend } from "@/lib/create-tool-backend";

const ENDPOINT = "https://mcp.example.com/mcp";
const PREVIEW = {
  endpoint: ENDPOINT,
  tools: [
    { remote_name: "search", description: "Search docs", risk: "unknown" },
    { remote_name: "fetch", description: "Fetch a page", risk: "unknown" },
  ],
};

function saved(tools: Array<[string, string]>, authType = "bearer") {
  return {
    connection_id: "pcm_1",
    changes: { added: [], removed: [], changed: [] },
    connections: [
      {
        id: "pcm_1",
        name: "Docs",
        endpoint: ENDPOINT,
        auth_type: authType,
        status: "ready",
        version: 1,
        tools: tools.map(([id, remote_name]) => ({ id, remote_name, description: "", risk: "unknown", selected: 0, schema_digest: id })),
      },
    ],
  };
}

function api(handlers: { post?: () => unknown; patch?: () => unknown } = {}) {
  personalMcpApi.mockImplementation(async (path: string, method: string) => {
    if (path === "/preview") return PREVIEW;
    if (path === "" && method === "POST") return handlers.post ? handlers.post() : saved([["pmt_s", "search"], ["pmt_f", "fetch"]]);
    if (method === "PATCH") return handlers.patch ? handlers.patch() : { connections: [] };
    throw new Error(`unexpected ${method} ${path}`);
  });
}

function readTools(token?: string) {
  fireEvent.change(screen.getByPlaceholderText("https://mcp.example.com/mcp"), { target: { value: ENDPOINT } });
  if (token) fireEvent.change(screen.getByLabelText(/^访问令牌/), { target: { value: token } });
}

function parse() {
  fireEvent.click(screen.getByRole("button", { name: /读取工具/ }));
}

afterEach(() => {
  cleanup();
  personalMcpApi.mockReset();
  teamPreview.mockReset();
  teamCreate.mockReset();
});

describe("CreateToolCard on My Connections", () => {
  it("shows one MCP step in personal words, without the team source tabs", () => {
    renderIntl(<CreateToolCard backend={personalCreateToolBackend} onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: "添加连接" })).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("tabpanel")).toBeNull();
    expect(screen.getByLabelText(/^访问令牌/)).toBeTruthy();
    // The credential type appears once there is a token to send.
    expect(screen.queryByRole("radiogroup", { name: "认证方式" })).toBeNull();
  });

  it("reads the tools before saving, then saves the chosen ones by name", async () => {
    api();
    const onCreated = vi.fn();
    renderIntl(<CreateToolCard backend={personalCreateToolBackend} onClose={() => {}} onCreated={onCreated} />);
    readTools("tok");
    parse();

    await waitFor(() => expect(personalMcpApi).toHaveBeenCalledWith("/preview", "POST", { endpoint: ENDPOINT, auth_type: "bearer", value: "tok" }));
    expect(teamPreview).not.toHaveBeenCalled();
    expect(personalMcpApi.mock.calls.map(([path]) => path)).toEqual(["/preview"]);

    // Every tool is checked (12 or fewer); personal tools take no description and no AI drafting.
    await screen.findByLabelText("连接名称");
    expect(screen.getByRole("checkbox", { name: /search/ }).getAttribute("aria-checked")).toBe("true");
    // Each row is named by its tool (an MCP tool has no path).
    expect(screen.getByText("search", { selector: "code" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /search/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /AI/ })).toBeNull();

    fireEvent.click(screen.getByRole("checkbox", { name: /fetch/ }));
    fireEvent.change(screen.getByLabelText("连接名称"), { target: { value: "Docs" } });
    fireEvent.click(screen.getByRole("button", { name: "添加连接" }));

    await waitFor(() =>
      expect(personalMcpApi).toHaveBeenCalledWith("/pcm_1", "PATCH", { version: 1, status: "ready", selected_tool_ids: ["pmt_s"] }),
    );
    expect(personalMcpApi).toHaveBeenCalledWith("", "POST", { name: "Docs", endpoint: ENDPOINT, auth_type: "bearer", value: "tok" });
    expect(await screen.findByText("已添加连接「Docs」· 已选择 1 个工具")).toBeTruthy();
    expect(screen.getByText(/每次调用前都会请你确认/)).toBeTruthy();
    expect(onCreated).toHaveBeenCalledWith("Docs", 1);
  });

  it("checks the service's reviewed core tools on a long list, and nothing else", async () => {
    // Zapier lists 42 tools: past 12 nothing would be checked, so its reviewed core tools are checked instead.
    const tools = Array.from({ length: 14 }, (_, index) => ({ remote_name: `tool_${index}`, description: "", risk: "unknown" }));
    tools[0] = { remote_name: "inspect_zapier_actions", description: "", risk: "read", recommended: true } as (typeof tools)[number];
    tools[1] = { remote_name: "execute_zapier_write_action", description: "", risk: "write", recommended: true } as (typeof tools)[number];
    personalMcpApi.mockImplementation(async (path: string) => {
      if (path === "/preview") return { endpoint: ENDPOINT, tools };
      throw new Error(`unexpected ${path}`);
    });
    renderIntl(<CreateToolCard backend={personalCreateToolBackend} onClose={() => {}} />);
    readTools("tok");
    parse();
    await screen.findByLabelText("连接名称");
    const checked = screen.getAllByRole("checkbox").filter((box) => box.getAttribute("aria-checked") === "true");
    expect(checked.map((box) => box.getAttribute("aria-label") ?? box.textContent)).toHaveLength(2);
    expect(screen.getByRole("checkbox", { name: /inspect_zapier_actions/ }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("checkbox", { name: /execute_zapier_write_action/ }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("checkbox", { name: /tool_5/ }).getAttribute("aria-checked")).toBe("false");
  });

  it("sends an API key in the header the member names, from step 1 through saving", async () => {
    api({ post: () => saved([["pmt_s", "search"], ["pmt_f", "fetch"]], "api_key") });
    renderIntl(<CreateToolCard backend={personalCreateToolBackend} onClose={() => {}} />);
    readTools("key-1");
    expect(screen.getByRole("radiogroup", { name: "认证方式" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Bearer" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByLabelText("API Key 请求头名称")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "API Key" }));
    fireEvent.change(screen.getByLabelText("API Key 请求头名称"), { target: { value: "X-Docs-Key" } });
    parse();

    await waitFor(() =>
      expect(personalMcpApi).toHaveBeenCalledWith("/preview", "POST", { endpoint: ENDPOINT, auth_type: "api_key", value: "key-1", header: "X-Docs-Key" }),
    );
    await screen.findByLabelText("连接名称");
    expect((screen.getByLabelText("认证方式") as HTMLSelectElement).value).toBe("api_key");
    expect((screen.getByLabelText("API Key 请求头名称") as HTMLInputElement).value).toBe("X-Docs-Key");
    fireEvent.change(screen.getByLabelText("连接名称"), { target: { value: "Docs" } });
    fireEvent.click(screen.getByRole("button", { name: "添加连接" }));
    await waitFor(() =>
      expect(personalMcpApi).toHaveBeenCalledWith("", "POST", {
        name: "Docs",
        endpoint: ENDPOINT,
        auth_type: "api_key",
        value: "key-1",
        header: "X-Docs-Key",
      }),
    );
  });

  it("says the chosen tools were not saved, and where to choose them, when the second call fails", async () => {
    api({ patch: () => Promise.reject(Object.assign(new Error("连接刚被改过，请刷新后再试。"), { code: "personal_mcp_version_conflict", status: 409 })) });
    const onCreated = vi.fn();
    renderIntl(<CreateToolCard backend={personalCreateToolBackend} onClose={() => {}} onCreated={onCreated} />);
    readTools();
    parse();
    await screen.findByLabelText("连接名称");
    fireEvent.change(screen.getByLabelText("连接名称"), { target: { value: "Docs" } });
    fireEvent.click(screen.getByRole("button", { name: "添加连接" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("连接已保存，但所选工具没有保存");
    expect(alert.textContent).toContain("选择工具");
    expect(alert.textContent).toContain("连接刚被改过，请刷新后再试。");
    // The connection exists: the page still reloads its list.
    expect(onCreated).toHaveBeenCalledWith("Docs", 0);
  });

  it("names chosen tools the service no longer listed when the connection was saved", async () => {
    api({ post: () => saved([["pmt_s", "search"]], "none") });
    renderIntl(<CreateToolCard backend={personalCreateToolBackend} onClose={() => {}} />);
    readTools();
    parse();
    await screen.findByLabelText("连接名称");
    fireEvent.change(screen.getByLabelText("连接名称"), { target: { value: "Docs" } });
    fireEvent.click(screen.getByRole("button", { name: "添加连接" }));
    await waitFor(() =>
      expect(personalMcpApi).toHaveBeenCalledWith("/pcm_1", "PATCH", { version: 1, status: "ready", selected_tool_ids: ["pmt_s"] }),
    );
    expect(await screen.findByText("保存时服务的清单里已没有其中 1 个工具，它们没有被选上。")).toBeTruthy();
  });

  it("starts the member's own sign-in with nothing saved first and no team-sharing note", async () => {
    personalMcpApi.mockImplementation(async (path: string) => {
      if (path === "/preview") throw Object.assign(new Error("该服务需要登录"), { code: "personal_mcp_needs_oauth", status: 409 });
      if (path === "/oauth/authorize") return { authorize_url: "https://idp.example.com/authorize?x=1", connection_id: "pcm_2" };
      throw new Error(`unexpected ${path}`);
    });
    const assigned: string[] = [];
    const original = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        ...original,
        set href(value: string) {
          assigned.push(value);
        },
        get href() {
          return "http://test/";
        },
      },
    });
    try {
      renderIntl(<CreateToolCard backend={personalCreateToolBackend} onClose={() => {}} />);
      fireEvent.change(screen.getByPlaceholderText(ENDPOINT), { target: { value: "https://mcp.notion.com/mcp" } });
      parse();
      expect(await screen.findByText("mcp.notion.com 需要用你的账号登录")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /继续/ }));
      expect(screen.queryByText(/团队成员/)).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /保存并登录/ }));
      await waitFor(() => expect(assigned).toEqual(["https://idp.example.com/authorize?x=1"]));
      expect(personalMcpApi).toHaveBeenCalledWith("/oauth/authorize", "POST", { name: "mcp.notion.com", endpoint: "https://mcp.notion.com/mcp" });
      expect(personalMcpApi.mock.calls.map(([path]) => path)).toEqual(["/preview", "/oauth/authorize"]);
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: original });
    }
  });

  it("shows the personal error copy for a refused address", async () => {
    personalMcpApi.mockRejectedValue(Object.assign(new Error("这个地址不允许连接。"), { code: "personal_mcp_address_blocked", status: 400 }));
    renderIntl(<CreateToolCard backend={personalCreateToolBackend} onClose={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText(ENDPOINT), { target: { value: "http://10.0.0.1/mcp" } });
    parse();
    expect(await screen.findByText(/这个地址不允许连接。/)).toBeTruthy();
  });
});

describe("CreateToolCard step 1 credential type on the team page", () => {
  it("previews an API key as api_key with the team's fixed header and offers no header name", async () => {
    teamPreview.mockResolvedValue({
      route_away: false,
      kind: "mcp",
      operations: [{ operation_id: "search", method: "MCP", path: "", summary: "", is_write: false, approval_executable: null, tags: [] }],
      count: 1,
      tags: [],
      tools_schema: [],
      prompts_schema: [],
      prompts_count: 0,
    });
    renderIntl(<CreateToolCard onClose={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "MCP 服务器" }));
    fireEvent.change(screen.getByPlaceholderText("https://mcp.example.com/mcp"), { target: { value: ENDPOINT } });
    fireEvent.change(screen.getByLabelText(/^访问令牌/), { target: { value: "team-key" } });
    fireEvent.click(screen.getByRole("radio", { name: "API Key" }));
    expect(screen.queryByLabelText(/请求头名称/)).toBeNull();
    parse();
    await waitFor(() =>
      expect(teamPreview).toHaveBeenCalledWith({ kind: "mcp", mcp_url: ENDPOINT, auth_type: "api_key", auth: { value: "team-key" } }),
    );
    expect(personalMcpApi).not.toHaveBeenCalled();
    await screen.findByLabelText("连接名称");
    expect((screen.getByLabelText("认证方式") as HTMLSelectElement).value).toBe("api_key");
  });
});
