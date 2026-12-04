// @vitest-environment node
/**
 * LoadMore style contract (components/ui/load-more.tsx, styles/ui-refresh.css "LoadMore" block): the row variant's end
 * line has the row's inset and height, the always-touch size is 44 with base text, coarse pointers grow both, and the
 * block uses tokens only.
 */
import { describe, expect, it } from "vitest";

import { decls, LITERAL_COLOR, norm, parseRules, PREFIX, read, splitSelectors, stripComments } from "./css-contract";

const RULES = parseRules(stripComments(read("styles/ui-refresh.css")));
const body = (selector: string, media: string | null = null) => {
  const rule = RULES.find((r) => r.media === media && splitSelectors(r.selector).some((s) => norm(s) === selector));
  expect(rule, `${selector} @ ${media}`).toBeDefined();
  return decls(rule!.body);
};

describe("LoadMore stylesheet", () => {
  it("gives the row variant's end line the row's inset and height", () => {
    const row = body(`${PREFIX} .ui-load-more__row`);
    const end = body(`${PREFIX} .ui-load-more--row .ui-load-more__end`);
    expect(end["min-height"]).toBe(row["min-height"]);
    expect(end.padding).toBe(row.padding);
    expect(end.display).toBe("flex");
  });

  it("makes the touch size 44 with base text for the row and its end line, and grows both on coarse pointers", () => {
    const touch = body(`${PREFIX} .ui-load-more--touch :is(.ui-load-more__row, .ui-load-more__end)`);
    expect(touch).toMatchObject({ "min-height": "var(--control-h-touch)", "font-size": "var(--fs-base)" });
    const coarse = body(`${PREFIX} :is(.ui-load-more__row, .ui-load-more--row .ui-load-more__end)`, "@media (pointer: coarse)");
    expect(coarse["min-height"]).toBe("var(--control-h-touch)");
  });

  it("uses no literal colours or px font sizes", () => {
    const own = RULES.filter((rule) => rule.selector.includes(".ui-load-more"));
    expect(own.length).toBeGreaterThan(5);
    for (const rule of own) {
      expect(LITERAL_COLOR.test(rule.body), rule.selector).toBe(false);
      expect(/font-size:\s*\d+px/.test(rule.body), rule.selector).toBe(false);
    }
  });
});
