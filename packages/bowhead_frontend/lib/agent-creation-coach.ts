/**
 * Create Agent through @Coach. The composer is prefilled with the exact @Coach reference the @ menu inserts
 * (resolved from the composer's own reference catalog, like "Use this Agent") followed by a lead-in sentence.
 * Content the composer already holds (text, a reference or attachments) is never replaced: the caller then
 * only focuses the composer.
 */
import type { ComposerDraftControl } from "@/components/chat/v2-composer";
import { resolveAgentReferenceDocument } from "@/lib/agent-reference-document";
import { COACH_AGENT_ID, composerAcceptsContinue } from "@/lib/coach-alignment-continue";
import type { InputDocument } from "@/lib/composer-input-document";
import type { ComposerPersistenceScope } from "@/lib/composer-persistence-scope";

/** The right panel after a Create Agent action: closed, the creation chooser (every unfinished draft), or a new
 *  empty draft (the chooser's own 新建草稿 path). */
export type AgentCreationPanel = "closed" | "chooser" | "new_draft";

/**
 * With Coach drafting, the entry itself opens nothing: the chooser and an empty draft can do nothing before Coach
 * drafts (C2), and the links below the composer open them. Without it, the entry opens the chooser as before.
 */
export function agentCreationPanel(action: "entry" | "show_drafts" | "new_draft", coachCreation: boolean): AgentCreationPanel {
  if (action === "entry") return coachCreation ? "closed" : "chooser";
  return action === "show_drafts" ? "chooser" : "new_draft";
}

export type CoachCreationPrefill =
  /** Hand this document to the composer's prefill; the composer still refuses it over a draft it hydrates later. */
  | { status: "staged"; document: InputDocument }
  /** The composer holds content: leave it and only focus. */
  | { status: "kept" }
  /** Coach isn't in the catalog, isn't usable right now, or the catalog couldn't be read. */
  | { status: "unavailable" }
  /** The request was superseded (another entry, another scope). */
  | { status: "stale" };

export async function prepareCoachCreationPrefill(args: {
  /** Read when the request starts and again after the catalog answers: the Owner may have started typing. */
  readControl: () => ComposerDraftControl | null | undefined;
  scope: ComposerPersistenceScope;
  coachLabel: string;
  text: string;
  signal: AbortSignal;
}): Promise<CoachCreationPrefill> {
  // An unmounted composer guards its own prefill; only a mounted one with content keeps us from staging.
  const holdsContent = () => {
    const control = args.readControl();
    return Boolean(control) && !composerAcceptsContinue(control);
  };
  if (holdsContent()) return { status: "kept" };
  let document: InputDocument | null = null;
  try {
    document = await resolveAgentReferenceDocument(
      args.scope,
      { agentId: COACH_AGENT_ID, label: args.coachLabel, text: args.text },
      args.signal,
    );
  } catch {
    document = null;
  }
  if (args.signal.aborted) return { status: "stale" };
  if (!document) return { status: "unavailable" };
  if (holdsContent()) return { status: "kept" };
  return { status: "staged", document };
}
