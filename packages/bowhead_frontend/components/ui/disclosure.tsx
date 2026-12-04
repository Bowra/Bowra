"use client";

import { useId, useState, type ReactNode } from "react";

import { ChevronRight } from "@/components/icons";

/** The leading 14px chevron of every disclosure: right when closed, turned down when open (never ▶ characters). */
export function DisclosureChevron({ open }: { open?: boolean }) {
  return (
    <span className="ui-disclosure__chevron" data-open={open === undefined ? undefined : String(open)} aria-hidden="true">
      <ChevronRight size={14} />
    </span>
  );
}

export interface DisclosureProps {
  /** The trigger text; a chevron is added in front of it. */
  summary: ReactNode;
  /** A 14px glyph between the chevron and the summary (History before a version list); decorative. */
  icon?: ReactNode;
  /** Current value, count or Badge next to the summary; read as part of its name. */
  meta?: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Disclosures sharing a name open one at a time. */
  name?: string;
  /**
   * `text`: a small inline trigger (technical details, raw content). `row`: a full-width 28-high row with a hover fill
   * (settings sections). `card`: a hairline card whose header is the trigger.
   */
  appearance?: "text" | "row" | "card";
  className?: string;
  /** On the root `details`. */
  "data-testid"?: string;
  children: ReactNode;
}

/**
 * Content shown on request (controls standard 页面结构 · 折叠区), on a native `details`: Enter and Space toggle it, closed
 * content leaves the tab order, and find-in-page can open it. When the trigger must be a heading, a table row or sit
 * apart from its content, use `useDisclosure` instead.
 */
export function Disclosure({
  summary,
  icon,
  meta,
  open,
  defaultOpen = false,
  onOpenChange,
  name,
  appearance = "text",
  className,
  "data-testid": testId,
  children,
}: DisclosureProps) {
  const [own, setOwn] = useState(defaultOpen);
  const isOpen = open ?? own;
  return (
    <details
      className={["ui-disclosure", `ui-disclosure--${appearance}`, className].filter(Boolean).join(" ")}
      open={isOpen}
      name={name}
      data-testid={testId}
      onToggle={(event) => {
        const next = (event.currentTarget as HTMLDetailsElement).open;
        if (next === isOpen) return;
        if (open === undefined) setOwn(next);
        onOpenChange?.(next);
      }}
    >
      <summary className="ui-disclosure__summary">
        <DisclosureChevron />
        {icon ? (
          <span className="ui-disclosure__icon" aria-hidden="true">
            {icon}
          </span>
        ) : null}
        <span className="ui-disclosure__label">{summary}</span>
        {meta ? <span className="ui-disclosure__meta">{meta}</span> : null}
      </summary>
      <div className="ui-disclosure__panel">{children}</div>
    </details>
  );
}

/**
 * A disclosure whose trigger the page draws itself: `<hN><button {...triggerProps}><DisclosureChevron open={open} />…`
 * and `<div {...panelProps}>`. The panel is `hidden` while closed, so find-in-page does not reach it. It also carries
 * `data-ui-disclosure-panel`, which keeps a closed panel hidden even when a page class sets its `display`.
 */
export function useDisclosure({
  defaultOpen = false,
  open,
  onOpenChange,
}: { defaultOpen?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void } = {}) {
  const [own, setOwn] = useState(defaultOpen);
  const panelId = useId();
  const isOpen = open ?? own;
  const setOpen = (next: boolean) => {
    if (open === undefined) setOwn(next);
    onOpenChange?.(next);
  };
  return {
    open: isOpen,
    setOpen,
    toggle: () => setOpen(!isOpen),
    triggerProps: {
      type: "button" as const,
      "aria-expanded": isOpen,
      "aria-controls": panelId,
      onClick: () => setOpen(!isOpen),
    },
    panelProps: { id: panelId, hidden: !isOpen, "data-ui-disclosure-panel": "" },
  };
}
