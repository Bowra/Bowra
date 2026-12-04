import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";

import messagesZh from "@/messages/zh-CN.json";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/file-library", () => ({ libraryRead: read }));

import { LibraryStorage } from "./library-storage";

afterEach(() => {
  cleanup();
  read.mockReset();
});

const SUMMARY = { counts: { all: 3, deliverables: 1, uploads: 2, run: 0, trash: 1 }, bytes: { assets: 2048, run: 0, trash: 512 } };

function renderStorage(revision = 0) {
  return render(
    <NextIntlClientProvider locale="zh-CN" messages={messagesZh}>
      <LibraryStorage revision={revision} openTrash={vi.fn()} openLargest={vi.fn()} />
    </NextIntlClientProvider>,
  );
}

describe("LibraryStorage failures", () => {
  it("replaces the overview when nothing has loaded, with Retry outside the alert", async () => {
    read.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(SUMMARY);
    renderStorage();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("无法读取存储用量。");
    const retry = screen.getByRole("button", { name: "重试" });
    expect(alert).not.toContainElement(retry);

    fireEvent.click(retry);
    expect(await screen.findByRole("heading", { name: "存储用量" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("keeps the last overview and says above it when a refresh fails", async () => {
    read.mockResolvedValueOnce(SUMMARY).mockRejectedValueOnce(new Error("offline"));
    const view = renderStorage(0);
    expect(await screen.findByRole("heading", { name: "存储用量" })).toBeInTheDocument();
    view.rerender(
      <NextIntlClientProvider locale="zh-CN" messages={messagesZh}>
        <LibraryStorage revision={1} openTrash={vi.fn()} openLargest={vi.fn()} />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("无法读取存储用量。");
    expect(screen.getByRole("heading", { name: "存储用量" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument();
  });
});
