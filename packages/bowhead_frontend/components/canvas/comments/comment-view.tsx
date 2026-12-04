"use client";

/**
 * 「批注」 on a deck (docs/sprints/office-comments-2026-12-04/tech-design.md §11.1–§11.2; canvas artboards
 * C2–C4). The pages are shown read-only in the editor shell: a click on an element, or on an empty part of
 * a page, opens a note; every comment goes straight into the file's Composer chip, which is where the
 * batch lives (the view draws its pins from what the Composer holds). 「交给 AI 修改」 brings the Composer
 * forward. Nothing here edits the file.
 */

import { type KeyboardEvent, type MouseEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Pencil as LucidePencil, Trash2 as LucideTrash2 } from "lucide-react";

import { LucideGlyph } from "@/components/icon-refresh";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Textarea } from "@/components/ui/input";
import { PopoverSurface, usePopover } from "@/components/ui/popover";
import { EditorNoticeRow, EditorPanel, EditorShell, EditorTopBar } from "@/components/canvas/edit-shell/editor-shell";
import { PdfPageCanvas, usePdfDocument } from "@/components/canvas/presentation-edit/pdf-page";
import { PageStrip } from "@/components/canvas/presentation-edit/shell-parts";
import { fetchPresentationPdf } from "@/components/canvas/artifact-document-preview";
import {
  addDeckComment,
  commentedPages,
  fetchCommentAnchors,
  MAX_COMMENTS,
  pointAt,
  removeDeckComment,
  updateDeckComment,
  type DeckAnchorElement,
  type DeckAnchors,
  type DeckComment,
  type PresentationComments,
} from "@/lib/office-comments";
import styles from "./comment-view.module.css";

export type CommentViewExit = { page: number; close?: boolean };

type Draft = { anchor: Omit<DeckComment, "n" | "note">; label: string };

const EMPTY: ReadonlySet<number> = new Set();

