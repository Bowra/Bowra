import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ComposerDraftControl } from "@/components/chat/v2-composer";
import { agentCreationPanel, prepareCoachCreationPrefill } from "./agent-creation-coach";
import { referenceStartAddressesCoach } from "./coach-alignment-continue";
import { inputDocumentDisplayText } from "./composer-input-document";
import { getReferenceCatalog } from "./reference-catalog-api";

vi.mock("./reference-catalog-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./reference-catalog-api")>()),
  getReferenceCatalog: vi.fn(),
}));

const SCOPE = { userId: "u_1", teamId: "team_1", workspaceId: "ws_1", requestedSessionId: null, authSessionGeneration: "g1" };
const COACH = { kind: "agent", source_kind: "system", id: "system:agent-coach", version: "sha256:" + "a".repeat(64) } as const;
const LEAD_IN = "我想创建一个新的智能体，以下是我的要求：";

function page(items: unknown[]) {
  return { catalog_generation: "c1", input_schema_versions: [1], entry_support: [], groups: [{ id: "agents", items, error: null }], next_cursor: null } as never;
}

function coachItem(change: Record<string, unknown> = {}) {
  return { kind: "agent", source_kind: "system", id: "system:agent-coach", label: "Coach", summary: "", resource: COACH, availability: "baseline", reason_code: null, ...change };
}

function control(input: { text?: string; hasAttachments?: boolean; hasInputDocument?: boolean } = {}): ComposerDraftControl {
  return {
    discardForNewWork: async () => true,
    stageDocumentRevision: async () => ({ status: "stale" }),
    requestReplay: () => false,
    appendQuote: () => "quote_locked",
    readInput: () => ({ text: input.text ?? "", hasAttachments: input.hasAttachments ?? false, hasInputDocument: input.hasInputDocument ?? false }),
  };
}

function prepare(readControl: () => ComposerDraftControl | null, signal = new AbortController().signal) {
  return prepareCoachCreationPrefill({ readControl, scope: SCOPE, coachLabel: "Coach", text: LEAD_IN, signal });
}

describe("prepareCoachCreationPrefill", () => {
  // A braced body: a returned mock would run as this hook's teardown.
  beforeEach(() => { vi.mocked(getReferenceCatalog).mockReset(); });

  it("stages the reference node the @ picker inserts for Coach, followed by the lead-in, into an empty composer", async () => {
    const item = coachItem();
    vi.mocked(getReferenceCatalog).mockResolvedValue(page([item]));
    const result = await prepare(() => control());
    expect(result.status).toBe("staged");
    if (result.status !== "staged") return;
    // The picker (composer-reference-editor selectItem) inserts exactly this node from the catalog item.
    const pickerNode = { type: "reference", node_id: expect.any(String), resource: item.resource, label: item.label, parameters: {} };
    expect(result.document.nodes).toEqual([pickerNode, { type: "text", text: ` ${LEAD_IN}` }]);
    // An ordinary @ catalog query, the same one the @ menu makes.
    expect(vi.mocked(getReferenceCatalog).mock.calls[0][1]).toMatchObject({ trigger: "@", entryMode: "ordinary" });
    // A real Coach reference: the send reaches Coach and carries an open draft's binding.
    expect(referenceStartAddressesCoach(result.document)).toBe(true);
    expect(inputDocumentDisplayText(result.document)).toBe(`@Coach ${LEAD_IN}`);
  });

  it("keeps text, attachments or a reference the composer already holds and never reads the catalog", async () => {
    for (const input of [{ text: "my own request" }, { hasAttachments: true }, { hasInputDocument: true }]) {
      expect(await prepare(() => control(input))).toEqual({ status: "kept" });
    }
    expect(getReferenceCatalog).not.toHaveBeenCalled();
  });

  it("keeps what the Owner typed while the catalog was read", async () => {
    let current = control();
    vi.mocked(getReferenceCatalog).mockImplementation(async () => {
      current = control({ text: "typed meanwhile" });
      return page([coachItem()]);
    });
    expect(await prepare(() => current)).toEqual({ status: "kept" });
  });

  it("leaves an unmounted composer to guard its own prefill", async () => {
    vi.mocked(getReferenceCatalog).mockResolvedValue(page([coachItem()]));
    expect((await prepare(() => null)).status).toBe("staged");
  });

  it("reports Coach as unavailable when it can't be referenced or the catalog can't be read", async () => {
    vi.mocked(getReferenceCatalog).mockResolvedValue(page([coachItem({ availability: "unavailable", resource: null })]));
    expect(await prepare(() => control())).toEqual({ status: "unavailable" });
    vi.mocked(getReferenceCatalog).mockRejectedValue(new Error("catalog down"));
    expect(await prepare(() => control())).toEqual({ status: "unavailable" });
  });

  it("is stale once its request was aborted", async () => {
    const controller = new AbortController();
    vi.mocked(getReferenceCatalog).mockImplementation(async () => {
      controller.abort();
      return page([coachItem()]);
    });
    expect(await prepare(() => control(), controller.signal)).toEqual({ status: "stale" });
  });
});

describe("agentCreationPanel", () => {
  it("keeps the right panel closed on entry while Coach drafts, and opens the chooser as before without it", () => {
    expect(agentCreationPanel("entry", true)).toBe("closed");
    expect(agentCreationPanel("entry", false)).toBe("chooser");
  });

  it("opens the chooser for more drafts and a new empty draft for the form", () => {
    expect(agentCreationPanel("show_drafts", true)).toBe("chooser");
    expect(agentCreationPanel("new_draft", true)).toBe("new_draft");
  });
});
