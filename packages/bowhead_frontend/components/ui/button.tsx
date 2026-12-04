import type { ComponentPropsWithRef, ReactElement, SVGProps } from "react";
import type { LucideIcon } from "lucide-react";

import { LucideGlyph } from "@/components/icon-refresh";

/**
 * What `icon` / `iconEnd` take on Button and ButtonLink: a lucide icon, or an interface icon exported from
 * `@/components/icons` (a component that takes a size and SVG props).
 */
export type ButtonIcon = LucideIcon | ((props: SVGProps<SVGSVGElement> & { size?: number }) => ReactElement);

/**
 * A button's 14px glyph, hidden from the name. Lucide icons are forwardRef objects and go through `LucideGlyph`;
 * `@/components/icons` exports are plain function components that already draw a Lucide glyph, so they get the same box.
 */
export function ButtonGlyph({ icon: Icon }: { icon: ButtonIcon }) {
  if (typeof Icon === "function") return <Icon width={14} height={14} aria-hidden="true" />;
  return <LucideGlyph icon={Icon} size={14} aria-hidden="true" />;
}

/**
 * `plain`: transparent, secondary-text color (text buttons such as Dismiss / Undo, Canvas Objects Spec).
 * `accent`: the secondary fill with accent text, for the one emphasized action in a toolbar of secondary buttons (the
 * result toolbar's edit, reference or download); the others in that toolbar stay `secondary`.
 */
export type ButtonVariant = "primary" | "secondary" | "accent" | "danger" | "ghost" | "plain";
export type ButtonSize = "sm" | "md" | "lg";

/**
 * Generic button. Appearance uses the `settings-button` class family; styles/ui-refresh.css renders the component design spec.
 *
 * - `lg`: same as `md` under legacy appearance (also carries `settings-button--md`); 32px high under the new appearance.
 * - `loading`: writes `aria-busy`; the new appearance shows a spinner before the text. The button remains focusable,
 *   with disabling determined by the caller's `disabled`.
 * - `icon` / `iconEnd`: 14px glyphs before / after the text, drawn like `ButtonLink`'s: a lucide icon or an export of
 *   `@/components/icons`.
 * - `ref` reaches the `<button>` (React 19 passes it as a prop), so a Button can be a floating trigger
 *   (`ref={menu.refs.setReference}`).
 * - `wrap`: the label is a sentence (an example prompt to pick, a case name in a table cell). It wraps inside the
 *   button's box and reads from the start, instead of keeping one line and running past its container.
 */
/** Class list shared by `Button` and `ButtonLink`, so both draw the same variants and sizes. */
export function buttonClassName(
  { variant = "secondary", size = "md", wrap = false }: { variant?: ButtonVariant; size?: ButtonSize; wrap?: boolean },
  className?: string,
): string {
  return [
    "settings-button",
    `settings-button--${variant}`,
    size === "lg" ? "settings-button--md settings-button--lg" : `settings-button--${size}`,
    wrap ? "settings-button--wrap" : null,
    className,
  ].filter(Boolean).join(" ");
}

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  icon,
  iconEnd,
  wrap = false,
  className,
  type = "button",
  style,
  children,
  ...props
}: ComponentPropsWithRef<"button"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  /** 14px icon before the text (Retry's refresh arrow, a create action's plus). */
  icon?: ButtonIcon;
  /** 14px icon after the text (a chevron). */
  iconEnd?: ButtonIcon;
  /** A sentence-long label that wraps and reads from the start (example prompts, long names). */
  wrap?: boolean;
}) {
  return (
    <button
      {...props}
      type={type}
      aria-busy={loading ? true : props["aria-busy"]}
      className={buttonClassName({ variant, size, wrap }, className)}
      style={style}
    >
      {icon ? <ButtonGlyph icon={icon} /> : null}
      {children}
      {iconEnd ? <ButtonGlyph icon={iconEnd} /> : null}
    </button>
  );
}
