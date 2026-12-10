/**
 * Which columns of a written table hold numbers, so text reads left-aligned and figures right-aligned
 * (DESIGN.md "Data tables"). Used for Markdown tables in answers and previews (`lib/md.ts`) and for tables in report
 * text (`canvas-pm-adapter/extensions/table-numeric-columns.ts`).
 *
 * A cell holds a number when its text, without a trailing citation mark, is one number with an optional sign,
 * currency symbol, grouping, decimals and a short unit after it: `46,000.00`, `−17.24%`, `+0.38 pp`, `26.1 万元`,
 * `1,571.58 万元/店`, `+13.48% [1]`. Text with more than one number (`2026年11月`, `2026-Q1`) or words before the
 * number reads as text.
 */

/** Citation marks a writer puts after a value: `[1]`, `[1][3]`, `[cite:2]`. */
const CITATION_TAIL = /(?:\s*\[(?:\d{1,3}|cite:[^\]]*)\])+$/;
/** Dashes and N/A that stand for a missing value; they neither make nor break a number column. */
const MISSING = /^(?:[-–—−]+|n\/?a)$/i;
/** One number, then an optional unit of up to four non-digit characters with an optional `/per` part. */
const NUMBER_CELL = /^[+\-−±]?[¥￥$€£]?[+\-−]?(?:\d{1,3}(?:[,，]\d{3})+|\d+)(?:\.\d+)?(?:[  ]?[^\d\s/]{1,4}(?:\/[^\d\s/]{1,3})?)?$/u;

/** True for a number, false for text, null for an empty or missing-value cell. */
export function numberCell(text: string): boolean | null {
  const value = text.replace(CITATION_TAIL, "").trim();
  if (!value || MISSING.test(value)) return null;
  return NUMBER_CELL.test(value);
}

/**
 * For each column of the body rows (header rows excluded), whether it holds numbers: at least one filled cell and every
 * filled cell a number. The first column holds the row labels and always reads as text.
 */
export function numericColumns(bodyRows: readonly (readonly string[])[]): boolean[] {
  const width = bodyRows.reduce((most, row) => Math.max(most, row.length), 0);
  const columns: boolean[] = [];
  for (let column = 0; column < width; column += 1) {
    let filled = false;
    let numeric = column > 0;
    for (const row of bodyRows) {
      if (!numeric) break;
      const cell = numberCell(row[column] ?? "");
      if (cell === null) continue;
      if (!cell) numeric = false;
      filled = true;
    }
    columns.push(numeric && filled);
  }
  return columns;
}
