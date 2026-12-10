// @vitest-environment node
import { describe, expect, it } from "vitest";

import { numberCell, numericColumns } from "./table-numeric-columns";

describe("numberCell", () => {
  // Cell forms seen in Markdown tables of answers and reports on the test environment (2026-12-09).
  it.each(["46,000.00", "+6,200.00", "−17.24%", "+0.38 pp", "26.1 万元", "1,571.58 万元/店", "40 家", "¥1,234", "$1.2B", "+13.48% [1]", "6.29亿元 [2][3]"])(
    "reads %s as a number",
    (text) => expect(numberCell(text)).toBe(true),
  );

  it.each(["2026年11月", "2026-Q1", "Q1", "约 6.8 万元", "6.8 万元（+12%）", "第1名", "1-2 周", "华东"])("reads %s as text", (text) => {
    expect(numberCell(text)).toBe(false);
  });

  it.each(["", "  ", "—", "-", "N/A"])("treats %j as an empty cell", (text) => expect(numberCell(text)).toBeNull());
});

describe("numericColumns", () => {
  it("marks columns whose filled cells are all numbers and keeps the row-label column as text", () => {
    const body = [
      ["周大福", "628,631,228.89", "-0.91%", "40", "核心品牌"],
      ["六福珠宝", "226,366,480.73", "—", "40", "第二梯队"],
      ["2025", "191,008,848.53", "-0.89%", "", "41 家"],
    ];
    expect(numericColumns(body)).toEqual([false, true, true, true, false]);
  });

  it("does not call an empty column numeric", () => {
    expect(numericColumns([["A", "—"], ["B", ""]])).toEqual([false, false]);
  });
});
