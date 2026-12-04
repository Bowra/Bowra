/**
 * Comment batches on decks and Word files (docs/sprints/office-comments-2026-12-04/tech-design.md §6, §10–§11).
 *
 * A batch is version 3 of `presentationSelection` / `documentSelection`: up to 20 comments on one file
 * version, each a place and a note. It lives on the file's Composer chip like a page set, so drafts,
 * Send, history and recovery carry the same closed wire; the server checks every place again and
 * builds the model's facts from the file. Numbers follow the order the comments were written in and
 * close up when one is removed, so the pins always read 1…N.
 */

import { appFetch } from "@/lib/base-path";

/** At most this many comments per file (design §2). */
export const MAX_COMMENTS = 20;
export const MAX_NOTE_CHARS = 500;
export const MAX_COMMENTS_BYTES = 16_384;
export const MAX_QUOTE_CHARS = 200;

export type CommentPoint = { x: number; y: number };

export type DeckComment = {
  n: number;
  slideIndex: number;
  slideId: number;
  anchor: "element" | "slide";
  elementKey?: string;
  elementName?: string;
  elementKind?: "text" | "table" | "chart" | "picture" | "smartart" | "ole" | "other";
  point?: CommentPoint;
  note: string;
};

export type PresentationComments = { version: 3; artifactId: string; comments: DeckComment[] };

export type WordComment = {
  n: number;
  anchor: "paragraph" | "quote" | "table" | "page";
  paragraphKey?: string;
  paragraphName?: string;
  quote?: string;
  tableKey?: string;
  page?: number;
  point?: CommentPoint;
  note: string;
};

export type DocumentComments = { version: 3; artifactId: string; comments: WordComment[] };

const ELEMENT_KINDS = new Set(["text", "table", "chart", "picture", "smartart", "ole", "other"]);
const PARAGRAPH_KEY = /^document:[a-z0-9.]{1,120}$/;
const ELEMENT_KEY = /^[0-9]{1,10}:[0-9]{1,10}$/;

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const onlyKeys = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).every((key) => keys.includes(key));
const isInt = (value: unknown, min: number, max: number) => Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max;

/** A note as the server stores it: trimmed, 1–500 characters, no control characters but newlines; null otherwise. */
export function cleanNote(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const note = value.trim();
  if (note.length < 1 || note.length > MAX_NOTE_CHARS) return null;
  // eslint-disable-next-line no-control-regex -- the rule is about control characters.
  if (/[\u0000-\u0009\u000b-\u001f\u007f]/.test(note)) return null;
  return note;
}

function cleanPoint(value: unknown): CommentPoint | null {
  if (!isRecord(value) || !onlyKeys(value, ["x", "y"])) return null;
  const { x, y } = value;
  const ok = (coordinate: unknown) => typeof coordinate === "number" && coordinate >= 0 && coordinate <= 1 && Math.round(coordinate * 1000) / 1000 === coordinate;
  return ok(x) && ok(y) ? { x: x as number, y: y as number } : null;
}

/** A click on the page as a point with three decimals, as the wire takes it. */
export function pointAt(x: number, y: number): CommentPoint {
  const round = (value: number) => Math.min(1, Math.max(0, Math.round(value * 1000) / 1000));
  return { x: round(x), y: round(y) };
}

const fits = (wire: unknown) => new TextEncoder().encode(JSON.stringify(wire)).length <= MAX_COMMENTS_BYTES;

function ascending(comments: ReadonlyArray<{ n: number }>): boolean {
  return comments.every((comment, index) => index === 0 || comment.n > comments[index - 1].n);
}

function cleanDeckComment(value: unknown): DeckComment | null {
  if (!isRecord(value) || !onlyKeys(value, ["n", "slideIndex", "slideId", "anchor", "elementKey", "elementName", "elementKind", "point", "note"])) return null;
  const note = cleanNote(value.note);
  if (!note || !isInt(value.n, 1, MAX_COMMENTS) || !isInt(value.slideIndex, 1, 64) || !isInt(value.slideId, 1, 2 ** 31 - 1)) return null;
  const point = value.point === undefined ? undefined : cleanPoint(value.point);
  if (point === null) return null;
  const comment: DeckComment = { n: value.n as number, slideIndex: value.slideIndex as number, slideId: value.slideId as number, anchor: "slide", note };
  if (value.anchor === "element") {
    if (typeof value.elementKey !== "string" || !ELEMENT_KEY.test(value.elementKey) || value.elementKey.split(":")[0] !== String(value.slideId)) return null;
    if (typeof value.elementName !== "string" || value.elementName.length > 200) return null;
    if (typeof value.elementKind !== "string" || !ELEMENT_KINDS.has(value.elementKind)) return null;
    Object.assign(comment, { anchor: "element", elementKey: value.elementKey, elementName: value.elementName, elementKind: value.elementKind });
  } else if (value.anchor !== "slide" || value.elementKey !== undefined || value.elementName !== undefined || value.elementKind !== undefined || !point) {
    return null;
  }
  if (point) comment.point = point;
  return comment;
}

