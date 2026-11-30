"use client";

import { useCallback, useEffect, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { BEFORE_APP_NAVIGATION_EVENT, type AppNavigationDetail } from "@/lib/app-navigation-event";

/**
 * Leave guard for dialog forms: closing with unsaved changes asks first, and the browser asks before unload.
 * Pass `requestClose` as the Dialog's onClose and as the Cancel handler; render `guardDialog` next to the Dialog.
 */
export function useDirtyCloseGuard(dirty: boolean, onClose: () => void): { requestClose: () => void; guardDialog: ReactNode } {
  const t = useTranslations("common");
  const { confirm, dialog } = useConfirmDialog();

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const requestClose = useCallback(() => {
    if (!dirty) {
      onClose();
      return;
    }
    void confirm({
      title: t("discard_changes_title"),
      confirmLabel: t("discard_changes"),
      cancelLabel: t("keep_editing"),
      tone: "discard",
    }).then((ok) => {
      if (ok) onClose();
    });
  }, [confirm, dirty, onClose, t]);

  return { requestClose, guardDialog: dialog };
}

/**
 * Leave guard for settings pages: with unsaved changes, an in-app navigation (the back link, the settings menu) asks
 * 「放弃这些修改？」 first and goes on only after 放弃修改. The page's SaveBar already asks the browser before unload.
 * Render the returned dialog once in the page.
 */
export function usePageLeaveGuard(dirty: boolean): ReactNode {
  const t = useTranslations("common");
  const { confirm, dialog } = useConfirmDialog();

  useEffect(() => {
    if (!dirty) return;
    // The confirmation is asynchronous: block this navigation now, then resume it unchanged with proceed().
    const guard = (event: Event) => {
      event.preventDefault();
      const { proceed } = (event as CustomEvent<AppNavigationDetail>).detail;
      void confirm({
        title: t("discard_changes_title"),
        confirmLabel: t("discard_changes"),
        cancelLabel: t("keep_editing"),
        tone: "discard",
      }).then((ok) => {
        if (ok) proceed();
      });
    };
    window.addEventListener(BEFORE_APP_NAVIGATION_EVENT, guard);
    return () => window.removeEventListener(BEFORE_APP_NAVIGATION_EVENT, guard);
  }, [confirm, dirty, t]);

  return dialog;
}
