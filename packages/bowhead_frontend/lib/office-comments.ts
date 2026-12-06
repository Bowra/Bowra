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
import { requestCanvasDataFocus } from "@/lib/canvas-workspace-focus";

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

/** Gives comment `n` a new place on the batch's version, keeping its number and note. */
export function repointDeckComment(
  current: PresentationComments,
  n: number,
  place: Omit<DeckComment, "n" | "note">,
): { batch: PresentationComments; outcome: CommentChange } {
  const batch = canonicalizePresentationComments({
    ...current,
    comments: current.comments.map((comment) => (comment.n === n ? { ...place, n, note: comment.note } : comment)),
  });
  return batch ? { batch, outcome: "updated" } : { batch: current, outcome: "invalid" };
}

/** Adds a Word comment at the end; `limit` at 20, `invalid` when the note or place does not fit the wire. */
export function addWordComment(
  current: DocumentComments | null | undefined,
  artifactId: string,
  comment: Omit<WordComment, "n">,
): { batch: DocumentComments | null; outcome: CommentChange } {
  const existing = current?.artifactId === artifactId ? current.comments : [];
  if (existing.length >= MAX_COMMENTS) return { batch: current ?? null, outcome: "limit" };
  const batch = canonicalizeDocumentComments({ version: 3, artifactId, comments: renumbered([...existing, { ...comment, n: 0 }]) });
  return batch ? { batch, outcome: "added" } : { batch: current ?? null, outcome: "invalid" };
}

/** Rewrites comment `n`'s note in either kind of batch; an empty note removes it. */
export function updateComment<T extends PresentationComments | DocumentComments>(current: T, n: number, note: string): T | null {
  if (!note.trim()) return removeComment(current, n);
  const next = { ...current, comments: (current.comments as Array<{ n: number; note: string }>).map((comment) => (comment.n === n ? { ...comment, note } : comment)) };
  const canonical = isDeckBatch(current) ? canonicalizePresentationComments(next) : canonicalizeDocumentComments(next);
  return (canonical as T | null) ?? current;
}

/** Gives Word comment `n` a new place on the batch's version, keeping its number and note. */
export function repointWordComment(current: DocumentComments, n: number, place: Omit<WordComment, "n" | "note">): { batch: DocumentComments; outcome: CommentChange } {
  const batch = canonicalizeDocumentComments({
    ...current,
    comments: current.comments.map((comment) => (comment.n === n ? { ...place, n, note: comment.note } : comment)),
  });
  return batch ? { batch, outcome: "updated" } : { batch: current, outcome: "invalid" };
}

/** Whether a Word comment's place exists in this version: its paragraph (with the phrase), table or page. */
export function isWordPlaced(comment: WordComment, anchors: DocumentAnchors | null, pageCount: number | null): boolean {
  if (comment.anchor === "page") return !pageCount || (comment.page ?? 0) <= pageCount;
  if (!anchors) return true;
  if (comment.anchor === "table") return anchors.paragraphs.some((paragraph) => paragraph.table?.key === comment.tableKey);
  const paragraph = anchors.paragraphs.find((value) => value.key === comment.paragraphKey);
  if (!paragraph) return false;
  return comment.anchor !== "quote" || flatText(paragraph.text).includes(flatText(comment.quote ?? ""));
}

/** Text compared with whitespace removed, as the server checks a quote against its paragraph. */
export function flatText(text: string): string {
  return text.normalize("NFKC").replace(/\s+/gu, "");
}

