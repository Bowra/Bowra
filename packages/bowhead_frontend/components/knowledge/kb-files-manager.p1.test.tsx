/**
 * KB file view P1 — KB UX cleanup interaction design §4 / designs 02, 03, 06, 01b·2c.
 *
 * Deep search shows count within the knowledge base and hit location; no hits offers filename search; opening hit row
 * drawer puts hit fragment first; Use in chat shares library-file handoff; ≤ 1280 hides type column; ≤ 640 uses two-line
 * list retaining status.
 */

import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installFakeIntersectionObserver } from "@/__tests__/fake-intersection-observer";
import { ToastContainer } from "@/components/chat/toast-container";
import type { KbFileDTO, KbSearchResultChunk } from "@/lib/kb-api";
import type { KnowledgeBaseDTO } from "@/lib/knowledge-bases-api";
import { _clearAllToasts } from "@/lib/use-toast";
import messagesZh from "@/messages/zh-CN.json";
import { openRowMenu } from "@/__tests__/row-actions";

const zh = messagesZh.knowledge_base;

const mocks = vi.hoisted(() => ({
  fetchFiles: vi.fn(),
  uploadFile: vi.fn(),
  push: vi.fn(),
  searchKb: vi.fn(),
  getKbFile: vi.fn(),
  fetchChunks: vi.fn(),
  fetchMe: vi.fn(),
  listDocTypes: vi.fn(),
  handoff: vi.fn(),
  prepareChat: vi.fn(),
  reparse: vi.fn(),
  deleteFile: vi.fn(),
  bulkDelete: vi.fn(),
  evictChunks: vi.fn(),
}));

vi.mock("@/lib/canvas-pm-adapter/kb-chunk-cache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/canvas-pm-adapter/kb-chunk-cache")>();
  return { ...actual, evictKbChunks: (...args: unknown[]) => mocks.evictChunks(...args) };
});


vi.mock("@/lib/use-app-router", () => ({
  useAppRouter: () => ({ push: mocks.push, replace: vi.fn() }),
}));
vi.mock("@/lib/kb-ingestion-readiness", () => ({
  useKbIngestionReadiness: () => ({ state: "ready", retry: vi.fn() }),
}));


vi.mock("@/lib/composer-handoff", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/composer-handoff")>();
  return { ...actual, handoffAttachmentsToNewChat: (...args: unknown[]) => mocks.handoff(...args) };
});

