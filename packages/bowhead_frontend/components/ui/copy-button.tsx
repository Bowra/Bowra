"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { Check, Copy } from "@/components/icons";
import { Button, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { copyTextWithFallback } from "@/lib/clipboard";
import { toast } from "@/lib/use-toast";

export type CopyState = "idle" | "copied" | "failed";
/** The value to copy, or a function that fetches it on click (diagnostics bundles). */
export type CopyText = string | (() => string | Promise<string>);
/**
 * What happens when the browser refuses automatic copying (plain HTTP, no permission). `prompt` opens the value in a
 * prompt for manual copying. `none` goes straight to the failed state, which asks for a manual selection: use it for
 * multi-line values (code, logs), because the prompt is one line and drops their line breaks.
 */
export type CopyFallback = "prompt" | "none";

export interface CopyOptions {
  /** One-line form of the value for the prompt; defaults to the value. Ignored with `fallback: "none"`. */
  promptText?: string;
  /** Defaults to `prompt`. */
  fallback?: CopyFallback;
}

/** Clipboard only: resolves false when the Clipboard API is missing, and rejects when the browser refuses. */
async function writeClipboard(value: string): Promise<boolean> {
  if (typeof window === "undefined" || !navigator.clipboard) return false;
  await navigator.clipboard.writeText(value);
  return true;
}

/**
 * Copy outcome for any trigger (controls standard 操作 · 复制按钮). A success returns to idle after `resetMs`; a failure
 * stays until the next attempt, so its explanation can be read. Re-clicking restarts the timer, and unmounting clears
 * it. Sites with their own trigger (menu items, the diagnostics text button) use this hook; others use `CopyButton`.
 */
export function useCopyFeedback(resetMs = 1600) {
  const [state, setState] = useState<CopyState>("idle");
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, []);

  /** Runs a copy task that resolves true only for a real clipboard copy, and records the outcome. */
  const run = useCallback(
    async (task: () => Promise<boolean>): Promise<boolean> => {
      setBusy(true);
      let ok = false;
      try {
        ok = await task();
      } catch {
        ok = false;
      }
      if (!alive.current) return ok;
      setBusy(false);
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      setState(ok ? "copied" : "failed");
      if (ok) {
        timer.current = setTimeout(() => {
          timer.current = null;
          if (alive.current) setState("idle");
        }, resetMs);
      }
      return ok;
    },
    [resetMs],
  );

  /**
   * Copies `text`. When the browser refuses, the default fallback opens the manual-copy prompt with `fallbackPrompt`
   * (`copyTextWithFallback`); `fallback: "none"` skips it, and `fallbackPrompt` is not used.
   */
  const copy = useCallback(
    (text: CopyText, fallbackPrompt: string, options: CopyOptions = {}) =>
      run(async () => {
        const value = typeof text === "function" ? await text() : text;
        if (options.fallback === "none") return writeClipboard(value);
        return copyTextWithFallback(value, fallbackPrompt, options.promptText ?? value);
      }),
    [run],
  );

  return { state, busy, copy, run };
}

interface CopyButtonBaseProps {
  text: CopyText;
  /** Idle text (or the IconButton name); defaults to 「复制」. */
  label?: string;
  copiedLabel?: string;
  failedLabel?: string;
  /** `button`: Button; `icon`: IconButton (Copy → Check); `text`: a small plain Button. */
  appearance?: "button" | "icon" | "text";
  /** `inline` swaps the text and announces it; `toast` is for triggers that disappear right away (menu items). */
  feedback?: "inline" | "toast";
  resetMs?: number;
  onCopied?: (ok: boolean) => void;
  variant?: Exclude<ButtonVariant, "danger">;
  size?: Exclude<ButtonSize, "lg">;
  disabled?: boolean;
  /** On the wrapper; placement only. */
  className?: string;
  "aria-describedby"?: string;
  /** On the button itself, not the wrapper. */
  "data-testid"?: string;
}

export type CopyButtonProps = CopyButtonBaseProps &
  (
    | {
        /** `prompt` (default): when the browser refuses, the value opens in a prompt for manual copying. */
        fallback?: "prompt";
        /** Prompt shown with the value when the browser refuses automatic copying, e.g. 「复制这把密钥并妥善保存：」. */
        fallbackPrompt: string;
        /** One-line form of the value for that prompt; defaults to the value. */
        promptText?: string;
      }
    | {
        /** `none`: no prompt; the failure asks for a manual selection. For multi-line values (see `CopyFallback`). */
        fallback: "none";
        fallbackPrompt?: never;
        promptText?: never;
      }
  );

