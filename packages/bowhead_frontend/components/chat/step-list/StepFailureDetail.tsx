"use client";

/**
 * StepFailureDetail — the inline explanation a failed trace row discloses when the user opens it.
 *
 * Two short lines inside the row's existing detail slot: the reason in the interface language with the
 * published facts that name what went wrong (`field=columns` → "Input: columns."), the user's next step when
 * one exists, then the diagnostic reference with a copy action. No panel, raw code, JSON or internal
 * identifier: the earlier failure body stacked a two-sentence paragraph on a "View technical details" panel
 * listing surface, version, error and diagnostic codes, and it took more room than the row it explained.
 *
 * Every input is persisted and replayed (`step_done.error` code and diagnostics, `done.step_outcome`), so
 * live, refreshed and replayed rows read the same.
 */
import { Check, Copy } from "lucide-react";
import { useTranslations } from "next-intl";
import { useContext } from "react";

import { copyDiagnostics, DiagnosticSessionContext } from "@/components/error-notice";
import { LucideGlyph } from "@/components/icon-refresh";
import { useCopyFeedback } from "@/components/ui/copy-button";
import { normalizeErrorDiagnostics, withDiagnosticSession } from "@/lib/error-presentation";

import { useStepIssuesRecovered } from "./step-recovery";
import { useTurnRunning } from "./turn-running";
import type { StepView } from "./types";

type StepError = NonNullable<StepView["error"]>;

const FACT_MESSAGE_KEYS = {
  field: "fact_field",
  missing_key: "fact_missing_key",
  exception: "fact_exception",
  file: "fact_file",
  exit_code: "fact_exit_code",
  received: "fact_received",
  minimum: "fact_minimum",
  maximum: "fact_maximum",
  choices: "fact_choices",
} as const;
type FailureFactKey = keyof typeof FACT_MESSAGE_KEYS;
type PublishedFactKey = FailureFactKey | "reason" | "argument_issue";

/** Internal record identifiers (`sec_…`, `art_…`, `t_…`) never reach the row, even inside a published fact. */
const INTERNAL_ID = /\b[a-z][a-z0-9]{0,11}_[0-9a-f]{6,}\b/i;

/**
 * Read the published facts used by the row. Unknown facts remain available in the copied diagnostics.
 */
function publishedFailureFacts(safeDetail: string | undefined) {
  const published = new Map<PublishedFactKey, string>();
  for (const part of (safeDetail ?? "").split(";")) {
    const separator = part.indexOf("=");
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (separator > 0 && (Object.hasOwn(FACT_MESSAGE_KEYS, key) || key === "reason" || key === "argument_issue") && value && !INTERNAL_ID.test(value) && !published.has(key as PublishedFactKey)) {
      published.set(key as PublishedFactKey, value);
    }
  }
  return published;
}

export function readableFailureFacts(safeDetail: string | undefined): Array<{ key: FailureFactKey; value: string }> {
  const published = publishedFailureFacts(safeDetail);
  // Prefer the most specific code failure while retaining the value and constraints for rejected inputs.
  const cause = (["missing_key", "exception", "exit_code"] as const).find((key) => published.has(key));
  const subject = published.has("field") ? "field" : "file";
  return ([subject, cause, "received", "choices", "minimum", "maximum"] as const).flatMap((key) => (key && published.has(key) ? [{ key, value: published.get(key)! }] : []));
}

/**
 * The user's next step after the Turn, for the shared Tool failure codes. Other codes carry their own action in
 * their reason sentence. An unconfirmed outcome keeps its check even after a later success: a repeated
 * operation may have taken effect twice.
 */
const ACTION_KEYS: Record<string, "action_check_source" | "action_check_effect" | "action_follow_up"> = {
  tool_resource_unavailable: "action_check_source",
  tool_execution_timeout: "action_check_effect",
  tool_execution_unknown: "action_check_effect",
  tool_arguments_invalid: "action_follow_up",
  tool_code_failed: "action_follow_up",
  tool_output_not_saved: "action_follow_up",
  tool_execution_failed: "action_follow_up",
  tool_delivery_review_required: "action_follow_up",
};
const UNCONFIRMED_OUTCOME_CODES = new Set(["tool_execution_timeout", "tool_execution_unknown"]);

