/**
 * Pagination (controls standard canvas 列表 · 分页): a named navigation, numbered pages with gaps and aria-current,
 * steps and cursor modes, unavailable steps that hand focus over, loading that keeps focus, and no bar for one page.
 */
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";

import { Pagination, pageWindow } from "./pagination";

afterEach(cleanup);

describe("pageWindow", () => {
  it("lists every page when there are few, else the ends, the current page's neighbours and gaps", () => {
    expect(pageWindow(3, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(pageWindow(1, 10)).toEqual([1, 2, "gap", 10]);
    expect(pageWindow(5, 10)).toEqual([1, "gap", 4, 5, 6, "gap", 10]);
    expect(pageWindow(10, 10)).toEqual([1, "gap", 9, 10]);
    expect(pageWindow(5, 10, 0)).toEqual([1, "gap", 5, "gap", 10]);
    expect(pageWindow(1, 0)).toEqual([1]);
  });
});

function Numbered({ initial = 3, loading = false, onChange }: { initial?: number; loading?: boolean; onChange?: (page: number) => void }) {
  const [page, setPage] = useState(initial);
  return (
    <Pagination
      page={page}
      pageCount={10}
      range={{ start: (page - 1) * 25 + 1, end: page * 25, total: 236 }}
      loading={loading}
      label="文件列表分页"
      onPageChange={(next) => {
        onChange?.(next);
        setPage(next);
      }}
    />
  );
}

describe("Pagination numbered", () => {
  it("is a named navigation with the range, numbered buttons and the current page marked", () => {
    renderIntl(<Numbered />);
    const nav = screen.getByRole("navigation", { name: "文件列表分页" });
    expect(nav.querySelector(".ui-pagination__range")?.textContent).toBe("显示 51–75 / 共 236 条");
    expect(screen.getByRole("button", { name: "第 3 页" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: "第 2 页" }).hasAttribute("aria-current")).toBe(false);
    expect(nav.querySelectorAll(".ui-pagination__gap")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "上一页" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "下一页" })).toBeTruthy();
  });

  it("moves with numbers and steps, and the current page does nothing", () => {
    const onChange = vi.fn();
    renderIntl(<Numbered onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "第 3 页" }));
    fireEvent.click(screen.getByRole("button", { name: "第 4 页" }));
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    fireEvent.click(screen.getByRole("button", { name: "上一页" }));
    expect(onChange.mock.calls.map((call) => call[0])).toEqual([4, 5, 4]);
  });

  it("hands focus to the other step at the last page", () => {
    renderIntl(<Numbered initial={9} />);
    const next = screen.getByRole("button", { name: "下一页" });
    next.focus();
    fireEvent.click(next);
    expect(next.getAttribute("aria-disabled")).toBe("true");
    expect(next.dataset.unavailable).toBe("true");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "上一页" }));
    fireEvent.click(next);
    expect(screen.getByRole("button", { name: "第 10 页" }).getAttribute("aria-current")).toBe("page");
  });

  it("keeps the buttons focusable but inert while loading and hides the range", () => {
    const onChange = vi.fn();
    renderIntl(<Numbered loading onChange={onChange} />);
    const nav = screen.getByRole("navigation");
    expect(nav.getAttribute("aria-busy")).toBe("true");
    expect(nav.querySelector(".ui-pagination__range")).toBeNull();
    const next = screen.getByRole("button", { name: "下一页" });
    expect(next.getAttribute("aria-disabled")).toBe("true");
    expect(next.hasAttribute("disabled")).toBe(false);
    expect(next.hasAttribute("data-unavailable")).toBe(false);
    fireEvent.click(next);
    fireEvent.click(screen.getByRole("button", { name: "第 4 页" }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("Pagination steps and cursor", () => {
  it("says the page out of the total between the steps and hides itself for one page", () => {
    renderIntl(<Pagination mode="steps" page={2} pageCount={5} onPageChange={() => undefined} />);
    expect(screen.getByRole("navigation", { name: "分页" }).querySelector(".ui-pagination__status")?.textContent).toBe("第 2 / 5 页");
    expect(screen.queryByRole("button", { name: /第 \d 页/ })).toBeNull();
    cleanup();
    renderIntl(<Pagination mode="steps" page={1} pageCount={1} onPageChange={() => undefined} />);
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("follows the cursor callbacks and availability", () => {
    const onPrevious = vi.fn();
    const onNext = vi.fn();
    renderIntl(<Pagination mode="cursor" page={1} hasNext onPrevious={onPrevious} onNext={onNext} />);
    expect(screen.getByRole("navigation").querySelector(".ui-pagination__status")?.textContent).toBe("第 1 页");
    fireEvent.click(screen.getByRole("button", { name: "上一页" }));
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    expect(onPrevious).not.toHaveBeenCalled();
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("offers a labelled page size", () => {
    const onSize = vi.fn();
    renderIntl(<Pagination mode="steps" page={1} pageCount={3} onPageChange={() => undefined} pageSize={{ value: 25, options: [10, 25, 50], onChange: onSize }} />);
    fireEvent.change(screen.getByRole("combobox", { name: "每页显示" }), { target: { value: "50" } });
    expect(onSize).toHaveBeenCalledWith(50);
  });

  it("keeps the page-size select focused but inert while loading", () => {
    const onSize = vi.fn();
    renderIntl(
      <Pagination mode="steps" page={1} pageCount={3} loading onPageChange={() => undefined} pageSize={{ value: 25, options: [10, 25, 50], onChange: onSize }} />,
    );
    const select = screen.getByRole("combobox", { name: "每页显示" }) as HTMLSelectElement;
    expect(select.getAttribute("aria-disabled")).toBe("true");
    expect(select.disabled).toBe(false);
    select.focus();
    fireEvent.change(select, { target: { value: "50" } });
    expect(onSize).not.toHaveBeenCalled();
    expect(select.value).toBe("25");
    expect(document.activeElement).toBe(select);
  });

  it("stays while the total is above the smallest size, so a one-page list can go back to a smaller size", () => {
    const sizes = { value: 50, options: [10, 25, 50], onChange: () => undefined };
    renderIntl(<Pagination mode="steps" page={1} pageCount={1} range={{ start: 1, end: 30, total: 30 }} pageSize={sizes} onPageChange={() => undefined} />);
    expect(screen.getByRole("combobox", { name: "每页显示" })).toBeTruthy();
    cleanup();
    // At or below the smallest size no choice changes the pages: the bar goes.
    renderIntl(<Pagination mode="steps" page={1} pageCount={1} range={{ start: 1, end: 10, total: 10 }} pageSize={sizes} onPageChange={() => undefined} />);
    expect(screen.queryByRole("navigation")).toBeNull();
    cleanup();
    // Without a page-size select a single page has no bar, whatever the total.
    renderIntl(<Pagination mode="steps" page={1} pageCount={1} range={{ start: 1, end: 30, total: 30 }} onPageChange={() => undefined} />);
    expect(screen.queryByRole("navigation")).toBeNull();
  });
});

describe("Pagination range without a total", () => {
  it("says where the page starts and ends when the list does not know its total (cursor lists)", () => {
    renderIntl(<Pagination mode="cursor" page={2} hasPrevious hasNext range={{ start: 51, end: 100 }} onPrevious={() => undefined} onNext={() => undefined} />);
    const nav = screen.getByRole("navigation");
    expect(nav.querySelector(".ui-pagination__range")?.textContent).toBe("显示 51–100");
    expect(nav.querySelector(".ui-pagination__range-short")?.textContent).toBe("51–100");
    expect(nav.querySelectorAll(".ui-pagination__range .ui-pagination__num")).toHaveLength(1);
    expect(nav.querySelector(".ui-pagination__status")?.textContent).toBe("第 2 页");
  });

  it("reads the same in English", () => {
    renderIntl(
      <Pagination mode="cursor" page={2} hasPrevious range={{ start: 51, end: 73 }} onPrevious={() => undefined} />,
      { locale: "en-US" },
    );
    expect(screen.getByRole("navigation").querySelector(".ui-pagination__range")?.textContent).toBe("Showing 51–73");
  });
});
