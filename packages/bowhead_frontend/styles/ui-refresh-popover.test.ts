// @vitest-environment node
/**
 * Popover style contract (styles/ui-refresh.css ".ui-popover"): the menu material on the menu layer, radius 12, a width
 * from --ui-popover-width capped by the screen, and the overlay entry motion only without reduced motion.
 */
import { describe, expect, it } from "vitest";

import { decls, LITERAL_COLOR, norm, parseRules, PREFIX, read, splitSelectors, stripComments } from "./css-contract";

const RULES = parseRules(stripComments(read("styles/ui-refresh.css")));
const body = (selector: string, media: string | null = null) => {
  const rule = RULES.find((r) => r.media === media && splitSelectors(r.selector).some((s) => norm(s) === selector));
  expect(rule, selector).toBeDefined();
  return decls(rule!.body);
};

describe("Popover stylesheet", () => {
  it("uses the menu material and layer, with a caller-set width that never leaves the screen", () => {
    const surface = body(`${PREFIX} .ui-popover`);
    expect(surface).toMatchObject({
      "z-index": "var(--z-menu)",
      background: "var(--ui-material-bg)",
      "border-radius": "12px",
      width: "min(var(--ui-popover-width, 320px), calc(100vw - 16px))",
    });
    for (const rule of RULES.filter((r) => r.selector.includes(".ui-popover"))) expect(LITERAL_COLOR.test(rule.body), rule.selector).toBe(false);
  });

  it("animates in only when motion is allowed", () => {
    expect(body(`${PREFIX} .ui-popover`, "@media (prefers-reduced-motion: no-preference)").animation).toContain("ui-overlay-in");
    expect(body(`${PREFIX} .ui-popover`).animation).toBeUndefined();
  });
});