export interface StepFailureDetailProps {
  error: StepError;
  /** Localized reason sentence for this error (see `stepFailureReason`). */
  reason: string;
}

export function StepFailureDetail({ error, reason }: StepFailureDetailProps) {
  const t = useTranslations("step_list.failure_detail");
  const tDiagnostics = useTranslations("errors.diagnostics");
  const running = useTurnRunning();
  const recovered = useStepIssuesRecovered();
  // Shared copy outcome: 「已复制」 returns to the copy icon after a moment; a failure stays until the next attempt.
  const { state: copyState, busy: copyBusy, run: runCopy } = useCopyFeedback();
  const pageSessionId = useContext(DiagnosticSessionContext);
  const code = error.code ?? "";
  // Only diagnostics that pass the shared disclosure checks can be copied, as in the shared diagnostics panel.
  const diagnostics = error.diagnostics && normalizeErrorDiagnostics(error.diagnostics);
  const facts = readableFailureFacts(diagnostics?.safeDetail);
  const published = publishedFailureFacts(diagnostics?.safeDetail);
  const reasonKey = `request_reason.${published.get("reason")}`;
  const issueKey = `argument_issue.${published.get("argument_issue")}`;
  const namedReason = t.has(reasonKey) ? t(reasonKey) : reason;
  const issue = t.has(issueKey) ? t(issueKey) : null;
  const reference = diagnostics?.occurrenceId;
  // While the Turn runs the agent may still handle the failure; afterwards the persisted receipt decides.
  const actionKey = running
    ? null
    : recovered && !UNCONFIRMED_OUTCOME_CODES.has(code)
      ? "action_recovered"
      : (ACTION_KEYS[code] ?? null);
  // Sentences after a full-width stop (Chinese) follow without a space; the other interface languages separate them.
  const gap = /[\u3002\uff01\uff1f]$/.test(namedReason) ? "" : " ";
  const copy = () => {
    if (!diagnostics || copyBusy) return;
    // The copy names the conversation's Session next to the Turn, as every chat diagnostics copy does.
    void runCopy(() => copyDiagnostics(withDiagnosticSession(diagnostics, pageSessionId), "chat", tDiagnostics("copyFallbackPrompt")));
  };
  return (
    <div className="stp-fail" data-testid="step-failure-detail">
      <p className="stp-fail__why">
        {namedReason}
        {issue ? gap + issue : null}
        {facts.map(({ key, value }) => (
          <span key={key} className="stp-fail__fact">
            {gap + t(FACT_MESSAGE_KEYS[key], { value })}
          </span>
        ))}
        {actionKey ? <span className="stp-fail__action">{gap + t(actionKey)}</span> : null}
      </p>
      {diagnostics ? (
        // The reference identifies this failure for support; without one the copied diagnostics still carry its facts.
        <p className="stp-fail__ref">
          {reference ? (
            <>
              <span>{tDiagnostics("occurrenceId")}</span>{" "}
              <code translate="no" title={reference}>{reference}</code>
            </>
          ) : null}
          <button
            type="button"
            className={reference ? "stp-fail__copy" : "stp-fail__copy stp-fail__copy--text"}
            aria-busy={copyBusy || undefined}
            onClick={copy}
            aria-label={reference ? tDiagnostics("copy") : undefined}
            title={tDiagnostics("copy")}
          >
            <LucideGlyph icon={copyState === "copied" ? Check : Copy} size={13} aria-hidden="true" />
            {reference ? null : tDiagnostics("copyShort")}
          </button>
          <span className="sr-only" role="status">
            {copyState === "copied" ? tDiagnostics("copySuccess") : copyState === "failed" ? tDiagnostics("copyFailed") : ""}
          </span>
        </p>
      ) : null}
    </div>
  );
}
