"use client";

/**
 * Lead's reasoning in the conversation (in-Turn output spike §3, running-state canvas page 思考过程).
 *
 * One block per model call, raw and unchanged. While the call reasons it shows "正在思考 · N 秒" and the newest four
 * lines, scrolling up, with 展开 for everything so far. Once the call writes or calls a Tool it is one closed line,
 * "已思考 N 秒", that opens a scrolling box. Reasoning folded into the card uses the same line and box
 * (`FoldedNoteRow`). N is the server's reasoning time for the call.
 */
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Lightbulb as LucideLightbulb } from "lucide-react";

import { LucideGlyph } from "@/components/icon-refresh";
import { Button } from "@/components/ui/button";
import { ChatCardSpinner } from "@/components/ui/card";
import { Disclosure } from "@/components/ui/disclosure";
import type { TurnBeat } from "@/lib/turn-store";

import { formatElapsed } from "./format-elapsed";
import type { BandT } from "./RunGroups";

/** The live tail renders only the newest characters: four lines never need more, and the text can be 30,000 long. */
const LIVE_TAIL_CHARS = 1200;

/** "已思考 N 秒": a finished call reasoned for at least a moment. */
export function thinkingDoneLabel(elapsedMs: number, t: BandT): string {
  return t("thinking_done", { time: formatElapsed(Math.max(1000, elapsedMs), t) });
}

export function ThinkingGlyph() {
  return <LucideGlyph icon={LucideLightbulb} size={14} aria-hidden />;
}

/** The raw reasoning in a scrolling box, as opened from the closed line or from 展开. */
export function ThinkingText({ text }: { text: string }) {
  return (
    <div className="bh-think__box" data-testid="thinking-text">
      {text}
    </div>
  );
}

export function ThinkingBlock({ beat, live }: { beat: Extract<TurnBeat, { kind: "thinking" }>; live: boolean }) {
  const t = useTranslations("step_list");
  const [open, setOpen] = useState(false);
  if (!live) {
    return (
      <Disclosure
        className="bh-think"
        icon={<ThinkingGlyph />}
        summary={thinkingDoneLabel(beat.elapsedMs, t)}
        data-testid="thinking-done"
      >
        <ThinkingText text={beat.text} />
      </Disclosure>
    );
  }
  return (
    <div className="bh-think bh-think--live" data-testid="thinking-live">
      <div className="bh-think__head">
        <ChatCardSpinner small />
        <span className="bh-think__title">{t("thinking_live")}</span>
        {beat.elapsedMs >= 1000 ? <span className="bh-think__time">{formatElapsed(beat.elapsedMs, t)}</span> : null}
        <Button variant="plain" size="sm" className="bh-think__toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? t("note_collapse") : t("note_expand")}
        </Button>
      </div>
      {open ? (
        <ThinkingText text={beat.text} />
      ) : (
        <div className="bh-think__tail" aria-hidden>
          <div className="bh-think__tail-in">{beat.text.slice(-LIVE_TAIL_CHARS)}</div>
        </div>
      )}
    </div>
  );
}
