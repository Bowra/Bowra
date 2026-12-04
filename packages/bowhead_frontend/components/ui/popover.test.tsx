/**
 * Popover (controls standard canvas 浮层 · 气泡): a click-opened, non-modal surface named by its heading; Esc and a press
 * outside close it and focus returns to the trigger; below 640 it can become the shared bottom sheet.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";

import { PopoverSurface, usePopover } from "./popover";

function SpaceInfo({ narrow }: { narrow?: "sheet" | "popover" }) {
  const popover = usePopover({ placement: "bottom-end", narrow });
  return (
    <>
      <button type="button" ref={popover.refs.setReference} aria-label="关于这个空间" {...popover.getReferenceProps()}>i</button>
      <PopoverSurface popover={popover} title="关于「医药销售」">
        <p>这个空间里的每次对话都会遵守这些说明。</p>
        <button type="button">修改说明</button>
      </PopoverSurface>
      <button type="button">外面</button>
    </>
  );
}

function mockNarrow(narrow: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: narrow && query.includes("max-width"),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

afterEach(() => {
  cleanup();
  delete (window as { matchMedia?: unknown }).matchMedia;
});

describe("Popover", () => {
  it("opens on click as a dialog named by its heading and marks the trigger", async () => {
    renderIntl(<SpaceInfo />);
    const trigger = screen.getByRole("button", { name: "关于这个空间" });
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger);
    const surface = await screen.findByRole("dialog", { name: "关于「医药销售」" });
    expect(surface.className).toBe("ui-popover");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("heading", { level: 2, name: "关于「医药销售」" })).toBeTruthy();
  });

  it("closes on Esc and on a press outside", async () => {
    renderIntl(<SpaceInfo />);
    const trigger = screen.getByRole("button", { name: "关于这个空间" });
    fireEvent.click(trigger);
    await screen.findByRole("dialog");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(trigger);
    await screen.findByRole("dialog");
    act(() => {
      fireEvent.pointerDown(screen.getByRole("button", { name: "外面" }));
      fireEvent.mouseDown(screen.getByRole("button", { name: "外面" }));
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("becomes the shared bottom sheet below 640 when asked, and stays floating otherwise", async () => {
    mockNarrow(true);
    const { unmount } = renderIntl(<SpaceInfo />);
    fireEvent.click(screen.getByRole("button", { name: "关于这个空间" }));
    const sheet = await screen.findByRole("dialog", { name: "关于「医药销售」" });
    expect(sheet.className).not.toContain("ui-popover");
    // The sheet is modal, so the page behind it (the trigger too) leaves the accessibility tree while it is open.
    expect(screen.getByRole("button", { name: "关于这个空间", hidden: true }).getAttribute("aria-expanded")).toBe("true");
    unmount();
    renderIntl(<SpaceInfo narrow="popover" />);
    fireEvent.click(screen.getByRole("button", { name: "关于这个空间" }));
    expect((await screen.findByRole("dialog", { name: "关于「医药销售」" })).className).toBe("ui-popover");
  });
});
