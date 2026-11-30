import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FakeNavigation } from "./use-history-leave-guard.fixtures";
import { useHistoryLeaveGuard } from "./use-history-leave-guard";

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "navigation");
});

describe("useHistoryLeaveGuard", () => {
  it("holds Back while there are unsaved edits, and stays when the person keeps them", async () => {
    const navigation = new FakeNavigation().install();
    const confirm = vi.fn(async () => false);
    renderHook(() => useHistoryLeaveGuard(true, confirm));

    const back = navigation.move("list");

    expect(back.defaultPrevented).toBe(true);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(navigation.traverseTo).not.toHaveBeenCalled();
  });

  it("goes where Back or Forward led once leaving is confirmed, asking once for a move pressed twice", async () => {
    const navigation = new FakeNavigation().install();
    let answer: (leave: boolean) => void = () => {};
    const confirm = vi.fn(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    renderHook(() => useHistoryLeaveGuard(true, confirm));

    expect(navigation.move("other-file").defaultPrevented).toBe(true);
    expect(navigation.move("other-file").defaultPrevented).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
    answer(true);

    await waitFor(() => expect(navigation.traverseTo).toHaveBeenCalledWith("other-file"));
    // The move it starts is not held again.
    expect(navigation.move("other-file").defaultPrevented).toBe(false);
  });

  it("lets a reload, another page, a move the browser will not hold, and any move without unsaved edits go ahead", () => {
    const navigation = new FakeNavigation().install();
    const confirm = vi.fn(async () => false);
    const { rerender } = renderHook(({ active }) => useHistoryLeaveGuard(active, confirm), { initialProps: { active: true } });

    expect(navigation.move("same", { type: "reload" }).defaultPrevented).toBe(false);
    expect(navigation.move("login", { sameDocument: false }).defaultPrevented).toBe(false);
    expect(navigation.move("list", { cancelable: false }).defaultPrevented).toBe(false);
    rerender({ active: false });
    expect(navigation.move("list").defaultPrevented).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("does nothing in a browser without the Navigation API", () => {
    const confirm = vi.fn(async () => false);
    expect(() => renderHook(() => useHistoryLeaveGuard(true, confirm))).not.toThrow();
  });
});
