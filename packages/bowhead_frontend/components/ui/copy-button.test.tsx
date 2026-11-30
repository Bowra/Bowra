/**
 * CopyButton and useCopyFeedback (controls standard canvas 操作 · 复制按钮): the name follows the visible text, success
 * returns to idle, failure opens the manual-copy prompt and stays with what to do next, lazy values show busy, the icon
 * form keeps its name, and toast feedback for triggers that disappear.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";

const toastMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/use-toast", async (orig) => ({ ...(await orig<Record<string, unknown>>()), toast: toastMock }));

import { CopyButton } from "./copy-button";

const writeText = vi.fn<(text: string) => Promise<void>>();
const prompt = vi.fn();

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  prompt.mockReset();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  window.prompt = prompt;
});

afterEach(() => {
  cleanup();
  toastMock.mockReset();
});

describe("CopyButton", () => {
  it("copies, shows 已复制 as its name, announces it, and returns to idle", async () => {
    renderIntl(<CopyButton text="bh_tok_123" fallbackPrompt="复制这把密钥：" label="复制密钥" resetMs={40} />);
    fireEvent.click(screen.getByRole("button", { name: "复制密钥" }));
    await screen.findByRole("button", { name: "已复制" });
    expect(writeText).toHaveBeenCalledWith("bh_tok_123");
    expect(screen.getByRole("status").textContent).toBe("已复制");
    await screen.findByRole("button", { name: "复制密钥" });
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("keeps the width of its longest label without exposing the hidden ones", () => {
    renderIntl(<CopyButton text="x" fallbackPrompt="p" label="复制网址" />);
    const button = screen.getByRole("button", { name: "复制网址" });
    const hidden = Array.from(button.querySelectorAll(".ui-copy__label--reserve"));
    expect(hidden.map((node) => node.textContent)).toEqual(["已复制", "复制失败"]);
    expect(hidden.every((node) => node.getAttribute("aria-hidden") === "true")).toBe(true);
  });

  it("opens the manual-copy prompt when the browser refuses, and keeps the failure and its next step", async () => {
    writeText.mockRejectedValue(new Error("NotAllowedError"));
    renderIntl(<CopyButton text={"line 1\nline 2"} promptText="line 1 line 2" fallbackPrompt="请复制：" resetMs={20} />);
    fireEvent.click(screen.getByRole("button", { name: "复制" }));
    await screen.findByRole("button", { name: "复制失败" });
    expect(prompt).toHaveBeenCalledWith("请复制：", "line 1 line 2");
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("浏览器不允许自动复制。没在弹出的框里复制的话，再点一次。");
    expect(status.className).toContain("ui-copy__status--failed");
    // A failure does not time out: it stays until the next attempt.
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
    expect(screen.getByRole("button", { name: "复制失败" })).toBeTruthy();
    writeText.mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole("button", { name: "复制失败" }));
    await screen.findByRole("button", { name: "已复制" });
  });

  it("fetches a lazy value on click and is busy while it waits", async () => {
    let resolveValue: (value: string) => void = () => {};
    const onCopied = vi.fn();
    renderIntl(
      <CopyButton
        text={() => new Promise<string>((resolve) => { resolveValue = resolve; })}
        fallbackPrompt="请复制以下诊断信息："
        label="复制诊断信息"
        onCopied={onCopied}
      />,
    );
    const button = screen.getByRole("button", { name: "复制诊断信息" });
    fireEvent.click(button);
    await waitFor(() => expect(button.getAttribute("aria-busy")).toBe("true"));
    expect(button.hasAttribute("disabled")).toBe(false);
    await act(async () => resolveValue("bundle"));
    await screen.findByRole("button", { name: "已复制" });
    expect(writeText).toHaveBeenCalledWith("bundle");
    expect(onCopied).toHaveBeenCalledWith(true);
  });

  it("keeps an icon button's name and shows the result beside it", async () => {
    renderIntl(<CopyButton appearance="icon" text="ws_4f9c2a71" fallbackPrompt="复制 ID：" label="复制 ID" />);
    fireEvent.click(screen.getByRole("button", { name: "复制 ID" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("已复制"));
    expect(screen.getByRole("button", { name: "复制 ID" }).className).toContain("ui-icon-btn");
  });

  it("reports through a toast instead when asked, without changing the button", async () => {
    renderIntl(<CopyButton feedback="toast" text="https://example.com/r/1" fallbackPrompt="复制链接：" label="复制链接" copiedLabel="已复制链接" />);
    fireEvent.click(screen.getByRole("button", { name: "复制链接" }));
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith({ kind: "success", text: "已复制链接" }));
    expect(screen.getByRole("button", { name: "复制链接" })).toBeTruthy();
  });

  it("renders the small plain text form", () => {
    renderIntl(<CopyButton appearance="text" text="x" fallbackPrompt="p" label="复制诊断信息" />);
    expect(screen.getByRole("button", { name: "复制诊断信息" }).className).toBe("settings-button settings-button--plain settings-button--sm");
  });
});
