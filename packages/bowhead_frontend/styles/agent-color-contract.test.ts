// @vitest-environment node
import { describe, expect, it } from "vitest";

import { parseRules, read, stripComments } from "./css-contract";

const FILES = ["agent-list-v2.css", "agent-trial.css", "agent-marketplace.css"];
const REDESIGN = /\.(am-rb|am-task-chip|am-list-v2|am-review-v2|am-trial|am-cfg2|am-opt)/;
const rulesByFile = FILES.map((file) => ({
  file,
  rules: parseRules(stripComments(read(`styles/${file}`))),
}));
const marketplace = rulesByFile.find(({ file }) => file === "agent-marketplace.css")!.rules;

describe("Agent stylesheet color contracts", () => {
  it("uses accent ink for redesign text only when the rule paints an accent fill", () => {
    const offenders: string[] = [];
    for (const { file, rules } of rulesByFile) {
      for (const { selector, body } of rules) {
        if (!REDESIGN.test(selector) || !/(^|;|\s)color:\s*var\(--c-accent-ink\)/.test(body)) continue;
        if (/background(-color)?:\s*var\(--c-accent(-hover)?\)/.test(body)) continue;
        offenders.push(`${file}: ${selector}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps error-red text off the accent tint", () => {
    const offenders = marketplace
      .filter(({ body }) => /background(-color)?:\s*var\(--c-accent-(soft|tint)\)/.test(body) && /(^|;|\s)color:\s*var\(--c-err(-ink)?\)/.test(body))
      .map(({ selector }) => selector);
    expect(offenders).toEqual([]);
  });

  it("uses the warning palette for warning tones", () => {
    const offenders = marketplace
      .filter(({ selector, body }) => /\[data-tone="warning"\]/.test(selector) && /(^|;|\s)color:\s*var\(--c-err(-ink)?\)/.test(body))
      .map(({ selector }) => selector);
    expect(offenders).toEqual([]);
  });
});
