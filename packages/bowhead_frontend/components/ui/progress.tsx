"use client";

import type { CSSProperties } from "react";

export type ProgressTone = "accent" | "warning" | "danger";
export type ProgressSize = 2 | 4 | 6;
export type MeterLevel = "normal" | "low" | "critical";

type Naming =
  /** Read as the bar's name; `valueText` is how its value is read ("已运行 34 / 40 个用例"). */
  | { label: string; valueText?: string; decorative?: false }
  /** The text beside it already states the progress: the bar is hidden from assistive technology. */
  | { label?: string; valueText?: string; decorative: true };

type Common = Naming & {
  /** At least 1 (default 100). */
  max?: number;
  /** 2 for an edge bar (cards, banners), 4 for rows (default), 6 for panels. */
  size?: ProgressSize;
  /** `edge`: along the bottom of the parent, which needs `position: relative` and `overflow: hidden`. */
  placement?: "inline" | "edge";
  /** Placement only. */
  className?: string;
};

export type ProgressBarProps = Common & {
  /** Leave out while the total is unknown: the bar sweeps and `aria-valuenow` is omitted. */
  value?: number;
  tone?: ProgressTone;
};

export type MeterProps = Common & {
  value: number;
  /** `low` and `critical` use the warning and danger fills. */
  level?: MeterLevel;
};

const LEVEL_TONE: Record<MeterLevel, ProgressTone> = { normal: "accent", low: "warning", critical: "danger" };

function Track({
  role,
  value,
  tone,
  max = 100,
  size = 4,
  placement = "inline",
  className,
  ...naming
}: Common & { role: "progressbar" | "meter"; value: number | undefined; tone: ProgressTone }) {
  const safeMax = Math.max(1, Number.isFinite(max) ? max : 100);
  const known = typeof value === "number" && Number.isFinite(value);
  const clamped = known ? Math.min(safeMax, Math.max(0, value)) : undefined;
  const style = clamped === undefined ? undefined : ({ "--ui-progress": `${(clamped / safeMax) * 100}%` } as CSSProperties);
  const a11y = naming.decorative
    ? { "aria-hidden": true as const }
    : {
        role,
        "aria-label": naming.label,
        "aria-valuemin": 0,
        "aria-valuemax": safeMax,
        "aria-valuenow": clamped,
        "aria-valuetext": naming.valueText,
      };
  return (
    <div
      className={["ui-progress", placement === "edge" ? "ui-progress--edge" : null, className].filter(Boolean).join(" ")}
      data-tone={tone}
      data-size={size}
      data-indeterminate={known ? undefined : "true"}
      {...a11y}
    >
      <span className="ui-progress__fill" style={style} />
    </div>
  );
}

/**
 * How far a task has got (controls standard 反馈 · 进度条): an upload, an export, a matrix run, a setup step. Known
 * totals draw the share done; an unknown total sweeps. It never announces each step: the status text beside it says when
 * the task starts, fails and finishes. A failed task keeps its position with `tone="danger"`; a finished one is not
 * turned green. A quantity within a range (credits used, cells verified) is a Meter.
 */
export function ProgressBar({ value, tone = "accent", ...rest }: ProgressBarProps) {
  return <Track role="progressbar" value={value} tone={tone} {...rest} />;
}

/** A quantity within a range (credits used of the quota, cells verified of the total): `role="meter"`, always known. */
export function Meter({ value, level = "normal", ...rest }: MeterProps) {
  return <Track role="meter" value={value} tone={LEVEL_TONE[level]} {...rest} />;
}
