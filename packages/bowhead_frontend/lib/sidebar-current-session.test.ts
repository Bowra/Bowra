// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { SessionGroup, SessionItem } from "@/lib/types";
import { currentSessionIsTrial, withCurrentSession } from "./sidebar-current-session";

const LISTED: SessionItem = { id: "s_old", title: "上周销售", intents: [], time: "09:12", state: "done" };
const GROUPS: SessionGroup[] = [
  { id: "today", label: "TODAY", items: [LISTED] },
  { id: "yesterday", label: "YESTERDAY", items: [] },
];
const OPEN: SessionItem = { id: "s_new", title: "本周销售怎么样？", intents: [], time: "streaming…", state: "active" };

describe("withCurrentSession", () => {
  it("adds the open conversation at the top of TODAY until the server lists it", () => {
    expect(withCurrentSession(GROUPS, { item: OPEN, trial: false })[0].items.map((item) => item.id)).toEqual(["s_new", "s_old"]);
  });

  it("starts TODAY when the list has none", () => {
    const groups = withCurrentSession([GROUPS[1]], { item: OPEN, trial: false });
    expect(groups.map((group) => group.id)).toEqual(["today", "yesterday"]);
    expect(groups[0].items).toEqual([OPEN]);
  });

  it("leaves a listed conversation where the server put it", () => {
    expect(withCurrentSession(GROUPS, { item: { ...OPEN, id: "s_old" }, trial: false })).toBe(GROUPS);
  });

  it("never adds an Owner draft trial, so the open list agrees with a reload (116 pass 2, G7)", () => {
    // Mutation: ignore `trial` → the trial shows under 今天 until the page is left, then disappears.
    expect(withCurrentSession(GROUPS, { item: OPEN, trial: true })).toBe(GROUPS);
    expect(withCurrentSession([], { item: OPEN, trial: true })).toEqual([]);
  });
});

describe("currentSessionIsTrial", () => {
  const ordinary = { active: false, sessionId: null };

  it("is a trial when the opened session's DTO says so, with or without the trial chat", () => {
    expect(currentSessionIsTrial({ sessionId: "s_7", openedTrialSessionId: "s_7", trialChat: ordinary })).toBe(true);
  });

  it("is the trial chat's session, including the one its first message is creating", () => {
    expect(currentSessionIsTrial({ sessionId: "s_new", openedTrialSessionId: null, trialChat: { active: true, sessionId: null } })).toBe(true);
    expect(currentSessionIsTrial({ sessionId: "s_new", openedTrialSessionId: null, trialChat: { active: true, sessionId: "s_new" } })).toBe(true);
  });

  it("is not a trial for an ordinary chat or another session", () => {
    expect(currentSessionIsTrial({ sessionId: "s_1", openedTrialSessionId: null, trialChat: ordinary })).toBe(false);
    expect(currentSessionIsTrial({ sessionId: "s_1", openedTrialSessionId: "s_7", trialChat: ordinary })).toBe(false);
    expect(currentSessionIsTrial({ sessionId: "s_1", openedTrialSessionId: null, trialChat: { active: true, sessionId: "s_7" } })).toBe(false);
  });
});
