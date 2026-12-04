// @vitest-environment node
/**
 * EmptyState style contract (styles/ui-refresh.css "EmptyState / StateBlock" block): token-only values, the page card
 * versus the plain canvas body, tinted icon circles per kind, and a still loading mark under reduced motion.
 */
import { describe, expect, it } from "vitest";

import { decls, LITERAL_COLOR, norm, parseRules, PREFIX, read, splitSelectors, stripComments } from "./css-contract";

const RULES = parseRules(stripComments(read("styles/ui-refresh.css")));
const body = (selector: string, media: string | null = null) => {
  const rule = RULES.find((r) => r.media === media && splitSelectors(r.selector).some((s) => norm(s) === selector));
  expect(rule, selector).toBeDefined();
  return decls(rule!.body);
};

describe("EmptyState stylesheet", () => {
  it("uses tokens only", () => {
    const own = RULES.filter((r) => r.selector.includes(".ui-state"));
    expect(own.length).toBeGreaterThan(15);
    for (const rule of own) expect(LITERAL_COLOR.test(rule.body), rule.selector).toBe(false);
  });

  it("draws a hairline card only for the page layout", () => {
    expect(body(`${PREFIX} .ui-state--page`).border).toBe("var(--hairline) solid var(--c-separator)");
    expect(body(`${PREFIX} .ui-state`).border).toBeUndefined();
    expect(body(`${PREFIX} :is(.ui-state--page, .ui-state--plain)`).padding).toBe("28px 16px");
  });

  it("leaves the inline line's margin and padding to the page, so one page class places it", () => {
    for (const rule of RULES.filter((r) => /\.ui-state(--inline)?(?![\w-])/.test(r.selector) && !/__/.test(r.selector))) {
      const own = Object.keys(decls(rule.body));
      const reachesInline = splitSelectors(rule.selector).some((s) => !/--(page|plain|list)\b/.test(s));
      if (reachesInline) expect(own.filter((p) => /^(margin|padding)/.test(p)), rule.selector).toEqual([]);
    }
    expect(body(`${PREFIX} .ui-state--inline:has(> .ui-state__line)`).display).toBe("flex");
  });

  it("tints the 40 icon circle per kind and keeps the title on the type scale", () => {
    expect(body(`${PREFIX} .ui-state__icon`).width).toBe("40px");
    expect(body(`${PREFIX} .ui-state[data-kind="error"] .ui-state__icon`).background).toBe("var(--c-err-soft)");
    expect(body(`${PREFIX} .ui-state[data-kind="loading"] .ui-state__icon`).background).toBe("var(--c-accent-soft)");
    expect(body(`${PREFIX} .ui-state__title`)["font-size"]).toBe("var(--fs-base)");
    expect(body(`${PREFIX} .ui-state__body`)["font-size"]).toBe("var(--fs-md)");
  });

  it("hides an aside wrapper whose child rendered nothing, so it leaves no gap", () => {
    expect(body(`${PREFIX} .ui-state__aside:empty`)).toEqual({ display: "none" });
  });

  it("stops the loading ring under reduced motion", () => {
    expect(body(`${PREFIX} .ui-state__spinner`, "@media (prefers-reduced-motion: reduce)").animation).toBe("none");
    expect(body(`${PREFIX}[data-theme-motion="reduced"] .ui-state__spinner`).animation).toBe("none");
  });
});
