"use client";

/**
 * The pages of the comment view (office comments §11.2, §11.6): a slide or a Word page, its places and its pins.
 * Writing, places are buttons; in review they are outlines. On phones every place has a 44 px touch area.
 *
 * A Word page on a desktop also carries a PDF.js text layer, so a phrase can be selected: the text layer takes the
 * pointer, a click without a selection lands on the box under it, and the boxes stay in the tab order for keyboards.
 */

import { type KeyboardEvent, type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { touchRects, type Rect } from "@/components/canvas/document-edit/document-pages";
import { LazyPdfPageCanvas, PdfPageCanvas, type PdfDocumentLike } from "@/components/canvas/presentation-edit/pdf-page";
import type { DeckAnchorElement, DeckAnchors } from "@/lib/office-comments";
import { boxAt, phraseIn, type PointRect, type WordBox } from "@/lib/office-comments-word";
import styles from "./comment-view.module.css";

/** A pin on a page, at fractions of its width and height. */
export type PinView = { n: number; x: number; y: number; active: boolean; label: string };

function Pins({ pins, onPin }: { pins: ReadonlyArray<PinView>; onPin: (n: number) => void }) {
  return (
    <>
      {pins.map((pin) => (
        <button key={pin.n} type="button" className={styles.pin} data-active={pin.active || undefined}
          style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }} aria-label={pin.label}
          onMouseUp={(event) => event.stopPropagation()}
          onClick={(event) => { event.stopPropagation(); onPin(pin.n); }}>
          {pin.n}
        </button>
      ))}
    </>
  );
}

const percent = (rect: Rect, width: number, height: number) => ({
  left: `${(rect.left / width) * 100}%`,
  top: `${(rect.top / height) * 100}%`,
  width: `${(rect.width / width) * 100}%`,
  height: `${(rect.height / height) * 100}%`,
});

/** Where a click fell on an element, a point on the page, and the client point the note box opens at. */
export type PagePoint = { x: number; y: number; clientX: number; clientY: number };

export function DeckCommentPage({
  pdf, slide, pageNumber, width, aspect, pins, commented, activeKey, writing, touch = false, lazy = false, label, elementLabel,
  onPickElement, onPickPoint, onPin,
}: {
  pdf: PdfDocumentLike | null;
  slide: DeckAnchors["slides"][number];
  pageNumber: number;
  width: number;
  aspect: number;
  pins: ReadonlyArray<PinView>;
  /** Elements that have a comment on this slide. */
  commented: ReadonlySet<string>;
  activeKey: string | null;
  writing: boolean;
  touch?: boolean;
  lazy?: boolean;
  label: string;
  /** The button's name for an element (「给 文本框「…」 写批注」, or the re-pointing variant). */
  elementLabel: (element: DeckAnchorElement) => string;
  onPickElement: (element: DeckAnchorElement, target: HTMLElement) => void;
  onPickPoint: (point: PagePoint) => void;
  onPin: (n: number) => void;
}) {
  const height = width / aspect;
  const elements = slide.elements.filter((element) => element.box);
  const rects = elements.map((element) => {
    const box = element.box as [number, number, number, number];
    return { left: box[0] * width, top: box[1] * height, width: box[2] * width, height: box[3] * height };
  });
  const targets = touch ? touchRects(rects, { width, height }) : rects;
  const onOverlayClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!writing || event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    onPickPoint({ x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height, clientX: event.clientX, clientY: event.clientY });
  };
  const Canvas = lazy ? LazyPdfPageCanvas : PdfPageCanvas;
  return (
    <div className={styles.page} style={{ width, height }} data-page={pageNumber}>
      <Canvas pdf={pdf} pageNumber={pageNumber} width={width} label={label} {...(lazy ? { aspectRatio: aspect } : {})} />
      <div className={styles.overlay} onClick={onOverlayClick} data-testid="comment-overlay" data-mode={writing ? "write" : "review"}>
        {elements.map((element, index) => {
          const isCommented = commented.has(element.key);
          const isActive = activeKey === element.key;
          if (!writing) {
            return isCommented ? (
              <span key={element.key} className={styles.mark} style={percent(rects[index], width, height)} data-active={isActive || undefined} aria-hidden="true" />
            ) : null;
          }
          return (
            <button key={element.key} type="button" className={styles.hit} data-element-key={element.key}
              data-commented={isCommented || undefined} data-active={isActive || undefined} style={percent(targets[index], width, height)}
              aria-label={elementLabel(element)} onClick={(event) => onPickElement(element, event.currentTarget)} />
          );
        })}
        <Pins pins={pins} onPin={onPin} />
      </div>
    </div>
  );
}

/** Calls back once the element comes near the viewport (pages of a long document draw lazily). */
function useNear<T extends HTMLElement>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver !== "function");
  useEffect(() => {
    const element = ref.current;
    if (near || !element) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setNear(true);
        observer.disconnect();
      }
    }, { rootMargin: "800px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [near]);
  return [ref, near];
}

