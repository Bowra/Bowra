"use client";

import clsx from "clsx";
import { ChevronLeft, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { LucideGlyph } from "@/components/icon-refresh";

import styles from "./results-list.module.css";

/** The pane header while the list shows: "Results" and the total, or "matched / total" while filters apply. */
export function ResultsListHeading({
  headingRef,
  matchedTotal,
  total,
  filtered,
}: {
  headingRef?: (node: HTMLHeadingElement | null) => void;
  matchedTotal: number | null;
  total: number | null;
  filtered: boolean;
}) {
  const t = useTranslations("results_workspace");
  const count = total === null
    ? null
    : filtered
      ? t("list_count_matched", { matched: matchedTotal ?? 0, total })
      : String(total);
  return (
    <>
      <h2 ref={headingRef} className={styles.paneTitle} tabIndex={-1}>{t("title")}</h2>
      {count !== null ? <span className={styles.paneCount} aria-live="polite">{count}</span> : null}
    </>
  );
}

/** Where ‹ in a viewer's header leads (results pane redesign §3): the report or the code an object was opened from,
 * otherwise the list. */
export type ResultsBackOrigin = "list" | "report" | "code";

/** ‹ in a viewer's header, labelled with where it leads. */
export function ResultsBackButton({
  buttonRef,
  compact = false,
  origin = "list",
  onClick,
}: {
  buttonRef?: (node: HTMLButtonElement | null) => void;
  /** Icon only (phone file toolbar). */
  compact?: boolean;
  origin?: ResultsBackOrigin;
  onClick: () => void;
}) {
  const t = useTranslations("results_workspace");
  const label = origin === "report" ? t("report") : origin === "code" ? t("code") : t("title");
  const name = origin === "report" ? t("back_to_report") : origin === "code" ? t("back_to_code") : t("back_to_results");
  return (
    <button
      ref={buttonRef}
      type="button"
      className={clsx(styles.back, { [styles.backCompact]: compact })}
      aria-label={name}
      title={name}
      data-origin={origin}
      onClick={onClick}
    >
      <LucideGlyph icon={ChevronLeft} size={16} aria-hidden="true" />
      {compact ? null : <span>{label}</span>}
    </button>
  );
}

/** The redesigned header's left group: it shrinks so a long title truncates before the actions move into ⋯. */
export const resultsHeadContextClass = styles.headContext;

/** The open object's title in the Results header row. */
export function ResultsHeaderTitle({
  title,
  titleRef,
}: {
  title: string;
  titleRef?: (node: HTMLElement | null) => void;
}) {
  return (
    <strong ref={titleRef} className={styles.headerTitle} title={title} tabIndex={-1}>
      {title}
    </strong>
  );
}

/** The slot in the Results header row where an open file's title and actions render. */
export function ResultsFileHeaderHost({ hostRef }: { hostRef: (node: HTMLDivElement | null) => void }) {
  return <div ref={hostRef} className={styles.fileHeaderHost} />;
}

/** The maximized pane is a row: the list column (when shown) beside the viewer's header and body (D5). */
export const resultsPaneRowClass = styles.paneRow;
export const resultsViewerStackClass = styles.viewerStack;

/** The list column of the maximized view (results pane redesign §3, D5), with its own heading and hide button. */
export function ResultsListColumn({
  children,
  filtered,
  matchedTotal,
  total,
  onHide,
}: {
  children: ReactNode;
  filtered: boolean;
  matchedTotal: number | null;
  total: number | null;
  onHide: () => void;
}) {
  const t = useTranslations("results_workspace");
  return (
    <aside className={styles.column} aria-label={t("navigator_label")}>
      <div className={styles.columnHead}>
        <ResultsListHeading filtered={filtered} matchedTotal={matchedTotal} total={total} />
        <button
          type="button"
          className={clsx("v2-icon-btn", styles.columnToggle)}
          aria-label={t("list_column_hide")}
          title={t("list_column_hide")}
          onClick={onHide}
        >
          <LucideGlyph icon={PanelLeftClose} size={16} aria-hidden="true" />
        </button>
      </div>
      {children}
    </aside>
  );
}

/** Shows the hidden list column again; sits at the start of the viewer's header. */
export function ResultsListColumnShowButton({ onShow }: { onShow: () => void }) {
  const t = useTranslations("results_workspace");
  return (
    <button
      type="button"
      className="v2-icon-btn"
      aria-label={t("list_column_show")}
      title={t("list_column_show")}
      onClick={onShow}
    >
      <LucideGlyph icon={PanelLeftOpen} size={16} aria-hidden="true" />
    </button>
  );
}
