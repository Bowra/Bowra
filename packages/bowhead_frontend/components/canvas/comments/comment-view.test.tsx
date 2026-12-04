import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PresentationComments } from "@/lib/office-comments";
import { CommentView } from "./comment-view";

vi.mock("next-intl", () => ({
  useTranslations: () => Object.assign(
    (key: string, values?: Record<string, unknown>) => (values ? `${key}:${Object.values(values).join("|")}` : key),
    { has: () => true },
  ),
}));

vi.mock("@/components/canvas/presentation-edit/pdf-page", () => ({
  usePdfDocument: () => ({ pdf: { numPages: 2 }, failed: false }),
  PdfPageCanvas: () => <canvas data-testid="slide-canvas" />,
  LazyPdfPageCanvas: () => <canvas />,
}));

vi.mock("@/components/canvas/artifact-document-preview", () => ({
  fetchPresentationPdf: () => Promise.resolve(new ArrayBuffer(8)),
}));

const anchors = {
  kind: "deck" as const,
  artifact_id: "art_deck",
  version_no: 3,
  slide_width: 12192000,
  slide_height: 6858000,
  slides: [
    { slide_id: 256, index: 1, title: "一季度总体表现", elements: [{ key: "256:2", shape_id: 2, name: "标题", kind: "text", box: [0.1, 0.1, 0.5, 0.1] as [number, number, number, number], excerpt: "一季度总体表现" }] },
    { slide_id: 257, index: 2, title: "月度走势", elements: [] },
  ],
};

vi.mock("@/lib/office-comments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/office-comments")>()),
  fetchCommentAnchors: () => Promise.resolve(anchors),
}));

afterEach(cleanup);

function view(batch: PresentationComments | null) {
  const onChange = vi.fn<(batch: PresentationComments | null) => void>();
  const onHandOff = vi.fn<() => void>();
  const onExit = vi.fn<(exit: { page: number; close?: boolean }) => void>();
  render(
    <CommentView sessionId="s_1" artifactId="art_deck" filename="季度复盘.pptx" pdfHref="/pdf" initialPdfData={new ArrayBuffer(8)}
      batch={batch} onChange={onChange} onHandOff={onHandOff} onExit={onExit} />,
  );
  return { onChange, onHandOff, onExit };
}

const one: PresentationComments = {
  version: 3,
  artifactId: "art_deck",
  comments: [{ n: 1, slideIndex: 1, slideId: 256, anchor: "element", elementKey: "256:2", elementName: "kind_text「一季度总体表现」", elementKind: "text", note: "标题加上年份" }],
};

describe("CommentView", () => {
  it("writes a comment on an element into the file's batch", async () => {
    const { onChange } = view(null);
    const element = await screen.findByRole("button", { name: "comment_on:kind_text「一季度总体表现」" });
    fireEvent.click(element);
    fireEvent.change(await screen.findByRole("textbox", { name: "note_label" }), { target: { value: "  标题加上年份 " } });
    fireEvent.click(screen.getByRole("button", { name: "add" }));
    expect(onChange).toHaveBeenCalledWith({
      version: 3,
      artifactId: "art_deck",
      comments: [{ n: 1, slideIndex: 1, slideId: 256, anchor: "element", elementKey: "256:2", elementName: "kind_text「一季度总体表现」", elementKind: "text", note: "标题加上年份" }],
    });
  });

  it("anchors a click on an empty part of the page to the slide and the point", async () => {
    const { onChange } = view(null);
    await screen.findByTestId("comment-overlay");
    const overlay = screen.getByTestId("comment-overlay");
    overlay.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 100 });
    fireEvent.click(overlay, { clientX: 150, clientY: 80 });
    fireEvent.change(await screen.findByRole("textbox", { name: "note_label" }), { target: { value: "加一句结论" } });
    fireEvent.click(screen.getByRole("button", { name: "add" }));
    expect(onChange.mock.calls[0][0]?.comments[0]).toEqual({ n: 1, slideIndex: 1, slideId: 256, anchor: "slide", point: { x: 0.75, y: 0.8 }, note: "加一句结论" });
  });

  it("lists the batch, removes a comment and hands the comments to the AI", async () => {
    const { onChange, onHandOff, onExit } = view(one);
    expect(await screen.findByText("标题加上年份")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "hand_off_count:1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "remove_comment:1" }));
    expect(onChange).toHaveBeenCalledWith(null);
    fireEvent.click(screen.getByRole("button", { name: "hand_off_count:1" }));
    expect(onHandOff).toHaveBeenCalled();
    expect(onExit).toHaveBeenCalledWith({ page: 1, close: true });
  });

  it("says what to do when nothing has been written yet", async () => {
    const { onHandOff } = view(null);
    fireEvent.click(await screen.findByRole("button", { name: "hand_off" }));
    expect(screen.getByText("hand_off_empty")).toBeInTheDocument();
    expect(onHandOff).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getAllByTestId("slide-canvas").length).toBeGreaterThan(0));
  });
});
