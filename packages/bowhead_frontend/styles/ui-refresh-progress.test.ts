// @vitest-environment node
/**
 * ProgressBar / Meter style contract (styles/ui-refresh.css): fill-2 track with radius half the height, fills from
 * tone tokens, a 100 ms width transition, a square edge bar, and an indeterminate segment that rests visible under
 * both reduced-motion switches (the global rule would run it once and park it out of view).
 */
import { describe, expect, it } from "vitest";

import { decls, LITERAL_COLOR, norm, parseRules, PREFIX, read, splitSelectors, stripComments } from "./css-contract";

const RULES = parseRules(stripComments(read("styles/ui-refresh.css")));
const find = (selector: string, media: (m: string | null) => boolean = (m) => m === null) =>
  RULES.find((r) => media(r.media) && splitSelectors(r.selector).some((s) => norm(s) === selector));
const body = (selector: string, media?: (m: string | null) => boolean) => {
  const rule = find(selector, media);
  expect(rule, selector).toBeDefined();
  return decls(rule!.body);
};
const reducedMedia = (m: string | null) => Boolean(m && /prefers-reduced-motion:\s*reduce/.test(m));

describe("ProgressBar / Meter styles", () => {
  it("draws a fill-2 track whose radius is half its height", () => {
    expect(body(`${PREFIX} .ui-progress`)).toMatchObject({ height: "4px", "border-radius": "2px", background: "var(--c-fill-2)", overflow: "hidden" });
    expect(body(`${PREFIX} .ui-progress[data-size="2"]`)).toMatchObject({ height: "2px", "border-radius": "1px" });
    expect(body(`${PREFIX} .ui-progress[data-size="6"]`)).toMatchObject({ height: "6px", "border-radius": "3px" });
  });

  it("takes every fill from a tone token and moves the width in 100 ms", () => {
    expect(body(`${PREFIX} .ui-progress__fill`)).toMatchObject({ width: "var(--ui-progress, 0%)", background: "var(--c-accent)", transition: "width var(--dur-fast) linear" });
    expect(body(`${PREFIX} .ui-progress[data-tone="warning"] .ui-progress__fill`).background).toBe("var(--c-warn)");
    expect(body(`${PREFIX} .ui-progress[data-tone="danger"] .ui-progress__fill`).background).toBe("var(--c-err)");
    for (const rule of RULES.filter((r) => r.selector.includes("ui-progress"))) expect(LITERAL_COLOR.test(rule.body), rule.selector).toBe(false);
  });

  it("lays the edge bar square along the parent's bottom, after the size rules so it wins their radius", () => {
    const edge = `${PREFIX} .ui-progress.ui-progress--edge`;
    expect(body(edge)).toMatchObject({ position: "absolute", bottom: "0", left: "0", right: "0", "border-radius": "0" });
    const index = (selector: string) => RULES.indexOf(find(selector)!);
    expect(index(edge)).toBeGreaterThan(index(`${PREFIX} .ui-progress[data-size="2"]`));
    expect(body(`${PREFIX} .ui-banner[data-progress]`)).toMatchObject({ position: "relative", overflow: "hidden" });
  });

  it("sweeps an unknown total and keeps the segment at the start under either reduced-motion switch", () => {
    const sweep = `${PREFIX} .ui-progress[data-indeterminate="true"] .ui-progress__fill`;
    expect(body(sweep)).toMatchObject({ width: "30%", animation: "ui-card-progress-sweep 1.4s ease-in-out infinite" });
    expect(body(sweep, reducedMedia).animation).toBe("none");
    expect(body(`${PREFIX}[data-theme-motion="reduced"] .ui-progress[data-indeterminate="true"] .ui-progress__fill`).animation).toBe("none");
    expect(body(`${PREFIX} .ui-progress__fill`, reducedMedia).transition).toBe("none");
    expect(read("styles/ui-refresh-cards.css")).toMatch(/@keyframes ui-card-progress-sweep\b/);
  });
});
