import { Editor } from "@tiptap/core";
import { Table } from "@tiptap/extension-table";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import TableRow from "@tiptap/extension-table-row";
import { afterEach, describe, expect, it } from "vitest";

import StarterKit from "../starter-kit";
import { markdownToPMNodes } from "../markdown-pm";
import { NumericTableColumnsExtension } from "./table-numeric-columns";

let editor: Editor | null = null;
afterEach(() => { editor?.destroy(); editor = null; });

function reportTable(markdown: string, editable: boolean): HTMLElement {
  editor = new Editor({
    extensions: [StarterKit, Table.configure({ resizable: false }), TableRow, TableCell, TableHeader, NumericTableColumnsExtension],
    content: { type: "doc", content: markdownToPMNodes(markdown) } as never,
    editable,
  });
  return editor.view.dom as HTMLElement;
}

const TABLE = [
  "| 品牌 | 营业额（元） | 同比 | 说明 |",
  "| --- | --- | --- | --- |",
  "| 周大福 | 628,631,228.89 | -0.91% | 核心品牌 |",
  "| 六福珠宝 | 226,366,480.73 | -0.75% | 第二梯队 |",
].join("\n");

describe("tables in report text", () => {
  it.each([false, true])("mark number columns while reading and editing (editable: %s) without changing the document", (editable) => {
    const dom = reportTable(TABLE, editable);
    const before = JSON.stringify(editor!.getJSON());
    const rows = Array.from(dom.querySelectorAll("tr")).map((row) => Array.from(row.querySelectorAll("th, td")).map((cell) => cell.classList.contains("is-num")));
    expect(rows).toEqual([
      [false, true, true, false],
      [false, true, true, false],
      [false, true, true, false],
    ]);
    expect(JSON.stringify(editor!.getJSON())).toBe(before);
  });

  it("follows an edit that turns a number column into text", () => {
    const dom = reportTable(TABLE, true);
    let target = -1;
    editor!.state.doc.descendants((node, pos) => {
      if (target < 0 && node.isText && node.text === "-0.75%") target = pos;
    });
    editor!.commands.insertContentAt({ from: target, to: target + "-0.75%".length }, "持平");
    const third = Array.from(dom.querySelectorAll("tr")).map((row) => row.querySelectorAll("th, td")[2]!.classList.contains("is-num"));
    expect(third).toEqual([false, false, false]);
  });
});
