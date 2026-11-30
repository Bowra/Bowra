/**
 * Tone colours in the Agents stylesheet match their meaning. The controls audit (2026-11-29) found an informational
 * plugin-update notice painted in the error palette, because `.am-notice` is red by default and had no info tone, and
 * selected Agent category chips with red text on the accent tint.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(path.join(__dirname, "agent-marketplace.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function rules(): Array<{ selector: string; body: string }> {
  const out: Array<{ selector: string; body: string }> = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  for (let match = pattern.exec(css); match; match = pattern.exec(css)) out.push({ selector: match[1].trim(), body: match[2] });
  return out;
}

describe("Agents tone colours", () => {
  it("never writes error-red text on the accent tint", () => {
    const offenders = rules()
      .filter(({ body }) => /background(-color)?:\s*var\(--c-accent-(soft|tint)\)/.test(body) && /(^|;|\s)color:\s*var\(--c-err(-ink)?\)/.test(body))
      .map(({ selector }) => selector);
    expect(offenders).toEqual([]);
  });

  it("gives informational notices a neutral palette instead of the default error one", () => {
    const info = rules().find(({ selector }) => selector === '.am-notice[data-tone="info"]');
    expect(info?.body).toMatch(/color:\s*var\(--c-ink-2\)/);
    expect(info?.body).not.toMatch(/--c-err/);
  });
});
