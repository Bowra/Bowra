"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";


/** Show skeleton only after this delay (Page Layout Spec: after 300ms, avoiding flashes for fast requests) */
export const SKELETON_DELAY_MS = 300;

/**
 * Page-level loading skeleton (Page Layout Spec §4, Page-level Empty / Loading / Error States): replace only content, keeping the header.
 *
 * Renders a skeleton:
 * - `rows` (default): list / table pages, same height as real table rows (`--table-row-h`);
 * - `form`: settings pages, label-left/control-right rows in group cards (minimum 44).
 * - `sessions`: the sidebar session list (polish spec 3b), title bar + time bar per row at the two-line row height,
 *   breathing gently unless reduced motion is requested.
 * - `line`: one bar the height of a line of text, for a table cell or a line still loading while the rest of the page is
 *   shown (the Plugins list's 使用中 column). `rows` does not apply. In a column of them, mark all but the first
 *   `decorative` so the column has one status region.
 * Reserve invisible space for the first 300ms (`is-pending`) to avoid flashes for fast responses; always `role="status"` with a Loading name.
 */
export function LoadingSkeleton({
  variant = "rows",
  rows = 3,
  label,
  decorative = false,
}: {
  variant?: "rows" | "form" | "sessions" | "line";
  rows?: number;
  label?: string;
  /** Hidden from assistive technology, without a status role: another skeleton nearby already announces the loading. */
  decorative?: boolean;
}) {
  const t = useTranslations("common");
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setShown(true), SKELETON_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);

  const className = `ui-skeleton ui-skeleton--${variant}${shown ? "" : " is-pending"}`;
  if (variant === "line") {
    return decorative ? (
      <span className={className} aria-hidden="true">
        <span className="ui-skeleton-bar" />
      </span>
    ) : (
      <span className={className} role="status" aria-busy="true" aria-label={label ?? t("loading")}>
        <span className="sr-only">{label ?? t("loading")}</span>
        <span className="ui-skeleton-bar" aria-hidden="true" />
      </span>
    );
  }
  return (
    <div
      className={className}
      role={decorative ? undefined : "status"}
      aria-busy={decorative ? undefined : "true"}
      aria-label={decorative ? undefined : (label ?? t("loading"))}
      aria-hidden={decorative ? "true" : undefined}
    >
      {/* Status text for screen readers that announce live-region content rather than its name. */}
      {decorative ? null : <span className="sr-only">{label ?? t("loading")}</span>}
      {Array.from({ length: rows }, (_, index) =>
        variant === "sessions" ? (
          <div key={index} className="ui-skeleton-row" aria-hidden="true">
            <span className="ui-skeleton-bar" />
            <span className="ui-skeleton-bar" />
          </div>
        ) : variant === "form" ? (
          <div key={index} className="ui-skeleton-row" aria-hidden="true">
            <span className="ui-skeleton-bar" />
            <span className="ui-skeleton-bar" />
          </div>
        ) : (
          <div key={index} className="ui-skeleton-row" aria-hidden="true">
            <span className="ui-skeleton-circle" />
            <span className="ui-skeleton-bar" />
            <span className="ui-skeleton-bar" />
          </div>
        ),
      )}
    </div>
  );
}