vi.mock("@/lib/use-space", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/use-space")>();
  return {
    ...actual,
    useSpaceSelection: () => ({
      items: [{ id: "ws_main", name: "商超零售场景" }],
      activeId: "ws_main",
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
    prepareKbChatAttachment: (...args: unknown[]) => mocks.prepareChat(...args),
    uploadKbFile: (...args: unknown[]) => mocks.uploadFile(...args),
    searchKb: (...args: unknown[]) => mocks.searchKb(...args),
    getKbFile: (...args: unknown[]) => mocks.getKbFile(...args),
    fetchKbFileChunks: (...args: unknown[]) => mocks.fetchChunks(...args),
    reparseKbFile: (...args: unknown[]) => mocks.reparse(...args),
    deleteKbFile: (...args: unknown[]) => mocks.deleteFile(...args),
    bulkDeleteKbFiles: (...args: unknown[]) => mocks.bulkDelete(...args),
  };
});

// The knowledge base's file list; `mocks.fetchFiles` receives the list parameters.
vi.mock("@/lib/knowledge-bases-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/knowledge-bases-api")>();
  return { ...actual, listKnowledgeBaseFiles: (_id: string, params: unknown) => mocks.fetchFiles(params) };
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

function file(overrides: Partial<KbFileDTO> = {}): KbFileDTO {
  return {
    file_id: "kbf_1",
    artifact_id: "art_1",
    filename: "供应商合同-华东区.pdf",
    mime_type: "application/pdf",
    size_bytes: 3_200_000,
    scope: "personal",
    scope_id: "u_me",
    workspace_id: "ws_main",
    team_id: "team_main",
    uploaded_by: "u_me",
    uploaded_at: "2026-09-24T05:10:00Z",
    parse_status: "done",
    parse_progress_pct: null,
    parse_layer: null,
    parse_error: null,
    parse_duration_ms: null,
    chunks_count: 3,
    cite_count: 0,
    last_cited_at: null,
    use_llm_marker: false,
    doc_type_id: null,
    summary_json: null,
    version: 1,
    soft_deleted_at: null,
    can_delete: true,
    can_change_scope: true,
    ...overrides,
  } as KbFileDTO;
}

const KB: KnowledgeBaseDTO = {
  id: "kbase_contracts",
  is_default: false,
  home: "personal",
  home_id: "u_me",
  name: "我的合同",
  description: null,
  audience: "owner",
  audience_level: "use",
  level: "manage",
  owner: { user_id: "u_me", name: "我" },
  can: { add_files: true, manage: true, transfer: true, delete: true },
  file_count: 1,
  failed_count: 0,
  updated_at: "2026-09-24T05:10:00Z",
  revision: 1,
};

function hit(overrides: Partial<KbSearchResultChunk> = {}): KbSearchResultChunk {
  return {
    chunk_id: "c_hit",
    content: "华东区门店的付款方式为月结",
    file_id: "kbf_1",
    file_name: "供应商合同-华东区.pdf",
    page: 3,
    section_title: null,
    role: "intro",
    score: 0.8,
    scope: "personal",
    chunk_index: 5,
    ...overrides,
  };
}

let mediaMatches: Record<string, boolean> = {};
function installMatchMedia() {
  window.matchMedia = ((query: string) => ({
    matches: mediaMatches[query] ?? false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  vi.clearAllMocks();
  mediaMatches = {};
  installMatchMedia();
  mocks.fetchMe.mockResolvedValue({ user_id: "u_me", team_id: "team_main", is_team_admin: false });
  mocks.listDocTypes.mockResolvedValue([]);
  mocks.fetchFiles.mockResolvedValue({ files: [file()], total: 1, has_more: false });
  mocks.searchKb.mockResolvedValue({ chunks: [], total_candidates: 0, rerank_used: true, latency_ms: 1 });
  mocks.getKbFile.mockResolvedValue(file());
  mocks.fetchChunks.mockResolvedValue({
    chunks: [
      { chunk_id: "c_1", content: "第一段", page: null, section_title: null, role: "intro", chunk_index: 1 },
      { chunk_id: "c_hit", content: "华东区门店的付款方式为月结", page: 3, section_title: null, role: "intro", chunk_index: 5 },
    ],
    total: 2,
  });
});

afterEach(() => {
  cleanup();
  _clearAllToasts();
  // @ts-expect-error jsdom lacks matchMedia; restore original state.
  delete window.matchMedia;
});

function renderManager() {
  return render(
    <NextIntlClientProvider locale="zh-CN" messages={messagesZh}>
      <KbFilesManager knowledgeBase={KB} uploadRequest={0} />
      <ToastContainer />
    </NextIntlClientProvider>,
  );
}

async function deepSearch(q: string) {
  fireEvent.change(screen.getByPlaceholderText(zh.search_placeholder), { target: { value: q } });
  fireEvent.click(screen.getByRole("button", { name: new RegExp(zh.filter.deep_search) }));
}

describe("内容深搜", () => {
  it("写出知识库内找到的文件数，命中片段前标出页码", async () => {
    mocks.searchKb.mockResolvedValue({ chunks: [hit()], total_candidates: 1, rerank_used: true, latency_ms: 1 });
    renderManager();
    await deepSearch("门店");
    expect(await screen.findByTestId("kb-deep-count")).toHaveTextContent("在「我的合同」中找到 1 个文件");
    expect(screen.getByTestId("kb-hit-loc")).toHaveTextContent("第 3 页");
  });

  it("shows the hit's words, not the parser's HTML, in the snippet", async () => {
    mocks.searchKb.mockResolvedValue({
      chunks: [hit({ content: "<p>本品包装中</p> <p>【有效期】本品有效期为 36 个月</p> <p>纯度&gt;99%</p>" })],
      total_candidates: 1,
      rerank_used: true,
      latency_ms: 1,
    });
    renderManager();
    await deepSearch("有效期");
    const snippet = (await screen.findByTestId("kb-hit-loc")).parentElement!;
    expect(snippet).toHaveTextContent("【有效期】本品有效期为 36 个月");
    expect(snippet.textContent).not.toMatch(/<\/?p>|&gt;/);
  });

  it("没有页码时用章节，再没有时用第 N 段", async () => {
    mocks.searchKb.mockResolvedValue({
      chunks: [
        hit({ page: null, section_title: "二、付款方式" }),
        hit({ chunk_id: "c2", file_id: "kbf_2", page: null, section_title: null, chunk_index: 7 }),
      ],
      total_candidates: 2,
      rerank_used: true,
      latency_ms: 1,
    });
    mocks.getKbFile.mockImplementation(async (id: string) => file({ file_id: id, filename: `${id}.pdf` }));
    renderManager();
    await deepSearch("付款");
    await waitFor(() => expect(screen.getAllByTestId("kb-hit-loc")).toHaveLength(2));
    expect(screen.getAllByTestId("kb-hit-loc").map((el) => el.textContent)).toEqual(["章节「二、付款方式」", "第 7 段"]);
  });

  it("无命中时可以关闭深搜按文件名搜（保留关键词）", async () => {
    renderManager();
    await deepSearch("量子纠缠火锅配方");
    expect(await screen.findByText("「我的合同」中没有找到相关内容")).toBeInTheDocument();
    expect(screen.queryByTestId("kb-deep-count")).not.toBeInTheDocument();

    const before = mocks.searchKb.mock.calls.length;
    fireEvent.click(within(screen.getByTestId("kb-empty-deep")).getByRole("button", { name: zh.files_view.deep_by_name }));
    await waitFor(() => expect(mocks.fetchFiles).toHaveBeenLastCalledWith(expect.objectContaining({ q: "量子纠缠火锅配方" })));
    expect(mocks.searchKb.mock.calls.length).toBe(before);
  });

  it("点命中行打开抽屉，命中片段置顶高亮", async () => {
    mocks.searchKb.mockResolvedValue({ chunks: [hit()], total_candidates: 1, rerank_used: true, latency_ms: 1 });
    renderManager();
    await deepSearch("门店");
    fireEvent.click(await screen.findByTestId("kb-files-row"));
    await waitFor(() => expect(screen.getAllByTestId("kb-chunk-card")).toHaveLength(2));
    const cards = screen.getAllByTestId("kb-chunk-card");
    expect(cards[0]).toHaveAttribute("data-chunk-id", "c_hit");
    expect(cards[0]).toHaveClass("hit");
    expect(cards[0]).toHaveTextContent("第 3 页 · 搜索命中");
    expect(cards[1]).not.toHaveClass("hit");
  });

  it("names the hit location in text on the narrow two-line row, which has no snippet", async () => {
    mediaMatches = { "(max-width: 640px)": true, "(max-width: 1280px)": true };
    mocks.searchKb.mockResolvedValue({ chunks: [hit()], total_candidates: 1, rerank_used: true, latency_ms: 1 });
    renderManager();
    await deepSearch("门店");
    const list = await screen.findByTestId("kb-files-list");
    await waitFor(() => expect(within(list).getByTestId("kb-hit-loc")).toHaveTextContent("第 3 页 · 搜索命中"));
    expect(within(list).getByTestId("kb-files-row")).toHaveClass("hit");
  });

  it("still names a narrow-row hit that has no page, section or paragraph", async () => {
    mediaMatches = { "(max-width: 640px)": true, "(max-width: 1280px)": true };
    mocks.searchKb.mockResolvedValue({ chunks: [hit({ page: null, section_title: null, chunk_index: null })], total_candidates: 1, rerank_used: true, latency_ms: 1 });
    renderManager();
    await deepSearch("门店");
    const list = await screen.findByTestId("kb-files-list");
    await waitFor(() => expect(within(list).getByTestId("kb-hit-loc")).toHaveTextContent(/^搜索命中$/));
  });

  it("从普通列表打开抽屉时不置顶任何片段（对照）", async () => {
    renderManager();
    fireEvent.click(await screen.findByTestId("kb-files-row"));
    // A PDF opens on its content; its paragraphs are one tab away.
    fireEvent.click(await screen.findByRole("tab", { name: /^段落/ }));
    await waitFor(() => expect(screen.getAllByTestId("kb-chunk-card")).toHaveLength(2));
    const cards = screen.getAllByTestId("kb-chunk-card");
    expect(cards[0]).toHaveAttribute("data-chunk-id", "c_1");
    expect(cards.some((c) => c.classList.contains("hit"))).toBe(false);
  });
});

describe("在对话中使用", () => {
  it("prepares the owned source before handing canonical metadata to chat", async () => {
    const canonical = { fileId: "art_1", filename: "Canonical source.md", size: 17, mime: "text/markdown" };
    mocks.prepareChat.mockResolvedValueOnce(canonical);
    renderManager();
    fireEvent.click(await screen.findByTestId("kb-files-row"));
    fireEvent.click(await screen.findByTestId("kb-drawer-use-in-chat"));
    await waitFor(() => expect(mocks.prepareChat).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.handoff).toHaveBeenCalledWith([canonical]));
  });

  it("keeps a rejected source out of chat", async () => {
    mocks.prepareChat.mockRejectedValueOnce(new Error("Source admission failed"));
    renderManager();
    fireEvent.click(await screen.findByTestId("kb-files-row"));
    fireEvent.click(await screen.findByTestId("kb-drawer-use-in-chat"));
    await waitFor(() => expect(screen.queryByTestId("kb-file-drawer")).not.toBeInTheDocument());
    expect(mocks.handoff).not.toHaveBeenCalled();
  });

  it("别人上传的文件不给这个入口（附件校验只收本人上传）", async () => {
    mocks.fetchFiles.mockResolvedValue({ files: [file({ uploaded_by: "u_other" })], total: 1, has_more: false });
    renderManager();
    fireEvent.click(await screen.findByTestId("kb-files-row"));
    await screen.findByTestId("kb-file-drawer");
    await waitFor(() => expect(mocks.fetchMe).toHaveBeenCalled());
    expect(screen.queryByTestId("kb-drawer-use-in-chat")).not.toBeInTheDocument();
  });
});

describe("响应式", () => {
  it("≤ 1280 去掉类型列", async () => {
    mediaMatches = { "(max-width: 1280px)": true };
    renderManager();
    await screen.findByTestId("kb-files-row");
    expect(screen.queryByTestId("kb-col-type")).not.toBeInTheDocument();
  });

  it("宽屏保留类型列（对照）", async () => {
    renderManager();
    await screen.findByTestId("kb-files-row");
    expect(screen.getByTestId("kb-col-type")).toBeInTheDocument();
  });

  it("≤ 640 改两行列表，保留状态的最短形式，不提供多选", async () => {
    mediaMatches = { "(max-width: 640px)": true, "(max-width: 1280px)": true };
    mocks.fetchFiles.mockResolvedValue({
      files: [file(), file({ file_id: "kbf_2", filename: "deck.pptx", parse_status: "failed", parse_error_code: "timeout" })],
      total: 2,
      has_more: false,
    });
    renderManager();
    const list = await screen.findByTestId("kb-files-list");
    await waitFor(() => expect(within(list).getAllByTestId("kb-files-row")).toHaveLength(2));
    expect(screen.queryByTestId("kb-files-table")).not.toBeInTheDocument();
    const rows = within(list).getAllByTestId("kb-files-row");
    expect(rows[0]).toHaveTextContent(zh.file_state.ready);
    expect(rows[1]).toHaveTextContent(zh.file_state.failed);
    expect(within(rows[1]).queryByTestId("kb-pill-retry")).not.toBeInTheDocument();
    expect(list.querySelector('[role="checkbox"]')).toBeNull();
    expect(screen.getByRole("button", { name: new RegExp(zh.files_view.filters) })).toBeInTheDocument();
  });
});

describe("页头上传按钮（左栏导航 2b）", () => {
  function managerWith(uploadRequest: number) {
    return (
      <NextIntlClientProvider locale="zh-CN" messages={messagesZh}>
        <KbFilesManager knowledgeBase={KB} uploadRequest={uploadRequest} />
      </NextIntlClientProvider>
    );
  }

  it("每次页头请求打开上传弹窗", async () => {
    const { rerender } = render(managerWith(0));
    await screen.findByPlaceholderText(zh.search_placeholder);
    expect(screen.queryByTestId("kb-upload-modal")).not.toBeInTheDocument();

    rerender(managerWith(1));
    expect(await screen.findByTestId("kb-upload-modal")).toBeInTheDocument();
  });
});

describe("上次处理时原文件未找到", () => {
  it("原件恢复后重试成功会移除同一文件先前的失败提示", async () => {
    const gone = file({ file_id: "kbf_gone", parse_status: "failed", parse_error_code: "source_missing" });
    mocks.fetchFiles.mockResolvedValue({ files: [gone], total: 1, has_more: false });
    mocks.reparse.mockRejectedValueOnce(new Error("source missing")).mockResolvedValueOnce(gone);
    renderManager();
    const row = await screen.findByTestId("kb-files-row");
    const retry = within(row).getByTestId("kb-pill-retry");

    fireEvent.click(retry);
    expect(await screen.findByTestId("toast-error")).toBeInTheDocument();
    fireEvent.click(retry);
    await waitFor(() => expect(screen.queryByTestId("toast-error")).not.toBeInTheDocument());
    expect(screen.getByText(zh.toast.requeued_parse.replace("{name}", gone.filename))).toBeInTheDocument();
  });

  it("恢复后可从状态、菜单或抽屉重试；其他失败照常可重试（对照）", async () => {
    const gone = file({ file_id: "kbf_gone", filename: "deck.pptx", parse_status: "failed", parse_error_code: "source_missing" });
    const timedOut = file({ file_id: "kbf_slow", filename: "big.pdf", parse_status: "failed", parse_error_code: "timeout" });
    mocks.fetchFiles.mockResolvedValue({ files: [gone, timedOut], total: 2, has_more: false });
    mocks.getKbFile.mockImplementation(async (id: string) => (id === gone.file_id ? gone : timedOut));
    renderManager();
    await waitFor(() => expect(screen.getAllByTestId("kb-files-row")).toHaveLength(2));
    const [goneRow, slowRow] = screen.getAllByTestId("kb-files-row");

    // The pill names only the state; retry is a separate button whose accessible name carries the file name.
    expect(within(goneRow).getByRole("button", { name: zh.pill.retry_file.replace("{name}", "deck.pptx") })).toHaveAttribute("data-testid", "kb-pill-retry");
    expect(within(goneRow).getByTitle(zh.fail_reason.source_missing)).toHaveTextContent(new RegExp(`^${zh.pill.parse_failed}$`));
    expect(within(slowRow).getByTestId("kb-pill-retry")).toBeInTheDocument();

    fireEvent.click(within(goneRow).getByRole("button", { name: zh.manager.row_menu.more }));
    expect(screen.getByText(zh.manager.row_menu.reparse)).toBeInTheDocument();
    fireEvent.click(within(slowRow).getByRole("button", { name: zh.manager.row_menu.more }));
    expect(screen.getByText(zh.manager.row_menu.reparse)).toBeInTheDocument();

    fireEvent.click(within(goneRow).getByText("deck.pptx"));
    await screen.findByTestId("kb-file-drawer");
    expect(screen.getByTestId("kb-file-drawer")).toHaveTextContent(zh.fail_reason.source_missing);
    expect(screen.getByTestId("kb-drawer-retry")).toBeInTheDocument();
  });

  it("只读文件仍显示失败原因，但不提供重试入口", async () => {
    const readOnly = file({ file_id: "kbf_readonly", parse_status: "failed", parse_error_code: "source_missing", can_delete: false });
    mocks.fetchFiles.mockResolvedValue({ files: [readOnly], total: 1, has_more: false });
    mocks.getKbFile.mockResolvedValue(readOnly);
    renderManager();
    const row = await screen.findByTestId("kb-files-row");
    expect(within(row).getByTitle(zh.fail_reason.source_missing)).toHaveTextContent(zh.pill.parse_failed);
    expect(within(row).queryByTestId("kb-pill-retry")).not.toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: zh.manager.row_menu.more }));
    expect(screen.queryByText(zh.manager.row_menu.reparse)).not.toBeInTheDocument();
    fireEvent.click(within(row).getByText(readOnly.filename));
    await screen.findByTestId("kb-file-drawer");
    expect(screen.getByTestId("kb-file-drawer")).toHaveTextContent(zh.fail_reason.source_missing);
    expect(screen.queryByTestId("kb-drawer-retry")).not.toBeInTheDocument();
  });
});