/**
 * Puts a value on the clipboard and says what happened, in place. When the browser refuses (plain HTTP, no
 * permission) the value opens in a prompt for manual copying and the result reads 「复制失败」 with what to do next;
 * with `fallback="none"` there is no prompt, and what to do next is to select the text by hand.
 *
 * The button's name follows its visible text (WCAG 2.5.3): 「复制密钥」, then 「已复制」 for `resetMs`. The text area
 * keeps the width of the longest label so the layout does not move.
 */
export function CopyButton({
  text,
  fallback = "prompt",
  fallbackPrompt,
  promptText,
  label,
  copiedLabel,
  failedLabel,
  appearance = "button",
  feedback = "inline",
  resetMs = 1600,
  onCopied,
  variant = "secondary",
  size = "md",
  disabled,
  className,
  "aria-describedby": describedBy,
  "data-testid": testId,
}: CopyButtonProps) {
  const t = useTranslations("common");
  const { state, busy, copy } = useCopyFeedback(resetMs);
  const idleText = label ?? t("copy");
  const copiedText = copiedLabel ?? t("copied");
  const failedText = failedLabel ?? t("copy_failed");
  // What to do after a failure: copy from the prompt that opened, or, without one, select the text by hand.
  const failedHint = fallback === "none" ? t("copy_failed_select_hint") : t("copy_failed_hint");
  const inline = feedback === "inline";
  const shownState: CopyState = inline ? state : "idle";
  const loading = busy && typeof text === "function";

  const onClick = async () => {
    if (busy) return;
    const ok = await copy(text, fallbackPrompt ?? "", { promptText, fallback });
    onCopied?.(ok);
    if (!inline) toast(ok ? { kind: "success", text: copiedText } : { kind: "error", text: failedHint });
  };

  if (appearance === "icon") {
    // Idle, the status takes no room, so the control is exactly the IconButton's size; the outcome shows beside it.
    // Without a prompt, the failure itself says to select the text by hand.
    const iconFailedText = failedLabel ?? (fallback === "none" ? failedHint : failedText);
    return (
      <span className={["ui-copy", className].filter(Boolean).join(" ")}>
        <IconButton
          label={idleText}
          icon={shownState === "copied" ? <Check /> : <Copy />}
          loading={loading}
          disabled={disabled}
          aria-describedby={describedBy}
          data-testid={testId}
          onClick={() => void onClick()}
        />
        <span role="status" className={shownState === "idle" ? "sr-only" : statusClass(shownState)}>
          {shownState === "copied" ? copiedText : shownState === "failed" ? iconFailedText : ""}
        </span>
      </span>
    );
  }

  const shown = shownState === "copied" ? copiedText : shownState === "failed" ? failedText : idleText;
  const labels = [idleText, copiedText, failedText];
  return (
    <span className={["ui-copy", className].filter(Boolean).join(" ")}>
      <Button
        variant={appearance === "text" ? "plain" : variant}
        size={appearance === "text" ? "sm" : size}
        loading={loading}
        disabled={disabled}
        aria-describedby={describedBy}
        data-testid={testId}
        onClick={() => void onClick()}
      >
        <span className="ui-copy__labels">
          {labels.map((item, index) =>
            item === shown && labels.indexOf(item) === index ? (
              <span key={index} className="ui-copy__label">{item}</span>
            ) : (
              <span key={index} className="ui-copy__label ui-copy__label--reserve" aria-hidden="true">{item}</span>
            ),
          )}
        </span>
      </Button>
      {/* The button already shows 「已复制」; the status region announces it, and shows what to do after a failure. */}
      <span role="status" className={shownState === "failed" ? statusClass("failed") : "sr-only"}>
        {shownState === "copied" ? copiedText : shownState === "failed" ? failedHint : ""}
      </span>
    </span>
  );
}

function statusClass(state: CopyState): string {
  return state === "failed" ? "ui-copy__status ui-copy__status--failed" : "ui-copy__status";
}
