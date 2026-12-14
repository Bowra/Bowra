/**
 * CreateToolCard — source step.
 *
 * mcp-connect-repair F2: adding an MCP server used to have NO entry of its own. A pasted MCP
 * address went through the OpenAPI-first probe, which 502'd on every real MCP endpoint (116
 * measured 4/4), so the only way in was a curated preset. The backend now recovers, and this
 * covers the explicit third tab: it must take the DIRECT MCP branch, never the OpenAPI probe.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";

const previewSource = vi.fn();
const createSource = vi.fn();

vi.mock("@/lib/team-tool-sources-api", () => ({
  previewSource: (...args: unknown[]) => previewSource(...args),
  createSource: (...args: unknown[]) => createSource(...args),
  proposeDescriptions: vi.fn(),
  authorizeSource: vi.fn(),
  teamMcpOAuthRecovery: vi.fn(() => null),
}));

import { CreateToolCard } from "./create-tool-card";

function typeAddress(value: string) {
  const input = screen.getByPlaceholderText(/https:\/\//);
  fireEvent.change(input, { target: { value } });
}

describe("CreateToolCard source step", () => {
  beforeEach(() => {
    cleanup(); // This suite has no automatic cleanup; without manual cleanup, previous-case DOM leaves same-named elements
    previewSource.mockReset();
    createSource.mockReset();
  });

  it("offers a dedicated MCP server tab", () => {
    renderIntl(<CreateToolCard onClose={() => {}} />);
    expect(screen.getByRole("tab", { name: "MCP 服务器" })).toBeTruthy();
  });

  it("按来源类型解释数据会怎样被读取", () => {
    renderIntl(<CreateToolCard onClose={() => {}} />);

    expect(screen.getByText(/当前部署的出站策略/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "MCP 服务器" }));
    expect(screen.getByText(/访问令牌仅用于该服务/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "直接粘贴 OpenAPI JSON" }));
    expect(screen.getByText(/不会额外抓取远程文档/)).toBeTruthy();
  });

  it("previews the MCP tab as kind=mcp, not as an OpenAPI spec_url", async () => {
    previewSource.mockResolvedValue({
      route_away: false,
      kind: "mcp",
      operations: [{ operation_id: "ask", method: "MCP", path: "", summary: "ask", is_write: false, tags: [] }],
      count: 1,
      tags: [],
      tools_schema: [{ name: "ask", description: "ask", input_schema: {} }],
    });

    renderIntl(<CreateToolCard onClose={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "MCP 服务器" }));
    typeAddress("https://mcp.example.com/mcp");
    fireEvent.click(screen.getByRole("button", { name: /读取工具|Read tools/ }));

    await waitFor(() => expect(previewSource).toHaveBeenCalled());
    expect(previewSource).toHaveBeenCalledTimes(1); // no OpenAPI-first round trip
    expect(previewSource).toHaveBeenCalledWith({ kind: "mcp", mcp_url: "https://mcp.example.com/mcp" });
  });

  it("carries the discovered MCP Prompt metadata cache into create", async () => {
    const prompts = [
      {
        name: "profitability",
        title: "Profitability",
        description: "Explain profitability",
        arguments: [
          {
            name: "period",
            description: "Reporting period",
            required: true,
          },
        ],
      },
    ];
    previewSource.mockResolvedValue({
      route_away: false,
      kind: "mcp",
      operations: [
        {
          operation_id: "search",
          method: "MCP",
          path: "",
          summary: "Search",
          is_write: false,
          tags: [],
        },
      ],
      count: 1,
      tags: [],
      tools_schema: [
        { name: "search", description: "Search", input_schema: {} },
      ],
      prompts_schema: prompts,
      prompts_count: 1,
    });
    createSource.mockResolvedValue({
      id: "ots_prompt",
      name: "Prompt server",
      op_count: 1,
      available_op_count: 1,
      approval_unavailable_count: 0,
    });

    renderIntl(<CreateToolCard onClose={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "MCP 服务器" }));
    typeAddress("https://mcp.example.com/mcp");
    fireEvent.click(screen.getByRole("button", { name: /读取工具|Read tools/ }));
    fireEvent.change(await screen.findByLabelText("连接名称"), {
      target: { value: "Prompt server" },
    });
    fireEvent.click(screen.getByRole("button", { name: "添加连接" }));

    await waitFor(() =>
      expect(createSource).toHaveBeenCalledWith(
        expect.objectContaining({ prompts_schema: prompts }),
      ),
    );
  });

  it("still previews the OpenAPI tab as spec_url", async () => {
    previewSource.mockResolvedValue({
      route_away: false,
      operations: [],
      count: 0,
      tags: [],
      openapi_spec_json: '{"openapi":"3.0.0","paths":{}}',
    });

    renderIntl(<CreateToolCard onClose={() => {}} />);
    typeAddress("https://api.example.com/openapi.json");
    fireEvent.click(screen.getByRole("button", { name: /读取工具|Read tools/ }));

    await waitFor(() => expect(previewSource).toHaveBeenCalled());
    expect(previewSource).toHaveBeenCalledWith({ spec_url: "https://api.example.com/openapi.json" });
  });
  it("carries an optional token into the MCP preview so a protected server can be listed", async () => {
    // A token-protected MCP server refuses an unauthenticated tools/list, and that 401 is
    // indistinguishable from "needs OAuth" — without sending the credential at preview time
    // GitHub's hosted server (PAT over Bearer) dead-ends in the OAuth flow.
    previewSource.mockResolvedValue({
      route_away: false,
      kind: "mcp",
      operations: [{ operation_id: "search", method: "MCP", path: "", summary: "s", is_write: false, tags: [] }],
      count: 1,
      tags: [],
      tools_schema: [{ name: "search", description: "s", input_schema: {} }],
    });

    renderIntl(<CreateToolCard onClose={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "MCP 服务器" }));
    typeAddress("https://api.githubcopilot.com/mcp/");
    fireEvent.change(screen.getByLabelText(/^访问令牌/), { target: { value: "ghp_secret" } });
    fireEvent.click(screen.getByRole("button", { name: /读取工具|Read tools/ }));

    await waitFor(() => expect(previewSource).toHaveBeenCalled());
    expect(previewSource).toHaveBeenCalledWith({
      kind: "mcp",
      mcp_url: "https://api.githubcopilot.com/mcp/",
      auth_type: "bearer",
      auth: { value: "ghp_secret" },
    });
  });

  it("omits the credential when the MCP tab has no token", async () => {
    previewSource.mockResolvedValue({ route_away: false, kind: "mcp", operations: [], count: 0, tags: [], tools_schema: [] });

    renderIntl(<CreateToolCard onClose={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "MCP 服务器" }));
    typeAddress("https://mcp.deepwiki.com/mcp");
    fireEvent.click(screen.getByRole("button", { name: /读取工具|Read tools/ }));

    await waitFor(() => expect(previewSource).toHaveBeenCalled());
    expect(previewSource).toHaveBeenCalledWith({ kind: "mcp", mcp_url: "https://mcp.deepwiki.com/mcp" });
  });

  it("opens on the MCP tab when the Lead classified the address as MCP", () => {
    // The Lead already says "这是 hosted MCP 端点" in its answer; before kindHint it had no way to
    // pass that on, so the address landed under a field labelled 接口文档 (OpenAPI).
    renderIntl(<CreateToolCard onClose={() => {}} specUrlHint="https://gitmcp.io/docs" kindHint="mcp" />);
    expect(screen.getByRole("tab", { name: "MCP 服务器" }).getAttribute("aria-selected")).toBe("true");
    expect((screen.getByPlaceholderText(/https:\/\//) as HTMLInputElement).value).toBe("https://gitmcp.io/docs");
  });

  it("keeps the OpenAPI tab when the Lead gave no classification", () => {
    renderIntl(<CreateToolCard onClose={() => {}} specUrlHint="https://api.example.com/openapi.json" />);
    expect(screen.getByRole("tab", { name: "接口文档 (OpenAPI)" }).getAttribute("aria-selected")).toBe("true");
  });

  it("keeps currently unavailable writes selectable and reports the authoritative create counts", async () => {
    previewSource.mockResolvedValue({
      route_away: false,
      kind: "openapi",
      draft_source_id: "ots_abcdef123456",
      draft_source_token: "signed-preview-token",
      operations: [
        { operation_id: "listWidgets", method: "GET", path: "/widgets", summary: "List", is_write: false, approval_executable: null, tags: [] },
        { operation_id: "createWidget", method: "POST", path: "/widgets", summary: "Create", is_write: true, approval_executable: false, tags: [] },
      ],
      count: 2,
      tags: [],
      query_auth_warnings: [],
      openapi_spec_json: JSON.stringify({ openapi: "3.0.0", servers: [{ url: "https://api.example.com" }], paths: {} }),
    });
    createSource.mockResolvedValue({
      id: "ots_abcdef123456",
      name: "Widgets",
      op_count: 2,
      available_op_count: 1,
      approval_unavailable_count: 1,
    });

    renderIntl(<CreateToolCard onClose={() => {}} />);
    typeAddress("https://api.example.com/openapi.json");
    fireEvent.click(screen.getByRole("button", { name: /读取工具|Read tools/ }));
    fireEvent.change(await screen.findByLabelText("连接名称"), { target: { value: "Widgets" } });

    expect(screen.getByText("写 · 当前不可执行")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "选择要导入的操作: createWidget" }));
    expect(screen.getByText(/会被保存，但不会提供给智能体/)).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /仍要导入当前可执行/ })).toBeNull();

    const create = screen.getByRole("button", { name: "添加连接" });
    expect((create as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(create);
    await waitFor(() => expect(createSource).toHaveBeenCalledWith(expect.objectContaining({
      draft_source_id: "ots_abcdef123456",
      draft_source_token: "signed-preview-token",
      selected_op_ids: expect.arrayContaining(["listWidgets", "createWidget"]),
    })));
    expect(await screen.findByText(/1 个工具现在可供智能体使用/)).toBeTruthy();
    expect(screen.getByText(/另有 1 个会修改外部系统的工具当前不可执行/)).toBeTruthy();
  });

  it("requires acknowledgement only for writes the approval executor can run", async () => {
    previewSource.mockResolvedValue({
      route_away: false,
      kind: "openapi",
      draft_source_id: "ots_123456abcdef",
      draft_source_token: "signed-preview-token",
      operations: [
        { operation_id: "updateWidget", method: "PATCH", path: "/widgets/{id}", summary: "Update", is_write: true, approval_executable: true, tags: [] },
      ],
      count: 1,
      tags: [],
      query_auth_warnings: [],
      openapi_spec_json: JSON.stringify({ openapi: "3.0.0", servers: [{ url: "https://api.example.com" }], paths: {} }),
    });

    renderIntl(<CreateToolCard onClose={() => {}} />);
    typeAddress("https://api.example.com/openapi.json");
    fireEvent.click(screen.getByRole("button", { name: /读取工具|Read tools/ }));
    fireEvent.change(await screen.findByLabelText("连接名称"), { target: { value: "Widgets" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "选择要导入的操作: updateWidget" }));

    expect(screen.getByText("写 · 需审批")).toBeTruthy();
    expect(screen.getByText(/每次执行都必须经过管理员审批/)).toBeTruthy();
    // 创建 is not disabled for a missing acknowledgement (config-form D1): clicking it names what is missing.
    const create = screen.getByRole("button", { name: "添加连接" });
    expect((create as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(create);
    expect(screen.getByRole("alert").textContent).toBe("要导入可执行的写操作，请先勾选上面的确认。");
    expect(createSource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox", { name: "我已知晓，仍要导入当前可执行的写操作" }));
    expect(screen.queryByText("要导入可执行的写操作，请先勾选上面的确认。")).toBeNull();
  });

  it("names a missing address under the field when 读取工具 is clicked, instead of a disabled button", async () => {
    renderIntl(<CreateToolCard onClose={() => {}} />);
    const read = screen.getByRole("button", { name: "读取工具" });
    expect((read as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(read);
    expect(previewSource).not.toHaveBeenCalled();
    expect(screen.getByText("请填写「文档地址」。")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "文档地址" })));
  });

  it("drops the address error when the source type changes, and names the new field on the next click", () => {
    renderIntl(<CreateToolCard onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "读取工具" }));
    expect(screen.getByText("请填写「文档地址」。")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "MCP 服务器" }));
    expect(screen.queryByText("请填写「文档地址」。")).toBeNull();
    expect(screen.getByRole("textbox", { name: "服务地址" }).getAttribute("aria-invalid")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "读取工具" }));
    expect(screen.getByText("请填写「服务地址」。")).toBeTruthy();
    expect(previewSource).not.toHaveBeenCalled();
  });

  it.each([
    ["en-US", "Read tools", "This looks like a code repository link."],
    ["zh-CN", "读取工具", "这看起来是代码仓库链接。"],
  ] as const)("words a repository route-away from its code in %s", async (locale, readTools, wording) => {
    // English run audit: the server's Chinese hint reached English pages; the code is the fact the page words.
    previewSource.mockResolvedValue({ route_away: true, kind: "repo", hint: "server text", hint_code: "repo" });
    renderIntl(<CreateToolCard onClose={() => {}} />, { locale });
    typeAddress("https://github.com/acme/my-api");
    fireEvent.click(screen.getByRole("button", { name: readTools }));

    expect(await screen.findByText((text) => text.includes(wording))).toBeTruthy();
    expect(screen.queryByText(/server text/)).toBeNull();
  });

  it("shows a no-key MCP preset under the MCP tab and clears an earlier address error", async () => {
    previewSource.mockResolvedValue({ route_away: false, kind: "mcp", operations: [], count: 0, tags: [], tools_schema: [] });
    renderIntl(
      <CreateToolCard
        onClose={() => {}}
        presets={[{ id: "wiki", name: "Wiki", icon: "book", kind: "mcp", auth: "none", mcp_url: "https://mcp.example.com/mcp" }]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "读取工具" }));
    expect(screen.getByText("请填写「文档地址」。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Wiki/ }));
    expect(screen.getByRole("tab", { name: "MCP 服务器" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByText("请填写「文档地址」。")).toBeNull();
    await waitFor(() => expect(previewSource).toHaveBeenCalledWith(expect.objectContaining({ kind: "mcp", mcp_url: "https://mcp.example.com/mcp" })));
  });

  it("reports unsaved input to its mount until the source is created", async () => {
    previewSource.mockResolvedValue({
      route_away: false,
      kind: "openapi",
      draft_source_id: "ots_abcdef123456",
      draft_source_token: "signed-preview-token",
      operations: [{ operation_id: "listWidgets", method: "GET", path: "/widgets", summary: "List", is_write: false, approval_executable: null, tags: [] }],
      count: 1,
      tags: [],
      query_auth_warnings: [],
      openapi_spec_json: JSON.stringify({ openapi: "3.0.0", servers: [{ url: "https://api.example.com" }], paths: {} }),
    });
    createSource.mockResolvedValue({ id: "ots_abcdef123456", name: "Widgets", op_count: 1, available_op_count: 1, approval_unavailable_count: 0 });
    const onDirtyChange = vi.fn();
    renderIntl(<CreateToolCard onClose={() => {}} onDirtyChange={onDirtyChange} />);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    typeAddress("https://api.example.com/openapi.json");
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "读取工具" }));
    fireEvent.change(await screen.findByLabelText("连接名称"), { target: { value: "Widgets" } });
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "添加连接" }));
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
  });

  it("does not count an address its mount suggested as unsaved input", () => {
    const onDirtyChange = vi.fn();
    renderIntl(<CreateToolCard onClose={() => {}} onDirtyChange={onDirtyChange} specUrlHint="https://api.example.com/openapi.json" />);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it("marks the MCP token optional after its label instead of in the placeholder", () => {
    renderIntl(<CreateToolCard onClose={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "MCP 服务器" }));
    const token = screen.getByLabelText("访问令牌 可选");
    expect(token.getAttribute("placeholder")).toBeNull();
    expect(screen.getByText("服务需要鉴权时填写；只发给这个服务。")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "服务地址" })).toBeTruthy();
  });
});
