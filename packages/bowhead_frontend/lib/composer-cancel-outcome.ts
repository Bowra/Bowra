export type ComposerCancelOutcome = {
  status: "cancelled" | "noop";
  ack: "accepted" | "rejected";
  target_state: "present" | "erased";
  durable: boolean;
};

/** Only an exact durable cancellation may close the live stream locally. */
export function shouldApplyComposerCancellation(
  outcome: ComposerCancelOutcome,
): boolean {
  return outcome.durable
    && outcome.status === "cancelled"
    && outcome.ack === "accepted"
    && outcome.target_state === "present";
}

/** A durable non-running fact removes any local Stop recovery journal. */
export function shouldClearComposerCancellation(
  outcome: ComposerCancelOutcome,
): boolean {
  return outcome.durable && (
    outcome.target_state === "erased"
    || outcome.ack === "rejected"
    || outcome.status === "noop"
  );
}

/**
 * What an exact Stop response means for this tab. A cancellation's own terminal frame can reach the tab before the
 * response: the Stop still took effect (the question goes back to the composer) and there is nothing left to wait for.
 * Treating that order as a lost Stop restored nothing on 116 (1.8.35), while the reverse order restored the question.
 */
export function composerStopResult(
  outcome: ComposerCancelOutcome,
  terminalSeen: boolean,
): "took_effect" | "pending_terminal" | "not_applied" {
  if (!shouldApplyComposerCancellation(outcome)) return "not_applied";
  return terminalSeen ? "took_effect" : "pending_terminal";
}
