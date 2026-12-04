"use client";

import { useId, useState, type ReactNode } from "react";
import {
  autoUpdate,
  flip,
  FloatingFocusManager,
  FloatingPortal,
  offset,
  shift,
  size,
  useClick,
  useDismiss,
  useFloating,
  useInteractions,
  useRole,
  type Middleware,
  type Placement,
} from "@floating-ui/react";

import { Dialog } from "@/components/ui/dialog";
import { useNarrowViewport } from "@/components/ui/sheet";

/**
 * Placement shared by the popovers (Popover, HelpPopover): offset, then flip and shift inside `padding`, then cap the
 * height at what is left on screen (at least `minHeight`), so the surface scrolls instead of leaving the viewport.
 */
export function popoverMiddleware({ gap = 8, padding = 12, minHeight = 0 }: { gap?: number; padding?: number; minHeight?: number } = {}): Middleware[] {
  return [
    offset(gap),
    flip({ padding }),
    shift({ padding }),
    size({
      padding,
      apply({ availableHeight, elements }) {
        elements.floating.style.maxHeight = `${Math.max(minHeight, availableHeight)}px`;
      },
    }),
  ];
}

export interface UsePopoverOptions {
  placement?: Placement;
  /**
   * Below 640: `sheet` presents the same content as a bottom sheet (rich content: settings, lists, actions), `popover`
   * keeps the floating surface (a short note). Menus follow the same rule (menu.tsx, decided tradeoff 8).
   */
  narrow?: "sheet" | "popover";
  /** Controlled state; leave out to let the popover keep its own. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * A click-opened, non-modal popover (controls standard 浮层 · 气泡): Esc or a press outside closes it, Tab moves into
 * it and focus returns to the trigger. The trigger gets `aria-haspopup="dialog"`, `aria-expanded` and `aria-controls`.
 * Spread `getReferenceProps()` and `ref={refs.setReference}` on the trigger and render a `PopoverSurface`.
 */
export function usePopover({ placement = "bottom-start", narrow = "sheet", open: controlled, onOpenChange }: UsePopoverOptions = {}) {
  const [own, setOwn] = useState(false);
  const open = controlled ?? own;
  const setOpen = (next: boolean) => {
    if (controlled === undefined) setOwn(next);
    onOpenChange?.(next);
  };
  const isNarrow = useNarrowViewport(narrow === "sheet");
  const presentation: "popover" | "sheet" = narrow === "sheet" && isNarrow ? "sheet" : "popover";
  const floating = useFloating({
    open: open && presentation === "popover",
    onOpenChange: setOpen,
    placement,
    strategy: "fixed",
    whileElementsMounted: autoUpdate,
    middleware: popoverMiddleware({ minHeight: 160 }),
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([
    useClick(floating.context),
    useDismiss(floating.context),
    useRole(floating.context, { role: "dialog" }),
  ]);
  return {
    open,
    setOpen,
    presentation,
    refs: floating.refs,
    floatingStyles: floating.floatingStyles,
    context: floating.context,
    // aria-expanded follows the popover itself, also while it is shown as a sheet (the floating part is closed then).
    getReferenceProps: (userProps?: Record<string, unknown>) => ({
      ...getReferenceProps(userProps),
      "aria-haspopup": "dialog" as const,
      "aria-expanded": open,
    }),
    getFloatingProps,
  };
}

export type PopoverState = ReturnType<typeof usePopover>;

/**
 * The surface for `usePopover`: a material card on the menu layer (radius 12, overlay shadow) with a heading that names
 * it, or the shared bottom sheet below 640 when the popover asked for one. Keep it to reading and a few actions; a
 * long form is a Dialog.
 */
export function PopoverSurface({
  popover,
  title,
  icon,
  className,
  children,
}: {
  popover: PopoverState;
  /** Names the surface (its heading, and the sheet title). */
  title: ReactNode;
  /** Small icon before the heading on the floating surface. */
  icon?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const titleId = useId();
  if (!popover.open) return null;
  if (popover.presentation === "sheet") {
    return (
      <Dialog title={title} presentation="sheet" onClose={() => popover.setOpen(false)}>
        {children}
      </Dialog>
    );
  }
  return (
    <FloatingPortal>
      <FloatingFocusManager context={popover.context} modal={false} initialFocus={-1}>
        <div
          ref={popover.refs.setFloating}
          className={["ui-popover", className].filter(Boolean).join(" ")}
          style={popover.floatingStyles}
          aria-labelledby={titleId}
          {...popover.getFloatingProps()}
        >
          <h2 id={titleId} className="ui-popover__title">
            {icon}
            {title}
          </h2>
          {children}
        </div>
      </FloatingFocusManager>
    </FloatingPortal>
  );
}
