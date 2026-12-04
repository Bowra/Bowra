/**
 * FilterChip / FilterChipGroup (controls standard canvas 筛选与身份 · 筛选 chip): a toggle that applies on press with a
 * fixed label, a single-choice row that is one radio group, and a multiple-choice row with a maximum and a visible reason.
 */
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { Search } from "@/components/icons";

import { FilterChip, FilterChipGroup } from "./filter-chip";

afterEach(cleanup);

/** The text an element's aria-describedby points at. */
function description(element: HTMLElement): string {
  return (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
}

function Toggle({ initial = false, ...rest }: { initial?: boolean; check?: boolean; count?: number; busy?: boolean; disabled?: boolean; disabledReason?: string }) {
  const [pressed, setPressed] = useState(initial);
  return (
    <FilterChip pressed={pressed} onPressedChange={setPressed} {...rest}>
      只看已启用
    </FilterChip>
  );
}

const chip = () => screen.getByRole("button", { name: /只看已启用/ });

describe("FilterChip", () => {
  it("toggles aria-pressed on each press and keeps its label", () => {
    render(<Toggle check count={12} />);
    expect(chip().getAttribute("aria-pressed")).toBe("false");
    expect(chip().className).toBe("ui-filter-chip ui-filter-chip--check");
    expect(chip().querySelector(".ui-filter-chip__check svg")).toBeNull();
    expect(chip().querySelector(".ui-filter-chip__count")?.textContent).toBe("12");
    fireEvent.click(chip());
    expect(chip().getAttribute("aria-pressed")).toBe("true");
    expect(chip().querySelector(".ui-filter-chip__check svg")).not.toBeNull();
    expect(chip().textContent).toContain("只看已启用");
    fireEvent.click(chip());
    expect(chip().getAttribute("aria-pressed")).toBe("false");
  });

  it("stays focusable but ignores presses while disabled (with its reason) or refreshing", () => {
    const onPressedChange = vi.fn();
    const { rerender } = render(
      <FilterChip pressed={false} onPressedChange={onPressedChange} disabled disabledReason="没有可筛选的 Skill">
        只看已启用
      </FilterChip>,
    );
    expect(chip().getAttribute("aria-disabled")).toBe("true");
    expect(chip().hasAttribute("disabled")).toBe(false);
    expect(description(chip())).toBe("没有可筛选的 Skill");
    fireEvent.click(chip());
    rerender(
      <FilterChip pressed={false} onPressedChange={onPressedChange} busy>
        只看已启用
      </FilterChip>,
    );
    expect(chip().getAttribute("aria-busy")).toBe("true");
    expect(chip().querySelector(".ui-filter-chip__spinner")).not.toBeNull();
    fireEvent.click(chip());
    expect(onPressedChange).not.toHaveBeenCalled();
  });

  it("draws a leading icon hidden from assistive technology, which the check box and the spinner replace", () => {
    const { rerender } = render(
      <FilterChip pressed={false} onPressedChange={() => undefined} icon={<Search />}>
        只看已启用
      </FilterChip>,
    );
    const icon = chip().querySelector(".ui-filter-chip__icon");
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
    expect(icon?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(icon?.nextElementSibling?.className).toBe("ui-filter-chip__label");
    expect(chip().textContent).toBe("只看已启用");
    rerender(
      <FilterChip pressed onPressedChange={() => undefined} icon={<Search />} check>
        只看已启用
      </FilterChip>,
    );
    expect(chip().querySelector(".ui-filter-chip__icon")).toBeNull();
    expect(chip().querySelector(".ui-filter-chip__check svg")).not.toBeNull();
    rerender(
      <FilterChip pressed={false} onPressedChange={() => undefined} icon={<Search />} busy>
        只看已启用
      </FilterChip>,
    );
    expect(chip().querySelector(".ui-filter-chip__icon")).toBeNull();
    expect(chip().querySelector(".ui-filter-chip__spinner")).not.toBeNull();
  });
});

function Single({ onChange }: { onChange?: (value: string) => void }) {
  const [value, setValue] = useState("all");
  return (
    <FilterChipGroup
      mode="single"
      aria-label="技能分类"
      value={value}
      onValueChange={(next) => {
        onChange?.(next);
        setValue(next);
      }}
      options={[
        { value: "all", label: "全部" },
        { value: "analysis", label: "分析方法", count: 4 },
        { value: "locked", label: "平台", disabled: true },
        { value: "mine", label: "我的" },
      ]}
    />
  );
}

const radio = (name: string | RegExp) => screen.getByRole("radio", { name });

describe("FilterChipGroup single", () => {
  it("is one named radio group with a single Tab stop", () => {
    render(<Single />);
    expect(screen.getByRole("radiogroup", { name: "技能分类" }).className).toBe("ui-filter-chip-group");
    expect(radio("全部").getAttribute("aria-checked")).toBe("true");
    expect(radio("全部").tabIndex).toBe(0);
    expect(radio(/分析方法/).tabIndex).toBe(-1);
    expect(radio(/分析方法/).className).toBe("ui-filter-chip");
  });

  it("selects on click and with arrows, skipping an unavailable option", () => {
    const onChange = vi.fn();
    render(<Single onChange={onChange} />);
    fireEvent.click(radio("我的"));
    expect(radio("我的").getAttribute("aria-checked")).toBe("true");
    fireEvent.click(radio("平台"));
    expect(radio("平台").getAttribute("aria-checked")).toBe("false");
    radio("全部").focus();
    fireEvent.click(radio("全部"));
    fireEvent.keyDown(radio("全部"), { key: "ArrowRight" });
    expect(radio(/分析方法/).getAttribute("aria-checked")).toBe("true");
    fireEvent.keyDown(radio(/分析方法/), { key: "ArrowRight" });
    expect(document.activeElement).toBe(radio("我的"));
    expect(onChange.mock.calls.map((call) => call[0])).toEqual(["mine", "all", "analysis", "mine"]);
  });
});

function Multiple() {
  const [value, setValue] = useState<string[]>(["a"]);
  return (
    <FilterChipGroup
      mode="multiple"
      aria-label="行业"
      value={value}
      onValueChange={setValue}
      max={2}
      maxReason="最多选 2 个，先取消一个再选"
      options={[
        { value: "a", label: "零售" },
        { value: "b", label: "制造" },
        { value: "c", label: "金融" },
      ]}
    />
  );
}

describe("FilterChipGroup multiple", () => {
  it("toggles each chip and, at the maximum, blocks the rest with the visible reason", () => {
    render(<Multiple />);
    const button = (name: string) => screen.getByRole("button", { name });
    expect(screen.getByRole("group", { name: "行业" })).toBeTruthy();
    expect(button("零售").getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText("最多选 2 个，先取消一个再选")).toBeNull();
    fireEvent.click(button("制造"));
    expect(button("制造").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("最多选 2 个，先取消一个再选")).toBeTruthy();
    expect(button("金融").getAttribute("aria-disabled")).toBe("true");
    expect(description(button("金融"))).toBe("最多选 2 个，先取消一个再选");
    expect(button("零售").hasAttribute("aria-disabled")).toBe(false);
    fireEvent.click(button("金融"));
    expect(button("金融").getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button("零售"));
    expect(button("零售").getAttribute("aria-pressed")).toBe("false");
    expect(button("金融").hasAttribute("aria-disabled")).toBe(false);
    expect(screen.queryByText("最多选 2 个，先取消一个再选")).toBeNull();
  });
});
