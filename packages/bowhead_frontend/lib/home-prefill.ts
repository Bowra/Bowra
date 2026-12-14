/**
 * Putting a Home suggestion into the composer. A click only fills the composer; the person reads or edits
 * the message and sends it themselves. Unsent text, attachments or an input document already in the
 * composer are never replaced: the caller tells the person why nothing changed.
 */
import type { ComposerDraftControl } from "@/components/chat/v2-composer";
import { composerAcceptsContinue } from "@/lib/coach-alignment-continue";
import type { ComposerOrigin } from "@/lib/composer-handoff";
import type { AttachmentRef } from "@/lib/types";

export type HomePrefillOutcome = "applied" | "occupied";

/** What a Home suggestion puts into the composer. */
export interface HomePrefillPayload {
  text: string;
  /** Files the system chose for this step, attached as chips. */
  attachments?: AttachmentRef[];
  /** An Agent to reference (@Agent) before the text. */
  agent?: { id: string; label: string } | null;
  /** The timeline item the fill came from: a message sent from it marks the item done. */
  itemKey?: string | null;
  /** A timeline item that comes from 动态: the composer shows where it came from (FR13). */
  origin?: ComposerOrigin | null;
}

export function prefillHomeComposer<T>(
  control: ComposerDraftControl | null | undefined,
  payload: T,
  stage: (payload: T) => void,
): HomePrefillOutcome {
  // Before the composer mounts there is nothing to keep; it applies the staged input when it appears.
  if (control && !composerAcceptsContinue(control)) return "occupied";
  stage(payload);
  return "applied";
}
