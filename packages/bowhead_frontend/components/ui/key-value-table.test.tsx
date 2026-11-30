/**
 * KeyValueTable (config-form tech design §5.3): name/value columns once, rows added and removed in place, the same
 * pairs as JSON on request, and the rows view held back while the JSON cannot become rows.
 */
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import { Field } from "./field";
import { KeyValueTable, type KeyValueRow, type KeyValueView } from "./key-value-table";

afterEach(() => {
  cleanup();
});

const LABELS = {
  name: "名称",
  value: "值",
  nameRow: (index: number) => `第 ${index} 行名称`,
  valueRow: (index: number) => `第 ${index} 行值`,
  removeRow: (index: number) => `删除第 ${index} 行`,
  remove: "删除",
  add: "添加一行",
  view: "编辑方式",
  fields: "逐行填写",
  json: "JSON",
};

function Harness({ initial, jsonText = "{}", unavailable = false }: { initial: KeyValueRow[]; jsonText?: string; unavailable?: boolean }) {
  const [rows, setRows] = useState(initial);
  const [view, setView] = useState<KeyValueView>("fields");
  return (
    <Field id="headers" label="普通 Header">
      <KeyValueTable
        idPrefix="headers"
        label="普通 Header"
        labels={LABELS}
        rows={rows}
        onRowsChange={setRows}
        view={view}
        onViewChange={setView}
        json={jsonText}
        onJsonChange={() => {}}
        fieldsUnavailable={unavailable}
      />
    </Field>
  );
}

describe("KeyValueTable", () => {
  it("writes 名称 / 值 once and gives every row input its own id and name", () => {
    render(<Harness initial={[{ key: "X-Team", value: "a" }, { key: "X-Env", value: "prod" }]} />);
    const table = screen.getByRole("table", { name: "普通 Header" });
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["名称", "值", "删除"]);
    const names = [screen.getByLabelText("第 1 行名称"), screen.getByLabelText("第 2 行名称")] as HTMLInputElement[];
    expect(new Set(names.map((input) => input.id)).size).toBe(2);
    expect(names[1].value).toBe("X-Env");
  });

  it("adds and removes rows in place", () => {
    render(<Harness initial={[{ key: "X-Team", value: "a" }]} />);
    fireEvent.click(screen.getByRole("button", { name: "添加一行" }));
    fireEvent.change(screen.getByLabelText("第 2 行名称"), { target: { value: "X-Env" } });
    fireEvent.click(screen.getByRole("button", { name: "删除第 1 行" }));
    expect((screen.getByLabelText("第 1 行名称") as HTMLInputElement).value).toBe("X-Env");
    expect(screen.queryByLabelText("第 2 行名称")).toBeNull();
  });

  it("shows the JSON in the Field's textarea, and holds the rows view back while it cannot become rows", () => {
    render(<Harness initial={[]} jsonText='{"X-Team":"a"}' unavailable />);
    expect(screen.queryByRole("table")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "JSON" }));
    expect((screen.getByLabelText("普通 Header") as HTMLTextAreaElement).value).toBe('{"X-Team":"a"}');
    expect(screen.getByRole("radio", { name: "逐行填写" }).hasAttribute("disabled")).toBe(true);
  });
});
