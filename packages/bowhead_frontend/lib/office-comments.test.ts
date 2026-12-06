// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

const fetched = vi.hoisted(() => ({ calls: [] as Array<{ url: string; body: unknown }>, reply: null as unknown }));
vi.mock("@/lib/base-path", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/base-path")>()),
  appFetch: async (url: string, init: RequestInit) => {
    fetched.calls.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify(fetched.reply), { status: 200, headers: { "Content-Type": "application/json" } });
  },
}));

import { getChatSendErrorMessageWithDetails } from "./chat-send-errors";
import {
  addDeckComment,
  canonicalizeDocumentComments,
  canonicalizePresentationComments,
  cleanNote,
  commentedPages,
  MAX_COMMENTS,
  parseCommentAnchors,
  pointAt,
  removeComment,
  removeDeckComment,
  remapComments,
  addWordComment,
  isWordPlaced,
  putBackDocumentBatch,
  repointWordComment,
  reviewOfResults,
  type DocumentAnchors,
  type DocumentComments,
  type CommentResultFile,
  repointDeckComment,
  requestCommentView,
  reviewOfBatch,
  takeCommentViewRequest,
  updateDeckComment,
  isPlaced,
  type DeckAnchors,
  type DeckComment,
  type PresentationComments,
} from "./office-comments";
import { canonicalizePresentationSelection, referencedSlides, toggleSlide } from "./presentation-selection";
import { canonicalizeDocumentSelection } from "./document-selection";

const element: Omit<DeckComment, "n"> = {
  slideIndex: 1, slideId: 256, anchor: "element", elementKey: "256:2", elementName: "文本框「一季度总体表现」", elementKind: "text", note: "标题改成「2025 年一季度总体表现」",
};
const point: Omit<DeckComment, "n"> = { slideIndex: 4, slideId: 260, anchor: "slide", point: { x: 0.9, y: 0.85 }, note: "这一页太挤，拆成两页" };

