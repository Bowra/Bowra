"use client";

/**
 * folded-notes — Lead's text inside the running view (chat running state PRD R1.9, spike §6.3; revised 2026-12-06).
 *
 * Lead writes several text segments in a Turn. Most are written before or between steps: a dispatch note, a
 * finding on the way ("字段已经确认了…现在让计算智能体去跑实际数据。"). That is Lead talking to the reader:
 *
 *   · While the Turn runs, waits for the reader (a question or a confirmation), or ends without an answer (failed,
 *     stopped), it stays in the text flow at full size: nothing replaces it.
 *   · Once the Turn has completed with an answer (`settled`), it folds into the card as a Bowhead note at its place
 *     in time, so the finished message is the summary row and the answer.
 *   · A draft (a segment whose next step is Lead's delivery check, `review_delivery`) folds as soon as the check
 *     starts, labelled "初稿"; it reads "已被下面的回答替换" once the answer replaces it. A note that repeats the
 *     answer reads the same, so the reader never sees the same words twice.
 *   · The open segment (no step after it yet) streams in the flow; the last segment is the answer.
 *   · `narrative_superseded` withdraws the answer, never interim text that is still in the flow (`interim`).
 *
 * Lead's reasoning (`thinking` beats, in-Turn output spike §3) follows what it led to: before text it goes wherever that
 * text goes, right before its note; before Tool calls only, it folds as a note before that step when text there would
 * fold (the Turn settled, or the step is the delivery check). Before the answer of a settled Turn with a card it is the
 * last note of Lead's last run ("写回答"); without a card (a direct answer) it stays above the answer.
 *
 * Built from beats and the terminal status alone, so live, reloaded and replayed Turns agree.
 */
