/**
 * The running card's body only grows during a Turn, up to its cap (2026-11-29 dogfood): on 116 one card went
 * 109 → 257 → 157 → 210 px and moved the answer below it each time.
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { nextBodyFloor, useGrowOnlyBody } from "./use-grow-only-body";

describe("nextBodyFloor", () => {
  it("grows with the content, never shrinks, and stops at the cap", () => {
    expect(nextBodyFloor(0, 65, 240)).toBe(65);
    expect(nextBodyFloor(65, 213, 240)).toBe(213);
    expect(nextBodyFloor(213, 113, 240)).toBe(213);
    expect(nextBodyFloor(213, 400, 240)).toBe(240);
    expect(nextBodyFloor(0, 400, Number.NaN)).toBe(400);
  });
});

const observed = new Set<() => void>();
class FakeResizeObserver {
  constructor(private readonly cb: () => void) {}
  observe() {
    observed.add(this.cb);
  }
  disconnect() {
    observed.delete(this.cb);
  }
}

/** jsdom has no layout: the inner height is set by the test, the cap is the outer's inline max-height. */
let contentHeight = 0;
function Body({ resetKey }: { resetKey: string }) {
  const body = useGrowOnlyBody<HTMLDivElement, HTMLDivElement>(resetKey);
  return (
    <div data-testid="outer" ref={body.outerRef} style={{ maxHeight: "240px", paddingTop: "8px", paddingBottom: "10px" }}>
      <div
        ref={(el) => {
          body.innerRef.current = el;
          if (el) Object.defineProperty(el, "offsetHeight", { configurable: true, get: () => contentHeight });
        }}
      />
    </div>
  );
}

function resize(height: number) {
  contentHeight = height;
  act(() => observed.forEach((cb) => cb()));
}

beforeEach(() => {
  observed.clear();
  (globalThis as Record<string, unknown>).ResizeObserver = FakeResizeObserver;
});
afterEach(() => cleanup());

describe("useGrowOnlyBody", () => {
  it("keeps its tallest height when rows go away, as when a helper folds into one line", () => {
    contentHeight = 47;
    const view = render(<Body resetKey="t1|list|0" />);
    const outer = view.getByTestId("outer");
    expect(outer.style.minHeight).toBe("65px");
    resize(195);
    expect(outer.style.minHeight).toBe("213px");
    resize(95);
    expect(outer.style.minHeight).toBe("213px");
    expect(outer.hasAttribute("data-clipped")).toBe(false);
  });

  it("stops at the cap and marks the body clipped, so the top fades and the newest rows stay in view", () => {
    contentHeight = 100;
    const view = render(<Body resetKey="t1|list|0" />);
    const outer = view.getByTestId("outer");
    resize(380);
    expect(outer.style.minHeight).toBe("240px");
    expect(outer.hasAttribute("data-clipped")).toBe(true);
    resize(150);
    expect(outer.style.minHeight).toBe("240px");
    expect(outer.hasAttribute("data-clipped")).toBe(false);
  });

  it("starts a new floor for a new Turn or another style", () => {
    contentHeight = 195;
    const view = render(<Body resetKey="t1|list|0" />);
    const outer = view.getByTestId("outer");
    expect(outer.style.minHeight).toBe("213px");
    contentHeight = 47;
    view.rerender(<Body resetKey="t2|list|0" />);
    expect(outer.style.minHeight).toBe("65px");
    contentHeight = 30;
    view.rerender(<Body resetKey="t2|chips|0" />);
    expect(outer.style.minHeight).toBe("48px");
  });
});
