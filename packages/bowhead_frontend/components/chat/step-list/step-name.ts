/**
 * step-name — the one rule for naming a step in the interface language.
 *
 * Every surface that names a step calls `stepDisplayName`: the step overview and running band (`running-band-model.ts`,
 * `run-groups.ts`, `run-style-model.ts`, `folded-notes.tsx`), the Results › Code card title (`use-running-python.ts`)
 * and the report toolbar status (`turn-store.ts::selectRunningStepLabel`). The step row itself (`Step.tsx`) shows the
 * same catalog name through `getToolMeta`.
 *
 * Kept free of turn-store runtime imports so `lib/turn-store.ts` can call it without an import cycle.
 */
import { canonicalToolName } from "@/lib/_generated/tool-display";
import { getCurrentLocale } from "@/lib/locale";

import { getToolMeta, writingDisplayKey } from "./tool-catalog";

/**
 * Main-surface forbidden tokens (PRD A5). A match **discards the whole string**, without partial redaction; a truncated
 * `artifact_id=art_5…` is worse than nothing, unreadable without explaining what was cut.
 *
 * ★ These strings were **observed directly** in running-state output on 116 v1.0.89:
 *   `读取 pinned dataset "2025年客流量_94753e7.csv" (artifact_id=art_5…`
 *   `运行: python_sandbox`
 * They come from backend `header_zh` and `input_preview` (the latter passes the first 60 characters unchanged through
 * `prettifyStepLabel`'s string branch, so not being raw JSON does not make it human-readable).
 *
 * ⚠ Deliberately **exclude** `schema`: `查 schema · 27 测度 + 8 维度` is a valid Chinese heading;
 * PRD prohibits raw English schema errors, rather than the word itself. Including it would cause false positives.
 */
export const INTERNAL_TOKENS: readonly RegExp[] = [
  /artifact_id/i,
  /\bart_[0-9a-f]{4,}/i,
  /pinned\s+dataset/i,
  /python_sandbox/i,
  /\bpayload\b/i,
  /exit_code/i,
  /soft_refuse/i,
  /subagent_return/i,
  // ★ Backend `_TOOL_HEADER_ZH` labels `subagent_return` as `子 agent 交付`,
  //   jargon of the same family as `派子 agent` (PRD A5 requires human-readable main-surface copy).
  //   📏 On 116 v1.1.10, `正在子 agent 交付` remained from ms 119401 until the band unmounted.
  //   ⚠ **Do not copy the spawn-row skip policy**: active `subagent_return`
  //     means the peer really is delivering; skipping real activity turns an actual wait into an empty gap.
  //     Only the wording is wrong. Filtering that heading lets `humanLabel` naturally fall back to
  //     the **existing** `tool-catalog` copy `整理结果 / Collect results` (via i18n).
  //   ★ Another specified-but-unimplemented case: human-readable catalog copy existed but backend headings shadowed it.
  /子\s*agent\s*交付/,
  // The same heading after the 2026-09-20 rename (tool_aliases `subagent_return.display_zh`): the band read
  // "正在智能体完成" on an observed deployment. Only the bare heading; "智能体完成（3 次工具 / …）" is a summary and stays.
  /^\s*智能体完成\s*$/,
  /\bprofile\s*[:=]/i,
];

/**
 * Internal-string filter: forbidden tokens or raw-JSON-looking values always return an empty string.
 * Rendering interprets empty as hiding this cell, just like absent backend data.
 *
 * ⚠ **No discard-if-identifier-shaped heuristic here**, deliberately.
 * The prior `/^[a-z][a-z0-9]*([_.][a-z0-9]+)+$/i` also discarded
 * **valid filenames / table names** like `sales_2025.csv` and `fact_orders`,
 * precisely what users most want to see on this row.
 * Prevent `正在web_search` through another path: main copy **prefers human-readable tool-catalog labels**,
 * leaving unrecognized tools empty for rendering's `处理中` fallback (PRD P0-2's exact copy);
 * see `humanLabel`. The blacklist filters internal strings, not shapes.
 */
export function stripInternal(raw: string | null | undefined): string {
  return rejectInternal(stripToolSlugSuffix((raw ?? "").trim()));
}

