import { afterEach, describe, expect, it, vi } from "vitest";

import { composerFocusFallbackTarget, holdComposerFocus } from "./composer-menu";

describe("composerFocusFallbackTarget", () => {
  it("returns the reference editor even when the attachment row's status comes first", () => {
    // Shape of the reference-input Composer with one attached file: the attachment row (and its
    // screen-reader status) renders above the editor, and there is no textarea to prefer.
    const root = document.createElement("div");
    root.innerHTML = `
      <div class="v2-composer-attachments"><span role="status"></span></div>
      <div contenteditable="true" aria-label="Task input"></div>`;
    document.body.append(root);
    expect(composerFocusFallbackTarget(root, null)).toBe(root.querySelector("[contenteditable]"));
    root.remove();
  });

  it("falls back to the status row when the Composer has no input", () => {
    const root = document.createElement("div");
    root.innerHTML = `<div role="status" tabindex="-1"></div>`;
    document.body.append(root);
    expect(composerFocusFallbackTarget(root)).toBe(root.querySelector('[role="status"]'));
    root.remove();
  });
});

describe("holdComposerFocus", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  function page() {
    document.body.innerHTML = `<main tabindex="-1"><textarea></textarea><button>Other</button></main>`;
    return {
      main: document.querySelector("main") as HTMLElement,
      input: document.querySelector("textarea") as HTMLElement,
      button: document.querySelector("button") as HTMLElement,
    };
  }

  it("takes the cursor back when the router focuses the page container after the composer took it", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
    const { main, input } = page();
    const stop = holdComposerFocus(() => input);
    vi.advanceTimersToNextFrame();
    expect(document.activeElement).toBe(input);

    main.focus();
    vi.advanceTimersToNextFrame();
    expect(document.activeElement).toBe(input);
    stop();
  });

  it("leaves a control the person moved to, and ends at their first key or after the settle time", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
    const { main, input, button } = page();
    holdComposerFocus(() => input, 1000);
    vi.advanceTimersToNextFrame();
    button.focus();
    vi.advanceTimersToNextFrame();
    expect(document.activeElement).toBe(button);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
    main.focus();
    vi.advanceTimersToNextFrame();
    expect(document.activeElement).toBe(main);

    holdComposerFocus(() => input, 1000);
    vi.advanceTimersByTime(1001);
    main.focus();
    vi.advanceTimersToNextFrame();
    expect(document.activeElement).toBe(main);
  });
});
