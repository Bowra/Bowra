"use client";

import { useTranslations } from "next-intl";
import { CharIcon } from "@/components/char-icon";
import { ExpandableText } from "@/components/ui/expandable-text";
import { formatMessageTime } from "@/lib/locale";


/**
 * The acknowledgement's server time in the interface locale, formatted like every chat byline
 * ({@link formatMessageTime}); empty when the event carries no time or an unreadable one, so the byline leaves
 * the segment out instead of showing a blank.
 */
export function formatSteerTime(ts: string | null | undefined, locale: string, now?: Date): string {
  return formatMessageTime(ts, locale, { now });
}

export interface SteerMessageProps {
  who: string;
  /** Formatted time of the interjection; omitted from the byline when empty. */
  time: string;
  text: string;
  /** Emoji used as the bot's "got it" ack — defaults to 🤝. */
  emoji?: string;
  /** Accessible label for the emoji ack. */
  emojiLabel?: string;
  /** Short text shown beside the emoji (e.g. "收到"). */
  ackText?: string;
  /**
   * Whether to show the acknowledgement pill. A queued instruction shows it; an
   * instruction the running answer already took is part of the Turn and has none.
   */
  showAck?: boolean;
  compact?: boolean;
}

export function SteerMessage({
  who,
  time,
  text,
  emoji = "🤝",
  emojiLabel,
  ackText,
  showAck = true,
  compact = false,
}: SteerMessageProps) {
  const tStep = useTranslations("step_list");
  const resolvedEmojiLabel = emojiLabel ?? tStep("steer_ack");
  return (
    <div
      style={{
        position: "relative",
        margin: "4px 0 8px",
        padding: compact ? "10px 14px" : "12px 16px",
        background: "var(--c-surface-2)",
        border: `1px dashed var(--c-line)`,
        borderRadius: 12,
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-end",
      }}
    >
      {showAck ? (
      <span
        aria-label={resolvedEmojiLabel}
        title={resolvedEmojiLabel}
        style={{
          position: "absolute",
          top: -10,
          right: 14,
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          background: "var(--c-surface)",
          border: `1px solid var(--c-line)`,
          borderRadius: 999,
          padding: "2px 9px 2px 8px",
          fontFamily: "var(--f-sans)",
          fontSize: "0.71875rem",
          color: "var(--c-ink-2)",
          boxShadow: "0 1px 0 rgba(20,15,10,0.04)",
        }}
      >
        <span style={{ fontSize: "0.8125rem", lineHeight: 1 }}><CharIcon ch={emoji} /></span>
        {ackText ? (
          <span
            style={{
              fontFamily: "var(--f-mono)",
              fontSize: "0.6875rem",
              color: "var(--c-ink-4)",
              letterSpacing: "0.02em",
            }}
          >
            {ackText}
          </span>
        ) : null}
      </span>
      ) : null}
      <div
        style={{
          fontFamily: "var(--f-mono)",
          fontSize: "0.6875rem",
          color: "var(--c-ink-4)",
          letterSpacing: "0.04em",
          marginBottom: 4,
        }}
      >
        {/* 2026-11-08 dogfood F10: an empty time used to render "You · · interjected". */}
        {[who, time, tStep("steer_byline_suffix")].filter(Boolean).join(" · ")}
      </div>
      {/* Line breaks are kept, and an instruction over 16 lines folds to 12, like a sent message. */}
      <ExpandableText
        text={text}
        align="end"
        // Show less from the middle brings the box top back with the text: border, top padding, the 11 px mono
        // byline (16 px in JetBrains Mono) with the 4 px under it, and the acknowledgement pill 10 px above the box.
        scrollMarginTop={showAck ? "2.75rem" : "2.125rem"}
        style={{
          maxWidth: "100%",
          fontFamily: "var(--f-sans)",
          fontSize: compact ? "0.875rem" : "0.90625rem",
          color: "var(--c-ink)",
          fontWeight: 500,
          lineHeight: 1.5,
        }}
      />
    </div>
  );
}
