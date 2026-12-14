import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";

import enMessages from "@/messages/en-US.json";
import zhMessages from "@/messages/zh-CN.json";
import type { KbDocTypeDTO } from "@/lib/kb-knowledge-tables-api";
import { fieldsToColumns } from "@/lib/kb-matrix/graduate-api";

import { type SeedMessages, seedText } from "./kb-seed-copy";

function textFor(locale: "en-US" | "zh-CN") {
  const messages = locale === "en-US" ? enMessages : zhMessages;
  return seedText(createTranslator({ locale, messages, namespace: "kb_seed" }) as unknown as SeedMessages);
}

const QUESTION = "合同是否包含竞业限制/排他条款？具体如何约定？";

/** The seeded "contract review" template as the server lists it while nobody has edited it. */
function seededTemplate(overrides: Partial<KbDocTypeDTO> = {}): KbDocTypeDTO {
  return {
    doc_type_id: "dt_seed",
    workspace_id: "ws_1",
    name: "合同审阅",
    description: "内置模板：供应商合同批量审阅（供应商/金额/日期/付款/竞业条款）",
    fields: [
      { name: "供应商名称", type: "string", description: "合同的供应商/乙方名称是什么？", required: false, cross_verify: false, extraction_hint: "" },
      { name: "是否含竞业限制条款", type: "string", description: QUESTION, required: false, cross_verify: false, extraction_hint: QUESTION },
      { name: "我加的列", type: "string", description: "自己写的问题", required: false, cross_verify: false, extraction_hint: "" },
    ],
    record_count: 0,
    extractor_model: "qwen-plus",
    cross_verify_enabled: true,
    created_by: "system_template_seed",
    created_at: "2026-12-01T00:00:00+00:00",
    updated_at: "2026-12-01T00:00:00+00:00",
    kind: "seed",
    seed_copy: {
      group: "template",
      key: "contract_review",
      description: true,
      fields: {
        供应商名称: { key: "supplier_name", description: true, extraction_hint: false },
        是否含竞业限制条款: { key: "non_compete_clause", description: true, extraction_hint: true },
      },
    },
    ...overrides,
  };
}

describe("seeded Knowledge template copy", () => {
  it("words an unedited seeded template in English and keeps a user's own column as written", () => {
    const text = textFor("en-US");
    const dt = seededTemplate();
    expect(text.name(dt)).toBe("Contract review");
    expect(text.description(dt)).toBe(
      "Review supplier contracts in bulk: supplier, amount, dates, payment terms and non-compete clauses",
    );
    expect(dt.fields.map((f) => text.fieldLabel(dt, f))).toEqual(["Supplier name", "Non-compete clause", "我加的列"]);
    expect(text.fieldDescription(dt, dt.fields[0])).toBe("What is the name of the supplier or contracting party?");
  });

  it("shows Chinese seed text unchanged in a Chinese interface", () => {
    const text = textFor("zh-CN");
    const dt = seededTemplate();
    expect(text.name(dt)).toBe("合同审阅");
    expect(text.description(dt)).toBe(dt.description);
    expect(dt.fields.map((f) => text.fieldLabel(dt, f))).toEqual(["供应商名称", "是否含竞业限制条款", "我加的列"]);
    expect(text.fieldDescription(dt, dt.fields[1])).toBe(QUESTION);
  });

  it("applies a seeded template with columns in the interface language, keeping edited text", () => {
    const dt = seededTemplate();
    const columns = fieldsToColumns(textFor("en-US").shownFields(dt));
    expect(columns.map((c) => c.name)).toEqual(["Supplier name", "Non-compete clause", "我加的列"]);
    expect(columns[1].question).toBe(
      "Does the contract include a non-compete or exclusivity clause? What exactly does it say?",
    );
    // The question column's hint is its question, so it follows the question's wording.
    expect(columns[1].extraction_hint).toBe(columns[1].question);
    expect(columns[0].extraction_hint).toBeUndefined();
    expect(columns[2].question).toBe("自己写的问题");

    const zhColumns = fieldsToColumns(textFor("zh-CN").shownFields(dt));
    expect(zhColumns.map((c) => c.name)).toEqual(["供应商名称", "是否含竞业限制条款", "我加的列"]);
    expect(zhColumns[1].extraction_hint).toBe(QUESTION);
  });

  it("shows what a user wrote once an element was edited, and stored text for rows that are not seeds", () => {
    const text = textFor("en-US");
    const edited = seededTemplate({
      description: "Our own description",
      seed_copy: { ...seededTemplate().seed_copy!, description: false },
    });
    expect(text.name(edited)).toBe("Contract review");
    expect(text.description(edited)).toBe("Our own description");

    const plain = seededTemplate({ name: "采购合同", seed_copy: null, kind: "manual" });
    expect(text.name(plain)).toBe("采购合同");
    expect(plain.fields.map((f) => text.fieldLabel(plain, f))).toEqual(["供应商名称", "是否含竞业限制条款", "我加的列"]);
    expect(text.shownFields(plain)).toEqual(plain.fields);
  });

  it("falls back to the stored text for a seed key the interface has no copy for", () => {
    const text = textFor("en-US");
    const dt = seededTemplate({
      seed_copy: { group: "template", key: "not_a_seed", description: true, fields: {} },
    });
    expect(text.name(dt)).toBe("合同审阅");
    expect(text.description(dt)).toBe(dt.description);
  });

  it("words a seeded extraction table and its field labels", () => {
    const dt = seededTemplate({
      name: "利润表",
      description: "损益表 / 利润表, 单表呈现期间内总收入/成本/利润数据.",
      created_by: "system_catalog_seed",
      kind: "manual",
      fields: [{ name: "净利润", type: "currency", description: "", required: false, cross_verify: false, extraction_hint: "" }],
      seed_copy: {
        group: "doc_type",
        key: "income_statement",
        description: true,
        fields: { 净利润: { key: "net_profit", description: false, extraction_hint: false } },
      },
    });
    const en = textFor("en-US");
    expect(en.name(dt)).toBe("Income statement");
    expect(en.fieldLabel(dt, dt.fields[0])).toBe("Net profit");
    const zh = textFor("zh-CN");
    expect(zh.name(dt)).toBe("利润表");
    expect(zh.fieldLabel(dt, dt.fields[0])).toBe("净利润");
  });
});
