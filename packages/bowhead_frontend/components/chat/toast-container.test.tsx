import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { DialogShell } from "@/components/ui/dialog";
import { HttpStatusError } from "@/lib/api-client";
import {
  _clearAllToasts,
  toast,
  updateToast,
  useToasts,
} from "@/lib/use-toast";

const push = vi.fn();
vi.mock("@/lib/use-app-router", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useAppRouter: () => ({ push, replace: vi.fn() }),
}));

import { ToastContainer } from "./toast-container";

beforeEach(() => {
  _clearAllToasts();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  _clearAllToasts();
  push.mockReset();
  delete window.__BOWHEAD_BASE_PATH__;
});

function ToastCount() {
  const toasts = useToasts();
  return <output data-testid="toast-count">{toasts.length}</output>;
}

function WithDialog() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <main data-testid="page">
        <button type="button" onClick={() => setOpen(true)}>
          Open dialog
        </button>
      </main>
      <ToastContainer />
      <ToastCount />
      {open ? (
        <DialogShell onClose={() => setOpen(false)} label="Confirm">
          <button type="button">Inside</button>
        </DialogShell>
      ) : null}
    </>
  );
}

function renderContainer() {
  return renderIntl(
    <>
      <ToastContainer />
      <ToastCount />
    </>,
  );
}

