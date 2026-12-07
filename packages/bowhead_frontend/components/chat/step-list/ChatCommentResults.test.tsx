/** 「批注处理结果」 under the answer (office-comments design §11.4, canvas C6). */
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { answerExtrasOf } from "@/lib/answer-extras";
import type { CommentResultFile, DeckAnchors } from "@/lib/office-comments";
import { ChatCommentResults, CommentResultsContext } from "./ChatCommentResults";

const office = vi.hoisted(() => ({ open: vi.fn(), anchors: vi.fn() }));
const toasts = vi.hoisted(() => vi.fn());

vi.mock("@/lib/office-comments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/office-comments")>()),
  openCommentView: office.open,
  fetchCommentAnchors: office.anchors,
}));
vi.mock("@/lib/use-toast", () => ({ toast: toasts }));

const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

const payload = {
  answer: "已按批注改好。",
  comment_results: [{
    file: "art_v3",
    kind: "deck",
    filename: "季度复盘.pptx",
    version: 3,
    newArtifactId: "art_v4",
    newVersion: 4,
    newFilename: "季度复盘.pptx",
    items: [
      { n: 1, anchor: "element", note: "标题改成「2025 年一季度销售复盘」", page: 1, name: "标题", status: "done", explanation: "标题已改。", fact: "changed", newKey: "256:2", newPage: 1 },
      { n: 2, anchor: "slide", note: "右下角加一句结论", page: 1, point: { x: 0.9, y: 0.9 }, status: "not_done", explanation: "第 3、5 页也写着这个数，只改一处会对不上。", fact: "unchanged", newPage: 1 },
      { n: 3, anchor: "element", note: "删掉这张图", page: 2, name: "图表 3", status: "partial", fact: "removed" },
      { n: 4, anchor: "element", note: "缩小字号", page: 2, status: "unreported", fact: "unchanged", newKey: "257:9", newPage: 2 },
    ],
  }],
};

const anchors: DeckAnchors = {
  kind: "deck",
  artifact_id: "art_v4",
  version_no: 4,
  filename: "季度复盘.pptx",
  mime: PPTX,
  size: 2048,
  slide_width: 12192000,
  slide_height: 6858000,
  slides: [
    { slide_id: 256, index: 1, title: "封面", elements: [{ key: "256:2", shape_id: 2, name: "标题", kind: "text", box: [0.1, 0.1, 0.5, 0.1], excerpt: "2025 年一季度销售复盘" }] },
    { slide_id: 257, index: 2, title: "走势", elements: [] },
  ],
};

beforeEach(() => {
  office.open.mockReset();
  office.anchors.mockReset();
  toasts.mockReset();
});
afterEach(cleanup);

function entry(): CommentResultFile {
  const extras = answerExtrasOf(payload, "t_1");
  expect(extras?.comments).toHaveLength(1);
  return extras!.comments![0];
}