/** The page's text as PDF.js lays it out for selection, drawn over the canvas at the same scale. */
function TextLayer({ pdf, pageNumber, scale }: { pdf: PdfDocumentLike; pageNumber: number; scale: number }) {
  const hostRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = hostRef.current;
    if (!host || scale <= 0) return;
    let cancelled = false;
    let layer: { cancel?: () => void } | null = null;
    void (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        const page = await pdf.getPage(pageNumber);
        const viewport = page.getViewport({ scale });
        const content = await page.getTextContent();
        if (cancelled) return;
        host.replaceChildren();
        const instance = new pdfjs.TextLayer({ textContentSource: content as never, container: host, viewport: viewport as never });
        layer = instance as unknown as { cancel?: () => void };
        await instance.render();
      } catch {
        // Without a text layer the page still takes clicks; phrases are then picked from the paragraph's text.
      }
    })();
    return () => {
      cancelled = true;
      layer?.cancel?.();
      host.replaceChildren();
    };
  }, [pdf, pageNumber, scale]);
  return (
    <div ref={hostRef} className={styles.textLayer} data-testid="comment-text-layer"
      style={{ ["--total-scale-factor" as string]: String(scale), ["--scale-round-x" as string]: "1px", ["--scale-round-y" as string]: "1px" }} />
  );
}

/** A selection made on a page's text: its text, and its rectangles in page points (for the paragraphs it touches). */
export type PageSelection = { text: string; rects: PointRect[]; anchor: { clientX: number; clientY: number } };

export function WordCommentPage({
  pdf, pageNumber, size, scale, boxes, pins, commented, activeKey, writing, touch = false, label, boxLabel, after,
  onPickBox, onPickPoint, onSelectText, onPin,
}: {
  pdf: PdfDocumentLike | null;
  pageNumber: number;
  /** The page's size in points. */
  size: { width: number; height: number };
  /** CSS pixels per point. */
  scale: number;
  boxes: ReadonlyArray<WordBox>;
  pins: ReadonlyArray<PinView>;
  commented: ReadonlySet<string>;
  activeKey: string | null;
  writing: boolean;
  touch?: boolean;
  label: string;
  boxLabel: (box: WordBox) => string;
  /** Under the page: 「给这一页写批注」. */
  after?: ReactNode;
  onPickBox: (box: WordBox, anchor: { clientX: number; clientY: number }) => void;
  onPickPoint: (point: PagePoint) => void;
  onSelectText: (selection: PageSelection | null) => void;
  onPin: (n: number) => void;
}) {
  const width = Math.round(size.width * scale);
  const height = Math.round(size.height * scale);
  const [pageRef, near] = useNear<HTMLDivElement>();
  const [hovered, setHovered] = useState<string | null>(null);
  const textSelection = writing && !touch;
  const rects = boxes.map((box) => ({ left: box.rect.left * scale - 2, top: box.rect.top * scale - 2, width: box.rect.width * scale + 4, height: box.rect.height * scale + 4 }));
  const targets = touch ? touchRects(rects, { width, height }) : rects;

  const pointOf = (event: { clientX: number; clientY: number }) => {
    const rect = pageRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return null;
    return { x: ((event.clientX - rect.left) / rect.width) * size.width, y: ((event.clientY - rect.top) / rect.height) * size.height, rect };
  };

  // Desktop: the text layer takes the pointer. A drag selects text; a click lands on the box under it, or the page.
  const onMouseUp = (event: MouseEvent<HTMLDivElement>) => {
    if (!textSelection) return;
    const selection = typeof window === "undefined" ? null : window.getSelection();
    const range = selection && !selection.isCollapsed && selection.rangeCount ? selection.getRangeAt(0) : null;
    const page = pageRef.current?.getBoundingClientRect();
    if (range && page && pageRef.current?.contains(range.commonAncestorContainer)) {
      const client = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0);
      const last = client[client.length - 1];
      onSelectText({
        text: selection?.toString() ?? "",
        rects: client.map((rect) => ({ left: (rect.left - page.left) / scale, top: (rect.top - page.top) / scale, width: rect.width / scale, height: rect.height / scale })),
        anchor: last ? { clientX: last.right, clientY: last.bottom } : { clientX: event.clientX, clientY: event.clientY },
      });
      return;
    }
    onSelectText(null);
    const point = pointOf(event);
    if (!point) return;
    const box = boxAt(boxes, point.x, point.y);
    if (box) onPickBox(box, { clientX: event.clientX, clientY: event.clientY });
    else onPickPoint({ x: point.x / size.width, y: point.y / size.height, clientX: event.clientX, clientY: event.clientY });
  };

  const onMouseMove = (event: MouseEvent<HTMLDivElement>) => {
    if (!textSelection) return;
    const point = pointOf(event);
    const key = point ? boxAt(boxes, point.x, point.y)?.key ?? null : null;
    if (key !== hovered) setHovered(key);
  };

  // Phones: buttons with touch areas; a tap on an empty part of the page is a page comment.
  const onOverlayClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!writing || textSelection || event.target !== event.currentTarget) return;
    const point = pointOf(event);
    if (point) onPickPoint({ x: point.x / size.width, y: point.y / size.height, clientX: event.clientX, clientY: event.clientY });
  };

  const onBoxKey = (box: WordBox) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    onPickBox(box, { clientX: rect.left, clientY: rect.bottom });
  };

  return (
    <section className={styles.wordPage} aria-label={label}>
      <div ref={pageRef} className={styles.page} style={{ width, height }} data-page={pageNumber}
        onMouseUp={onMouseUp} onMouseMove={onMouseMove} onMouseLeave={() => setHovered(null)}>
        <LazyPdfPageCanvas pdf={pdf} pageNumber={pageNumber} width={width} label={label} aspectRatio={size.width / size.height} />
        <div className={styles.overlay} data-testid="comment-overlay" data-mode={writing ? "write" : "review"} data-text={textSelection || undefined}
          onClick={onOverlayClick}>
          {boxes.map((box, index) => {
            const isCommented = commented.has(box.key);
            const isActive = activeKey === box.key;
            const place = percent(targets[index], width, height);
            if (!writing) {
              return isCommented ? <span key={`${box.key}:${box.page}`} className={styles.mark} style={place} data-active={isActive || undefined} aria-hidden="true" /> : null;
            }
            return (
              <button key={`${box.key}:${box.page}`} type="button" className={styles.hit} style={place} data-box-key={box.key} data-kind={box.kind}
                data-commented={isCommented || undefined} data-active={isActive || undefined} data-hover={hovered === box.key || undefined}
                data-under-text={textSelection || undefined} aria-label={boxLabel(box)}
                onKeyDown={onBoxKey(box)}
                onClick={(event) => {
                  // Pointers reach the text layer on desktops; a click arriving here came from a tap or a screen reader.
                  if (textSelection && event.detail > 0) return;
                  const rect = event.currentTarget.getBoundingClientRect();
                  onPickBox(box, { clientX: rect.left, clientY: rect.bottom });
                }} />
            );
          })}
        </div>
        {textSelection && near && pdf ? <TextLayer pdf={pdf} pageNumber={pageNumber} scale={scale} /> : null}
        <div className={styles.pinLayer}>
          <Pins pins={pins} onPin={onPin} />
        </div>
      </div>
      {after}
    </section>
  );
}

