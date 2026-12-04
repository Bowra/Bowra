/**
 * Knowledge-base deep links (Library › Files Knowledge Base column, View Processing Progress after adding, citations):
 *   /knowledge/base/?id=<knowledge base id>&file_id=<knowledge-base file id>[&chunk_id=<chunk id>]
 * (the page switches to a linked Space before the Files tab mounts; see kb-page.test.tsx).
 *
 * Contract:
 *   1. Unreadable file (deleted / no permission) → explicit in-page notice, no silent fallback to list
 *   2. Closing drawer removes file_id / chunk_id from URL (retain other parameters); reentering the same deep link reopens it
 *   3. A chunk opened from a content search result is labelled as a search hit, other chunk links as answer citations
 */

import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { KbFileDTO } from "@/lib/kb-api";
import type { KnowledgeBaseDTO } from "@/lib/knowledge-bases-api";
import messagesEn from "@/messages/en-US.json";

const mocks = vi.hoisted(() => ({
  listKbFiles: vi.fn(),
  getFile: vi.fn(),
  fetchChunks: vi.fn(),
  fetchMe: vi.fn(),
  listDocTypes: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("@/lib/use-app-router", () => ({
  useAppRouter: () => ({ push: vi.fn(), replace: mocks.replace }),
}));


vi.mock("@/lib/use-space", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/use-space")>();
  return {
    ...actual,
    useSpaceSelection: () => ({
      items: [{ id: "ws_b", name: "Space B", desc: "" }],
      activeId: "ws_b",
      loading: false,
      error: null,
      setActiveId: vi.fn(),
      refresh: vi.fn(),
    }),
  };
});

vi.mock("@/lib/kb-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/kb-api")>();
  return {
    ...actual,
    getKbFile: (...args: unknown[]) => mocks.getFile(...args),
    fetchKbFileChunks: (...args: unknown[]) => mocks.fetchChunks(...args),
  };
});

vi.mock("@/lib/knowledge-bases-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/knowledge-bases-api")>();
  return { ...actual, listKnowledgeBaseFiles: (...args: unknown[]) => mocks.listKbFiles(...args) };
});

vi.mock("./kb-me", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./kb-me")>();
  return { ...actual, fetchKbMe: (...args: unknown[]) => mocks.fetchMe(...args) };
});

vi.mock("@/lib/kb-knowledge-tables-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/kb-knowledge-tables-api")>();
  return { ...actual, listKnowledgeTables: (...args: unknown[]) => mocks.listDocTypes(...args) };
});

import { KbFilesManager } from "./kb-files-manager";

const KB: KnowledgeBaseDTO = {
  id: "kbase_ops",
  is_default: false,
  home: "space",
  home_id: "ws_b",
  name: "Contracts",
  description: null,
  audience: "space",
  audience_level: "use",
  level: "edit",
  owner: { user_id: "u_owner", name: "Owner" },
  can: { add_files: true, manage: false, transfer: false, delete: false },
  file_count: 1,
  failed_count: 0,
  updated_at: "2026-09-24T00:00:00Z",
  revision: 1,
};

