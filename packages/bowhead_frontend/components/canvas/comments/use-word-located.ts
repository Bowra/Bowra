"use client";

/**
 * Where a Word version's paragraphs are drawn on its rendered pages (office comments §11.2), read once per render:
 * the pages' text is matched to the paragraphs' text, as the Word editor does.
 */

import { useEffect, useState } from "react";

import { readLocatePages } from "@/lib/document-layout";
import { locateParagraphs, type LocatedLine } from "@/lib/document-locate";
import type { DocumentAnchors } from "@/lib/office-comments";
import type { PdfDocumentLike } from "../presentation-edit/pdf-page";

export type WordLocated = {
  /** Each page's size in points. */
  pages: Array<{ width: number; height: number }>;
  /** The drawn lines of each paragraph found (table cells included). */
  located: Map<string, LocatedLine[]>;
};

/** Null until the pages' text has been read; a render without text still gives its pages, with nothing located. */
export function useWordLocated(pdf: PdfDocumentLike | null, paragraphs: DocumentAnchors["paragraphs"] | null): WordLocated | null {
  const [state, setState] = useState<{ pdf: PdfDocumentLike; paragraphs: DocumentAnchors["paragraphs"]; value: WordLocated } | null>(null);
  useEffect(() => {
    if (!pdf || !paragraphs) return;
    const controller = new AbortController();
    readLocatePages(pdf, controller.signal).then(
      (pages) => {
        if (controller.signal.aborted) return;
        const located = new Map<string, LocatedLine[]>();
        for (const result of locateParagraphs(pages, paragraphs.map(({ key, text }) => ({ key, text })))) {
          if (result.lines.length) located.set(result.key, result.lines);
        }
        setState({ pdf, paragraphs, value: { pages: pages.map(({ width, height }) => ({ width, height })), located } });
      },
      () => {
        if (controller.signal.aborted) return;
        const pages = Array.from({ length: pdf.numPages }, () => ({ width: 595, height: 842 }));
        setState({ pdf, paragraphs, value: { pages, located: new Map() } });
      },
    );
    return () => controller.abort();
  }, [paragraphs, pdf]);
  return state && state.pdf === pdf && state.paragraphs === paragraphs ? state.value : null;
}
