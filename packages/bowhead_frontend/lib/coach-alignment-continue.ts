/**
 * Telling Coach to continue after the Owner acts on an alignment card. The message is an "@Coach …" input
 * document, so the Turn reaches Coach in the same loop rather than the Lead, and it goes through the
 * composer's ordinary Send path, but only into an empty composer, and only that exact message is sent:
 * a draft the Owner is writing, a recovered submission or a staged chat action is never sent in its place.
 */
import type { ComposerDraftControl } from "@/components/chat/v2-composer";
import type { InputDocument } from "@/lib/composer-input-document";

/** The system Coach's reference id in the @ catalog. */
export const COACH_AGENT_ID = "system:agent-coach";

/** Whether an @ start names the system Coach as its only Agent. */
export function referenceStartAddressesCoach(document: InputDocument | null): boolean {
  const agents = (document?.nodes ?? []).flatMap((node) =>
    node.type === "reference" && node.resource.kind === "agent" ? [node.resource] : []);
  return agents.length === 1 && agents[0].source_kind === "system" && agents[0].id === COACH_AGENT_ID;
}

/** Whether a send carries the open creation-draft binding. An ordinary start does. An @ start does only
 * when it addresses Coach alone outside plan mode: Lead hands that draft to Coach's run, and no other
 * @ Agent receives one. Steers never carry it. */
export function startCarriesDraftBinding(
  actionKind: "start" | "steer",
  referenceInput: InputDocument | null,
  planningMode: "planning" | "off" | null,
): boolean {
  if (actionKind !== "start") return false;
  return referenceInput === null || (planningMode !== "planning" && referenceStartAddressesCoach(referenceInput));
}

export interface DraftBindingSend {
  /** A creation draft is selected and bound for chat editing. */
  bound: boolean;
  /** An Owner draft trial: its @ messages go to the trialled Agent, never with an editor binding. */
  trialChat: boolean;
  /** A document revision is staged: that send targets the document instead. */
  documentRevision: boolean;
  actionKind: "start" | "steer";
  referenceInput: InputDocument | null;
  planningMode: "planning" | "off" | null;
}

/** Whether the next send carries the open creation-draft binding. The Chat page's submission capture and the
 * line above the composer both ask this, so the line never promises a binding the send would not carry. */
export function sendCarriesDraftBinding(send: DraftBindingSend): boolean {
  if (!send.bound || send.documentRevision || (send.trialChat && send.referenceInput !== null)) return false;
  return startCarriesDraftBinding(send.actionKind, send.referenceInput, send.planningMode);
}

/** What the line above the composer says about the open draft: nothing, that the chat edits it, or that the
 * @Coach start does (a carried @ start addresses Coach alone). */
export function draftConnectionKind(send: DraftBindingSend): "none" | "chat" | "coach" {
  if (!sendCarriesDraftBinding(send)) return "none";
  return send.referenceInput === null ? "chat" : "coach";
}

/** Whether the composer is empty, so the continue message may be staged there. */
export function composerAcceptsContinue(control: ComposerDraftControl | null | undefined): boolean {
  if (!control) return false;
  const input = control.readInput();
  return !input.text.trim() && !input.hasAttachments && !input.hasInputDocument;
}

/** After a prefill was consumed: send only when the composer took exactly the staged "@Coach …" message. */
export function shouldSendStagedContinue(
  pending: string | null,
  disposition: "applied" | "discarded" | undefined,
  control: ComposerDraftControl | null | undefined,
): boolean {
  if (!pending || disposition !== "applied" || !control) return false;
  const input = control.readInput();
  return input.hasInputDocument && !input.hasAttachments && input.text === pending;
}