/** The token and raw-JSON checks of `stripInternal`, without removing a trailing parenthesized identifier. */
export function rejectInternal(s: string): string {
  if (!s) return "";
  if (s.startsWith("{") || s.startsWith("[")) return "";
  for (const re of INTERNAL_TOKENS) {
    if (re.test(s)) return "";
  }
  return s;
}

/**
 * Remove trailing (tool name) from headings.
 *
 * ★ Final review caught this batch's costliest issue: backend `_tool_header_zh`
 * (`bowhead_core/subagent.py:5154`'s `_TOOL_HEADER_ZH`) **embeds slugs in headings**:
 *   `"bi_query"  → "查询数据 (bi_query)"`
 *   `"bi_schema" → "查 schema (bi_schema)"`
 *   `"kb_search" → "搜知识库 (kb_search)"`
 *   `"python_sandbox" → "跑代码 (Python)"`
 * These are the product's most common steps. None match the forbidden-token blacklist, so the current row renders
 * `正在查询数据 (bi_query)`, exactly the jargon PRD A5 removes.
 *
 * ⚠ **Every** authored fixture used clean `"查询数据"`, as did the spike,
 * hiding this from all-green local tests and visual self-review (`feedback_my_own_fixtures_are_the_happy_path`).
 *
 * Remove only parenthesized **pure ASCII identifiers**; retain Chinese annotations (`查询数据（2025年）`) unchanged.
 */
function stripToolSlugSuffix(s: string): string {
  return s.replace(/\s*[（(]\s*[A-Za-z][A-Za-z0-9_.+-]*\s*[)）]\s*$/, "").trim();
}


/** The fields that name a step. The turn store's `Step` and the step list's `StepView` both carry them. */
export interface StepNameSource {
  stepType?: string | null;
  toolName?: string | null;
  /** Backend heading. Chinese by definition (`subagent._tool_header_zh`), except headers worded from step facts. */
  headerZh?: string | null;
}

/**
 * The step's name in the interface language. **Empty when unrecognized**; never a raw tool identifier, so callers
 * skip the step or show their own fallback copy.
 *
 * ★ **Outside Chinese the catalog name wins** (2026-08-17, prompted by user screenshots): `header_zh` is Chinese by
 *   definition, and it used to override the catalog, so the English band read `加图表` and `跑代码` although
 *   `Add chart` / `Run code` existed. The 2026-12-11 English run found the same header on the Results › Code card
 *   ("运行代码") and the report toolbar ("In progress · 添加图表"); both now call this helper.
 *   Explicitly accepted cost: English loses the header's specificity (`查 schema · 27 测度 + 8 维度` → `Read schema`).
 * In Chinese the filtered backend heading comes first, because it is the most specific, then the catalog name.
 *
 * Team tools (`teammcp.<source>.<op>`) are named by `getToolMeta` as a localized "Team Tool · <op>", which matches the
 * backend heading in Chinese.
 *
 * `active` picks the catalog's ongoing form (`activeName`). Callers whose copy already wraps the name in an ongoing
 * phrase (`band_doing`: "正在{what}") pass false.
 */
export function stepDisplayName(s: StepNameSource, active = false): string {
  // `准备中` write-code / write-query rows use writing entries for names (see `tool-catalog.ts::writingDisplayKey`),
  // otherwise the English UI says "Run code" before execution begins.
  const tool = writingDisplayKey(s.stepType, s.toolName) ?? s.toolName ?? "";
  const catalogLabel = (): string => {
    const meta = tool ? getToolMeta(tool) : null;
    if (!meta) return "";
    const name = (active ? meta.activeName ?? meta.name : meta.name) || "";
    return isToolIdentifier(name, [tool, s.toolName]) ? "" : name;
  };
  if (!getCurrentLocale().toLowerCase().startsWith("zh")) {
    const fromCatalog = catalogLabel();
    if (fromCatalog) return fromCatalog;
  }
  const header = stripInternal(s.headerZh);
  if (header && !isToolIdentifier(header, [tool, s.toolName])) return header;
  return catalogLabel();
}

/** A name that is just the tool's wire identifier (an unmapped backend heading, or a catalog entry without copy). */
function isToolIdentifier(text: string, ids: readonly (string | null | undefined)[]): boolean {
  return ids.some((id) => Boolean(id) && (text === id || text === canonicalToolName(id as string)));
}
