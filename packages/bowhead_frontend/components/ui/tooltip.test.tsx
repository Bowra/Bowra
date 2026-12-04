/**
 * Tooltip (controls standard canvas 浮层 · 工具提示): shows on hover and keyboard focus where the pointer can hover,
 * closes on Esc and blur, never shows on touch or while disabled, and links itself as a description only on request.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { Tooltip } from "./tooltip";

function mockPointer(canHover: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: canHover,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

beforeEach(() => mockPointer(true));
afterEach(() => {
  cleanup();
  delete (window as { matchMedia?: unknown }).matchMedia;
});

describe("Tooltip", () => {
  it("shows the name on hover after the delay and hides it when the pointer leaves", async () => {
    render(
      <Tooltip content="收起侧栏" delay={{ open: 0 }}>
        <button type="button" aria-label="收起侧栏">‹</button>
      </Tooltip>,
    );
    const button = screen.getByRole("button", { name: "收起侧栏" });
    fireEvent.pointerEnter(button, { pointerType: "mouse" });
    fireEvent.mouseMove(button);
    const tip = await screen.findByRole("tooltip");
    expect(tip.textContent).toBe("收起侧栏");
    expect(tip.className).toBe("ui-tooltip");
    // A tooltip that repeats the name is not linked, so screen readers do not read it twice.
    expect(button.hasAttribute("aria-describedby")).toBe(false);
    fireEvent.pointerLeave(button, { pointerType: "mouse" });
    fireEvent.mouseLeave(button);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("shows on keyboard focus, closes on Esc, and links a shortcut as a description when asked", async () => {
    render(
      <Tooltip content="发送 · Enter" describe>
        <button type="button" aria-label="发送">↑</button>
      </Tooltip>,
    );
    const button = screen.getByRole("button", { name: "发送" });
    act(() => button.focus());
    const tip = await screen.findByRole("tooltip");
    expect(button.getAttribute("aria-describedby")).toBe(tip.id);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("never shows on touch screens or while disabled", async () => {
    mockPointer(false);
    const { rerender } = render(
      <Tooltip content="更多操作">
        <button type="button" aria-label="更多操作">⋯</button>
      </Tooltip>,
    );
    act(() => screen.getByRole("button").focus());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("tooltip")).toBeNull();
    mockPointer(true);
    rerender(
      <Tooltip content="更多操作" disabled>
        <button type="button" aria-label="更多操作">⋯</button>
      </Tooltip>,
    );
    act(() => screen.getByRole("button").blur());
    act(() => screen.getByRole("button").focus());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("keeps the child's own handlers, ref and description", () => {
    const onClick = vi.fn();
    let node: HTMLButtonElement | null = null;
    render(
      <Tooltip content="删除" describe>
        <button type="button" aria-label="删除" aria-describedby="why" onClick={onClick} ref={(el) => { node = el; }}>×</button>
      </Tooltip>,
    );
    const button = screen.getByRole("button", { name: "删除" });
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(node).toBe(button);
    expect(button.getAttribute("aria-describedby")).toBe("why");
  });
});
