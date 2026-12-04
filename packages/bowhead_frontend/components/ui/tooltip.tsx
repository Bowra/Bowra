"use client";

import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useState,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import {
  autoUpdate,
  flip,
  FloatingPortal,
  offset,
  shift,
  useDismiss,
  useFloating,
  useFocus,
  useHover,
  useInteractions,
  useMergeRefs,
  type Placement,
} from "@floating-ui/react";

/** Tooltips appear only where the pointer can hover; touch screens never show them. */
const HOVER_QUERY = "(hover: hover) and (pointer: fine)";

/**
 * False until the pointer is known to hover: on the server, on touch screens, and where `matchMedia` is missing (jsdom),
 * so a first render and a touch device never get a tooltip.
 */
function useCanHover(): boolean {
  const [canHover, setCanHover] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(HOVER_QUERY);
    const update = () => setCanHover(query.matches);
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);
  return canHover;
}

export interface TooltipProps {
  /** The name of the action, with an optional shortcut: 「发送 · Enter」「收起侧栏」. Never interactive content. */
  content: ReactNode;
  /** One focusable element that already has its own accessible name (aria-label or text). */
  children: ReactElement;
  placement?: Placement;
  /** Hover delay in milliseconds; keyboard focus shows it right away. */
  delay?: { open?: number; close?: number };
  /**
   * Link the tooltip as a description (`aria-describedby`) only when it adds something the name does not have, such
   * as a shortcut. A tooltip that repeats the name is not linked, so screen readers do not read it twice.
   */
  describe?: boolean;
  /** Suppress it, for example while the button's own menu is open. */
  disabled?: boolean;
}

/**
 * Hover and keyboard-focus hint for an icon-only control (controls standard 浮层 · 工具提示). Esc closes it; touch
 * never shows it, so it is never the only way to learn what a control does. Explanations belong in a HelpPopover, and
 * interactive content in a Popover. Truncated text keeps a native `title` instead (decision on the 决定 page).
 */
export function Tooltip({
  content,
  children,
  placement = "top",
  delay = { open: 500, close: 0 },
  describe = false,
  disabled = false,
}: TooltipProps) {
  const [open, setOpen] = useState(false);
  const canHover = useCanHover();
  const id = useId();
  const active = canHover && !disabled;
  const shown = open && active;
  const { refs, floatingStyles, context } = useFloating({
    open: shown,
    onOpenChange: setOpen,
    placement,
    strategy: "fixed",
    whileElementsMounted: autoUpdate,
    middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })],
  });
  const hover = useHover(context, { enabled: active, mouseOnly: true, delay: { open: delay.open ?? 500, close: delay.close ?? 0 } });
  const focus = useFocus(context, { enabled: active, visibleOnly: true });
  const dismiss = useDismiss(context, { enabled: active });
  const { getReferenceProps, getFloatingProps } = useInteractions([hover, focus, dismiss]);

  const child = isValidElement(children) ? (children as ReactElement<Record<string, unknown> & { ref?: Ref<Element> }>) : null;
  const ref = useMergeRefs([refs.setReference, child?.props.ref ?? null]);
  if (!child) return children;

  const trigger = cloneElement(
    child,
    getReferenceProps({
      ...child.props,
      ref,
      "aria-describedby": describe && shown
        ? [child.props["aria-describedby"], id].filter(Boolean).join(" ")
        : child.props["aria-describedby"],
    } as Record<string, unknown>),
  );
  return (
    <>
      {trigger}
      {shown ? (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            id={id}
            role="tooltip"
            className="ui-tooltip"
            style={floatingStyles}
            {...getFloatingProps()}
          >
            {content}
          </div>
        </FloatingPortal>
      ) : null}
    </>
  );
}
