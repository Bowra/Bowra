import { getSchema } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import StarterKit from "@/lib/canvas-pm-adapter/starter-kit";

import { trimToInlineContent } from "./ai-rewrite-scope";

const schema = getSchema([StarterKit]);
const doc = PMNode.fromJSON(schema, {
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "First" }] },
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Next" }] },
  ],
});

describe("trimToInlineContent", () => {
  it("drops block boundaries that hold no selected text", () => {
    // 1..6 is "First"; 8 is the first position inside the heading.
    expect(trimToInlineContent(doc, 1, 8)).toEqual({ from: 1, to: 6 });
    expect(trimToInlineContent(doc, 6, 12)).toEqual({ from: 8, to: 12 });
  });

  it("keeps ranges that already start and end in text, including ones that cross blocks", () => {
    expect(trimToInlineContent(doc, 2, 4)).toEqual({ from: 2, to: 4 });
    expect(trimToInlineContent(doc, 3, 10)).toEqual({ from: 3, to: 10 });
  });

  it("returns a range without text unchanged", () => {
    expect(trimToInlineContent(doc, 6, 8)).toEqual({ from: 6, to: 8 });
  });

  it("keeps a block object at the edge of the range", () => {
    const withRule = PMNode.fromJSON(schema, {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "First" }] },
        { type: "horizontalRule" },
        { type: "paragraph", content: [{ type: "text", text: "Next" }] },
      ],
    });
    // The rule occupies 7..8; the next paragraph's text starts at 9.
    expect(trimToInlineContent(withRule, 1, 9)).toEqual({ from: 1, to: 8 });
  });
});
