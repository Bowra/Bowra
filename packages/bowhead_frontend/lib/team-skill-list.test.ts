import { describe, expect, it } from "vitest";

import { TEAM_SKILL_LIST_ADDRESS, filterTeamSkills, keepRowOrder, teamSkillAudienceLabel, teamSkillRowState, waitingApprovals } from "./team-skill-list";
import type { TeamSkillPublic } from "./workflow-solidify-api";

function skill(name: string, extra: Partial<TeamSkillPublic> = {}): TeamSkillPublic {
  return {
    id: `oskill_${name}`, name, display_name: name, description: "", visibility: "team_wide", status: "enabled",
    verdict: null, size_bytes: 1, approval: "approved", updated_at: "2026-09-01T00:00:00Z", ...extra,
  };
}

const ALL = { query: "", state: "all", audience: "all" } as const;
const rows = [
  skill("on", { last_changed_at: "2026-09-03T00:00:00Z" }),
  skill("off", { status: "disabled", visibility: "creator_only", audience: "custom", share_count: 2, last_changed_at: "2026-09-05T00:00:00Z" }),
  skill("update", { candidate_state: "pending", description: "Weekly sales digest" }),
  skill("waiting", { approval: "pending" }),
  skill("returned", { approval: "rejected", status: "enabled" }),
];
const names = (list: TeamSkillPublic[]) => list.map((row) => row.name);

describe("team Skill list model (Skills page S3)", () => {
  it("lists approved Skills newest change first; waiting first submissions never, returned ones only under 已退回", () => {
    expect(names(filterTeamSkills(rows, ALL))).toEqual(["off", "on", "update"]);
    expect(names(filterTeamSkills(rows, { ...ALL, state: "rejected" }))).toEqual(["returned"]);
    expect(names(filterTeamSkills(rows, { ...ALL, state: "enabled" }))).toEqual(["on", "update"]);
    expect(names(filterTeamSkills(rows, { ...ALL, state: "disabled" }))).toEqual(["off"]);
  });

  it("keeps placed rows in their places and puts rows it has not placed first", () => {
    const refreshed = [skill("on"), skill("new"), skill("off"), skill("update")];
    expect(names(keepRowOrder(refreshed, ["oskill_off", "oskill_on", "oskill_update"]))).toEqual(["new", "off", "on", "update"]);
    expect(names(keepRowOrder(refreshed, []))).toEqual(["on", "new", "off", "update"]);
  });

  it("filters by audience and searches name, title and description", () => {
    expect(names(filterTeamSkills(rows, { ...ALL, audience: "custom" }))).toEqual(["off"]);
    expect(names(filterTeamSkills(rows, { ...ALL, audience: "team_wide" }))).toEqual(["on", "update"]);
    expect(names(filterTeamSkills(rows, { ...ALL, query: " SALES " }))).toEqual(["update"]);
  });

  it("puts first submissions and update candidates in the approvals section", () => {
    expect(names(waitingApprovals(rows))).toEqual(["update", "waiting"]);
    expect(teamSkillRowState(rows[4])).toBe("rejected");
  });

  it("reads unknown filter values as 全部 and writes only the ones that are set", () => {
    expect(TEAM_SKILL_LIST_ADDRESS.read(new URLSearchParams("q=x&state=bogus&audience=private"))).toEqual({ query: "x", state: "all", audience: "private" });
    const params = new URLSearchParams();
    TEAM_SKILL_LIST_ADDRESS.write({ query: "", state: "rejected", audience: "all" }, params);
    expect(params.toString()).toBe("state=rejected");
  });

  it("names the audience from the administrator's side", () => {
    const t = (key: string, values?: { n: number }) => (values ? `${key}:${values.n}` : key);
    expect(teamSkillAudienceLabel(t, rows[1])).toBe("team.audience_custom_n:2");
    expect(teamSkillAudienceLabel(t, skill("mine", { visibility: "creator_only" }))).toBe("team.audience_private");
    expect(teamSkillAudienceLabel(t, rows[0])).toBe("team.audience_team_wide");
  });
});
