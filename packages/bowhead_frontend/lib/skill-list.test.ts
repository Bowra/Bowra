import { describe, expect, it } from "vitest";

import type { SkillListDTO, SkillSummaryDTO } from "@/lib/api";
import { buildSkillGroups, filterSkillGroups, parseSkillCategory, parseSkillState, type SkillListGroup, type SkillRow } from "@/lib/skill-list";
import type { TeamSkillPublic } from "@/lib/workflow-solidify-api";

const ME = "u_me";

function skill(name: string, extra: Partial<SkillSummaryDTO> = {}): SkillSummaryDTO {
  return { name, description: `${name} description`, version: null, source_type: "user_upload", enabled: true, size_bytes: 0, created_at: null, ...extra };
}

function team(name: string, extra: Partial<TeamSkillPublic> = {}): TeamSkillPublic {
  return {
    id: `oskill_${name}`,
    name,
    display_name: name,
    description: "",
    visibility: "team_wide",
    status: "enabled",
    verdict: null,
    size_bytes: 0,
    created_by: ME,
    approval: "approved",
    approved_sha256: "sha-approved",
    ...extra,
  };
}

function list(extra: Partial<SkillListDTO> = {}): SkillListDTO {
  return { builtin: [], user_upload: [], user_generated: [], ...extra };
}

function rows(groups: SkillListGroup[], key: string) {
  return groups.find((group) => group.key === key)?.rows ?? [];
}

describe("buildSkillGroups", () => {
  it("lists one row per name: the personal row carries its own Team Skill's status (D4)", () => {
    const groups = buildSkillGroups(
      list({ user_upload: [skill("synced", { content_sha256: "sha-approved" }), skill("behind", { content_sha256: "sha-new" })] }),
      [team("synced"), team("behind")],
      ME,
    );

    const mine = rows(groups, "mine") as SkillRow[];
    expect(mine.map((row) => [row.skill.name, row.team?.state, row.attention])).toEqual([
      ["synced", "synced", false],
      ["behind", "behind", true],
    ]);
    expect(rows(groups, "shared")).toEqual([]);
  });

  it("marks a colleague's same-name Team Skill as a name conflict and hides its row from the viewer", () => {
    const groups = buildSkillGroups(list({ user_generated: [skill("taken")] }), [team("taken", { created_by: "u_other" })], ME);

    const [row] = rows(groups, "mine") as SkillRow[];
    expect(row.team?.state).toBe("name_taken");
    expect(row.attention).toBe(true);
    expect(rows(groups, "shared")).toEqual([]);
  });

  it("keeps other people's waiting submissions out and the viewer's own unpaired submissions in", () => {
    const groups = buildSkillGroups(
      list(),
      [
        team("approved-by-other", { created_by: "u_other" }),
        team("waiting-other", { created_by: "u_other", approval: "pending" }),
        team("waiting-mine", { approval: "pending" }),
        team("refused-mine", { approval: "rejected" }),
      ],
      ME,
    );

    expect(rows(groups, "shared").map((row) => [row.skill.name, row.attention])).toEqual([
      ["approved-by-other", false],
      ["waiting-mine", false],
      ["refused-mine", true],
    ]);
  });

  it("puts the settings assistant's Skills in their own read-only group", () => {
    const groups = buildSkillGroups(
      list({ builtin: [skill("settings-configuration", { source_type: "builtin" }), skill("skill-creator", { source_type: "builtin", category: "platform" })] }),
      [],
      ME,
    );

    expect((rows(groups, "settings_agent") as SkillRow[]).map((row) => [row.skill.name, row.readOnly])).toEqual([["settings-configuration", true]]);
    expect(rows(groups, "platform").map((row) => row.skill.name)).toEqual(["skill-creator"]);
  });
});

describe("filterSkillGroups", () => {
  const groups = buildSkillGroups(
    list({
      user_upload: [skill("pending-import", { import_status: "pending" }), skill("off-one", { enabled: false })],
      builtin: [skill("settings-configuration", { source_type: "builtin" }), skill("analyst-sop-compute", { source_type: "builtin" })],
    }),
    [team("shared-off", { created_by: "u_other", my_enabled: false })],
    ME,
  );
  const names = (filtered: SkillListGroup[]) => filtered.flatMap((group) => group.rows.map((row) => row.skill.name));

  it("narrows by state; read-only rows are neither on nor off", () => {
    expect(names(filterSkillGroups(groups, { query: "", category: "all", state: "disabled" }, "en-US"))).toEqual(["off-one", "shared-off"]);
    expect(names(filterSkillGroups(groups, { query: "", category: "all", state: "enabled" }, "en-US"))).toEqual(["pending-import", "analyst-sop-compute"]);
    expect(names(filterSkillGroups(groups, { query: "", category: "all", state: "attention" }, "en-US"))).toEqual(["pending-import"]);
  });

  it("narrows by category and searches the slug", () => {
    expect(names(filterSkillGroups(groups, { query: "", category: "settings_agent", state: "all" }, "en-US"))).toEqual(["settings-configuration"]);
    expect(names(filterSkillGroups(groups, { query: "sop-compute", category: "all", state: "all" }, "en-US"))).toEqual(["analyst-sop-compute"]);
  });

  it("reads unknown URL values as all", () => {
    expect(parseSkillCategory("analysis")).toBe("analysis");
    expect(parseSkillCategory("scope")).toBe("all");
    expect(parseSkillState("attention")).toBe("attention");
    expect(parseSkillState(null)).toBe("all");
  });
});
