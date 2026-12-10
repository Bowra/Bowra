import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";

import { Markdown } from "./md";

const columnClasses = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("tr")).map((row) => Array.from(row.querySelectorAll("th, td")).map((cell) => cell.classList.contains("is-num")));

describe("Markdown tables align numbers right", () => {
  it("marks number columns on header and body cells and leaves text and label columns as text", () => {
    const { container } = render(
      <Markdown
        markdown={[
          "| 品牌 | 营业额（元） | 同比 | 说明 |",
          "| --- | --- | --- | --- |",
          "| 周大福 | 628,631,228.89 | -0.91% [1] | 核心品牌 |",
          "| 六福珠宝 | 226,366,480.73 | — | 第二梯队 |",
        ].join("\n")}
      />,
    );
    expect(columnClasses(container)).toEqual([
      [false, true, true, false],
      [false, true, true, false],
      [false, true, true, false],
    ]);
  });

  it("keeps an alignment the author wrote", () => {
    const { container } = render(<Markdown markdown={["| 品牌 | 金额 | 占比 |", "| --- | :--- | ---: |", "| 甲 | 12,345.67 | 25.00% |"].join("\n")} />);
    expect(columnClasses(container)[1]).toEqual([false, false, false]);
    const cells = container.querySelectorAll<HTMLElement>("td");
    expect([cells[1]!.style.textAlign, cells[2]!.style.textAlign]).toEqual(["left", "right"]);
  });
});
