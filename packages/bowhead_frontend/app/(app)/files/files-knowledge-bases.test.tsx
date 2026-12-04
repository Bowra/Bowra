/**
 * Knowledge bases on the Files page: "加入知识库" adds to the chosen knowledge base, `?add_to_kb=<id>` preselects it
 * without opening the dialog, and the links open the knowledge base page (the result is a global toast).
 */
import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { SPACES_FIXTURE, directoryFixture } from "@/components/knowledge/bases/kb-target-picker.fixtures";
import type { FileDTO } from "@/lib/api";
import messagesZh from "@/messages/zh-CN.json";

const api = vi.hoisted(() => ({
  listFiles: vi.fn(),
  fetchFilesUsage: vi.fn(),
  promoteFileToKb: vi.fn(),
}));

const push = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", async (orig) => ({ ...(await orig<Record<string, unknown>>()), ...api }));
vi.mock("@/lib/use-app-router", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useAppRouter: () => ({ push, replace: vi.fn() }),
}));
vi.mock("@/lib/auth-api", () => ({ fetchMe: vi.fn(async () => ({ team_role: "member" })) }));
vi.mock("@/lib/use-space", () => ({
  useSpaceSelection: () => ({ activeId: "ws_1", items: SPACES_FIXTURE, loading: false, error: null, setActiveId: () => {}, refresh: () => {} }),
}));
vi.mock("@/lib/kb-ingestion-readiness", () => ({ useKbIngestionReadiness: () => ({ state: "ready", retry: vi.fn() }) }));
vi.mock("@/components/knowledge/bases/use-knowledge-bases", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/knowledge/bases/use-knowledge-bases")>()),
  useKnowledgeBaseDirectory: () => ({ directory: directoryFixture(), loading: false, error: null, refresh: vi.fn() }),
}));
vi.mock("@/components/shell/AppShell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/components/shell/Topbar", () => ({ Topbar: () => null }));
vi.mock("@/components/files/file-drawer", () => ({ FileDrawer: () => <div data-testid="file-preview" /> }));

import { ToastContainer } from "@/components/chat/toast-container";
import { _clearAllToasts } from "@/lib/use-toast";

import FilesPage from "./page";

const T = "2026-09-22T07:15:00Z";
const file = (id: string, name: string, extra: Partial<FileDTO> = {}): FileDTO => ({
  file_id: id, filename: name, mime: "application/pdf", mime_family: "pdf", size: 1024, source: "upload",
  origin: "upload", created_at: T, last_used_at: T, deleted_at: null, category: null, category_source: null,
  usage_count: 1, kind: "upload", trust: "user", in_kb: false, kb_promotable: true, kb: null,
  session_id: null, session_title: null, has_canvas_ref: false, retention_hint: null, url: `/api/v1/files/${id}`,
  ...extra,
});
const PLAIN = file("f_plain", "九月销售.pdf");
const IN_KB = file("f_kb", "经营手册.pdf", {
  in_kb: true,
  kb: { file_id: "kbf_7", scope: "space", workspace_id: "ws_1", parse_status: "done", parse_progress_pct: null, parse_stuck: false, parse_error_code: null },
});

beforeEach(() => {
  window.history.replaceState(null, "", "/files/?add_to_kb=kb_ops");
  api.listFiles.mockImplementation(async (params: { include_deleted?: boolean }) => {
    const items = params.include_deleted ? [] : [PLAIN, IN_KB];
    return { items, total: items.length, size_total_bytes: 2048 };
  });
  api.fetchFilesUsage.mockResolvedValue(null);
  api.promoteFileToKb.mockResolvedValue({ file_id: "kbf_new", workspace_id: "ws_1" });
});
afterEach(() => {
  cleanup();
  _clearAllToasts();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
  delete window.__BOWHEAD_BASE_PATH__;
});

async function addPlainToKnowledgeBase() {
  renderIntl(<><FilesPage /><ToastContainer /></>);
  await screen.findByText("九月销售.pdf");
  fireEvent.click(screen.getByTestId("kb-add"));
  fireEvent.click(screen.getByTestId("kb-add-confirm"));
}

describe("Files page · knowledge bases", () => {
  it("preselects ?add_to_kb without opening the dialog, adds to that knowledge base and links to it", async () => {
    renderIntl(<><FilesPage /><ToastContainer /></>);
    await screen.findByText("九月销售.pdf");
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByTestId("kb-add"));
    expect(screen.getByTestId("kb-target-kb_ops")).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByTestId("kb-add-confirm"));
    await waitFor(() => expect(api.promoteFileToKb).toHaveBeenCalledWith("f_plain", "space", "kb_ops"));
    const toastNode = await screen.findByTestId("toast-success");
    expect(toastNode).toHaveTextContent("已加入知识库 · 九月销售.pdf");
    const link = within(toastNode).getByRole("link", { name: "查看处理进度" });
    expect(link).toHaveAttribute("href", "/knowledge/base/?file_id=kbf_new&space=ws_1");
    fireEvent.click(link);
    expect(push).toHaveBeenCalledWith("/knowledge/base/?file_id=kbf_new&space=ws_1");
    await waitFor(() => expect(screen.queryByTestId("toast-success")).toBeNull());
  });

  it("prefixes the progress link once below a deployment prefix", async () => {
    window.__BOWHEAD_BASE_PATH__ = "/bowhead";
    await addPlainToKnowledgeBase();
    const link = within(await screen.findByTestId("toast-success")).getByRole("link", { name: "查看处理进度" });
    expect(link).toHaveAttribute("href", "/bowhead/knowledge/base/?file_id=kbf_new&space=ws_1");
    fireEvent.click(link);
    expect(push).toHaveBeenCalledWith("/knowledge/base/?file_id=kbf_new&space=ws_1");
  });

  it("without ?add_to_kb defaults to My knowledge, not the current Space's default", async () => {
    window.history.replaceState(null, "", "/files/");
    api.promoteFileToKb.mockResolvedValue({ file_id: "kbf_new", workspace_id: null });
    renderIntl(<FilesPage />);
    await screen.findByText("九月销售.pdf");
    fireEvent.click(screen.getByTestId("kb-add"));
    expect(screen.getByTestId("kb-target-kb_my")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("kb-target-kb_space")).toHaveAttribute("aria-checked", "false");
    fireEvent.click(screen.getByTestId("kb-add-confirm"));
    await waitFor(() => expect(api.promoteFileToKb).toHaveBeenCalledWith("f_plain", "personal", "kb_my"));
  });

  it("the Knowledge column opens the knowledge base page with the file selected", async () => {
    renderIntl(<FilesPage />);
    await screen.findByText("经营手册.pdf");
    expect(screen.getByRole("link", { name: "在知识库中查看" })).toHaveAttribute("href", "/knowledge/base/?file_id=kbf_7&space=ws_1");
  });

  it("explains knowledge-base refusals after adding", async () => {
    api.promoteFileToKb.mockRejectedValue(new Error("knowledge_base_scope_mismatch"));
    await addPlainToKnowledgeBase();
    expect(await screen.findByTestId("toast-error")).toHaveTextContent(
      messagesZh.knowledge_base.errors.knowledge_base_scope_mismatch,
    );
  });
});
