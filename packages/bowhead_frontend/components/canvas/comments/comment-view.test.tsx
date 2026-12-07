import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CommentBatch, DeckAnchors, DocumentAnchors, DocumentComments, PresentationComments, ReviewComment } from "@/lib/office-comments";
import { CommentView, type CommentFileRef } from "./comment-view";
import { NoteEditor } from "./comment-pages";

vi.mock("next-intl", () => ({
  useLocale: () => "zh-CN",
  useTranslations: () => Object.assign(
    (key: string, values?: Record<string, unknown>) => (values ? `${key}:${Object.values(values).join("|")}` : key),
    { has: () => true },
  ),
}));

vi.mock("@/components/canvas/presentation-edit/pdf-page", () => ({
  usePdfDocument: () => ({ pdf: { numPages: 2 }, failed: false }),
  PdfPageCanvas: () => <canvas data-testid="slide-canvas" />,
  LazyPdfPageCanvas: () => <canvas data-testid="slide-canvas" />,
}));

vi.mock("@/components/canvas/artifact-document-preview", () => ({
  fetchPresentationPdf: () => Promise.resolve(new ArrayBuffer(8)),
}));

const narrow = vi.hoisted(() => ({ value: false }));
vi.mock("@/components/ui/sheet", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui/sheet")>()),
  useNarrowViewport: (enabled: boolean) => enabled && narrow.value,
}));

// Word paragraphs as found on the pages: points, top-left origin, 0-based pages.
vi.mock("./use-word-located", () => ({
  useWordLocated: (pdf: unknown, paragraphs: unknown) => (pdf && paragraphs ? {
    pages: [{ width: 600, height: 800 }, { width: 600, height: 800 }],
    located: new Map([
      ["document:b1", [{ page: 0, x0: 60, top: 100, x1: 540, bottom: 140, fontSize: 12 }]],
      ["document:b3.r0.c0.b0", [{ page: 0, x0: 60, top: 200, x1: 300, bottom: 220, fontSize: 12 }]],
      ["document:b3.r1.c1.b0", [{ page: 0, x0: 300, top: 220, x1: 540, bottom: 240, fontSize: 12 }]],
    ]),
  } : null),
}));

const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const head = (id: string, version: number, mime = PPTX) => ({ artifact_id: id, version_no: version, filename: mime === PPTX ? "季度复盘.pptx" : "复盘.docx", mime, size: 100 + version });
const deckAnchors = (id: string, version: number, latest = head(id, version)): DeckAnchors => ({
  kind: "deck",
  ...head(id, version),
  latest: { ...latest, created_at: "2026-12-04T06:32:00Z" },
  slide_width: 12192000,
  slide_height: 6858000,
  slides: [
    { slide_id: 256, index: 1, title: "一季度总体表现", elements: [{ key: "256:2", shape_id: 2, name: "标题", kind: "text", box: [0.1, 0.1, 0.5, 0.1], excerpt: "一季度总体表现" }] },
    { slide_id: 257, index: 2, title: "月度走势", elements: [] },
  ],
});
const wordAnchors: DocumentAnchors = {
  kind: "document",
  ...head("art_doc", 2, DOCX),
  paragraphs: [
    { key: "document:b0", kind: "body", text: "一、总体情况", heading_level: 1 },
    { key: "document:b1", kind: "body", text: "一季度销售额 2,905 万元，同比增长 12%。" },
    { key: "document:b3.r0.c0.b0", kind: "cell", text: "区域", table: { key: "document:b3", row: 0, col: 0 } },
    { key: "document:b3.r1.c1.b0", kind: "cell", text: "1,200", table: { key: "document:b3", row: 1, col: 1 } },
  ],
};

const anchorsFor = vi.hoisted(() => ({ current: new Map<string, unknown>() }));
const remap = vi.hoisted(() => vi.fn());

vi.mock("@/lib/office-comments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/office-comments")>()),
  fetchCommentAnchors: ({ artifactId }: { artifactId: string }) => Promise.resolve(anchorsFor.current.get(artifactId)),
  remapComments: remap,
}));

