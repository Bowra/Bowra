import { describe, expect, it } from "vitest";

import type { StepOutputArtifact } from "@/components/chat/step-list/types";

import { liveTurnOutputs } from "./live-turn-outputs";
import type { Step } from "./turn-store";

// Extra fields are loose: the wire carries tool names (present_artifacts, canvas_export) outside the ToolName union.
const step = (outputs: StepOutputArtifact[], extra: Record<string, unknown> = {}) =>
  ({ outputArtifacts: outputs, ...extra }) as unknown as Step;
const sandbox = (outputs: StepOutputArtifact[], extra: Record<string, unknown> = {}) =>
  step(outputs, { toolName: "python_sandbox", subagentId: "sub_a", ...extra });
const html = (artifactId: string, filename: string, extra: Partial<StepOutputArtifact> = {}): StepOutputArtifact => ({
  artifactId,
  filename,
  mime: "text/html",
  kind: "deliverable",
  ...extra,
});

describe("liveTurnOutputs (chat running state R2.1, R2.3)", () => {
  it("shows a delivered file as soon as it is saved and updates the same card for its next version", () => {
    const out = liveTurnOutputs([
      step([{ artifactId: "art_v1", filename: "deck.pptx", kind: "deliverable", lineageId: "art_v1", versionNo: 1 }]),
      step([{ artifactId: "art_csv", filename: "sales.csv", kind: "sandbox_output" }]),
      step([{ artifactId: "art_v2", filename: "deck.pptx", kind: "deliverable", lineageId: "art_v1", versionNo: 2 }]),
    ]);
    expect(out.files.map((card) => [card.key, card.output.artifactId, card.updated])).toEqual([["art_v1", "art_v2", true]]);
    // The replaced first version is saved but no longer shown, as the finished payload's work_files counts it.
    expect(out.workFiles).toBe(2);
  });

  it("shows one card per file a helper rewrote, as the answer does (116 s_21d215e6e458)", () => {
    const steps = [
      ...Array.from({ length: 32 }, (_, index) => sandbox([html(`art_final_${index}`, "zhenghe_final.html")])),
      ...["zhenghe.html", "orig.html", "three_tail.html", "part_head.html", "three_open.html", "doc.html"].map((name, index) =>
        sandbox([html(`art_other_${index}`, name)]),
      ),
    ];
    const out = liveTurnOutputs(steps);
    expect(out.files).toHaveLength(7);
    expect(out.files[0]).toMatchObject({ key: "art_final_0", updated: true });
    expect(out.files[0].output.artifactId).toBe("art_final_31");
    expect(out.workFiles).toBe(31);
  });

  it("drops undeclared sandbox drafts once a call declares its result", () => {
    const out = liveTurnOutputs([
      sandbox([html("art_draft", "draft.html")]),
      sandbox([html("art_page", "page.html")], { artifactSelection: ["art_page"] }),
    ]);
    expect(out.files.map((card) => card.output.artifactId)).toEqual(["art_page"]);
    expect(out.workFiles).toBe(1);
  });

  it("keeps files of other producers and every version of a selected file's lineage", () => {
    const out = liveTurnOutputs([
      step([{ artifactId: "art_export", filename: "report.pdf", kind: "deliverable" }], { toolName: "canvas_export" }),
      sandbox([html("art_p1", "page.html", { lineageId: "art_p1" })]),
      sandbox([html("art_p2", "page.html", { lineageId: "art_p1", versionNo: 2 })], { artifactSelection: ["art_p1"] }),
    ]);
    expect(out.files.map((card) => card.output.artifactId)).toEqual(["art_export", "art_p2"]);
  });

  it("keeps same-name files of different helpers and of different declared folders apart", () => {
    const out = liveTurnOutputs([
      sandbox([html("art_a", "index.html")]),
      sandbox([html("art_b", "index.html")], { subagentId: "sub_b" }),
      sandbox([html("art_c", "index.html", { path: "site/a/index.html" })]),
      sandbox([html("art_d", "index.html", { path: "site/b/index.html" })]),
    ]);
    expect(out.files.map((card) => card.output.artifactId)).toEqual(["art_a", "art_b", "art_c", "art_d"]);
  });

  it("does not let a presentation of an older version hide the newer one", () => {
    const out = liveTurnOutputs([
      sandbox([html("art_v1", "page.html", { lineageId: "art_v1" })]),
      sandbox([html("art_v2", "page.html", { lineageId: "art_v1", versionNo: 2 })]),
      step([html("art_v1", "page.html", { lineageId: "art_v1" })], { toolName: "present_artifacts", artifactSelection: ["art_v1"] }),
    ]);
    expect(out.files.map((card) => card.output.artifactId)).toEqual(["art_v1"]);
    expect(liveTurnOutputs([
      step([html("art_old", "page.html", { lineageId: "art_old" })], { toolName: "present_artifacts" }),
      sandbox([html("art_new", "page.html", { lineageId: "art_old", versionNo: 2 })]),
    ]).workFiles).toBe(0);
  });

  it("marks a new version of a file from an earlier Turn as updated", () => {
    const out = liveTurnOutputs([step([{ artifactId: "art_v3", filename: "page.html", kind: "deliverable", lineageId: "art_v1", versionNo: 3 }])]);
    expect(out.files[0]).toMatchObject({ key: "art_v1", updated: true });
  });

  it("counts work files once, leaves slide previews, uploads and unlabelled entries out", () => {
    const out = liveTurnOutputs([
      step([
        { artifactId: "art_out", kind: "tool_data", dataRole: "stdout" },
        { artifactId: "art_slide", kind: "deck_preview" },
        { artifactId: "art_up", kind: "user_upload" },
        { artifactId: "art_old_server", filename: "x.html" },
      ]),
      step([{ artifactId: "art_out", kind: "tool_data", dataRole: "stdout" }]),
    ]);
    expect(out).toEqual({ files: [], workFiles: 1 });
  });

  it("is empty before any step saved a file", () => {
    expect(liveTurnOutputs(undefined)).toEqual({ files: [], workFiles: 0 });
  });
});
