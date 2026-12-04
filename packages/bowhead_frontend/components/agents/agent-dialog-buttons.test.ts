// @vitest-environment node
/**
 * Footer-button styling contract for Agent management confirmation dialogs (unhire, set / unset team default).
 *
 * The footer actions are the shared `Button` (cancel: secondary; set / unset team default: primary; unhire: danger).
 * A generic `.am-dialog footer button` rule once gave every footer button a transparent fill with specificity (0,1,2),
 * above `.am-action-primary` (0,1,0), so the Set as Team Default primary was light text on no fill and nearly
 * invisible. The Agent stylesheet therefore styles only the footer row itself and leaves its buttons to the shared
 * Button. The solid red unhire confirmation is pinned by the cascade in styles/danger-buttons.test.ts.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const CSS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../styles/agent-marketplace.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function selectors(): string[] {
  return Array.from(CSS.matchAll(/([^{}]+)\{[^{}]*\}/g), (m) => m[1])
    .flatMap((list) => list.split(","))
    .map((selector) => selector.trim())
    .filter(Boolean);
}

describe("Agent management confirmation dialog footer", () => {
  it("styles only the footer row and leaves its buttons to the shared Button", () => {
    const footer = selectors().filter((selector) => selector.includes(".am-dialog footer"));
    expect(footer).toEqual([".am-dialog footer"]);
  });
});
