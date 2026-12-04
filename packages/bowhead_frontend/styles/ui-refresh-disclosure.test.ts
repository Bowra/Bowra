// @vitest-environment node
/**
 * Disclosure style contract (styles/ui-refresh.css "Disclosure" block): no native marker, the chevron turns when open
 * and stops turning under reduced motion, and the row and card appearances follow the standard.
 */
import { describe, expect, it } from "vitest";

import { decls, LITERAL_COLOR, norm, parseRules, PREFIX, read, splitSelectors, stripComments } from "./css-contract";

const RULES = parseRules(stripComments(read("styles/ui-refresh.css")));
const body = (selector: string, media: string | null = null) => {
  const rule = RULES.find((r) => r.media === media && splitSelectors(r.selector).some((s) => norm(s) === selector));
  expect(rule, selector).toBeDefined();
  return decls(rule!.body);
};

describe("Disclosure stylesheet", () => {
  it("hides the native marker and turns the chevron when open, or when a hook trigger says so", () => {
    expect(body(`${PREFIX} .ui-disclosure__summary`)["list-style"]).toBe("none");
    expect(body(`${PREFIX} .ui-disclosure__summary::-webkit-details-marker`).display).toBe("none");
    expect(body(`${PREFIX} .ui-disclosure[open] > .ui-disclosure__summary > .ui-disclosure__chevron`).transform).toBe("rotate(90deg)");
    expect(body(`${PREFIX} .ui-disclosure__chevron[data-open="true"]`).transform).toBe("rotate(90deg)");
    expect(body(`${PREFIX} .ui-disclosure__chevron`, "@media (prefers-reduced-motion: reduce)").transition).toBe("none");
  });

  it("keeps a closed useDisclosure panel hidden over a page class's display, and sizes the leading glyph at 14", () => {
    expect(body(`${PREFIX} [data-ui-disclosure-panel][hidden]`).display).toBe("none !important");
    expect(body(`${PREFIX} .ui-disclosure__icon svg`).width).toBe("14px");
    expect(body(`${PREFIX} .ui-disclosure__icon`).color).toBe("var(--c-ink-3)");
  });

  it("draws the row with a hover fill and the card as a hairline card, all from tokens", () => {
    expect(body(`${PREFIX} .ui-disclosure--row > .ui-disclosure__summary:hover`).background).toBe("var(--c-fill-1)");
    expect(body(`${PREFIX} .ui-disclosure--card`).border).toBe("var(--hairline) solid var(--c-separator)");
    expect(body(`${PREFIX} .ui-disclosure__summary`, "@media (pointer: coarse)")["min-height"]).toBe("var(--control-h-touch)");
    for (const rule of RULES.filter((r) => r.selector.includes(".ui-disclosure"))) expect(LITERAL_COLOR.test(rule.body), rule.selector).toBe(false);
  });
});