beforeEach(() => {
  narrow.value = false;
  anchorsFor.current = new Map<string, unknown>([["art_deck", deckAnchors("art_deck", 3)], ["art_doc", wordAnchors]]);
  remap.mockReset();
});
afterEach(cleanup);

const opened: CommentFileRef = { artifactId: "art_deck", filename: "季度复盘.pptx", mime: PPTX, size: 103 };
const openedDoc: CommentFileRef = { artifactId: "art_doc", filename: "复盘.docx", mime: DOCX, size: 102 };
const title = "element_label:kind_text|一季度总体表现";

function write(batches: Record<string, CommentBatch | null> = {}, kind: "deck" | "document" = "deck") {
  const onChange = vi.fn<(file: CommentFileRef, batch: CommentBatch | null, replaces?: CommentFileRef) => void>();
  const onHandOff = vi.fn<() => void>();
  const onExit = vi.fn<(exit: { page: number; artifactId: string; close?: boolean }) => void>();
  render(
    <CommentView sessionId="s_1" kind={kind} file={kind === "deck" ? opened : openedDoc} pdfHrefFor={(id) => `/pdf/${id}`} initialPdfData={new ArrayBuffer(8)}
      onExit={onExit} mode="write" batchFor={(id) => batches[id] ?? null} onChange={onChange} onHandOff={onHandOff} />,
  );
  return { onChange, onHandOff, onExit };
}

const one: PresentationComments = {
  version: 3,
  artifactId: "art_deck",
  comments: [{ n: 1, slideIndex: 1, slideId: 256, anchor: "element", elementKey: "256:2", elementName: title, elementKind: "text", note: "标题加上年份" }],
};

describe("CommentView, writing on a deck", () => {
  it("writes a comment on an element into the file's batch", async () => {
    const { onChange } = write();
    fireEvent.click(await screen.findByRole("button", { name: `comment_on:${title}` }));
    fireEvent.change(await screen.findByRole("textbox", { name: "note_label" }), { target: { value: "  标题加上年份 " } });
    fireEvent.click(screen.getByRole("button", { name: "add" }));
    expect(onChange).toHaveBeenCalledWith(opened, one);
  });

  it("anchors a click on an empty part of the page to the slide and the point", async () => {
    const { onChange } = write();
    const overlay = await screen.findByTestId("comment-overlay");
    overlay.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 100 });
    fireEvent.click(overlay, { clientX: 150, clientY: 80 });
    fireEvent.change(await screen.findByRole("textbox", { name: "note_label" }), { target: { value: "加一句结论" } });
    fireEvent.click(screen.getByRole("button", { name: "add" }));
    expect(onChange.mock.calls[0]?.[1]?.comments[0]).toEqual({ n: 1, slideIndex: 1, slideId: 256, anchor: "slide", point: { x: 0.75, y: 0.8 }, note: "加一句结论" });
  });

  it("lists the batch, removes a comment and hands the comments to the AI", async () => {
    const { onChange, onHandOff, onExit } = write({ art_deck: one });
    expect(await screen.findByText("标题加上年份")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "remove_comment:1" }));
    expect(onChange).toHaveBeenCalledWith(opened, null);
    fireEvent.click(screen.getByRole("button", { name: "hand_off_count:1" }));
    expect(onHandOff).toHaveBeenCalled();
    expect(onExit).toHaveBeenCalledWith({ page: 1, artifactId: "art_deck", close: true });
  });

  it("opens the note next to the element clicked after a comment on an empty spot", async () => {
    // jsdom has no viewport size; floating-ui would flip and shift the surface into a 0 × 0 box.
    for (const [key, value] of [["clientWidth", 1024], ["clientHeight", 768]] as const) {
      Object.defineProperty(document.documentElement, key, { configurable: true, value });
    }
    write();
    const overlay = await screen.findByTestId("comment-overlay");
    overlay.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 100 });
    fireEvent.click(overlay, { clientX: 150, clientY: 80 });
    fireEvent.click(await screen.findByRole("button", { name: "cancel" }));
    const heading = screen.getByRole("button", { name: `comment_on:${title}` });
    heading.getBoundingClientRect = () => DOMRect.fromRect({ x: 20, y: 10, width: 100, height: 10 });
    fireEvent.click(heading);
    const note = await screen.findByRole("textbox", { name: "note_label" });
    // floating-ui places the surface under its reference: the element's box (20, 10–20), not the click point (150, 80).
    await waitFor(() => expect((note.closest(".ui-popover") as HTMLElement).style.transform).toBe("translate(20px, 28px)"));
  });

  it("says what to do when nothing has been written yet", async () => {
    const { onHandOff } = write();
    fireEvent.click(await screen.findByRole("button", { name: "hand_off" }));
    expect(screen.getByText("hand_off_empty")).toBeInTheDocument();
    expect(onHandOff).not.toHaveBeenCalled();
  });
});

