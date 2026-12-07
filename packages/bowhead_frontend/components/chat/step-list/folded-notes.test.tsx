import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent } from "@testing-library/react";

import { renderIntl } from "@/__tests__/intl-render";
import type { TurnBeat } from "@/lib/turn-store";

import { FoldedNoteRow, foldNarrative, type FoldAnswer } from "./folded-notes";
import type { StepView } from "./types";

afterEach(() => cleanup());

const narrative = (segId: string, text: string): TurnBeat => ({ kind: "narrative", segId, text });
const stepBeat = (stepId: string): TurnBeat => ({ kind: "step", stepId });
const view = (stepId: string, toolName: StepView["toolName"]): StepView =>
  ({ stepId, parentStepId: null, concurrencyGroupId: null, stepType: "tool_run", toolName, headerZh: "", state: "done" });
const noAnswer: FoldAnswer = { hasAnswer: false, superseded: false, repeatsAnswer: () => false, settled: false };
const settledAnswer: FoldAnswer = { hasAnswer: true, superseded: false, repeatsAnswer: () => false, settled: true };

describe("foldNarrative (chat running state R1.9)", () => {
  const beats = [
    narrative("a", "我先查一下数据。"), stepBeat("q"), narrative("b", "数据查好了，开始汇总。"), stepBeat("c"),
    narrative("d", "初步结论……"), stepBeat("review"), narrative("e", "结论如下……"),
  ];
  const steps = [view("q", "bi_query"), view("c", "python_sandbox"), view("review", "review_delivery")];

  it("keeps interim text in the flow until the Turn settles, and folds a draft at once", () => {
    const { notes, folded, interim } = foldNarrative(beats, steps, noAnswer);
    expect(notes.map((note) => [note.text, note.beforeStepId, note.draft])).toEqual([["初步结论……", "review", true]]);
    expect([...folded]).toEqual([beats[4]]);
    expect([...interim]).toEqual([beats[0], beats[2]]);
    // The final segment is the answer: neither a note nor interim text.
    expect(folded.has(beats[6]) || interim.has(beats[6])).toBe(false);
  });

  it("folds interim text into the card once the Turn completed with an answer", () => {
    const { notes, interim } = foldNarrative(beats, steps, settledAnswer);
    expect(notes.map((note) => [note.text, note.beforeStepId, note.draft])).toEqual([
      ["我先查一下数据。", "q", false],
      ["数据查好了，开始汇总。", "c", false],
      ["初步结论……", "review", true],
    ]);
    expect(interim.size).toBe(0);
  });

  it("marks a draft replaced once the answer exists and the narrative was withdrawn", () => {
    const shortBeats = [narrative("a", "我先查一下数据。"), stepBeat("q"), narrative("b", "初步结论……"), stepBeat("review")];
    const shortSteps = [view("q", "bi_query"), view("review", "review_delivery")];
    const withdrawn: FoldAnswer = { hasAnswer: true, superseded: true, repeatsAnswer: () => false, settled: false };
    const { notes, interim } = foldNarrative(shortBeats, shortSteps, withdrawn);
    expect(notes.map((note) => note.replaced)).toEqual([true]);
    // The withdrawn flag concerns the answer: the lead-in stays interim text.
    expect(interim.has(shortBeats[0])).toBe(true);
    // Settled, the lead-in folds as an ordinary note; the flag still only replaces the draft.
    expect(foldNarrative(shortBeats, shortSteps, { ...withdrawn, settled: true }).notes.map((note) => note.replaced)).toEqual([false, true]);
    // Before the answer starts nothing is replaced yet.
    expect(foldNarrative(shortBeats, shortSteps, { ...withdrawn, hasAnswer: false }).notes.map((note) => note.replaced)).toEqual([false]);
  });

  it("marks a note that repeats the answer as replaced", () => {
    const repeats: FoldAnswer = { ...settledAnswer, repeatsAnswer: (beat) => beat.text.includes("门店 A") };
    const draftBeats = [narrative("a", "门店 A 营业额最高。"), stepBeat("review")];
    expect(foldNarrative(draftBeats, [view("review", "review_delivery")], repeats).notes[0].replaced).toBe(true);
    const leadIn = [narrative("a", "门店 A 营业额最高，我再核对一下。"), stepBeat("q")];
    expect(foldNarrative(leadIn, [view("q", "bi_query")], repeats).notes[0].replaced).toBe(true);
  });
});

describe("FoldedNoteRow", () => {
  const note = { key: "0:a", text: "**初步结论**\n\n- 门店 A 最高\n- 门店 B 次之", beforeStepId: "review", draft: true, replaced: false };

  it("shows the first line, labels a draft, and opens the full text in place", () => {
    const { container, getByRole } = renderIntl(<FoldedNoteRow note={note} />);
    expect(container.textContent).toContain("初步结论");
    expect(container.textContent).not.toContain("门店 B 次之");
    const toggle = getByRole("button");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(container.textContent).toContain("门店 B 次之");
  });

  it("shows no text of a replaced note, so the answer's words never appear twice", () => {
    const { container } = renderIntl(<FoldedNoteRow note={{ ...note, replaced: true }} />);
    expect(container.querySelector('[data-note-replaced="1"]')).toBeTruthy();
    expect(container.textContent).not.toContain("初步结论");
  });
});

describe("foldNarrative while the Turn runs", () => {
  it("marks a draft replaced once Lead writes again after its delivery check", () => {
    const beats = [narrative("a", "初步结论……"), stepBeat("review"), narrative("b", "复核后的结论……")];
    const [note] = foldNarrative(beats, [view("review", "review_delivery")], noAnswer).notes;
    expect(note).toMatchObject({ draft: true, replaced: true });
    // Positive control: before the rewrite starts, the draft is not replaced yet.
    expect(foldNarrative(beats.slice(0, 2), [view("review", "review_delivery")], noAnswer).notes[0].replaced).toBe(false);
  });
});
