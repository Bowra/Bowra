"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { ChevronLeft, ChevronRight } from "@/components/icons";
import { useNarrowViewport } from "@/components/ui/sheet";

export type PaginationMode = "numbered" | "steps" | "cursor";

export interface PaginationProps {
  /**
   * `numbered`: page numbers with gaps (knowledge base files). `steps`: previous / next with "第 x / y 页" (members,
   * credits). `cursor`: previous / next with "第 N 页" when the server gives only a cursor (spaces, library).
   */
  mode?: PaginationMode;
  /** The current page, from 1. */
  page: number;
  /** Required for `numbered` and `steps`. */
  pageCount?: number;
  /**
   * "显示 51–75 / 共 236 条" before the controls; hidden while loading so it never says "共 0". Without `total` (a cursor
   * list that knows where the page starts and ends, not how many there are) it reads "显示 51–100".
   */
  range?: { start: number; end: number; total?: number };
  /** `cursor` mode; the other modes derive them from `page` and `pageCount`. */
  hasPrevious?: boolean;
  hasNext?: boolean;
  /** `numbered` and `steps`. */
  onPageChange?: (page: number) => void;
  /** `cursor` mode. */
  onPrevious?: () => void;
  onNext?: () => void;
  /** A labelled page-size select before the controls; the caller returns to page 1 on change. */
  pageSize?: { value: number; options: number[]; onChange: (size: number) => void };
  /**
   * The list is reloading: buttons and the page-size select are aria-disabled (focus stays, so changing the size does
   * not drop it) and ignore input, and the range is hidden.
   */
  loading?: boolean;
  /** Names the navigation; two bars on one page need different names. */
  label?: string;
  /**
   * No bar when there is only one page (default). With `pageSize`, the bar stays while `range.total` is above the
   * smallest size, so a list that fits one page at a larger size can still go back to a smaller one.
   */
  hideWhenSingle?: boolean;
  /** Placement only. */
  className?: string;
}

/**
 * The page buttons to show: all of them when there are few (7, or 5 when narrow), otherwise the first and last page,
 * the current page with `siblings` neighbours on each side, and a gap wherever pages are skipped.
 */
export function pageWindow(page: number, pageCount: number, siblings = 1): Array<number | "gap"> {
  const count = Math.max(1, pageCount);
  if (count <= (siblings > 0 ? 7 : 5)) return Array.from({ length: count }, (_, index) => index + 1);
  const out: Array<number | "gap"> = [1];
  if (page > siblings + 2) out.push("gap");
  for (let index = Math.max(2, page - siblings); index <= Math.min(count - 1, page + siblings); index++) out.push(index);
  if (page < count - siblings - 1) out.push("gap");
  out.push(count);
  return out;
}

/**
 * Pages of a management list (controls standard 列表 · 分页): members, knowledge base files, credits, spaces. It never
 * loads on scroll. Lists read over time (reports, sessions, notifications) use LoadMore instead.
 */
