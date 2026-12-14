import { describe, expect, it } from "vitest";
import { legacyResultHref, readResultLocation, resultsHref, workbenchHref, type FileResult } from "./results-library";

describe("My Results navigation", () => {
  it("preserves exact source selection without trusting the legacy label", () => {
    const query = new URLSearchParams("view=deliverables&q=plan&session_id=ses_010&source_title=untrusted");
    expect(legacyResultHref("files", query)).toBe("/results/?view=deliverables&q=plan&source_session_id=ses_010");
    query.delete("source_title");
    expect(legacyResultHref("files", query)).toContain("source_query=ses_010");
    query.set("focus", "art_exact");
    expect(legacyResultHref("files", query)).toBeNull();
    expect(legacyResultHref("reports", new URLSearchParams("exports=cv_1&export=pptx"))).toBe(
      "/results/?view=reports&exports=cv_1",
    );
  });
  it("round trips an exact version and drops incompatible refinements", () => {
    const state = readResultLocation(
      new URLSearchParams("view=deliverables&report_state=archived&artifact_id=art_v1&scope=all_spaces"),
      "ws_active",
    );
    expect(state.target?.id).toBe("art_v1");
    expect(state.filters.report_state).toBeUndefined();
    expect(state.filters.workspace_id).toBeUndefined();
    expect(resultsHref(state.filters, state.target)).toContain("artifact_id=art_v1");
  });
  it.each(["/bowhead", "/org/bowhead"])("preserves %s once when opening a version", (prefix) => {
    const prior = window.__BOWHEAD_BASE_PATH__;
    window.__BOWHEAD_BASE_PATH__ = prefix;
    try {
      const target = { file_id: "art_v2", open_session_id: "ses_target", capabilities: ["open"] } as FileResult;
      expect(workbenchHref(target)).toBe(prefix + "/s/ses_target/?result=art_v2&mode=preview");
    } finally {
      window.__BOWHEAD_BASE_PATH__ = prior;
    }
  });

  it("builds a clean workbench address only for a verified session", () => {
    const row = { file_id: "art_example_v2", source: { session_id: "ses_wrong" }, capabilities: ["open"] } as FileResult;
    expect(workbenchHref(row)).toBeNull();
    expect(workbenchHref({ ...row, open_session_id: "ses_example" })).toBe("/s/ses_example/?result=art_example_v2&mode=preview");
  });
});
