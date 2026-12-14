/** Extraction-template card “⋯” menu: View Records, Edit and Delete live in the menu. */
import "@testing-library/jest-dom/vitest";

import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderIntl } from "@/__tests__/intl-render";
import { chooseRowAction, menuItemNames, openRowMenu } from "@/__tests__/row-actions";
import type { KbDocTypeDTO } from "@/lib/kb-knowledge-tables-api";

import { ExtractionTemplateGroup } from "./extraction-templates";

const DOC_TYPE = {
  doc_type_id: "dt_1", name: "采购合同", fields: [{ name: "金额", required: true }], created_by: "u_1", record_count: 3,
} as unknown as KbDocTypeDTO;

afterEach(() => cleanup());

function renderGroup() {
  const handlers = { onEdit: vi.fn(), onDelete: vi.fn(), onViewRecords: vi.fn() };
  renderIntl(
    <ExtractionTemplateGroup items={[DOC_TYPE]} recordCounts={{}} uid="u_1" isAdmin busy={false} {...handlers} />,
  );
  return handlers;
}

describe("ExtractionTemplateGroup 卡片操作", () => {
  it("the menu lists View records, Edit, Delete in order and each item calls its own handler", async () => {
    const handlers = renderGroup();
    expect(screen.queryByTestId("kb-tpl-extraction-delete-dt_1")).toBeNull();
    const menu = await openRowMenu("采购合同 的更多操作");
    const [records, edit, del] = menuItemNames(menu);
    expect(del).toBe("删除…");
    screen.getByRole("menuitem", { name: records }).click();
    expect(handlers.onViewRecords).toHaveBeenCalledWith(DOC_TYPE);
    await chooseRowAction("采购合同 的更多操作", edit, { danger: false });
    // The second argument is the focus-return target for the wizard: the row menu trigger.
    expect(handlers.onEdit).toHaveBeenCalledWith(DOC_TYPE, screen.getByRole("button", { name: "采购合同 的更多操作" }));
    await chooseRowAction("采购合同 的更多操作", "删除…", { danger: true });
    expect(handlers.onDelete).toHaveBeenCalledWith(DOC_TYPE);
  });
});

describe("seeded extraction table card", () => {
  const SEEDED = {
    doc_type_id: "dt_seed",
    name: "利润表",
    description: "损益表 / 利润表, 单表呈现期间内总收入/成本/利润数据.",
    fields: [
      { name: "报告期", required: true },
      { name: "净利润", required: false },
      { name: "我加的字段", required: false },
    ],
    created_by: "system_catalog_seed",
    record_count: 0,
    seed_copy: {
      group: "doc_type",
      key: "income_statement",
      description: true,
      fields: {
        报告期: { key: "reporting_period", description: true, extraction_hint: false },
        净利润: { key: "net_profit", description: false, extraction_hint: false },
      },
    },
  } as unknown as KbDocTypeDTO;

  function renderSeeded(locale: "en-US" | "zh-CN") {
    renderIntl(
      <ExtractionTemplateGroup items={[SEEDED]} recordCounts={{}} uid={null} isAdmin={false} busy={false} onEdit={vi.fn()} onDelete={vi.fn()} onViewRecords={vi.fn()} />,
      { locale },
    );
  }

  it("names the seeded table and its fields in the interface language, keeping a user's own field", () => {
    renderSeeded("en-US");
    const card = screen.getByTestId("kb-tpl-extraction-dt_seed");
    expect(card).toHaveTextContent("Income statement");
    expect(card).toHaveTextContent("Reporting period* · Net profit · 我加的字段");
    expect(screen.getByRole("button", { name: /Income statement/ })).toBeTruthy();
  });

  it("keeps the seeded Chinese text in a Chinese interface", () => {
    renderSeeded("zh-CN");
    const card = screen.getByTestId("kb-tpl-extraction-dt_seed");
    expect(card).toHaveTextContent("利润表");
    expect(card).toHaveTextContent("报告期* · 净利润 · 我加的字段");
  });
});
