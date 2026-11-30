// @vitest-environment node
/**
 * IconButton style contract (components/ui/icon-button.tsx, styles/ui-refresh.css "IconButton" block).
 *
 * Locks the source facts jsdom cannot compute: token-only values, the 24 px `sm` size with a 44 px coarse-pointer hit
 * area, focus/disabled/busy values, reduced motion, and the cascade order that lets component-specific rules
 * (`.ui-row-more`, `.ui-dialog-sheet-close`, the drawer head) keep winning.
 */
import { describe, expect, it } from "vitest";

import { cmpSpec, decls, LITERAL_COLOR, norm, parseRules, PREFIX, read, specificity, splitSelectors, stripComments } from "./css-contract";

const RULES = parseRules(stripComments(read("styles/ui-refresh.css")));
const index = (selector: string, media: string | null = null) =>
  RULES.findIndex((rule) => rule.media === media && splitSelectors(rule.selector).some((s) => norm(s) === selector));
const body = (selector: string, media: string | null = null) => {
  const at = index(selector, media);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return decls(RULES[at].body);
};
const OWN = RULES.filter((rule) => rule.selector.includes(".ui-icon-btn"));

describe("IconButton stylesheet", () => {
  it("uses tokens only and the md control height", () => {
    expect(OWN.length).toBeGreaterThan(10);
    for (const rule of OWN) expect(LITERAL_COLOR.test(rule.body), rule.selector).toBe(false);
    const base = body(`${PREFIX} .ui-icon-btn`);
    expect(base.width).toBe("var(--control-h-md)");
    expect(base.height).toBe("var(--control-h-md)");
    expect(base["border-radius"]).toBe("var(--r-2)");
    expect(base["--ui-btn-fg"]).toBe("var(--c-ink-3)");
    expect(body(`${PREFIX} .ui-icon-btn svg`).width).toBe("16px");
  });

  it("keeps sm at 24 on every pointer and expands only its hit area to 44 on coarse pointers", () => {
    const sm = body(`${PREFIX} .ui-icon-btn--sm`);
    expect(sm.width).toBe("24px");
    expect(sm["border-radius"]).toBe("var(--r-1)");
    const hit = body(`${PREFIX} .ui-icon-btn--sm::after`, "@media (pointer: coarse)");
    // 24 + 2 × 10 = 44
    expect(hit.inset).toBe("-10px");
  });

  it("shares the standard focus ring and disabled opacity, and busy stays at full strength", () => {
    expect(body(`${PREFIX} .ui-icon-btn:focus-visible`).outline).toBe("2px solid var(--c-focus)");
    const disabled = `${PREFIX} .ui-icon-btn:is(:disabled, [aria-disabled="true"])`;
    const busy = `${PREFIX} .ui-icon-btn[aria-busy="true"]`;
    expect(body(disabled).opacity).toBe("0.4");
    expect(body(busy).opacity).toBe("1");
    expect(body(busy).cursor).toBe("progress");
    // A busy trigger that is also aria-disabled (RowActionsMenu) must not fade: busy comes later at equal specificity.
    expect(cmpSpec(specificity(busy), specificity(disabled))).toBe(0);
    expect(index(busy)).toBeGreaterThan(index(disabled));
  });

  it("stops the spinner under reduced motion in both the system and the theme setting", () => {
    expect(body(`${PREFIX} .ui-icon-btn__spinner`, "@media (prefers-reduced-motion: reduce)").animation).toBe("none");
    expect(body(`${PREFIX}[data-theme-motion="reduced"] .ui-icon-btn__spinner`).animation).toBe("none");
  });

  it("stays out of the shared :is() lists and before the component-specific close and row rules", () => {
    for (const rule of RULES) {
      if (rule.selector.includes(".mset .iconbtn")) expect(rule.selector.includes(".ui-icon-btn"), rule.selector).toBe(false);
    }
    const last = Math.max(...OWN.map((rule) => RULES.indexOf(rule)));
    for (const selector of [`${PREFIX} .ui-row-more`, `${PREFIX} .ui-row-more.is-busy`, `${PREFIX} .ui-dialog-sheet-close`, `${PREFIX} .settings-dialog__drawer-head button`]) {
      expect(index(selector), selector).toBeGreaterThan(last);
    }
  });
});
