// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";

import {
  readRecentResults,
  recordRecentResult,
  removeRecentResult,
  resetRecentResultsForTests,
  resultsRecentScopeKey,
} from "./results-recent";

beforeEach(resetRecentResultsForTests);

describe("Results recent tab memory", () => {
  it("keeps five unique most-recent keys (results pane redesign D2)", () => {
    const scopeKey = resultsRecentScopeKey({
      principalId: "u_1",
      sessionId: "s_1",
      scope: "session",
    });
    for (const key of ["a", "b", "c", "d", "e"]) recordRecentResult(scopeKey, `artifact:${key}`);
    expect(recordRecentResult(scopeKey, "artifact:a")).toEqual([
      "artifact:a",
      "artifact:e",
      "artifact:d",
      "artifact:c",
      "artifact:b",
    ]);
    expect(recordRecentResult(scopeKey, "artifact:f")).toEqual([
      "artifact:f",
      "artifact:a",
      "artifact:e",
      "artifact:d",
      "artifact:c",
    ]);
  });

  it("separates principal, session, and report scope", () => {
    const owner = resultsRecentScopeKey({
      principalId: "u_1",
      sessionId: "s_1",
      scope: "session",
    });
    const viewer = resultsRecentScopeKey({
      principalId: "u_2",
      sessionId: "s_1",
      scope: "report",
    });
    recordRecentResult(owner, "artifact:owner");
    recordRecentResult(viewer, "artifact:viewer");

    expect(readRecentResults(owner)).toEqual(["artifact:owner"]);
    expect(readRecentResults(viewer)).toEqual(["artifact:viewer"]);
  });

  it("removes failed objects from the requested scope only", () => {
    recordRecentResult("scope:a", "artifact:a");
    recordRecentResult("scope:a", "artifact:b");
    recordRecentResult("scope:b", "artifact:c");

    expect(removeRecentResult("scope:a", "artifact:b")).toEqual(["artifact:a"]);
    expect(readRecentResults("scope:b")).toEqual(["artifact:c"]);
  });

  it("ignores malformed identities", () => {
    expect(recordRecentResult("scope:a", "unsafe key")).toEqual([]);
    expect(recordRecentResult("scope:a", "x".repeat(257))).toEqual([]);
  });
});
