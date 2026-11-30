"use client";

/**
 * kb-matrix M1 — hover citation preview (level 1 of three-level source interaction).
 * Anchored to the cell's cite glyph; shows a 3-4 line passage with the
 * supporting sentence highlighted, or the degrade note when the excerpt
 * cannot be located (no chunk_id / no verbatim match). Content resolves via
 * useKbChunkContent (exact historical chunk, reauthorized on opening).
 * While the chunk loads it says so; a failed read says that too (hovering again reads again).
 */

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";

import { useKbChunkContent } from "@/lib/canvas-pm-adapter/kb-chunk-cache";
import { readableChunkText } from "@/lib/kb-snippet";
import type { MatrixCellVM } from "@/lib/kb-matrix/types";

/** approx-match threshold (Hypothesis degradation-ladder approach: highlight only sufficiently close matches, never force one). */
const APPROX_MIN_RATIO = 0.72;

function approxFindStripped(stripped: string, probe: string): number {
  // Normalized sliding window: highest character-position match ratio (anchors snippets lightly rewritten by the LLM).
  // O(n×m), but m≤80 and chunk ≤~24k chars, acceptable on the interaction path.
  if (probe.length < 12 || stripped.length < probe.length) return -1;
  let bestAt = -1;
  let bestScore = 0;
  const limit = stripped.length - probe.length;
  const step = probe.length > 40 ? 2 : 1; // Coarse scan suffices to anchor long probes.
  for (let at = 0; at <= limit; at += step) {
    let same = 0;
    for (let j = 0; j < probe.length; j++) {
      if (stripped[at + j] === probe[j]) same++;
    }
    const score = same / probe.length;
    if (score > bestScore) {
      bestScore = score;
      bestAt = at;
    }
  }
  return bestScore >= APPROX_MIN_RATIO ? bestAt : -1;
}

/**
 * normalize → exact substring → approx-match sliding window (M2 level 3, tech design §7.5;
 * fulfills registered M1 decision 4) → null (caller shows paragraph-level fallback note).
 */
export function locateExcerpt(
  content: string,
  excerpt: string | undefined,
): { before: string; hit: string; after: string } | null {
  if (!excerpt) return null;
  const probe = excerpt.replace(/\s+/g, "").slice(0, 80);
  if (!probe) return null;
  // Build an index of the content with whitespace stripped → map back to raw offsets.
  const rawToStripped: number[] = [];
  let stripped = "";
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (!/\s/.test(ch)) {
      rawToStripped.push(i);
      stripped += ch;
    }
  }
  let at = stripped.indexOf(probe);
  if (at === -1) at = approxFindStripped(stripped, probe);
  if (at === -1) return null;
  const start = rawToStripped[at];
  const end = rawToStripped[Math.min(at + probe.length - 1, rawToStripped.length - 1)] + 1;
  const ctx = 90;
  return {
    before: (start > ctx ? "…" : "") + content.slice(Math.max(0, start - ctx), start),
    hit: content.slice(start, end),
    after: content.slice(end, Math.min(content.length, end + ctx)) + (end + ctx < content.length ? "…" : ""),
  };
}

/**
 * Where the quote sits, for the source line (document matrix step 1 S7): the page when the file
 * has pages (PDF, slides, images), otherwise the paragraph from the chunk position. Cells written
 * before S7 keep the page they stored and have no chunk position.
 */
export function sourcePlaceLabel(
  t: ReturnType<typeof useTranslations>,
  page: number | null | undefined,
  chunkIndex: number | null | undefined,
): string | null {
  if (page != null) return t("page_n", { n: page });
  if (chunkIndex != null && chunkIndex > 0) return t("paragraph_n", { n: chunkIndex });
  return null;
}

/**
 * A cell's quote for the hover preview, the side panel and the phone sheet:
 * - `loading`: the cited chunk is being read (no fallback note yet);
 * - `located`: the quote found in the chunk (display text: parser markup removed from both);
 * - `excerpt`: the AI excerpt, not found verbatim (the chunk was read, is gone, or the server located none);
 * - `none`: nothing to quote;
 * - `error`: the chunk could not be read; `retry` reads it again. Reopening also reads again, and so does a newer
 *   version of the cell (`seq`).
 */
export type CellQuote =
  | { kind: "loading" }
  | { kind: "located"; before: string; hit: string; after: string }
  | { kind: "excerpt"; text: string }
  | { kind: "none" }
  | { kind: "error"; retry: () => void };

export function useCellQuote(fileId: string, cell: Pick<MatrixCellVM, "chunkId" | "sourceExcerpt" | "seq">): CellQuote {
  const [attempt, setAttempt] = useState(0);
  const chunk = useKbChunkContent(fileId, cell.chunkId, undefined, { single: true, reload: `${cell.seq ?? ""}:${attempt}` });
  const excerpt = cell.sourceExcerpt ? readableChunkText(cell.sourceExcerpt) : "";
  const content = chunk.status === "ready" ? chunk.content : null;
  const located = useMemo(() => (content !== null ? locateExcerpt(content, excerpt) : null), [content, excerpt]);
  if (chunk.status === "loading") return { kind: "loading" };
  if (chunk.status === "error") return { kind: "error", retry: () => setAttempt((n) => n + 1) };
  if (located) return { kind: "located", ...located };
  return excerpt ? { kind: "excerpt", text: excerpt } : { kind: "none" };
}

export interface CitePopoverProps {
  anchor: DOMRect;
  fileId: string;
  fileName: string;
  cell: MatrixCellVM;
}

export function CitePopover({ anchor, fileId, fileName, cell }: CitePopoverProps) {
  const t = useTranslations("kbMatrix");
  const quote = useCellQuote(fileId, cell);
  const place = sourcePlaceLabel(t, cell.page, cell.chunkIndex);

  const left = Math.max(8, Math.min(anchor.right - 288, (typeof window !== "undefined" ? window.innerWidth : 1440) - 296));
  const top = anchor.bottom + 6;

  return (
    <div className="mx-citepop" style={{ left, top }} data-testid="kb-matrix-citepop">
      <div className="frag" aria-busy={quote.kind === "loading" || undefined}>
        {quote.kind === "located" ? (
          <>
            {quote.before}
            <span className="mx-hl">{quote.hit}</span>
            {quote.after}
          </>
        ) : quote.kind === "excerpt" ? (
          <span className="mx-hl">{quote.text}</span>
        ) : quote.kind === "loading" ? (
          <span className="mx-quote-pending">{t("cite_loading")}</span>
        ) : quote.kind === "error" ? (
          <span>{t("cite_load_failed_hover")}</span>
        ) : (
          <span>{t("cite_unlocated")}</span>
        )}
      </div>
      <div className="src">
        {fileName}
        {place ? ` · ${place}` : ""}
      </div>
    </div>
  );
}
