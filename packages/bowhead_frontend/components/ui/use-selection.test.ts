import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useSelection, type UseSelectionOptions } from "./use-selection";

type Id = "a" | "b" | "c" | "d";

function setup(initial: UseSelectionOptions<Id>) {
  return renderHook((props: UseSelectionOptions<Id>) => useSelection(props), { initialProps: initial });
}

describe("useSelection", () => {
  it("toggles rows and reports the header state for the current page", () => {
    const { result } = setup({ pageIds: ["a", "b", "c"] });
    expect(result.current.pageState).toBe("none");
    act(() => result.current.toggle("a"));
    expect(result.current.isSelected("a")).toBe(true);
    expect(result.current.count).toBe(1);
    expect(result.current.pageState).toBe("some");
    act(() => result.current.togglePage());
    expect(result.current.pageState).toBe("all");
    expect([...result.current.selected]).toEqual(["a", "b", "c"]);
    act(() => result.current.togglePage());
    expect(result.current.count).toBe(0);
    act(() => result.current.toggle("b"));
    act(() => result.current.toggle("b"));
    expect(result.current.isSelected("b")).toBe(false);
  });

  it("never selects rows the caller marks unselectable, and ignores them for the header state", () => {
    const { result } = setup({ pageIds: ["a", "b", "c"], isSelectable: (id) => id !== "c" });
    act(() => result.current.toggle("c"));
    expect(result.current.count).toBe(0);
    act(() => result.current.togglePage());
    expect([...result.current.selected]).toEqual(["a", "b"]);
    expect(result.current.pageState).toBe("all");
    act(() => result.current.replace(["a", "c"]));
    expect([...result.current.selected]).toEqual(["a"]);
  });

  it("keeps a persistent selection when the visible rows change, and clears a page selection", () => {
    const persistent = setup({ pageIds: ["a", "b"], scope: "persistent" });
    act(() => persistent.result.current.setMany(["a", "b"], true));
    persistent.rerender({ pageIds: ["c", "d"], scope: "persistent" });
    expect(persistent.result.current.count).toBe(2);
    // The header follows the rows on view, not the whole selection.
    expect(persistent.result.current.pageState).toBe("none");

    const paged = setup({ pageIds: ["a", "b"], scope: "page" });
    act(() => paged.result.current.toggle("a"));
    paged.rerender({ pageIds: ["c", "d"], scope: "page" });
    expect(paged.result.current.count).toBe(0);
  });

  it("clears when a resetOn value changes, not when the same values are passed again", () => {
    const { result, rerender } = setup({ pageIds: ["a"], resetOn: ["query", 1] });
    act(() => result.current.toggle("a"));
    rerender({ pageIds: ["a"], resetOn: ["query", 1] });
    expect(result.current.count).toBe(1);
    rerender({ pageIds: ["a"], resetOn: ["query", 2] });
    expect(result.current.count).toBe(0);
  });

  it("adds every fetched id on select-all, keeps a failure for the bar, and drops a late answer after clear", async () => {
    const { result } = setup({ pageIds: ["a"] });
    await act(async () => result.current.selectAllMatching(async () => ["a", "b", "c"]));
    expect(result.current.count).toBe(3);
    expect(result.current.selectAllState).toBe("idle");

    act(() => result.current.clear());
    await act(async () => result.current.selectAllMatching(async () => { throw new Error("offline"); }));
    expect(result.current.selectAllState).toBe("error");
    expect(result.current.count).toBe(0);

    let resolve: (ids: Id[]) => void = () => undefined;
    let pending: Promise<void> = Promise.resolve();
    act(() => { pending = result.current.selectAllMatching(() => new Promise((done) => { resolve = done; })); });
    expect(result.current.selectAllState).toBe("loading");
    act(() => result.current.clear());
    await act(async () => { resolve(["a", "b"]); await pending; });
    expect(result.current.count).toBe(0);
    expect(result.current.selectAllState).toBe("idle");
  });

  it("prunes ids that no longer exist", () => {
    const { result } = setup({ pageIds: ["a", "b", "c"] });
    act(() => result.current.togglePage());
    act(() => result.current.prune(["a", "c"]));
    expect([...result.current.selected]).toEqual(["a", "c"]);
  });
});
