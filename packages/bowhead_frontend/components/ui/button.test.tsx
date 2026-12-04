/**
 * Button class contract: the base layer styles settings-button--{variant,size}; styles/ui-refresh.css also
 * recognizes --lg and aria-busy. lg keeps --md so the base-layer padding still applies.
 */
import { render, screen } from "@testing-library/react";
import { ChevronDown, RefreshCw } from "lucide-react";
import { describe, expect, it } from "vitest";

import { Edit, RefreshCw as RefreshGlyph } from "@/components/icons";

import { Button } from "./button";

describe("Button", () => {
  it("默认是次按钮、md 尺寸、type=button", () => {
    render(<Button>取消</Button>);
    const button = screen.getByRole("button", { name: "取消" });
    expect(button.className).toBe("settings-button settings-button--secondary settings-button--md");
    expect(button.getAttribute("type")).toBe("button");
    expect(button.hasAttribute("aria-busy")).toBe(false);
  });

  it("lg carries both --md (base layer) and --lg", () => {
    render(<Button size="lg" variant="primary">保存</Button>);
    const classes = screen.getByRole("button", { name: "保存" }).classList;
    expect(classes.contains("settings-button--md")).toBe(true);
    expect(classes.contains("settings-button--lg")).toBe(true);
    expect(classes.contains("settings-button--primary")).toBe(true);
  });

  it("accent draws its own variant class, for the one emphasized action in a toolbar", () => {
    render(<Button variant="accent">在对话中引用</Button>);
    expect(screen.getByRole("button", { name: "在对话中引用" }).className).toBe(
      "settings-button settings-button--accent settings-button--md",
    );
  });

  it("wrap adds the wrapping class, and is off by default", () => {
    render(<Button wrap>Summarise last week's sales by region and flag the regions that fell</Button>);
    expect(screen.getByRole("button").classList.contains("settings-button--wrap")).toBe(true);
    render(<Button>Short</Button>);
    expect(screen.getByRole("button", { name: "Short" }).classList.contains("settings-button--wrap")).toBe(false);
  });

  it("loading 写 aria-busy，按钮仍可点、可聚焦", () => {
    render(<Button loading>保存中</Button>);
    const button = screen.getByRole("button", { name: "保存中" });
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });

  it("draws 14px icons before and after the text, hidden from the name, like ButtonLink", () => {
    render(<Button icon={RefreshCw} iconEnd={ChevronDown}>重试</Button>);
    const button = screen.getByRole("button", { name: "重试" });
    const [lead, trail] = Array.from(button.children);
    expect(lead.tagName.toLowerCase()).toBe("svg");
    expect(lead.getAttribute("width")).toBe("14");
    expect(lead.getAttribute("aria-hidden")).toBe("true");
    expect(trail.tagName.toLowerCase()).toBe("svg");
    expect(trail.getAttribute("width")).toBe("14");
    expect(button.textContent).toBe("重试");
    expect(button.childNodes[1].textContent).toBe("重试");
  });

  it("takes the @/components/icons exports at the same 14px box and stroke", () => {
    render(<Button icon={RefreshGlyph} iconEnd={Edit}>刷新</Button>);
    const [lead, trail] = Array.from(screen.getByRole("button", { name: "刷新" }).querySelectorAll("svg"));
    for (const glyph of [lead, trail]) {
      expect(glyph.getAttribute("width")).toBe("14");
      expect(glyph.getAttribute("height")).toBe("14");
      expect(glyph.getAttribute("aria-hidden")).toBe("true");
      expect(glyph.getAttribute("class")).toContain("bh-icon");
    }
  });

  it("draws no icon by default", () => {
    render(<Button>取消</Button>);
    expect(screen.getByRole("button", { name: "取消" }).querySelector("svg")).toBeNull();
  });

  it("passes a ref to the button element, so it can anchor a floating menu", () => {
    const objectRef = { current: null as HTMLButtonElement | null };
    const calls: Array<HTMLButtonElement | null> = [];
    render(
      <>
        <Button ref={objectRef}>添加用例</Button>
        <Button
          ref={(node) => {
            calls.push(node);
          }}
        >
          更多
        </Button>
      </>,
    );
    expect(objectRef.current).toBe(screen.getByRole("button", { name: "添加用例" }));
    expect(calls[0]).toBe(screen.getByRole("button", { name: "更多" }));
  });
});

