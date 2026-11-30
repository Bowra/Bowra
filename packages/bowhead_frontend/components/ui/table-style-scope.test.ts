// @vitest-environment node
/**
 * The shared Table renders the <table> element and TableRow renders each <tr>, so neither element carries the
 * styled-jsx scope class of the page that uses them. A page rule written as `.my-table td` compiles to
 * `.my-table.jsx-123 td.jsx-123` and silently stops matching once the table moves onto the component (the
 * /admin/access member table lost its two-line user cell this way). Classes passed to Table or TableRow must be
 * styled from a stylesheet or through `:global(...)`.
 */
import { join } from "node:path";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { FRONTEND, tsxFiles } from "@/styles/css-contract";

const IMPORTS_TABLE = /from "@\/components\/ui\/table"/;
const COMPONENT_CLASS = /<(?:Table|TableRow)\b[^>]*?\bclassName="([^"]+)"/g;
const STYLE_JSX = /<style jsx>\{`([\s\S]*?)`\}<\/style>/g;

function scopedUses(file: string): string[] {
  const source = readFileSync(file, "utf8");
  if (!IMPORTS_TABLE.test(source)) return [];
  const classes = new Set([...source.matchAll(COMPONENT_CLASS)].flatMap((m) => m[1].split(/\s+/).filter(Boolean)));
  const css = [...source.matchAll(STYLE_JSX)].map((m) => m[1].replace(/:global\([^)]*\)/g, "")).join("\n");
  return [...classes].filter((name) => new RegExp(`\\.${name.replace(/[-]/g, "\\-")}(?![\\w-])`).test(css));
}

describe("classes on the shared Table are not styled through the page's style scope", () => {
  it("every Table or TableRow class in a styled-jsx block is wrapped in :global()", () => {
    const offenders = ["app", "components"]
      .flatMap((dir) => tsxFiles(join(FRONTEND, dir)))
      .flatMap((file) => scopedUses(file).map((name) => `${file.slice(FRONTEND.length + 1)}: .${name}`));
    expect(offenders).toEqual([]);
  });
});
