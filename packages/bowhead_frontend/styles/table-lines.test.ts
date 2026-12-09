// @vitest-environment node
/**
 * One table line: every rule a table draws (frame, header rule, row rules, vertical rules) is
 * `var(--hairline) solid var(--c-separator)`, and headers sit on the table surface instead of a `--c-surface-2` band.
 * `--c-line` / `--c-line-2` are control-border tokens. jsdom does not cascade, so the winning rules are pinned from
 * source; chart tables keep their team chart-style colours inline on the cells (only the chat surface's stylesheet
 * lines are listed), and the docx preview (document fidelity) and the Google sheet snapshot keep their own lines.
 */
import { describe, expect, it } from "vitest";

import { decls, parseRules, PREFIX, read, splitSelectors, stripComments } from "./css-contract";

const LINE = "var(--hairline) solid var(--c-separator)";
const BORDER = /^border(-(top|right|bottom|left))?$/;

const TABLES: ReadonlyArray<[name: string, file: string, selector: RegExp]> = [
  ["report narrative tables", "app/globals.css", /^\.(ProseMirror|v2-body) table:not\(\.v2-chart-table-el\)/],
  ["report narrative tables (report sheet)", "styles/report-canvas.css", /\[data-section-kind="narrative"\].* (th|td)$/],
  ["report narrative tables (content sheet)", "styles/ui-refresh-content.css", /\[data-section-kind="narrative"\].* :is\(th, td\)$/],
  ["chat tool-result tables", "app/globals.css", /^\.tbl (th|td)$/],
  ["chat data tables", "styles/ui-refresh-content.css", /^\.v2-chart-table\[data-table-surface="chat"\] .*(frame|th|td|footer)$/],
  ["sheet and CSV preview", "app/globals.css", /^\.artifact-(viewer-rows |table-scroll$)/],
  ["Files Run tab hint", "app/globals.css", /^\.f-hint$/],
  ["chat source card rows", "app/globals.css", /^\.bh-chat-source-card-rows (th|td)/],
  ["Markdown answer tables", "app/globals.css", /^\.v2-md (th|td)$/],
  ["matrix run cost table", "components/knowledge/matrix/matrix.css", /^\.mx-(breakdown|brow|costtable)/],
  ["help and release-note tables", "components/help/help-center-page.module.css", /^\.(tableScroll$|article (th|td))/],
  ["Feishu linkage table (module)", "components/settings/integration-pages.module.css", /^\.linkageTable/],
  ["Feishu linkage table (hooks)", "styles/ui-refresh-pages-settings.css", /\.ui-integ-linkage-table/],
  ["team operations table", "components/settings/team-operations.module.css", /^\.table (th|td)$/],
  ["presentation inspector grid", "components/canvas/presentation-edit/presentation-editor.module.css", /^\.grid(Frame)?( |$)/],
  ["Skills description tables", "components/skill-drawer.module.css", /\.markdown (th|td)$/],
];

function tableRules(file: string, selector: RegExp) {
  return parseRules(stripComments(read(file)))
    .map((rule) => ({
      selectors: splitSelectors(rule.selector).map((s) => (s.startsWith(`${PREFIX} `) ? s.slice(PREFIX.length + 1) : s)),
      declarations: decls(rule.body),
    }))
    .filter((rule) => rule.selectors.some((s) => selector.test(s)));
}

describe("one table line", () => {
  it.each(TABLES)("%s: every border is the one line and headers have no --c-surface-2 band", (_name, file, selector) => {
    const rules = tableRules(file, selector);
    const borders = rules.flatMap((rule) =>
      Object.entries(rule.declarations).filter(([prop]) => BORDER.test(prop)).map(([prop, value]) => `${rule.selectors.join(", ")} → ${prop}: ${value}`),
    );
    expect(borders.some((line) => line.endsWith(LINE)), "draws at least one rule").toBe(true);
    expect(borders.filter((line) => !/: (var\(--hairline\) solid var\(--c-separator\)|0|none)$/.test(line))).toEqual([]);
    const headerFills = rules
      .filter((rule) => rule.selectors.some((s) => /\bth\b/.test(s)))
      .map((rule) => rule.declarations.background ?? "")
      .filter((value) => value.includes("--c-surface-2"));
    expect(headerFills).toEqual([]);
  });

  it("the report narrative grid has no zebra fill", () => {
    const zebra = tableRules("app/globals.css", /^\.(ProseMirror|v2-body) table:not\(\.v2-chart-table-el\) tr:nth-child/);
    expect(zebra).toEqual([]);
  });
});

describe("shared Table variants (styles/ui-refresh.css)", () => {
  const rule = (selector: string) => tableRules("styles/ui-refresh.css", new RegExp(`^${selector.replace(/[.()+:]/g, "\\$&")}$`))[0]?.declarations;

  it("grid draws vertical rules in the one line", () => {
    expect(rule(".ui-table.ui-table--grid :is(th, td) + :is(th, td)")).toEqual({ "border-left": LINE });
  });

  it("fixed fills the width with fixed column layout", () => {
    expect(rule(".ui-table.ui-table--fixed")).toEqual({ width: "100%", "table-layout": "fixed" });
  });

  it("header cells in the body (group rows) draw the one line above them, like data cells", () => {
    expect(rule(".ui-table.ui-table tbody th")).toEqual({ "border-top": LINE });
  });

  it("openable rows show the pointer", () => {
    expect(rule(".ui-table.ui-table tbody tr.ui-table-row--openable")).toEqual({ cursor: "pointer" });
  });
});
