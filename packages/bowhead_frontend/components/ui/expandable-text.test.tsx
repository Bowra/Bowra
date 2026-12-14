/**
 * ExpandableText (long-user-input design S1): line breaks kept, text over 16 lines folded to 12 with "Show all · N
 * characters" (code points), one toggle for both states that names the text it controls, controlled state for a
 * parent that outlives a remount, re-measuring when the width changes, and the stuck look of the expanded toggle.
 * jsdom has no layout: the text's height and line-height are stubbed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";

import { countMessageCharacters } from "@/lib/chat-message-length";

import { ExpandableText } from "./expandable-text";

const LINE = 21;
let textLines = 0;
let resizeCallbacks: Array<() => void> = [];
let intersectionCallbacks: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = [];

class FakeResizeObserver {
  constructor(cb: () => void) {
    resizeCallbacks.push(cb);
  }
  observe() {}
  disconnect() {}
}

class FakeIntersectionObserver {
  constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
    intersectionCallbacks.push(cb);
  }
  observe() {}
  disconnect() {}
}

beforeEach(() => {
  textLines = 0;
  resizeCallbacks = [];
  intersectionCallbacks = [];
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains("ui-expandable-text__body") ? textLines * LINE : 0;
    },
  });
  const realStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element) => {
    const style = realStyle(el);
    return new Proxy(style, {
      get(target, prop) {
        if (prop === "lineHeight") return `${LINE}px`;
        if (prop === "fontSize") return "14px";
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
});

const body = () => document.querySelector<HTMLElement>(".ui-expandable-text__body")!;

describe("ExpandableText", () => {
  it("keeps the line breaks and shows text up to 16 lines in full, without a toggle", () => {
    textLines = 16;
    const text = "第一章\n- 背景\n- 目标";
    renderIntl(<ExpandableText text={text} />);
    expect(body().textContent).toBe(text);
    expect(body().dataset.folded).toBeUndefined();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("folds text over 16 lines to 12 and counts characters as code points", () => {
    // Mutation: count UTF-16 units → the emoji counts twice and the label reads 7 (the line break counts, as on the server).
    textLines = 17;
    renderIntl(<ExpandableText text={"问题😀\n第二"} />);
    const toggle = screen.getByRole("button");
    expect(toggle.textContent).toBe("展开全部· 共 6 字");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBe(body().id);
    expect(body().dataset.folded).toBe("true");
    expect(body().style.getPropertyValue("--ui-expandable-text-max")).toBe(`${12 * LINE}px`);
    expect(countMessageCharacters("😀a")).toBe(2);
  });

  it("opens and closes with the same button, so the chat keeps the clicked text in place", () => {
    textLines = 40;
    renderIntl(<ExpandableText text="长文本" />);
    const toggle = screen.getByRole("button");
    fireEvent.click(toggle);
    expect(screen.getByRole("button")).toBe(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.textContent).toBe("收起");
    expect(body().dataset.folded).toBeUndefined();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(body().dataset.folded).toBe("true");
  });

  it("puts the room for a byline on the text the toggle names, where the chat's Show less reads it", () => {
    // Mutation: put the margin on the root instead of the text → the follower finds none; the byline stays out of view.
    textLines = 40;
    renderIntl(<ExpandableText text="长文本" scrollMarginTop="28px" />);
    expect(body().style.getPropertyValue("--ui-expandable-text-max")).toBe(`${12 * LINE}px`);
    const toggle = screen.getByRole("button");
    fireEvent.click(toggle);
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)!.style.scrollMarginTop).toBe("28px");
  });

  it("follows a controlling parent and reports the reader's choice to it", () => {
    textLines = 40;
    const onExpandedChange = vi.fn();
    renderIntl(<ExpandableText text="长文本" expanded onExpandedChange={onExpandedChange} />);
    const toggle = screen.getByRole("button");
    expect(toggle.textContent).toBe("收起");
    fireEvent.click(toggle);
    expect(onExpandedChange).toHaveBeenCalledWith(false);
    // The parent owns the state: nothing changes until it passes the new value.
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
  });

  it("measures again when the column width changes", () => {
    textLines = 10;
    renderIntl(<ExpandableText text="会换行的文本" />);
    expect(screen.queryByRole("button")).toBeNull();
    act(() => {
      textLines = 20; // A narrower column wraps the same text onto more lines.
      resizeCallbacks.forEach((cb) => cb());
    });
    expect(screen.getByRole("button").getAttribute("aria-expanded")).toBe("false");
  });

  it("marks the expanded toggle stuck while the end of the text is out of view", () => {
    textLines = 40;
    renderIntl(<ExpandableText text="长文本" defaultExpanded />);
    const toggle = screen.getByRole("button");
    expect(toggle.dataset.stuck).toBeUndefined();
    act(() => intersectionCallbacks.forEach((cb) => cb([{ isIntersecting: false }])));
    expect(toggle.dataset.stuck).toBe("true");
    act(() => intersectionCallbacks.forEach((cb) => cb([{ isIntersecting: true }])));
    expect(toggle.dataset.stuck).toBeUndefined();
  });

  it("formats the count for the interface language", () => {
    textLines = 40;
    renderIntl(<ExpandableText text={"x".repeat(8711)} />, { locale: "en-US" });
    expect(screen.getByRole("button").textContent).toBe("Show all· 8,711 characters");
  });
});
