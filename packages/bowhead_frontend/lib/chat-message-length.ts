/**
 * Length of a chat message as the gateway measures it (long-user-input design S2).
 *
 * The gateway refuses a message over `_MAX_CHAT_MESSAGE_LENGTH` (routes/chat.py, 10,000) with `message_too_long`,
 * counting Python `len()` of the exact string sent: Unicode code points, so an emoji is one character, where a
 * JavaScript `.length` counts it as two. The composer shows a count from `CHAT_MESSAGE_COUNTER_FROM` and blocks a
 * send over the limit before the request; the gateway's check stays as the backstop.
 */
export const CHAT_MESSAGE_MAX_CHARS = 10_000;

/** The composer shows the count from this many characters. */
export const CHAT_MESSAGE_COUNTER_FROM = 8_000;

/** Characters as the gateway counts them: Unicode code points. */
export function countMessageCharacters(text: string): number {
  return Array.from(text).length;
}
