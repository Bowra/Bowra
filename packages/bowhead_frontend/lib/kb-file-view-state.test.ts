// @vitest-environment node
import { expect, it } from "vitest";
import { readKbFileView, writeKbFileView } from "./kb-file-view-state";

it("restores every supported view control while preserving an open source and navigation", () => {
  const query = "id=kbase_a&tab=files&space=ws_a&q=合同&deep=1&status=done,failed&type=pdf,sheet&days=30&sort=name&order=asc&page=3&file_id=kbf_a&chunk_id=ch_a";
  const view = readKbFileView(query);
  expect(view).toEqual({ query: "合同", deep: true, status: ["done", "failed"], types: ["pdf", "sheet"], days: 30, sort: "name", order: "asc", page: 3 });
  const updated = writeKbFileView(query, { ...view, query: "新合同", page: 1 });
  expect(updated.get("id")).toBe("kbase_a");
  expect(updated.get("file_id")).toBe("kbf_a");
  expect(updated.get("chunk_id")).toBe("ch_a");
  expect(updated.get("space")).toBe("ws_a");
  expect(readKbFileView(updated.toString())).toEqual({ ...view, query: "新合同", page: 1 });
});

it("uses safe defaults for malformed or unsupported filters", () => {
  expect(readKbFileView("page=-2&status=done,secret,done&type=pdf,exe&days=1&sort=sql&order=drop")).toMatchObject({
    page: 1, status: ["done"], types: ["pdf"], days: null, sort: "uploadedAt", order: "desc",
  });
});

it("drops a scope from older links", () => {
  expect(writeKbFileView("id=kbase_a&scope=space", readKbFileView("id=kbase_a&scope=space")).has("scope")).toBe(false);
});
