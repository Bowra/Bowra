// @vitest-environment node
import { describe, expect, it } from "vitest";

import { parseCleanedFiles } from "./cleaned-files";

describe("parseCleanedFiles", () => {
  it("reads the envelope's cleaned files and leaves out malformed entries", () => {
    expect(parseCleanedFiles({
      art_old: { filename: "page.html", result_artifact_id: "art_new", result_filename: "page.html" },
      art_out: { filename: "sandbox-stdout.txt" },
      art_named_result_only: { filename: "a.html", result_filename: "b.html" },
      art_no_name: { result_artifact_id: "art_x" },
      not_an_artifact: { filename: "x.html" },
      art_bad: "page.html",
    })).toEqual({
      art_old: { filename: "page.html", resultArtifactId: "art_new", resultFilename: "page.html" },
      art_out: { filename: "sandbox-stdout.txt" },
      art_named_result_only: { filename: "a.html" },
    });
  });

  it.each([undefined, null, [], "x", 3])("reads %j as none", (raw) => {
    expect(parseCleanedFiles(raw)).toEqual({});
  });
});
