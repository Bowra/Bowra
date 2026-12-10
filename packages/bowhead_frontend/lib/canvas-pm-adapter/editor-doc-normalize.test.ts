import { describe, expect, it } from "vitest";
import type { JSONContent } from "@tiptap/react";

import { withoutSectionRevisions } from "./editor-doc-normalize";

function doc(rev: number, text = "Sales fell 8.4%.", chartRev = rev): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "section_narrative",
        attrs: { sectionId: "sec_n1", meta: { extras: { rev, style: "insight" } } },
        content: [{ type: "paragraph", content: [{ type: "text", text }] }],
      },
      { type: "section_chart", attrs: { sectionId: "sec_c1", payload: { rev: chartRev, title: "Sales" } } },
    ],
  };
}

describe("withoutSectionRevisions", () => {
  it("treats documents that differ only by section revisions as equal", () => {
    expect(JSON.stringify(withoutSectionRevisions(doc(7)))).toBe(JSON.stringify(withoutSectionRevisions(doc(8, undefined, 3))));
  });

  it("keeps content and other attributes that differ", () => {
    expect(JSON.stringify(withoutSectionRevisions(doc(7)))).not.toBe(
      JSON.stringify(withoutSectionRevisions(doc(8, "Sales fell 8.5%."))),
    );
    const stripped = withoutSectionRevisions(doc(7));
    expect(stripped.content?.[0].attrs?.meta).toEqual({ extras: { style: "insight" } });
    expect(stripped.content?.[1].attrs?.payload).toEqual({ title: "Sales" });
  });

  it("matches a node whose only extra was the revision to one without extras", () => {
    const withRev: JSONContent = { type: "section_narrative", attrs: { sectionId: "sec_n1", meta: { extras: { rev: 4 } } } };
    const withoutRev: JSONContent = { type: "section_narrative", attrs: { sectionId: "sec_n1", meta: {} } };
    expect(withoutSectionRevisions(withRev)).toEqual(withoutSectionRevisions(withoutRev));
  });

  it("does not change the input document", () => {
    const input = doc(7);
    const before = JSON.stringify(input);
    withoutSectionRevisions(input);
    expect(JSON.stringify(input)).toBe(before);
  });
});
