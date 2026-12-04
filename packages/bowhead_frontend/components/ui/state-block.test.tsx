/**
 * EmptyState and the canvas StateBlock (controls standard canvas 反馈 · 空状态): the title and body are the only live
 * region, actions keep focus while busy, kinds pick icons, layouts pick the frame, and StateBlock keeps its canvas props.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const push = vi.fn();
vi.mock("@/lib/use-app-router", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useAppRouter: () => ({ push, replace: vi.fn() }),
}));

import { EmptyState, StateBlock } from "./state-block";

afterEach(cleanup);

describe("EmptyState", () => {
  it("replaces a page's content with a card whose h2 and body are the live region, actions outside it", () => {
    const retry = vi.fn();
    const { container } = render(
      <EmptyState
        kind="error"
        title="报告列表没有加载出来"
        body="服务器 30 秒内没有返回结果，你的报告没有丢失。"
        primaryAction={{ label: "重试", onClick: retry }}
        aside={<button type="button">复制诊断信息</button>}
      />,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toBe("ui-state ui-state--page");
    expect(root.getAttribute("data-kind")).toBe("error");
    const alert = screen.getByRole("alert");
    expect(screen.getByRole("heading", { level: 2, name: "报告列表没有加载出来" })).toBeTruthy();
    expect(alert.textContent).toBe("报告列表没有加载出来服务器 30 秒内没有返回结果，你的报告没有丢失。");
    expect(alert.contains(screen.getByRole("button", { name: "重试" }))).toBe(false);
    expect(alert.contains(screen.getByRole("button", { name: "复制诊断信息" }))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("puts data-testid on the root in every layout", () => {
    const { rerender } = render(<EmptyState title="还没有报告" data-testid="reports-empty" />);
    expect(screen.getByTestId("reports-empty").className).toBe("ui-state ui-state--page");
    rerender(<EmptyState layout="inline" title="还没有报告" data-testid="reports-empty" />);
    expect(screen.getByTestId("reports-empty").className).toBe("ui-state ui-state--inline");
  });

  it("is not announced when empty on arrival, and politely announced after a filter", () => {
    const { rerender } = render(<EmptyState title="还没有报告" body="在对话里让智能体写的报告会出现在这里。" announce="off" />);
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<EmptyState kind="no-match" title="没有符合条件的报告" />);
    expect(screen.getByRole("status").textContent).toBe("没有符合条件的报告");
  });

  it("orders the secondary actions before the primary one and keeps a busy action focusable", () => {
    const check = vi.fn();
    render(
      <EmptyState
        kind="error"
        layout="plain"
        title="草稿没有生成"
        secondaryActions={[{ label: "检查状态", onClick: check, busy: true }]}
        primaryAction={{ label: "返回对话", onClick: () => {} }}
      />,
    );
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["检查状态", "返回对话"]);
    const busy = buttons[0];
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(busy.getAttribute("aria-disabled")).toBe("true");
    expect(busy.hasAttribute("disabled")).toBe(false);
    fireEvent.click(busy);
    expect(check).not.toHaveBeenCalled();
    expect(screen.getByRole("strong")).toBeTruthy();
  });

  it("draws the kind's icon, a spinner while loading, nothing with icon=null, and an inline line without icon", () => {
    const { container, rerender } = render(<EmptyState kind="forbidden" title="没有权限查看「合同库」" />);
    expect(container.querySelector(".ui-state__icon svg")).not.toBeNull();
    rerender(<EmptyState kind="loading" title="正在准备预览" />);
    expect(container.querySelector(".ui-state__spinner")).not.toBeNull();
    rerender(<EmptyState title="还没有运行记录" icon={null} layout="list" />);
    expect(container.querySelector(".ui-state__icon")).toBeNull();
    rerender(<EmptyState layout="inline" title="还没有运行记录。" body="下一次运行：12 月 1 日 09:00。" />);
    const line = container.firstElementChild as HTMLElement;
    // A div with no margin of its own, so one page class places it.
    expect(line.tagName).toBe("DIV");
    expect(line.textContent).toBe("还没有运行记录。 下一次运行：12 月 1 日 09:00。");
  });

  it("puts an inline line's one small action after it, outside the announced line", () => {
    const retry = vi.fn();
    const { container } = render(
      <EmptyState
        kind="error"
        layout="inline"
        className="picker-row"
        title="没有加载出个人文件。"
        primaryAction={{ label: "重试", onClick: retry }}
      />,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toBe("ui-state ui-state--inline picker-row");
    expect(root.hasAttribute("role")).toBe(false);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("没有加载出个人文件。");
    const button = screen.getByRole("button", { name: "重试" });
    expect(alert.contains(button)).toBe(false);
    expect(button.className).toContain("settings-button--secondary");
    expect(button.className).toContain("settings-button--sm");
    fireEvent.click(button);
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe("StateBlock (canvas object bodies)", () => {
  it("keeps the canvas props: tone maps to the kind, plain layout, several secondary actions and a note", () => {
    const { container } = render(
      <StateBlock
        tone="progress"
        title="正在生成"
        secondaryActions={[{ label: "检查状态", onClick: () => {} }, { label: "在对话里重新生成", onClick: () => {} }]}
        note="本次用量 12 点"
      />,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toBe("ui-state ui-state--plain");
    expect(root.getAttribute("data-kind")).toBe("loading");
    expect(root.querySelector(".ui-state__spinner")).not.toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(2);
    expect(root.querySelector(".ui-state__aside")?.textContent).toBe("本次用量 12 点");
    cleanup();
    render(<StateBlock tone="error" title="草稿没有打开" />);
    expect(screen.getByRole("alert").textContent).toBe("草稿没有打开");
  });

  it("renders a next step that is a place as a real link, inert while busy", () => {
    cleanup();
    window.__BOWHEAD_BASE_PATH__ = "/bowhead";
    render(<EmptyState kind="empty" title="还没有雇用智能体" primaryAction={{ label: "去市场", href: "/agents/marketplace/" }} />);
    const link = screen.getByRole("link", { name: "去市场" });
    expect(link.getAttribute("href")).toBe("/bowhead/agents/marketplace/");
    fireEvent.click(link);
    expect(push).toHaveBeenCalledWith("/agents/marketplace/");
    cleanup();
    render(<EmptyState kind="empty" title="还没有雇用智能体" primaryAction={{ label: "去市场", href: "/agents/marketplace/", busy: true }} />);
    const busy = screen.getByRole("link", { name: "去市场" });
    expect(busy.hasAttribute("href")).toBe(false);
    expect(busy.getAttribute("aria-disabled")).toBe("true");
    delete window.__BOWHEAD_BASE_PATH__;
  });
});