describe("CommentView, a newer version (design §11.5)", () => {
  it("moves the comments to it, marks those whose place is gone and has them pointed again", async () => {
    anchorsFor.current.set("art_deck", deckAnchors("art_deck", 3, head("art_v4", 4)));
    anchorsFor.current.set("art_v4", deckAnchors("art_v4", 4));
    const two: PresentationComments = { ...one, comments: [...one.comments, { n: 2, slideIndex: 2, slideId: 257, anchor: "slide", point: { x: 0.5, y: 0.5 }, note: "拆成两页" }] };
    // Comment 2's slide is gone in version 4: it keeps its old place, which version 4 does not have.
    const moved: PresentationComments = { ...two, artifactId: "art_v4", comments: [one.comments[0], { ...two.comments[1], slideId: 999 }] };
    remap.mockResolvedValue({ batch: moved, unmatched: [2] });
    const batches: Record<string, CommentBatch | null> = { art_deck: two };
    const { onChange, onHandOff } = write(batches);

    // The Composer moves the batch when told to; the view reads it back from there.
    onChange.mockImplementation((file, batch, replaces) => {
      if (replaces) batches[replaces.artifactId] = null;
      batches[file.artifactId] = batch;
    });
    fireEvent.click(await screen.findByRole("button", { name: "newer_move:4" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    const v4 = { artifactId: "art_v4", filename: "季度复盘.pptx", mime: PPTX, size: 104 };
    // One request that also names the old version: the Composer applies only the last of two requests in a row,
    // so a separate removal left the old chip in place (116, 1.8.31: two chips with the same comments).
    expect(onChange.mock.calls).toEqual([[v4, moved, opened]]);
    expect(remap).toHaveBeenCalledWith({ sessionId: "s_1", batch: two, toArtifactId: "art_v4" });
    expect(await screen.findByText("moved_unmatched:4|2")).toBeInTheDocument();

    // Comment 2 waits for a place, and the hand-off says so.
    fireEvent.click(await screen.findByRole("button", { name: "hand_off_count:2" }));
    expect(onHandOff).not.toHaveBeenCalled();
    expect(await screen.findByText("unplaced_block:2")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "repoint" }));
    fireEvent.click(screen.getByRole("button", { name: `repoint_on:2|${title}` }));
    expect(onChange.mock.calls[1]).toEqual([v4, {
      ...moved,
      comments: [moved.comments[0], { n: 2, slideIndex: 1, slideId: 256, anchor: "element", elementKey: "256:2", elementName: title, elementKind: "text", note: "拆成两页" }],
    }]);
  });

  it("offers a version a Turn saved while the view was open, and keeps the note being written", async () => {
    const props = {
      sessionId: "s_1", kind: "deck" as const, file: opened, pdfHrefFor: (id: string) => `/pdf/${id}`, initialPdfData: new ArrayBuffer(8),
      onExit: vi.fn(), mode: "write" as const, batchFor: () => null, onChange: vi.fn(), onHandOff: vi.fn(),
    };
    const { rerender } = render(<CommentView {...props} agentRunning />);
    fireEvent.click(await screen.findByRole("button", { name: `comment_on:${title}` }));
    fireEvent.change(await screen.findByRole("textbox", { name: "note_label" }), { target: { value: "还没点添加" } });

    // The Turn saves version 4 and ends. The view stays open (116, 1.8.32: it no longer remounts), so it asks again.
    anchorsFor.current.set("art_deck", deckAnchors("art_deck", 3, head("art_v4", 4)));
    rerender(<CommentView {...props} agentRunning={false} />);
    expect(await screen.findByRole("button", { name: "newer_move_empty:4" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "note_label" })).toHaveValue("还没点添加");
  });

  it("leaves the comments where they are with 先不挪", async () => {
    anchorsFor.current.set("art_deck", deckAnchors("art_deck", 3, head("art_v4", 4)));
    write({ art_deck: one });
    fireEvent.click(await screen.findByRole("button", { name: "newer_stay" }));
    expect(screen.queryByRole("button", { name: "newer_move:4" })).toBeNull();
    expect(remap).not.toHaveBeenCalled();
  });
});

describe("CommentView, review (design §11.3, §11.4)", () => {
  const reviewed: ReviewComment[] = [
    { n: 1, note: "标题加上年份", anchor: "element", page: 1, key: "256:2", place: "标题", status: "done", fact: "changed" },
    { n: 2, note: "删掉这张图", anchor: "element", status: "not_done", fact: "removed" },
  ];

  it("shows the comments and what became of them, without a way to change them", async () => {
    const onExit = vi.fn();
    render(
      <CommentView sessionId="s_1" kind="deck" file={opened} pdfHrefFor={(id) => `/pdf/${id}`} initialPdfData={new ArrayBuffer(8)}
        onExit={onExit} mode="review" review={{ comments: reviewed, active: 1, origin: "result" }} />,
    );
    expect(await screen.findByText("status_review_result:3")).toBeInTheDocument();
    expect(screen.getByText("status_done")).toBeInTheDocument();
    expect(screen.getByText("fact_changed")).toBeInTheDocument();
    expect(screen.getByText("place_removed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /comment_on/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /remove_comment/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /hand_off/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "close" }));
    expect(onExit).toHaveBeenCalledWith({ page: 1, artifactId: "art_deck" });
  });

  it("lists the comments alone when their version is no longer kept", async () => {
    const { CommentAnchorsError } = await import("@/lib/office-comments");
    anchorsFor.current.set("art_deck", Promise.reject(new CommentAnchorsError("results_scope_unavailable", 404)));
    render(
      <CommentView sessionId="s_1" kind="deck" file={opened} pdfHrefFor={(id) => `/pdf/${id}`}
        onExit={() => {}} mode="review" review={{ comments: reviewed.slice(0, 1), origin: "sent" }} />,
    );
    expect((await screen.findAllByText("version_gone")).length).toBeGreaterThan(0);
    expect(screen.getByText("标题加上年份")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "retry" })).toBeNull();
  });
});

describe("CommentView on a Word file (design §11.2)", () => {
  it("comments on a paragraph, on a table and on a page", async () => {
    const batches: Record<string, CommentBatch | null> = {};
    const { onChange } = write(batches, "document");
    onChange.mockImplementation((file, batch) => { batches[file.artifactId] = batch; });

    // Paragraphs are named by their first 24 characters.
    const shortName = "word_paragraph:一季度销售额 2,905 万元，同比增长 12%…";
    fireEvent.click(await screen.findByRole("button", { name: `comment_on:${shortName}` }));
    // The paragraph's text is there to pick a phrase from (D8); without one the whole paragraph is commented.
    expect(screen.getByRole("textbox", { name: "phrase_text_label" })).toHaveTextContent("一季度销售额 2,905 万元，同比增长 12%。");
    fireEvent.change(screen.getByRole("textbox", { name: "note_label" }), { target: { value: "补一句原因" } });
    fireEvent.click(screen.getByRole("button", { name: "add" }));

    fireEvent.keyDown(screen.getByRole("button", { name: "comment_on:word_table:区域" }), { key: "Enter" });
    fireEvent.change(await screen.findByRole("textbox", { name: "note_label" }), { target: { value: "加一列同比" } });
    fireEvent.click(screen.getByRole("button", { name: "add" }));

    fireEvent.click(screen.getAllByRole("button", { name: "comment_on_page_word" })[1]);
    fireEvent.change(await screen.findByRole("textbox", { name: "note_label" }), { target: { value: "这一页太空" } });
    fireEvent.click(screen.getByRole("button", { name: "add" }));

    const last = onChange.mock.calls.at(-1)?.[1] as DocumentComments;
    expect(last).toEqual({
      version: 3,
      artifactId: "art_doc",
      comments: [
        { n: 1, anchor: "paragraph", paragraphKey: "document:b1", paragraphName: shortName, page: 1, note: "补一句原因" },
        { n: 2, anchor: "table", tableKey: "document:b3", paragraphName: "word_table:区域", page: 1, note: "加一列同比" },
        { n: 3, anchor: "page", page: 2, point: { x: 0.5, y: 0.5 }, note: "这一页太空" },
      ],
    });
    // Pins sit on the pages where the places are drawn.
    const pages = document.querySelectorAll("[data-page]");
    expect(within(pages[0] as HTMLElement).getAllByRole("button", { name: /^row_label/ })).toHaveLength(2);
    expect(within(pages[1] as HTMLElement).getAllByRole("button", { name: /^row_label/ })).toHaveLength(1);
  });

  it("marks a comment whose paragraph is gone from the version", async () => {
    const stale: DocumentComments = { version: 3, artifactId: "art_doc", comments: [{ n: 1, anchor: "paragraph", paragraphKey: "document:b9", note: "改一下" }] };
    write({ art_doc: stale }, "document");
    expect(await screen.findByText("unplaced")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "repoint" })).toBeInTheDocument();
  });
});

