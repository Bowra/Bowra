/**
 * SearchField: the accessible name is always `label`; `placeholder` only changes the visible hint; disabled, maxLength
 * and name reach the input; committed input-method text is reported once composition ends.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SearchField } from "./search-field";

describe("SearchField", () => {
  it("uses the label as both name and hint by default", () => {
    render(<SearchField label="搜索报告" value="" onChange={() => {}} />);
    const input = screen.getByRole("searchbox", { name: "搜索报告" });
    expect(input.getAttribute("placeholder")).toBe("搜索报告");
    expect(input.getAttribute("autocomplete")).toBe("off");
  });

  it("keeps the label as the name when the hint differs", () => {
    render(<SearchField label="搜索智能体" placeholder="按名称、用途或来源搜索…" value="" onChange={() => {}} />);
    const input = screen.getByRole("searchbox", { name: "搜索智能体" });
    expect(input.getAttribute("placeholder")).toBe("按名称、用途或来源搜索…");
  });

  it("passes disabled, maxLength, name, id and aria-describedby to the input", () => {
    render(
      <SearchField label="搜索方法" value="" onChange={() => {}} disabled maxLength={120} name="method-search" id="method-search" aria-describedby="method-hint" />,
    );
    const input = screen.getByRole("searchbox", { name: "搜索方法" }) as HTMLInputElement;
    expect(input.disabled).toBe(true);
    expect(input.maxLength).toBe(120);
    expect(input.name).toBe("method-search");
    expect(input.id).toBe("method-search");
    expect(input.getAttribute("aria-describedby")).toBe("method-hint");
  });

  it("reports every change and the committed text at the end of composition", () => {
    const onChange = vi.fn();
    const onCompositionEnd = vi.fn();
    // Controlled by the caller: the field shows the value the caller passes back.
    render(<SearchField label="搜索" value="知识" onChange={onChange} onCompositionEnd={onCompositionEnd} />);
    const input = screen.getByRole("searchbox", { name: "搜索" });
    fireEvent.change(input, { target: { value: "知识库" } });
    expect(onChange).toHaveBeenCalledWith("知识库");
    fireEvent.compositionEnd(input);
    expect(onCompositionEnd).toHaveBeenCalledWith("知识");
  });
});
