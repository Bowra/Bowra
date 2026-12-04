/**
 * Disclosure, useDisclosure and the collapsible SectionHeading (controls standard canvas 页面结构 · 折叠区): a native
 * details with the shared chevron, a hook whose panel is hidden while closed, and a heading that holds its button.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { Disclosure, DisclosureChevron, useDisclosure } from "./disclosure";
import { SectionHeading } from "./section-heading";

afterEach(cleanup);

describe("Disclosure", () => {
  it("is a native details whose summary carries the chevron, the label and the meta", () => {
    const onOpenChange = vi.fn();
    const { container } = render(
      <Disclosure summary="模型高级设置" meta="改过 2 项" appearance="row" onOpenChange={onOpenChange}>
        <p>温度 0.2</p>
      </Disclosure>,
    );
    const details = container.querySelector("details")!;
    expect(details.className).toBe("ui-disclosure ui-disclosure--row");
    expect(details.open).toBe(false);
    const summary = details.querySelector("summary")!;
    expect(summary.textContent).toBe("模型高级设置改过 2 项");
    expect(summary.querySelector(".ui-disclosure__chevron")?.getAttribute("aria-hidden")).toBe("true");
    details.open = true;
    fireEvent(details, new Event("toggle"));
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  it("puts an optional glyph between the chevron and the label, hidden from the name", () => {
    const { container } = render(
      <Disclosure summary="历史版本" meta="3 个版本" icon={<svg data-testid="history-glyph" />} appearance="row">
        x
      </Disclosure>,
    );
    const summary = container.querySelector("summary")!;
    expect(Array.from(summary.children, (child) => child.className)).toEqual([
      "ui-disclosure__chevron",
      "ui-disclosure__icon",
      "ui-disclosure__label",
      "ui-disclosure__meta",
    ]);
    expect(summary.querySelector(".ui-disclosure__icon")?.getAttribute("aria-hidden")).toBe("true");
    expect(summary.querySelector(".ui-disclosure__icon")?.contains(screen.getByTestId("history-glyph"))).toBe(true);
    expect(summary.textContent).toBe("历史版本3 个版本");
  });

  it("puts data-testid on the details element", () => {
    const { container } = render(<Disclosure summary="技术详情" data-testid="run-code">x</Disclosure>);
    expect(screen.getByTestId("run-code")).toBe(container.querySelector("details"));
  });

  it("opens by default when asked and keeps a shared name", () => {
    const { container } = render(<Disclosure summary="技术详情" defaultOpen name="diag">x</Disclosure>);
    const details = container.querySelector("details")!;
    expect(details.open).toBe(true);
    expect(details.getAttribute("name")).toBe("diag");
    expect(details.className).toBe("ui-disclosure ui-disclosure--text");
  });
});

describe("useDisclosure", () => {
  function Section() {
    const disclosure = useDisclosure();
    return (
      <>
        <h3>
          <button {...disclosure.triggerProps}>
            <DisclosureChevron open={disclosure.open} />
            历史版本
          </button>
        </h3>
        <div {...disclosure.panelProps}>第 3 版</div>
      </>
    );
  }

  it("wires aria-expanded and aria-controls to a panel that is hidden while closed", () => {
    render(<Section />);
    const button = screen.getByRole("button", { name: "历史版本" });
    const panel = document.getElementById(button.getAttribute("aria-controls")!)!;
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(panel.hidden).toBe(true);
    // The shared guard keeps it hidden even when a page class sets its display.
    expect(panel.hasAttribute("data-ui-disclosure-panel")).toBe(true);
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(panel.hidden).toBe(false);
    expect(button.querySelector(".ui-disclosure__chevron")?.getAttribute("data-open")).toBe("true");
  });
});

describe("SectionHeading, collapsible", () => {
  it("keeps the heading in the outline with the toggle inside it, the count in its name", () => {
    const onToggle = vi.fn();
    render(<SectionHeading title="来源" count={3} collapsible open={false} onToggle={onToggle} controls="sources" id="sources-title" level={2} />);
    const heading = screen.getByRole("heading", { level: 2 });
    expect(heading.id).toBe("sources-title");
    const button = screen.getByRole("button", { name: "来源3" });
    expect(heading.contains(button)).toBe(true);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("aria-controls")).toBe("sources");
    expect(button.querySelector(".ui-disclosure__chevron")?.getAttribute("data-open")).toBe("false");
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
