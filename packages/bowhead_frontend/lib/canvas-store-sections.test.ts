// @vitest-environment node
// Section events must preserve delivered content, including updates received after reconnect.
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getCanvasSnapshot,
  onCanvasOpened,
  onSectionAdded,
  onSectionPatched,
  onSectionRemoved,
  onSectionsSuperseded,
  resetCanvas,
} from "./canvas-store";
import type { ReportSection } from "./types";

afterEach(() => {
  resetCanvas();
  vi.restoreAllMocks();
});

describe("canvas-store · section removed", () => {
  it("drops only the removed section", () => {
    onCanvasOpened({ canvas_id: "cv1", session_id: "s1" });
    onSectionAdded({ section: { id: "sec_new", kind: "narrative", markdown: "## Margins\n\nNew." } as never });
    onSectionAdded({ section: { id: "sec_old", kind: "narrative", markdown: "## Margins\n\nOld." } as never });

    onSectionRemoved({ section_id: "sec_old" });

    const ids = getCanvasSnapshot().sections.map((section) => (section as unknown as { id: string }).id);
    expect(ids).toEqual(["sec_new"]);
  });

  it("ignores an id the Canvas does not hold", () => {
    onCanvasOpened({ canvas_id: "cv1", session_id: "s1" });
    onSectionAdded({ section: { id: "sec_a", kind: "narrative", markdown: "A" } as never });

    onSectionRemoved({ section_id: "sec_missing" });

    expect(getCanvasSnapshot().sections).toHaveLength(1);
  });
});

describe("Adding sections with content", () => {
  it("3 consecutive insight_card section_added all persist (not just last)", () => {
    onCanvasOpened({ canvas_id: "cv1", session_id: "s1" });
    onSectionAdded({
      section: {
        id: "sec_a", kind: "insight_card",
        title: "Insight A", thesis: "T-A", narrative: "N-A",
      } as never,
    });
    onSectionAdded({
      section: {
        id: "sec_b", kind: "insight_card",
        title: "Insight B", thesis: "T-B", narrative: "N-B",
      } as never,
    });
    onSectionAdded({
      section: {
        id: "sec_c", kind: "insight_card",
        title: "Insight C", thesis: "T-C", narrative: "N-C",
      } as never,
    });
    const ids = getCanvasSnapshot().sections.map((s) => (s as { id: string }).id);
    expect(ids).toContain("sec_a");
    expect(ids).toContain("sec_b");
    expect(ids).toContain("sec_c");
    expect(ids).toHaveLength(3);
  });

  it("4 consecutive chart section_added all persist (not just last)", () => {
    onCanvasOpened({ canvas_id: "cv1", session_id: "s1" });
    const mkChart = (id: string, title: string) => ({
      section: {
        id, kind: "chart",
        spec: { kind: "line", title, source_meta: { id: "art_x" } },
      } as never,
    });
    onSectionAdded(mkChart("sec_chart_1", "Q1 GMV"));
    onSectionAdded(mkChart("sec_chart_2", "Q2 GMV"));
    onSectionAdded(mkChart("sec_chart_3", "Q3 GMV"));
    onSectionAdded(mkChart("sec_chart_4", "Q4 GMV"));
    const ids = getCanvasSnapshot().sections.map((s) => (s as { id: string }).id);
    expect(ids).toEqual(["sec_chart_1", "sec_chart_2", "sec_chart_3", "sec_chart_4"]);
  });

  it("2 code_block section_added persist (regression for sandbox-output blocks)", () => {
    onCanvasOpened({ canvas_id: "cv1", session_id: "s1" });
    onSectionAdded({
      section: {
        id: "sec_code_1", kind: "code_block",
        call_id: "c1", lang: "python", code: "print('one')",
      } as never,
    });
    onSectionAdded({
      section: {
        id: "sec_code_2", kind: "code_block",
        call_id: "c2", lang: "python", code: "print('two')",
      } as never,
    });
    const ids = getCanvasSnapshot().sections.map((s) => (s as { id: string }).id);
    expect(ids).toEqual(["sec_code_1", "sec_code_2"]);
  });

  it("sources section persists alongside other sources (entries field)", () => {
    onCanvasOpened({ canvas_id: "cv1", session_id: "s1" });
    onSectionAdded({
      section: {
        id: "sec_src_1", kind: "sources",
        label: "Data Sources",
        entries: [{ label: "bi_query: A", tool: "bi_query" }],
      } as never,
    });
    onSectionAdded({
      section: {
        id: "sec_src_2", kind: "sources",
        label: "Doc Sources",
        entries: [{ label: "kb_search: B" }],
      } as never,
    });
    const ids = getCanvasSnapshot().sections.map((s) => (s as { id: string }).id);
    expect(ids).toContain("sec_src_1");
    expect(ids).toContain("sec_src_2");
  });

  it("insight_card with only narrative (no thesis) still treated as content", () => {
    // Some payloads carry narrative without thesis — must NOT be "empty".
    onCanvasOpened({ canvas_id: "cv1", session_id: "s1" });
    onSectionAdded({
      section: {
        id: "sec_n1", kind: "insight_card",
        title: "X",  // title alone is enough
      } as never,
    });
    onSectionAdded({
      section: {
        id: "sec_n2", kind: "insight_card",
        title: "Y",
      } as never,
    });
    const ids = getCanvasSnapshot().sections.map((s) => (s as { id: string }).id);
    expect(ids).toEqual(["sec_n1", "sec_n2"]);
  });

  it("legacy text/markdown fields still gate correctly (regression)", () => {
    // Don't break the existing narrative-with-markdown path.
    onCanvasOpened({ canvas_id: "cv1", session_id: "s1" });
    onSectionAdded({
      section: { id: "sec_n_a", kind: "narrative", markdown: "First." } as never,
    });
    onSectionAdded({
      section: { id: "sec_n_b", kind: "narrative", markdown: "Second." } as never,
    });
    const ids = getCanvasSnapshot().sections.map((s) => (s as { id: string }).id);
    expect(ids).toEqual(["sec_n_a", "sec_n_b"]);
  });
});

