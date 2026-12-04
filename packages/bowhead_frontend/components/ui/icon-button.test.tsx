/**
 * IconButton (controls standard canvas 操作 · 图标按钮): always named, icon hidden from assistive technology,
 * tone/size/filled classes, pressed and expanded states, busy without losing focus, ref forwarding. IconButtonLink:
 * the same look and tooltip as a real link (prefixed href, in-app push on a plain click, modified clicks to the browser).
 */
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ChevronLeft, X } from "@/components/icons";

const push = vi.fn();
const replace = vi.fn();
vi.mock("@/lib/use-app-router", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useAppRouter: () => ({ push, replace }),
}));

import { IconButton, IconButtonLink } from "./icon-button";

afterEach(() => {
  cleanup();
  push.mockReset();
  replace.mockReset();
  delete window.__BOWHEAD_BASE_PATH__;
});

describe("IconButton", () => {
  it("is a named button whose icon is hidden from assistive technology", () => {
    render(<IconButton label="关闭上传窗口" icon={<X />} />);
    const button = screen.getByRole("button", { name: "关闭上传窗口" });
    expect(button.getAttribute("type")).toBe("button");
    expect(button.className).toBe("ui-icon-btn");
    expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("uses the shared tooltip instead of a native title, linking a shortcut but not a repeated name", async () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({ matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
    try {
      const { rerender } = render(<IconButton label="刷新" icon={<X />} />);
      const button = screen.getByRole("button", { name: "刷新" });
      expect(button.hasAttribute("title")).toBe(false);
      act(() => button.focus());
      expect((await screen.findByRole("tooltip")).textContent).toBe("刷新");
      expect(button.hasAttribute("aria-describedby")).toBe(false);
      act(() => button.blur());
      rerender(<IconButton label="刷新" icon={<X />} title="刷新列表 · R" />);
      act(() => screen.getByRole("button").focus());
      const tip = await screen.findByRole("tooltip");
      expect(tip.textContent).toBe("刷新列表 · R");
      expect(screen.getByRole("button").getAttribute("aria-describedby")).toBe(tip.id);
      // No tooltip while the button's own menu is open.
      act(() => screen.getByRole("button").blur());
      rerender(<IconButton label="更多操作" icon={<X />} expanded />);
      act(() => screen.getByRole("button").focus());
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(screen.queryByRole("tooltip")).toBeNull();
    } finally {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
  });

  it("writes a native title only when the shared tooltip is turned off", () => {
    const { rerender } = render(<IconButton label="刷新" icon={<X />} tooltip={false} />);
    expect(screen.getByRole("button").hasAttribute("title")).toBe(false);
    rerender(<IconButton label="刷新" icon={<X />} tooltip={false} title="刷新列表 · R" />);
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

describe("IconButtonLink", () => {
  it("is a named link with the IconButton look, its icon hidden, and a prefixed canonical href", () => {
    window.__BOWHEAD_BASE_PATH__ = "/bowhead";
    render(<IconButtonLink href="/knowledge" label="返回知识库" icon={<ChevronLeft />} size="sm" tone="danger" className="page-slot" data-testid="back" />);
    const link = screen.getByRole("link", { name: "返回知识库" });
    expect(link).toBe(screen.getByTestId("back"));
    expect(link.getAttribute("href")).toBe("/bowhead/knowledge/");
    expect(link.className).toBe("ui-icon-btn ui-icon-btn--sm ui-icon-btn--danger page-slot");
    expect(link.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(link.hasAttribute("title")).toBe(false);
  });

  it("pushes in the app on a plain click and leaves modified and middle clicks to the browser", () => {
    render(<IconButtonLink href="/knowledge/" label="返回知识库" icon={<ChevronLeft />} />);
    const link = screen.getByRole("link", { name: "返回知识库" });
    expect(fireEvent.click(link, { metaKey: true })).toBe(true);
    expect(fireEvent.click(link, { button: 1 })).toBe(true);
    expect(push).not.toHaveBeenCalled();
    expect(fireEvent.click(link)).toBe(false);
    expect(push).toHaveBeenCalledWith("/knowledge/");
  });

  it("can replace the history entry or load the page", () => {
    const { rerender } = render(<IconButtonLink href="/files/" label="文件" icon={<X />} replace />);
    fireEvent.click(screen.getByRole("link"));
    expect(replace).toHaveBeenCalledWith("/files/");
    rerender(<IconButtonLink href="/login/" label="登录" icon={<X />} navigation="document" />);
    expect(fireEvent.click(screen.getByRole("link"))).toBe(true);
    expect(push).not.toHaveBeenCalled();
  });

  it("shows the shared tooltip on keyboard focus, with no native title", async () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({ matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
    try {
      render(<IconButtonLink href="/knowledge/" label="返回知识库" icon={<ChevronLeft />} />);
      const link = screen.getByRole("link", { name: "返回知识库" });
      act(() => link.focus());
      expect((await screen.findByRole("tooltip")).textContent).toBe("返回知识库");
      expect(link.hasAttribute("title")).toBe(false);
    } finally {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
  });
});
