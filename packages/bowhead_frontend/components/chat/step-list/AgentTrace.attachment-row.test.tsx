import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it } from "vitest";
import { cleanup } from "@testing-library/react";
import { renderIntl } from "@/__tests__/intl-render";
import { AgentTrace } from "./AgentTrace";
import type { StepView } from "./types";

afterEach(() => {
  cleanup();
  document.documentElement.lang = "en-US";
});

// An attachment read has no tool: the row is named by the header its step facts worded, not left blank.
it.each([
  ["en-US", "Read attachment"],
  ["zh-CN", "读取附件"],
] as const)("names an attachment row in %s", (locale, header) => {
  document.documentElement.lang = locale;
  const step = { stepId: "parse_art_1", parentStepId: null, concurrencyGroupId: null, stepType: "parse", toolName: null, headerZh: header, label: "regions.png", state: "done" } as unknown as StepView;
  const { container } = renderIntl(<AgentTrace steps={[step]} peerNames={{}} peerProse={{}} />, { locale });
  expect(container.querySelector(".stp-tool")?.textContent).toBe(header);
});
