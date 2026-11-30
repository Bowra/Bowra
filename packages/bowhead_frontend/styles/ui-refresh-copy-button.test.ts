// @vitest-environment node
/**
 * CopyButton style contract (components/ui/copy-button.tsx, styles/ui-refresh.css "CopyButton" block): the label area
 * keeps the width of its longest label, status text uses tokens, and a failure uses the readable error ink.
 */
import { describe, expect, it } from "vitest";

import { decls, LITERAL_COLOR, norm, parseRules, PREFIX, read, splitSelectors, stripComments } from "./css-contract";

const RULES = parseRules(stripComments(read("styles/ui-refresh.css")));
const body = (selector: string) => {
  const rule = RULES.find((r) => r.media === null && splitSelectors(r.selector).some((s) => norm(s) === selector));
  expect(rule, selector).toBeDefined();
  return decls(rule!.body);
};

describe("CopyButton stylesheet", () => {
  it("stacks the labels in one grid cell and hides the reserved ones without removing their width", () => {
    expect(body(`${PREFIX} .ui-copy__labels`).display).toBe("inline-grid");
    expect(body(`${PREFIX} .ui-copy__label`)["grid-area"]).toBe("1 / 1");
    expect(body(`${PREFIX} .ui-copy__label--reserve`).visibility).toBe("hidden");
  });

  it("writes status text in tokens, with the error ink for failures", () => {
    const own = RULES.filter((rule) => rule.selector.includes(".ui-copy"));
    for (const rule of own) expect(LITERAL_COLOR.test(rule.body), rule.selector).toBe(false);
    expect(body(`${PREFIX} .ui-copy__status`)["font-size"]).toBe("var(--fs-sm)");
    expect(body(`${PREFIX} .ui-copy__status--failed`).color).toBe("var(--c-err-ink)");
  });
});
