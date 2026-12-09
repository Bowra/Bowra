import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";
import type { TurnBeat } from "@/lib/turn-store";

import { ThinkingBlock } from "./ThinkingBlock";

afterEach(() => cleanup());

const beat = (text: string, elapsedMs: number, done?: true): Extract<TurnBeat, { kind: "thinking" }> =>
  ({ kind: "thinking", key: "think:c1", callId: "c1", text, elapsedMs, ...(done ? { done } : {}) });

describe("ThinkingBlock (in-Turn output spike §3)", () => {
  it("shows live reasoning with its time and newest text, and opens everything so far", () => {
    const text = "The user asks for sales.\nQuery compute first.";
    const { container, getByRole } = renderIntl(<ThinkingBlock beat={beat(text, 5400)} live />);
    expect(container.querySelector('[data-testid="thinking-live"]')).toBeTruthy();
    expect(container.textContent).toContain("正在思考");
    expect(container.textContent).toContain("5 秒");
    expect(container.querySelector(".bh-think__tail-in")?.textContent).toBe(text);
    const toggle = getByRole("button");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(container.querySelector('[data-testid="thinking-text"]')?.textContent).toBe(text);
  });

  it("shows no time before the first second", () => {
    const { container } = renderIntl(<ThinkingBlock beat={beat("Start.", 300)} live />);
    expect(container.textContent).not.toContain("秒");
  });

  it("is one closed line once the call wrote or called a Tool", () => {
    const { container } = renderIntl(<ThinkingBlock beat={beat("Raw text.", 3400, true)} live={false} />);
    const details = container.querySelector('[data-testid="thinking-done"]');
    expect(details?.tagName).toBe("DETAILS");
    expect(details).not.toHaveAttribute("open");
    expect(container.textContent).toContain("已思考 3 秒");
  });
});
