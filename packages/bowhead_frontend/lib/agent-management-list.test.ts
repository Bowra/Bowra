// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { AgentArchivedItem, AgentCatalogItem } from "./agents-api";
import {
  archivedCreatedCount,
  archivedTableRows,
  clearedTableQuery,
  defaultTableQuery,
  filterTableRows,
  hiredState,
  ownerKey,
  rowException,
  rowStatus,
  statusCounts,
  tableQueryNarrowed,
  viewRows,
} from "./agent-management-list";

function item(agentId: string, name: string, overrides: Partial<AgentCatalogItem> = {}): AgentCatalogItem {
  return {
    kind: "agent_catalog_item",
    schema_version: 1,
    agent_id: agentId,
    display_name: name,
    summary: `${name} summary`,
    lifecycle_state: "active",
    source: { kind: "team", owner_label: "Avery", owner_user_id: "usr_1" },
    facets: { domains: [], jobs: [], outputs: [] },
    capabilities: [],
    risk: { level: "low", reasons: [] },
    safety: { status: "pass", checked_subject: "legacy_row", reasons: [] },
    assignment: { status: "active", source: "user_hired", row_version: 1 },
    team_default: { enabled: false, policy_version: null, row_version: null },
    availability: { discoverable: true, hireable: false, runnable: true, reasons: [], public_reason: null },
    actions: { view_detail: true, hire: false, enable: false, disable: true, unhire: true, manage: true, manage_team_default: false, create: true },
    action_reasons: {},
    relationship: "owned",
    updated_label: { kind: "saved_at", at: "2026-11-01T00:00:00Z" },
    manager_url: `/agents/manage/configure/?agent_id=${agentId}`,
    ...overrides,
  };
}

const ARCHIVED_ROW: AgentArchivedItem = {
  kind: "agent_archived_management_item", schema_version: 1, agent_id: "osa_old", name: "old", display_name: "Old",
  summary: "", status: "disabled", lifecycle_state: "archived", aggregate_row_version: 1, live_release_id: "arl_1",
  release_sequence: 1, has_pending_candidate: false, archived_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-01T00:00:00Z",
  actions: { restore: true, view_history: true },
};

const text = {
  name: (value: AgentCatalogItem) => value.display_name,
  summary: (value: AgentCatalogItem) => value.summary,
  owner: (value: AgentCatalogItem) => value.source.owner_label ?? "",
  locale: "zh-CN",
};

describe("rowException", () => {
  it.each([
    ["a working row", item("osa_1", "A"), "created", null],
    ["a row the user paused", item("osa_1", "A", { assignment: { status: "personal_disabled", source: "user_hired", row_version: 1 }, availability: { discoverable: true, hireable: false, runnable: false, reasons: [], public_reason: "personally_disabled" } }), "created", "disabled"],
    ["a broken row", item("osa_1", "A", { availability: { discoverable: true, hireable: false, runnable: false, reasons: [], public_reason: "dependency_broken" } }), "created", "unavailable"],
    ["an own Agent not yet hired", item("osa_1", "A", { assignment: { status: "not_hired", source: null, row_version: null }, availability: { discoverable: true, hireable: true, runnable: false, reasons: [], public_reason: "not_hired" } }), "created", null],
    ["an archived hired row", item("osa_1", "A", { lifecycle_state: "archived", availability: { discoverable: true, hireable: false, runnable: false, reasons: [], public_reason: "agent_retired" } }), "hired", "archived_by_owner"],
  ] as const)("names %s", (_label, row, view, expected) => {
    expect(rowException(row, view)).toBe(expected);
  });
});

const PAUSED = {
  assignment: { status: "personal_disabled" as const, source: "user_hired", row_version: 1 },
  availability: { discoverable: true, hireable: false, runnable: false, reasons: [], public_reason: "personally_disabled" },
};
const BROKEN = { availability: { discoverable: true, hireable: false, runnable: false, reasons: [], public_reason: "dependency_broken" } };

describe("rowStatus and hiredState", () => {
  it("puts each row in one of three states, per tab", () => {
    expect(rowStatus(item("osa_1", "A"), "created")).toBe("active");
    expect(rowStatus(item("osa_1", "A", PAUSED), "created")).toBe("disabled");
    expect(rowStatus(item("osa_1", "A", BROKEN), "hired")).toBe("unavailable");
    // The Owner took their own Agent off their list: off for them.
    const removed = item("osa_1", "A", { assignment: { status: "removed", source: null, row_version: 2 }, availability: { discoverable: true, hireable: true, runnable: false, reasons: [], public_reason: "not_hired" } });
    expect(rowStatus(removed, "created")).toBe("disabled");
    // 团队智能体 reads the Agent itself: an administrator's own pause is not the team's state.
    expect(rowStatus(item("osa_1", "A", PAUSED), "team")).toBe("active");
    expect(rowStatus(item("osa_1", "A", { lifecycle_state: "archived" }), "team")).toBe("unavailable");
  });

  it("answers 我聘用了吗 and keys owners by person, product or the viewer", () => {
    expect(hiredState(item("osa_1", "A", { assignment: { status: "not_hired", source: null, row_version: null } }))).toBe("not_hired");
    expect(hiredState(item("osa_1", "A", PAUSED))).toBe("disabled");
    expect(hiredState(item("osa_1", "A"))).toBe("hired");
    expect(ownerKey(item("osa_1", "A"))).toBe("me");
    expect(ownerKey(item("osa_1", "A", { relationship: "team" }))).toBe("user:usr_1");
    expect(ownerKey(item("osa_1", "A", { relationship: "team", source: { kind: "system", owner_label: null, owner_user_id: null } }))).toBe("system");
  });
});