/** Whether a comment's place exists in these anchors (a comment moved from an older version may have lost it). */
export function isPlaced(comment: DeckComment, anchors: DeckAnchors | null): boolean {
  if (!anchors) return true;
  const slide = anchors.slides[comment.slideIndex - 1];
  if (!slide || slide.slide_id !== comment.slideId) return false;
  return comment.anchor !== "element" || slide.elements.some((element) => element.key === comment.elementKey);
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
/** A version as a chat reference names it (Send checks filename, MIME type and size exactly). */
export type VersionHead = { artifact_id: string; version_no: number; filename: string; mime: string; size: number };
/** The newest live version of the file's lineage (it is the version itself when nothing newer exists). */
export type LatestVersion = VersionHead & { created_at: string | null };
export type DeckAnchors = VersionHead & {
  kind: "deck";
  latest?: LatestVersion;
  /** The slide's size in EMU, for its aspect. */
  slide_width: number;
  slide_height: number;
  slides: Array<{ slide_id: number; index: number; title: string | null; elements: DeckAnchorElement[] }>;
};
export type DocumentAnchors = VersionHead & {
  kind: "document";
  latest?: LatestVersion;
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

function parseHead(value: Record<string, unknown>): VersionHead | null {
  if (typeof value.artifact_id !== "string" || !isInt(value.version_no, 1, 1_000_000)) return null;
  return {
    artifact_id: value.artifact_id,
    version_no: value.version_no as number,
    filename: typeof value.filename === "string" ? value.filename : "",
    mime: typeof value.mime === "string" ? value.mime : "",
    size: isInt(value.size, 0, Number.MAX_SAFE_INTEGER) ? value.size as number : 0,
  };
}

function parseLatest(value: unknown): { latest?: LatestVersion } {
  const head = isRecord(value) ? parseHead(value) : null;
  if (!head || !isRecord(value)) return {};
  return { latest: { ...head, created_at: typeof value.created_at === "string" ? value.created_at : null } };
}

export function parseCommentAnchors(value: unknown): DeckAnchors | DocumentAnchors {
  const head = isRecord(value) ? parseHead(value) : null;
  if (!isRecord(value) || !head) throw new CommentAnchorsError("response_invalid");
  if (value.kind === "deck" && Array.isArray(value.slides)) {
    return {
      kind: "deck",
      ...head,
      ...parseLatest(value.latest),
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
      ...head,
      ...parseLatest(value.latest),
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

async function postComments(sessionId: string, path: string, body: unknown, signal?: AbortSignal): Promise<unknown> {
  let response: Response;
  try {
    response = await appFetch(`/api/v1/sessions/${encodeURIComponent(sessionId)}/results/${path}`, {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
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
  return await response.json() as unknown;
}

export async function fetchCommentAnchors({ sessionId, artifactId, signal }: { sessionId: string; artifactId: string; signal?: AbortSignal }): Promise<DeckAnchors | DocumentAnchors> {
  return parseCommentAnchors(await postComments(sessionId, "comment-anchors", { artifact_id: artifactId }, signal));
}

export type CommentBatch = PresentationComments | DocumentComments;

/** A deck batch, told apart from a Word batch by its comments' shape. */
export function isDeckBatch(batch: CommentBatch): batch is PresentationComments {
  return batch.comments.every((comment) => "slideIndex" in comment);
}

function remapWire(batch: CommentBatch): Array<Record<string, unknown>> {
  if (isDeckBatch(batch)) {
    return batch.comments.map((comment) => ({
      n: comment.n,
      anchor: comment.anchor,
      slide_id: comment.slideId,
      ...(comment.anchor === "element" && comment.elementKey ? { element_key: comment.elementKey } : {}),
    }));
  }
  return batch.comments.map((comment) => ({
    n: comment.n,
    anchor: comment.anchor,
    ...(comment.paragraphKey ? { paragraph_key: comment.paragraphKey } : {}),
    ...(comment.tableKey ? { table_key: comment.tableKey } : {}),
    ...(comment.quote ? { quote: comment.quote } : {}),
    ...(comment.anchor === "page" && comment.page ? { page: comment.page } : {}),
  }));
}

/**
 * Moves a batch to another live version of the file (design §11.5) by the server's matching rules. Comments whose
 * place is gone keep their old place and are listed in `unmatched`: the view asks for a new place, and Send refuses
 * them by number until they have one. A moved Word comment drops the page and point it was seen at; its paragraph
 * or table places it.
 */
export async function remapComments<T extends CommentBatch>({ sessionId, batch, toArtifactId, signal }: {
  sessionId: string;
  batch: T;
  toArtifactId: string;
  signal?: AbortSignal;
}): Promise<{ batch: T; unmatched: number[] }> {
  const body = await postComments(sessionId, "comment-anchors/remap", {
    artifact_id: batch.artifactId,
    to_artifact_id: toArtifactId,
    comments: remapWire(batch),
  }, signal);
  if (!isRecord(body) || body.artifact_id !== toArtifactId || !Array.isArray(body.moved) || !Array.isArray(body.unmatched)) {
    throw new CommentAnchorsError("response_invalid");
  }
  const moved = new Map(body.moved.filter(isRecord).map((item) => [Number(item.n), item]));
  const unmatched = body.unmatched.filter((n): n is number => Number.isInteger(n));
  let next: CommentBatch | null;
  if (isDeckBatch(batch)) {
    const comments = batch.comments.map((comment): DeckComment => {
      const place = moved.get(comment.n);
      if (!place || !isInt(place.slide_index, 1, 10_000) || !isInt(place.slide_id, 0, 2 ** 32)) return comment;
      const slide = { slideIndex: place.slide_index as number, slideId: place.slide_id as number };
      return comment.anchor === "element" && typeof place.element_key === "string"
        ? { ...comment, ...slide, elementKey: place.element_key }
        : { ...comment, ...slide };
    });
    next = canonicalizePresentationComments({ version: 3, artifactId: toArtifactId, comments });
  } else {
    const comments = batch.comments.map((comment): WordComment => {
      const place = moved.get(comment.n);
      if (!place || comment.anchor === "page") return comment;
      const { page: _page, point: _point, ...rest } = comment;
      if (comment.anchor === "table" && typeof place.table_key === "string") return { ...rest, tableKey: place.table_key };
      if (typeof place.paragraph_key === "string") return { ...rest, paragraphKey: place.paragraph_key };
      return comment;
    });
    next = canonicalizeDocumentComments({ version: 3, artifactId: toArtifactId, comments });
  }
  if (!next) throw new CommentAnchorsError("response_invalid");
  return { batch: next as T, unmatched };
}

// ── What became of each comment, from the answer (design §9, §11.4) ───────────────────

export type CommentStatus = "done" | "partial" | "not_done" | "unreported";
export type CommentFact = "changed" | "unchanged" | "removed" | "not_compared";
export type CommentResultItem = {
  n: number;
  anchor: string;
  note: string;
  page?: number;
  name?: string;
  quote?: string;
  point?: CommentPoint;
  status: CommentStatus;
  explanation?: string;
  fact: CommentFact;
  newKey?: string;
  newPage?: number;
  quoteKept?: boolean;
};
export type CommentResultFile = {
  file: string;
  kind: "deck" | "document";
  filename: string;
  version: number;
  newArtifactId?: string;
  newVersion?: number;
  newFilename?: string;
  items: CommentResultItem[];
};

const STATUSES = new Set<CommentStatus>(["done", "partial", "not_done", "unreported"]);
const ANCHORS = new Set(["element", "slide", "paragraph", "quote", "table", "page"]);
const FACTS = new Set<CommentFact>(["changed", "unchanged", "removed", "not_compared"]);
const optionalString = (value: unknown, key: string) => (typeof value === "string" && value ? { [key]: value } : {});
const optionalInt = (value: unknown, key: string) => (isInt(value, 1, 100_000) ? { [key]: value as number } : {});

/** `lead.final.payload.comment_results`, kept to the fields the card reads; anything malformed is left out. */
export function commentResultsOf(finalPayload: unknown): CommentResultFile[] {
  const raw = isRecord(finalPayload) ? finalPayload.comment_results : undefined;
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).flatMap((entry): CommentResultFile[] => {
    if (typeof entry.file !== "string" || !entry.file || !Array.isArray(entry.items)) return [];
    const items = entry.items.filter(isRecord).flatMap((item): CommentResultItem[] => {
      if (!isInt(item.n, 1, MAX_COMMENTS) || typeof item.note !== "string") return [];
      const point = cleanPoint(item.point);
      return [{
        n: item.n as number,
        anchor: typeof item.anchor === "string" ? item.anchor : "",
        note: item.note,
        ...optionalInt(item.page, "page"),
        ...optionalString(item.name, "name"),
        ...optionalString(item.quote, "quote"),
        ...(point ? { point } : {}),
        status: STATUSES.has(item.status as CommentStatus) ? item.status as CommentStatus : "unreported",
        ...optionalString(item.explanation, "explanation"),
        fact: FACTS.has(item.fact as CommentFact) ? item.fact as CommentFact : "not_compared",
        ...optionalString(item.newKey, "newKey"),
        ...optionalInt(item.newPage, "newPage"),
        ...(typeof item.quoteKept === "boolean" ? { quoteKept: item.quoteKept } : {}),
      }];
    });
    if (!items.length) return [];
    return [{
      file: entry.file,
      kind: entry.kind === "document" ? "document" : "deck",
      filename: typeof entry.filename === "string" ? entry.filename : "",
      version: isInt(entry.version, 1, 100_000) ? entry.version as number : 1,
      ...optionalString(entry.newArtifactId, "newArtifactId"),
      ...optionalInt(entry.newVersion, "newVersion"),
      ...optionalString(entry.newFilename, "newFilename"),
      items,
    }];
  });
}

/** The comments the model did not finish: partly done or not done (design §11.4). */
export const unfinished = (entry: CommentResultFile) => entry.items.filter((item) => item.status === "partial" || item.status === "not_done");

/**
 * A batch on the new version from the unfinished comments whose place the new version still has; the others are
 * returned by number so the card can name them. `label` names an element the way the comment mode does.
 */
export function putBackBatch(
  entry: CommentResultFile,
  anchors: DeckAnchors,
  label: (element: DeckAnchorElement) => string,
): { batch: PresentationComments | null; missing: number[] } {
  const comments: DeckComment[] = [];
  const placed: number[] = [];
  const missing: number[] = [];
  for (const item of unfinished(entry)) {
    const slide = item.newPage ? anchors.slides[item.newPage - 1] : undefined;
    const element = slide && item.anchor === "element" && item.newKey ? slide.elements.find((value) => value.key === item.newKey) : undefined;
    if (!slide || item.fact === "removed" || (item.anchor === "element" && !element)) {
      missing.push(item.n);
    } else if (element) {
      placed.push(item.n);
      comments.push({
        n: comments.length + 1, slideIndex: slide.index, slideId: slide.slide_id, anchor: "element",
        elementKey: element.key, elementName: label(element).slice(0, 200), elementKind: toElementKind(element.kind), note: item.note,
      });
    } else {
      placed.push(item.n);
      comments.push({ n: comments.length + 1, slideIndex: slide.index, slideId: slide.slide_id, anchor: "slide", point: item.point ?? { x: 0.5, y: 0.5 }, note: item.note });
    }
  }
  const batch = comments.length ? canonicalizePresentationComments({ version: 3, artifactId: anchors.artifact_id, comments }) : null;
  return { batch, missing: batch || !comments.length ? missing : [...missing, ...placed].sort((a, b) => a - b) };
}

/** The Word counterpart of `putBackBatch`: paragraphs, phrases still in their paragraph, tables and pages. */
export function putBackDocumentBatch(
  entry: CommentResultFile,
  anchors: DocumentAnchors,
  label: (comment: Pick<WordComment, "anchor" | "paragraphKey" | "tableKey" | "quote">) => string,
): { batch: DocumentComments | null; missing: number[] } {
  const comments: WordComment[] = [];
  const placed: number[] = [];
  const missing: number[] = [];
  for (const item of unfinished(entry)) {
    let place: Omit<WordComment, "n" | "note"> | null = null;
    if (item.fact !== "removed") {
      if (item.anchor === "page" && item.newPage) {
        place = { anchor: "page", page: item.newPage, ...(item.point ? { point: item.point } : {}) };
      } else if (item.anchor === "table" && item.newKey) {
        place = { anchor: "table", tableKey: item.newKey };
      } else if ((item.anchor === "paragraph" || item.anchor === "quote") && item.newKey) {
        place = item.anchor === "quote" && item.quote && item.quoteKept !== false
          ? { anchor: "quote", paragraphKey: item.newKey, quote: item.quote }
          : item.anchor === "paragraph" ? { anchor: "paragraph", paragraphKey: item.newKey } : null;
      }
    }
    const candidate = place ? { ...place, n: comments.length + 1, note: item.note } as WordComment : null;
    if (!candidate || !isWordPlaced(candidate, anchors, null)) {
      missing.push(item.n);
      continue;
    }
    const name = label(candidate).slice(0, 200);
    placed.push(item.n);
    comments.push(name && candidate.anchor !== "page" ? { ...candidate, paragraphName: name } : candidate);
  }
  const batch = comments.length ? canonicalizeDocumentComments({ version: 3, artifactId: anchors.artifact_id, comments }) : null;
  return { batch, missing: batch || !comments.length ? missing : [...missing, ...placed].sort((a, b) => a - b) };
}

export function toElementKind(kind: string): DeckComment["elementKind"] {
  return ELEMENT_KINDS.has(kind) ? kind as DeckComment["elementKind"] : "other";
}

/** How the comment mode names an element: its kind and the start of its text (文本框「一季度总体表现」), in the reader's wording. */
export function elementLabelOf(element: DeckAnchorElement, format: (kind: string, text: string) => string): string {
  return format(element.kind, element.excerpt || element.name).slice(0, 200);
}

// ── Opening the comment view from elsewhere (design §11.3, §11.4) ─────────────────────

/** What the view shows of a comment in review: a place on the shown version, or none when it is gone. */
export type ReviewComment = {
  n: number;
  note: string;
  anchor: DeckComment["anchor"] | WordComment["anchor"];
  /** The slide of a deck comment, or the page of a Word page comment (other Word comments are found by `key`). */
  page?: number;
  /** The element, paragraph or table. */
  key?: string;
  point?: CommentPoint;
  quote?: string;
  /** The place as written, for the list ("第 1 页 · 文本框「…」"). */
  place?: string;
  status?: CommentStatus;
  fact?: CommentFact;
};

/**
 * `write`: the comment mode on this version (the Composer chip's 「打开批注」). `review`: read-only, showing given
 * comments (a sent message's chip, the result card's 「查看」).
 */
export type CommentViewRequest =
  | { mode: "write"; artifactId: string; page?: number }
  | { mode: "review"; artifactId: string; comments: ReviewComment[]; page?: number; active?: number; origin: "sent" | "result" };

let pendingRequest: (CommentViewRequest & { at: number }) | null = null;
const listeners = new Set<() => void>();
/** A request no preview picked up (Results closed, another file) is dropped after this long. */
const REQUEST_TTL_MS = 15_000;

export function requestCommentView(request: CommentViewRequest, now = Date.now()): void {
  pendingRequest = { ...request, at: now };
  for (const listener of listeners) listener();
}

export function subscribeCommentView(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The pending request for this version, taken once by the preview that shows it. */
export function takeCommentViewRequest(artifactId: string, now = Date.now()): CommentViewRequest | null {
  if (!pendingRequest || pendingRequest.artifactId !== artifactId) return null;
  const { at, ...request } = pendingRequest;
  pendingRequest = null;
  return now - at <= REQUEST_TTL_MS ? request : null;
}

/** Opens the version in Results and asks its preview to show the comment view; false when nothing listens. */
export function openCommentView(request: CommentViewRequest): boolean {
  requestCommentView(request);
  return requestCanvasDataFocus(request.artifactId, { entryPoint: "chat" });
}

/** The review comments of a sent batch, on the version it was written on. */
export function reviewOfBatch(batch: CommentBatch): ReviewComment[] {
  if (isDeckBatch(batch)) {
    return batch.comments.map((comment) => ({
      n: comment.n,
      note: comment.note,
      anchor: comment.anchor,
      page: comment.slideIndex,
      ...(comment.anchor === "element" ? { key: comment.elementKey } : { point: comment.point }),
      ...(comment.elementName ? { place: comment.elementName } : {}),
    }));
  }
  return batch.comments.map((comment) => ({
    n: comment.n,
    note: comment.note,
    anchor: comment.anchor,
    ...(comment.anchor === "page" ? { page: comment.page } : {}),
    ...(comment.paragraphKey ?? comment.tableKey ? { key: comment.paragraphKey ?? comment.tableKey } : {}),
    ...(comment.point ? { point: comment.point } : {}),
    ...(comment.quote ? { quote: comment.quote } : {}),
    ...(comment.paragraphName ? { place: comment.paragraphName } : {}),
  }));
}

/** The review comments of a result card on the new version: where each comment's place is now, if anywhere. */
export function reviewOfResults(entry: CommentResultFile): ReviewComment[] {
  const gone = (item: CommentResultItem) => item.fact === "removed";
  return entry.items.map((item) => ({
    n: item.n,
    note: item.note,
    anchor: (ANCHORS.has(item.anchor) ? item.anchor : entry.kind === "deck" ? "slide" : "page") as ReviewComment["anchor"],
    // A Word page the server could not compare (no page count of the new render) is still that page number.
    ...((item.newPage ?? (entry.kind === "document" && item.anchor === "page" ? item.page : undefined)) && !gone(item)
      && (entry.kind === "deck" || item.anchor === "page")
      ? { page: item.newPage ?? item.page }
      : {}),
    ...(item.newKey && !gone(item) ? { key: item.newKey } : {}),
    ...(item.point && item.anchor !== "element" ? { point: item.point } : {}),
    ...(item.quote ? { quote: item.quote } : {}),
    ...(item.name ? { place: item.name } : {}),
    status: item.status,
    fact: item.fact,
  }));
}