const sec = (id: string, kind: string, extra: Record<string, unknown> = {}): ReportSection =>
  ({ id, kind, ...extra }) as unknown as ReportSection;

describe("canvas.opened(revised) (B1-6)", () => {
  it("updates only the title, leaving streaming state and sections untouched", () => {
    onCanvasOpened({ canvas_id: "cv1", session_id: "s1", title: "旧标题" });
    onSectionAdded({ section: sec("n1", "narrative", { markdown: "a" }), seq: 1 });
    const before = getCanvasSnapshot();
    onCanvasOpened({ canvas_id: "cv1", session_id: "s1", title: "新口径标题", revised: true });
    const after = getCanvasSnapshot();
    expect(after.title).toBe("新口径标题");
    expect(after.status).toBe(before.status);
    expect(after.sections).toHaveLength(1);
    expect(after.skeletonStartIdx).toBe(before.skeletonStartIdx);
    expect(after.outlineReady).toBe(before.outlineReady);
  });

  it("ignores a revised frame for a different canvas", () => {
    onCanvasOpened({ canvas_id: "cv1", session_id: "s1", title: "本画布" });
    onCanvasOpened({ canvas_id: "cv2", session_id: "s1", title: "别的画布", revised: true });
    const s = getCanvasSnapshot();
    expect(s.canvasId).toBe("cv1");
    expect(s.title).toBe("本画布");
  });
});

describe("canvas.sections_superseded folded_by (B1-2)", () => {
  it("stamps _meta.folded_by so the current turn can tell replaced figures from prior reports", () => {
    onCanvasOpened({ canvas_id: "cv1", session_id: "s1", title: "T" });
    onSectionAdded({ section: sec("figA", "chart", { spec: {} }), seq: 1 });
    onSectionAdded({ section: sec("oldH1", "h1", { text: "旧报告" }), seq: 2 });
    onSectionsSuperseded({ superseded_section_ids: ["figA"], superseded_by_turn: "t2", folded_by: "revise" });
    onSectionsSuperseded({ superseded_section_ids: ["oldH1"], superseded_by_turn: "t2" });
    const byId = new Map(getCanvasSnapshot().sections.map((x) => [(x as unknown as { id: string }).id, x]));
    const fig = byId.get("figA") as unknown as { superseded?: boolean; _meta?: { folded_by?: string } };
    const h1 = byId.get("oldH1") as unknown as { superseded?: boolean; _meta?: { folded_by?: string } };
    expect(fig.superseded).toBe(true);
    expect(fig._meta?.folded_by).toBe("revise");
    expect(h1.superseded).toBe(true);
    expect(h1._meta?.folded_by).toBeUndefined();
  });
});

const narr = (id: string, markdown: string): ReportSection =>
  ({ id, kind: "narrative", markdown }) as unknown as ReportSection;

describe("onSectionPatched · late-join upsert (WP-4)", () => {
  it("existing section → merge patch", () => {
    onCanvasOpened({ canvas_id: "cv1", session_id: "s1" });
    onSectionAdded({ section: narr("s1", "v1") });
    onSectionPatched({ section_id: "s1", patch: { markdown: "v2" }, rev: 2 });
    const sec = getCanvasSnapshot().sections[0] as unknown as { markdown: string; rev: number };
    expect(sec.markdown).toBe("v2");
    expect(sec.rev).toBe(2);
  });

  it("unseen section + patch carries full section (has kind) → insert", () => {
    onCanvasOpened({ canvas_id: "cv1", session_id: "s1" });
    // FE never saw section_added for s9; patched arrives with the full section.
    onSectionPatched({
      section_id: "s9",
      patch: { id: "s9", kind: "sources", entries: [{ n: 1 }] },
      rev: 1,
    });
    const ids = getCanvasSnapshot().sections.map((s) => (s as unknown as { id: string }).id);
    expect(ids).toContain("s9");
  });

  it("unseen section + bare field patch (no kind) → warn, not silent drop", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    onCanvasOpened({ canvas_id: "cv1", session_id: "s1" });
    onSectionPatched({ section_id: "ghost", patch: { markdown: "x" } });
    expect(getCanvasSnapshot().sections.length).toBe(0); // not inserted (no kind)
    expect(warn).toHaveBeenCalled(); // but observable (F3), not silent
  });
});

describe("onSectionPatched · chat-delivered sections", () => {
  it("a chat-only patch never inserts the section into Canvas", () => {
    onCanvasOpened({ canvas_id: "cv1", session_id: "s1" });
    onSectionPatched({
      section_id: "sec_chat",
      patch: { id: "sec_chat", kind: "chart", spec: { title: "Green" } },
      rev: 2,
      hiddenForChatMode: true,
    });
    expect(getCanvasSnapshot().sections).toEqual([]);
  });
});
