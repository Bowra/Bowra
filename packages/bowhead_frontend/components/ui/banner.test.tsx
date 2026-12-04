/**
 * Banner (controls standard canvas 反馈 · 提示条): a named region whose message alone is announced, actions outside the
 * live region, default icons per tone, and a close button that keeps focus on the page.
 */
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";

import { Banner } from "./banner";

afterEach(cleanup);

describe("Banner", () => {
  it("names its region with the title and announces only the message", () => {
    render(
      <Banner tone="warning" title="3 个文件还没建好索引" actions={<button type="button">重新建索引</button>}>
        智能体回答时暂时引用不到这 3 个文件。
      </Banner>,
    );
    const region = screen.getByRole("region", { name: "3 个文件还没建好索引" });
    expect(region.className).toBe("ui-banner ui-banner--page");
    expect(region.getAttribute("data-tone")).toBe("warning");
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("智能体回答时暂时引用不到这 3 个文件。");
    // The action sits outside the live region, so it is not read out with the message.
    expect(status.contains(screen.getByRole("button", { name: "重新建索引" }))).toBe(false);
    expect(region.querySelector(".ui-banner__icon svg")).not.toBeNull();
  });

  it("puts data-* attributes on the root region, keeping its own tone", () => {
    render(
      <Banner title="只读" tone="error" data-testid="read-only-banner" data-state="over_grace" data-tone="neutral">
        只能查看这个模板。
      </Banner>,
    );
    const region = screen.getByTestId("read-only-banner");
    expect(region).toBe(screen.getByRole("region", { name: "只读" }));
    expect(region.getAttribute("data-state")).toBe("over_grace");
    expect(region.getAttribute("data-tone")).toBe("error");
  });

  it("uses an alert for errors and no live region when announce is off", () => {
    const { rerender } = render(<Banner tone="error">「华东销售库」30 秒内没有响应。</Banner>);
    expect(screen.getByRole("alert").textContent).toContain("30 秒内没有响应");
    rerender(<Banner tone="info" announce="off">只能查看这个模板。</Banner>);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("draws no icon for neutral or when icon is null, and has an inline layout", () => {
    const { container, rerender } = render(<Banner>这里显示的是数据快照。</Banner>);
    expect(container.querySelector(".ui-banner__icon")).toBeNull();
    rerender(<Banner tone="success" icon={null} layout="inline">导入完成。</Banner>);
    expect(container.querySelector(".ui-banner__icon")).toBeNull();
    expect(container.querySelector(".ui-banner")?.className).toBe("ui-banner ui-banner--inline");
  });

  it("closes with a named button and moves focus to what follows instead of the page top", async () => {
    const onDismiss = vi.fn();
    function Page() {
      const [open, setOpen] = useState(true);
      return (
        <>
          {open ? (
            <Banner
              tone="success"
              onDismiss={() => {
                onDismiss();
                setOpen(false);
              }}
            >
              「合同库」导入完成。
            </Banner>
          ) : null}
          <button type="button">查看文件</button>
        </>
      );
    }
    renderIntl(<Page />);
    const close = screen.getByRole("button", { name: "关闭提示" });
    close.focus();
    fireEvent.click(close);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "关闭提示" })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "查看文件" })));
  });

  it("draws a text dismiss with the actions and still moves focus to what follows", async () => {
    function Page() {
      const [open, setOpen] = useState(true);
      return (
        <>
          {open ? (
            <Banner layout="strip" actions={<button type="button">复制文字</button>} onDismiss={() => setOpen(false)} dismissLabel="知道了" dismissAppearance="text">
              修改先留在这里，不会自动保存。
            </Banner>
          ) : null}
          <button type="button">第 1 页</button>
        </>
      );
    }
    const { container } = renderIntl(<Page />);
    const actions = container.querySelector(".ui-banner__actions");
    const dismiss = screen.getByRole("button", { name: "知道了" });
    expect(actions?.contains(dismiss)).toBe(true);
    expect(container.querySelector(".ui-banner__dismiss")).toBeNull();
    dismiss.focus();
    fireEvent.click(dismiss);
    expect(screen.queryByRole("button", { name: "知道了" })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "第 1 页" })));
  });
});