/**
 * The note box (popover on desktops, sheet on phones). For a Word paragraph it shows the paragraph's text: selecting
 * part of it comments on that phrase only (decision D8), which is also how phones pick a phrase.
 */
export function NoteEditor({
  number, value, onChange, onKeyDown, noteRef, phrase, phone = false,
}: {
  number: number;
  value: string;
  onChange: (value: string) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  noteRef?: React.Ref<HTMLTextAreaElement>;
  phrase?: { text: string; quote: string | null; onQuote: (quote: string | null) => void; hint?: string };
  phone?: boolean;
}) {
  const t = useTranslations("comments");
  const textRef = useRef<HTMLDivElement>(null);
  const takeSelection = () => {
    if (!phrase) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount || !textRef.current?.contains(selection.getRangeAt(0).commonAncestorContainer)) return;
    const quote = phraseIn(selection.toString(), phrase.text);
    if (quote) phrase.onQuote(quote);
  };
  return (
    <div className={styles.noteEditor} data-phone={phone || undefined}>
      {phrase ? (
        <div className={styles.phrase}>
          <p className={styles.phraseHint}>{phrase.hint ?? t("phrase_hint")}</p>
          <div ref={textRef} className={styles.phraseText} onMouseUp={takeSelection} onTouchEnd={takeSelection} onKeyUp={takeSelection}
            tabIndex={0} role="textbox" aria-readonly="true" aria-label={t("phrase_text_label")}>
            {phrase.text}
          </div>
          {phrase.quote ? (
            <p className={styles.phraseChosen}>
              <span>{t("phrase_chosen", { quote: phrase.quote })}</span>
              <Button size="sm" variant="plain" onClick={() => phrase.onQuote(null)}>{t("phrase_clear")}</Button>
            </p>
          ) : null}
        </div>
      ) : null}
      <Textarea ref={noteRef} value={value} onValueChange={onChange} onKeyDown={onKeyDown} autoResize maxRows={6} rows={3}
        className={phone ? styles.phoneNote : undefined} aria-label={t("note_label")} placeholder={t("note_placeholder")} maxLength={500}
        data-number={number} />
    </div>
  );
}
