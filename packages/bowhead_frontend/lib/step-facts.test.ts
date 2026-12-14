/**
 * Turn visibility FR3/FR4: step facts are worded in the current interface language, and anything this
 * version does not recognise falls back to the stored text (the functions return null).
 */
import { afterEach, describe, expect, it } from "vitest";

import { readStepFacts, stepFactsHeader, stepFactsLabel, stepFactsSummary } from "./step-facts";

function inLocale<T>(locale: string, run: () => T): T {
  document.documentElement.lang = locale;
  return run();
}

afterEach(() => {
  document.documentElement.lang = "en-US";
});

describe("step facts", () => {
  it("words an attachment read in every interface language", () => {
    const started = readStepFacts({ v: 1, kind: "attachment_read", filename: "store_sales_2026H1.csv", size_bytes: 14827 });
    const done = readStepFacts({ v: 1, kind: "attachment_read", chars_read: 5017, truncated: true });
    expect(inLocale("zh-CN", () => [stepFactsHeader(started), stepFactsLabel(started), stepFactsSummary(done)])).toEqual([
      "读取附件",
      "store_sales_2026H1.csv",
      "已读入前 5,017 字",
    ]);
    expect(inLocale("en-US", () => stepFactsSummary(done))).toBe("Read the first 5,017 characters");
    expect(inLocale("de-DE", () => [stepFactsHeader(started), stepFactsSummary(done)])).toEqual(["Anhang lesen", "Erste 5.017 Zeichen gelesen"]);
    expect(inLocale("fr-FR", () => stepFactsHeader(started))).toBe("Lire la pièce jointe");
    expect(inLocale("zh-CN", () => stepFactsSummary(readStepFacts({ v: 1, kind: "attachment_read", chars_read: 120, truncated: false })))).toBe("已读取");
  });

  it("names an attachment read stored before step facts by its step type", () => {
    expect(inLocale("en-US", () => stepFactsHeader(null, "parse"))).toBe("Read attachment");
    expect(inLocale("zh-CN", () => stepFactsHeader(null, "parse"))).toBe("读取附件");
    expect(stepFactsHeader(null, "tool_run")).toBeNull();
  });

  it("names chart kinds with the interface's chart names instead of codes", () => {
    const added = readStepFacts({ v: 1, kind: "canvas_added", section_kind: "hbar" });
    expect(inLocale("zh-CN", () => stepFactsSummary(added))).toBe("已添加 · 横向柱状");
    expect(inLocale("en-US", () => stepFactsSummary(added))).toBe("Added · Horizontal Bar");
    expect(inLocale("zh-CN", () => stepFactsSummary(readStepFacts({ v: 1, kind: "canvas_added", section_kind: "image" })))).toBe("已添加 · 图片");
    // A kind without a name keeps its code, as the stored text did.
    expect(inLocale("zh-CN", () => stepFactsSummary(readStepFacts({ v: 1, kind: "canvas_added", section_kind: "mystery" })))).toBe("已添加 · mystery");
    expect(inLocale("en-US", () => stepFactsSummary(readStepFacts({ v: 1, kind: "canvas_not_added", reason: "not_an_image" })))).toBe(
      "Not added · not an image",
    );
  });

  it("lists the types of the files a run saved", () => {
    const outputs = readStepFacts({ v: 1, kind: "code_outputs", count: 2, types: ["html", "json"] });
    expect(inLocale("zh-CN", () => stepFactsSummary(outputs))).toBe("运行成功 · 2 输出（HTML、JSON）");
    expect(inLocale("en-US", () => stepFactsSummary(outputs))).toBe("Ran OK · 2 outputs (HTML, JSON)");
    expect(inLocale("en-US", () => stepFactsSummary(readStepFacts({ v: 1, kind: "code_outputs", count: 1, types: ["pptx"] })))).toBe(
      "Ran OK · 1 output (PPTX)",
    );
    expect(inLocale("zh-CN", () => stepFactsSummary(readStepFacts({ v: 1, kind: "code_outputs", count: 0, types: [] })))).toBe("运行成功");
  });

  it("names a result lookup without enum codes and says a parse failure is being retried", () => {
    expect(inLocale("zh-CN", () => stepFactsLabel(readStepFacts({ v: 1, kind: "result_lookup", result_kind: "data_file" })))).toBe("数据文件");
    expect(inLocale("zh-CN", () => stepFactsLabel(readStepFacts({ v: 1, kind: "result_lookup", result_kind: "data_file", name: "sales" })))).toBe("sales");
    expect(inLocale("zh-CN", () => stepFactsLabel(readStepFacts({ v: 1, kind: "arguments_retry" })))).toBe("参数有误，正在重试");
    expect(inLocale("fr-FR", () => stepFactsLabel(readStepFacts({ v: 1, kind: "arguments_retry" })))).toBe("Arguments non valides, nouvel essai");
  });

  it("reads a created scheduled task strictly and names it in the step summary", () => {
    const facts = readStepFacts({
      v: 1, kind: "scheduled_job_created", job_id: "sj_1", name: "月度经营复盘", cron: "0 9 1 * *", tz: "Asia/Shanghai",
      next_run_at: "2027-01-01T01:00:00+00:00", session_strategy: "anchor", notify_email_count: 2,
      bound_form: "team_subagent", bound_name: "sa_should_not_show",
    });
    expect(facts).toMatchObject({ kind: "scheduled_job_created", job_id: "sj_1", session_strategy: "anchor", notify_email_count: 2, bound_form: "team_subagent" });
    // A Team Agent binding is stored by id: the card never shows that id as a name.
    expect(facts).not.toHaveProperty("bound_name");
    expect(inLocale("zh-CN", () => stepFactsSummary(facts))).toBe("已创建「月度经营复盘」");
    expect(inLocale("en-US", () => stepFactsSummary(facts))).toBe("Created “月度经营复盘”");
    // Unknown strategy or count fall back to the defaults; a manual task has no next run.
    expect(readStepFacts({ v: 1, kind: "scheduled_job_created", job_id: "sj_2", name: "n", cron: "@manual", tz: "UTC", session_strategy: "x", notify_email_count: -1 }))
      .toMatchObject({ session_strategy: "fresh", notify_email_count: 0 });
    for (const broken of [
      { v: 1, kind: "scheduled_job_created", name: "n", cron: "0 9 1 * *", tz: "UTC" },
      { v: 1, kind: "scheduled_job_created", job_id: "sj_3", name: "n", cron: "0 9 1 *", tz: "UTC" },
      { v: 1, kind: "scheduled_job_created", job_id: "sj_3", name: "n", cron: "0 9 1 * *" },
    ]) {
      expect(readStepFacts(broken)).toBeNull();
    }
  });

  it("says what the Turn's model gets for an image, never the parser's note for the model", () => {
    const image = (image_input?: string) =>
      readStepFacts({ v: 1, kind: "attachment_read", content_kind: "image", ...(image_input ? { image_input } : {}) });
    expect(inLocale("en-US", () => stepFactsSummary(image("model_reads")))).toBe("Image · read by the model");
    expect(inLocale("en-US", () => stepFactsSummary(image("model_without_image_input")))).toBe("Image · sent to a model not marked as reading images");
    expect(inLocale("en-US", () => stepFactsSummary(image("format_unsupported")))).toBe("Image · this format isn’t sent to the model");
    expect(inLocale("zh-CN", () => stepFactsSummary(image("model_reads")))).toBe("图片 · 已交给模型读取");
    expect(inLocale("zh-CN", () => stepFactsSummary(image("model_without_image_input")))).toBe("图片 · 已发给模型，但该模型未标注可读图片");
    expect(inLocale("de-DE", () => stepFactsSummary(image("model_reads")))).toBe("Bild · vom Modell gelesen");
    // Unknown capability or a newer code: the row names the content only.
    expect(inLocale("en-US", () => stepFactsSummary(image()))).toBe("Image");
    expect(inLocale("zh-CN", () => stepFactsSummary(image("future_code")))).toBe("图片");
  });

  it("formats a queried value with the interface language's number words", () => {
    const revenue = readStepFacts({ v: 1, kind: "query_value", column: "营业额", value: 5955000000, unit: "CNY" });
    expect(inLocale("en-US", () => stepFactsSummary(revenue))).toBe("1 query · 1 ok · 营业额: 5.96B CNY");
    expect(inLocale("zh-CN", () => stepFactsSummary(revenue))).toBe("1 查询 · 1 成功 · 营业额: 59.55亿 CNY");
    const units = readStepFacts({ v: 1, kind: "query_value", column: "Units", value: 123456 });
    expect(inLocale("en-US", () => stepFactsSummary(units))).toBe("1 query · 1 ok · Units: 123.46K");
    expect(inLocale("zh-CN", () => stepFactsSummary(units))).toBe("1 查询 · 1 成功 · Units: 12.35万");
    const share = readStepFacts({ v: 1, kind: "query_value", column: "share", value: 0.123, ratio: true });
    expect(inLocale("en-US", () => stepFactsSummary(share))).toBe("1 query · 1 ok · share: 12.3%");
    const small = readStepFacts({ v: 1, kind: "query_value", column: "avg", value: 12.345 });
    expect(inLocale("en-US", () => stepFactsSummary(small))).toBe("1 query · 1 ok · avg: 12.35");
    // A text value is data and stays as it is.
    expect(inLocale("en-US", () => stepFactsSummary(readStepFacts({ v: 1, kind: "query_value", column: "品牌", value: "周大福" })))).toBe(
      "1 query · 1 ok · 品牌: 周大福",
    );
    for (const broken of [
      { v: 1, kind: "query_value", value: 1 },
      { v: 1, kind: "query_value", column: "a", value: null },
      { v: 1, kind: "query_rows", rows: -1 },
    ]) {
      expect(readStepFacts(broken)).toBeNull();
    }
  });

  it("words a batched query's row count", () => {
    const rows = readStepFacts({ v: 1, kind: "query_rows", rows: 1234 });
    expect(inLocale("en-US", () => stepFactsSummary(rows))).toBe("1,234 rows");
    expect(inLocale("en-US", () => stepFactsSummary(readStepFacts({ v: 1, kind: "query_rows", rows: 1 })))).toBe("1 row");
    expect(inLocale("zh-CN", () => stepFactsSummary(rows))).toBe("1,234 行");
    expect(inLocale("fr-FR", () => stepFactsSummary(readStepFacts({ v: 1, kind: "query_rows", rows: 3 })))).toBe("3 lignes");
  });

  it("words a query batch's counts in the interface language", () => {
    const batch = readStepFacts({ v: 1, kind: "query_batch", queries: 3, succeeded: 2, failed: 1, rows: 1234 });
    expect(inLocale("en-US", () => stepFactsSummary(batch))).toBe("3 queries · 2 ok · 1 failed · 1,234 rows");
    expect(inLocale("zh-CN", () => stepFactsSummary(batch))).toBe("3 查询 · 2 成功 · 1 出错 · 1,234 行");
    const empty = readStepFacts({ v: 1, kind: "query_batch", queries: 1, succeeded: 1, no_data: true });
    expect(inLocale("en-US", () => stepFactsSummary(empty))).toBe("1 query · 1 ok · no data");
    expect(inLocale("zh-CN", () => stepFactsSummary(empty))).toBe("1 查询 · 1 成功 · 无数据");
    expect(inLocale("de-DE", () => stepFactsSummary(readStepFacts({ v: 1, kind: "query_batch", queries: 1, succeeded: 1, empty_row: true }))))
      .toBe("1 Abfrage · 1 erfolgreich · leere Zeile");
    expect(readStepFacts({ v: 1, kind: "query_batch", queries: "3", succeeded: 2 })).toBeNull();
  });

  it("words a helper result the runtime sent back, never its text for the model", () => {
    const format = readStepFacts({ v: 1, kind: "return_sent_back", reason: "return_format_invalid" });
    const bare = readStepFacts({ v: 1, kind: "return_sent_back" });
    const unknown = readStepFacts({ v: 1, kind: "return_sent_back", reason: "newer_reason" });
    expect(inLocale("en-US", () => stepFactsSummary(format))).toBe("Returned content had an invalid format, revising");
    expect(inLocale("zh-CN", () => stepFactsSummary(format))).toBe("返回内容格式不合法，正在重新整理");
    expect(inLocale("en-US", () => stepFactsSummary(bare))).toBe("Result sent back");
    expect(inLocale("zh-CN", () => stepFactsSummary(unknown))).toBe("结果被退回");
  });

  it("falls back to stored text for anything it does not recognise", () => {
    for (const value of [null, "text", { v: 2, kind: "attachment_read" }, { v: 1, kind: "new_kind" }, { v: 1, kind: "code_outputs", count: "2", types: [] }]) {
      const facts = readStepFacts(value);
      expect(facts).toBeNull();
      expect([stepFactsHeader(facts), stepFactsLabel(facts), stepFactsSummary(facts)]).toEqual([null, null, null]);
    }
    // Facts of a phase that has nothing to say leave that phase alone.
    expect(stepFactsSummary(readStepFacts({ v: 1, kind: "attachment_read", filename: "x.csv" }))).toBeNull();
    expect(stepFactsLabel(readStepFacts({ v: 1, kind: "code_outputs", count: 1, types: ["html"] }))).toBeNull();
  });
});
