import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("Spanish passes locale validation while unsupported locales do not", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bowhead-visual-locale-"));
  const script = fileURLToPath(new URL("./render-export-visual.mjs", import.meta.url));
  try {
    const input = path.join(dir, "request.json");
    const failure = (locale) => {
      writeFileSync(input, JSON.stringify({ frontendBaseUrl: "ftp://invalid.example", timeoutMs: 1000, locale, timezone: "UTC", payload: {} }));
      try {
        execFileSync(process.execPath, [script, input, path.join(dir, "output.png")], { stdio: "pipe" });
        assert.fail("The invalid origin must be rejected");
      } catch (error) {
        return String(error.stderr);
      }
    };
    assert.match(failure("es-ES"), /frontend_origin_invalid/);
    assert.match(failure("ja-JP"), /visual_request_invalid/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
