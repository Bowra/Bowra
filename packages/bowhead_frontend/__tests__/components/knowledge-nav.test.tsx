// /knowledge sections Knowledge bases / Document matrix / Extraction tables / Templates (PRD §4.1 Q1), drawn as
// PageFrame's underline tabs (Header, Language & Paging Spec §2, D5).
import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { directoryFixture } from "@/components/knowledge/bases/kb-directory.fixtures";

const mocks = vi.hoisted(() => ({
  search: "",
  push: vi.fn(),
  docTypes: vi.fn(),
  views: vi.fn(),
  matrices: vi.fn(),
  team: vi.fn(),
}));

vi.mock("@/lib/kb-capabilities-api", () => ({ fetchKbCapabilities: vi.fn().mockResolvedValue(null) }));
vi.mock("@/components/shell/AppShell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/knowledge/bases/kb-directory", () => ({ KbDirectory: () => <div data-testid="kb-directory-stub" /> }));
vi.mock("@/components/knowledge/bases/use-knowledge-bases", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/knowledge/bases/use-knowledge-bases")>()),
  useKnowledgeBaseDirectory: () => ({ directory: directoryFixture(), loading: false, error: null, refresh: vi.fn() }),
}));
vi.mock("@/components/knowledge/matrix/matrix-tab", () => ({
  MatrixTab: ({ section }: { section?: string }) => <div data-testid="matrix-tab" data-section={section ?? ""} />,
}));
vi.mock("@/lib/auth/use-auth-redirect", () => ({
  useAuthRedirect: () => ({
    status: "authed",
    me: { capabilities: {} },
    isTeamAdmin: false,
    error: null,
  }),
}));
vi.mock("@/lib/kb-knowledge-tables-api", () => ({
  listDocTypesWithStats: (...args: unknown[]) => mocks.docTypes(...args),
}));
vi.mock("@/lib/kb-matrix/template-view", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/kb-matrix/template-view")>();
  return { ...actual, listTemplateViews: (...args: unknown[]) => mocks.views(...args) };
});
vi.mock("@/lib/kb-matrix/snapshot-api", () => ({
  listMatrices: (...args: unknown[]) => mocks.matrices(...args),
}));
vi.mock("@/lib/kb-matrix/team-template-api", () => ({
  listTeamTemplates: (...args: unknown[]) => mocks.team(...args),
}));
vi.mock("@/lib/use-space", () => ({
  useSpaceSelection: () => ({
    items: [{ id: "ws_1", name: "Space one", desc: "" }],
    activeId: "ws_1",
    loading: false,
    error: null,
    refresh: vi.fn(),
  }),
}));
vi.mock("@/lib/use-app-router", () => ({ useAppRouter: () => ({ push: mocks.push, replace: vi.fn() }) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(mocks.search) }));

import KnowledgePage from "@/app/(app)/knowledge/page";
import ExtractionTablesPage from "@/app/(app)/knowledge/extraction-tables/page";

function dt(id: string, kind: string, total: number) {
  return { doc_type_id: id, name: id, kind, fields: [], record_count: total };
}

describe("/knowledge · section tabs", () => {
  beforeEach(() => {
    mocks.search = "";
    mocks.push.mockReset();
    // 2 extraction tables (one with results) + a graduated template with results → 3 Extraction tables;
    // seed + template + graduated + 1 Team library entry → 4 Templates.
    mocks.docTypes.mockResolvedValue({
      items: [dt("seed_a", "seed", 0), dt("tpl_b", "template", 0), dt("m_c", "manual", 3), dt("m_d", "manual", 0), dt("g_e", "graduated", 1)],
      stats: {},
    });
    mocks.views.mockResolvedValue([]);
    mocks.matrices.mockResolvedValue([{ matrixId: "mx_1" }, { matrixId: "mx_2" }, { matrixId: "mx_3" }]);
    mocks.team.mockResolvedValue([{ entry_id: "ot_1" }]);
  });
  afterEach(cleanup);

  it("four link tabs; counts show placeholders while loading (never 0), then each counts its listed objects", async () => {
    let resolveDocTypes!: (v: unknown) => void;
    mocks.docTypes.mockReturnValueOnce(new Promise((r) => { resolveDocTypes = r; }));
    const { container } = renderIntl(<KnowledgePage />);
    const nav = await screen.findByTestId("kb-nav");
    expect(within(nav).getAllByRole("link").map((b) => b.querySelector("span")?.textContent)).toEqual(["知识库", "文档矩阵", "提取表", "模板"]);
    expect(nav.querySelectorAll(".cnt--loading")).toHaveLength(3);
    expect(screen.getByTestId("kb-nav-matrix")).not.toHaveTextContent(/\d/);

    resolveDocTypes({
      items: [dt("seed_a", "seed", 0), dt("tpl_b", "template", 0), dt("m_c", "manual", 3), dt("m_d", "manual", 0), dt("g_e", "graduated", 1)],
      stats: {},
    });
    await waitFor(() => expect(screen.getByTestId("kb-nav-matrix")).toHaveTextContent("文档矩阵3"));
    expect(screen.getByTestId("kb-nav-records")).toHaveTextContent("提取表3");
    expect(screen.getByTestId("kb-nav-templates")).toHaveTextContent("模板4");
    expect(container.querySelector(".ui-page-tabs .cnt--loading")).toBeNull();
  });

  it("矩阵或团队模板库接口不可用时计数照常：对应部分按空计", async () => {
    mocks.matrices.mockRejectedValue(new Error("404"));
    mocks.team.mockRejectedValue(new Error("404"));
    renderIntl(<KnowledgePage />);
    await waitFor(() => expect(screen.getByTestId("kb-nav-matrix")).toHaveTextContent("文档矩阵0"));
    expect(screen.getByTestId("kb-nav-records")).toHaveTextContent("提取表3");
    expect(screen.getByTestId("kb-nav-templates")).toHaveTextContent("模板3");
  });

  it("marks only the current section, and a plain click opens the dedicated route (keeping scope/space)", async () => {
    mocks.search = "scope=team&file_id=f_1";
    renderIntl(<ExtractionTablesPage />);
    const nav = await screen.findByTestId("kb-nav");
    expect(Array.from(nav.querySelectorAll("[aria-current='page']"))).toEqual([screen.getByTestId("kb-nav-records")]);
    const templates = screen.getByTestId("kb-nav-templates");
    expect(templates.getAttribute("href")).toBe("/knowledge/templates/?scope=team");
    fireEvent.click(templates);
    expect(mocks.push).toHaveBeenCalledWith("/knowledge/templates/?scope=team", { scroll: false });
  });
});
