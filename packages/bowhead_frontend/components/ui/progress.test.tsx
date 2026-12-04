/**
 * ProgressBar / Meter (controls standard canvas 反馈 · 进度条): a named bar with the value clamped to the range, an
 * unknown total that omits aria-valuenow, a decorative bar hidden beside text that already says it, a meter for
 * quantities, and the Banner's decorative edge bar.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { Banner } from "./banner";
import { Meter, ProgressBar } from "./progress";

afterEach(cleanup);

const fillWidth = (bar: HTMLElement) => (bar.querySelector(".ui-progress__fill") as HTMLElement).style.getPropertyValue("--ui-progress");

describe("ProgressBar", () => {
  it("names the bar and reports a known value against the range, 4 high by default", () => {
    render(<ProgressBar value={63} label="上传 采购合同模板.docx" valueText="已上传 2.4 / 3.8 MB" />);
    const bar = screen.getByRole("progressbar", { name: "上传 采购合同模板.docx" });
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(bar.getAttribute("aria-valuenow")).toBe("63");
    expect(bar.getAttribute("aria-valuetext")).toBe("已上传 2.4 / 3.8 MB");
    expect(bar.className).toBe("ui-progress");
    expect(bar.dataset.size).toBe("4");
    expect(bar.dataset.tone).toBe("accent");
    expect(bar.hasAttribute("data-indeterminate")).toBe(false);
    expect(fillWidth(bar)).toBe("63%");
  });

  it("clamps the value into 0..max and the maximum to at least 1", () => {
    const { rerender } = render(<ProgressBar value={130} max={120} label="评测运行" />);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("120");
    expect(fillWidth(screen.getByRole("progressbar"))).toBe("100%");
    rerender(<ProgressBar value={-4} max={0} label="评测运行" />);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuemax")).toBe("1");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("0");
  });

  it("sweeps without aria-valuenow while the total is unknown, instead of reporting 0", () => {
    render(<ProgressBar label="正在导出 PDF" />);
    const bar = screen.getByRole("progressbar", { name: "正在导出 PDF" });
    expect(bar.hasAttribute("aria-valuenow")).toBe(false);
    expect(bar.dataset.indeterminate).toBe("true");
    expect(fillWidth(bar)).toBe("");
  });

  it("hides a decorative bar and keeps the tone, size and edge placement", () => {
    const { container } = render(<ProgressBar decorative value={30} tone="danger" size={2} placement="edge" className="slot" />);
    const bar = container.firstElementChild as HTMLElement;
    expect(bar.getAttribute("aria-hidden")).toBe("true");
    expect(bar.hasAttribute("role")).toBe(false);
    expect(bar.hasAttribute("aria-label")).toBe(false);
    expect(bar.className).toBe("ui-progress ui-progress--edge slot");
    expect(bar.dataset.tone).toBe("danger");
    expect(bar.dataset.size).toBe("2");
  });
});

describe("Meter", () => {
  it("is a meter with the level as its tone", () => {
    render(<Meter value={46} max={50} level="low" label="本月导出次数" valueText="已用 46 / 50 次" />);
    const meter = screen.getByRole("meter", { name: "本月导出次数" });
    expect(meter.getAttribute("aria-valuenow")).toBe("46");
    expect(meter.dataset.tone).toBe("warning");
    expect(fillWidth(meter)).toBe("92%");
  });
});

describe("Banner progress", () => {
  it("draws a decorative 2px edge bar and leaves the numbers to the message", () => {
    const { container, rerender } = render(<Banner progress={40}>已核对 12 / 30 个单元格</Banner>);
    const banner = container.querySelector(".ui-banner") as HTMLElement;
    expect(banner.hasAttribute("data-progress")).toBe(true);
    const bar = banner.querySelector(".ui-progress") as HTMLElement;
    expect(bar.getAttribute("aria-hidden")).toBe("true");
    expect(bar.className).toBe("ui-progress ui-progress--edge");
    expect(bar.dataset.size).toBe("2");
    expect(fillWidth(bar)).toBe("40%");
    expect(screen.queryByRole("progressbar")).toBeNull();
    rerender(<Banner progress="indeterminate">正在核对文档矩阵</Banner>);
    expect((container.querySelector(".ui-progress") as HTMLElement).dataset.indeterminate).toBe("true");
    rerender(<Banner>正在核对文档矩阵</Banner>);
    expect(container.querySelector(".ui-progress")).toBeNull();
    expect(container.querySelector(".ui-banner")!.hasAttribute("data-progress")).toBe(false);
  });
});
