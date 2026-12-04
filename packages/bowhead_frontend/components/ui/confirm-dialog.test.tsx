import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";

import { ConfirmDialog, useConfirmDialog } from "./confirm-dialog";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ConfirmDialog", () => {
  it("focuses the localized cancel button first, even when the body has controls", () => {
    renderIntl(
      <ConfirmDialog
        title="删除报告？"
        description="删除后无法恢复。"
        confirmLabel="删除报告"
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      >
        <input type="checkbox" aria-label="同时删除相关对话" />
      </ConfirmDialog>,
    );

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "取消" }));
  });

  it("is a dialog by default and an alertdialog when asked, with its eyebrow outside the name", () => {
    renderIntl(
      <ConfirmDialog title="永久删除？" eyebrow="无法撤销" role="alertdialog" confirmLabel="永久删除" onCancel={vi.fn()} onConfirm={vi.fn()} />,
    );
    const alert = screen.getByRole("alertdialog", { name: "永久删除？" });
    expect(alert.querySelector(".settings-dialog__eyebrow")?.textContent).toBe("无法撤销");
    cleanup();
    renderIntl(<ConfirmDialog title="删除报告？" confirmLabel="删除" onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "删除报告？" })).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("keeps an unavailable confirm focusable with its visible reason, and ignores presses on it", () => {
    const onConfirm = vi.fn();
    renderIntl(
      <ConfirmDialog
        title="清空已保存的记忆？"
        tone="primary"
        confirmLabel="清空"
        confirmDisabled
        confirmDisabledReason="现在没有可以清空的记忆。"
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    );
    const confirm = screen.getByRole("button", { name: "清空" });
    expect(confirm).toHaveAttribute("aria-disabled", "true");
    expect(confirm).not.toBeDisabled();
    expect(confirm).toHaveAccessibleDescription("现在没有可以清空的记忆。");
    expect(screen.getByText("现在没有可以清空的记忆。")).toBeVisible();
    fireEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("shows the confirm button's spinner while busy and keeps the dialog open on a backdrop click when asked", () => {
    const onCancel = vi.fn();
    renderIntl(
      <ConfirmDialog title="永久删除？" confirmLabel="正在删除…" busy={false} closeOnBackdrop={false} onCancel={onCancel} onConfirm={vi.fn()} />,
    );
    const backdrop = screen.getByRole("dialog").closest<HTMLElement>("[data-settings-dialog-portal]")!;
    fireEvent.pointerDown(backdrop);
    fireEvent.click(backdrop);
    expect(onCancel).not.toHaveBeenCalled();
    cleanup();
    renderIntl(<ConfirmDialog title="永久删除？" confirmLabel="正在删除…" busy onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.getByRole("button", { name: "正在删除…" })).toHaveAttribute("aria-busy", "true");
  });
});

describe("useConfirmDialog", () => {
  function Harness({ onResult }: { onResult: (ok: boolean) => void }) {
    const { confirm, dialog } = useConfirmDialog();
    return (
      <>
        <button
          type="button"
          onClick={() => void confirm({ title: "Remove it?", confirmLabel: "Remove" }).then(onResult)}
        >
          Open
        </button>
        {dialog}
      </>
    );
  }

  it("resolves false on cancel and true on confirm", async () => {
    const onResult = vi.fn();
    renderIntl(<Harness onResult={onResult} />, { locale: "en-US" });

    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    });
    expect(onResult).toHaveBeenLastCalledWith(false);
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    });
    expect(onResult).toHaveBeenLastCalledWith(true);
  });
});
