"use client";

import { useId, useRef, type ReactNode, type RefObject } from "react";
import { useTranslations } from "next-intl";

import { AlertCircle, AlertTriangle, CircleCheck, Info, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { ProgressBar } from "@/components/ui/progress";

export type BannerTone = "neutral" | "info" | "success" | "warning" | "error";

export interface BannerProps {
  /** `info` and `neutral` are both neutral surfaces; `info` adds an info icon. */
  tone?: BannerTone;
  /** Defaults per tone (neutral has none); `null` removes it. */
  icon?: ReactNode | null;
  /** One sentence naming the condition; also names the region. */
  title?: ReactNode;
  /** The message: what is going on, what it affects and what to do. Only this is announced. */
  children: ReactNode;
  /** Up to two actions (retry, a link, cancel), outside the announced message. */
  actions?: ReactNode;
  /** Shows a close button; leave it out for errors that block work: they go away when the condition is solved. */
  onDismiss?: () => void;
  dismissLabel?: string;
  /**
   * `icon` (default): a ✕ at the end. `text`: a small plain text button (知道了) placed with the actions, for a strip
   * whose dismissal reads as acknowledging a guide. Either way, focus moves to what follows the banner when it closes.
   */
  dismissAppearance?: "icon" | "text";
  /**
   * `polite` (default) or `assertive` (default for errors) for a condition that appears after the page opened; `off`
   * for one that is there when the page opens (read-only, return to setup), so screen readers read it in order.
   */
  announce?: "polite" | "assertive" | "off";
  /**
   * `page`: full content column, 16 below. `inline`: inside a dialog or above a section card, 12px text. `strip`: a
   * full-width condition directly under a toolbar or top bar (an editor's notice line): no radius, no side margin, a
   * bottom hairline, 12px text in a 36-high row whose actions stay in the row on phones.
   */
  layout?: "page" | "inline" | "strip";
  /**
   * A 2px bar along the bottom edge (percent 0–100, or `"indeterminate"` while the total is unknown). It is decorative:
   * write the numbers in the message, which is announced only when it changes from start to failure or completion.
   */
  progress?: number | "indeterminate";
  className?: string;
  id?: string;
  /** `data-*` attributes (a test id, a state hook) go on the root. */
  [data: `data-${string}`]: string | number | boolean | undefined;
}

/**
 * The condition a page or section is in (controls standard 反馈 · 提示条): read-only, authorization about to expire,
 * files not indexed yet, part of the page not loaded. It stays while the condition lasts. A toast confirms a finished
 * action, ErrorNotice explains one failed action, and EmptyState replaces content that is missing.
 */
export function Banner({
  tone = "neutral",
  icon,
  title,
  children,
  actions,
  onDismiss,
  dismissLabel,
  dismissAppearance = "icon",
  announce,
  layout = "page",
  progress,
  className,
  id,
  ...data
}: BannerProps) {
  const titleId = useId();
  const rootRef = useRef<HTMLElement>(null);
  const mode = announce ?? (tone === "error" ? "assertive" : "polite");
  const glyph = icon === null ? null : (icon ?? defaultIcon(tone));
  return (
    <section
      {...data}
      ref={rootRef}
      id={id}
      className={["ui-banner", `ui-banner--${layout}`, className].filter(Boolean).join(" ")}
      data-tone={tone}
      data-progress={progress === undefined ? undefined : ""}
      aria-labelledby={title ? titleId : undefined}
    >
      {glyph ? (
        <span className="ui-banner__icon" aria-hidden="true">
          {glyph}
        </span>
      ) : null}
      <div className="ui-banner__copy">
        {title ? (
          <strong id={titleId} className="ui-banner__title">
            {title}
          </strong>
        ) : null}
        <div className="ui-banner__message" role={mode === "assertive" ? "alert" : mode === "polite" ? "status" : undefined}>
          {children}
        </div>
      </div>
      {dismissAppearance === "text" && onDismiss ? (
        <div className="ui-banner__actions">
          {actions}
          <BannerDismiss rootRef={rootRef} label={dismissLabel} onDismiss={onDismiss} appearance="text" />
        </div>
      ) : (
        <>
          {actions ? <div className="ui-banner__actions">{actions}</div> : null}
          {onDismiss ? <BannerDismiss rootRef={rootRef} label={dismissLabel} onDismiss={onDismiss} appearance="icon" /> : null}
        </>
      )}
      {progress === undefined ? null : (
        <ProgressBar decorative placement="edge" size={2} value={progress === "indeterminate" ? undefined : progress} />
      )}
    </section>
  );
}

function defaultIcon(tone: BannerTone): ReactNode {
  if (tone === "info") return <Info />;
  if (tone === "success") return <CircleCheck />;
  if (tone === "warning") return <AlertTriangle />;
  if (tone === "error") return <AlertCircle />;
  return null;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The first focusable element after `root` in document order, so focus does not fall to the page top on dismiss. */
function nextFocusable(root: HTMLElement): HTMLElement | null {
  for (const element of Array.from(document.querySelectorAll<HTMLElement>(FOCUSABLE))) {
    if (root.contains(element)) continue;
    if (root.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) return element;
  }
  return null;
}

/** Mounted only with `onDismiss`, so a banner without one does not need the intl provider. */
function BannerDismiss({
  rootRef,
  label,
  onDismiss,
  appearance,
}: {
  rootRef: RefObject<HTMLElement | null>;
  label?: string;
  onDismiss: () => void;
  appearance: "icon" | "text";
}) {
  const t = useTranslations("common");
  const name = label ?? t("dismiss_notice");
  const dismiss = () => {
    const root = rootRef.current;
    const hadFocus = root ? root.contains(document.activeElement) : false;
    const next = root && hadFocus ? nextFocusable(root) : null;
    onDismiss();
    if (next) window.requestAnimationFrame(() => next.focus());
  };
  if (appearance === "text") {
    return (
      <Button size="sm" variant="plain" onClick={dismiss}>
        {name}
      </Button>
    );
  }
  return <IconButton className="ui-banner__dismiss" label={name} icon={<X />} onClick={dismiss} />;
}
