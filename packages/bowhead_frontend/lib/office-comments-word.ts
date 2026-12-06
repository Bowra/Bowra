/**
 * Where Word comments can go on the rendered pages (docs/sprints/office-comments-2026-12-04/tech-design.md §11.2,
 * decision D8). The paragraphs of a version are found on its pages by their text (`locateParagraphs`); a paragraph is
 * one box per page it is drawn on, and a table is one box, the union of its cells. A click lands on the smallest
 * box under it. A text selection names a phrase when it touches exactly one paragraph and its text occurs in that
 * paragraph; otherwise the comment falls back to the paragraph, where the person picks the phrase from its text.
 *
 * All positions are PDF points with a top-left origin, page by page (0-based), as `LocatedLine` gives them.
 */

import type { LocatedLine } from "./document-locate";
import { flatText, MAX_QUOTE_CHARS, type DocumentAnchors } from "./office-comments";

export type WordParagraph = DocumentAnchors["paragraphs"][number];
export type PointRect = { left: number; top: number; width: number; height: number };

export type WordBox = {
  /** The paragraph's key, or the table's key for a table. */
  key: string;
  kind: "paragraph" | "table";
  page: number;
  rect: PointRect;
  /** The paragraph (for a table, its first cell with text): what the box is named by. */
  paragraph: WordParagraph;
};

function union(lines: ReadonlyArray<LocatedLine>): PointRect {
  const left = Math.min(...lines.map((line) => line.x0));
  const top = Math.min(...lines.map((line) => line.top));
  const right = Math.max(...lines.map((line) => line.x1));
  const bottom = Math.max(...lines.map((line) => line.bottom));
  return { left, top, width: right - left, height: bottom - top };
}

/** The boxes on each page (0-based), in reading order. Paragraphs not found on the pages have none. */
export function wordBoxes(paragraphs: ReadonlyArray<WordParagraph>, located: ReadonlyMap<string, ReadonlyArray<LocatedLine>>): Map<number, WordBox[]> {
  const pages = new Map<number, WordBox[]>();
  const add = (box: WordBox) => pages.set(box.page, [...(pages.get(box.page) ?? []), box]);
  const tables = new Map<string, { lines: LocatedLine[]; first: WordParagraph }>();
  for (const paragraph of paragraphs) {
    const lines = located.get(paragraph.key) ?? [];
    if (!lines.length) continue;
    if (paragraph.table) {
      const table = tables.get(paragraph.table.key) ?? { lines: [], first: paragraph };
      if (!table.first.text.trim() && paragraph.text.trim()) table.first = paragraph;
      table.lines.push(...lines);
      tables.set(paragraph.table.key, table);
      continue;
    }
    for (const page of new Set(lines.map((line) => line.page))) {
      add({ key: paragraph.key, kind: "paragraph", page, rect: union(lines.filter((line) => line.page === page)), paragraph });
    }
  }
  for (const [key, table] of tables) {
    for (const page of new Set(table.lines.map((line) => line.page))) {
      add({ key, kind: "table", page, rect: union(table.lines.filter((line) => line.page === page)), paragraph: table.first });
    }
  }
  for (const boxes of pages.values()) boxes.sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
  return pages;
}

const inside = (rect: PointRect, x: number, y: number, pad: number) =>
  x >= rect.left - pad && x <= rect.left + rect.width + pad && y >= rect.top - pad && y <= rect.top + rect.height + pad;

/** The box under a point of the page (the smallest when boxes overlap), or null for an empty part of the page. */
export function boxAt(boxes: ReadonlyArray<WordBox>, x: number, y: number, pad = 2): WordBox | null {
  const hits = boxes.filter((box) => inside(box.rect, x, y, pad));
  return hits.sort((a, b) => a.rect.width * a.rect.height - b.rect.width * b.rect.height)[0] ?? null;
}

const overlaps = (a: PointRect, b: PointRect) =>
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

/** The paragraphs (table cells included) whose drawn lines a selection's rectangles touch on this page. */
export function paragraphsUnder(
  rects: ReadonlyArray<PointRect>,
  page: number,
  located: ReadonlyMap<string, ReadonlyArray<LocatedLine>>,
): string[] {
  const keys: string[] = [];
  for (const [key, lines] of located) {
    const here = lines.filter((line) => line.page === page);
    if (here.some((line) => rects.some((rect) => overlaps(rect, { left: line.x0, top: line.top, width: line.x1 - line.x0, height: line.bottom - line.top })))) {
      keys.push(key);
    }
  }
  return keys;
}

/** A selection as a phrase: whitespace collapsed, at most the wire's length, and present in the paragraph. */
export function phraseIn(selected: string, paragraphText: string): string | null {
  const phrase = selected.replace(/\s+/gu, " ").trim();
  if (!phrase || phrase.length > MAX_QUOTE_CHARS) return null;
  return flatText(paragraphText).includes(flatText(phrase)) ? phrase : null;
}

export type SelectionTarget =
  | { kind: "quote"; key: string; quote: string }
  /** D8: the phrase could not be matched; the comment goes to the paragraph, where the phrase is picked. */
  | { kind: "paragraph"; key: string };

/** What a text selection on a page comments on, or null when it touches no paragraph. */
export function selectionTarget(
  selected: string,
  touched: ReadonlyArray<string>,
  paragraphs: ReadonlyArray<WordParagraph>,
): SelectionTarget | null {
  if (!touched.length) return null;
  const byKey = new Map(paragraphs.map((paragraph) => [paragraph.key, paragraph]));
  const first = touched.map((key) => byKey.get(key)).find(Boolean);
  if (!first) return null;
  if (touched.length === 1) {
    const quote = phraseIn(selected, first.text);
    if (quote) return { kind: "quote", key: first.key, quote };
  }
  return { kind: "paragraph", key: first.key };
}
