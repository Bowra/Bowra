// @vitest-environment node
import { describe, expect, it } from "vitest";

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
  updateDeckComment,
  type DeckComment,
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
    expect(getChatSendErrorMessageWithDetails("document_selection_unavailable", { reason: "comments_unavailable" }))
      .not.toBe(getChatSendErrorMessageWithDetails("document_selection_unavailable", {}));
  });
});
