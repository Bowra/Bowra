"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Dialog, type DialogPresentationOption } from "@/components/ui/dialog";

/**
 * In-app confirmation (replaces browser-native confirm). Initially focus Cancel, so accidental Enter does not execute a
 * dangerous action; `children` extend the area between description and buttons (e.g. extra switches).
 *
 * - `role="alertdialog"` for a choice that interrupts and cannot be undone (a permanent deletion); `dialog` by default.
 * - `busy`: both buttons and dismissal are off and the confirm button shows its spinner in place.
 * - `confirmDisabled`: the confirm action cannot run yet (nothing to clear). It stays focusable (`aria-disabled`),
 *   ignores presses, and `confirmDisabledReason` is written under the content and linked to it.
 */
export function ConfirmDialog({
  title,
  eyebrow,
  description,
  confirmLabel,
  cancelLabel,
  tone = "danger",
  busy = false,
  confirmDisabled = false,
  confirmDisabledReason,
  closeOnBackdrop,
  role = "dialog",
  onCancel,
  onConfirm,
  children,
  returnFocusRef,
  presentation,
}: {
  title: ReactNode;
  /** A short line above the title (the kind of confirmation); see Dialog `eyebrow`. */
  eyebrow?: ReactNode;
  description?: ReactNode;
  confirmLabel: ReactNode;
  cancelLabel?: ReactNode;
  /** `discard`: Canvas close guard (C14) — the destructive action is a red-text secondary button. */
  tone?: "danger" | "primary" | "discard";
  busy?: boolean;
  /** The confirm action is unavailable; give the visible reason in `confirmDisabledReason`. */
  confirmDisabled?: boolean;
  confirmDisabledReason?: ReactNode;
  /** See Dialog `closeOnBackdrop` (default true). */
  closeOnBackdrop?: boolean;
  /** `alertdialog` for an irreversible choice that interrupts (a permanent deletion); `dialog` by default. */
  role?: "dialog" | "alertdialog";
  onCancel: () => void;
  onConfirm: () => void;
  children?: ReactNode;
  /** Return focus here after close (e.g. to the menu button when the menu that opened this has already closed). */
  returnFocusRef?: RefObject<HTMLElement | null>;
  /** Narrow viewports: `sheet` turns the confirmation into a bottom action sheet (Agent CI Spec part 2, section 6). */
  presentation?: DialogPresentationOption;
}) {
  const tCommon = useTranslations("common");
  const descriptionId = useId();
  const reasonId = useId();
  const showReason = confirmDisabled && Boolean(confirmDisabledReason);
  return (
    <Dialog
      title={title}
      eyebrow={eyebrow}
      role={role}
      describedBy={description ? descriptionId : undefined}
      onClose={onCancel}
      busy={busy}
      closeOnBackdrop={closeOnBackdrop}
      layer="top"
      returnFocusRef={returnFocusRef}
      presentation={presentation}
      footer={(
        <>
          <Button onClick={onCancel} disabled={busy} data-dialog-initial-focus="">
            {cancelLabel ?? tCommon("cancel")}
          </Button>
          <Button
            variant={tone === "danger" ? "danger" : tone === "discard" ? "secondary" : "primary"}
            className={tone === "discard" ? "settings-button--destructive-text" : undefined}
            onClick={confirmDisabled ? undefined : onConfirm}
            disabled={busy}
            loading={busy}
            aria-disabled={confirmDisabled || undefined}
            aria-describedby={showReason ? reasonId : undefined}
          >
            {confirmLabel}
          </Button>
        </>
      )}
    >
      {description ? <div id={descriptionId} className="settings-dialog__description">{description}</div> : null}
      {children}
      {showReason ? <p id={reasonId} className="settings-dialog__reason">{confirmDisabledReason}</p> : null}
    </Dialog>
  );
}

export interface ConfirmDialogOptions {
  title: ReactNode;
  description?: ReactNode;
  confirmLabel: ReactNode;
  cancelLabel?: ReactNode;
  tone?: "danger" | "primary" | "discard";
  returnFocusRef?: RefObject<HTMLElement | null>;
  presentation?: DialogPresentationOption;
}

/**
 * Imperative confirmation (replaces browser-native confirm): `if (!(await confirm({...}))) return;`,
 * and render the returned `dialog` in the component. Calling again cancels the previous pending request;
 * unmounting the component likewise cancels a pending request.
 */
export function useConfirmDialog(): {
  confirm: (options: ConfirmDialogOptions) => Promise<boolean>;
  dialog: ReactNode;
} {
  const [pending, setPending] = useState<ConfirmDialogOptions | null>(null);
  const resolveRef = useRef<((ok: boolean) => void) | null>(null);

  const settle = useCallback((ok: boolean) => {
    const resolve = resolveRef.current;
    resolveRef.current = null;
    setPending(null);
    resolve?.(ok);
  }, []);

  const confirm = useCallback((options: ConfirmDialogOptions) => {
    resolveRef.current?.(false);
    return new Promise<boolean>((resolve) => {
      resolveRef.current = resolve;
      setPending(options);
    });
  }, []);

  useEffect(() => () => {
    resolveRef.current?.(false);
    resolveRef.current = null;
  }, []);

  const dialog = pending ? (
    <ConfirmDialog
      title={pending.title}
      description={pending.description}
      confirmLabel={pending.confirmLabel}
      cancelLabel={pending.cancelLabel}
      tone={pending.tone ?? "danger"}
      returnFocusRef={pending.returnFocusRef}
      presentation={pending.presentation}
      onCancel={() => settle(false)}
      onConfirm={() => settle(true)}
    />
  ) : null;

  return { confirm, dialog };
}