describe("office comments (design §6)", () => {
  it("keeps notes as the server stores them", () => {
    expect(cleanNote("  改一下\n第二行  ")).toBe("改一下\n第二行");
    expect(cleanNote("   ")).toBeNull();
    expect(cleanNote("长".repeat(501))).toBeNull();
    expect(cleanNote("bell\u0007")).toBeNull();
    expect(pointAt(0.12345, 1.2)).toEqual({ x: 0.123, y: 1 });
  });

  it("numbers comments in the order they are written and closes up on removal", () => {
    const first = addDeckComment(null, "art_deck", element);
    expect(first.outcome).toBe("added");
    const second = addDeckComment(first.batch, "art_deck", point);
    expect(second.batch?.comments.map((comment) => [comment.n, comment.anchor])).toEqual([[1, "element"], [2, "slide"]]);
    const edited = updateDeckComment(second.batch!, 2, "拆成两页，标题加（续）");
    expect(edited.batch?.comments[1].note).toBe("拆成两页，标题加（续）");
    const removed = removeDeckComment(edited.batch!, 1);
    expect(removed.batch?.comments).toEqual([{ ...point, n: 1, note: "拆成两页，标题加（续）" }]);
    expect(removeDeckComment(removed.batch!, 1).batch).toBeNull();
    expect(updateDeckComment(removed.batch!, 1, "  ").batch).toBeNull();
    expect(commentedPages(second.batch)).toEqual(new Map([[1, 1], [4, 1]]));
  });

  it("refuses a twenty-first comment and a place the wire does not take", () => {
    let batch = addDeckComment(null, "art_deck", element).batch;
    for (let index = 1; index < MAX_COMMENTS; index += 1) batch = addDeckComment(batch, "art_deck", element).batch;
    expect(batch?.comments).toHaveLength(MAX_COMMENTS);
    expect(addDeckComment(batch, "art_deck", element).outcome).toBe("limit");
    expect(addDeckComment(null, "art_deck", { ...element, elementKey: "257:2" }).outcome).toBe("invalid");
    expect(addDeckComment(null, "art_deck", { ...point, point: undefined }).outcome).toBe("invalid");
  });

  it("closes both wires and rides in the selection unions as version 3", () => {
    const deck = { version: 3, artifactId: "art_deck", comments: [{ ...element, n: 1 }] };
    expect(canonicalizePresentationComments(deck)).toEqual(deck);
    expect(canonicalizePresentationSelection(deck)).toEqual(deck);
    expect(canonicalizePresentationComments({ ...deck, extra: 1 })).toBeNull();
    expect(canonicalizePresentationComments({ ...deck, comments: [{ ...element, n: 2 }, { ...element, n: 1 }] })).toBeNull();
    expect(referencedSlides(deck as never)).toEqual([]);
    // A page replaces the file's comments (one reference per file).
    expect(toggleSlide(deck as never, "art_deck", 3)).toEqual({ selection: { version: 2, artifactId: "art_deck", slides: [{ slideIndex: 3 }] }, outcome: "added" });

    const word = { version: 3, artifactId: "art_doc", comments: [
      { n: 1, anchor: "quote", paragraphKey: "document:b1", quote: "创季度新高", note: "别用新高" },
      { n: 2, anchor: "table", tableKey: "document:b3", note: "加一列" },
      { n: 3, anchor: "page", page: 2, point: { x: 0.5, y: 0.1 }, note: "太空" },
    ] };
    expect(canonicalizeDocumentComments(word)).toEqual(word);
    expect(canonicalizeDocumentSelection(word)).toEqual(word);
    expect(canonicalizeDocumentComments({ ...word, comments: [{ n: 1, anchor: "quote", paragraphKey: "document:b1", note: "x" }] })).toBeNull();
    expect(removeComment(canonicalizeDocumentComments(word)!, 2)?.comments.map((comment) => comment.n)).toEqual([1, 2]);
  });

  it("reads a version's anchors", () => {
    const anchors = parseCommentAnchors({
      artifact_id: "art_deck", version_no: 2, kind: "deck", slide_width: 12192000, slide_height: 6858000,
      slides: [{ slide_id: 256, index: 1, title: "封面", elements: [{ key: "256:2", shape_id: 2, name: "标题", kind: "text", box: [0.1, 0.1, 0.5, 0.1], excerpt: "2025" }, { key: "bad" }] }],
    });
    expect(anchors.kind === "deck" && anchors.slides[0].elements).toEqual([{ key: "256:2", shape_id: 2, name: "标题", kind: "text", box: [0.1, 0.1, 0.5, 0.1], excerpt: "2025" }]);
    expect(() => parseCommentAnchors({ artifact_id: "x", version_no: 1, kind: "sheet" })).toThrowError();
  });

  it("names the comments a refused send could not place", () => {
    expect(getChatSendErrorMessageWithDetails("presentation_selection_unavailable", { artifact_id: "art_deck", comments: [2, 5] })).toContain("2");
    expect(getChatSendErrorMessageWithDetails("presentation_selection_unavailable", { artifact_id: "art_deck", comments: [2, 5] }))
      .not.toBe(getChatSendErrorMessageWithDetails("presentation_selection_unavailable", null));
    expect(getChatSendErrorMessageWithDetails("document_selection_unavailable", { artifact_id: "art_doc" }))
      .toBe(getChatSendErrorMessageWithDetails("document_selection_unavailable", null));
  });

  it("reads what Send checks about a version and its newest version", () => {
    const anchors = parseCommentAnchors({
      artifact_id: "art_v3", version_no: 3, filename: "季度复盘.pptx", mime: "application/x", size: 2048, kind: "deck", slides: [],
      latest: { artifact_id: "art_v4", version_no: 4, filename: "季度复盘.pptx", mime: "application/x", size: 4096, created_at: "2026-12-04T06:32:00Z" },
    });
    expect([anchors.filename, anchors.mime, anchors.size, anchors.latest?.artifact_id, anchors.latest?.size]).toEqual(["季度复盘.pptx", "application/x", 2048, "art_v4", 4096]);
  });

  it("moves a batch to a newer version by the server's places and keeps the comments it could not place", async () => {
    const batch: PresentationComments = { version: 3, artifactId: "art_v3", comments: [{ ...element, n: 1 }, { ...point, n: 2 }] };
    fetched.calls = [];
    fetched.reply = { artifact_id: "art_v4", version_no: 4, moved: [{ n: 1, slide_index: 2, slide_id: 256, element_key: "256:7" }], unmatched: [2] };
    const { batch: moved, unmatched } = await remapComments({ sessionId: "s_1", batch, toArtifactId: "art_v4" });
    expect(fetched.calls[0]).toEqual({
      url: "/api/v1/sessions/s_1/results/comment-anchors/remap",
      body: {
        artifact_id: "art_v3",
        to_artifact_id: "art_v4",
        comments: [{ n: 1, anchor: "element", slide_id: 256, element_key: "256:2" }, { n: 2, anchor: "slide", slide_id: 260 }],
      },
    });
    expect(moved).toEqual({ version: 3, artifactId: "art_v4", comments: [{ ...element, n: 1, slideIndex: 2, elementKey: "256:7" }, { ...point, n: 2 }] });
    expect(unmatched).toEqual([2]);

    const v4: DeckAnchors = {
      kind: "deck", artifact_id: "art_v4", version_no: 4, filename: "x.pptx", mime: "m", size: 1, slide_width: 1, slide_height: 1,
      slides: [{ slide_id: 300, index: 1, title: null, elements: [] }, { slide_id: 256, index: 2, title: null, elements: [{ key: "256:7", shape_id: 7, name: "标题", kind: "text", box: null, excerpt: "" }] }],
    };
    expect(moved.comments.map((comment: DeckComment) => isPlaced(comment, v4))).toEqual([true, false]);
    const repointed = repointDeckComment(moved, 2, { slideIndex: 1, slideId: 300, anchor: "slide", point: { x: 0.2, y: 0.3 } });
    expect(repointed.batch.comments[1]).toEqual({ n: 2, slideIndex: 1, slideId: 300, anchor: "slide", point: { x: 0.2, y: 0.3 }, note: point.note });
    expect(isPlaced(repointed.batch.comments[1], v4)).toBe(true);
  });

  it("hands a view request to the preview of that version once, and drops a stale one", () => {
    const batch: PresentationComments = { version: 3, artifactId: "art_v3", comments: [{ ...element, n: 1 }] };
    requestCommentView({ mode: "review", artifactId: "art_v3", comments: reviewOfBatch(batch), origin: "sent" }, 1_000);
    expect(takeCommentViewRequest("art_other", 1_500)).toBeNull();
    expect(takeCommentViewRequest("art_v3", 1_500)).toEqual({
      mode: "review", artifactId: "art_v3", origin: "sent",
      comments: [{ n: 1, note: element.note, anchor: "element", page: 1, key: "256:2", place: element.elementName }],
    });
    expect(takeCommentViewRequest("art_v3", 1_600)).toBeNull();
    requestCommentView({ mode: "write", artifactId: "art_v3" }, 1_000);
    expect(takeCommentViewRequest("art_v3", 20_000)).toBeNull();
  });

  describe("Word batches", () => {
    const anchors: DocumentAnchors = {
      kind: "document", artifact_id: "art_doc2", version_no: 2, filename: "复盘.docx", mime: "m", size: 9,
      paragraphs: [
        { key: "document:b1", kind: "body", text: "一季度销售额 2,905 万元，同比增长 15%。" },
        { key: "document:b4.r0.c0.b0", kind: "cell", text: "区域", table: { key: "document:b4", row: 0, col: 0 } },
      ],
    };

    it("adds, re-points and checks Word comments against a version", () => {
      const added = addWordComment(null, "art_doc2", { anchor: "quote", paragraphKey: "document:b1", quote: "同比增长 15%", note: "写清口径" }).batch!;
      expect(isWordPlaced(added.comments[0], anchors, 3)).toBe(true);
      expect(isWordPlaced({ ...added.comments[0], quote: "同比增长 12%" }, anchors, 3)).toBe(false);
      expect(isWordPlaced({ n: 2, anchor: "table", tableKey: "document:b4", note: "x" }, anchors, 3)).toBe(true);
      expect(isWordPlaced({ n: 3, anchor: "page", page: 4, note: "x" }, anchors, 3)).toBe(false);
      const moved = repointWordComment(added, 1, { anchor: "page", page: 2, point: { x: 0.1, y: 0.2 } });
      expect(moved.batch.comments[0]).toEqual({ n: 1, anchor: "page", page: 2, point: { x: 0.1, y: 0.2 }, note: "写清口径" });
      expect(addWordComment(null, "art_doc2", { anchor: "quote", paragraphKey: "document:b1", note: "缺了句子" }).outcome).toBe("invalid");
    });

    it("moves Word comments by the server's keys and drops the page they were seen on", async () => {
      const batch: DocumentComments = {
        version: 3, artifactId: "art_doc1",
        comments: [
          { n: 1, anchor: "paragraph", paragraphKey: "document:b1", paragraphName: "段落", page: 1, note: "改" },
          { n: 2, anchor: "table", tableKey: "document:b3", page: 1, note: "加列" },
          { n: 3, anchor: "page", page: 2, point: { x: 0.5, y: 0.5 }, note: "太空" },
        ],
      };
      fetched.calls = [];
      fetched.reply = { artifact_id: "art_doc2", version_no: 2, moved: [{ n: 1, paragraph_key: "document:b2" }, { n: 2, table_key: "document:b4" }, { n: 3 }], unmatched: [] };
      const { batch: moved } = await remapComments({ sessionId: "s_1", batch, toArtifactId: "art_doc2" });
      expect(fetched.calls[0].body).toEqual({
        artifact_id: "art_doc1",
        to_artifact_id: "art_doc2",
        comments: [
          { n: 1, anchor: "paragraph", paragraph_key: "document:b1" },
          { n: 2, anchor: "table", table_key: "document:b3" },
          { n: 3, anchor: "page", page: 2 },
        ],
      });
      expect(moved.comments).toEqual([
        { n: 1, anchor: "paragraph", paragraphKey: "document:b2", paragraphName: "段落", note: "改" },
        { n: 2, anchor: "table", tableKey: "document:b4", note: "加列" },
        { n: 3, anchor: "page", page: 2, point: { x: 0.5, y: 0.5 }, note: "太空" },
      ]);
    });

    it("puts unfinished Word comments back where the new version still has their place", () => {
      const entry: CommentResultFile = {
        file: "art_doc1", kind: "document", filename: "复盘.docx", version: 1, newArtifactId: "art_doc2", newVersion: 2,
        items: [
          { n: 1, anchor: "quote", note: "写清口径", quote: "同比增长 15%", status: "partial", fact: "changed", newKey: "document:b1", quoteKept: true },
          { n: 2, anchor: "quote", note: "别用新高", quote: "创季度新高", status: "not_done", fact: "changed", newKey: "document:b1", quoteKept: false },
          { n: 3, anchor: "table", note: "加列", status: "not_done", fact: "unchanged", newKey: "document:b4" },
          { n: 4, anchor: "paragraph", note: "已改", status: "done", fact: "changed", newKey: "document:b1" },
          { n: 5, anchor: "page", note: "太空", status: "not_done", fact: "removed" },
        ],
      };
      const { batch, missing } = putBackDocumentBatch(entry, anchors, (comment) => `名:${comment.anchor}`);
      expect(batch?.comments).toEqual([
        { n: 1, anchor: "quote", paragraphKey: "document:b1", quote: "同比增长 15%", paragraphName: "名:quote", note: "写清口径" },
        { n: 2, anchor: "table", tableKey: "document:b4", paragraphName: "名:table", note: "加列" },
      ]);
      expect(missing).toEqual([2, 5]);
      expect(reviewOfResults(entry)[0]).toEqual({ n: 1, note: "写清口径", anchor: "quote", key: "document:b1", quote: "同比增长 15%", status: "partial", fact: "changed" });
      expect(reviewOfResults(entry)[4]).toEqual({ n: 5, note: "太空", anchor: "page", status: "not_done", fact: "removed" });
      // A page the server could not compare stays that page number in the new version.
      const uncompared = { ...entry, items: [{ n: 1, anchor: "page", note: "加字样", page: 2, status: "done" as const, fact: "not_compared" as const }] };
      expect(reviewOfResults(uncompared)[0]).toEqual({ n: 1, note: "加字样", anchor: "page", page: 2, status: "done", fact: "not_compared" });
    });
  });
});

