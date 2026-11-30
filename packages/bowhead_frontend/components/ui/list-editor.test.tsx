/**
 * ListEditor (config-form tech design §5.3, rules R1–R5): header once, one open row at a time with its 编辑 button
 * carrying aria-expanded / aria-controls, a row note that stays visible while the row is closed, groups with counts.
 */
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import { ListEditor, type ListEditorRow } from "./list-editor";

afterEach(() => {
  cleanup();
});

const ROWS: ListEditorRow[] = [
  { id: "a", name: "qwen-plus", cells: { model: "qwen-plus", caps: "对话" }, group: "预设" },
  { id: "b", name: "qwen-flash", cells: { model: "qwen-flash", caps: "对话" }, group: "预设", note: "工具调用验证失败" },
  { id: "c", name: "ocr", cells: { model: "ocr", caps: "视觉理解" }, group: "手动" },
];

function Harness({ rows = ROWS, grouped = false }: { rows?: ListEditorRow[]; grouped?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ListEditor
      label="模型目录"
      columns={[
        { key: "model", header: "模型" },
        { key: "caps", header: "能力" },
      ]}
      rows={grouped ? rows : rows.map(({ group: _group, ...row }) => row)}
      openId={open}
      onOpenChange={setOpen}
      renderDetail={(id) => <label>模型 ID<input defaultValue={id} /></label>}
      editLabel="编辑"
      closeLabel="收起"
      groupTitle={(group, count) => `${group} · ${count}`}
      empty="还没有模型"
    />
  );
}

describe("ListEditor", () => {
  it("writes the column headers once and names each row's edit button", () => {
    render(<Harness />);
    const table = screen.getByRole("table", { name: "模型目录" });
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["模型", "能力", "编辑"]);
    expect(within(table).getAllByText("模型")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "编辑 qwen-plus" }).getAttribute("aria-expanded")).toBe("false");
  });

  it("opens one row at a time under it, and keeps a row's note visible while it is closed", () => {
    render(<Harness />);
    expect(screen.getByText("工具调用验证失败")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();

    const first = screen.getByRole("button", { name: "编辑 qwen-plus" });
    fireEvent.click(first);
    const close = screen.getByRole("button", { name: "收起 qwen-plus" });
    expect(close.getAttribute("aria-expanded")).toBe("true");
    const detail = document.getElementById(close.getAttribute("aria-controls") ?? "");
    expect(detail && within(detail).getByRole("textbox", { name: "模型 ID" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "编辑 ocr" }));
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "编辑 qwen-plus" }).getAttribute("aria-expanded")).toBe("false");
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("c");

    fireEvent.click(screen.getByRole("button", { name: "收起 ocr" }));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("工具调用验证失败")).toBeTruthy();
  });

  it("lists grouped rows under a title with their count", () => {
    render(<Harness grouped />);
    expect(screen.getByRole("columnheader", { name: "预设 · 2" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "手动 · 1" })).toBeTruthy();
  });

  it("shows the empty line instead of an empty table", () => {
    render(<Harness rows={[]} />);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText("还没有模型")).toBeTruthy();
  });
});
