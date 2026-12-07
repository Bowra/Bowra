"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Segment, SegmentedControl } from "@/components/ui/segmented-control";
import { useResultsCapabilitiesSnapshot } from "@/lib/use-results-capabilities";

export type HtmlPreviewMode = "static" | "interactive";

export function useHtmlPreviewMode(sourceKey?: string) {
  const capabilities = useResultsCapabilitiesSnapshot();
  const available = capabilities.interactiveHtml === true;
  const [selection, select] = useState<HtmlPreviewMode>("interactive");
  const [paused, setPaused] = useState(false);
  useEffect(() => setPaused(false), [sourceKey]);
  return {
    available, mode: available ? selection : "static" as HtmlPreviewMode, paused,
    select: (mode: HtmlPreviewMode) => { setPaused(false); select(mode); },
    togglePaused: () => setPaused((value) => !value),
  };
}

export function HtmlPreviewModeControl({ value, onChange }: {
  value: HtmlPreviewMode; onChange: (mode: HtmlPreviewMode) => void;
}) {
  const t = useTranslations("artifact_viewer");
  return <SegmentedControl value={value} onValueChange={onChange} aria-label={t("html_view_mode")}>
    <Segment value="interactive">{t("html_interactive")}</Segment>
    <Segment value="static">{t("html_reading")}</Segment>
  </SegmentedControl>;
}

/** The width a Fit width page is laid out at: most fixed-width HTML reports are designed for it. */
export const HTML_FIT_LAYOUT_WIDTH = 1280;
const FIT_WIDTH_STORAGE_KEY = "bowhead.html_preview.fit_width.v1";

/**
 * Fit width (results toolbar design D4): the page is laid out at desktop width and scaled down to the pane. Off by
 * default; the choice is kept per browser, and storage failures leave it off.
 */
export function useHtmlFitWidth() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    try {
      setOn(window.localStorage.getItem(FIT_WIDTH_STORAGE_KEY) === "1");
    } catch { /* Storage is optional. */ }
  }, []);
  const toggle = () => {
    const next = !on;
    setOn(next);
    try {
      window.localStorage.setItem(FIT_WIDTH_STORAGE_KEY, next ? "1" : "0");
    } catch { /* Storage is optional. */ }
  };
  return { on, toggle };
}

/**
 * Holds the preview frame. With Fit width on and a stage narrower than the layout width, the frame is laid out at that
 * width and scaled to the stage (styles/ui-refresh-canvas.css); input reaches the page through the transform. The
 * element tree never changes, so turning Fit width on or off never reloads the page.
 */
export function HtmlFitWidthStage({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!stage || !enabled) return;
    const measure = () => setWidth(stage.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [stage, enabled]);
  const scale = enabled && width > 0 ? Math.min(1, width / HTML_FIT_LAYOUT_WIDTH) : 1;
  const fitted = scale < 1;
  return (
    <div
      ref={setStage}
      className="safe-html-fit-stage"
      data-fitted={fitted ? "true" : undefined}
      style={fitted ? ({ "--html-fit-scale": String(scale) } as CSSProperties) : undefined}
    >
      {children}
    </div>
  );
}
