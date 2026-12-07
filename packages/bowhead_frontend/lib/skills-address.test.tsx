import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { followHistoryWrites } from "@/__tests__/helpers/location-search-params";
import { useSkillsAddress, type SkillsAddressSpec } from "./skills-address";

vi.mock("next/navigation", async () => (await import("@/__tests__/helpers/location-search-params")).navigationMock());

const SPEC: SkillsAddressSpec<{ query: string }> = {
  keys: ["q"],
  read: (params) => ({ query: params.get("q") ?? "" }),
  write: (filters, params) => {
    if (filters.query) params.set("q", filters.query);
  },
};

let restore: () => void = () => undefined;
beforeEach(() => {
  restore = followHistoryWrites();
  window.history.replaceState(null, "", "/skills/?q=a");
});
afterEach(() => restore());

describe("useSkillsAddress (Skills page FR6, FR15)", () => {
  it("starts from the address, and filter changes replace the entry", () => {
    const { result } = renderHook(() => useSkillsAddress(SPEC));
    expect(result.current.filters).toEqual({ query: "a" });
    const entries = window.history.length;

    act(() => result.current.updateFilters({ query: "ab" }));
    expect(window.location.search).toBe("?q=ab");
    expect(window.history.length).toBe(entries);
    expect(result.current.filters).toEqual({ query: "ab" });
  });

  it("pushes one entry to open a Skill and goes Back to close it", async () => {
    const { result } = renderHook(() => useSkillsAddress(SPEC));
    const entries = window.history.length;

    act(() => result.current.openSkill("oskill_1"));
    expect(window.location.search).toBe("?q=a&skill=oskill_1");
    expect(window.history.length).toBe(entries + 1);
    expect(result.current.requestedSkill).toBe("oskill_1");
    // Another Skill while one is open replaces it.
    act(() => result.current.openSkill("oskill_2"));
    expect(window.history.length).toBe(entries + 1);

    const back = vi.spyOn(window.history, "back");
    act(() => result.current.closeSkill());
    // Back, not another entry: the Skill's entry is the one this page added.
    expect(back).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(result.current.requestedSkill).toBeNull());
    expect(window.location.search).toBe("?q=a");
    back.mockRestore();
  });

  it("closes a Skill a link opened in place, dropping the feedback marker too", () => {
    window.history.replaceState(null, "", "/skills/?skill=oskill_1&feedback_prefill=1");
    const { result } = renderHook(() => useSkillsAddress(SPEC));
    const entries = window.history.length;

    const back = vi.spyOn(window.history, "back");
    act(() => result.current.closeSkill());
    expect(back).not.toHaveBeenCalled();
    back.mockRestore();
    expect(window.location.search).toBe("");
    expect(window.history.length).toBe(entries);
  });

  it("takes filters from an address it did not write", () => {
    const { result } = renderHook(() => useSkillsAddress(SPEC));
    act(() => window.history.pushState(null, "", "/skills/"));
    expect(result.current.filters).toEqual({ query: "" });
  });
});
