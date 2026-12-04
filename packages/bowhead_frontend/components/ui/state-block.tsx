"use client";

import type { ReactNode } from "react";

import { AlertCircle, CircleCheck, Inbox, Lock, Search } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ButtonLink, type LinkNavigation } from "@/components/ui/button-link";

export type EmptyStateKind = "empty" | "no-match" | "error" | "forbidden" | "loading" | "success";
/**
 * - `page`: replaces a page's content area, a hairline card.
 * - `plain`: the same without a card, inside a frame that already has one (canvas object bodies).
 * - `list`: inside a table or list frame, with a 20 icon and no circle.
 * - `inline`: one 12px line in a section card, with at most one small action after it. It has no margin or padding of
 *   its own, so one page class places it.
 */
export type EmptyStateLayout = "page" | "plain" | "list" | "inline";

export interface EmptyStateAction {
  label: ReactNode;
  /**
   * A next step that is a place (another page, the marketplace): rendered as a real link (ButtonLink, same variant and
   * size), so middle-click and copy-address work. Leave it out for an action on this page.
   */
  href?: string;
  /** With `href`: `document` for a full page load (see ButtonLink). */
  navigation?: LinkNavigation;
  /** The action; with `href` it runs on a plain click before the navigation. */
  onClick?: () => void;
  disabled?: boolean;
  /** Running: the button keeps focus, shows a spinner and ignores clicks. */
  busy?: boolean;
}

export interface EmptyStateProps {
  /** Sets the default icon and its tint. `forbidden` is neutral, not an error. */
  kind?: EmptyStateKind;
  layout?: EmptyStateLayout;
  /** Defaults per kind; `null` removes it. */
  icon?: ReactNode | null;
  title: ReactNode;
  /** One sentence: why it is empty and what to do; for `forbidden`, who can help. */
  body?: ReactNode;
  /** At most one next step. `inline` draws it as a small secondary button after the line. */
  primaryAction?: EmptyStateAction;
  /** Before the primary action. Keep to one; two only where each is a separate recovery path. Not drawn by `inline`. */
  secondaryActions?: EmptyStateAction[];
  /** Who can grant access, or the diagnostics copy button. Outside the live region. */
  aside?: ReactNode;
  /**
   * `polite` (default) or `assertive` (default for errors) when the area became empty or failed after an action;
   * `off` when it is empty on arrival, and for replays.
   */
  announce?: "polite" | "assertive" | "off";
  className?: string;
  /** On the root element. */
  "data-testid"?: string;
}

/**
 * Replaces a whole content area that has nothing to show (controls standard 反馈 · 空状态): first use, no match, no
 * permission, failed to load, or waiting on the server. The page title and header stay. A condition above content that
 * is still there is a `Banner`; one failed action is an `ErrorNotice`; known-shape loading is `LoadingSkeleton`.
 */
export function EmptyState({
  kind = "empty",
  layout = "page",
  icon,
  title,
  body,
  primaryAction,
  secondaryActions,
  aside,
  announce,
  className,
  "data-testid": testId,
}: EmptyStateProps) {
  const mode = announce ?? (kind === "error" ? "assertive" : "polite");
  const role = mode === "assertive" ? "alert" : mode === "polite" ? "status" : undefined;
  const classes = ["ui-state", `ui-state--${layout}`, className].filter(Boolean).join(" ");

  if (layout === "inline") {
    const line = (
      <>
        {title}
        {body ? <> {body}</> : null}
      </>
    );
    // With an action, only the line is the live region, so the action's label is not read with it.
    return (
      <div className={classes} data-kind={kind} role={primaryAction ? undefined : role} data-testid={testId}>
        {primaryAction ? (
          <>
            <span className="ui-state__line" role={role}>{line}</span>
            <StateAction action={primaryAction} size="sm" variant="secondary" />
          </>
        ) : (
          line
        )}
      </div>
    );
  }

  const glyph = icon === null ? null : (icon ?? defaultIcon(kind));
  const secondary = secondaryActions ?? [];
  return (
    <div className={classes} data-kind={kind} data-testid={testId}>
      {glyph ? (
        <span className="ui-state__icon" aria-hidden="true">
          {glyph}
        </span>
      ) : null}
      <div className="ui-state__copy" role={role}>
        {layout === "page" ? <h2 className="ui-state__title">{title}</h2> : <strong className="ui-state__title">{title}</strong>}
        {body ? <div className="ui-state__body">{body}</div> : null}
      </div>
      {secondary.length || primaryAction ? (
        <div className="ui-state__actions">
          {secondary.map((action, index) => (
            <StateAction key={index} action={action} variant="secondary" size={layout === "list" ? "sm" : "md"} />
          ))}
          {primaryAction ? <StateAction action={primaryAction} variant="primary" size={layout === "list" ? "sm" : "md"} /> : null}
        </div>
      ) : null}
      {aside ? <div className="ui-state__aside">{aside}</div> : null}
    </div>
  );
}

function defaultIcon(kind: EmptyStateKind): ReactNode {
  if (kind === "no-match") return <Search />;
  if (kind === "error") return <AlertCircle />;
  if (kind === "forbidden") return <Lock />;
  if (kind === "success") return <CircleCheck />;
  if (kind === "loading") return <span className="ui-state__spinner" />;
  return <Inbox />;
}

/** aria-disabled rather than disabled, so a busy or blocked action keeps focus (a status check does not drop it). */
function StateAction({ action, variant, size }: {
  action: EmptyStateAction;
  variant: "primary" | "secondary";
  size: "sm" | "md";
}) {
  const blocked = Boolean(action.disabled || action.busy);
  if (action.href !== undefined) {
    return (
      <ButtonLink
        href={action.href}
        navigation={action.navigation}
        variant={variant}
        size={size}
        disabled={blocked}
        aria-busy={action.busy || undefined}
        onClick={action.onClick}
      >
        {action.label}
      </ButtonLink>
    );
  }
  return (
    <Button
      variant={variant}
      size={size}
      aria-disabled={blocked || undefined}
      loading={action.busy}
      onClick={() => {
        if (!blocked) action.onClick?.();
      }}
    >
      {action.label}
    </Button>
  );
}

export type StateBlockAction = EmptyStateAction;

/**
 * Canvas object bodies' state (C10): the `EmptyState` look without a card, keeping the canvas props.
 * `tone` maps to the kind: neutral to empty, progress to loading. `note` becomes the aside.
 */
export function StateBlock({
  tone = "neutral",
  icon,
  title,
  body,
  primaryAction,
  secondaryActions,
  note,
}: {
  tone?: "neutral" | "error" | "progress" | "success";
  icon?: ReactNode;
  title: ReactNode;
  body?: ReactNode;
  primaryAction?: StateBlockAction;
  secondaryActions?: StateBlockAction[];
  note?: ReactNode;
}) {
  const kind: EmptyStateKind = tone === "error" ? "error" : tone === "progress" ? "loading" : tone === "success" ? "success" : "empty";
  return (
    <EmptyState
      kind={kind}
      layout="plain"
      icon={icon}
      title={title}
      body={body}
      primaryAction={primaryAction}
      secondaryActions={secondaryActions}
      aside={note}
    />
  );
}
