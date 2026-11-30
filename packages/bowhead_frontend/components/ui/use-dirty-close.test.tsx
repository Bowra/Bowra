/**
 * Dialog leave guard (config-form tech design §5.3): closing a clean form closes at once; a dirty form asks
 * 「放弃这些修改？」 first (继续编辑 keeps it open, 放弃修改 closes); the browser asks before unload while dirty.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";

import { appNavigationAllowed } from "@/lib/use-app-router";

import { useDirtyCloseGuard, usePageLeaveGuard } from "./use-dirty-close";

afterEach(() => {
  cleanup();
});

function Harness({ dirty, onClose }: { dirty: boolean; onClose: () => void }) {
  const { requestClose, guardDialog } = useDirtyCloseGuard(dirty, onClose);
  return (
    <>
      <button type="button" onClick={requestClose}>
        关闭
      </button>
      {guardDialog}
    </>
  );
}

const unloadBlocked = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

describe("useDirtyCloseGuard", () => {
  it("closes a clean form without asking and leaves unload alone", () => {
    const onClose = vi.fn();
    renderIntl(<Harness dirty={false} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(unloadBlocked()).toBe(false);
  });

  it("asks before discarding changes", async () => {
    const onClose = vi.fn();
    renderIntl(<Harness dirty onClose={onClose} />);
    expect(unloadBlocked()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    screen.getByRole("dialog", { name: "放弃这些修改？" });
    fireEvent.click(screen.getByRole("button", { name: "继续编辑" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "放弃这些修改？" })).toBeNull());
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    fireEvent.click(await screen.findByRole("button", { name: "放弃修改" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});

function PageHarness({ dirty }: { dirty: boolean }) {
  return <>{usePageLeaveGuard(dirty)}</>;
}

describe("usePageLeaveGuard", () => {
  it("lets an in-app navigation through while the page is clean", () => {
    const proceed = vi.fn();
    renderIntl(<PageHarness dirty={false} />);
    expect(appNavigationAllowed("/team/settings/", proceed)).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("holds an in-app navigation with unsaved changes until 放弃修改", async () => {
    const proceed = vi.fn();
    renderIntl(<PageHarness dirty />);

    expect(appNavigationAllowed("/team/settings/", proceed)).toBe(false);
    fireEvent.click(await screen.findByRole("button", { name: "继续编辑" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "放弃这些修改？" })).toBeNull());
    expect(proceed).not.toHaveBeenCalled();

    expect(appNavigationAllowed("/team/settings/", proceed)).toBe(false);
    fireEvent.click(await screen.findByRole("button", { name: "放弃修改" }));
    await waitFor(() => expect(proceed).toHaveBeenCalledTimes(1));
  });
});
