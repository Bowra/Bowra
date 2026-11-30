// @vitest-environment node
/**
 * The release bar sticks on every width (design.md §3, narrow screens ⑩). Below 1024px the body scrolls instead of the
 * page frame, so the frame must stop being a scroll container there or the bar scrolls away (116 acceptance pass 2, G3).
 * jsdom does not cascade; the pixels were checked in a 390px frame on 116.
 */
import { describe, expect, it } from "vitest";

import { decls, norm, parseRules, read, splitSelectors, stripComments } from "./css-contract";

const RULES = parseRules(stripComments(read("styles/agent-marketplace.css")));
const NARROW = /max-width: 1023\.98px/;

function narrowRule(sel: string): Record<string, string> {
  const found = RULES.filter((r) => NARROW.test(r.media ?? "") && splitSelectors(r.selector).some((full) => norm(full) === norm(sel)));
  expect(found.length, sel).toBeGreaterThan(0);
  return Object.assign({}, ...found.map((r) => decls(r.body)));
}

describe("release bar sticks on narrow screens", () => {
  it("stops the page frame from scrolling and sticks the bar below the 44px mobile top bar", () => {
    expect(narrowRule(":root:root .ui-page-frame-scroll:has(.am-rb[data-sticky])")).toMatchObject({ overflow: "visible", "overflow-x": "clip" });
    expect(narrowRule(".am-rb-slot:has(> .am-rb[data-sticky])")).toMatchObject({ top: "44px" });
    expect(narrowRule("html:has(.am-rb[data-sticky])")["scroll-padding-top"]).toBeDefined();
  });

  it("starts the toast stack below the page's sticky bar so toasts never cover its actions", () => {
    const toast = RULES.filter(
      (r) => r.media === null && splitSelectors(r.selector).some((full) => norm(full) === norm(':root:root:has(.am-rb[data-sticky]:not([data-variant="canvas"])) .legacy-toast-container')),
    );
    expect(toast).toHaveLength(1);
    expect(decls(toast[0].body).top).toContain("var(--release-bar-sticky-height");
  });
});
