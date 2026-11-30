/**
 * IconButton (controls standard canvas 操作 · 图标按钮): always named, icon hidden from assistive technology,
 * tone/size/filled classes, pressed and expanded states, busy without losing focus, ref forwarding.
 */
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { X } from "@/components/icons";

import { IconButton } from "./icon-button";

afterEach(cleanup);

describe("IconButton", () => {
  it("is a named button whose icon is hidden from assistive technology", () => {
    render(<IconButton label="关闭上传窗口" icon={<X />} />);
    const button = screen.getByRole("button", { name: "关闭上传窗口" });
    expect(button.getAttribute("type")).toBe("button");
    expect(button.className).toBe("ui-icon-btn");
    expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("shows the label as the hover hint unless tooltip is off or a title is given", () => {
    const { rerender } = render(<IconButton label="刷新" icon={<X />} />);
    expect(screen.getByRole("button").getAttribute("title")).toBe("刷新");
    rerender(<IconButton label="刷新" icon={<X />} tooltip={false} />);
    expect(screen.getByRole("button").hasAttribute("title")).toBe(false);
    rerender(<IconButton label="刷新" icon={<X />} title="刷新列表 · R" />);
    expect(screen.getByRole("button").getAttribute("title")).toBe("刷新列表 · R");
  });

  it("maps tone, size and filled to modifier classes and keeps the caller's class", () => {
    render(<IconButton label="删除" icon={<X />} tone="danger" size="sm" filled className="page-slot" />);
    expect(screen.getByRole("button").className).toBe("ui-icon-btn ui-icon-btn--sm ui-icon-btn--danger ui-icon-btn--filled page-slot");
  });

  it("writes pressed and expanded states", () => {
    const { rerender } = render(<IconButton label="只看收藏" icon={<X />} pressed />);
    expect(screen.getByRole("button", { pressed: true })).toBeTruthy();
    rerender(<IconButton label="更多操作" icon={<X />} expanded={false} />);
    expect(screen.getByRole("button").getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("button").hasAttribute("aria-pressed")).toBe(false);
  });

  it("keeps a passed-through aria-expanded when expanded is not set (menu reference props)", () => {
    render(<IconButton label="更多操作" icon={<X />} aria-expanded="true" aria-haspopup="menu" />);
    const button = screen.getByRole("button");
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(button.getAttribute("aria-haspopup")).toBe("menu");
  });

  it("shows a spinner while busy and stays focusable and clickable for the caller to decide", () => {
    const onClick = vi.fn();
    render(<IconButton label="更多操作" icon={<X />} loading onClick={onClick} />);
    const button = screen.getByRole("button", { name: "更多操作" });
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(button.querySelector("svg")).toBeNull();
    expect(button.querySelector(".ui-icon-btn__spinner")?.getAttribute("aria-hidden")).toBe("true");
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("forwards the ref and native attributes", () => {
    const ref = createRef<HTMLButtonElement>();
    render(<IconButton ref={ref} label="上一页" icon={<X />} disabled data-testid="prev" />);
    expect(ref.current).toBe(screen.getByTestId("prev"));
    expect(ref.current?.disabled).toBe(true);
  });
});
