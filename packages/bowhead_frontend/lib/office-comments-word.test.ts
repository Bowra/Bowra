// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { LocatedLine } from "./document-locate";
import { boxAt, paragraphsUnder, phraseIn, selectionTarget, wordBoxes, type WordParagraph } from "./office-comments-word";

const line = (page: number, x0: number, top: number, x1: number, bottom: number): LocatedLine => ({ page, x0, top, x1, bottom, fontSize: 12 });

const paragraphs: WordParagraph[] = [
  { key: "document:b0", kind: "body", text: "一、总体情况", heading_level: 1 },
  { key: "document:b1", kind: "body", text: "一季度销售额 2,905 万元，同比增长 12%。渠道结构稳定。" },
  { key: "document:b3.r0.c0.b0", kind: "cell", text: "", table: { key: "document:b3", row: 0, col: 0 } },
  { key: "document:b3.r0.c1.b0", kind: "cell", text: "销售额", table: { key: "document:b3", row: 0, col: 1 } },
  { key: "document:b3.r1.c1.b0", kind: "cell", text: "1,200", table: { key: "document:b3", row: 1, col: 1 } },
];
const located = new Map<string, LocatedLine[]>([
  ["document:b0", [line(0, 60, 60, 200, 80)]],
  // A paragraph broken by a page: one box on each page.
  ["document:b1", [line(0, 60, 700, 540, 720), line(1, 60, 60, 300, 80)]],
  ["document:b3.r0.c1.b0", [line(1, 300, 120, 400, 140)]],
  ["document:b3.r1.c1.b0", [line(1, 300, 140, 400, 160)]],
]);

describe("Word places on the pages (design §11.2)", () => {
  it("draws a paragraph on each page it is on and a table as one box named by its first cell with text", () => {
    const boxes = wordBoxes(paragraphs, located);
    expect(boxes.get(0)?.map((box) => [box.kind, box.key])).toEqual([["paragraph", "document:b0"], ["paragraph", "document:b1"]]);
    const second = boxes.get(1) ?? [];
    expect(second.map((box) => [box.kind, box.key])).toEqual([["paragraph", "document:b1"], ["table", "document:b3"]]);
    expect(second[1].rect).toEqual({ left: 300, top: 120, width: 100, height: 40 });
    expect(second[1].paragraph.text).toBe("销售额");
    expect(boxAt(second, 350, 150)?.key).toBe("document:b3");
    expect(boxAt(second, 50, 500)).toBeNull();
  });

  it("makes a selection a phrase only when it is inside one paragraph's text (D8)", () => {
    expect(paragraphsUnder([{ left: 100, top: 705, width: 50, height: 10 }], 0, located)).toEqual(["document:b1"]);
    expect(selectionTarget("同比增长\n12%", ["document:b1"], paragraphs)).toEqual({ kind: "quote", key: "document:b1", quote: "同比增长 12%" });
    // Across two paragraphs, or text that came out in another order: the first paragraph, to pick the phrase in.
    expect(selectionTarget("一、总体情况 一季度", ["document:b0", "document:b1"], paragraphs)).toEqual({ kind: "paragraph", key: "document:b0" });
    expect(selectionTarget("12% 同比增长", ["document:b1"], paragraphs)).toEqual({ kind: "paragraph", key: "document:b1" });
    expect(selectionTarget("x", [], paragraphs)).toBeNull();
    expect(phraseIn("长".repeat(201), "长".repeat(300))).toBeNull();
  });
});
