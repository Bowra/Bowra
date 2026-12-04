"use client";

import { useTranslations } from "next-intl";

/**
 * A report figure with nothing to draw (a table without rows, a chart without a spec) keeps its place under the
 * caption and says so, instead of leaving a gap. One state for the standalone and `figure_ref` paths, in the report,
 * the chat and replay alike. Report content also renders in /internal/canvas-export, which loads none of the shared
 * control CSS, so this is styled by `.rc-figure-empty` in styles/report-canvas.css with tokens only.
 */
export function FigureEmpty() {
  const t = useTranslations("canvas");
  return (
    <p className="rc-figure-empty" data-figure-empty="">
      {t("figure_no_data")}
    </p>
  );
}
