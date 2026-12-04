/**
 * Global Toast data layer: error Toasts persist until manually dismissed, so repeated identical errors must coalesce their counts,
 * with a maximum number of entries instead of accumulating indefinitely. Non-error Toast behavior is unchanged.
 */
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  MAX_ERROR_TOASTS,
  _clearAllToasts,
  dismissToast,
  toast,
  toastButtons,
  updateToast,
  useToasts,
  type ToastInput,
} from "./use-toast";

afterEach(() => {
  _clearAllToasts();
  vi.useRealTimers();
});

describe("error toasts", () => {
  it("merges an identical error that is still showing and counts it", () => {
    vi.useFakeTimers();
    const view = renderHook(() => useToasts());
    const ids = Array.from({ length: 12 }, () => toast({ kind: "error", text: "保存失败：网络错误" }));
    vi.advanceTimersByTime(10 * 60_000);
    view.rerender();

    expect(view.result.current).toHaveLength(1);
    expect(view.result.current[0]).toMatchObject({ kind: "error", text: "保存失败：网络错误", count: 12 });
    expect(new Set(ids).size).toBe(1);
  });

  it("starts over once the merged error has been dismissed", () => {
    const view = renderHook(() => useToasts());
    const first = toast({ kind: "error", text: "x" });
    toast({ kind: "error", text: "x" });
    dismissToast(first);
    toast({ kind: "error", text: "x" });
    view.rerender();

    expect(view.result.current).toHaveLength(1);
    expect(view.result.current[0]?.count).toBeUndefined();
  });

  it("keeps errors with different text or with their own callbacks apart", () => {
    const view = renderHook(() => useToasts());
    toast({ kind: "error", text: "a" });
    toast({ kind: "error", text: "b" });
    toast({ kind: "error", text: "b", action: { label: "重试", onAction: () => undefined } });
    view.rerender();

    expect(view.result.current.map((item) => item.text)).toEqual(["a", "b", "b"]);
  });

  it("caps how many errors stay on screen, dropping the oldest", () => {
    const view = renderHook(() => useToasts());
    for (let index = 0; index < MAX_ERROR_TOASTS + 2; index += 1) toast({ kind: "error", text: `错误 ${index}` });
    toast({ kind: "info", text: "提示" });
    view.rerender();

    const errors = view.result.current.filter((item) => item.kind === "error");
    expect(errors).toHaveLength(MAX_ERROR_TOASTS);
    expect(errors.map((item) => item.text)).toEqual(
      Array.from({ length: MAX_ERROR_TOASTS }, (_, index) => `错误 ${index + 2}`),
    );
    expect(view.result.current.some((item) => item.kind === "info")).toBe(true);
  });
});

describe("non-error toasts", () => {
  it("are neither merged nor capped", () => {
    vi.useFakeTimers();
    const view = renderHook(() => useToasts());
    for (let index = 0; index < MAX_ERROR_TOASTS + 2; index += 1) toast({ kind: "success", text: "已保存" });
    view.rerender();
    expect(view.result.current).toHaveLength(MAX_ERROR_TOASTS + 2);
    expect(view.result.current.every((item) => item.count === undefined)).toBe(true);

    vi.advanceTimersByTime(4_000);
    view.rerender();
    expect(view.result.current).toHaveLength(0);
  });
});

describe("task toasts and rich errors", () => {
  it("never merges a task, and keeps it outside the error limit", () => {
    const view = renderHook(() => useToasts());
    const task = toast({ kind: "error", text: "A", task: true, actions: [{ label: "重试", onAction: () => undefined }] });
    const plain = toast({ kind: "error", text: "A" });
    expect(toast({ kind: "error", text: "A" })).toBe(plain);
    for (const text of ["B", "C", "D"]) toast({ kind: "error", text });
    view.rerender();

    // The plain "A" (oldest counted error) was evicted; the task is not counted and keeps its Retry.
    expect(view.result.current.map((item) => item.text)).toEqual(["A", "B", "C", "D"]);
    expect(view.result.current[0]).toMatchObject({ id: task, task: true });
    expect(view.result.current.some((item) => item.id === plain)).toBe(false);
  });

  it.each<[string, Partial<ToastInput>]>([
    ["description", { description: "网络中断" }],
    ["actions", { actions: [{ label: "重试", onAction: () => undefined }] }],
    ["link", { link: { label: "打开导出记录", href: "/reports/" } }],
    ["progress", { progress: "indeterminate" }],
    ["diagnostics", { diagnostics: { error: { status: 503 }, surface: "export" } }],
    ["task", { task: true }],
  ])("does not merge identical errors that carry %s", (_name, extra) => {
    const view = renderHook(() => useToasts());
    toast({ kind: "error", text: "导出失败", ...extra });
    toast({ kind: "error", text: "导出失败", ...extra });
    toast({ kind: "error", text: "导出失败" });
    view.rerender();

    expect(view.result.current).toHaveLength(3);
    expect(view.result.current.every((item) => item.count === undefined)).toBe(true);
  });

  it("renders at most two buttons, the single action first", () => {
    const action = { label: "撤销", onAction: () => undefined };
    const second = { label: "重试", onAction: () => undefined };
    const third = { label: "改用默认主题导出", onAction: () => undefined };
    expect(toastButtons({ action, actions: [second, third] })).toEqual([action, second]);
    expect(toastButtons({ actions: [second, third] })).toEqual([second, third]);
    expect(toastButtons({})).toEqual([]);
  });
});

describe("updateToast", () => {
  it("changes a toast in place and removes fields passed as undefined", () => {
    const view = renderHook(() => useToasts());
    const id = toast({ kind: "info", text: "正在导出 PDF", progress: "indeterminate", task: true });
    toast({ kind: "info", text: "已保存" });

    expect(updateToast(id, { kind: "success", text: "PDF 已就绪", progress: undefined, description: "报告.pdf · 2 MB" })).toBe(true);
    view.rerender();

    expect(view.result.current.map((item) => item.id)[0]).toBe(id);
    expect(view.result.current[0]).toMatchObject({ id, kind: "success", text: "PDF 已就绪", description: "报告.pdf · 2 MB", task: true });
    expect(view.result.current[0].progress).toBeUndefined();
    expect(view.result.current).toHaveLength(2);
  });

  it("returns false once the toast is gone", () => {
    const id = toast({ kind: "info", text: "x" });
    dismissToast(id);
    expect(updateToast(id, { text: "y" })).toBe(false);
    expect(updateToast("t_missing", { text: "y" })).toBe(false);
  });

  it("applies the error limit when an update turns a toast into a counted error, keeping the updated one", () => {
    const view = renderHook(() => useToasts());
    const oldest = toast({ kind: "info", text: "正在保存", durationMs: 0 });
    for (let index = 0; index < MAX_ERROR_TOASTS; index += 1) toast({ kind: "error", text: `错误 ${index}` });

    updateToast(oldest, { kind: "error", text: "保存失败" });
    view.rerender();

    expect(view.result.current.map((item) => item.text)).toEqual(["保存失败", "错误 1", "错误 2"]);
  });

  it("does not count a task that fails", () => {
    const view = renderHook(() => useToasts());
    const task = toast({ kind: "info", text: "正在导出", progress: "indeterminate", task: true });
    for (let index = 0; index < MAX_ERROR_TOASTS; index += 1) toast({ kind: "error", text: `错误 ${index}` });

    updateToast(task, { kind: "error", text: "导出失败", progress: undefined });
    view.rerender();

    expect(view.result.current).toHaveLength(MAX_ERROR_TOASTS + 1);
  });
});