describe("对话来源卡的片段缓存", () => {
  it("重新处理、删除成功后按文件驱逐缓存（对话里再展开来源卡会重取原文）", async () => {
    const failed = file({ file_id: "kbf_slow", filename: "big.pdf", parse_status: "failed", parse_error_code: "timeout" });
    const ready = file({ file_id: "kbf_ok", filename: "ok.pdf" });
    mocks.fetchFiles.mockResolvedValue({ files: [failed, ready], total: 2, has_more: false });
    mocks.fetchChunks.mockResolvedValue({ chunks: [], total: 0 });
    mocks.reparse.mockResolvedValue(failed);
    mocks.deleteFile.mockResolvedValue(undefined);
    renderManager();
    await waitFor(() => expect(screen.getAllByTestId("kb-files-row")).toHaveLength(2));
    const [slowRow, okRow] = screen.getAllByTestId("kb-files-row");

    fireEvent.click(within(slowRow).getByTestId("kb-pill-retry"));
    await waitFor(() => expect(mocks.evictChunks).toHaveBeenCalledWith("kbf_slow"));

    fireEvent.click(within(okRow).getByText("ok.pdf"));
    await screen.findByTestId("kb-file-drawer");
    const menu = await openRowMenu("ok.pdf的更多操作");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "删除…" }));
    const dialog = await screen.findByRole("dialog", { name: "删除「ok.pdf」？" });
    fireEvent.click(within(dialog).getByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(mocks.evictChunks).toHaveBeenCalledWith("kbf_ok"));
  });
});

