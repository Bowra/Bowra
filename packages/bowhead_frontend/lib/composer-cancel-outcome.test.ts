// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  composerStopResult,
  shouldApplyComposerCancellation,
  shouldClearComposerCancellation,
} from "./composer-cancel-outcome";

const acceptedPresent = {
  status: "cancelled",
  ack: "accepted",
  target_state: "present",
  durable: true,
} as const;

describe("shouldApplyComposerCancellation", () => {
  it("applies only an exact durable cancelled outcome", () => {
    expect(
      shouldApplyComposerCancellation(acceptedPresent),
    ).toBe(true);
    expect(
      shouldApplyComposerCancellation({ ...acceptedPresent, durable: false }),
    ).toBe(false);
  });

  it("keeps SSE open when a late Stop loses to a durable terminal Turn", () => {
    const noop = {
      ...acceptedPresent,
      status: "noop",
      ack: "rejected",
    } as const;
    expect(shouldApplyComposerCancellation(noop)).toBe(false);
    expect(shouldClearComposerCancellation(noop)).toBe(true);
  });

  it("clears an accepted receipt whose target Turn has been erased", () => {
    const erased = { ...acceptedPresent, target_state: "erased" } as const;
    expect(shouldApplyComposerCancellation(erased)).toBe(false);
    expect(shouldClearComposerCancellation(erased)).toBe(true);
  });
});

describe("composerStopResult", () => {
  it("takes effect whether the Stop's own terminal frame or its response arrives first", () => {
    // 116, 1.8.35: the same accepted Stop restored the question in one order and nothing in the other.
    expect(composerStopResult(acceptedPresent, true)).toBe("took_effect");
    expect(composerStopResult(acceptedPresent, false)).toBe("pending_terminal");
  });

  it("is not applied when the Turn had already ended or was erased", () => {
    expect(composerStopResult({ ...acceptedPresent, status: "noop", ack: "rejected" }, true)).toBe("not_applied");
    expect(composerStopResult({ ...acceptedPresent, target_state: "erased" }, false)).toBe("not_applied");
    expect(composerStopResult({ ...acceptedPresent, durable: false }, true)).toBe("not_applied");
  });
});
