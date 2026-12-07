/**
 * What a running Turn has produced so far (chat running state R2.1, R2.3), read from its steps' saved files.
 *
 * `step_done.result_meta.output_artifacts` entries carry the stored `kind`, `lineage_id` and `version_no`. A
 * `deliverable` becomes a file card as soon as it is saved, under the rules the finished answer applies
 * (bowhead_core/final_deliverables.py), so the cards do not change when the answer takes over:
 *
 * - A newer copy of the same file replaces its card, marked updated. The same file is the same lineage (a later
 *   version, also of an earlier Turn's file), or the same helper writing the same filename, type and declared path
 *   again: a sandbox call saves each file it writes as a new file of that name. Copies from different helpers stay
 *   apart. `present_artifacts` names existing files and writes none, so its entries merge by lineage only.
 * - Once any call selected files (a sandbox call declared its deliverables, or `present_artifacts` named a version),
 *   a sandbox document nobody selected is a draft: it leaves the cards and counts as a work file, as the finished
 *   payload's `work_files` counts it.
 *
 * Every other saved file (sandbox outputs, query results) counts as a work file; slide previews belong to their deck
 * and count as nothing. Entries without a kind come from older servers and show nothing. When the Turn ends, the
 * answer's own file list replaces these cards.
 */
import type { StepOutputArtifact } from "@/components/chat/step-list/types";

import type { Step } from "./turn-store";

export interface LiveFileCard {
  /** The file's lineage (its first version's id), or its own id. */
  key: string;
  output: StepOutputArtifact;
  updated: boolean;
}

export interface LiveTurnOutputs {
  files: LiveFileCard[];
  workFiles: number;
}

const NOT_COUNTED = new Set(["deck_preview", "user_upload"]);
const SANDBOX_STEP = "python_sandbox";
const PRESENT_STEP = "present_artifacts";

function rootOf(output: StepOutputArtifact): string {
  return output.lineageId ?? output.artifactId;
}

/** The lineage roots of every file any call selected; an id the steps never reported counts as its own root. */
function selectedRoots(steps: readonly Step[]): Set<string> {
  const roots = new Map<string, string>();
  for (const step of steps) {
    for (const output of step.outputArtifacts ?? []) roots.set(output.artifactId, rootOf(output));
  }
  const selected = new Set<string>();
  for (const step of steps) {
    for (const id of step.artifactSelection ?? []) selected.add(roots.get(id) ?? id);
  }
  return selected;
}

export function liveTurnOutputs(steps: readonly Step[] | undefined): LiveTurnOutputs {
  const all = steps ?? [];
  const selected = selectedRoots(all);
  const cards: LiveFileCard[] = [];
  const byLineage = new Map<string, number>();
  const byCopy = new Map<string, number>();
  const work = new Set<string>();
  // Files a `present_artifacts` step named: it saved none of them, so a replaced one is no work file of this Turn.
  const presented = new Set<string>();
  for (const step of all) {
    // The union names the tools the trace renders specially; the wire carries every tool name.
    const tool: string | null = step.toolName;
    for (const output of step.outputArtifacts ?? []) {
      if (!output.kind || NOT_COUNTED.has(output.kind)) continue;
      if (output.kind !== "deliverable" || output.dataRole === "stdout") {
        work.add(output.artifactId);
        continue;
      }
      const root = rootOf(output);
      if (selected.size > 0 && tool === SANDBOX_STEP && !selected.has(root)) {
        work.add(output.artifactId);
        continue;
      }
      const copy = tool === PRESENT_STEP
        ? null
        : JSON.stringify([step.subagentId ?? "", output.filename ?? "", output.mime ?? "", output.path ?? ""]);
      let index = byLineage.get(root) ?? (copy === null ? undefined : byCopy.get(copy));
      if (index === undefined) {
        index = cards.length;
        cards.push({ key: root, output, updated: (output.versionNo ?? 1) > 1 });
      } else if (cards[index].output.artifactId !== output.artifactId) {
        // The shown copy was an earlier copy of this file, saved but no longer shown: a work file, as at the end.
        if (!presented.has(cards[index].output.artifactId)) work.add(cards[index].output.artifactId);
        cards[index] = { key: cards[index].key, output, updated: true };
      }
      if (copy === null) presented.add(output.artifactId);
      byLineage.set(root, index);
      if (copy !== null) byCopy.set(copy, index);
    }
  }
  for (const card of cards) work.delete(card.output.artifactId);
  return { files: cards, workFiles: work.size };
}