export function canonicalizePresentationComments(value: unknown): PresentationComments | null {
  if (!isRecord(value) || !onlyKeys(value, ["version", "artifactId", "comments"]) || value.version !== 3) return null;
  if (typeof value.artifactId !== "string" || value.artifactId.length < 1 || value.artifactId.length > 128) return null;
  if (!Array.isArray(value.comments) || value.comments.length < 1 || value.comments.length > MAX_COMMENTS) return null;
  const comments = value.comments.map(cleanDeckComment);
  if (comments.some((comment) => comment === null) || !ascending(comments as DeckComment[])) return null;
  const wire: PresentationComments = { version: 3, artifactId: value.artifactId, comments: comments as DeckComment[] };
  return fits(wire) ? wire : null;
}

function cleanWordComment(value: unknown): WordComment | null {
  if (!isRecord(value) || !onlyKeys(value, ["n", "anchor", "paragraphKey", "paragraphName", "quote", "tableKey", "page", "point", "note"])) return null;
  const note = cleanNote(value.note);
  if (!note || !isInt(value.n, 1, MAX_COMMENTS)) return null;
  const point = value.point === undefined ? undefined : cleanPoint(value.point);
  if (point === null) return null;
  if (value.page !== undefined && !isInt(value.page, 1, 300)) return null;
  if (value.paragraphName !== undefined && (typeof value.paragraphName !== "string" || value.paragraphName.length > 200)) return null;
  const paragraph = typeof value.paragraphKey === "string" && PARAGRAPH_KEY.test(value.paragraphKey);
  const table = typeof value.tableKey === "string" && PARAGRAPH_KEY.test(value.tableKey);
  const quote = typeof value.quote === "string" && value.quote.trim().length > 0 && value.quote.length <= MAX_QUOTE_CHARS;
  const shapes: Record<string, boolean> = {
    paragraph: paragraph && value.quote === undefined && value.tableKey === undefined,
    quote: paragraph && quote && value.tableKey === undefined,
    table: table && value.paragraphKey === undefined && value.quote === undefined,
    page: value.page !== undefined && value.paragraphKey === undefined && value.quote === undefined && value.tableKey === undefined,
  };
  if (typeof value.anchor !== "string" || !shapes[value.anchor]) return null;
  const comment: WordComment = { n: value.n as number, anchor: value.anchor as WordComment["anchor"], note };
  for (const key of ["paragraphKey", "paragraphName", "quote", "tableKey", "page"] as const) {
    if (value[key] !== undefined) (comment as Record<string, unknown>)[key] = value[key];
  }
  if (point) comment.point = point;
  return comment;
}

export function canonicalizeDocumentComments(value: unknown): DocumentComments | null {
  if (!isRecord(value) || !onlyKeys(value, ["version", "artifactId", "comments"]) || value.version !== 3) return null;
  if (typeof value.artifactId !== "string" || value.artifactId.length < 1 || value.artifactId.length > 128) return null;
  if (!Array.isArray(value.comments) || value.comments.length < 1 || value.comments.length > MAX_COMMENTS) return null;
  const comments = value.comments.map(cleanWordComment);
  if (comments.some((comment) => comment === null) || !ascending(comments as WordComment[])) return null;
  const wire: DocumentComments = { version: 3, artifactId: value.artifactId, comments: comments as WordComment[] };
  return fits(wire) ? wire : null;
}

// ── Changing a batch ─────────────────────────────────────────────────────────────────

export type CommentChange = "added" | "updated" | "removed" | "limit" | "invalid";

function renumbered<T extends { n: number }>(comments: ReadonlyArray<T>): T[] {
  return comments.map((comment, index) => ({ ...comment, n: index + 1 }));
}

/** Adds a deck comment at the end; `limit` at 20, `invalid` when the note or place does not fit the wire. */
export function addDeckComment(
  current: PresentationComments | null | undefined,
  artifactId: string,
  comment: Omit<DeckComment, "n">,
): { batch: PresentationComments | null; outcome: CommentChange } {
  const existing = current?.artifactId === artifactId ? current.comments : [];
  if (existing.length >= MAX_COMMENTS) return { batch: current ?? null, outcome: "limit" };
  const batch = canonicalizePresentationComments({ version: 3, artifactId, comments: renumbered([...existing, { ...comment, n: 0 }]) });
  return batch ? { batch, outcome: "added" } : { batch: current ?? null, outcome: "invalid" };
}

/** Rewrites comment `n`'s note; an empty note removes it. */
export function updateDeckComment(current: PresentationComments, n: number, note: string): { batch: PresentationComments | null; outcome: CommentChange } {
  if (!note.trim()) return removeDeckComment(current, n);
  const batch = canonicalizePresentationComments({ ...current, comments: current.comments.map((comment) => (comment.n === n ? { ...comment, note } : comment)) });
  return batch ? { batch, outcome: "updated" } : { batch: current, outcome: "invalid" };
}

