/**
 * step-facts — word a step event's `facts` in the current interface language (turn visibility FR3/FR4).
 *
 * The backend (`bowhead_core/step_facts.py`) sends facts instead of sentences, so a step row never shows
 * a MIME type, byte count, enum code or parser message, and reads in Chinese, English, German or French.
 * Events without facts (earlier Turns) keep their stored `input_preview` / `output_preview` text: every
 * function here returns null for anything it does not recognise, and the caller falls back. Numbers are
 * formatted for the interface language (`query_value`, `query_rows`); data labels (column, unit) stay as sent.
 *
 * Runs outside the React tree (turn-store-dispatch), so phrases come from `staticTranslator`.
 */
import { getCurrentLocale } from "./locale";
import { staticTranslator, type StaticTranslator } from "./locale-messages";

export type StepFacts =
  | {
      v: 1;
      kind: "attachment_read";
      filename?: string;
      size_bytes?: number;
      chars_read?: number;
      truncated?: boolean;
      /** An image: the row says what the Turn's model gets (`image_input`), never the parser's note for the model. */
      content_kind?: "image";
      image_input?: string;
    }
  | { v: 1; kind: "canvas_added"; section_kind: string }
  | { v: 1; kind: "canvas_not_added"; reason: string }
  | { v: 1; kind: "code_outputs"; count: number; types: string[] }
  | { v: 1; kind: "result_lookup"; result_kind?: string; name?: string }
  | { v: 1; kind: "arguments_retry" }
  /** A helper's result the runtime refused; `reason` names a known refusal, never the model-facing text. */
  | { v: 1; kind: "return_sent_back"; reason?: string }
  | QueryValueFacts
  | { v: 1; kind: "query_rows"; rows: number }
  | QueryBatchFacts
  | ScheduledJobCreatedFacts;

/** Any other `bi_query` batch: its counts, and the rows its succeeded queries returned (or that they returned none). */
export interface QueryBatchFacts {
  v: 1;
  kind: "query_batch";
  queries: number;
  succeeded: number;
  failed?: number;
  rows?: number;
  no_data?: boolean;
  empty_row?: boolean;
}

/** A one-query, one-row `bi_query`: the first non-empty cell. `column` and `unit` are data labels. */
export interface QueryValueFacts {
  v: 1;
  kind: "query_value";
  column: string;
  value: number | string;
  unit?: string;
  /** A float between 0 and 1, shown as a percentage. */
  ratio?: boolean;
}

/** Lead's `scheduled_job_create` saved a task: the snapshot the chat card shows (no addresses, only their count). */
export interface ScheduledJobCreatedFacts {
  v: 1;
  kind: "scheduled_job_created";
  job_id: string;
  name: string;
  cron: string;
  tz: string;
  next_run_at?: string;
  session_strategy: "fresh" | "anchor";
  notify_email_count: number;
  bound_form?: "personal_skill" | "team_skill" | "team_subagent";
  bound_name?: string;
}

const KINDS = new Set<StepFacts["kind"]>([
  "attachment_read",
  "canvas_added",
  "canvas_not_added",
  "code_outputs",
  "result_lookup",
  "arguments_retry",
  "return_sent_back",
  "query_value",
  "query_rows",
  "query_batch",
  "scheduled_job_created",
]);

const isText = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** A facts object this version understands, or null (unknown versions and kinds fall back to stored text). */
export function readStepFacts(value: unknown): StepFacts | null {
  if (!value || typeof value !== "object") return null;
  const facts = value as Record<string, unknown>;
  if (facts.v !== 1 || !KINDS.has(facts.kind as StepFacts["kind"])) return null;
  switch (facts.kind) {
    case "canvas_added":
      return isText(facts.section_kind) ? (facts as StepFacts) : null;
    case "canvas_not_added":
      return isText(facts.reason) ? (facts as StepFacts) : null;
    case "code_outputs":
      return isCount(facts.count) && Array.isArray(facts.types) && facts.types.every(isText) ? (facts as StepFacts) : null;
    case "scheduled_job_created":
      return readScheduledJobCreated(facts);
    case "query_value":
      return isText(facts.column) && (isText(facts.value) || (typeof facts.value === "number" && Number.isFinite(facts.value)))
        ? (facts as StepFacts)
        : null;
    case "query_rows":
      return isCount(facts.rows) ? (facts as StepFacts) : null;
    case "query_batch":
      return isCount(facts.queries)
        && isCount(facts.succeeded)
        && (facts.failed === undefined || isCount(facts.failed))
        && (facts.rows === undefined || isCount(facts.rows))
        ? (facts as StepFacts)
        : null;
    default:
      return facts as StepFacts;
  }
}

const BOUND_FORMS = new Set(["personal_skill", "team_skill", "team_subagent"]);

