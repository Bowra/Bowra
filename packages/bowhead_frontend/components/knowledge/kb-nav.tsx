"use client";

import type { KbDocTypeDTO } from "@/lib/kb-knowledge-tables-api";

export type KbSection = "bases" | "matrix" | "records" | "templates";

/** The sections, in tab order (Q1). */
export const KB_BASES_SECTIONS: readonly KbSection[] = ["bases", "matrix", "records", "templates"];

/** Item counts; null = loading (placeholder), undefined = hidden (read failure). */
export type KbNavCounts = Partial<Record<KbSection, number | null>>;

export const KB_SECTION_PATHS: Record<KbSection, string> = {
  bases: "/knowledge/",
  matrix: "/knowledge/matrix/",
  records: "/knowledge/extraction-tables/",
  templates: "/knowledge/templates/",
};

export const NEW_MATRIX_PATH = "/knowledge/matrix/new/";

export function matrixHref(matrixId: string): string {
  return `/knowledge/matrix/view/?view=${encodeURIComponent(matrixId)}`;
}

export function extractionRecordsHref(viewId: string): string {
  return `/knowledge/extraction-tables/records/?view=${encodeURIComponent(viewId)}`;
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