function ui(props: { initialFileId?: string | null; initialChunkId?: string | null; viewQuery?: string }) {
  return (
    <NextIntlClientProvider locale="en-US" messages={messagesEn}>
      <KbFilesManager knowledgeBase={KB} uploadRequest={0} {...props} />
    </NextIntlClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.fetchMe.mockResolvedValue({ user_id: "u_me", workspace_id: "ws_b", team_id: "team_main", role: "user" });
  mocks.listDocTypes.mockResolvedValue({ items: [] });
  mocks.listKbFiles.mockResolvedValue({ files: [], total: 0, has_more: false });
  mocks.getFile.mockRejectedValue(new Error("404"));
  mocks.fetchChunks.mockResolvedValue({ chunks: [], total: 0 });
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

function dto(id: string): KbFileDTO {
  return {
    file_id: id,
    artifact_id: `art_${id}`,
    filename: "contract.md",
    mime_type: "text/markdown",
    size_bytes: 100,
    scope: "space",
    scope_id: "ws_b",
    workspace_id: "ws_b",
    team_id: "team_main",
    uploaded_by: "u_me",
    uploaded_at: "2026-09-24T00:00:00Z",
    parse_status: "queued",
    parse_progress_pct: null,
    parse_layer: null,
    parse_error: null,
    parse_duration_ms: null,
    chunks_count: 0,
    cite_count: 0,
    last_cited_at: null,
    use_llm_marker: false,
    doc_type_id: null,
    summary_json: null,
    version: 1,
    soft_deleted_at: null,
  } as KbFileDTO;
}

describe("KbFilesManager · 深链失败提示与关闭后的地址", () => {
  it("文件读不到（404 / 无权限）：页内明确提示，并去掉失效的文件参数", async () => {
    window.history.replaceState(null, "", "/knowledge/base/?id=kbase_ops&file_id=kbf_gone&chunk_id=c1");
    render(ui({ initialFileId: "kbf_gone", initialChunkId: "c1" }));
    const notice = await screen.findByTestId("kb-deeplink-failed");
    expect(notice).toHaveTextContent(messagesEn.knowledge_base.files_view.deep_link_failed);
    expect(mocks.replace).toHaveBeenCalledWith("/knowledge/base/?id=kbase_ops", { scroll: false });
    fireEvent.click(screen.getByRole("button", { name: messagesEn.knowledge_base.files_view.deep_link_dismiss }));
    expect(screen.queryByTestId("kb-deeplink-failed")).toBeNull();
  });

  it("打开成功不显示提示；关闭抽屉后去掉 file_id / chunk_id，再次进入同一深链重新打开", async () => {
    mocks.getFile.mockResolvedValue(dto("kbf_1"));
    window.history.replaceState(null, "", "/knowledge/base/?id=kbase_ops&file_id=kbf_1&chunk_id=c1");
    const { rerender } = render(ui({ initialFileId: "kbf_1", initialChunkId: "c1" }));
    await screen.findByTestId("kb-file-drawer");
    expect(screen.queryByTestId("kb-deeplink-failed")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: messagesEn.knowledge_base.drawer.close_aria }));
    expect(screen.queryByTestId("kb-file-drawer")).toBeNull();
    expect(mocks.replace).toHaveBeenCalledWith("/knowledge/base/?id=kbase_ops", { scroll: false });

    // Router removes parameters → page passes null; reenter same deep link → parameters return and drawer reopens.
    window.history.replaceState(null, "", "/knowledge/base/?id=kbase_ops");
    rerender(ui({ initialFileId: null, initialChunkId: null }));
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId("kb-file-drawer")).toBeNull();
    rerender(ui({ initialFileId: "kbf_1", initialChunkId: "c1" }));
    await screen.findByTestId("kb-file-drawer");
    expect(mocks.getFile).toHaveBeenCalledTimes(2);
  });
});

describe("KbFilesManager · where a chunk link came from", () => {
  const ready = () => ({ ...dto("kbf_1"), parse_status: "done", chunks_count: 1 }) as KbFileDTO;
  const hitLabel = async () => {
    const card = await screen.findByTestId("kb-chunk-card");
    return card.querySelector(".loc")?.textContent ?? "";
  };

  beforeEach(() => {
    mocks.getFile.mockResolvedValue(ready());
    mocks.fetchChunks.mockResolvedValue({
      chunks: [{ chunk_id: "c1", content: "命中的正文", page: null, section_title: null, role: "body", chunk_index: 1 }],
      total: 1,
    });
  });

  it("labels a chunk opened from a content search result (chunk_from=search) as a search hit", async () => {
    window.history.replaceState(null, "", "/knowledge/base/?id=kbase_ops&file_id=kbf_1&chunk_id=c1&chunk_from=search");
    render(ui({ initialFileId: "kbf_1", initialChunkId: "c1", viewQuery: "id=kbase_ops&file_id=kbf_1&chunk_id=c1&chunk_from=search" }));
    expect(await hitLabel()).toContain(messagesEn.knowledge_base.drawer.search_hit);
    expect(document.body.textContent).not.toContain(messagesEn.knowledge_base.drawer.cited_hit);
    // Closing the drawer drops the origin with the chunk.
    fireEvent.click(screen.getByRole("button", { name: messagesEn.knowledge_base.drawer.close_aria }));
    expect(mocks.replace).toHaveBeenLastCalledWith("/knowledge/base/?id=kbase_ops", { scroll: false });
  });

  it("keeps the answer-citation label for chunk links without it", async () => {
    window.history.replaceState(null, "", "/knowledge/base/?id=kbase_ops&file_id=kbf_1&chunk_id=c1");
    render(ui({ initialFileId: "kbf_1", initialChunkId: "c1", viewQuery: "id=kbase_ops&file_id=kbf_1&chunk_id=c1" }));
    expect(await hitLabel()).toContain(messagesEn.knowledge_base.drawer.cited_hit);
  });
});