describe("filterTableRows", () => {
  const paused = item("osa_b", "Beta 周报", { ...PAUSED, summary: "门店周报", updated_label: { kind: "saved_at", at: "2026-11-20T00:00:00Z" } });
  const broken = item("osa_c", "Gamma", {
    ...BROKEN,
    capabilities: [{ id: "cap.report", label_key: "x", label: "撰写报告", category: "output" }],
    facets: { domains: [], jobs: [], outputs: [], team_tags: [{ id: "tag_retail", label: "零售" }] },
    updated_label: { kind: "saved_at", at: "2026-11-10T00:00:00Z" },
    release_summary: { release_sequence: 3, pending_review_sequence: 4, audience: { mode: "teamwide", user_count: 0, group_count: 0 } },
  });
  const plain = item("osa_a", "Alpha", {
    updated_label: { kind: "saved_at", at: null },
    release_summary: { release_sequence: null, pending_review_sequence: null, audience: null },
  });
  const archived = item("osa_d", "Delta", { lifecycle_state: "archived" });
  const items = [plain, paused, broken, archived, ARCHIVED_ROW];
  const created = viewRows(items, "created");
  const ids = (query: Partial<ReturnType<typeof defaultTableQuery>>, view: "created" | "hired" | "team" = "created") =>
    filterTableRows(view === "created" ? created : viewRows(items, view), { ...defaultTableQuery(view), ...query }, view, text).map((row) => row.agent_id);

  it("leaves archived Agents out of 我创建的, newest first, and counts them for the pointer line", () => {
    expect(created.map((row) => row.agent_id)).toEqual(["osa_a", "osa_b", "osa_c"]);
    expect(ids({})).toEqual(["osa_b", "osa_c", "osa_a"]);
    expect(archivedCreatedCount(items)).toBe(1);
  });

  it("searches name and summary, and filters by status, capability, team tag and version", () => {
    expect(ids({ query: "周报" })).toEqual(["osa_b"]);
    expect(ids({ query: "ALPHA" })).toEqual(["osa_a"]);
    expect(ids({ status: "disabled" })).toEqual(["osa_b"]);
    expect(ids({ status: "unavailable" })).toEqual(["osa_c"]);
    expect(ids({ capability: "cap.report" })).toEqual(["osa_c"]);
    expect(ids({ tag: "tag_retail" })).toEqual(["osa_c"]);
    expect(ids({ version: "pending" })).toEqual(["osa_c"]);
    expect(ids({ version: "released" })).toEqual(["osa_c"]);
    // Rows without the field (older servers) match no version option.
    expect(ids({ version: "unreleased" })).toEqual(["osa_a"]);
    expect(ids({ only: ["osa_a", "osa_b"] })).toEqual(["osa_b", "osa_a"]);
  });

  it("sorts by name or update time in either direction", () => {
    expect(ids({ sort: { key: "name", direction: "ascending" } })).toEqual(["osa_a", "osa_b", "osa_c"]);
    expect(ids({ sort: { key: "name", direction: "descending" } })).toEqual(["osa_c", "osa_b", "osa_a"]);
    expect(ids({ sort: { key: "updated", direction: "ascending" } })).toEqual(["osa_a", "osa_c", "osa_b"]);
  });

  it("opens 我聘用的 on the Agents in use and counts the others for the line under the table", () => {
    expect(ids({}, "hired")).toEqual(["osa_a"]);
    expect(statusCounts(viewRows(items, "hired"), "hired")).toEqual({ active: 1, disabled: 1, unavailable: 2 });
  });

  it("searches the owner only on 团队智能体", () => {
    const team = item("osa_t", "Team helper", { relationship: "team", source: { kind: "team", owner_label: "王敏", owner_user_id: "usr_2" } });
    expect(filterTableRows([team], { ...defaultTableQuery("team"), query: "王敏" }, "team", text)).toHaveLength(1);
    expect(filterTableRows([team], { ...defaultTableQuery("shared"), query: "王敏" }, "shared", text)).toHaveLength(0);
  });
});

describe("table conditions", () => {
  it("treats only a changed condition as narrowing, not the sort, and clears every condition but the sort", () => {
    expect(tableQueryNarrowed(defaultTableQuery("hired"), "hired")).toBe(false);
    expect(tableQueryNarrowed({ ...defaultTableQuery("created"), query: "  " }, "created")).toBe(false);
    expect(tableQueryNarrowed({ ...defaultTableQuery("created"), sort: { key: "name", direction: "ascending" } }, "created")).toBe(false);
    expect(tableQueryNarrowed({ ...defaultTableQuery("hired"), status: "all" }, "hired")).toBe(true);
    const cleared = clearedTableQuery({ ...defaultTableQuery("hired"), owner: "me", only: ["osa_1"] });
    expect(cleared.status).toBe("all");
    expect(cleared.owner).toBe("all");
    expect(cleared.only).toBeNull();
    expect(cleared.sort).toEqual(defaultTableQuery("hired").sort);
  });

  it("lists archived Agents newest first and searches them by name", () => {
    const older = { ...ARCHIVED_ROW, agent_id: "osa_older", display_name: "Older", archived_at: "2026-09-01T00:00:00Z" };
    const query = defaultTableQuery("archived");
    expect(archivedTableRows([older, ARCHIVED_ROW, item("osa_1", "A")], query, "zh-CN").map((row) => row.agent_id)).toEqual(["osa_old", "osa_older"]);
    expect(archivedTableRows([older, ARCHIVED_ROW], { ...query, query: "older" }, "zh-CN").map((row) => row.agent_id)).toEqual(["osa_older"]);
  });
});
