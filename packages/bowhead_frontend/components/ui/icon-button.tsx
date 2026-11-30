import { cloneElement, isValidElement, type ComponentPropsWithRef, type ReactElement, type ReactNode } from "react";

export type IconButtonTone = "neutral" | "danger" | "approve";
export type IconButtonSize = "md" | "sm";

export type IconButtonProps = Omit<ComponentPropsWithRef<"button">, "children" | "aria-label"> & {
  /** Accessible name, written to `aria-label`; also the hover hint. Name the action and its object ("Close upload window"). */
  label: string;
  /** Icon element, rendered `aria-hidden`; the stylesheet sizes its svg to 16 (14 for `sm`). */
  icon: ReactNode;
  /** `danger` turns the icon red on hover; `approve` is the primary fill. */
  tone?: IconButtonTone;
  /** `md` follows `--control-h-md` (24/28/32 by density, 44 on coarse pointers); `sm` stays 24 with a 44 hit area on coarse pointers. */
  size?: IconButtonSize;
  /** Filled rest background (bottom-sheet close). */
  filled?: boolean;
  /** Toggle state, written to `aria-pressed`. */
  pressed?: boolean;
  /** Open state of a menu or popover this button controls, written to `aria-expanded`. */
  expanded?: boolean;
  /**
   * Busy: writes `aria-busy` and shows a spinner in place of the icon; the button stays focusable.
   * Like `Button`, the caller skips its action while busy.
   */
  loading?: boolean;
  /** Write the label as the native hover hint (`title`) until the shared Tooltip exists. */
  tooltip?: boolean;
};

/**
 * Square icon-only button (controls standard canvas, 操作 · 图标按钮; audit controls-actions-forms.md §2).
 * Always named; use a text Button for primary or unclear actions and ButtonLink for navigation.
 */
export function IconButton({
  label,
  icon,
  tone = "neutral",
  size = "md",
  filled = false,
  pressed,
  expanded,
  loading = false,
  tooltip = true,
  className,
  type = "button",
  title,
  ...props
}: IconButtonProps) {
  const classes = [
    "ui-icon-btn",
    size === "sm" ? "ui-icon-btn--sm" : null,
    tone === "neutral" ? null : `ui-icon-btn--${tone}`,
    filled ? "ui-icon-btn--filled" : null,
    className,
  ].filter(Boolean).join(" ");
  return (
    <button
      {...props}
      type={type}
      className={classes}
      aria-label={label}
      aria-pressed={pressed ?? props["aria-pressed"]}
      aria-expanded={expanded ?? props["aria-expanded"]}
      aria-busy={loading ? true : props["aria-busy"]}
      title={title ?? (tooltip ? label : undefined)}
    >
      {loading ? <span className="ui-icon-btn__spinner" aria-hidden /> : hideFromAccessibility(icon)}
    </button>
  );
}

function hideFromAccessibility(icon: ReactNode): ReactNode {
  if (!isValidElement(icon)) return icon;
  return cloneElement(icon as ReactElement<{ "aria-hidden"?: boolean | "true" | "false" }>, { "aria-hidden": true });
}
