import { describe, expect, it, vi } from "vitest";
import type { ComposerDraftControl } from "@/components/chat/v2-composer";
import { prefillHomeComposer } from "./home-prefill";

function control(input: { text?: string; hasAttachments?: boolean; hasInputDocument?: boolean }): ComposerDraftControl {
  return {
    discardForNewWork: vi.fn(),
    stageDocumentRevision: vi.fn(),
    requestReplay: vi.fn(),
    appendQuote: vi.fn(),
    readInput: () => ({ text: input.text ?? "", hasAttachments: input.hasAttachments ?? false, hasInputDocument: input.hasInputDocument ?? false }),
  } as unknown as ComposerDraftControl;
}

describe("prefillHomeComposer", () => {
  it("stages the text into an empty composer", () => {
    const stage = vi.fn();
    expect(prefillHomeComposer(control({ text: "  " }), "Plan the launch", stage)).toBe("applied");
    expect(stage).toHaveBeenCalledWith("Plan the launch");
  });

  it("stages the text before the composer has mounted", () => {
    const stage = vi.fn();
    expect(prefillHomeComposer(null, "Plan the launch", stage)).toBe("applied");
    expect(stage).toHaveBeenCalledWith("Plan the launch");
  });

  it("keeps unsent text, attachments and input documents", () => {
    for (const input of [{ text: "draft" }, { hasAttachments: true }, { hasInputDocument: true }]) {
      const stage = vi.fn();
      expect(prefillHomeComposer(control(input), "Plan the launch", stage)).toBe("occupied");
      expect(stage).not.toHaveBeenCalled();
    }
  });
});