describe("行「⋯」菜单图层", () => {
  it("挂在表格外（不被 .kb-tablewrap 的 overflow 裁掉），是可用键盘操作的菜单", async () => {
    // Real-browser measurements (chromium/webkit): old inline overlay showed only an edge on last row. jsdom cannot measure stacking/clipping;
    // enforce menu outside table subtree and menu semantics here.
    renderManager();
    const row = await screen.findByTestId("kb-files-row");
    fireEvent.click(within(row).getByRole("button", { name: zh.manager.row_menu.more }), { detail: 0 });
    const menu = await screen.findByRole("menu");
    expect(screen.getByTestId("kb-files-table").contains(menu)).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(within(menu).getAllByRole("menuitem")[0]));
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  });
});

describe("删除后撤销", () => {
  async function deleteFromRowMenu() {
    mocks.bulkDelete.mockResolvedValue({ succeeded: 1, failed: 0 });
    renderManager();
    const row = await screen.findByTestId("kb-files-row");
    fireEvent.click(within(row).getByRole("button", { name: zh.manager.row_menu.more }));
    fireEvent.click(screen.getByRole("menuitem", { name: `${zh.manager.row_menu.delete}…` }));
    fireEvent.click(screen.getByRole("button", { name: /删除 1 个/ }));
    await waitFor(() => expect(screen.queryByTestId("kb-files-row")).not.toBeInTheDocument());
    return within(await screen.findByTestId("toast-success"));
  }

  it("撤销：不删除服务端文件，并重新拉取列表把文件放回来", async () => {
    const toastEl = await deleteFromRowMenu();
    expect(toastEl.getByText("1")).toBeInTheDocument();
    const fetchesBefore = mocks.fetchFiles.mock.calls.length;

    fireEvent.click(toastEl.getByRole("button", { name: zh.toast.undo }));

    expect(await screen.findByTestId("kb-files-row")).toBeInTheDocument();
    expect(mocks.fetchFiles.mock.calls.length).toBeGreaterThan(fetchesBefore);
    await waitFor(() => expect(screen.queryByTestId("toast-success")).not.toBeInTheDocument());
    expect(mocks.bulkDelete).not.toHaveBeenCalled();
  });

  it("presents the undo toast without a status marker", async () => {
    await deleteFromRowMenu();
    expect(screen.getByTestId("toast-success").className).toContain("ui-toast--undo");
  });

  it("提示离开（手动关闭）的同一刻才真正删除", async () => {
    const toastEl = await deleteFromRowMenu();
    expect(mocks.bulkDelete).not.toHaveBeenCalled();

    fireEvent.click(toastEl.getByRole("button", { name: "关闭" }));

    await waitFor(() => expect(mocks.bulkDelete).toHaveBeenCalledWith(["kbf_1"]));
    await waitFor(() => expect(mocks.evictChunks.mock.calls.map((c) => c[0])).toContain("kbf_1"));
  });

  it("撤销窗口内的轮询不把已删除（尚未提交）的文件放回列表", async () => {
    // Another row is processing: list polls every 3 seconds; server still returns the file pending deletion.
    mocks.fetchFiles.mockResolvedValue({
      files: [file(), file({ file_id: "kbf_2", filename: "处理中.pdf", parse_status: "parsing" } as Partial<KbFileDTO>)],
      total: 2,
      has_more: false,
    });
    mocks.bulkDelete.mockResolvedValue({ succeeded: 1, failed: 0 });
    renderManager();
    await waitFor(() => expect(screen.getAllByTestId("kb-files-row")).toHaveLength(2));
    const row = screen.getAllByTestId("kb-files-row").find((r) => r.textContent?.includes("供应商合同"))!;
    fireEvent.click(within(row).getByRole("button", { name: zh.manager.row_menu.more }));
    fireEvent.click(screen.getByRole("menuitem", { name: `${zh.manager.row_menu.delete}…` }));
    fireEvent.click(screen.getByRole("button", { name: /删除 1 个/ }));
    await waitFor(() => expect(screen.getAllByTestId("kb-files-row")).toHaveLength(1));
    const fetches = mocks.fetchFiles.mock.calls.length;

    await waitFor(() => expect(mocks.fetchFiles.mock.calls.length).toBeGreaterThan(fetches), { timeout: 4_500 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getAllByTestId("kb-files-row")).toHaveLength(1);
    expect(screen.queryByText("供应商合同-华东区.pdf")).toBeNull();

    // Returns after undo.
    fireEvent.click(within(screen.getByTestId("toast-success")).getByRole("button", { name: zh.toast.undo }));
    await waitFor(() => expect(screen.getAllByTestId("kb-files-row")).toHaveLength(2));
    expect(mocks.bulkDelete).not.toHaveBeenCalled();
  }, 10_000);

  it.each([
    ["撤销", zh.toast.undo],
    ["关闭提示", "关闭"],
  ])("删除后改了排序再%s：列表按当前视图刷新，不变回删除时的视图", async (_label, button) => {
    const toastEl = await deleteFromRowMenu();
    mocks.fetchFiles.mockImplementation(async (params: { order_by?: string }) =>
      params.order_by === "filename"
        ? { files: [file({ file_id: "kbf_a", filename: "团队手册.pdf" })], total: 1, has_more: false }
        : { files: [file()], total: 1, has_more: false },
    );
    fireEvent.click(screen.getByText(zh.col_filename));
    expect(await screen.findByText("团队手册.pdf")).toBeInTheDocument();

    fireEvent.click(toastEl.getByRole("button", { name: button }));
    await waitFor(() => expect(screen.queryByTestId("toast-success")).not.toBeInTheDocument());
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(mocks.fetchFiles.mock.calls.at(-1)?.[0]).toMatchObject({ order_by: "filename" });
    expect(screen.getByText("团队手册.pdf")).toBeInTheDocument();
    expect(screen.queryByText("供应商合同-华东区.pdf")).toBeNull();
  });
});

describe("行「⋯」菜单", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("行滚出可见区域时关闭菜单，不留在视口边上", async () => {
    const io = installFakeIntersectionObserver();
    renderManager();
    const row = await screen.findByTestId("kb-files-row");
    const more = within(row).getByRole("button", { name: zh.manager.row_menu.more });
    fireEvent.click(more);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await waitFor(() => expect(io.watching(more)).toBe(1));

    // Partial visibility (a few pixels scrolled for focus) does not close it.
    io.setVisible(more, true);
    expect(screen.getByRole("menu")).toBeInTheDocument();

    io.setVisible(more, false);
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(io.watching(more)).toBe(0);
  });
});