function readScheduledJobCreated(facts: Record<string, unknown>): ScheduledJobCreatedFacts | null {
  const { job_id, name, cron, tz, next_run_at, session_strategy, notify_email_count, bound_form, bound_name } = facts;
  if (!isText(job_id) || !isText(name) || !isText(cron) || !isText(tz)) return null;
  if (cron.trim() !== "@manual" && cron.trim().split(/\s+/).length !== 5) return null;
  if (next_run_at !== undefined && next_run_at !== null && !isText(next_run_at)) return null;
  const form = typeof bound_form === "string" && BOUND_FORMS.has(bound_form) ? (bound_form as ScheduledJobCreatedFacts["bound_form"]) : undefined;
  return {
    v: 1,
    kind: "scheduled_job_created",
    job_id,
    name,
    cron: cron.trim(),
    tz,
    ...(isText(next_run_at) ? { next_run_at } : {}),
    session_strategy: session_strategy === "anchor" ? "anchor" : "fresh",
    notify_email_count: isCount(notify_email_count) ? Math.floor(notify_email_count) : 0,
    ...(form ? { bound_form: form } : {}),
    ...(form && form !== "team_subagent" && isText(bound_name) ? { bound_name } : {}),
  };
}

function nameOf(namespace: string, key: string): string | null {
  const t = staticTranslator(namespace);
  return t.hasMessage(key) ? t(key) : null;
}

/** A Canvas section or chart kind by its interface name; the code itself when no name exists, as before. */
function sectionName(kind: string): string {
  return nameOf("step_facts.section", kind) ?? nameOf("chart_block.kind", kind) ?? kind;
}

function formatCount(n: number): string {
  return new Intl.NumberFormat(getCurrentLocale()).format(n);
}

/** Values from 10,000 up use the language's compact number words (5.96B, 59.55亿). */
const COMPACT_FROM = 10_000;

/** A queried value in the interface language's number format; text values are data and stay as they are. */
function formatQueryValue(facts: QueryValueFacts, t: StaticTranslator): string {
  if (typeof facts.value === "string") return facts.value;
  const locale = getCurrentLocale();
  if (facts.ratio) {
    return new Intl.NumberFormat(locale, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(facts.value);
  }
  const value = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 2,
    ...(Math.abs(facts.value) >= COMPACT_FROM ? { notation: "compact" as const } : {}),
  }).format(facts.value);
  return isText(facts.unit) ? t("value_with_unit", { value, unit: facts.unit }) : value;
}

/** "3 queries · 2 ok · 1 failed · 86 rows" in the interface language. */
function queryBatchSummary(facts: QueryBatchFacts, t: StaticTranslator): string {
  const parts = [t("query_batch_counts", { queries: facts.queries, succeeded: facts.succeeded })];
  if (facts.failed) parts.push(t("query_batch_failed", { count: facts.failed }));
  if (facts.rows) parts.push(t("query_rows", { count: facts.rows }));
  else if (facts.no_data) parts.push(t("query_batch_no_data"));
  else if (facts.empty_row) parts.push(t("query_batch_empty_row"));
  return parts.join(t("part_separator"));
}

/** An image row: what the Turn's model gets; an unknown answer names only the content. */
function imageSummary(imageInput: string | undefined, t: StaticTranslator): string {
  const key = imageInput ? `image_input.${imageInput}` : null;
  return key && t.hasMessage(key) ? t(key) : t("image_attachment");
}

/**
 * Header replacing the stored one (the attachment row's "解析 x.csv" is Chinese in every language). Only attachment
 * reads use the `parse` step type, so one stored before step facts existed is named from its step type.
 */
export function stepFactsHeader(facts: StepFacts | null, stepType?: string | null): string | null {
  if (facts?.kind === "attachment_read" || (!facts && stepType === "parse")) {
    return staticTranslator("step_facts")("attachment_header");
  }
  return null;
}

/** Label for a step that has started. */
export function stepFactsLabel(facts: StepFacts | null): string | null {
  if (!facts) return null;
  const t = staticTranslator("step_facts");
  switch (facts.kind) {
    case "attachment_read":
      return isText(facts.filename) ? facts.filename : null;
    case "result_lookup":
      if (isText(facts.name)) return facts.name;
      return facts.result_kind ? (nameOf("step_facts.result_kind", facts.result_kind) ?? "") : "";
    case "arguments_retry":
      return t("arguments_retry");
    default:
      return null;
  }
}

/** Summary for a step that has finished. */
export function stepFactsSummary(facts: StepFacts | null): string | null {
  if (!facts) return null;
  const t = staticTranslator("step_facts");
  switch (facts.kind) {
    case "attachment_read":
      if (facts.content_kind === "image") return imageSummary(facts.image_input, t);
      if (!isCount(facts.chars_read)) return null;
      return facts.truncated ? t("attachment_truncated", { n: formatCount(facts.chars_read) }) : t("attachment_complete");
    case "canvas_added":
      return t("canvas_added", { name: sectionName(facts.section_kind) });
    case "canvas_not_added":
      return t("canvas_not_added", { reason: nameOf("step_facts.not_added_reason", facts.reason) ?? facts.reason });
    case "code_outputs":
      if (facts.count === 0) return t("code_done");
      if (facts.types.length === 0) return t("code_outputs", { count: facts.count });
      return t("code_outputs_typed", {
        count: facts.count,
        types: facts.types.map((type) => type.toUpperCase()).join(t("type_separator")),
      });
    case "scheduled_job_created":
      return t("scheduled_job_created", { name: facts.name });
    case "query_value":
      return t("query_value", { column: facts.column, value: formatQueryValue(facts, t) });
    case "query_rows":
      return t("query_rows", { count: facts.rows });
    case "query_batch":
      return queryBatchSummary(facts, t);
    case "return_sent_back":
      return (isText(facts.reason) ? nameOf("step_facts.return_sent_back_reason", facts.reason) : null) ?? t("return_sent_back");
    default:
      return null;
  }
}
