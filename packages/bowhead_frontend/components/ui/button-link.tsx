"use client";

import type { ComponentPropsWithRef, ReactNode } from "react";
import { useTranslations } from "next-intl";

import { ButtonGlyph, buttonClassName, type ButtonIcon, type ButtonVariant } from "@/components/ui/button";
import { appPath } from "@/lib/base-path";
import { shouldHandleAppLinkClick } from "@/lib/navigation-click";
import { appDocumentHref } from "@/lib/app-href";
import { useAppRouter } from "@/lib/use-app-router";

/** `app`: client navigation through the leave guards. `document`: full page load (crossing the public/app roots). */
export type LinkNavigation = "app" | "document";
export type ButtonLinkSize = "sm" | "md";

/** An internal route starts with one `/`; anything else (`https:`, `mailto:`, `//host`) is outside the app. */
export function isInternalHref(href: string): boolean {
  return href.startsWith("/") && !href.startsWith("//");
}

export type AppLinkProps = Omit<ComponentPropsWithRef<"a">, "href"> & {
  /** Internal, unprefixed route (`/team/settings/models/`) or an absolute URL. */
  href: string;
  navigation?: LinkNavigation;
  /** Replace the history entry instead of pushing one. */
  replace?: boolean;
};

/**
 * Unstyled link for app routes (controls standard 操作 · 链接按钮; CLAUDE.md prefix rules).
 *
 * The `href` carries the runtime public-entry prefix and the canonical trailing slash, so copying the link or opening
 * it in a new tab works. A plain primary click navigates in the app through `useAppRouter()` (leave guards run).
 * Modified and middle clicks stay with the browser. A caller's `onClick` runs first; `preventDefault()` there cancels
 * the navigation. Use it for text and row links; use `ButtonLink` for links drawn as buttons.
 */
export function AppLink({ href, navigation = "app", replace = false, onClick, ...props }: AppLinkProps) {
  const router = useAppRouter();
  const internal = isInternalHref(href);
  return (
    <a
      {...props}
      href={internal ? appDocumentHref(href) : href}
      onClick={(event) => {
        onClick?.(event);
        if (!internal || navigation === "document") return;
        if (event.defaultPrevented || !shouldHandleAppLinkClick(event)) return;
        event.preventDefault();
        if (replace) router.replace(href);
        else router.push(href);
      }}
    />
  );
}

export type ButtonLinkProps = Omit<AppLinkProps, "children"> & {
  children: ReactNode;
  /** Same variants as `Button`; `danger` is not for links. */
  variant?: Exclude<ButtonVariant, "danger">;
  size?: ButtonLinkSize;
  /** 14px icon before the text: a lucide icon or an export of `@/components/icons`. */
  icon?: ButtonIcon;
  /** 14px icon after the text (an external-link arrow, a chevron). */
  iconEnd?: ButtonIcon;
  /** A sentence-long label that wraps and reads from the start, as on `Button`. */
  wrap?: boolean;
  /** Opens in a new tab without the app router. Defaults to true for anything that is not an internal route. */
  external?: boolean;
  /** Plain download link (`<a download>`), no router. A string names the file. */
  download?: boolean | string;
  /**
   * No `href`: `<a role="link" aria-disabled="true">` that stays focusable so its reason (`aria-describedby`) can be
   * read. Clicks do nothing.
   */
  disabled?: boolean;
};

/**
 * A link drawn as a button: going to another page, opening an outside page or downloading a file. It looks like
 * `Button` and behaves like a link (new tab, copy address, the browser's status bar). An action on the current page is
 * a `Button`.
 */
export function ButtonLink({
  href,
  variant = "secondary",
  size = "md",
  icon,
  iconEnd,
  wrap = false,
  external,
  download,
  disabled = false,
  navigation,
  replace,
  className,
  children,
  target,
  rel,
  onClick,
  ...props
}: ButtonLinkProps) {
  const internal = isInternalHref(href);
  const opensOutside = external ?? !internal;
  const isDownload = download !== undefined && download !== false;
  const classes = buttonClassName({ variant, size, wrap }, className);
  const content = (
    <>
      {icon ? <ButtonGlyph icon={icon} /> : null}
      {children}
      {iconEnd ? <ButtonGlyph icon={iconEnd} /> : null}
      {opensOutside && !disabled && !isDownload ? <OpensInNewTab /> : null}
    </>
  );
  if (disabled) {
    return (
      <a
        {...props}
        role="link"
        aria-disabled="true"
        tabIndex={0}
        className={classes}
        onClick={(event) => event.preventDefault()}
      >
        {content}
      </a>
    );
  }
  if (isDownload || opensOutside) {
    return (
      <a
        {...props}
        // No trailing-slash canonicalization here: these are files and outside pages, not app routes.
        href={internal ? appPath(href) : href}
        download={!isDownload ? undefined : download === true ? "" : download}
        target={opensOutside && !isDownload ? "_blank" : target}
        rel={opensOutside && !isDownload ? "noopener noreferrer" : rel}
        className={classes}
        onClick={onClick}
      >
        {content}
      </a>
    );
  }
  return (
    <AppLink {...props} href={href} navigation={navigation} replace={replace} target={target} rel={rel} className={classes} onClick={onClick}>
      {content}
    </AppLink>
  );
}

/** Only mounted for outside links, so internal ButtonLinks do not need the intl provider. */
function OpensInNewTab() {
  const t = useTranslations("common");
  return <span className="sr-only">{t("opens_new_tab")}</span>;
}