// Behavior batch A: confirmation-first deletion carries “…”; Retry parsing deletes no data and executes directly, no longer
// red. (Disabled Move/Delete reasons: kb-files-manager.knowledge-base.test.tsx.)
describe("行「⋯」菜单：禁用原因与危险项（行为批 A）", () => {
  it("可删除：删除带「…」、是危险项，选中先确认；重试解析不标红", async () => {
    mocks.fetchFiles.mockResolvedValue({
      files: [file({ parse_status: "failed", parse_error_code: "timeout" } as never)],
      total: 1,
      has_more: false,
    });
    renderManager();
    const row = await screen.findByTestId("kb-files-row");
    fireEvent.click(within(row).getByRole("button", { name: zh.manager.row_menu.more }));
    const menu = await screen.findByRole("menu");
    const reparse = within(menu).getByRole("menuitem", { name: zh.manager.row_menu.reparse });
    expect(reparse.classList.contains("danger")).toBe(false);
    const del = within(menu).getByRole("menuitem", { name: `${zh.manager.row_menu.delete}…` });
    expect(del.classList.contains("danger")).toBe(true);
    expect(del.getAttribute("aria-describedby")).toBeNull();
    fireEvent.click(del);
    expect(await screen.findByRole("button", { name: /删除 1 个/ })).toBeInTheDocument();
    expect(mocks.bulkDelete).not.toHaveBeenCalled();
    expect(mocks.deleteFile).not.toHaveBeenCalled();
  });
});


