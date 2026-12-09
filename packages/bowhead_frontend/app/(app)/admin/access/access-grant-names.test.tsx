/**
 * Access control reads as names: grants show translated kinds, permissions and the recipient's or Space's name, Spaces
 * are picked by name, and the explanation states its reason in words.
 */
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";

const api = vi.hoisted(() => ({
  fetchAccessGroups: vi.fn(),
  fetchResourceGrants: vi.fn(),
  fetchGroupMembers: vi.fn(),
  explainPermission: vi.fn(),
  createAccessGroup: vi.fn(),
}));
const spaces = vi.hoisted(() => ({
  fetchTeamSpaces: vi.fn(),
  fetchTeamSpacesPage: vi.fn(),
}));
vi.mock("@/lib/admin-access-api", async (orig) => ({ ...(await orig<Record<string, unknown>>()), ...api }));
vi.mock("@/lib/admin-spaces-api", () => spaces);
vi.mock("@/lib/admin-members-api", () => ({
  fetchAdminMembers: vi.fn(async () => ({ items: [{ user_id: "usr_lee", email: "lee@example.com", display_name: "Lee" }] })),
}));
vi.mock("@/lib/knowledge-grant-report-api", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  fetchKnowledgeGrantReport: vi.fn(async () => ({ enforced: false, items: [], total: 0, next_cursor: null })),
}));
vi.mock("@/lib/auth/use-auth-redirect", () => ({
  useAuthRedirect: () => ({ status: "authed", me: { id: "usr_admin", team_id: "team_1", team_name: "Acme" } }),
}));
vi.mock("@/components/admin-shell", () => ({ AdminShell: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/edition/directory-provisioning", () => ({ DirectoryProvisioning: () => null }));
vi.mock("@/components/admin/access/resource-grant-form", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  ResourceGrantForm: () => null,
}));

import AdminAccessPage from "./page";

const T = "2026-12-01T00:00:00Z";
const SALES = { workspace_id: "ws_sales", name: "销售", status: "active" };
const grant = (over: Record<string, string>) => ({
  id: "grt_1", team_id: "team_1", resource_kind: "kb_scope", resource_id: "workspace:ws_sales",
  principal_type: "group", principal_id: "grp_fin", permission: "read", effect: "allow",
  created_by: null, created_at: T, updated_at: T, expires_at: null, revoked_at: null, ...over,
});

beforeEach(() => {
  api.fetchAccessGroups.mockResolvedValue({
    items: [
      { id: "grp_fin", team_id: "team_1", workspace_id: null, name: "财务组", description: "", status: "active", member_count: 2, created_by: null, created_at: T, updated_at: T },
      { id: "grp_sales", team_id: "team_1", workspace_id: "ws_sales", name: "销售经理", description: "", status: "active", member_count: 1, created_by: null, created_at: T, updated_at: T },
    ],
  });
  api.fetchResourceGrants.mockResolvedValue({
    items: [
      grant({}),
      grant({ id: "grt_2", resource_kind: "builtin_capability", resource_id: "web_search", principal_type: "user", principal_id: "usr_lee", permission: "use", effect: "deny" }),
      grant({ id: "grt_3", resource_kind: "team_tool_op", resource_id: "teammcp.src.op", principal_type: "team", principal_id: "team_1", permission: "admin" }),
    ],
  });
  api.fetchGroupMembers.mockResolvedValue({ items: [] });
  spaces.fetchTeamSpaces.mockResolvedValue([SALES]);
  spaces.fetchTeamSpacesPage.mockResolvedValue({ items: [SALES], next_cursor: null });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("访问控制：名称与翻译", () => {
  it("grant rows show names, translated kinds and permissions, with the ID as the secondary line", async () => {
    renderIntl(<AdminAccessPage />);
    const table = await screen.findByRole("table", { name: "资源授权" });
    await waitFor(() => expect(table).toHaveTextContent("空间「销售」的知识库"));
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent("知识库范围 · workspace:ws_sales");
    expect(rows[0]).toHaveTextContent("财务组");
    expect(rows[0]).toHaveTextContent("组 · grp_fin");
    expect(rows[0]).toHaveTextContent("读取");
    expect(rows[1]).toHaveTextContent("联网搜索");
    expect(rows[1]).toHaveTextContent("Lee");
    expect(rows[1]).toHaveTextContent("使用");
    // No name is known for a team tool operation: the ID stays, under its translated kind.
    expect(rows[2]).toHaveTextContent("teammcp.src.op");
    expect(rows[2]).toHaveTextContent("团队工具操作");
    expect(rows[2]).toHaveTextContent("Acme");
    expect(rows[2]).toHaveTextContent("管理员权限");
    expect(table.textContent).not.toMatch(/kb_scope|builtin_capability|team_tool_op|\bgroup\b|\buser\b/);
  });

  it("names shared files and legacy org grants like team grants", async () => {
    api.fetchResourceGrants.mockResolvedValue({
      items: [
        grant({ id: "grt_file", resource_kind: "artifact", resource_id: "art_report", principal_type: "org", principal_id: "team_1", permission: "read" }),
        grant({ id: "grt_other", resource_kind: "artifact", resource_id: "art_other", principal_type: "org", principal_id: "org_elsewhere", permission: "read" }),
      ],
    });
    renderIntl(<AdminAccessPage />);
    const table = await screen.findByRole("table", { name: "资源授权" });
    await waitFor(() => expect(table).toHaveTextContent("Acme"));
    const [current, other] = within(table).getAllByRole("row").slice(1);
    expect(current).toHaveTextContent("文件");
    expect(current).toHaveTextContent("art_report");
    expect(current).toHaveTextContent("Acme");
    expect(current).toHaveTextContent("团队 · team_1");
    // Another team's id has no name here: it stays as the ID, under the team label.
    expect(other).toHaveTextContent("org_elsewhere");
    expect(other).toHaveTextContent("团队");
    expect(table.textContent).not.toMatch(/\bartifact\b|\borg\b/);
  });

  it("group scopes read as the Space name or the whole team", async () => {
    renderIntl(<AdminAccessPage />);
    expect(await screen.findByRole("button", { name: /财务组.*全团队/ })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /销售经理.*销售/ })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("team-wide");
  });

  it("creates a group in the Space picked by name", async () => {
    api.createAccessGroup.mockResolvedValue({});
    const { container } = renderIntl(<AdminAccessPage />);
    const form = container.querySelector("form.access-form") as HTMLFormElement;
    fireEvent.change(within(form).getAllByRole("textbox")[0], { target: { value: "华东" } });
    const picker = within(form).getByRole("combobox", { name: "空间" });
    fireEvent.focus(picker);
    fireEvent.click(await screen.findByRole("option", { name: /销售/ }));
    expect(spaces.fetchTeamSpacesPage).toHaveBeenCalledWith(expect.objectContaining({ status: "active" }));
    fireEvent.submit(form);
    await waitFor(() => expect(api.createAccessGroup).toHaveBeenCalledWith({ name: "华东", description: "", workspace_id: "ws_sales" }));
  });

  it("explain asks for a Space first, then states the reason in words", async () => {
    api.explainPermission.mockResolvedValue({
      allowed: false, reason: "not_in_allowlist", shadow: false, grant_id: null,
      access_context: { workspace_role: "member", group_ids: [], policy_epoch: 3 },
    });
    renderIntl(<AdminAccessPage />);
    const section = (await screen.findByRole("heading", { name: "解释" })).closest("section") as HTMLElement;
    fireEvent.change(within(section).getByPlaceholderText("resource_id"), { target: { value: "workspace:ws_sales" } });
    fireEvent.click(within(section).getByRole("button", { name: "解释" }));
    expect(await within(section).findByText("请选择要检查的空间。")).toBeInTheDocument();
    expect(api.explainPermission).not.toHaveBeenCalled();

    const picker = within(section).getByRole("combobox", { name: "空间" });
    fireEvent.focus(picker);
    fireEvent.click(await screen.findByRole("option", { name: /销售/ }));
    expect(spaces.fetchTeamSpacesPage).toHaveBeenCalledWith(expect.objectContaining({ status: "all" }));
    fireEvent.click(within(section).getByRole("button", { name: "解释" }));
    await waitFor(() => expect(api.explainPermission).toHaveBeenCalledWith(expect.objectContaining({ workspace_id: "ws_sales" })));
    expect(await within(section).findByText("这项资源有允许名单，而名单上没有适用于你的「允许」授权。")).toBeInTheDocument();
    expect(section.textContent).not.toContain("not_in_allowlist");
  });

  it("an unknown explain reason falls back to its code", async () => {
    api.explainPermission.mockResolvedValue({
      allowed: true, reason: "future_reason", shadow: false, grant_id: null, access_context: {},
    });
    renderIntl(<AdminAccessPage />);
    const section = (await screen.findByRole("heading", { name: "解释" })).closest("section") as HTMLElement;
    fireEvent.focus(within(section).getByRole("combobox", { name: "空间" }));
    fireEvent.click(await screen.findByRole("option", { name: /销售/ }));
    fireEvent.change(within(section).getByPlaceholderText("resource_id"), { target: { value: "x" } });
    fireEvent.click(within(section).getByRole("button", { name: "解释" }));
    expect(await within(section).findByText("future_reason")).toBeInTheDocument();
  });
});