import { createContext, useContext, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { MessageSquareText as LucideMessage } from "lucide-react";

import { LucideGlyph } from "@/components/icon-refresh";
import type { TurnBeat } from "@/lib/turn-store";

import { LeadNarrative, stripInternalMarkers } from "./LeadNarrative";
import { stepDisplayName } from "./step-name";
import { ThinkingGlyph, ThinkingText, thinkingDoneLabel } from "./ThinkingBlock";
import type { StepView } from "./types";

export interface FoldedNote {
  /** Beat position + segment id: segment ids can repeat after plan, lite or draft beats. */
  key: string;
  text: string;
  /** The step that follows the note; the note sits right before it. */
  beforeStepId: string;
  /** Followed by Lead's delivery check: a draft of the answer. Otherwise interim text of a settled Turn. */
  draft: boolean;
  /** Repeats the answer, which is shown below. */
  replaced: boolean;
  /** Lead's reasoning for one model call, with what it led to when that is a step or the answer. */
  thinking?: { elapsedMs: number; leadsTo?: ThinkingLeadsTo };
}

export type ThinkingLeadsTo = { kind: "answer" } | { kind: "step"; label: string };

/** `beforeStepId` of a note that ends Lead's last run (no step follows it). */
export const NOTE_AT_RUN_END = "";

export interface FoldResult {
  notes: FoldedNote[];
  /** The narrative beats that are now notes; the text flow leaves them out. */
  folded: ReadonlySet<TurnBeat>;
  /**
   * Lead's interim text that stays in the text flow (the Turn is not settled): segments a later step follows that
   * are not drafts. The withdrawn-narrative flag (`narrative_superseded`), which concerns the answer, never hides them.
   */
  interim: ReadonlySet<TurnBeat>;
}

const EMPTY_FOLD: FoldResult = { notes: [], folded: new Set(), interim: new Set() };

export interface FoldAnswer {
  /**
   * The Turn's final answer exists (the Turn ended). While a Turn runs the runner's text accumulates every Lead
   * segment, so it is no answer to compare against; the answer dedup waits for the end for the same reason.
   */
  hasAnswer: boolean;
  /** The backend withdrew Lead's narrative (`narrative_superseded`): a draft was replaced by the answer. */
  superseded: boolean;
  /** Whether a segment's text repeats the answer (the answer dedup's own test). */
  repeatsAnswer: (beat: Extract<TurnBeat, { kind: "narrative" }>) => boolean;
  /**
   * The Turn completed with an answer. Until then (running, waiting for the reader, failed, stopped, no answer)
   * interim text stays in the flow; afterwards it folds into the card with the drafts.
   */
  settled: boolean;
}

/** Drafts fold into the card at once; other interim text folds once the Turn has settled, and stays in the flow until then. */
export function foldNarrative(beats: readonly TurnBeat[], steps: readonly StepView[], answer: FoldAnswer): FoldResult {
  const stepById = new Map(steps.map((step) => [step.stepId, step]));
  const nextStepAt = (from: number): number => {
    for (let j = from + 1; j < beats.length; j += 1) if (beats[j].kind === "step") return j;
    return -1;
  };
  const noteOf = new Map<TurnBeat, FoldedNote>();
  const interim = new Set<TurnBeat>();
  for (let i = 0; i < beats.length; i += 1) {
    const beat = beats[i];
    if (beat.kind !== "narrative" || beat.text.trim() === "") continue;
    const nextIndex = nextStepAt(i);
    if (nextIndex < 0) continue;
    const next = beats[nextIndex] as Extract<TurnBeat, { kind: "step" }>;
    const draft = stepById.get(next.stepId)?.toolName === "review_delivery";
    if (!draft && !answer.settled) {
      interim.add(beat);
      continue;
    }
    // Lead writing again after its delivery check is the rewrite that replaces the draft, before the Turn ends.
    const rewritten = draft && beats.some((later, j) => j > nextIndex && later.kind === "narrative" && later.text.trim() !== "");
    noteOf.set(beat, {
      key: `${i}:${beat.segId}`,
      text: beat.text,
      beforeStepId: next.stepId,
      draft,
      replaced: rewritten || (answer.hasAnswer && ((draft && answer.superseded) || answer.repeatsAnswer(beat))),
    });
  }
  const notes: FoldedNote[] = [];
  const folded = new Set<TurnBeat>();
  for (let i = 0; i < beats.length; i += 1) {
    const beat = beats[i];
    const note = noteOf.get(beat);
    if (note) {
      notes.push(note);
      folded.add(beat);
      continue;
    }
    if (beat.kind !== "thinking" || beat.text.trim() === "") continue;
    const place = thinkingPlace(beats, i);
    if (!place) continue;
    notes.push({
      key: `${i}:${beat.key}`,
      text: beat.text,
      beforeStepId: place.beforeStepId,
      draft: false,
      replaced: false,
      thinking: { elapsedMs: beat.elapsedMs, ...(place.leadsTo ? { leadsTo: place.leadsTo } : {}) },
    });
    folded.add(beat);
  }
  return notes.length > 0 || interim.size > 0 ? { notes, folded, interim } : EMPTY_FOLD;

  /** Where the reasoning at `index` folds to, or null when it stays in the flow. */
  function thinkingPlace(all: readonly TurnBeat[], index: number): { beforeStepId: string; leadsTo?: ThinkingLeadsTo } | null {
    const hasCard = steps.length > 0;
    for (let j = index + 1; j < all.length; j += 1) {
      const target = all[j];
      if (target.kind === "narrative") {
        if (target.text.trim() === "") continue;
        const targetNote = noteOf.get(target);
        if (targetNote) return { beforeStepId: targetNote.beforeStepId };
        // The last text of a settled Turn is the answer.
        return !interim.has(target) && nextStepAt(j) < 0 && answer.settled && hasCard
          ? { beforeStepId: NOTE_AT_RUN_END, leadsTo: { kind: "answer" } }
          : null;
      }
      if (target.kind === "step") {
        const step = stepById.get(target.stepId);
        if (!answer.settled && step?.toolName !== "review_delivery") return null;
        const label = step ? stepDisplayName(step, false) : "";
        return { beforeStepId: target.stepId, ...(label ? { leadsTo: { kind: "step" as const, label } } : {}) };
      }
      if (target.kind === "answer") {
        return answer.settled && hasCard ? { beforeStepId: NOTE_AT_RUN_END, leadsTo: { kind: "answer" } } : null;
      }
    }
    return null;
  }
}

const FoldedNotesContext = createContext<readonly FoldedNote[]>([]);

export function FoldedNotesProvider({ notes, children }: { notes: readonly FoldedNote[]; children: ReactNode }) {
  return <FoldedNotesContext.Provider value={notes}>{children}</FoldedNotesContext.Provider>;
}

export function useFoldedNotes(): readonly FoldedNote[] {
  return useContext(FoldedNotesContext);
}

/** The note's first readable line, for the collapsed row. */
function firstLine(text: string): string {
  const plain = stripInternalMarkers(text).replace(/[*_`#>]+/g, "").trim();
  return plain.split(/\n+/).map((line) => line.trim()).find(Boolean) ?? "";
}

/** One folded note: "Bowhead" is the group or block it sits in; the row shows its first line and opens in place. */
export function FoldedNoteRow({ note }: { note: FoldedNote }) {
  const t = useTranslations("step_list");
  const [open, setOpen] = useState(false);
  const thinking = note.thinking;
  const text = note.replaced ? t("note_replaced") : firstLine(note.text);
  const label = thinking
    ? [
      thinkingDoneLabel(thinking.elapsedMs, t),
      thinking.leadsTo ? (thinking.leadsTo.kind === "answer" ? t("thinking_leads_answer") : thinking.leadsTo.label) : "",
    ].filter(Boolean).join(" · ")
    : note.draft ? `${t("note_draft")} · ${text}` : text;
  return (
    <div
      className="bh-note"
      data-row-kind={thinking ? "thinking" : "note"}
      data-note-replaced={note.replaced ? "1" : undefined}
    >
      <div className="bh-note__row">
        <span className="bh-note__glyph" aria-hidden>
          {thinking ? <ThinkingGlyph /> : <LucideGlyph icon={LucideMessage} size={13} aria-hidden />}
        </span>
        <span className="bh-note__lab">{label}</span>
        <button type="button" className="bh-note__toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? t("note_collapse") : t("note_expand")}
        </button>
      </div>
      {open ? (
        <div className="bh-note__body">
          {thinking ? <ThinkingText text={note.text} /> : <LeadNarrative text={note.text} isStreaming={false} size={13} />}
        </div>
      ) : null}
    </div>
  );
}
