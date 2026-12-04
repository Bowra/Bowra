"use client";

/**
 * Knowledge-base sections (knowledge bases PRD §4.1 Q1), addressed by `?tab=`: Knowledge bases (the directory,
 * `bases`) / Document matrix / Extraction tables (`records`: results plus the extraction-table definitions) /
 * Templates (matrix templates only); old `?tab=files` links open the directory. The sections render as the page's
 * underline tabs (PageTabs, Header, Language & Paging Spec §2, D5): loading counts show placeholders, never 0;
 * failed reads show no count.
 */

import type { KbDocTypeDTO } from "@/lib/kb-knowledge-tables-api";

export type KbSection = "bases" | "matrix" | "records" | "templates";

/** The sections, in tab order (Q1). */
export const KB_BASES_SECTIONS: readonly KbSection[] = ["bases", "matrix", "records", "templates"];

/** Item counts; null = loading (placeholder), undefined = hidden (read failure). */
export type KbNavCounts = Partial<Record<KbSection, number | null>>;

/**
 * URL → tab. `?tab=bases|matrix|records|templates`; support old links:
 * `tab=matrix&view=templates` → Templates, `tab=matrix&view=tpl_*` (old links) → Extraction tables.
 * Anything else (no tab, `tab=files`, `tab=bases`) is the directory.
 */
export function resolveKbSection(tab: string | null, view: string | null): KbSection {
  if (tab === "templates") return "templates";
  if (tab === "records") return "records";
  if (tab === "matrix") {
    if (view === "templates") return "templates";
    if (view?.startsWith("tpl_")) return "records";
    return "matrix";
  }
  return "bases";
}

type DocTypeCountSource = Pick<KbDocTypeDTO, "doc_type_id" | "kind" | "record_count">;

function isExtractionTable(dt: Pick<KbDocTypeDTO, "kind">): boolean {
  return (dt.kind ?? "manual") === "manual";
}

/**
 * Extraction tables tab: every extraction table (kind=manual) plus every other table with results,
 * counted once each — the objects the tab lists.
 */
export function extractionTablesListedCount(docTypes: {
  items: readonly DocTypeCountSource[];
  stats: Record<string, { total?: number } | undefined>;
}): number {
  return docTypes.items.filter(
    (dt) => isExtractionTable(dt) || (docTypes.stats[dt.doc_type_id]?.total ?? dt.record_count ?? 0) > 0,
  ).length;
}

/** Templates tab: matrix templates only (built-in, mine, the Team library). */
export function matrixTemplatesListedCount(items: readonly Pick<KbDocTypeDTO, "kind">[], teamEntries: readonly unknown[]): number {
  return items.filter((dt) => !isExtractionTable(dt)).length + teamEntries.length;
}
