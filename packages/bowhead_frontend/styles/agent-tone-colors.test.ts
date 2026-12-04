/**
 * Tone colours in the Agents stylesheet match their meaning. The controls audit (2026-11-29) found selected Agent
 * category chips with red text on the accent tint. (Its other finding, the plugin-update notice in the error palette,
 * went away with `.am-notice`: the notices are shared Banners now.)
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

  it("colours warning-toned rules as warnings, not errors", () => {
    const offenders = rules()
      .filter(({ selector, body }) => /\[data-tone="warning"\]/.test(selector) && /(^|;|\s)color:\s*var\(--c-err(-ink)?\)/.test(body))
      .map(({ selector }) => selector);
    expect(offenders).toEqual([]);
  });
});
