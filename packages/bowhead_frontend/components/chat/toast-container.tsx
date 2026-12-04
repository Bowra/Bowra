"use client";

/**
 * Global Toast container mounted in authenticated shell (authenticated-app-chrome / root).
 *
 * Duration rules live in lib/use-toast.ts; this handles rendering, hover/focus pause, actions, and manual dismissal.
 *
 * Accessibility: each Toast announces only its message (the title, the description and the repeat count) from its own
 * live region, `.ui-toast__message`: aria-live="assertive" for errors, role="status" (polite) for the rest. Buttons,
 * the link, diagnostics and the close button sit beside the message, outside any live region, so a failure reads its
 * reason and not 重试 / 复制诊断 / 关闭. A message's region is in the DOM a frame before its text joins the
 * accessibility tree (the text starts aria-hidden), so screen readers announce it like text added to a waiting region;
 * later changes (a task that finishes) are read in place.
 *
 * Errors and the rest stay in two lists (errors first). The container is aria-live="off": it is not a live region,
 * but dialogs (DialogShell / FloatingFocusManager) making the background inert exempt `[aria-live],[role=status],output`,
 * so Toasts remain readable and clickable with a dialog open. Do not use role="alert" on the container: the exemption
 * selector does not match it.
 *
 * Two forms. A single-line Toast (`text` with optional `action`, `undo` or `count`): the marker, the message, the
 * action and the close button in one row. A rich Toast (any of `description`, `actions`, `link`, `progress`, `icon`,
 * `diagnostics`, `task`) renders the icon (up to 20 px) or the state marker, a body (the message, a decorative progress
 * bar, then a row with up to two buttons, one link and diagnostics) and the close button. The progress bar is
 * aria-hidden, so progress updates announce nothing; the title and description change only when the task changes state.
 */

import {
  AnimatePresence,
  motion,
  useReducedMotion,
} from "framer-motion";
import clsx from "clsx";
import { useTranslations } from "next-intl";
import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import { ErrorDiagnosticsInline } from "@/components/error-notice";
import { X } from "@/components/icons";
import { AppLink, isInternalHref } from "@/components/ui/button-link";
import { ProgressBar } from "@/components/ui/progress";
import { appPath } from "@/lib/base-path";
import {
  dismissToast,
  isRichToast,
  pauseToast,
  resumeToast,
  toastButtons,
  useToasts,
  type Toast,
  type ToastAction,
  type ToastLink,
} from "@/lib/use-toast";

/**
 * Touch-swipe dismissal (behavior batch B, Narrow Spec「Toast 位置」: swipe up to dismiss; either horizontal direction also works).
 * Accept only touch/stylus pointers, not mouse dragging; keyboard/screen readers retain the dismiss button unchanged.
 */
export const TOAST_SWIPE_DISTANCE_UP = 32;
export const TOAST_SWIPE_DISTANCE_SIDE = 80;
export const TOAST_SWIPE_VELOCITY = 0.5;
const TOAST_SWIPE_SLOP = 8;

/** Whether releasing this swipe dismisses the Toast: up far/fast enough, or sideways far/fast enough. Never dismiss downward. */
export function isToastSwipeDismiss(dx: number, dy: number, elapsedMs: number): boolean {
  const elapsed = Math.max(1, elapsedMs);
  if (Math.abs(dx) > Math.abs(dy)) {
    const distance = Math.abs(dx);
    return distance >= TOAST_SWIPE_DISTANCE_SIDE || (distance > 16 && distance / elapsed > TOAST_SWIPE_VELOCITY);
  }
  if (dy >= 0) return false;
  const distance = -dy;
  return distance >= TOAST_SWIPE_DISTANCE_UP || (distance > 12 && distance / elapsed > TOAST_SWIPE_VELOCITY);
}

// layout-redesign v10 (shell-chrome.jsx Toast): an ink pill with a colored
// status dot (was a colored-bg white-text pill in non-cream blue/amber/red/green).
// Move original inline styles to styles/ui-controls-legacy.css .legacy-toast* (appearance-refresh batch 3):
// Base-layer values item by item; styles/ui-refresh.css switches the toasts to control-layer materials.

export function ToastContainer() {
  const toasts = useToasts();
  // chat-redesign Phase 1.2 CTO P2 close — the previous
  // `typeof window === "undefined" → return null` branch caused an SSR
  // vs client tree mismatch (server emitted nothing where the client
  // emitted the live region). Gate on a mount flag instead so server
  // and client both initially render `null`, then the client hydrates
  // the live region on first effect.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  const errors = toasts.filter((t) => t.kind === "error");
  const others = toasts.filter((t) => t.kind !== "error");
  return (
    // Not a live region (each message is its own); aria-live="off" keeps the Toasts out of a dialog's inert background.
    <div data-testid="toast-container" className="legacy-toast-container" aria-live="off">
      <div data-testid="toast-region-assertive" className="legacy-toast-region">
        <AnimatePresence initial={false}>
          {errors.map((t) => (
            <ToastItem key={t.id} toast={t} />
          ))}
        </AnimatePresence>
      </div>
      <div data-testid="toast-region-polite" className="legacy-toast-region">
        <AnimatePresence initial={false}>
          {others.map((t) => (
            <ToastItem key={t.id} toast={t} />
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}

/**
 * The announced part of a Toast, in its own live region: assertive for errors, a polite status otherwise. The region
 * is rendered first and its text joins the accessibility tree two frames later (aria-hidden until then), so the text
 * is read as an addition to an existing region instead of a region that arrived full, which some screen readers skip.
 * The text is visible from the start.
 */
function ToastMessage({ error, className, children }: { error: boolean; className: string; children: (hidden: boolean) => ReactNode }) {
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    let second = 0;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => setHidden(false));
    });
    return () => {
      window.cancelAnimationFrame(first);
      window.cancelAnimationFrame(second);
    };
  }, []);
  return (
    <span className={className} role={error ? undefined : "status"} aria-live={error ? "assertive" : "polite"} aria-atomic="true">
      {children(hidden)}
    </span>
  );
}