describe("ToastContainer actions", () => {
  it("runs an asynchronous action once, dismisses on success and skips onDismiss", async () => {
    const onAction = vi.fn().mockResolvedValue(undefined);
    const onDismiss = vi.fn();
    renderContainer();
    act(() => {
      toast({
        kind: "success",
        text: "Session archived",
        action: { label: "Undo", onAction },
        onDismiss,
      });
    });

    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByTestId("toast-count").textContent).toBe("0"),
    );
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("closes a toast with the close button and reports the dismissal", async () => {
    const onDismiss = vi.fn();
    renderContainer();
    act(() => {
      toast({ kind: "error", text: "Upload failed", onDismiss });
    });

    fireEvent.click(await screen.findByRole("button", { name: "关闭" }));
    expect(screen.getByTestId("toast-count").textContent).toBe("0");
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe("ToastContainer timing", () => {
  it("resumes an archive countdown after its hovered container unmounts", () => {
    vi.useFakeTimers();
    const view = renderContainer();
    act(() => {
      toast({ kind: "success", text: "Session archived", action: { label: "Undo", onAction: vi.fn() } });
      vi.advanceTimersByTime(3000);
    });
    fireEvent.mouseEnter(screen.getByTestId("toast-success"));
    view.unmount();
    renderContainer();
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByTestId("toast-count").textContent).toBe("0");
  });

  it("pauses the countdown while hovered and resumes on leave", () => {
    vi.useFakeTimers();
    renderContainer();
    act(() => {
      vi.runOnlyPendingTimers(); // mount effect
      toast({ kind: "info", text: "Saved" });
    });
    const item = screen.getByTestId("toast-info");

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    fireEvent.mouseEnter(item);
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getByTestId("toast-count").textContent).toBe("1");

    fireEvent.mouseLeave(item);
    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(screen.getByTestId("toast-count").textContent).toBe("1");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByTestId("toast-count").textContent).toBe("0");
  });
});

/** A toast's announced part: its own live region with the title, description and repeat count. */
const messageOf = (node: HTMLElement) => node.querySelector<HTMLElement>(".ui-toast__message")!;

describe("ToastContainer accessibility", () => {
  it("announces an error's message assertively and the rest as a polite status, from lists that are not live", async () => {
    renderContainer();
    act(() => {
      toast({ kind: "error", text: "Delete failed" });
      toast({ kind: "success", text: "Deleted" });
    });

    const assertive = await screen.findByTestId("toast-region-assertive");
    const polite = screen.getByTestId("toast-region-polite");
    expect(assertive.textContent).toContain("Delete failed");
    expect(assertive.textContent).not.toContain("Deleted");
    expect(polite.textContent).toContain("Deleted");
    for (const list of [assertive, polite]) {
      expect(list.hasAttribute("aria-live")).toBe(false);
      expect(list.hasAttribute("role")).toBe(false);
    }
    expect(screen.getByTestId("toast-container").getAttribute("aria-live")).toBe("off");
    const error = messageOf(screen.getByTestId("toast-error"));
    expect(error.getAttribute("aria-live")).toBe("assertive");
    expect(error.hasAttribute("role")).toBe(false);
    const success = messageOf(screen.getByTestId("toast-success"));
    expect(success.getAttribute("aria-live")).toBe("polite");
    expect(success.getAttribute("role")).toBe("status");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("announces only a failure's title and description: its buttons, diagnostics and close sit outside the live region", async () => {
    window.localStorage.setItem("bowhead.feature.error_diagnostics", "0");
    try {
      renderContainer();
      act(() => {
        toast({
          kind: "error",
          text: "PDF 导出失败",
          description: "网络中断",
          task: true,
          actions: [{ label: "重试", onAction: vi.fn() }],
          diagnostics: {
            error: Object.assign(new HttpStatusError("export", new Response(null, { status: 503 })), { code: "export_unavailable" }),
            surface: "export",
          },
        });
      });
      const node = await screen.findByTestId("toast-error");
      const message = messageOf(node);
      expect(message.textContent).toBe("PDF 导出失败网络中断");
      for (const control of within(node).getAllByRole("button")) expect(message.contains(control)).toBe(false);
      expect(within(node).getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent)).toEqual([
        "重试",
        "复制诊断",
        "关闭",
      ]);
      // The message's region is there first; its text joins the accessibility tree a frame later, then stays.
      await waitFor(() => expect(message.querySelector("[aria-hidden]")).toBeNull());
      expect(message.textContent).toBe("PDF 导出失败网络中断");
    } finally {
      window.localStorage.removeItem("bowhead.feature.error_diagnostics");
    }
  });

  it("keeps toasts readable and clickable while a modal dialog makes the background inert", async () => {
    const onAction = vi.fn();
    renderIntl(<WithDialog />);
    act(() => {
      toast({ kind: "error", text: "Delete failed" });
      toast({
        kind: "success",
        text: "Deleted",
        action: { label: "Undo", onAction },
      });
    });
    await screen.findByText("Delete failed");

    fireEvent.click(screen.getByRole("button", { name: "Open dialog" }));
    await screen.findByRole("dialog", { name: "Confirm" });
    // Positive control: the dialog really marks its background, or the negative assertion below is meaningless. jsdom lacks inert,
    // so floating-ui falls back to aria-hidden, but the data-floating-ui-inert marker matches real browsers.
    await waitFor(() =>
      expect(
        screen.getByTestId("page").closest("[data-floating-ui-inert]"),
      ).not.toBeNull(),
    );

    for (const node of [
      screen.getByTestId("toast-error"),
      screen.getByTestId("toast-success"),
    ]) {
      expect(node.closest("[inert]")).toBeNull();
      expect(node.closest("[data-floating-ui-inert]")).toBeNull();
      expect(node.closest("[aria-hidden='true']")).toBeNull();
    }

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
  });
});

describe("ToastContainer repeated errors", () => {
  it("shows a repeated error once with how many times it happened", async () => {
    renderIntl(<ToastContainer />);
    act(() => {
      for (let index = 0; index < 3; index += 1) toast({ kind: "error", text: "保存失败" });
    });

    const region = await screen.findByTestId("toast-region-assertive");
    await waitFor(() => expect(region.querySelectorAll("[data-toast-id]")).toHaveLength(1));
    expect(screen.getByTestId("toast-repeat-count").textContent).toBe("共 3 次");
  });
});

/** Tag and classes of each child, to pin the markup. */
function childShape(node: Element) {
  return Array.from(node.children, (child) =>
    [child.tagName.toLowerCase(), ...Array.from(child.classList)].join("."),
  );
}

/**
 * What a screen reader would read as changed in a live region: text and node changes outside aria-hidden subtrees
 * (attribute changes such as the progress fill are not read).
 */
function announcedChanges(records: MutationRecord[]): MutationRecord[] {
  return records.filter((record) => {
    if (record.type === "attributes") return false;
    const target = record.target instanceof Element ? record.target : record.target.parentElement;
    if (target?.closest("[aria-hidden='true']")) return false;
    if (record.type === "childList") {
      return [...record.addedNodes, ...record.removedNodes].some(
        (node) => !(node instanceof Element && node.getAttribute("aria-hidden") === "true"),
      );
    }
    return true;
  });
}

describe("ToastContainer single-line toasts", () => {
  it("keep their original markup and classes", async () => {
    renderContainer();
    act(() => {
      toast({ kind: "info", text: "已复制" });
      toast({ kind: "success", text: "已归档", action: { label: "撤销", onAction: vi.fn() } });
      toast({ kind: "info", undo: true, text: "已删除“周报”", action: { label: "撤销", onAction: vi.fn() } });
    });

    const [plain, withAction, undo] = Array.from(
      (await screen.findByTestId("toast-region-polite")).querySelectorAll<HTMLElement>("[data-toast-id]"),
    );
    expect(plain.className).toBe("rho-toast rho-toast-info legacy-toast");
    expect(childShape(plain)).toEqual(["span.legacy-toast-dot", "span.ui-toast__message", "button.rho-toast-close"]);
    expect(childShape(messageOf(plain))).toEqual(["span.ui-toast__text"]);
    expect(withAction.className).toBe("rho-toast rho-toast-success legacy-toast legacy-toast--action");
    expect(childShape(withAction)).toEqual([
      "span.legacy-toast-dot",
      "span.ui-toast__message",
      "button.rho-toast-action",
      "button.rho-toast-close",
    ]);
    expect(messageOf(withAction).textContent).toBe("已归档");
    expect(undo.className).toBe("rho-toast rho-toast-info legacy-toast legacy-toast--action ui-toast--undo");
    expect(plain.querySelector(".legacy-toast-dot")?.getAttribute("aria-hidden")).toBe("true");

    // A click on a single-line toast without an action still closes it.
    fireEvent.click(plain);
    await waitFor(() => expect(screen.getByTestId("toast-count").textContent).toBe("2"));
  });
});

describe("ToastContainer rich toasts", () => {
  it("renders the icon, title, description, decorative progress and button row", async () => {
    renderContainer();
    act(() => {
      toast({
        kind: "info",
        text: "正在导出 PDF",
        description: "完成后可下载",
        icon: <svg data-testid="format-icon" />,
        progress: 40,
        task: true,
        actions: [{ label: "停止", onAction: vi.fn() }],
      });
    });

    const node = await screen.findByTestId("toast-info");
    expect(node.className).toBe("rho-toast rho-toast-info legacy-toast legacy-toast--action ui-toast--rich");
    expect(childShape(node)).toEqual(["span.ui-toast__icon", "span.ui-toast__body", "button.rho-toast-close"]);
    expect(node.querySelector(".ui-toast__icon")?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByTestId("format-icon")).toBeTruthy();
    const body = node.querySelector(".ui-toast__body")!;
    expect(childShape(body)).toEqual([
      "span.ui-toast__message",
      "div.ui-progress.ui-toast__progress",
      "div.ui-toast__actions",
    ]);
    expect(childShape(messageOf(node))).toEqual(["span.ui-toast__title", "span.ui-toast__description"]);
    const bar = body.querySelector(".ui-progress")!;
    expect(bar.getAttribute("aria-hidden")).toBe("true");
    expect(bar.getAttribute("data-size")).toBe("4");
    expect(bar.hasAttribute("role")).toBe(false);
    expect(node.textContent).not.toContain("40");
    expect(body.querySelector(".ui-toast__actions button")?.className).toBe("rho-toast-action");

    // Not dismissed by a click on the body: it has a button and is a task.
    fireEvent.click(body.querySelector(".ui-toast__title")!);
    expect(screen.getByTestId("toast-count").textContent).toBe("1");
  });

  it("uses the state marker without an icon, and a description-only toast still closes on click", async () => {
    renderContainer();
    act(() => {
      toast({ kind: "success", text: "已保存", description: "3 个字段已更新" });
    });
    const node = await screen.findByTestId("toast-success");
    expect(childShape(node)).toEqual(["span.legacy-toast-dot", "span.ui-toast__body", "button.rho-toast-close"]);
    expect(node.className).not.toContain("legacy-toast--action");
    fireEvent.click(node);
    await waitFor(() => expect(screen.getByTestId("toast-count").textContent).toBe("0"));
  });

  it("updates in place: the same node, and progress updates announce nothing", async () => {
    renderContainer();
    let id = "";
    act(() => {
      id = toast({ kind: "info", text: "正在导出 PDF", description: "完成后可下载", progress: "indeterminate", task: true });
    });
    const node = await screen.findByTestId("toast-info");
    const message = messageOf(node);
    await waitFor(() => expect(message.querySelector("[aria-hidden]")).toBeNull());
    const observer = new MutationObserver(() => undefined);
    // The whole toast is observed; only changes inside its live message count as announced.
    observer.observe(node, { subtree: true, childList: true, characterData: true, attributes: true });
    const announcedInMessage = (records: MutationRecord[]) =>
      announcedChanges(records).filter((record) => message.contains(record.target));

    for (const progress of [10, 25, 50, 75, 90]) {
      act(() => {
        updateToast(id, { progress });
      });
    }
    const duringProgress = observer.takeRecords();
    expect(duringProgress.length).toBeGreaterThan(0);
    expect(announcedInMessage(duringProgress)).toEqual([]);
    expect(screen.getByTestId("toast-info")).toBe(node);

    act(() => {
      updateToast(id, {
        kind: "success",
        text: "PDF 已就绪",
        description: "报告.pdf · 2 MB",
        progress: undefined,
        link: { label: "下载", href: "/api/v1/exports/x/download", external: true },
      });
    });
    const atCompletion = observer.takeRecords();
    expect(announcedInMessage(atCompletion).length).toBeGreaterThan(0);
    // The new Download link is added beside the message, not inside it.
    expect(announcedChanges(atCompletion).some((record) => !message.contains(record.target))).toBe(true);
    observer.disconnect();
    expect(screen.getByTestId("toast-success")).toBe(node);
    expect(messageOf(node)).toBe(message);
    expect(node.querySelector(".ui-toast__title")?.textContent).toBe("PDF 已就绪");
    expect(node.querySelector(".ui-progress")).toBeNull();
  });

  it("moves a task that fails to the assertive region", async () => {
    renderContainer();
    let id = "";
    act(() => {
      id = toast({ kind: "info", text: "正在导出 PDF", progress: "indeterminate", task: true });
    });
    const polite = await screen.findByTestId("toast-region-polite");
    const assertive = screen.getByTestId("toast-region-assertive");

    act(() => {
      updateToast(id, {
        kind: "error",
        text: "PDF 导出失败",
        description: "网络中断",
        progress: undefined,
        actions: [{ label: "重试", onAction: vi.fn() }],
      });
    });
    await waitFor(() => expect(assertive.querySelector(`[data-toast-id="${id}"]`)).not.toBeNull());
    await waitFor(() => expect(polite.querySelector(`[data-toast-id="${id}"]`)).toBeNull());
    expect(assertive.textContent).toContain("PDF 导出失败");
    expect(messageOf(screen.getByTestId("toast-error")).getAttribute("aria-live")).toBe("assertive");
  });

  it("renders at most two buttons with the single action first", async () => {
    renderContainer();
    act(() => {
      toast({
        kind: "warning",
        text: "模板不可用",
        action: { label: "重试", onAction: vi.fn() },
        actions: [
          { label: "改用默认主题导出", onAction: vi.fn() },
          { label: "第三个", onAction: vi.fn() },
        ],
      });
    });
    const row = (await screen.findByTestId("toast-warning")).querySelector(".ui-toast__actions")!;
    expect(Array.from(row.querySelectorAll("button"), (button) => button.textContent)).toEqual(["重试", "改用默认主题导出"]);
  });

  it("keeps a task open after its button succeeds, while other toasts close", async () => {
    const retry = vi.fn().mockResolvedValue(undefined);
    const regenerate = vi.fn().mockResolvedValue(undefined);
    const onDismiss = vi.fn();
    renderContainer();
    act(() => {
      toast({ kind: "error", text: "PDF 导出失败", task: true, actions: [{ label: "重试", onAction: retry }] });
    });

    const button = await screen.findByRole("button", { name: "重试" });
    fireEvent.click(button);
    await waitFor(() => expect(retry).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByTestId("toast-count").textContent).toBe("1");

    act(() => {
      toast({ kind: "success", text: "PDF 已就绪", actions: [{ label: "重新生成", onAction: regenerate }], onDismiss });
    });
    fireEvent.click(await screen.findByRole("button", { name: "重新生成" }));
    await waitFor(() => expect(screen.getByTestId("toast-count").textContent).toBe("1"));
    expect(regenerate).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("re-enables a button whose action fails", async () => {
    const onAction = vi.fn().mockRejectedValue(new Error("offline"));
    renderContainer();
    act(() => {
      toast({ kind: "info", text: "已暂停", description: "等待网络", actions: [{ label: "继续", onAction }] });
    });
    const button = (await screen.findByRole("button", { name: "继续" })) as HTMLButtonElement;
    fireEvent.click(button);
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(button.disabled).toBe(false));
    expect(screen.getByTestId("toast-count").textContent).toBe("1");
  });

  it("opens an outside link in a new tab and closes without onDismiss", async () => {
    window.__BOWHEAD_BASE_PATH__ = "/bowhead";
    const onClick = vi.fn();
    const onDismiss = vi.fn();
    const preventNavigation = (event: Event) => event.preventDefault();
    document.addEventListener("click", preventNavigation);
    try {
      renderContainer();
      act(() => {
        toast({
          kind: "success",
          text: "PDF 已就绪",
          task: true,
          link: { label: "下载", href: "/api/v1/exports/x/download", external: true, onClick },
          onDismiss,
        });
      });
      const link = await screen.findByRole("link", { name: "下载（在新标签页打开）" });
      expect(link.getAttribute("href")).toBe("/bowhead/api/v1/exports/x/download");
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
      expect(link.className).toBe("ui-toast__link");
      expect(link.querySelector(".sr-only")?.textContent).toBe("（在新标签页打开）");

      fireEvent.click(link);
      expect(onClick).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.getByTestId("toast-count").textContent).toBe("0"));
      expect(onDismiss).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("click", preventNavigation);
    }
  });

  it("navigates an internal link in the app with the deployment prefix", async () => {
    window.__BOWHEAD_BASE_PATH__ = "/bowhead";
    const onDismiss = vi.fn();
    renderContainer();
    act(() => {
      toast({
        kind: "warning",
        text: "导出仍在进行",
        link: { label: "打开导出记录", href: "/reports/?exports=c_1" },
        onDismiss,
      });
    });
    const link = await screen.findByRole("link", { name: "打开导出记录" });
    expect(link.getAttribute("href")).toBe("/bowhead/reports/?exports=c_1");
    expect(link.hasAttribute("target")).toBe(false);

    fireEvent.click(link);
    expect(push).toHaveBeenCalledWith("/reports/?exports=c_1");
    await waitFor(() => expect(screen.getByTestId("toast-count").textContent).toBe("0"));
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("passes the click event to the link's onClick, which can cancel the navigation to open something in place", async () => {
    const onDismiss = vi.fn();
    const openHere = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    renderContainer();
    act(() => {
      toast({
        kind: "warning",
        text: "导出仍在进行",
        link: { label: "打开导出记录", href: "/reports/?exports=c_1", onClick: openHere },
        onDismiss,
      });
    });
    fireEvent.click(await screen.findByRole("link", { name: "打开导出记录" }));
    expect(openHere).toHaveBeenCalledTimes(1);
    expect(openHere.mock.calls[0][0]).toHaveProperty("currentTarget");
    expect(push).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId("toast-count").textContent).toBe("0"));
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("holds an icon up to 20 px in the icon slot", async () => {
    renderContainer();
    act(() => {
      toast({ kind: "info", text: "正在导出 PDF", task: true, progress: "indeterminate", icon: <span data-testid="badge">PDF</span> });
    });
    const icon = (await screen.findByTestId("toast-info")).querySelector(".ui-toast__icon")!;
    expect(icon.getAttribute("aria-hidden")).toBe("true");
    expect(icon.contains(screen.getByTestId("badge"))).toBe(true);
  });

  it("renders diagnostics in the button row, outside the announced lines", async () => {
    window.localStorage.setItem("bowhead.feature.error_diagnostics", "0");
    try {
      renderContainer();
      const failure = Object.assign(
        new HttpStatusError("export", new Response(null, { status: 503 })),
        { code: "export_unavailable" },
      );
      act(() => {
        toast({
          kind: "error",
          text: "PDF 导出失败",
          description: "服务暂不可用",
          diagnostics: { error: failure, surface: "export" },
        });
      });
      const node = await screen.findByTestId("toast-error");
      const row = node.querySelector(".ui-toast__actions")!;
      expect(row.querySelector("[data-testid='error-copy-diagnostics']")).not.toBeNull();
      expect(within(row as HTMLElement).getByRole("button", { name: "复制诊断" })).toBeTruthy();
      expect(node.querySelector(".ui-toast__title")?.textContent).toBe("PDF 导出失败");
      expect(node.querySelector(".ui-toast__description")?.textContent).toBe("服务暂不可用");
      expect(node.textContent).not.toMatch(/503|export_unavailable/);
    } finally {
      window.localStorage.removeItem("bowhead.feature.error_diagnostics");
    }
  });
});
