"use client";

/**
 * 「批注」 on a deck or a Word file (docs/sprints/office-comments-2026-12-04/tech-design.md §11; canvas artboards
 * C2–C4, C7, C8, W1, M1–M3). The pages are shown read-only; nothing here edits the file.
 *
 * - `write`: a click on an element, paragraph or table, a phrase selected on a Word page, or an empty part of a page
 *   opens a note. Every comment goes straight into the file's Composer chip, where the batch lives (the view draws
 *   its pins from what the Composer holds). 「交给 AI 修改」 brings the Composer forward. When the file has a newer
 *   version, a notice offers to move the comments to it; those whose place is gone there are pointed again.
 * - `review`: comments shown where they are, without editing: a sent batch on the version it was written on, or the
 *   result card's comments on the version the AI saved, with what became of each.
 *
 * Desktops use the editor shell (a deck shows one slide with the slide strip, Word the pages in a column); phones
 * list the pages, open notes in a bottom sheet and keep 「N 条批注 · 交给 AI 修改」 at the bottom.
 */

import { type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Pencil as LucidePencil, Trash2 as LucideTrash2 } from "lucide-react";

import { LucideGlyph } from "@/components/icon-refresh";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { Textarea } from "@/components/ui/input";
import { PopoverSurface, usePopover } from "@/components/ui/popover";
import { useNarrowViewport } from "@/components/ui/sheet";
import { EditorNoticeRow, EditorPanel, EditorShell, EditorTopBar } from "@/components/canvas/edit-shell/editor-shell";
import { PhoneTopBar } from "@/components/canvas/edit-shell/phone-parts";
import { usePdfDocument } from "@/components/canvas/presentation-edit/pdf-page";
import { PageStrip } from "@/components/canvas/presentation-edit/shell-parts";
import { fetchPresentationPdf } from "@/components/canvas/artifact-document-preview";
import { formatShortDateTime } from "@/lib/locale";
import {
  addDeckComment,
  addWordComment,
  CommentAnchorsError,
  elementLabelOf,
  fetchCommentAnchors,
  isDeckBatch,
  isPlaced,
  isWordPlaced,
  MAX_COMMENTS,
  pointAt,
  remapComments,
  removeComment,
  repointDeckComment,
  repointWordComment,
  toElementKind,
  updateComment,
  type CommentBatch,
  type CommentFact,
  type CommentPoint,
  type CommentStatus,
  type DeckAnchorElement,
  type DeckAnchors,
  type DeckComment,
  type DocumentAnchors,
  type ReviewComment,
  type WordComment,
} from "@/lib/office-comments";
import { paragraphsUnder, selectionTarget, wordBoxes, type SelectionTarget, type WordBox } from "@/lib/office-comments-word";
import { DeckCommentPage, NoteEditor, WordCommentPage, type PagePoint, type PageSelection, type PinView } from "./comment-pages";
import { useWordLocated } from "./use-word-located";
import styles from "./comment-view.module.css";

/** Where the view was left: the page, the version shown (comments may have moved to a newer one), and whether to close. */
export type CommentViewExit = { page: number; artifactId: string; close?: boolean };
/** A version of the file as its Composer chip names it (Send checks filename, MIME type and size). */
export type CommentFileRef = { artifactId: string; filename: string; mime: string; size: number };

export type CommentViewMode =
  | {
    mode: "write";
    /** The Composer's batch for a version of this file, if any. */
    batchFor: (artifactId: string) => CommentBatch | null;
    /** `replaces`: the version whose chip this batch takes over (the comments moved to a newer version). */
    onChange: (file: CommentFileRef, batch: CommentBatch | null, replaces?: CommentFileRef) => void;
    onHandOff: () => void;
  }
  | { mode: "review"; review: { comments: ReviewComment[]; active?: number; origin: "sent" | "result" } };

type Place = Omit<DeckComment, "n" | "note"> | Omit<WordComment, "n" | "note">;
type Draft = { place: Place; label: string; phrase?: { text: string; hint?: string } };

/** One comment as the view draws it, in either mode and for either kind of file. */
type Shown = {
  n: number;
  note: string;
  anchor: ReviewComment["anchor"];
  /** The slide, or the Word page its pin is on (or that it was seen on). */
  page?: number;
  key?: string;
  quote?: string;
  name?: string;
  /** The place exists on the version shown. */
  placed: boolean;
  /** Where the pin is: fractions of the page's size. */
  pin: { page: number; x: number; y: number } | null;
  status?: CommentStatus;
  fact?: CommentFact;
};

const EMPTY: ReadonlySet<number> = new Set();
const STATUS_TONE: Record<CommentStatus, BadgeTone> = { done: "positive", partial: "warning", not_done: "neutral", unreported: "outline" };
const EXCERPT = 24;