describe("pagination", () => {
  const pager = () => screen.queryByRole("navigation", { name: messagesZh.common.pagination.label });

  it("names the pager, its steps and its pages, marks the current page and keeps the page in the view state", async () => {
    mocks.fetchFiles.mockResolvedValue({ files: [file()], total: 45, has_more: true });
    renderManager();
    await screen.findByText("供应商合同-华东区.pdf");
    const nav = pager()!;
    expect(nav).toHaveTextContent("1–20");
    expect(nav).toHaveTextContent("45");
    expect(within(nav).getByRole("button", { name: messagesZh.common.pagination.previous })).toHaveAttribute("aria-disabled", "true");
    expect(within(nav).getByRole("button", { name: "第 1 页" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(within(nav).getByRole("button", { name: "第 3 页" }));
    await waitFor(() => expect(mocks.fetchFiles).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 40 })));
    expect(mocks.push).toHaveBeenLastCalledWith(expect.stringContaining("page=3"), { scroll: false });
  });

  it("hides the pager for a single page, an empty list and a failed load", async () => {
    const { unmount } = renderManager();
    await screen.findByText("供应商合同-华东区.pdf");
    expect(pager()).toBeNull();
    unmount();

    mocks.fetchFiles.mockResolvedValue({ files: [], total: 0, has_more: false });
    const empty = renderManager();
    await waitFor(() => expect(mocks.fetchFiles).toHaveBeenCalled());
    await waitFor(() => expect(empty.container.querySelector(".kb-skel")).toBeNull());
    expect(pager()).toBeNull();
    empty.unmount();

    mocks.fetchFiles.mockRejectedValue(new Error("upstream unavailable"));
    renderManager();
    await screen.findByTestId("kb-error");
    expect(pager()).toBeNull();
  });
});

describe("failed list load", () => {
  it("shows one error card with a retry instead of the empty state, and retry reloads the current view", async () => {
    // Every list call fails, then the service comes back.
    mocks.fetchFiles.mockRejectedValue(new Error("upstream unavailable"));
    renderManager();
    const card = await screen.findByTestId("kb-error");
    expect(within(card).getByRole("alert")).toHaveTextContent(zh.files_view.load_failed_title);
    expect(screen.queryByTestId("kb-empty-knowledge-base")).not.toBeInTheDocument();
    expect(screen.queryByTestId("kb-files-table")).not.toBeInTheDocument();

    mocks.fetchFiles.mockResolvedValue({ files: [file()], total: 1, has_more: false });
    const calls = mocks.fetchFiles.mock.calls.length;
    fireEvent.click(within(card).getByRole("button", { name: zh.files_view.load_retry }));
    expect(await screen.findByText("供应商合同-华东区.pdf")).toBeInTheDocument();
    expect(mocks.fetchFiles.mock.calls.length).toBeGreaterThan(calls);
    expect(screen.queryByTestId("kb-error")).not.toBeInTheDocument();
  });
});
