// @vitest-environment node
/**
 * Notice refresh and Banner style contract (styles/ui-refresh.css): tone colours come from tokens, success is green
 * (not the accent), errors are a light fill with the error line (never a solid red block), below 640 the Banner
 * actions drop under the message, and the strip layout is a full-width row with only a bottom hairline.
 */
import { describe, expect, it } from "vitest";

import { decls, LITERAL_COLOR, norm, parseRules, PREFIX, read, splitSelectors, stripComments } from "./css-contract";

const RULES = parseRules(stripComments(read("styles/ui-refresh.css")));
const body = (selector: string, media: string | null = null) => {
  const rule = RULES.find((r) => r.media === media && splitSelectors(r.selector).some((s) => norm(s) === selector));
  expect(rule, selector).toBeDefined();
  return decls(rule!.body);
};

describe("Notice refresh", () => {
  it("uses the hairline separator and radius 8 instead of the 1px line", () => {
    const base = body(`${PREFIX} .settings-notice`);
    expect(base.border).toBe("var(--hairline) solid var(--c-separator)");
    expect(base["border-radius"]).toBe("var(--r-2)");
  });

  it("draws success green, warning amber and errors light, all from tokens", () => {
    expect(body(`${PREFIX} .settings-notice--success`).color).toBe("var(--c-pos-ink)");
    expect(body(`${PREFIX} .settings-notice--warning`).background).toBe("var(--c-warn-soft)");
    const error = body(`${PREFIX} .settings-notice--error`);
    expect(error["border-color"]).toBe("var(--c-err-line)");
    expect(error.background).toBe("var(--c-err-soft)");
    for (const rule of RULES.filter((r) => /settings-notice|ui-banner/.test(r.selector))) {
      expect(LITERAL_COLOR.test(rule.body), rule.selector).toBe(false);
      expect(/var\(--c-accent\)|var\(--c-err\)(?!-)/.test(rule.body), rule.selector).toBe(false);
    }
  });

  it("keeps the call sites' layout: no padding, size or margin in the refresh", () => {
    for (const selector of ["", "--success", "--warning", "--error", "--muted"]) {
      const props = Object.keys(body(`${PREFIX} .settings-notice${selector}`));
      expect(props.filter((p) => /^(padding|margin|font-size|line-height)/.test(p)), selector).toEqual([]);
    }
  });
});

describe("Banner", () => {
  it("has page and inline sizes and tone fills from tokens", () => {
    expect(body(`${PREFIX} .ui-banner`).padding).toBe("12px 16px");
    expect(body(`${PREFIX} .ui-banner--inline`).padding).toBe("8px 12px");
    expect(body(`${PREFIX} .ui-banner--page`).margin).toBe("0 0 var(--space-4)");
    expect(body(`${PREFIX} .ui-banner[data-tone="error"]`)["border-color"]).toBe("var(--c-err-line)");
    expect(body(`${PREFIX} .ui-banner[data-tone="success"]`).background).toBe("var(--c-pos-soft)");
  });

  it("hides an actions wrapper whose child rendered nothing, so it leaves no gap", () => {
    expect(body(`${PREFIX} .ui-banner__actions:empty`)).toEqual({ display: "none" });
  });

  it("moves the actions under the message below 640", () => {
    const narrow = body(`${PREFIX} .ui-banner__actions`, "@media (max-width: 639.98px)");
    expect(narrow["flex-basis"]).toBe("100%");
    expect(narrow.order).toBe("3");
  });

  it("draws the strip full width under a bar: no radius or side margin, only a bottom hairline, actions kept in the row", () => {
    const strip = body(`${PREFIX} .ui-banner--strip`);
    expect(strip.margin).toBe("0");
    expect(strip["border-radius"]).toBe("0");
    expect(strip["border-width"]).toBe("0 0 var(--hairline)");
    expect(strip["min-height"]).toBe("36px");
    expect(strip["font-size"]).toBe("var(--fs-sm)");
    expect(body(`${PREFIX} .ui-banner--strip:is([data-tone="neutral"], [data-tone="info"])`).background).toBe("var(--c-surface-2)");
    const narrow = body(`${PREFIX} .ui-banner--strip .ui-banner__actions`, "@media (max-width: 639.98px)");
    expect(narrow["flex-basis"]).toBe("auto");
    expect(narrow.order).toBe("0");
  });
});
