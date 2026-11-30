// @vitest-environment node
/**
 * Create Agent through @Coach: the Chat page is too large to render in a unit test, so lock the wiring between
 * the tested pieces (agentCreationPanel, prepareCoachCreationPrefill, draftConnectionKind) and the page here.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const page = readFileSync(join(__dirname, "..", "app/(app)/page.tsx"), "utf8");

function block(start: string, end: string): string {
  const from = page.indexOf(start);
  expect(from).toBeGreaterThan(-1);
  const to = page.indexOf(end, from);
  expect(to).toBeGreaterThan(from);
  return page.slice(from, to);
}

describe("Create Agent through @Coach page wiring", () => {
  it("the entry decides the panel with agentCreationPanel and enters creation mode only when it stays closed", () => {
    const entry = block("onStartCreation: (purpose) => {", "\n  });");
    expect(entry).toContain('const panel = agentCreationPanel("entry", coachCreationAdmitted);');
    expect(entry).toContain("openAgentCreationPanel(panel);");
    expect(entry).toContain('if (panel === "closed") enterAgentCreation(purpose);');
    // Mutation: open the card unconditionally on entry → the right panel pops open again.
    expect(entry).not.toContain("setSubagentCardOpen(true)");
  });

  it("the links below the composer open a listed draft, the chooser, or a new empty draft", () => {
    const hint = block("<AgentCreationComposerHint", "/>");
    expect(hint).toContain("onOpenDraft={(draftId) => void openAgentCanvas({ purpose_hint: null, draft_id: draftId, draft_status: null, draft_title: null })}");
    expect(hint).toContain('onShowAllDrafts={() => openAgentCreationPanel(agentCreationPanel("show_drafts", true))}');
    expect(hint).toContain('onNewDraft={() => openAgentCreationPanel(agentCreationPanel("new_draft", true))}');
    const open = block("const openAgentCreationPanel = (panel: AgentCreationPanel) => {", "\n  };");
    expect(open).toContain('const chooser = panel === "chooser";');
    expect(open).toContain("setSubagentEntryChooser(chooser);");
    // A new empty draft is the unified chooser's 新建草稿 path: no chooser, no intent card, then the manual bootstrap.
    expect(open).toContain("setSubagentEntryIntent(chooser);");
    expect(open).toContain("setSubagentCardOpen(true);");
    expect(page).toMatch(/subagentEntryIntent && unifiedDraftEnabled \? \([\s\S]*?\) : subagentEntryIntent \? \([\s\S]*?\) : unifiedDraftEnabled \? \(\s*<SubagentManualDraftBootstrap/);
  });

  it("an ?agent_draft= deep link still opens exactly that draft", () => {
    const restore = block("onRestoreDraft: (draftId) => {", "},");
    expect(restore).toContain("void openAgentCanvas({ purpose_hint: null, draft_id: draftId, draft_status: null, draft_title: null });");
  });

  it("the prefill goes through the catalog-resolved @Coach reference, never a hand-built node", () => {
    const request = block("const requestCoachPrefill = async", "\n  };");
    expect(request).toContain("prepareCoachCreationPrefill({");
    expect(request).not.toContain('type: "reference"');
  });

  it("the submission capture and the connection line share sendCarriesDraftBinding", () => {
    const capture = block("const captureCanvasSubmissionWire = ", "if (activeCanvasSelection?.kind === \"resource\")");
    expect(capture).toContain("sendCarriesDraftBinding({");
    expect(capture).not.toContain("startCarriesDraftBinding(");
    const line = block("const draftConnection = selectedAgentObject ? draftConnectionKind({", "}) : \"none\";");
    expect(line).toContain("bound: draftChatPresentationConnected");
    expect(line).toContain("referenceInput: activeComposerShape?.referenceInput ?? null");
    expect(line).toContain("planningMode: planningWireMode(");
  });
});
