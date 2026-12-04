// @vitest-environment node
import { describe, expect, it } from "vitest";

import { BUILTIN_SUBAGENT_NAMES, builtinSubagentSettingsPath, modelSettingsOverviewPath, teamSettingsPath } from "./team-settings-paths";

describe("teamSettingsPath", () => {
  it("uses the user-facing models segment for the internal llm tab id", () => {
    expect(teamSettingsPath("llm")).toBe("/team/settings/models/");
    expect(teamSettingsPath("llm", true)).toBe(
      "/team/settings/models/?from=setup",
    );
  });

  it("addresses the model overview presentation tab with a fragment", () => {
    expect(modelSettingsOverviewPath("assignments")).toBe("/team/settings/models/#assignments");
    expect(modelSettingsOverviewPath()).toBe("/team/settings/models/#connections");
  });

  it("uses canonical segments that match their team settings pages", () => {
    expect(teamSettingsPath("people")).toBe("/team/settings/people/");
    expect(teamSettingsPath("workspaces")).toBe("/team/settings/spaces/");
    expect(teamSettingsPath("public-entries")).toBe(
      "/team/settings/public-entries/",
    );
    expect(teamSettingsPath("datasource")).toBe("/team/settings/datasource/");
    expect(teamSettingsPath("team-appearance")).toBe(
      "/team/settings/brand-appearance/",
    );
  });
});

describe("builtinSubagentSettingsPath", () => {
  it("addresses each built-in Agent's own page below the Agents module", () => {
    expect(builtinSubagentSettingsPath("kb-analyst")).toBe("/team/settings/subagents/kb-analyst/");
    // Every name the static export renders round-trips through the path unchanged.
    for (const name of BUILTIN_SUBAGENT_NAMES) {
      expect(builtinSubagentSettingsPath(name)).toBe(`/team/settings/subagents/${name}/`);
    }
  });
});
