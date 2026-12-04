// @vitest-environment node
/**
 * The home page component (`CanvasHomeInner`) must call the same hooks on every render.
 *
 * A shared report the viewer cannot open answers 403 `report_unavailable` after the first render. The page then shows
 * the ReportUnavailable placeholder. When that return sat above later hooks, the next render called fewer hooks and
 * React failed the whole route (minified error #300), so the viewer saw the recovery screen instead of 申请访问.
 * The component is too large to mount in jsdom, so this runs React's own rules-of-hooks check over the file.
 */
import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import tsParser from "@typescript-eslint/parser";
import reactHooks from "eslint-plugin-react-hooks";

const PAGE = fileURLToPath(new URL("./page.tsx", import.meta.url));

describe("home page hook order", () => {
  it("calls every hook before any conditional return", async () => {
    const eslint = new ESLint({
      overrideConfigFile: true,
      overrideConfig: [
        {
          files: ["**/*.tsx"],
          languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true } } },
          linterOptions: { reportUnusedDisableDirectives: "off" },
          plugins: { "react-hooks": reactHooks },
          rules: { "react-hooks/rules-of-hooks": "error" },
        },
      ],
    });
    const [result] = await eslint.lintFiles([PAGE]);
    // Only this rule (and a file that fails to parse) counts: disable comments for rules this check does not load
    // report "definition not found", which says nothing about hook order.
    const problems = result.messages
      .filter((message) => message.fatal || message.ruleId === "react-hooks/rules-of-hooks")
      .map((message) => `${message.line}: ${message.message}`);
    expect(problems).toEqual([]);
  }, 30_000);
});
