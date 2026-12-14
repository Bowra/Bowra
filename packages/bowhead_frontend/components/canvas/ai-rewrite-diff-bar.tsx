/**
 * AIRewriteDiffBar: rewrite progress/result bar (design D2Regenerating / D2Result).
 *
 * Selection-level and block-level (BlockAIBar) rewrites share this result pipeline:
 *   - state.active           → rc-regen-chip (spinner + Stop)
 *   - state.reviewing → rc-result-bar (Accept / Revert); design has no Retry
 *   - state.unverified       → amber "未确认来源" badge (PRD AC7 + value-drift)
 *
 * feedback-0713 #8: a fixed position, never anchored to the text. Previously floating-ui anchored to rewritten
 * text + flip() moved above paragraphs near viewport bottom, with a different anchor from BlockAIBar (block versus
 * coordsAtPos), shifting dialog position within one operation. The bar docks at the bottom of the visible report:
 * at its center it covered the middle of the report, usually the very passage under review.
 *
 * Esc stops a running rewrite, reverts a result awaiting review, or closes an error, when focus is in the editor,
 * on this bar or nowhere (page body). Each of these actions returns keyboard focus to the editor.
 */

"use client";

import { FloatingPortal } from "@floating-ui/react";
import type { Editor } from "@tiptap/react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef } from "react";
import type { useAIRewrite } from "@/lib/use-ai-rewrite";
import { Spark, Check } from "@/components/icons";
import { useReportOverlayPosition } from "./use-report-overlay-position";
import { ErrorDiagnosticsInline } from "@/components/error-notice";

type RewriteHandle = ReturnType<typeof useAIRewrite>;

export function AIRewriteDiffBar({
  rewrite,
  editor,
}: {
  rewrite: RewriteHandle;
  editor: Editor | null;
}) {
  const t = useTranslations("ai_edit");
  const { state, cancel, accept, reject, clearError, retry, returnFocus } = rewrite;
  const open = state.active || state.reviewing || !!state.error;
  const resultMessageId = useId();
  const barRef = useRef<HTMLDivElement | null>(null);

  // feedback-0713 #8: fixed position; docked at the bottom of the visible report
  const { style: positionStyle } = useReportOverlayPosition(editor, open, "bottom");

  // The bar's buttons unmount with it; hand keyboard focus back to the editor instead of the page body.
  const thenFocusEditor = (action: () => void) => () => {
    action();
    returnFocus();
  };
  const stop = thenFocusEditor(cancel);
  const acceptResult = thenFocusEditor(accept);
  const revert = thenFocusEditor(reject);
  const closeError = thenFocusEditor(clearError);

  const escapeRef = useRef<(() => void) | null>(null);
  escapeRef.current = state.active ? stop : state.reviewing ? revert : state.error ? closeError : null;
  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Esc during an IME composition cancels the composition only.
      if (event.isComposing || event.keyCode === 229) return;
      const target = event.target;
      const inEditor = target instanceof Node && !!editor && !editor.isDestroyed && editor.view.dom.contains(target);
      // ProseMirror marks every Esc typed in the editor as handled (its built-in key capture), so a prevented
      // Esc from the editor is still ours; anywhere else, a prevented Esc was taken by another surface.
      if (event.defaultPrevented && !inEditor) return;
      // Leave Esc to other surfaces (dialogs, menus, the chat composer): act only in the editor, on this bar
      // or with no focused element.
      const owned =
        inEditor ||
        target === document.body ||
        target === document.documentElement ||
        (target instanceof Node && !!barRef.current?.contains(target));
      if (!owned || !escapeRef.current) return;
      event.preventDefault();
      escapeRef.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, editor]);

  if (!open) return null;

  return (
    <FloatingPortal>
      <div ref={barRef} style={{ ...positionStyle, zIndex: 999 }}>
        {state.active ? (
          <div className="rc-regen-chip" role="status">
            <span className="rc-spinner" aria-hidden />
            <span>{t("rewriting")}</span>
            <button type="button" onClick={stop} className="rc-pill-btn ghost legacy-rc-pill--compact">
              {t("stop")}
            </button>
          </div>
        ) : state.error ? (
          <div className="rc-result-bar error legacy-rc-result-bar">
            <Spark width={13} height={13} className="legacy-rc-result-spark legacy-rc-result-spark--error" />
            {/* Announce only what happened and what to do; status codes/request IDs live outside the announcement in "复制诊断". */}
            <div className="rc-result-error-message" role="alert">
              <strong>{t("error_title")}</strong>
              <span>{t(`error_${state.error}`)}</span>
            </div>
            <ErrorDiagnosticsInline error={state.errorCause} surface="task" />
            {/* Retry the failed rewrite unchanged (same preset, instruction and original passage). */}
            {state.error !== "content_changed" && state.error !== "invalid_request" && (
              <button type="button" onClick={retry} className="rc-pill-btn ghost" data-testid="ai-rewrite-retry">
                {t("retry")}
              </button>
            )}
            <button type="button" onClick={closeError} className="rc-pill-btn ghost">
              {t("close")}
            </button>
          </div>
        ) : (
          // Nonmodal editor result bar lets users read rewritten body and accept/revert, without taking focus or blocking background,
          // so use a named action group rather than a dialog.
          <div className="rc-result-bar legacy-rc-result-bar" role="group" aria-labelledby={resultMessageId}>
            <Spark width={13} height={13} className="legacy-rc-result-spark" />
            {/* Feishu 07.06 #15a: expose the unverified explanation (previously hidden in hover title,
                leaving users confused by "未确认来源"). Body explicitly explains pending-number checks and why. */}
            <span id={resultMessageId} className="legacy-rc-grow">
              {state.unverified ? t("unverified_hint") : t("done")}
            </span>
            {state.unverified && (
              <span className="rc-badge amber" title={t("unverified_title")}>
                {t("unverified_badge")}
              </span>
            )}
            <button type="button" onClick={acceptResult} className="rc-pill-btn accept">
              <Check width={11} height={11} /> {t("accept")}
            </button>
            <button type="button" onClick={revert} className="rc-pill-btn ghost">
              {t("revert")}
            </button>
          </div>
        )}
      </div>
    </FloatingPortal>
  );
}
