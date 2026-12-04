// @vitest-environment node
/**
 * Button size contract (components/ui/button.tsx, styles/ui-refresh.css): lg and wrap come after the shared button
 * family rule and are at least as specific, so they take effect; wrap also beats the sm size rule. The accent variant
 * keeps the family's secondary fill and changes only the text, the same way.
 */
import { describe, expect, it } from "vitest";

import { cmpSpec, decls, norm, parseRules, PREFIX, read, specificity, splitSelectors, stripComments } from "./css-contract";

const RULES = parseRules(stripComments(read("styles/ui-refresh.css")));
const find = (match: (selector: string) => boolean) => {
  const index = RULES.findIndex((rule) => rule.media === null && splitSelectors(rule.selector).some((s) => match(norm(s))));
  expect(index, "rule").toBeGreaterThanOrEqual(0);
  const selector = splitSelectors(RULES[index].selector).map(norm).find(match)!;
  return { index, selector, body: decls(RULES[index].body) };
};
const family = find((s) => s.startsWith(`${PREFIX} :is(.settings-button,`));
const small = find((s) => s.startsWith(`${PREFIX} :is( .settings-button--sm,`) || s.startsWith(`${PREFIX} :is(.settings-button--sm,`));

describe("Button size stylesheet", () => {
  it("lets lg override the family's height and padding", () => {
    const lg = find((s) => s.endsWith(".settings-button--lg"));
    expect(lg.index).toBeGreaterThan(family.index);
    expect(cmpSpec(specificity(lg.selector), specificity(family.selector))).toBeGreaterThanOrEqual(0);
    expect(lg.body["min-height"]).toBe("var(--control-h-lg)");
  });

  it("lets wrap override one-line labels for every size, sm included", () => {
    const wrap = find((s) => s.includes(".settings-button--wrap"));
    for (const rule of [family, small]) {
      expect(wrap.index).toBeGreaterThan(rule.index);
      expect(cmpSpec(specificity(wrap.selector), specificity(rule.selector))).toBeGreaterThanOrEqual(0);
    }
    expect(wrap.body).toMatchObject({ "white-space": "normal", "text-align": "start", "justify-content": "flex-start" });
  });

  it("draws accent as accent text at 600 on the family's secondary fill", () => {
    const accent = find((s) => s.endsWith(".settings-button.settings-button--accent"));
    expect(accent.index).toBeGreaterThan(family.index);
    expect(cmpSpec(specificity(accent.selector), specificity(family.selector))).toBeGreaterThanOrEqual(0);
    expect(accent.body).toEqual({ "--ui-btn-fg": "var(--c-accent-text)", "--ui-btn-weight": "600" });
    expect(family.body["--ui-btn-bg"]).toBe("var(--c-fill-2)");
  });
});
