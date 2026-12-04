/**
 * LoadMore (controls standard canvas 列表 · 加载更多): one request per press, the same busy button while loading, an
 * error line with Retry that takes the button's focus, diagnostics only for an error object, the end line, nothing
 * for a single batch, the announcement, focus on the first new row (retried while a virtualized list renders it), and
 * the always-touch row size.
 */
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";

vi.mock("@/components/error-notice", () => ({
  ErrorDiagnosticsInline: () => <span data-testid="diagnostics" />,
}));

import { LoadMore } from "./load-more";

afterEach(cleanup);

describe("LoadMore footer", () => {
  it("shows the progress and loads once per press, keeping the same busy button", () => {
    const onLoadMore = vi.fn();
    function Footer() {
      const [loading, setLoading] = useState(false);
      return (
        <LoadMore
          shown={50}
          total={236}
          hasMore
          loading={loading}
          onLoadMore={() => {
            onLoadMore();
            setLoading(true);
          }}
        />
      );
    }
    renderIntl(<Footer />);
    expect(document.querySelector(".ui-load-more__progress")?.textContent).toBe("显示 50 / 共 236 条");
    const button = screen.getByRole("button", { name: "加载更多" });
    fireEvent.click(button);
    const busy = screen.getByRole("button", { name: "正在加载…" });
    expect(busy).toBe(button);
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(busy.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(busy);
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it("explains a failure with Retry and keeps the caller's wording", () => {
    const onLoadMore = vi.fn();
    renderIntl(<LoadMore hasMore loading={false} error={new Error("x")} onLoadMore={onLoadMore} labels={{ failed: "没有加载出更多报告。" }} />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("没有加载出更多报告。");
    expect(screen.getByTestId("diagnostics")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it("draws no diagnostics for a bare failure flag, so nothing is fetched for them", () => {
    renderIntl(<LoadMore hasMore loading={false} error onLoadMore={() => undefined} />);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByTestId("diagnostics")).toBeNull();
  });

  it("moves focus from Load more to Retry when the batch fails, but leaves focus that moved elsewhere", () => {
    function Failing({ other }: { other?: boolean }) {
      const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
      return (
        <>
          <LoadMore hasMore loading={state === "loading"} error={state === "failed" || undefined} onLoadMore={() => setState("loading")} />
          <button type="button" onClick={() => setState("failed")}>
            失败
          </button>
          {other ? <input aria-label="别处" /> : null}
        </>
      );
    }
    renderIntl(<Failing />);
    const more = screen.getByRole("button", { name: "加载更多" });
    act(() => more.focus());
    fireEvent.click(more);
    // The response arrives with focus still on the busy button.
    act(() => screen.getByRole("button", { name: "失败" }).click());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "重试" }));
    cleanup();

    renderIntl(<Failing other />);
    const again = screen.getByRole("button", { name: "加载更多" });
    act(() => again.focus());
    fireEvent.click(again);
    const elsewhere = screen.getByRole("textbox", { name: "别处" });
    act(() => elsewhere.focus());
    act(() => screen.getByRole("button", { name: "失败" }).click());
    expect(document.activeElement).toBe(elsewhere);
  });

  it("ends with the end line, and draws nothing but the announcement for a single batch", () => {
    renderIntl(<LoadMore hasMore={false} loading={false} onLoadMore={() => undefined} endLabel="已显示全部 236 份" />);
    expect(document.querySelector(".ui-load-more__end")?.textContent).toBe("已显示全部 236 份");
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    renderIntl(<LoadMore hasMore={false} loading={false} onLoadMore={() => undefined} announcement="已加载 50 份" />);
    expect(document.querySelector(".ui-load-more")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("已加载 50 份");
  });
});

function Sessions() {
  const [items, setItems] = useState(["会话 1", "会话 2"]);
  const [loading, setLoading] = useState(false);
  return (
    <>
      {items.map((item) => (
        <a key={item} href="#" data-item={item}>
          {item}
        </a>
      ))}
      <LoadMore
        variant="row"
        hasMore={items.length < 4}
        loading={loading}
        onLoadMore={() => setLoading(true)}
        endLabel="没有更早的会话"
        focusFirstNew={() => document.querySelector<HTMLElement>('[data-item="会话 3"]')}
      />
      <button type="button" onClick={() => { setItems((list) => [...list, "会话 3", "会话 4"]); setLoading(false); }}>
        到达
      </button>
    </>
  );
}

describe("LoadMore row", () => {
  it("has an always-touch size, and an end line inside the row frame", () => {
    renderIntl(<LoadMore variant="row" size="touch" hasMore loading={false} onLoadMore={() => undefined} />);
    expect(document.querySelector(".ui-load-more")?.className).toBe("ui-load-more ui-load-more--row ui-load-more--touch");
    cleanup();
    // The footer has no row to size.
    renderIntl(<LoadMore size="touch" hasMore loading={false} onLoadMore={() => undefined} />);
    expect(document.querySelector(".ui-load-more")?.className).toBe("ui-load-more ui-load-more--footer");
    cleanup();
    renderIntl(<LoadMore variant="row" hasMore={false} loading={false} onLoadMore={() => undefined} endLabel="没有更早的会话" />);
    expect(document.querySelector(".ui-load-more--row > .ui-load-more__end")?.textContent).toBe("没有更早的会话");
  });

  it("retries focusing the first new row on the next frames, until a virtualized list renders it", async () => {
    let rendered = false;
    const row = document.createElement("a");
    row.href = "#";
    row.textContent = "会话 51";
    const getter = vi.fn(() => (rendered ? row : null));
    function List() {
      const [loading, setLoading] = useState(true);
      return (
        <>
          <LoadMore variant="row" hasMore loading={loading} onLoadMore={() => undefined} focusFirstNew={getter} />
          <button type="button" onClick={() => setLoading(false)}>
            到达
          </button>
        </>
      );
    }
    renderIntl(<List />);
    act(() => screen.getByRole("button", { name: "到达" }).click());
    expect(getter).toHaveBeenCalledTimes(1);
    expect(document.activeElement).not.toBe(row);
    // Two frames later the list has scrolled the row into its window.
    await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    document.body.appendChild(row);
    rendered = true;
    await act(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(document.activeElement).toBe(row);
    const calls = getter.mock.calls.length;
    // It stops once focused.
    await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    expect(getter.mock.calls.length).toBe(calls);
    row.remove();
  });

  it("gives up after five frames when the row never appears", async () => {
    const getter = vi.fn(() => null);
    function List() {
      const [loading, setLoading] = useState(true);
      return (
        <>
          <LoadMore variant="row" hasMore loading={loading} onLoadMore={() => undefined} focusFirstNew={getter} />
          <button type="button" onClick={() => setLoading(false)}>
            到达
          </button>
        </>
      );
    }
    renderIntl(<List />);
    act(() => screen.getByRole("button", { name: "到达" }).click());
    for (let frame = 0; frame < 8; frame += 1) await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    expect(getter).toHaveBeenCalledTimes(6);
  });

  it("is a quiet row that focuses the first new item when the batch arrives", () => {
    renderIntl(<Sessions />);
    const row = screen.getByRole("button", { name: "加载更多" });
    expect(row.className).toBe("ui-load-more__row");
    fireEvent.click(row);
    expect(screen.getByRole("button", { name: "正在加载…" }).getAttribute("aria-busy")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "到达" }));
    expect(document.activeElement?.textContent).toBe("会话 3");
    expect(document.querySelector(".ui-load-more__end")?.textContent).toBe("没有更早的会话");
  });
});
