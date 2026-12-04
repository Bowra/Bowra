import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";

import messagesZh from "@/messages/zh-CN.json";

import { CategoryBadge } from "./category-badge";

afterEach(cleanup);

function renderInRow(onRemove?: () => void) {
  const openRow = vi.fn();
  render(
    <NextIntlClientProvider locale="zh-CN" messages={messagesZh}>
      <div onClick={openRow}>
        <CategoryBadge cls="kb" onRemove={onRemove} />
      </div>
    </NextIntlClientProvider>,
  );
  return { openRow };
}

describe("CategoryBadge knowledge-base popover", () => {
  it("opens the explanation from the badge button and removes from the knowledge base without opening the row", () => {
    const onRemove = vi.fn();
    const { openRow } = renderInRow(onRemove);
    const trigger = screen.getByRole("button", { name: "知识库" });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const popover = screen.getByRole("dialog", { name: "知识库" });
    expect(popover).toHaveTextContent("此文件已加入知识库");

    fireEvent.click(screen.getByRole("button", { name: "移出知识库" }));
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(openRow).not.toHaveBeenCalled();
  });

  it("shows only the explanation when the file cannot be removed here", () => {
    renderInRow();
    fireEvent.click(screen.getByRole("button", { name: "知识库" }));
    expect(screen.getByRole("dialog", { name: "知识库" })).toHaveTextContent("此文件已加入知识库");
    expect(screen.queryByRole("button", { name: "移出知识库" })).toBeNull();
  });

  it("keeps other categories as plain badges", () => {
    render(
      <NextIntlClientProvider locale="zh-CN" messages={messagesZh}>
        <CategoryBadge cls="upload" />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText("上传")).not.toHaveAttribute("type");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