export function Pagination({
  mode = "numbered",
  page,
  pageCount,
  range,
  hasPrevious,
  hasNext,
  onPageChange,
  onPrevious,
  onNext,
  pageSize,
  loading = false,
  label,
  hideWhenSingle = true,
  className,
}: PaginationProps) {
  const t = useTranslations("common.pagination");
  const narrow = useNarrowViewport(mode === "numbered");
  const previousRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const pages = Math.max(1, pageCount ?? 1);
  const canPrevious = mode === "cursor" ? (hasPrevious ?? page > 1) : page > 1;
  const canNext = mode === "cursor" ? Boolean(hasNext) : page < pages;

  // A step button that just became unavailable (first or last page) hands focus to the other one.
  useEffect(() => {
    if (loading) return;
    const active = document.activeElement;
    if (active === previousRef.current && !canPrevious && canNext) nextRef.current?.focus();
    else if (active === nextRef.current && !canNext && canPrevious) previousRef.current?.focus();
  }, [page, canPrevious, canNext, loading]);

  const single = mode === "cursor" ? !canPrevious && !canNext : pages <= 1;
  const sizeStillChoosable =
    pageSize !== undefined && range?.total !== undefined && range.total > Math.min(...pageSize.options);
  if (hideWhenSingle && single && !sizeStillChoosable) return null;

  const go = (target: number) => {
    if (loading || target === page || target < 1 || target > pages) return;
    onPageChange?.(target);
  };
  const step = (direction: "previous" | "next") => {
    if (loading) return;
    if (direction === "previous" ? !canPrevious : !canNext) return;
    if (mode === "cursor") (direction === "previous" ? onPrevious : onNext)?.();
    else go(direction === "previous" ? page - 1 : page + 1);
  };
  const bold = { b: (chunks: ReactNode) => <b className="ui-pagination__num">{chunks}</b> };
  const total = range?.total;
  const stepText = mode === "steps" ? t("page_of", { page, pages }) : mode === "cursor" ? t("page", { page }) : null;

  return (
    <nav className={["ui-pagination", className].filter(Boolean).join(" ")} aria-label={label ?? t("label")} aria-busy={loading || undefined}>
      {range ? (
        <span className="ui-pagination__summary" aria-live="polite">
          {loading ? null : (
            <>
              <span className="ui-pagination__range">
                {total === undefined
                  ? t.rich("range_open", { start: range.start, end: range.end, ...bold })
                  : t.rich("range", { start: range.start, end: range.end, total, ...bold })}
              </span>
              <span className="ui-pagination__range-short" aria-hidden="true">
                {total === undefined ? (
                  <b className="ui-pagination__num">
                    {range.start}–{range.end}
                  </b>
                ) : (
                  t.rich("range_short", { start: range.start, end: range.end, total, ...bold })
                )}
              </span>
            </>
          )}
        </span>
      ) : null}
      {pageSize ? (
        <label className="ui-pagination__size">
          <span>{t("page_size")}</span>
          <select
            className="settings-input ui-pagination__size-select"
            value={pageSize.value}
            aria-disabled={loading || undefined}
            onChange={(event) => {
              // Ignored while loading; the controlled value puts the shown size back.
              if (!loading) pageSize.onChange(Number(event.target.value));
            }}
          >
            {pageSize.options.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <span className="ui-pagination__nav">
        <button
          ref={previousRef}
          type="button"
          className="ui-pagination__btn ui-pagination__step"
          aria-label={t("previous")}
          aria-disabled={loading || !canPrevious || undefined}
          data-unavailable={canPrevious ? undefined : "true"}
          onClick={() => step("previous")}
        >
          <ChevronLeft size={16} aria-hidden="true" />
          <span className="ui-pagination__step-label">{t("previous")}</span>
        </button>
        {mode === "numbered"
          ? pageWindow(page, pages, narrow ? 0 : 1).map((item, index) =>
              item === "gap" ? (
                <span key={`gap-${index}`} className="ui-pagination__gap" aria-hidden="true">
                  …
                </span>
              ) : (
                <button
                  key={item}
                  type="button"
                  className="ui-pagination__btn"
                  aria-label={t("page", { page: item })}
                  aria-current={item === page ? "page" : undefined}
                  aria-disabled={loading || undefined}
                  onClick={() => go(item)}
                >
                  {item}
                </button>
              ),
            )
          : (
              <span className="ui-pagination__status" aria-live={range ? undefined : "polite"}>
                {stepText}
              </span>
            )}
        <button
          ref={nextRef}
          type="button"
          className="ui-pagination__btn ui-pagination__step"
          aria-label={t("next")}
          aria-disabled={loading || !canNext || undefined}
          data-unavailable={canNext ? undefined : "true"}
          onClick={() => step("next")}
        >
          <span className="ui-pagination__step-label">{t("next")}</span>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </span>
    </nav>
  );
}
