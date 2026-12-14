"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useTranslations } from "next-intl";

import { countMessageCharacters } from "@/lib/chat-message-length";

import { Button } from "./button";

/**
 * Plain text the reader typed or pasted (a sent chat message, a mid-run instruction), shown with its line breaks and
 * folded when it is long. DESIGN.md "ExpandableText".
 *
 * - The text keeps its line breaks and spaces (`pre-wrap`); it is never rendered as Markdown.
 * - Text taller than `collapseAfterLines` lines folds to `collapsedLines`, with the last two lines fading out, and
 *   "Show all · N characters" after it. Text up to `collapseAfterLines` lines always shows in full, so the toggle
 *   never hides only a line or two. Lines are measured, so a narrower column can fold a message a wider one shows.
 * - Expanded, the same button reads "Show less". It sticks to the bottom of the scrolling view while the end of the
 *   text is below it, so it stays within reach in the middle of a long text; only while stuck does it float on the
 *   overlay material.
 * - The toggle's `aria-controls` names the text above it. The chat's bottom follower keeps that text where it was when
 *   the toggle opens or closes it (lib/use-stick-to-bottom.ts), so opening continues below what the reader saw.
 *   Closing from the middle brings the text's top back to the top edge, leaving `scrollMarginTop` free for a byline
 *   the parent shows above it.
 * - The whole text stays in the document: screen readers read it, copy takes it, print shows it unfolded.
 * - `expanded` / `onExpandedChange` control the state (a parent that outlives a remount keeps it); without them the
 *   control keeps its own state, starting from `defaultExpanded`.
 */
export interface ExpandableTextProps {
  text: string;
  /** Fold only text taller than this many lines. Default 16. */
  collapseAfterLines?: number;
  /** Lines shown while folded. Default 12. */
  collapsedLines?: number;
  expanded?: boolean;
  defaultExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  /** Edge the text and its toggle line up with: `end` for a message on the right. Default `start`. */
  align?: "start" | "end";
  className?: string;
  /** Typography and width of the text (the toggle keeps the button's own type). */
  style?: CSSProperties;
  /**
   * Room kept free above the text when closing it brings its top back into view: the height of a byline or label the
   * parent shows right above it, so that line comes back too. Default none.
   */
  scrollMarginTop?: CSSProperties["scrollMarginTop"];
  "data-testid"?: string;
}

/** Pixel height of one line of `el`: computed line-height, or 1.2 × font-size for `normal`. */
function lineHeightOf(el: HTMLElement): number {
  const style = getComputedStyle(el);
  const fontSize = Number.parseFloat(style.fontSize);
  const value = Number.parseFloat(style.lineHeight);
  if (Number.isFinite(value) && value > 0) {
    if (style.lineHeight.endsWith("px")) return value;
    // A unitless or percentage value some engines report as specified.
    if (Number.isFinite(fontSize) && fontSize > 0) return style.lineHeight.endsWith("%") ? (fontSize * value) / 100 : fontSize * value;
  }
  return Number.isFinite(fontSize) && fontSize > 0 ? fontSize * 1.2 : 0;
}


export function ExpandableText({
  text,
  collapseAfterLines = 16,
  collapsedLines = 12,
  expanded: expandedProp,
  defaultExpanded = false,
  onExpandedChange,
  align = "start",
  className,
  style,
  scrollMarginTop,
  "data-testid": testId,
}: ExpandableTextProps) {
  const t = useTranslations("common.expandable_text");
  const bodyId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLSpanElement>(null);
  const [ownExpanded, setOwnExpanded] = useState(defaultExpanded);
  const expanded = expandedProp ?? ownExpanded;
  const [measure, setMeasure] = useState<{ lineHeight: number; lines: number } | null>(null);
  const [endHidden, setEndHidden] = useState(false);

  // Measure before paint, so a long text never flashes unfolded. `scrollHeight` is the full height even while folded.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const read = () => {
      const lineHeight = lineHeightOf(body);
      if (!lineHeight) return;
      const lines = Math.round(body.scrollHeight / lineHeight);
      setMeasure((prev) => (prev && prev.lineHeight === lineHeight && prev.lines === lines ? prev : { lineHeight, lines }));
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(body);
    return () => observer.disconnect();
  }, [text]);

  const foldable = measure !== null && measure.lines > collapseAfterLines;
  const folded = foldable && !expanded;

  // The end of the text is out of view while the expanded toggle is shown: it is stuck to the bottom edge.
  useEffect(() => {
    const end = endRef.current;
    if (!foldable || !expanded || !end || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setEndHidden(!entry.isIntersecting));
    observer.observe(end);
    return () => observer.disconnect();
  }, [foldable, expanded]);

  const toggle = () => {
    const next = !expanded;
    if (expandedProp === undefined) setOwnExpanded(next);
    onExpandedChange?.(next);
  };

  const bodyStyle = {
    scrollMarginTop,
    ...(folded && measure
      ? {
          "--ui-expandable-text-max": `${collapsedLines * measure.lineHeight}px`,
          "--ui-expandable-text-fade": `${2 * measure.lineHeight}px`,
        }
      : null),
  } as CSSProperties;

  return (
    <div
      className={["ui-expandable-text", className].filter(Boolean).join(" ")}
      data-align={align}
      data-testid={testId}
      style={style}
    >
      <div id={bodyId} ref={bodyRef} className="ui-expandable-text__body" data-folded={folded ? "true" : undefined} style={bodyStyle}>
        {text}
      </div>
      {foldable ? (
        <>
          <Button
            variant="plain"
            size="sm"
            className="ui-expandable-text__toggle"
            icon={expanded ? ChevronUp : ChevronDown}
            aria-expanded={expanded}
            aria-controls={bodyId}
            data-stuck={expanded && endHidden ? "true" : undefined}
            onClick={toggle}
          >
            {expanded ? (
              t("collapse")
            ) : (
              <>
                {t("expand")}
                <span className="ui-expandable-text__count">{t("count", { count: countMessageCharacters(text) })}</span>
              </>
            )}
          </Button>
          <span ref={endRef} className="ui-expandable-text__end" aria-hidden="true" />
        </>
      ) : null}
    </div>
  );
}