function ToastItem({ toast }: { toast: Toast }) {
  const tCommon = useTranslations("common");
  const reduceMotion = useReducedMotion();
  // While one button's action runs, every button is disabled (the ref also stops a second click before re-render).
  const [actionPending, setActionPending] = useState(false);
  const actionPendingRef = useRef(false);
  const [swipe, setSwipe] = useState<{ x: number; y: number } | null>(null);
  const swipeRef = useRef<{ pointerId: number; startX: number; startY: number; startTime: number; moved: boolean } | null>(null);
  useEffect(() => () => {
    // An unmounted item cannot emit mouseleave or blur to release its paused timer.
    resumeToast(toast.id);
  }, [toast.id]);
  // Browser sends a click after swipe release; non-action Toast clicks already dismiss it, requiring no extra handling;
  // if the gesture misses the threshold and springs back, that click must not dismiss it (pressing only intended a drag).
  const suppressClickRef = useRef(false);
  const swipeHandlers = {
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "mouse" || !event.isPrimary) return;
      swipeRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startTime: event.timeStamp,
        moved: false,
      };
    },
    onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => {
      const state = swipeRef.current;
      if (!state || state.pointerId !== event.pointerId) return;
      const dx = event.clientX - state.startX;
      const dy = event.clientY - state.startY;
      if (!state.moved) {
        if (Math.hypot(dx, dy) < TOAST_SWIPE_SLOP) return;
        state.moved = true;
        pauseToast(toast.id);
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }
      // Do not track downward movement (Toast is at top, so downward is meaningless); apply light damping only.
      setSwipe(Math.abs(dx) > Math.abs(dy) ? { x: dx, y: 0 } : { x: 0, y: dy < 0 ? dy : dy / 4 });
    },
    onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => {
      const state = swipeRef.current;
      if (!state || state.pointerId !== event.pointerId) return;
      swipeRef.current = null;
      if (!state.moved) return;
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
      const dx = event.clientX - state.startX;
      const dy = event.clientY - state.startY;
      if (isToastSwipeDismiss(dx, dy, event.timeStamp - state.startTime)) {
        dismissToast(toast.id);
        return;
      }
      setSwipe(null);
      resumeToast(toast.id);
    },
    onPointerCancel: () => {
      const state = swipeRef.current;
      swipeRef.current = null;
      setSwipe(null);
      if (state?.moved) resumeToast(toast.id);
    },
  };
  const resumeWhenFocusLeaves = (
    event: FocusEvent<HTMLDivElement>,
  ) => {
    if (
      event.relatedTarget instanceof Node &&
      event.currentTarget.contains(event.relatedTarget)
    ) {
      return;
    }
    resumeToast(toast.id);
  };
  const invokeAction = async (action: ToastAction) => {
    if (actionPendingRef.current) return;
    actionPendingRef.current = true;
    pauseToast(toast.id);
    setActionPending(true);
    try {
      await action.onAction();
      if (!toast.task) {
        dismissToast(toast.id, "action");
        return;
      }
      // A task's owner updates the toast (Retry restarts the task), so its buttons never close it.
    } catch {
      // A rejection keeps the toast and re-enables the button.
    }
    actionPendingRef.current = false;
    setActionPending(false);
    resumeToast(toast.id);
  };
  const rich = isRichToast(toast);
  const buttons = rich ? toastButtons(toast) : [];
  // Clicking the body closes only a Toast that offers nothing else to click and is not a running or failed task.
  const dismissOnClick = rich
    ? buttons.length === 0 && !toast.link && !toast.diagnostics && toast.progress == null && !toast.task
    : !toast.action;
  const error = toast.kind === "error";
  const count = (hidden: boolean) => toast.count && toast.count > 1 ? (
    <span
      className="rho-toast-count legacy-toast-count"
      data-testid="toast-repeat-count"
      aria-hidden={hidden || undefined}
    >
      {tCommon("toast_repeat_count", { count: toast.count })}
    </span>
  ) : null;
  const close = (
    <button
      type="button"
      className="rho-toast-close"
      aria-label={tCommon("close")}
      onClick={(event) => {
        event.stopPropagation();
        dismissToast(toast.id);
      }}
    >
      <X size={12} aria-hidden />
    </button>
  );

  return (
    <motion.div
      initial={reduceMotion ? false : { opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
      transition={{ duration: reduceMotion ? 0 : 0.18 }}
      className={clsx(
        "rho-toast",
        `rho-toast-${toast.kind}`,
        "legacy-toast",
        !dismissOnClick && "legacy-toast--action",
        toast.undo && toast.action && "ui-toast--undo",
        rich && "ui-toast--rich",
      )}
      data-testid={`toast-${toast.kind}`}
      data-toast-id={toast.id}
      data-swiping={swipe ? "true" : undefined}
      style={swipe ? { translate: `${swipe.x}px ${swipe.y}px` } : undefined}
      {...swipeHandlers}
      onClickCapture={(event) => {
        if (!suppressClickRef.current) return;
        suppressClickRef.current = false;
        event.stopPropagation();
        event.preventDefault();
      }}
      onClick={
        dismissOnClick ? () => dismissToast(toast.id) : undefined
      }
      onMouseEnter={() => pauseToast(toast.id)}
      onMouseLeave={() => resumeToast(toast.id)}
      onFocusCapture={() => pauseToast(toast.id)}
      onBlurCapture={resumeWhenFocusLeaves}
    >
      {rich ? (
        <>
          {hasContent(toast.icon) ? (
            <span aria-hidden className="ui-toast__icon">
              {toast.icon}
            </span>
          ) : (
            <span aria-hidden className="legacy-toast-dot" />
          )}
          <span className="ui-toast__body">
            <ToastMessage error={error} className="ui-toast__message">
              {(hidden) => (
                <>
                  <span className="ui-toast__title" aria-hidden={hidden || undefined}>{toast.text}</span>
                  {hasContent(toast.description) ? (
                    <span className="ui-toast__description" aria-hidden={hidden || undefined}>{toast.description}</span>
                  ) : null}
                  {count(hidden)}
                </>
              )}
            </ToastMessage>
            {toast.progress != null ? (
              <ProgressBar
                decorative
                size={4}
                value={toast.progress === "indeterminate" ? undefined : toast.progress}
                className="ui-toast__progress"
              />
            ) : null}
            {buttons.length > 0 || toast.link || toast.diagnostics ? (
              <div className="ui-toast__actions">
                {buttons.map((action, index) => (
                  <button
                    // Labels may repeat; the list is fixed per render.
                    key={index}
                    type="button"
                    className="rho-toast-action"
                    disabled={actionPending}
                    onClick={(event) => {
                      event.stopPropagation();
                      void invokeAction(action);
                    }}
                  >
                    {action.label}
                  </button>
                ))}
                {toast.link ? (
                  <ToastLinkView
                    link={toast.link}
                    onFollow={() => dismissToast(toast.id, "action")}
                  />
                ) : null}
                {toast.diagnostics ? (
                  <ErrorDiagnosticsInline
                    error={toast.diagnostics.error}
                    surface={toast.diagnostics.surface}
                  />
                ) : null}
              </div>
            ) : null}
          </span>
          {close}
        </>
      ) : (
        <>
          <span aria-hidden className="legacy-toast-dot" />
          <ToastMessage error={error} className="ui-toast__message">
            {(hidden) => (
              <>
                <span className="ui-toast__text" aria-hidden={hidden || undefined}>{toast.text}</span>
                {count(hidden)}
              </>
            )}
          </ToastMessage>
          {toast.action ? (
            <button
              type="button"
              className="rho-toast-action"
              disabled={actionPending}
              onClick={(event) => {
                event.stopPropagation();
                if (toast.action) void invokeAction(toast.action);
              }}
            >
              {toast.action.label}
            </button>
          ) : null}
          {close}
        </>
      )}
    </motion.div>
  );
}

function hasContent(node: unknown): boolean {
  return node !== undefined && node !== null && node !== false && node !== "";
}

/**
 * The Toast's one link. Internal routes use `AppLink` (deployment prefix, in-app navigation through the leave guards);
 * outside pages and new-tab links open in a new tab with the same hidden “opens in new tab” text as `ButtonLink`. The
 * caller's `onClick` runs first with the click event (`preventDefault()` there cancels the navigation, to open something
 * in place), then the toast closes without `onDismiss`.
 */
function ToastLinkView({ link, onFollow }: { link: ToastLink; onFollow: () => void }) {
  const tCommon = useTranslations("common");
  const internal = isInternalHref(link.href);
  const follow = (event: ReactMouseEvent<HTMLAnchorElement>) => {
    event.stopPropagation();
    link.onClick?.(event);
    onFollow();
  };
  if (link.external ?? !internal) {
    return (
      <a
        className="ui-toast__link"
        href={internal ? appPath(link.href) : link.href}
        target="_blank"
        rel="noopener noreferrer"
        onClick={follow}
      >
        {link.label}
        <span className="sr-only">{tCommon("opens_new_tab")}</span>
      </a>
    );
  }
  return (
    <AppLink className="ui-toast__link" href={link.href} onClick={follow}>
      {link.label}
    </AppLink>
  );
}