export function CommentView({
  sessionId,
  kind,
  file,
  pdfHrefFor,
  initialPdfData,
  initialPage,
  onExit,
  fromFullView = false,
  agentRunning = false,
  ...modeProps
}: {
  sessionId: string;
  kind: "deck" | "document";
  /** The version opened. */
  file: CommentFileRef;
  /** A version's rendered pages (`pptx-pdf` or `docx-pdf`), read when the preview did not hand over its render. */
  pdfHrefFor: (artifactId: string) => string;
  initialPdfData?: ArrayBuffer;
  initialPage?: number;
  onExit: (exit: CommentViewExit) => void;
  /** The view started in the full view: it can also be closed from here. */
  fromFullView?: boolean;
  /** A Turn of this conversation is running and may save a newer version. */
  agentRunning?: boolean;
} & CommentViewMode) {
  const t = useTranslations("comments");
  const locale = useLocale();
  const deck = kind === "deck";
  const phone = useNarrowViewport(true);
  const writing = modeProps.mode === "write" ? modeProps : null;
  const review = modeProps.mode === "review" ? modeProps.review : null;

  // The version shown: the one opened, or the newer one the comments were moved to.
  const [shown, setShown] = useState<CommentFileRef>(file);
  const [anchors, setAnchors] = useState<DeckAnchors | DocumentAnchors | null>(null);
  const [anchorsError, setAnchorsError] = useState<CommentAnchorsError | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [pdfData, setPdfData] = useState<ArrayBuffer | null>(initialPdfData ?? null);
  const [pdfFailed, setPdfFailed] = useState(false);
  const { pdf } = usePdfDocument(pdfData);
  const firstPage = review?.comments.find((comment) => comment.n === review.active)?.page ?? review?.comments.find((comment) => comment.page)?.page;
  const [page, setPage] = useState(initialPage && initialPage > 0 ? initialPage : firstPage ?? 1);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState<{ n: number; note: string } | null>(null);
  const [active, setActive] = useState<number | null>(review?.active ?? null);
  const [repointing, setRepointing] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newerDismissed, setNewerDismissed] = useState(false);
  const [moving, setMoving] = useState(false);
  const [stripOpen, setStripOpen] = useState<boolean | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [selected, setSelected] = useState<{ target: SelectionTarget; page: number } | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const pageRefs = useRef(new Map<number, HTMLElement>());

  useEffect(() => {
    const controller = new AbortController();
    setAnchorsError(null);
    fetchCommentAnchors({ sessionId, artifactId: shown.artifactId, signal: controller.signal })
      .then((value) => {
        if ((value.kind === "deck") === deck) setAnchors(value);
        else setAnchorsError(new CommentAnchorsError("response_invalid"));
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setAnchorsError(error instanceof CommentAnchorsError ? error : new CommentAnchorsError("request_failed"));
      });
    return () => controller.abort();
  }, [attempt, deck, sessionId, shown.artifactId]);

  // The view stays open while a Turn saves a newer version, so the version it opened with no longer says which is newest:
  // when a Turn ends, read it again. Only `latest` is taken, so the pages and what is being written stay as they are.
  const ranRef = useRef(agentRunning);
  const latestIdRef = useRef<string | undefined>(undefined);
  latestIdRef.current = anchors?.latest?.artifact_id;
  useEffect(() => {
    const ended = ranRef.current && !agentRunning;
    ranRef.current = agentRunning;
    if (!ended) return;
    const controller = new AbortController();
    fetchCommentAnchors({ sessionId, artifactId: shown.artifactId, signal: controller.signal })
      .then((value) => {
        // A newer version than the one 「先不挪」 dismissed is offered again.
        if (value.latest?.artifact_id !== latestIdRef.current) setNewerDismissed(false);
        setAnchors((current) => (current && current.kind === value.kind && current.artifact_id === value.artifact_id
          ? { ...current, latest: value.latest }
          : current));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [agentRunning, sessionId, shown.artifactId]);

  useEffect(() => {
    if (pdfData) return;
    const controller = new AbortController();
    setPdfFailed(false);
    fetchPresentationPdf(pdfHrefFor(shown.artifactId), controller.signal)
      .then(setPdfData)
      .catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) setPdfFailed(true);
      });
    return () => controller.abort();
  }, [pdfData, pdfHrefFor, shown.artifactId]);

  useLayoutEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const measure = () => setStage({ width: element.clientWidth, height: element.clientHeight });
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [phone]);

  const deckAnchors = anchors?.kind === "deck" ? anchors : null;
  const docAnchors = anchors?.kind === "document" ? anchors : null;
  const slides = useMemo(() => deckAnchors?.slides ?? [], [deckAnchors]);
  const word = useWordLocated(deck ? null : pdf, docAnchors?.paragraphs ?? null);
  const boxes = useMemo(() => (docAnchors && word ? wordBoxes(docAnchors.paragraphs, word.located) : new Map<number, WordBox[]>()), [docAnchors, word]);
  const pageCount = deck ? slides.length || pdf?.numPages || 0 : word?.pages.length || pdf?.numPages || 0;
  const aspect = deckAnchors ? deckAnchors.slide_width / deckAnchors.slide_height : 16 / 9;
  const version = anchors?.version_no ?? null;
  const latest = anchors?.latest && anchors.latest.artifact_id !== shown.artifactId && anchors.latest.version_no > (version ?? 0) ? anchors.latest : null;
  const versionGone = anchorsError?.status === 404;
  const batch = writing?.batchFor(shown.artifactId) ?? null;

  // ── Where each comment is ─────────────────────────────────────────────────────────

  const deckPin = useCallback((pageNumber: number | undefined, key: string | undefined, point: CommentPoint | undefined) => {
    const slide = pageNumber ? slides[pageNumber - 1] : undefined;
    if (!slide || !pageNumber) return null;
    const box = key ? slide.elements.find((element) => element.key === key)?.box : null;
    if (box) return { page: pageNumber, x: box[0], y: box[1] };
    const at = point ?? { x: 0.5, y: 0.5 };
    return { page: pageNumber, x: at.x, y: at.y };
  }, [slides]);

  const wordPin = useCallback((anchor: ReviewComment["anchor"], key: string | undefined, pageNumber: number | undefined, point: CommentPoint | undefined) => {
    if (anchor === "page") return pageNumber ? { page: pageNumber, ...(point ?? { x: 0.5, y: 0.08 }) } : null;
    if (!word || !key) return null;
    const lines = anchor === "table"
      ? (docAnchors?.paragraphs ?? []).filter((paragraph) => paragraph.table?.key === key).flatMap((paragraph) => word.located.get(paragraph.key) ?? [])
      : word.located.get(key) ?? [];
    const first = [...lines].sort((a, b) => a.page - b.page || a.top - b.top || a.x0 - b.x0)[0];
    const size = first ? word.pages[first.page] : undefined;
    if (!first || !size) return null;
    const left = anchor === "table" ? Math.min(...lines.filter((line) => line.page === first.page).map((line) => line.x0)) : first.x0;
    return { page: first.page + 1, x: left / size.width, y: first.top / size.height };
  }, [docAnchors, word]);

  const items = useMemo<Shown[]>(() => {
    if (review) {
      return review.comments.map((comment) => {
        const key = comment.key;
        const exists = deck
          ? comment.page !== undefined && (!deckAnchors || comment.page <= deckAnchors.slides.length)
          : comment.anchor === "page"
            ? comment.page !== undefined && (!pageCount || comment.page <= pageCount)
            : key !== undefined && (!docAnchors || docAnchors.paragraphs.some((paragraph) => paragraph.key === key || paragraph.table?.key === key));
        const pin = exists ? (deck ? deckPin(comment.page, key, comment.point) : wordPin(comment.anchor, key, comment.page, comment.point)) : null;
        return {
          n: comment.n, note: comment.note, anchor: comment.anchor, page: pin?.page ?? comment.page, key, quote: comment.quote, name: comment.place,
          placed: exists, pin, status: comment.status, fact: comment.fact,
        };
      });
    }
    if (!batch) return [];
    if (isDeckBatch(batch)) {
      return batch.comments.map((comment) => {
        const placed = isPlaced(comment, deckAnchors);
        const key = comment.anchor === "element" ? comment.elementKey : undefined;
        return {
          n: comment.n, note: comment.note, anchor: comment.anchor, page: comment.slideIndex, key, name: comment.elementName, placed,
          pin: placed ? deckPin(comment.slideIndex, key, comment.point) : null,
        };
      });
    }
    return batch.comments.map((comment) => {
      const placed = isWordPlaced(comment, docAnchors, word ? pageCount : null);
      const key = comment.paragraphKey ?? comment.tableKey;
      const pin = placed ? wordPin(comment.anchor, key, comment.page, comment.point) : null;
      return {
        n: comment.n, note: comment.note, anchor: comment.anchor, page: pin?.page ?? comment.page, key, quote: comment.quote,
        name: comment.paragraphName, placed, pin,
      };
    });
  }, [batch, deck, deckAnchors, deckPin, docAnchors, pageCount, review, word, wordPin]);
  const unplaced = items.filter((item) => !item.placed);
  const counts = useMemo(() => {
    const pages = new Map<number, number>();
    for (const item of items) if (item.pin) pages.set(item.pin.page, (pages.get(item.pin.page) ?? 0) + 1);
    return pages;
  }, [items]);

  // ── Words ─────────────────────────────────────────────────────────────────────────

  const kindLabel = (value: string) => (t.has(`kind_${value}`) ? t(`kind_${value}`) : t("kind_other"));
  const elementLabel = (element: DeckAnchorElement) => elementLabelOf(element, (value, text) => t("element_label", { kind: kindLabel(value), text }));
  const excerpt = (text: string) => {
    const flat = text.replace(/\s+/gu, " ").trim();
    return flat.length > EXCERPT ? `${flat.slice(0, EXCERPT)}…` : flat;
  };
  const boxName = (box: WordBox) => {
    const text = excerpt(box.paragraph.text);
    if (box.kind === "table") return t("word_table", { text });
    return box.paragraph.heading_level ? t("word_heading", { text }) : t("word_paragraph", { text });
  };
  const pageWord = (pageNumber: number) => (deck ? t("page", { page: pageNumber }) : t("word_page", { page: pageNumber }));
  const placeLabel = (item: Shown) => {
    if (!item.placed) {
      if (writing) return t("unplaced");
      return item.fact === "removed" ? t("place_removed") : t("place_unknown");
    }
    if (deck) {
      return item.anchor === "element"
        ? t("anchor_element", { page: item.page ?? 1, name: item.name || t("kind_other") })
        : t("anchor_slide", { page: item.page ?? 1 });
    }
    const name = item.anchor === "page"
      ? t("word_whole_page")
      : item.name || (item.quote ? t("word_quote", { text: item.quote }) : item.anchor === "table" ? t("kind_table") : t("word_place"));
    return item.page ? t("word_anchor", { page: item.page, name }) : name;
  };
  const rowLabel = (item: Shown) => t("row_label", { n: item.n, place: placeLabel(item), note: item.note });
  const numbers = (list: number[]) => list.join(t("separator"));

  // ── Writing ───────────────────────────────────────────────────────────────────────

  const popover = usePopover({
    placement: "bottom-start",
    narrow: "sheet",
    open: Boolean(draft),
    onOpenChange: (open) => { if (!open) setDraft(null); },
  });
  const selectionPopover = usePopover({
    placement: "bottom-end",
    narrow: "popover",
    open: Boolean(selected) && !draft,
    onOpenChange: (open) => { if (!open) setSelected(null); },
  });

  const anchorAt = (clientX: number, clientY: number) => ({
    getBoundingClientRect: () => DOMRect.fromRect({ x: clientX, y: clientY, width: 0, height: 0 }),
  });

  /** A place picked on a page: the place of the comment being pointed again, or a new comment's note. */
  const pick = (place: Place, label: string, reference: Element | { getBoundingClientRect: () => DOMRect }, phrase?: Draft["phrase"]) => {
    if (!writing) return;
    setSelected(null);
    if (repointing !== null && batch) {
      const result = isDeckBatch(batch)
        ? repointDeckComment(batch, repointing, place as Omit<DeckComment, "n" | "note">)
        : repointWordComment(batch, repointing, place as Omit<WordComment, "n" | "note">);
      if (result.outcome === "updated") {
        writing.onChange(shown, result.batch);
        setActive(repointing);
      }
      setRepointing(null);
      setNotice(null);
      return;
    }
    if (items.length >= MAX_COMMENTS) {
      setNotice(t("limit", { max: MAX_COMMENTS }));
      return;
    }
    // The position reference, not `setReference`: after a click point (a virtual element) floating-ui would keep
    // that point for a later element (116, 1.8.30: the note opened where the previous comment was).
    popover.refs.setPositionReference(reference as Element);
    setNotice(null);
    setNote("");
    setDraft({ place, label, ...(phrase ? { phrase } : {}) });
    if (!phone) requestAnimationFrame(() => noteRef.current?.focus());
  };

  const pickElement = (pageNumber: number) => (element: DeckAnchorElement, target: HTMLElement) => {
    const slide = slides[pageNumber - 1];
    if (!slide) return;
    pick(
      { slideIndex: slide.index, slideId: slide.slide_id, anchor: "element", elementKey: element.key, elementName: elementLabel(element), elementKind: toElementKind(element.kind) },
      t("anchor_element", { page: slide.index, name: elementLabel(element) }),
      target,
    );
  };

  const pickPoint = (pageNumber: number) => (point: PagePoint) => {
    const at = pointAt(point.x, point.y);
    if (deck) {
      const slide = slides[pageNumber - 1];
      if (!slide) return;
      pick({ slideIndex: slide.index, slideId: slide.slide_id, anchor: "slide", point: at }, t("anchor_slide", { page: slide.index }), anchorAt(point.clientX, point.clientY));
      return;
    }
    pick({ anchor: "page", page: pageNumber, point: at }, t("word_anchor", { page: pageNumber, name: t("word_whole_page") }), anchorAt(point.clientX, point.clientY));
  };

  const paragraphPlace = (key: string, pageNumber: number | undefined, quote: string | null): { place: Place; label: string } | null => {
    const paragraph = docAnchors?.paragraphs.find((value) => value.key === key);
    if (!paragraph) return null;
    const name = quote
      ? t("word_quote", { text: quote })
      : paragraph.heading_level ? t("word_heading", { text: excerpt(paragraph.text) }) : t("word_paragraph", { text: excerpt(paragraph.text) });
    const place: Place = quote
      ? { anchor: "quote", paragraphKey: key, quote, paragraphName: name.slice(0, 200), ...(pageNumber ? { page: pageNumber } : {}) }
      : { anchor: "paragraph", paragraphKey: key, paragraphName: name.slice(0, 200), ...(pageNumber ? { page: pageNumber } : {}) };
    return { place, label: pageNumber ? t("word_anchor", { page: pageNumber, name }) : name };
  };

  const pickBox = (box: WordBox, at: { clientX: number; clientY: number }) => {
    const pageNumber = box.page + 1;
    if (box.kind === "table") {
      const name = boxName(box);
      pick({ anchor: "table", tableKey: box.key, paragraphName: name.slice(0, 200), page: pageNumber }, t("word_anchor", { page: pageNumber, name }), anchorAt(at.clientX, at.clientY));
      return;
    }
    const target = paragraphPlace(box.key, pageNumber, null);
    if (target) pick(target.place, target.label, anchorAt(at.clientX, at.clientY), { text: box.paragraph.text });
  };

  const onSelectText = (pageIndex: number) => (selection: PageSelection | null) => {
    if (!selection || !docAnchors || !word) {
      setSelected(null);
      return;
    }
    const touched = paragraphsUnder(selection.rects, pageIndex, word.located);
    const target = selectionTarget(selection.text, touched, docAnchors.paragraphs);
    if (!target) {
      setSelected(null);
      return;
    }
    selectionPopover.refs.setPositionReference(anchorAt(selection.anchor.clientX, selection.anchor.clientY) as unknown as Element);
    setSelected({ target, page: pageIndex + 1 });
  };

  const commentOnSelection = () => {
    if (!selected) return;
    const { target, page: pageNumber } = selected;
    const paragraph = docAnchors?.paragraphs.find((value) => value.key === target.key);
    const place = paragraphPlace(target.key, pageNumber, target.kind === "quote" ? target.quote : null);
    if (!place || !paragraph) return;
    const reference = selectionPopover.refs.reference.current;
    pick(place.place, place.label, (reference ?? anchorAt(0, 0)) as Element, {
      text: paragraph.text,
      ...(target.kind === "paragraph" ? { hint: t("phrase_fallback") } : {}),
    });
  };

  const setDraftQuote = (quote: string | null) => {
    setDraft((current) => {
      if (!current || !("paragraphKey" in current.place) || !current.place.paragraphKey) return current;
      const next = paragraphPlace(current.place.paragraphKey, current.place.page, quote);
      return next ? { ...current, place: next.place, label: next.label } : current;
    });
  };

  const add = () => {
    if (!draft || !writing) return;
    const result = deck
      ? addDeckComment(batch && isDeckBatch(batch) ? batch : null, shown.artifactId, { ...(draft.place as Omit<DeckComment, "n" | "note">), note })
      : addWordComment(batch && !isDeckBatch(batch) ? batch : null, shown.artifactId, { ...(draft.place as Omit<WordComment, "n" | "note">), note });
    if (result.outcome === "limit") {
      setNotice(t("limit", { max: MAX_COMMENTS }));
      return;
    }
    if (result.outcome === "invalid" || !result.batch) {
      noteRef.current?.focus();
      return;
    }
    writing.onChange(shown, result.batch);
    setActive(result.batch.comments.length);
    setDraft(null);
    window.getSelection?.()?.removeAllRanges();
  };

  const saveEdit = () => {
    if (!editing || !batch || !writing) return;
    writing.onChange(shown, updateComment(batch, editing.n, editing.note));
    setEditing(null);
  };

  const remove = (n: number) => {
    if (!batch || !writing) return;
    writing.onChange(shown, removeComment(batch, n));
    setActive(null);
    if (repointing === n) setRepointing(null);
  };

  const startRepointing = (n: number) => {
    setDraft(null);
    setListOpen(false);
    setRepointing(n);
    setNotice(t(deck ? "repoint_hint" : "repoint_hint_word", { n }));
  };

  const handOff = () => {
    if (!writing) return;
    if (!items.length) {
      setNotice(t("hand_off_empty"));
      return;
    }
    if (unplaced.length) {
      setNotice(t("unplaced_block", { numbers: numbers(unplaced.map((item) => item.n)) }));
      return;
    }
    writing.onHandOff();
    onExit({ page, artifactId: shown.artifactId, close: true });
  };

  /** 「挪到第 N 版」: the comments follow their places to the newer version; the view then shows it. */
  const moveToLatest = async () => {
    if (!writing || !latest) return;
    const target = { artifactId: latest.artifact_id, filename: latest.filename, mime: latest.mime, size: latest.size };
    if (batch) {
      setMoving(true);
      try {
        const { batch: moved, unmatched } = await remapComments({ sessionId, batch, toArtifactId: target.artifactId });
        // One Composer request: two in a row would leave only the second, and the old chip would stay.
        writing.onChange(target, moved, shown);
        setNotice(unmatched.length
          ? t("moved_unmatched", { version: latest.version_no, numbers: numbers(unmatched) })
          : t("moved", { version: latest.version_no }));
      } catch {
        setNotice(t("move_failed", { version: latest.version_no, from: version ?? 1 }));
        setMoving(false);
        return;
      }
      setMoving(false);
    }
    setDraft(null);
    setRepointing(null);
    setAnchors(null);
    setPdfData(null);
    setShown(target);
  };

  const onNoteKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      add();
    }
  };

  const goTo = (item: Shown) => {
    setActive(item.n);
    if (!item.pin) return;
    setPage(item.pin.page);
    if (!deck || phone) pageRefs.current.get(item.pin.page)?.scrollIntoView?.({ block: "start", behavior: "smooth" });
    if (phone) setListOpen(false);
  };

  // ── Pieces ────────────────────────────────────────────────────────────────────────

  const pinsOn = (pageNumber: number): PinView[] => items
    .filter((item) => item.pin?.page === pageNumber)
    .map((item) => ({ n: item.n, x: item.pin?.x ?? 0.5, y: item.pin?.y ?? 0.5, active: active === item.n, label: rowLabel(item) }));
  const commentedOn = (pageNumber: number) => new Set(items.filter((item) => item.pin?.page === pageNumber && item.key).map((item) => item.key as string));
  const activeKey = items.find((item) => item.n === active)?.key ?? (draft && "elementKey" in draft.place ? draft.place.elementKey ?? null : null);
  const hitLabel = (name: string) => (repointing !== null ? t("repoint_on", { n: repointing, name }) : t("comment_on", { name }));

  const status = review
    ? t(review.origin === "sent" ? "status_review_sent" : "status_review_result", { version: version ?? "—" })
    : items.length
      ? t("status_count", { version: version ?? "—", count: items.length })
      : t("status_empty", { version: version ?? "—" });

  const factText = (item: Shown) => {
    if (!item.fact) return null;
    // A result review shows the version the AI saved, so there is always a new version to compare with.
    if (item.fact === "not_compared") return t(review?.origin === "result" ? "fact_not_compared" : "fact_no_new_version");
    return t(`fact_${item.fact}`);
  };

  const groups = new Map<number, Shown[]>();
  for (const item of items) {
    const key = !item.placed ? 0 : item.pin ? item.pin.page : item.page ?? -1;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  // Comments without a place come first in writing (they need attention) and last in review.
  const rank = (key: number) => (key === 0 ? (writing ? -2 : 100_000) : key === -1 ? 99_999 : key);
  const byPage = [...groups.entries()].sort(([a], [b]) => rank(a) - rank(b));
  const groupTitle = (key: number) => (key === 0 ? t("group_unplaced") : key === -1 ? t("group_off_page") : pageWord(key));

  const list = items.length === 0 ? (
    <div className={styles.empty}>
      <p className={styles.emptyTitle}>{t("empty_title")}</p>
      <p className={styles.emptyText}>{t(deck ? "empty_text" : "empty_text_word")}</p>
    </div>
  ) : (
    <div className={styles.list}>
      {byPage.map(([key, group]) => (
        <section key={key} aria-label={groupTitle(key)}>
          <h3 className={styles.group}>{groupTitle(key)}</h3>
          <ol className={styles.rows}>
            {group.map((item) => (
              <li key={item.n} className={styles.row} data-active={active === item.n || undefined} data-unplaced={!item.placed || undefined}>
                <button type="button" className={styles.rowMain} aria-label={rowLabel(item)} onClick={() => goTo(item)}>
                  <span className={styles.rowPin} aria-hidden="true">{item.n}</span>
                  <span className={styles.rowText}>
                    <span className={styles.rowPlace}>{placeLabel(item)}</span>
                    {editing?.n === item.n ? null : <span className={styles.rowNote}>{item.note}</span>}
                    {item.status ? (
                      <span className={styles.rowOutcome}>
                        <Badge tone={STATUS_TONE[item.status]} size="sm">{t(`status_${item.status}`)}</Badge>
                        {factText(item) ? <span className={styles.rowFact}>{factText(item)}</span> : null}
                      </span>
                    ) : null}
                  </span>
                </button>
                {!writing ? null : editing?.n === item.n ? (
                  <div className={styles.rowEdit}>
                    <Textarea value={editing.note} onValueChange={(value) => setEditing({ n: item.n, note: value })} autoResize maxRows={6}
                      className={phone ? styles.phoneNote : undefined} aria-label={t("note_label")} maxLength={500} />
                    <div className={styles.actions}>
                      <Button size="sm" variant="plain" onClick={() => setEditing(null)}>{t("cancel")}</Button>
                      <Button size="sm" onClick={saveEdit}>{t("save")}</Button>
                    </div>
                  </div>
                ) : (
                  <span className={styles.rowTools}>
                    {!item.placed ? (
                      <Button size="sm" variant="plain" onClick={() => startRepointing(item.n)} aria-pressed={repointing === item.n}>
                        {t("repoint")}
                      </Button>
                    ) : null}
                    <IconButton size="sm" label={t("edit_comment", { n: item.n })} icon={<LucideGlyph icon={LucidePencil} size={14} />}
                      onClick={() => setEditing({ n: item.n, note: item.note })} />
                    <IconButton size="sm" label={t("remove_comment", { n: item.n })} icon={<LucideGlyph icon={LucideTrash2} size={14} />}
                      onClick={() => remove(item.n)} />
                  </span>
                )}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );

  const deckPage = (pageNumber: number, width: number, lazy: boolean) => {
    const slide = slides[pageNumber - 1];
    if (!slide) return null;
    return (
      <DeckCommentPage key={pageNumber} pdf={pdf} slide={slide} pageNumber={pageNumber} width={width} aspect={aspect} lazy={lazy} touch={phone}
        pins={pinsOn(pageNumber)} commented={commentedOn(pageNumber)} activeKey={activeKey} writing={Boolean(writing)}
        label={`${shown.filename} · ${pageWord(pageNumber)}`} elementLabel={(element) => hitLabel(elementLabel(element))}
        onPickElement={pickElement(pageNumber)} onPickPoint={pickPoint(pageNumber)} onPin={setActive} />
    );
  };

  const commentOnPage = (pageNumber: number) => (target: HTMLElement) => {
    const rect = target.getBoundingClientRect();
    pickPoint(pageNumber)({ x: 0.5, y: 0.5, clientX: rect.left, clientY: rect.bottom });
  };
  const pageButton = (pageNumber: number) => (writing ? (
    <Button size="sm" variant="plain" className={phone ? styles.touch : undefined} onClick={(event) => commentOnPage(pageNumber)(event.currentTarget)}>
      {repointing !== null ? t("repoint_page", { n: repointing }) : t(deck ? "comment_on_page" : "comment_on_page_word")}
    </Button>
  ) : null);

  const wordScale = (() => {
    const widthPts = word?.pages[0]?.width ?? 595;
    const available = phone ? stage.width - 32 : stage.width - 64;
    return Math.max(0.3, Math.min(phone ? 2 : 1.5, available / widthPts));
  })();
  const slotRef = (pageNumber: number) => (element: HTMLDivElement | null) => {
    if (element) pageRefs.current.set(pageNumber, element);
    else pageRefs.current.delete(pageNumber);
  };
  const wordPages = word ? word.pages.map((size, index) => (
    <div key={index + 1} ref={slotRef(index + 1)} className={styles.pageSlot}>
      <WordCommentPage pdf={pdf} pageNumber={index + 1} size={size} scale={wordScale} boxes={boxes.get(index) ?? []}
        pins={pinsOn(index + 1)} commented={commentedOn(index + 1)} activeKey={activeKey} writing={Boolean(writing)} touch={phone}
        label={`${shown.filename} · ${pageWord(index + 1)}`} boxLabel={(box) => hitLabel(boxName(box))}
        after={<div className={styles.pageFoot}><span>{pageWord(index + 1)}</span>{pageButton(index + 1)}</div>}
        onPickBox={pickBox} onPickPoint={pickPoint(index + 1)} onSelectText={onSelectText(index)} onPin={setActive} />
    </div>
  )) : null;

  // Word pages and phone lists: the page most in view.
  useEffect(() => {
    if ((deck && !phone) || typeof IntersectionObserver !== "function") return;
    const ratios = new Map<number, number>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const value = Number((entry.target as HTMLElement).querySelector("[data-page]")?.getAttribute("data-page") ?? 0);
        if (value) ratios.set(value, entry.intersectionRatio);
      }
      let best = 0;
      let bestRatio = 0;
      for (const [value, ratio] of ratios) if (ratio > bestRatio) { best = value; bestRatio = ratio; }
      if (best) setPage(best);
    }, { threshold: [0, 0.25, 0.5, 0.75, 1] });
    for (const element of pageRefs.current.values()) observer.observe(element);
    return () => observer.disconnect();
  }, [deck, phone, pageCount, wordScale]);

  // Opening on a page of a column: scroll to it once the pages are there.
  const scrolledRef = useRef(false);
  useEffect(() => {
    if (scrolledRef.current || (deck && !phone) || !pageCount) return;
    const element = pageRefs.current.get(page);
    if (!element) return;
    scrolledRef.current = true;
    if (page > 1) element.scrollIntoView?.({ block: "start" });
  }, [deck, page, pageCount, phone, wordScale]);

  const stageMessage = versionGone ? t("version_gone") : anchorsError ? t("anchors_failed") : pdfFailed ? t("pages_failed") : t("loading");
  const ready = Boolean(pdf) && (deck ? Boolean(slides[page - 1]) : Boolean(word));
  const deckWidth = Math.max(240, Math.min(stage.width - 48, (stage.height - 72) * aspect));

  const desktopStage = (
    <div className={styles.stage} ref={stageRef} data-kind={kind}>
      {ready ? (deck ? (
        <>
          {deckPage(page, deckWidth, false)}
          <div className={styles.pageFoot}>
            <span>{t("page_of", { page, count: pageCount })}</span>
            {pageButton(page)}
          </div>
          {writing ? <p className={styles.hint}>{t("hint")}</p> : null}
        </>
      ) : (
        <>
          {writing ? <p className={styles.hint}>{t("hint_word")}</p> : null}
          {wordPages}
        </>
      )) : (
        <p className={styles.loading} role="status">{stageMessage}</p>
      )}
    </div>
  );

  const newerRow = writing && latest && !newerDismissed ? (
    <EditorNoticeRow
      action={(
        <>
          <Button size="sm" variant="plain" onClick={() => setNewerDismissed(true)} disabled={moving}>
            {items.length ? t("newer_stay") : t("newer_stay_empty", { version: version ?? 1 })}
          </Button>
          <Button size="sm" onClick={() => void moveToLatest()} loading={moving}>
            {items.length ? t("newer_move", { version: latest.version_no }) : t("newer_move_empty", { version: latest.version_no })}
          </Button>
        </>
      )}>
      {items.length
        ? t("newer_with_comments", { version: version ?? 1, latest: latest.version_no, time: latest.created_at ? formatShortDateTime(latest.created_at, locale) : "—" })
        : t("newer_empty", { version: version ?? 1, latest: latest.version_no })}
    </EditorNoticeRow>
  ) : null;

  const noticeRows = notice || anchorsError || newerRow ? (
    <>
      {notice ? (
        <EditorNoticeRow onDismiss={() => { setNotice(null); setRepointing(null); }} dismissLabel={repointing !== null ? t("cancel") : t("dismiss")}>
          {notice}
        </EditorNoticeRow>
      ) : null}
      {anchorsError && !versionGone ? (
        <EditorNoticeRow action={<Button size="sm" onClick={() => setAttempt((count) => count + 1)}>{t("retry")}</Button>}>{t("anchors_failed")}</EditorNoticeRow>
      ) : null}
      {versionGone ? <EditorNoticeRow>{t("version_gone")}</EditorNoticeRow> : null}
      {newerRow}
    </>
  ) : null;

  const noteSurface = draft ? (
    <PopoverSurface popover={popover} className={styles.popover}
      title={<span className={styles.popoverTitle}><span className={styles.rowPin} aria-hidden="true">{items.length + 1}</span>{draft.label}</span>}>
      <NoteEditor number={items.length + 1} value={note} onChange={setNote} onKeyDown={onNoteKeyDown} noteRef={noteRef} phone={phone}
        phrase={draft.phrase ? {
          text: draft.phrase.text,
          hint: draft.phrase.hint,
          quote: "quote" in draft.place && draft.place.quote ? draft.place.quote : null,
          onQuote: setDraftQuote,
        } : undefined} />
      <div className={styles.actions}>
        {phone ? null : <span className={styles.keys}>{t("note_keys")}</span>}
        <Button size="sm" variant="plain" className={phone ? styles.touch : undefined} onClick={() => setDraft(null)}>{t("cancel")}</Button>
        <Button size="sm" variant={phone ? "primary" : undefined} className={phone ? styles.touch : undefined} onClick={add}>{t("add")}</Button>
      </div>
    </PopoverSurface>
  ) : null;

  const selectionSurface = selected && !draft ? (
    <PopoverSurface popover={selectionPopover} className={styles.selectionPopover} title={t("selection_title")}>
      <Button size="sm" variant="primary" onClick={commentOnSelection}>
        {selected.target.kind === "quote" ? t("comment_selection") : t("comment_paragraph")}
      </Button>
    </PopoverSurface>
  ) : null;

  const onShellKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape") return;
    if (draft) {
      event.preventDefault();
      setDraft(null);
    } else if (repointing !== null) {
      event.preventDefault();
      setRepointing(null);
      setNotice(null);
    }
  };

  if (phone) {
    return (
      <div className={styles.phone} data-testid="comment-view" onKeyDown={onShellKeyDown}>
        <PhoneTopBar filename={shown.filename} status={{ tone: "muted", text: status }} exitLabel={writing ? t("exit") : t("close")}
          onExit={() => onExit({ page, artifactId: shown.artifactId })}
          onCloseFullView={fromFullView ? () => onExit({ page, artifactId: shown.artifactId, close: true }) : undefined} />
        <div className={styles.phoneBody} ref={stageRef}>
          {noticeRows}
          {writing && ready ? <p className={styles.hint}>{t(deck ? "hint_phone" : "hint_phone_word")}</p> : null}
          {ready ? (deck ? slides.map((slide) => (
            <div key={slide.index} ref={slotRef(slide.index)} className={styles.pageSlot}>
              {deckPage(slide.index, Math.max(200, stage.width - 32), true)}
              <div className={styles.pageFoot}><span>{pageWord(slide.index)}</span>{pageButton(slide.index)}</div>
            </div>
          )) : wordPages) : <p className={styles.loading} role="status">{stageMessage}</p>}
        </div>
        <div className={styles.phoneBar}>
          <Button className={styles.touch} onClick={() => setListOpen(true)} aria-haspopup="dialog">
            {items.length ? t("list_button", { count: items.length }) : t("panel_title")}
          </Button>
          {writing ? (
            <Button className={styles.touch} variant="primary" onClick={handOff}>
              {items.length ? t("hand_off_count", { count: items.length }) : t("hand_off")}
            </Button>
          ) : null}
        </div>
        {listOpen ? (
          <Dialog presentation="sheet" layer="top" title={t("panel_title")} closeLabel={t("close")} onClose={() => setListOpen(false)}>
            {list}
          </Dialog>
        ) : null}
        {noteSurface}
      </div>
    );
  }

  return (
    <>
      <EditorShell
        testId="comment-view"
        topBar={(
          <EditorTopBar
            kind={deck ? "deck" : "document"}
            filename={shown.filename}
            status={{ tone: "muted", text: status }}
            primary={writing ? { label: items.length ? t("hand_off_count", { count: items.length }) : t("hand_off"), onClick: handOff } : undefined}
            exitLabel={writing ? t("exit") : t("close")}
            onExit={() => onExit({ page, artifactId: shown.artifactId })}
            onCloseFullView={fromFullView ? () => onExit({ page, artifactId: shown.artifactId, close: true }) : undefined}
          />
        )}
        toolbar={() => null}
        notice={noticeRows}
        strip={deck && pageCount ? (
          <PageStrip pdf={pdf} count={pageCount} page={page} aspect={aspect} pendingPages={EMPTY} referenced={() => false}
            onSelect={(number) => { setPage(number); setDraft(null); }} filename={shown.filename} commentCounts={counts} />
        ) : undefined}
        stripOpen={stripOpen}
        onStripOpenChange={setStripOpen}
        stage={desktopStage}
        panel={(
          <EditorPanel id="comments" title={t("panel_title")} subtitle={items.length ? t("count", { count: items.length }) : undefined} focusOnOpen={false}
            footer={writing && items.length ? <p className={styles.footnote}>{t("panel_foot", { max: MAX_COMMENTS })}</p> : undefined}>
            {list}
          </EditorPanel>
        )}
        rail={null}
        onKeyDown={onShellKeyDown}
      />
      {noteSurface}
      {selectionSurface}
    </>
  );
}