/** Removes comment `n` and closes up the numbers; null when none is left, so the chip goes. */
export function removeDeckComment(current: PresentationComments, n: number): { batch: PresentationComments | null; outcome: CommentChange } {
  const rest = current.comments.filter((comment) => comment.n !== n);
  if (!rest.length) return { batch: null, outcome: "removed" };
  return { batch: canonicalizePresentationComments({ ...current, comments: renumbered(rest) }), outcome: "removed" };
}

/** Removes comment `n` from either kind of batch and closes up the numbers; null when none is left. */
export function removeComment<T extends PresentationComments | DocumentComments>(batch: T, n: number): T | null {
  const rest = (batch.comments as Array<{ n: number }>).filter((comment) => comment.n !== n);
  return rest.length ? ({ ...batch, comments: renumbered(rest) } as T) : null;
}

/** The slides a batch comments on, in page order, with how many comments each has. */
export function commentedPages(batch: PresentationComments | null | undefined): Map<number, number> {
  const pages = new Map<number, number>();
  for (const comment of batch?.comments ?? []) pages.set(comment.slideIndex, (pages.get(comment.slideIndex) ?? 0) + 1);
  return pages;
}

// ── Anchors of a version (design §10) ────────────────────────────────────────────────

export type DeckAnchorElement = { key: string; shape_id: number; name: string; kind: string; box: [number, number, number, number] | null; excerpt: string };
export type DeckAnchors = {
  kind: "deck";
  artifact_id: string;
  version_no: number;
  /** The slide's size in EMU, for its aspect. */
  slide_width: number;
  slide_height: number;
  slides: Array<{ slide_id: number; index: number; title: string | null; elements: DeckAnchorElement[] }>;
};
export type DocumentAnchors = {
  kind: "document";
  artifact_id: string;
  version_no: number;
  paragraphs: Array<{ key: string; kind: string; text: string; heading_level?: number; table?: { key: string; row: number; col: number } }>;
};

export class CommentAnchorsError extends Error {
  constructor(readonly code: string, readonly status: number | null = null) {
    super(code);
    this.name = "CommentAnchorsError";
  }
}

const isBox = (value: unknown): value is [number, number, number, number] =>
  Array.isArray(value) && value.length === 4 && value.every((item) => typeof item === "number" && Number.isFinite(item));

export function parseCommentAnchors(value: unknown): DeckAnchors | DocumentAnchors {
  if (!isRecord(value) || typeof value.artifact_id !== "string" || typeof value.version_no !== "number") throw new CommentAnchorsError("response_invalid");
  if (value.kind === "deck" && Array.isArray(value.slides)) {
    return {
      kind: "deck",
      artifact_id: value.artifact_id,
      version_no: value.version_no,
      slide_width: typeof value.slide_width === "number" && value.slide_width > 0 ? value.slide_width : 12192000,
      slide_height: typeof value.slide_height === "number" && value.slide_height > 0 ? value.slide_height : 6858000,
      slides: value.slides.filter(isRecord).map((slide) => ({
        slide_id: Number(slide.slide_id),
        index: Number(slide.index),
        title: typeof slide.title === "string" ? slide.title : null,
        elements: (Array.isArray(slide.elements) ? slide.elements : []).filter(isRecord).flatMap((element) =>
          typeof element.key === "string" && typeof element.name === "string" && typeof element.kind === "string"
            ? [{
              key: element.key, shape_id: Number(element.shape_id), name: element.name, kind: element.kind,
              box: isBox(element.box) ? element.box : null, excerpt: typeof element.excerpt === "string" ? element.excerpt : "",
            }]
            : []),
      })),
    };
  }
  if (value.kind === "document" && Array.isArray(value.paragraphs)) {
    return {
      kind: "document",
      artifact_id: value.artifact_id,
      version_no: value.version_no,
      paragraphs: value.paragraphs.filter(isRecord).flatMap((paragraph) =>
        typeof paragraph.key === "string" && typeof paragraph.text === "string"
          ? [{
            key: paragraph.key,
            kind: String(paragraph.kind ?? "body"),
            text: paragraph.text,
            ...(typeof paragraph.heading_level === "number" ? { heading_level: paragraph.heading_level } : {}),
            ...(isRecord(paragraph.table) && typeof paragraph.table.key === "string"
              ? { table: { key: paragraph.table.key, row: Number(paragraph.table.row), col: Number(paragraph.table.col) } }
              : {}),
          }]
          : []),
    };
  }
  throw new CommentAnchorsError("response_invalid");
}

export async function fetchCommentAnchors({ sessionId, artifactId, signal }: { sessionId: string; artifactId: string; signal?: AbortSignal }): Promise<DeckAnchors | DocumentAnchors> {
  let response: Response;
  try {
    response = await appFetch(`/api/v1/sessions/${encodeURIComponent(sessionId)}/results/comment-anchors`, {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ artifact_id: artifactId }),
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new CommentAnchorsError("network");
  }
  if (!response.ok) {
    let code = "request_failed";
    try {
      const body = await response.json() as { error?: { code?: unknown } };
      if (typeof body?.error?.code === "string") code = body.error.code;
    } catch {
      // The status says enough.
    }
    throw new CommentAnchorsError(code, response.status);
  }
  return parseCommentAnchors(await response.json() as unknown);
}
