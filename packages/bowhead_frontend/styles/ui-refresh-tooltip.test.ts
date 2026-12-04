// @vitest-environment node
/**
 * Shared Tooltip style contract (styles/ui-refresh.css ".ui-tooltip"): the tooltip families' look, the tooltip layer,
 * never a pointer target, and no fade under reduced motion.
 */
import { describe, expect, it } from "vitest";

import { decls, norm, parseRules, PREFIX, read, splitSelectors, stripComments } from "./css-contract";

const RULES = parseRules(stripComments(read("styles/ui-refresh.css")));
const body = (selector: string, media: string | null = null) => {
  const rule = RULES.find((r) => r.media === media && splitSelectors(r.selector).some((s) => norm(s) === selector));
  expect(rule, selector).toBeDefined();
  return decls(rule!.body);
};

describe("Tooltip stylesheet", () => {
  it("matches the tooltip families and sits on the tooltip layer without catching the pointer", () => {
    const tip = body(`${PREFIX} .ui-tooltip`);
    expect(tip).toMatchObject({
      "z-index": "var(--z-tooltip)",
      "max-width": "240px",
      padding: "6px 9px",
      background: "var(--c-tooltip)",
      color: "var(--c-tooltip-ink)",
      "font-size": "var(--fs-sm)",
      "pointer-events": "none",
    });
  });

  it("does not fade under reduced motion", () => {
    expect(body(`${PREFIX} .ui-tooltip`, "@media (prefers-reduced-motion: reduce)").animation).toBe("none");
    expect(body(`${PREFIX}[data-theme-motion="reduced"] .ui-tooltip`).animation).toBe("none");
  });
});
