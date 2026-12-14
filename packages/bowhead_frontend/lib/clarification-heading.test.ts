/**
 * english-run-audit S4: a question card heading the product writes arrives as a code and is worded in the
 * interface language; a heading the model wrote, or one stored before the codes existed, keeps its text.
 */
import { afterEach, describe, expect, it } from "vitest";

import { clarificationHeadingMessage, clarificationHeadingText, readClarificationHeading } from "./clarification-heading";
import { staticTranslator } from "./locale-messages";
import type { Locale } from "./locale";
import { buildTurnExecutionTrace } from "./turn-execution-trace";

function heading(payload: Record<string, unknown>, locale: Locale): string | null {
  return clarificationHeadingText(
    { fallbackText: (payload.fallback_text as string | null | undefined) ?? null, ...readClarificationHeading(payload) },
    staticTranslator("clarification", locale),
  );
}

afterEach(() => {
  document.documentElement.lang = "en-US";
});

describe("clarification heading", () => {
  const picker = { fallback_text: null, fallback_kind: "datarc_workspace_select", fallback_params: { count: 3 } };

  it("words the Datarc workspace picker in the interface language", () => {
    expect(heading(picker, "en-US")).toBe("Which Datarc workspace should this query use? You have access to 3.");
    expect(heading(picker, "zh-CN")).toBe("你有 3 个可访问的北极九章工作区，这次查询用哪个？");
    expect(heading(picker, "fr-FR")).toBe("Quel espace de travail Datarc cette requête doit-elle utiliser ? Vous avez accès à 3.");
    const match = { fallback_kind: "datarc_workspace_match", fallback_params: { query: "Retail", count: 2 } };
    expect(heading(match, "en-US")).toBe("Confirm which Datarc workspace “Retail” refers to.");
    expect(heading(match, "zh-CN")).toBe("请确认「Retail」指的是哪个北极九章工作区。");
    const plan = { fallback_kind: "datarc_workspace_plan_running", fallback_params: { count: 2 } };
    expect(heading(plan, "en-US")).toBe(
      "The running plan needs a choice: choose the Datarc workspace it should use. You have access to 2.",
    );
  });

  it("uses the card's own title for several questions and words a rephrase request", () => {
    expect(heading({ fallback_kind: "multi_default", fallback_params: {} }, "en-US")).toBe("A few things to confirm before I start");
    expect(heading({ fallback_kind: "multi_default", fallback_params: {} }, "zh-CN")).toBe("开始前确认几件事");
    expect(heading({ fallback_kind: "rephrase" }, "zh-CN")).toBe("您的问题我没听明白，能换个问法吗？");
    expect(heading({ fallback_kind: "rephrase" }, "en-US")).toBe("I didn’t understand your question. Could you rephrase it?");
  });

  it("keeps model-written and earlier stored headings, and ignores codes it does not know", () => {
    expect(heading({ fallback_text: "Which region?" }, "zh-CN")).toBe("Which region?");
    expect(heading({ fallback_text: "你在北极九章有 2 个可访问的工作区，这次查询用哪个？" }, "en-US")).toBe(
      "你在北极九章有 2 个可访问的工作区，这次查询用哪个？",
    );
    expect(heading({ fallback_kind: "future_code", fallback_params: {} }, "en-US")).toBeNull();
    expect(readClarificationHeading({ fallback_kind: "datarc_workspace_select", fallback_params: {} })).toEqual({});
    expect(clarificationHeadingMessage("datarc_workspace_select", { count: Number.NaN })).toBeNull();
  });

  it("shows the worded heading for a waiting question in Turn Replay", () => {
    const rows = buildTurnExecutionTrace([
      {
        seq: 1,
        event_type: "clarification_required",
        occurred_at: "2026-12-12T10:00:00.000Z#1",
        payload: { clarification_id: "workspace", ...picker },
      },
    ]).rows;
    expect(rows.find(({ kind }) => kind === "wait")?.text).toBe("Which Datarc workspace should this query use? You have access to 3.");
  });
});