describe("CommentView, a Word result in review", () => {
  it("names a table and says a page the server could not compare was not compared", async () => {
    anchorsFor.current.set("art_doc", wordAnchors);
    render(
      <CommentView sessionId="s_1" kind="document" file={openedDoc} pdfHrefFor={(id) => `/pdf/${id}`} initialPdfData={new ArrayBuffer(8)}
        onExit={() => {}} mode="review" review={{
          origin: "result",
          comments: [
            { n: 1, note: "加一列", anchor: "table", key: "document:b3", status: "partial", fact: "changed" },
            { n: 2, note: "右上角加字样", anchor: "page", page: 1, point: { x: 0.9, y: 0.05 }, status: "done", fact: "not_compared" },
          ],
        }} />,
    );
    expect(await screen.findByText("word_anchor:1|kind_table")).toBeInTheDocument();
    expect(screen.getByText("word_anchor:1|word_whole_page")).toBeInTheDocument();
    expect(screen.getByText("fact_not_compared")).toBeInTheDocument();
    expect(screen.queryByText("place_unknown")).toBeNull();
  });
});

describe("CommentView on a phone (design §11.6)", () => {
  it("lists the slides, writes the note in a sheet and keeps the hand-off at the bottom", async () => {
    narrow.value = true;
    const batches: Record<string, CommentBatch | null> = {};
    const { onChange, onHandOff } = write(batches);
    onChange.mockImplementation((file, batch) => { batches[file.artifactId] = batch; });
    expect(await screen.findAllByTestId("slide-canvas")).toHaveLength(2);
    // The way out names comment mode, not editing (116, 1.8.30: the phone bar said 退出编辑).
    expect(screen.getByRole("button", { name: "exit" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: `comment_on:${title}` }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.change(within(sheet).getByRole("textbox", { name: "note_label" }), { target: { value: "标题加上年份" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "add" }));
    expect(onChange).toHaveBeenCalledWith(opened, one);
    // The list button names what it counts (116, 1.8.31: it read 「1 条」 beside 「交给 AI 修改（1 条）」).
    expect(screen.getByRole("button", { name: "list_button:1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "hand_off_count:1" }));
    expect(onHandOff).toHaveBeenCalled();
  });
});

describe("NoteEditor's phrase picker (D8)", () => {
  it("takes a phrase selected in the paragraph's text, and only one that is in it", () => {
    const onQuote = vi.fn();
    render(<NoteEditor number={1} value="" onChange={() => {}} phrase={{ text: "一季度销售额 2,905 万元，同比增长 12%。", quote: null, onQuote }} />);
    const text = screen.getByRole("textbox", { name: "phrase_text_label" });
    const range = document.createRange();
    range.setStart(text.firstChild as Text, 13);
    range.setEnd(text.firstChild as Text, 21);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    fireEvent.mouseUp(text);
    expect(onQuote).toHaveBeenCalledWith("万元，同比增长");
  });
});
