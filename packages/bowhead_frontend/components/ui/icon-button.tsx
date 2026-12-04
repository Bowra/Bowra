import { cloneElement, isValidElement, type ComponentPropsWithRef, type ReactElement, type ReactNode } from "react";

import { AppLink, type AppLinkProps } from "@/components/ui/button-link";
import { Tooltip } from "@/components/ui/tooltip";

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
  /**
   * Show the shared Tooltip on hover and keyboard focus (default). Its text is `title` when given (a name plus a
   * shortcut, linked as a description), otherwise the label. No native `title` is written, so there is never a second
   * hint. It stays hidden while the button's menu or popover is open.
   */
  tooltip?: boolean;
};

function iconButtonClassName({ size, tone, filled }: { size: IconButtonSize; tone: IconButtonTone; filled: boolean }, className?: string) {
  return [
    "ui-icon-btn",
    size === "sm" ? "ui-icon-btn--sm" : null,
    tone === "neutral" ? null : `ui-icon-btn--${tone}`,
    filled ? "ui-icon-btn--filled" : null,
    className,
  ].filter(Boolean).join(" ");
}

/**
 * Square icon-only button (controls standard canvas, 操作 · 图标按钮; audit controls-actions-forms.md §2).
 * Always named; use a text Button for primary or unclear actions, and IconButtonLink or ButtonLink for navigation.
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
  const classes = iconButtonClassName({ size, tone, filled }, className);
  const open = expanded ?? props["aria-expanded"];
  const button = (
    <button
      {...props}
      type={type}
      className={classes}
      aria-label={label}
      aria-pressed={pressed ?? props["aria-pressed"]}
      aria-expanded={open}
      aria-busy={loading ? true : props["aria-busy"]}
    >
      {loading ? <span className="ui-icon-btn__spinner" aria-hidden /> : hideFromAccessibility(icon)}
    </button>
  );
  if (!tooltip) return title ? cloneElement(button, { title }) : button;
  const hint = title ?? label;
  return (
    <Tooltip content={hint} describe={hint !== label} disabled={open === true || open === "true"}>
      {button}
    </Tooltip>
  );
}

export type IconButtonLinkProps = Omit<AppLinkProps, "children" | "aria-label"> &
  Pick<IconButtonProps, "label" | "icon" | "tone" | "size" | "filled" | "tooltip">;

/**
 * IconButton's look, name, tooltip, tone and size as a real link to an app route (a back arrow beside a page title).
 * It is an `AppLink`: the `href` carries the public-entry prefix and trailing slash, a plain click navigates in the app
 * (`navigation="document"` loads the page), and modified or middle clicks open a new tab through the browser. A
 * caller's `onClick` runs first, and `preventDefault()` there cancels the navigation. For an outside page or a file,
 * use ButtonLink, which marks new tabs and downloads.
 */
export function IconButtonLink({
  label,
  icon,
  tone = "neutral",
  size = "md",
  filled = false,
  tooltip = true,
  className,
  title,
  ...props
}: IconButtonLinkProps) {
  const link = (
    <AppLink {...props} className={iconButtonClassName({ size, tone, filled }, className)} aria-label={label}>
      {hideFromAccessibility(icon)}
    </AppLink>
  );
  if (!tooltip) return title ? cloneElement(link, { title }) : link;
  const hint = title ?? label;
  return (
    <Tooltip content={hint} describe={hint !== label}>
      {link}
    </Tooltip>
  );
}

function hideFromAccessibility(icon: ReactNode): ReactNode {
  if (!isValidElement(icon)) return icon;
  return cloneElement(icon as ReactElement<{ "aria-hidden"?: boolean | "true" | "false" }>, { "aria-hidden": true });
}
