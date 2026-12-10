/**
 * Number columns of tables in report text get `is-num` on their cells, so text reads left-aligned and figures
 * right-aligned, the same rule as Markdown tables in answers (`lib/table-numeric-columns.ts`).
 *
 * A view-only node decoration: the document and its saved Markdown stay unchanged, so it applies while reading and
 * while editing. Header rows (`tableHeader` cells) are not judged but follow their column; a table with merged cells
 * is left as written.
 */

import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { numericColumns } from "@/lib/table-numeric-columns";

export const NumericTableColumnsPluginKey = new PluginKey("numericTableColumns");

/** Node decorations marking the number columns of every table in `doc`. */
export function numericTableColumnDecorations(doc: PMNode): Decoration[] {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "table") return !node.isTextblock;
    const rows: { cells: { node: PMNode; pos: number }[]; header: boolean }[] = [];
    let merged = false;
    node.forEach((row, rowOffset) => {
      const cells: { node: PMNode; pos: number }[] = [];
      row.forEach((cell, cellOffset) => {
        if (Number(cell.attrs.colspan ?? 1) > 1 || Number(cell.attrs.rowspan ?? 1) > 1) merged = true;
        cells.push({ node: cell, pos: pos + 1 + rowOffset + 1 + cellOffset });
      });
      rows.push({ cells, header: cells.length > 0 && cells.every((cell) => cell.node.type.name === "tableHeader") });
    });
    if (merged) return false;
    const numeric = numericColumns(rows.filter((row) => !row.header).map(({ cells }) => cells.map((cell) => cell.node.textContent)));
    for (const { cells } of rows) {
      cells.forEach((cell, column) => {
        if (numeric[column]) decorations.push(Decoration.node(cell.pos, cell.pos + cell.node.nodeSize, { class: "is-num" }));
      });
    }
    return false;
  });
  return decorations;
}

export const NumericTableColumnsExtension = Extension.create({
  name: "numericTableColumns",

  addProseMirrorPlugins() {
    // Rescan only when the document changes, not on selection-only transactions (as figure-caption.ts).
    let cacheDoc: PMNode | null = null;
    let cacheSet = DecorationSet.empty;
    return [
      new Plugin({
        key: NumericTableColumnsPluginKey,
        props: {
          decorations(state) {
            if (state.doc === cacheDoc) return cacheSet;
            cacheDoc = state.doc;
            cacheSet = DecorationSet.create(state.doc, numericTableColumnDecorations(state.doc));
            return cacheSet;
          },
        },
      }),
    ];
  },
});