describe("ChatCommentResults", () => {
  it("pairs each comment's status with what the new version shows, as the model and the file say", () => {
    renderIntl(<ChatCommentResults entry={entry()} />);
    const card = screen.getByTestId("chat-comment-results");
    expect(card).toHaveTextContent("批注处理结果");
    expect(card).toHaveTextContent("第 3 版 → 第 4 版");
    const rows = within(card).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("已改");
    expect(rows[0]).toHaveTextContent("这一处有改动");
    expect(rows[1]).toHaveTextContent("没改");
    expect(rows[1]).toHaveTextContent("第 3、5 页也写着这个数");
    expect(rows[1]).toHaveTextContent("这一处没有变化");
    expect(rows[2]).toHaveTextContent("部分完成");
    expect(rows[2]).toHaveTextContent("这一处在新版本里找不到了");
    expect(rows[3]).toHaveTextContent("未说明");
    // A place that is gone has nothing to show.
    expect(within(rows[2]).queryByRole("button")).toBeNull();
  });

  it("opens the new version in review on the comment", () => {
    renderIntl(<ChatCommentResults entry={entry()} />);
    fireEvent.click(screen.getByRole("button", { name: "在第 4 版上查看第 2 条批注" }));
    expect(office.open).toHaveBeenCalledWith(expect.objectContaining({ mode: "review", artifactId: "art_v4", page: 1, active: 2, origin: "result" }));
    const comments = office.open.mock.calls[0][0].comments;
    expect(comments[2]).toEqual({ n: 3, note: "删掉这张图", anchor: "element", place: "图表 3", status: "partial", fact: "removed" });
  });

  it("puts the unfinished comments back on the new version and names the ones without a place", async () => {
    office.anchors.mockResolvedValue(anchors);
    const putBack = vi.fn();
    renderIntl(
      <CommentResultsContext.Provider value={{ sessionId: "s_1", putBack }}>
        <ChatCommentResults entry={entry()} />
      </CommentResultsContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "把没改的 2 条放回输入框" }));
    await waitFor(() => expect(putBack).toHaveBeenCalledTimes(1));
    expect(office.anchors).toHaveBeenCalledWith({ sessionId: "s_1", artifactId: "art_v4" });
    expect(putBack).toHaveBeenCalledWith(
      { fileId: "art_v4", filename: "季度复盘.pptx", mime: PPTX, size: 2048, referenceKind: "result" },
      { version: 3, artifactId: "art_v4", comments: [{ n: 1, slideIndex: 1, slideId: 256, anchor: "slide", point: { x: 0.9, y: 0.9 }, note: "右下角加一句结论" }] },
    );
    expect(toasts).toHaveBeenCalledWith({ kind: "info", text: "第 3 条在第 4 版里找不到位置，没有放回。" });
  });

  it("says why nothing was put back when the new version cannot be read", async () => {
    office.anchors.mockRejectedValue(new Error("offline"));
    const putBack = vi.fn();
    renderIntl(
      <CommentResultsContext.Provider value={{ sessionId: "s_1", putBack }}>
        <ChatCommentResults entry={entry()} />
      </CommentResultsContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "把没改的 2 条放回输入框" }));
    await waitFor(() => expect(toasts).toHaveBeenCalledWith({ kind: "error", text: "没能读出第 4 版的页面，批注没有放回。稍后再试。" }));
    expect(putBack).not.toHaveBeenCalled();
  });

  it("says the new version is no longer kept instead of asking to try again", async () => {
    // Mutation: treat a 404 like any read failure → the toast asks to try again later, which never works.
    const { CommentAnchorsError } = await import("@/lib/office-comments");
    office.anchors.mockRejectedValue(new CommentAnchorsError("results_scope_unavailable", 404));
    renderIntl(
      <CommentResultsContext.Provider value={{ sessionId: "s_1", putBack: vi.fn() }}>
        <ChatCommentResults entry={entry()} />
      </CommentResultsContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "把没改的 2 条放回输入框" }));
    await waitFor(() => expect(toasts).toHaveBeenCalledWith({
      kind: "error",
      text: "第 4 版已不再保留，批注没法放回。打开这份文件的最新版，在上面重新写这些批注。",
    }));
  });

  it("offers neither action without a new version, and reads in English", () => {
    // The Turn saved no new version: the server compares nothing.
    const { newArtifactId: _id, newVersion: _version, ...rest } = payload.comment_results[0];
    const items = rest.items.map(({ newKey: _key, newPage: _page, ...item }) => ({ ...item, fact: "not_compared" }));
    const withoutNew = answerExtrasOf({ comment_results: [{ ...rest, items }] })!.comments![0];
    renderIntl(
      <CommentResultsContext.Provider value={{ sessionId: "s_1", putBack: vi.fn() }}>
        <ChatCommentResults entry={withoutNew} />
      </CommentResultsContext.Provider>,
      { locale: "en-US" },
    );
    const card = screen.getByTestId("chat-comment-results");
    expect(card).toHaveTextContent("Version 3 · no new version saved");
    expect(card).toHaveTextContent("No new version to compare");
    expect(within(card).queryByRole("button", { name: /View|Put/ })).toBeNull();
  });

  it("does the same for a Word file: 查看 on a paragraph, and 放回 with the Word places", async () => {
    const word = answerExtrasOf({
      comment_results: [{
        file: "art_doc1", kind: "document", filename: "复盘.docx", version: 1, newArtifactId: "art_doc2", newVersion: 2, newFilename: "复盘.docx",
        items: [
          { n: 1, anchor: "paragraph", note: "补一句原因", page: 1, name: "段落「一季度…」", status: "not_done", fact: "unchanged", newKey: "document:b2" },
          { n: 2, anchor: "page", note: "太空", page: 2, status: "done", fact: "changed", newPage: 2 },
        ],
      }],
    })!.comments![0];
    office.anchors.mockResolvedValue({
      kind: "document", artifact_id: "art_doc2", version_no: 2, filename: "复盘.docx", mime: "application/docx", size: 77,
      paragraphs: [{ key: "document:b2", kind: "body", text: "一季度销售额 2,905 万元。" }],
    });
    const putBack = vi.fn();
    renderIntl(
      <CommentResultsContext.Provider value={{ sessionId: "s_1", putBack }}>
        <ChatCommentResults entry={word} />
      </CommentResultsContext.Provider>,
    );
    expect(screen.getByTestId("chat-comment-results")).toHaveTextContent("第 1 页 · 补一句原因");
    fireEvent.click(screen.getByRole("button", { name: "在第 2 版上查看第 1 条批注" }));
    expect(office.open).toHaveBeenCalledWith(expect.objectContaining({ artifactId: "art_doc2", active: 1, origin: "result" }));
    fireEvent.click(screen.getByRole("button", { name: "把没改的 1 条放回输入框" }));
    await waitFor(() => expect(putBack).toHaveBeenCalledTimes(1));
    expect(putBack.mock.calls[0][1]).toEqual({
      version: 3,
      artifactId: "art_doc2",
      comments: [{ n: 1, anchor: "paragraph", paragraphKey: "document:b2", paragraphName: "段落「一季度销售额 2,905 万元。」", note: "补一句原因" }],
    });
  });
});