export function CommentView({
  sessionId,
  artifactId,
  filename,
  pdfHref,
  initialPdfData,
  initialPage,
  batch,
  onChange,
  onHandOff,
  onExit,
  fromFullView = false,
}: {
  sessionId: string;
  artifactId: string;
  filename: string;
  /** The deck's `pptx-pdf` representation, read when the preview did not hand over its render. */
  pdfHref: string;
  initialPdfData?: ArrayBuffer;
  initialPage?: number;
  /** The file's batch in the Composer, if any. */
  batch: PresentationComments | null;
  onChange: (batch: PresentationComments | null) => void;
  onHandOff: () => void;
  onExit: (exit: CommentViewExit) => void;
  /** Comment mode started in the full view: it can also be closed from here. */
  fromFullView?: boolean;
}) {
  const t = useTranslations("comments");
  const [anchors, setAnchors] = useState<DeckAnchors | null>(null);
  const [anchorsFailed, setAnchorsFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [pdfData, setPdfData] = useState<ArrayBuffer | null>(initialPdfData ?? null);
  const { pdf } = usePdfDocument(pdfData);
  const [page, setPage] = useState(initialPage && initialPage > 0 ? initialPage : 1);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState<{ n: number; note: string } | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [stripOpen, setStripOpen] = useState<boolean | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const noteRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setAnchorsFailed(false);
    fetchCommentAnchors({ sessionId, artifactId, signal: controller.signal })
      .then((value) => {
        if (value.kind === "deck") setAnchors(value);
        else setAnchorsFailed(true);
      })
      .catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) setAnchorsFailed(true);
      });
    return () => controller.abort();
  }, [artifactId, attempt, sessionId]);

  useEffect(() => {
    if (pdfData) return;
    const controller = new AbortController();
    fetchPresentationPdf(pdfHref, controller.signal).then(setPdfData).catch(() => undefined);
    return () => controller.abort();
  }, [pdfData, pdfHref]);

  useLayoutEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const measure = () => setStage({ width: element.clientWidth, height: element.clientHeight });
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const comments = useMemo(() => (batch?.artifactId === artifactId ? batch.comments : []), [artifactId, batch]);
  const counts = useMemo(() => commentedPages(batch?.artifactId === artifactId ? batch : null), [artifactId, batch]);
  const slides = anchors?.slides ?? [];
  const pageCount = slides.length || pdf?.numPages || 0;
  const slide = slides[page - 1];
  const aspect = anchors ? anchors.slide_width / anchors.slide_height : 16 / 9;
  const pageWidth = Math.max(240, Math.min(stage.width - 48, (stage.height - 72) * aspect));
  const version = anchors?.version_no ?? 1;

  const popover = usePopover({
    placement: "bottom-start",
    narrow: "popover",
    open: Boolean(draft),
    onOpenChange: (open) => { if (!open) setDraft(null); },
  });

  const kindLabel = (kind: string) => t.has(`kind_${kind}`) ? t(`kind_${kind}`) : t("kind_other");
  const elementLabel = (element: DeckAnchorElement) => `${kindLabel(element.kind)}「${element.excerpt || element.name}」`.slice(0, 200);
  const anchorLabel = (comment: Pick<DeckComment, "anchor" | "slideIndex" | "elementName">) =>
    comment.anchor === "element" && comment.elementName
      ? t("anchor_element", { page: comment.slideIndex, name: comment.elementName })
      : t("anchor_slide", { page: comment.slideIndex });

  const openDraft = (anchor: Draft["anchor"], label: string) => {
    if (comments.length >= MAX_COMMENTS) {
      setNotice(t("limit", { max: MAX_COMMENTS }));
      return;
    }
    setNotice(null);
    setNote("");
    setDraft({ anchor, label });
    requestAnimationFrame(() => noteRef.current?.focus());
  };

  const commentOnElement = (element: DeckAnchorElement, target: HTMLElement) => {
    if (!slide) return;
    popover.refs.setReference(target);
    openDraft(
      { slideIndex: slide.index, slideId: slide.slide_id, anchor: "element", elementKey: element.key, elementName: elementLabel(element), elementKind: toKind(element.kind) },
      t("anchor_element", { page: slide.index, name: elementLabel(element) }),
    );
  };

  const commentOnPoint = (x: number, y: number, clientX: number, clientY: number) => {
    if (!slide) return;
    popover.refs.setReference({ getBoundingClientRect: () => DOMRect.fromRect({ x: clientX, y: clientY, width: 0, height: 0 }) } as unknown as Element);
    openDraft({ slideIndex: slide.index, slideId: slide.slide_id, anchor: "slide", point: pointAt(x, y) }, t("anchor_slide", { page: slide.index }));
  };

  const onOverlayClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    commentOnPoint((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height, event.clientX, event.clientY);
  };

  const commentOnPage = (target: HTMLElement) => {
    if (!slide) return;
    const rect = target.getBoundingClientRect();
    commentOnPoint(0.5, 0.5, rect.left, rect.bottom);
  };

  const add = () => {
    if (!draft) return;
    const { batch: next, outcome } = addDeckComment(batch?.artifactId === artifactId ? batch : null, artifactId, { ...draft.anchor, note });
    if (outcome === "limit") {
      setNotice(t("limit", { max: MAX_COMMENTS }));
      return;
    }
    if (outcome === "invalid" || !next) {
      noteRef.current?.focus();
      return;
    }
    onChange(next);
    setActive(next.comments.length);
    setDraft(null);
  };

  const saveEdit = () => {
    if (!editing || !batch) return;
    const { batch: next } = updateDeckComment(batch, editing.n, editing.note);
    onChange(next);
    setEditing(null);
  };

  const remove = (n: number) => {
    if (!batch) return;
    onChange(removeDeckComment(batch, n).batch);
    setActive(null);
  };

  const handOff = () => {
    if (!comments.length) {
      setNotice(t("hand_off_empty"));
      return;
    }
    onHandOff();
    onExit({ page, close: true });
  };

  const onNoteKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      add();
    }
  };

  const pinsHere = comments.filter((comment) => comment.slideIndex === page);
  const pinPosition = (comment: DeckComment) => {
    if (comment.anchor === "element") {
      const box = slide?.elements.find((element) => element.key === comment.elementKey)?.box;
      if (box) return { left: `${box[0] * 100}%`, top: `${box[1] * 100}%` };
    }
    const point = comment.point ?? { x: 0.5, y: 0.5 };
    return { left: `${point.x * 100}%`, top: `${point.y * 100}%` };
  };

  const byPage = useMemo(() => {
    const groups = new Map<number, DeckComment[]>();
    for (const comment of comments) groups.set(comment.slideIndex, [...(groups.get(comment.slideIndex) ?? []), comment]);
    return [...groups.entries()].sort(([a], [b]) => a - b);
  }, [comments]);

  const topBar = (
    <EditorTopBar
      kind="deck"
      filename={filename}
      status={{ tone: "muted", text: comments.length ? t("status_count", { version, count: comments.length }) : t("status_empty", { version }) }}
      primary={{ label: comments.length ? t("hand_off_count", { count: comments.length }) : t("hand_off"), onClick: handOff }}
      exitLabel={t("exit")}
      onExit={() => onExit({ page })}
      onCloseFullView={fromFullView ? () => onExit({ page, close: true }) : undefined}
    />
  );

  const panel = (
    <EditorPanel id="comments" title={t("panel_title")} subtitle={comments.length ? t("count", { count: comments.length }) : undefined} focusOnOpen={false}
      footer={comments.length ? <p className={styles.footnote}>{t("panel_foot", { max: MAX_COMMENTS })}</p> : undefined}>
      {comments.length === 0 ? (
        <div className={styles.empty}>
          <p className={styles.emptyTitle}>{t("empty_title")}</p>
          <p className={styles.emptyText}>{t("empty_text")}</p>
        </div>
      ) : (
        <div className={styles.list}>
          {byPage.map(([number, items]) => (
            <section key={number} aria-label={t("page", { page: number })}>
              <h3 className={styles.group}>{t("page", { page: number })}</h3>
              <ol className={styles.rows}>
                {items.map((comment) => (
                  <li key={comment.n} className={styles.row} data-active={active === comment.n || undefined}>
                    <button type="button" className={styles.rowMain} onClick={() => { setPage(comment.slideIndex); setActive(comment.n); }}
                      aria-label={t("row_label", { n: comment.n, place: anchorLabel(comment), note: comment.note })}>
                      <span className={styles.rowPin} aria-hidden="true">{comment.n}</span>
                      <span className={styles.rowText}>
                        <span className={styles.rowPlace}>{anchorLabel(comment)}</span>
                        {editing?.n === comment.n ? null : <span className={styles.rowNote}>{comment.note}</span>}
                      </span>
                    </button>
                    {editing?.n === comment.n ? (
                      <div className={styles.rowEdit}>
                        <Textarea value={editing.note} onValueChange={(value) => setEditing({ n: comment.n, note: value })} autoResize maxRows={6}
                          aria-label={t("note_label")} maxLength={500} />
                        <div className={styles.actions}>
                          <Button size="sm" variant="plain" onClick={() => setEditing(null)}>{t("cancel")}</Button>
                          <Button size="sm" onClick={saveEdit}>{t("save")}</Button>
                        </div>
                      </div>
                    ) : (
                      <span className={styles.rowTools}>
                        <IconButton size="sm" label={t("edit_comment", { n: comment.n })} icon={<LucideGlyph icon={LucidePencil} size={14} />}
                          onClick={() => setEditing({ n: comment.n, note: comment.note })} />
                        <IconButton size="sm" label={t("remove_comment", { n: comment.n })} icon={<LucideGlyph icon={LucideTrash2} size={14} />}
                          onClick={() => remove(comment.n)} />
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}
    </EditorPanel>
  );

  const stageView = (
    <div className={styles.stage} ref={stageRef}>
      {slide && pdf ? (
        <>
          <div className={styles.page} style={{ width: pageWidth, height: pageWidth / aspect }}>
            <PdfPageCanvas pdf={pdf} pageNumber={page} width={pageWidth} label={`${filename} · ${t("page", { page })}`} />
            <div className={styles.overlay} onClick={onOverlayClick} data-testid="comment-overlay">
              {slide.elements.filter((element) => element.box).map((element) => {
                const box = element.box as [number, number, number, number];
                const commented = pinsHere.some((comment) => comment.elementKey === element.key);
                const isActive = pinsHere.some((comment) => comment.elementKey === element.key && comment.n === active)
                  || (draft?.anchor.elementKey === element.key);
                return (
                  <button key={element.key} type="button" className={styles.hit} data-element-key={element.key}
                    data-commented={commented || undefined} data-active={isActive || undefined}
                    style={{ left: `${box[0] * 100}%`, top: `${box[1] * 100}%`, width: `${box[2] * 100}%`, height: `${box[3] * 100}%` }}
                    aria-label={t("comment_on", { name: elementLabel(element) })}
                    onClick={(event) => commentOnElement(element, event.currentTarget)} />
                );
              })}
              {pinsHere.map((comment) => (
                <button key={comment.n} type="button" className={styles.pin} data-active={active === comment.n || undefined}
                  data-point={comment.anchor === "slide" || undefined} style={pinPosition(comment)}
                  aria-label={t("row_label", { n: comment.n, place: anchorLabel(comment), note: comment.note })}
                  onClick={(event) => { event.stopPropagation(); setActive(comment.n); }}>
                  {comment.n}
                </button>
              ))}
            </div>
          </div>
          <div className={styles.pageFoot}>
            <span>{t("page_of", { page, count: pageCount })}</span>
            <Button size="sm" variant="plain" onClick={(event) => commentOnPage(event.currentTarget)}>{t("comment_on_page")}</Button>
          </div>
          <p className={styles.hint}>{t("hint")}</p>
        </>
      ) : (
        <p className={styles.loading} role="status">{anchorsFailed ? t("anchors_failed") : t("loading")}</p>
      )}
    </div>
  );

  return (
    <>
      <EditorShell
        testId="comment-view"
        topBar={topBar}
        toolbar={() => null}
        notice={notice ? (
          <EditorNoticeRow onDismiss={() => setNotice(null)} dismissLabel={t("dismiss")}>{notice}</EditorNoticeRow>
        ) : anchorsFailed ? (
          <EditorNoticeRow action={<Button size="sm" onClick={() => setAttempt((count) => count + 1)}>{t("retry")}</Button>}>{t("anchors_failed")}</EditorNoticeRow>
        ) : null}
        strip={pageCount ? (
          <PageStrip pdf={pdf} count={pageCount} page={page} aspect={aspect} pendingPages={EMPTY} referenced={() => false}
            onSelect={(number) => { setPage(number); setDraft(null); }} filename={filename} commentCounts={counts} />
        ) : undefined}
        stripOpen={stripOpen}
        onStripOpenChange={setStripOpen}
        stage={stageView}
        panel={panel}
        rail={null}
        onKeyDown={(event) => {
          if (event.key === "Escape" && draft) {
            event.preventDefault();
            setDraft(null);
          }
        }}
      />
      {draft ? (
        <PopoverSurface popover={popover} className={styles.popover}
          title={<span className={styles.popoverTitle}><span className={styles.rowPin} aria-hidden="true">{comments.length + 1}</span>{draft.label}</span>}>
          <Textarea ref={noteRef} value={note} onValueChange={setNote} onKeyDown={onNoteKeyDown} autoResize maxRows={6} rows={3}
            aria-label={t("note_label")} placeholder={t("note_placeholder")} maxLength={500} />
          <div className={styles.actions}>
            <span className={styles.keys}>{t("note_keys")}</span>
            <Button size="sm" variant="plain" onClick={() => setDraft(null)}>{t("cancel")}</Button>
            <Button size="sm" onClick={add}>{t("add")}</Button>
          </div>
        </PopoverSurface>
      ) : null}
    </>
  );
}

function toKind(kind: string): DeckComment["elementKind"] {
  return (["text", "table", "chart", "picture", "smartart", "ole"] as const).find((value) => value === kind) ?? "other";
}
