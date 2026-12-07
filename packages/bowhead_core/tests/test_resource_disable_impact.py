"""Impact preview before disabling a Plugin or Tool (capability-center tech design §8.6)."""

from __future__ import annotations

import json

import aiosqlite
from bowhead_core.resource_disable_impact import TeamToolFacts, disable_impact, usage_detail, usage_summary

# Only the columns the preview reads; the gateway test runs the same queries on the migrated schema.
_SCHEMA = """
CREATE TABLE team_subagent (
  id TEXT, team_id TEXT, name TEXT, display_name TEXT, status TEXT, live_revision_id TEXT, description TEXT DEFAULT '',
  lifecycle_state TEXT
);
CREATE TABLE team_subagent_revision (id TEXT, team_id TEXT, definition_json TEXT);
CREATE TABLE team_capability (id TEXT, team_id TEXT, current_revision INTEGER);
CREATE TABLE team_capability_revision (capability_id TEXT, revision INTEGER, name TEXT);
CREATE TABLE team_capability_resource (capability_id TEXT, revision INTEGER, kind TEXT, resource_ref TEXT);
CREATE TABLE workspaces (id TEXT, team_id TEXT);
CREATE TABLE scheduled_jobs (
  id TEXT, name TEXT, workspace_id TEXT, status TEXT, cron TEXT DEFAULT '0 9 * * 1', tz TEXT DEFAULT 'Asia/Shanghai',
  next_run_at TEXT, last_run_at TEXT, failure_count INTEGER DEFAULT 0, user_id TEXT DEFAULT 'usr_owner'
);
CREATE TABLE scheduled_job_agent_binding (job_id TEXT, agent_id TEXT, state TEXT);
CREATE TABLE sessions (id TEXT, origin TEXT);
CREATE TABLE turns (id TEXT, session_id TEXT);
CREATE TABLE turn_agent_execution (
  id TEXT, team_id TEXT, turn_id TEXT, agent_id TEXT, agent_source_kind TEXT, created_at TEXT, started_at TEXT
);
"""


async def _db(tmp_path) -> str:
    path = str(tmp_path / "impact.db")
    async with aiosqlite.connect(path) as db:
        await db.executescript(_SCHEMA)
        agents = [
            ("ts_direct", "direct", {"tool_refs": ["web_search"]}),
            ("ts_plugin", "plugin", {"tool_refs": [], "capability_ids": ["tcap_pack"]}),
            ("ts_other", "other", {"tool_refs": ["bi_query"]}),
            ("ts_builtin", "builtin", {"tool_refs": [], "builtin_plugin_ids": ["builtin:web-research"]}),
            # An external Tool, and a malformed Plugin selection that must not hide the rest of the team.
            # skill_read is an internal part, not an external Tool, so external usage never lists it.
            ("ts_external", "external", {"tool_refs": ["teammcp.ibt_src.read_rows", "skill_read"], "capability_ids": ["not-a-plugin"]}),
        ]
        for agent_id, name, definition in agents:
            await db.execute(
                "INSERT INTO team_subagent(id,team_id,name,display_name,status,live_revision_id) VALUES (?,'t1',?,?,'enabled',?)",
                (agent_id, name, name.title(), f"arv_{agent_id}"),
            )
            await db.execute("INSERT INTO team_subagent_revision VALUES (?,'t1',?)", (f"arv_{agent_id}", json.dumps(definition)))
        await db.execute(
            "INSERT INTO team_subagent(id,team_id,name,display_name,status,live_revision_id) VALUES ('ts_off','t1','off','Off','disabled','arv_off')"
        )
        await db.execute("INSERT INTO team_subagent_revision VALUES ('arv_off','t1',?)", (json.dumps({"tool_refs": ["web_search"]}),))
        await db.execute("INSERT INTO team_capability VALUES ('tcap_pack','t1',2)")
        await db.execute("INSERT INTO team_capability_revision VALUES ('tcap_pack',2,'Research pack')")
        await db.executemany("INSERT INTO team_capability_resource VALUES ('tcap_pack',?, 'tool', ?)", [(1, "web_map"), (2, "web_search")])
        await db.execute("INSERT INTO workspaces VALUES ('ws1','t1')")
        await db.executemany(
            "INSERT INTO scheduled_jobs(id,name,workspace_id,status) VALUES (?,?, 'ws1', ?)",
            [("job_1", "Weekly", "active"), ("job_2", "Paused", "paused"), ("job_3", "Lead digest", "active")],
        )
        await db.executemany(
            "INSERT INTO scheduled_job_agent_binding VALUES (?,?, 'ready')",
            [("job_1", "ts_plugin"), ("job_2", "ts_direct"), ("job_3", "system:lead")],
        )
        await db.commit()
    return path


async def test_tool_impact_covers_direct_plugin_and_system_agents(tmp_path):
    impact = await disable_impact(await _db(tmp_path), "t1", "builtin_tool", "web_search")
    assert {item["name"] for item in impact["system_agents"]} >= {"lead", "compute"}
    assert [item["id"] for item in impact["team_agents"]] == ["ts_builtin", "ts_direct", "ts_plugin"]
    # job_2 is paused, so only the active schedules of affected Agents are listed.
    assert [item["id"] for item in impact["scheduled_tasks"]] == ["job_3", "job_1"]


async def test_team_plugin_impact_lists_agents_that_select_it(tmp_path):
    impact = await disable_impact(await _db(tmp_path), "t1", "team_plugin", "tcap_pack")
    assert impact["system_agents"] == []
    assert [item["id"] for item in impact["team_agents"]] == ["ts_plugin"]
    assert [item["id"] for item in impact["scheduled_tasks"]] == ["job_1"]


async def test_builtin_plugin_impact_is_its_tool_group_from_every_source(tmp_path):
    path = await _db(tmp_path)
    impact = await disable_impact(path, "t1", "builtin_plugin", "web-research")
    assert {item["name"] for item in impact["system_agents"]} == {"compute", "lead", "marketing-analyst"}
    # The group's Tools go from every source: the Plugin, a direct selection, or a team Plugin bringing one.
    assert [item["id"] for item in impact["team_agents"]] == ["ts_builtin", "ts_direct", "ts_plugin"]
    assert [item["id"] for item in impact["scheduled_tasks"]] == ["job_3", "job_1"]
    settings = await disable_impact(path, "t1", "builtin_plugin", "settings-space-preferences")
    assert [item["name"] for item in settings["system_agents"]] == ["configuration-agent"]


async def test_unknown_resources_return_none(tmp_path):
    path = await _db(tmp_path)
    assert await disable_impact(path, "t1", "builtin_plugin", "nope") is None
    assert await disable_impact(path, "t1", "builtin_tool", "skill_read") is None
    assert await disable_impact(path, "t1", "team_plugin", "tcap_missing") is None


async def test_lead_is_not_listed_for_tools_its_run_denies(tmp_path):
    impact = await disable_impact(await _db(tmp_path), "t1", "builtin_tool", "bi_query")
    assert "lead" not in {item["name"] for item in impact["system_agents"]}


def test_sandbox_impact_follows_runtime_names():
    from bowhead_core.resource_disable_impact import _affected_system_agents

    # System manifests list python_exec; the user-facing Tool and Plugin name python_sandbox.
    assert "compute" in _affected_system_agents("builtin_tool", "python_sandbox")
    assert "compute" in _affected_system_agents("builtin_plugin", "code-computation")


async def test_usage_summary_counts_what_each_impact_preview_lists(tmp_path):
    from bowhead_core.agents._generated.tool_kinds import USER_VISIBLE_TOOLS
    from bowhead_core.system_plugins import builtin_plugins

    path = await _db(tmp_path)
    summary = await usage_summary(path, "t1")
    checks = [("builtin_tools", "builtin_tool", name) for name in sorted(USER_VISIBLE_TOOLS)]
    checks += [("builtin_plugins", "builtin_plugin", name) for name in sorted({plugin.name for plugin in builtin_plugins()})]
    checks += [("team_plugins", "team_plugin", "tcap_pack")]
    for section, kind, ident in checks:
        impact = await disable_impact(path, "t1", kind, ident)
        assert impact is not None, (kind, ident)
        expected = {
            "team_agents": len(impact["team_agents"]),
            "disabled_team_agents": len(impact["disabled_team_agents"]),
            "system_agents": len(impact["system_agents"]),
            "scheduled_tasks": len(impact["scheduled_tasks"]),
        }
        assert summary[section][ident] == expected, (kind, ident)
    assert summary["builtin_tools"]["web_search"]["team_agents"] == 3
    assert summary["team_plugins"]["tcap_pack"] == {"team_agents": 1, "disabled_team_agents": 0, "system_agents": 0, "scheduled_tasks": 1}


async def test_usage_summary_counts_external_tools_and_disabled_agents_apart(tmp_path):
    summary = await usage_summary(await _db(tmp_path), "t1")
    assert summary["external_tools"] == {
        "teammcp.ibt_src.read_rows": {"team_agents": 1, "disabled_team_agents": 0, "system_agents": 0, "scheduled_tasks": 0}
    }
    # ts_off is disabled: its web_search is counted apart, and the malformed selection did not stop the read.
    assert summary["builtin_tools"]["web_search"]["team_agents"] == 3
    assert summary["builtin_tools"]["web_search"]["disabled_team_agents"] == 1
    # Without the team Tool facts nothing is said about connections or built-in helpers.
    assert summary["connections"] == {}


def _decision(owner: str, *, visible: bool = False, govern: bool = False):
    from types import SimpleNamespace

    return SimpleNamespace(owner_user_id=owner, resolution=SimpleNamespace(catalog_visible=visible, can_govern=govern))


async def test_usage_detail_lists_the_impact_agents_with_owner_link_runs_and_schedules(tmp_path, monkeypatch):
    from datetime import UTC, datetime, timedelta

    from bowhead_core.team_subagent_access import TeamSubagentAccessResolver

    path = await _db(tmp_path)
    now = datetime.now(UTC)
    recent, older, stale = ((now - timedelta(days=days)).isoformat() for days in (2, 5, 40))
    async with aiosqlite.connect(path) as db:
        await db.executemany("INSERT INTO sessions VALUES (?,?)", [("s_chat", "normal"), ("s_trial", "agent_trial")])
        await db.executemany("INSERT INTO turns VALUES (?,?)", [("t_chat", "s_chat"), ("t_trial", "s_trial")])
        await db.executemany(
            "INSERT INTO turn_agent_execution VALUES (?, 't1', ?, ?, ?, ?, ?)",
            [
                ("aex_1", "t_chat", "ts_direct", "team", older, older),
                ("aex_2", "t_chat", "ts_direct", "team", stale, stale),
                # Admitted but never started, and an Owner draft trial: neither is a run.
                ("aex_3", "t_chat", "ts_direct", "team", recent, None),
                ("aex_4", "t_trial", "ts_direct", "team", recent, recent),
                ("aex_5", "t_chat", "system:lead", "system", recent, recent),
            ],
        )
        await db.execute("UPDATE scheduled_jobs SET failure_count=2, next_run_at='2026-12-08T01:00:00+00:00' WHERE id='job_1'")
        await db.commit()
    seen: dict[str, object] = {}

    async def resolve(self, db, *, team_id, actor_user_id, subagent_ids, governance_action_allowed, now):
        seen.update(ids=sorted(subagent_ids), actor=actor_user_id, governance=governance_action_allowed)
        return {"ts_builtin": _decision("usr_a"), "ts_direct": _decision("usr_b", visible=True)}

    monkeypatch.setattr(TeamSubagentAccessResolver, "resolve_many_in_connection", resolve)
    detail = await usage_detail(path, "t1", "usr_admin", "builtin_plugin", "web-research")
    assert detail is not None
    impact = await disable_impact(path, "t1", "builtin_plugin", "web-research")
    # The same Agents the off confirmation names: team Agents first, then the built-in helpers.
    assert [row["id"] for row in detail["agents"]] == [item["id"] for item in impact["team_agents"]] + [
        f"system:{item['name']}" for item in impact["system_agents"]
    ]
    assert seen == {"ids": ["ts_builtin", "ts_direct", "ts_plugin"], "actor": "usr_admin", "governance": True}
    rows = {row["id"]: row for row in detail["agents"]}
    assert rows["ts_builtin"]["via"] == {"kind": "selected_plugin"}
    assert rows["ts_plugin"]["via"] == {"kind": "team_plugin", "id": "tcap_pack", "name": "Research pack"}
    assert rows["ts_direct"]["via"] == {"kind": "selected_tools", "tools": ["web_search"]}
    assert rows["system:lead"]["via"] == {"kind": "builtin"}
    # Linked only where the viewer may open the Agent; an Agent the resolver did not return has no owner or link.
    assert (rows["ts_direct"]["href"], rows["ts_direct"]["owner_user_id"]) == ("/agents/detail/?id=ts_direct", "usr_b")
    assert (rows["ts_builtin"]["href"], rows["ts_builtin"]["owner_user_id"]) == (None, "usr_a")
    assert (rows["ts_plugin"]["href"], rows["ts_plugin"]["owner_user_id"]) == (None, None)
    assert rows["system:lead"]["href"] == "/agents/manage/builtin/lead/"
    assert (rows["ts_direct"]["runs_30d"], rows["ts_direct"]["last_run_at"]) == (1, older)
    assert (rows["system:lead"]["runs_30d"], rows["ts_plugin"]["runs_30d"]) == (1, 0)
    assert (rows["ts_plugin"]["schedule_count"], rows["system:lead"]["schedule_count"], rows["ts_direct"]["schedule_count"]) == (1, 1, 0)
    assert [(job["id"], job["agent_name"]) for job in detail["schedules"]] == [("job_3", "lead"), ("job_1", "Plugin")]
    weekly = detail["schedules"][1]
    assert (weekly["cron"], weekly["failure_count"], weekly["next_run_at"], weekly["owner_user_id"]) == (
        "0 9 * * 1",
        2,
        "2026-12-08T01:00:00+00:00",
        "usr_owner",
    )
    assert detail["totals"] == {
        "team_agents": 3,
        "system_agents": len(impact["system_agents"]),
        "scheduled_tasks": 2,
        "runs_30d": 2,
        "last_run_at": recent,
    }


async def test_usage_detail_of_a_team_plugin_has_no_via_and_unknown_ids_return_none(tmp_path, monkeypatch):
    from bowhead_core.team_subagent_access import TeamSubagentAccessResolver

    async def resolve(self, db, **_kwargs):
        return {}

    monkeypatch.setattr(TeamSubagentAccessResolver, "resolve_many_in_connection", resolve)
    path = await _db(tmp_path)
    detail = await usage_detail(path, "t1", "usr_admin", "team_plugin", "tcap_pack")
    assert detail is not None
    assert [row["id"] for row in detail["agents"]] == ["ts_plugin"]
    assert "via" not in detail["agents"][0]
    assert [job["id"] for job in detail["schedules"]] == ["job_1"]
    assert await usage_detail(path, "t1", "usr_admin", "team_plugin", "tcap_missing") is None
    assert await usage_detail(path, "t1", "usr_admin", "builtin_plugin", "nope") is None


async def _add_agent(path: str, agent_id: str, definition: dict, *, status: str = "enabled", lifecycle: str | None = None) -> None:
    async with aiosqlite.connect(path) as db:
        await db.execute(
            "INSERT INTO team_subagent(id,team_id,name,display_name,status,live_revision_id,lifecycle_state) VALUES (?,'t1',?,?,?,?,?)",
            (agent_id, agent_id, agent_id.title(), status, f"arv_{agent_id}", lifecycle),
        )
        await db.execute("INSERT INTO team_subagent_revision VALUES (?,'t1',?)", (f"arv_{agent_id}", json.dumps(definition)))
        await db.commit()


async def test_agents_are_read_as_a_run_reads_them(tmp_path):
    """An imported baseline keeps its Tools in tool_refs_json under former names; an archived Agent counts for nothing."""
    path = await _db(tmp_path)
    await _add_agent(path, "ts_legacy", {"tool_refs_json": json.dumps(["canvas_add_chart", "web_search"])})
    await _add_agent(path, "ts_archived", {"tool_refs": ["web_search"]}, lifecycle="archived")
    summary = await usage_summary(path, "t1")
    assert summary["builtin_tools"]["add_chart"]["team_agents"] == 1
    assert summary["builtin_tools"]["web_search"]["team_agents"] == 4
    impact = await disable_impact(path, "t1", "builtin_tool", "add_chart")
    assert [item["id"] for item in impact["team_agents"]] == ["ts_legacy"]
    assert impact["team_agents"][0]["via"] == [{"kind": "selected"}]


async def test_tool_impact_says_how_each_agent_got_it(tmp_path):
    path = await _db(tmp_path)
    await _add_agent(path, "ts_both", {"tool_refs": ["web_search"], "builtin_plugin_ids": ["builtin:web-research"]})
    impact = await disable_impact(path, "t1", "builtin_tool", "web_search")
    via = {item["id"]: item["via"] for item in impact["team_agents"]}
    assert via["ts_direct"] == [{"kind": "selected"}]
    assert via["ts_plugin"] == [{"kind": "team_plugin", "id": "tcap_pack", "name": "Research pack"}]
    assert via["ts_builtin"] == [{"kind": "builtin_plugin", "name": "web-research"}]
    assert via["ts_both"] == [{"kind": "selected"}, {"kind": "builtin_plugin", "name": "web-research"}]
    assert [item["id"] for item in impact["disabled_team_agents"]] == ["ts_off"]
    # Without a viewer no Agent is linked.
    assert all(item["href"] is None for item in impact["team_agents"])
    # Plugin previews list Agents without a per-Tool source.
    assert "via" not in (await disable_impact(path, "t1", "team_plugin", "tcap_pack"))["team_agents"][0]


async def test_external_tool_usage_and_connection_union(tmp_path):
    path = await _db(tmp_path)
    await _add_agent(
        path, "ts_whole", {"tool_refs": ["teammcp.ibt_src.read_rows", "teammcp.ibt_src.write_rows"], "team_tool_connections": ["ibt_src"]}
    )
    await _add_agent(path, "ts_parked", {"tool_refs": ["teammcp.ibt_src.write_rows"]}, status="disabled")
    async with aiosqlite.connect(path) as db:
        await db.executemany(
            "INSERT INTO scheduled_jobs(id,name,workspace_id,status) VALUES (?,?,'ws1','active')", [("job_4", "Nightly"), ("job_5", "Parked")]
        )
        await db.executemany("INSERT INTO scheduled_job_agent_binding VALUES (?,?,'ready')", [("job_4", "ts_whole"), ("job_5", "ts_parked")])
        await db.commit()
    facts = TeamToolFacts(
        source_of={"teammcp.ibt_src.read_rows": "ibt_src", "teammcp.ibt_src.write_rows": "ibt_src", "teammcp.ibt_idle.ping": "ibt_idle"},
        helper_refs=frozenset({"teammcp.ibt_src.read_rows", "teammcp.ibt_idle.ping"}),
    )

    impact = await disable_impact(path, "t1", "external_tool", "teammcp.ibt_src.read_rows", team_tools=facts)
    assert impact["system_agents"] == [] and impact["builtin_helpers"] is True
    assert {item["id"]: item["via"] for item in impact["team_agents"]} == {
        "ts_external": [{"kind": "selected"}],
        "ts_whole": [{"kind": "connection", "id": "ibt_src"}],
    }
    write = await disable_impact(path, "t1", "external_tool", "teammcp.ibt_src.write_rows", team_tools=facts)
    assert write["builtin_helpers"] is False
    assert [item["id"] for item in write["disabled_team_agents"]] == ["ts_parked"]
    # A disabled Agent's task cannot run, so only the enabled Agents' tasks are listed.
    assert [item["id"] for item in write["scheduled_tasks"]] == ["job_4"]
    assert await disable_impact(path, "t1", "external_tool", "teammcp.gone.op", team_tools=facts) is None

    summary = await usage_summary(path, "t1", team_tools=facts)
    assert summary["external_tools"]["teammcp.ibt_src.write_rows"] == {
        "team_agents": 1,
        "disabled_team_agents": 1,
        "system_agents": 0,
        "scheduled_tasks": 1,
        "builtin_helpers": False,
    }
    # A connection counts the union of its Tools: ts_external and ts_whole enabled, ts_parked disabled.
    assert summary["connections"]["ibt_src"] == {
        "team_agents": 2,
        "disabled_team_agents": 1,
        "system_agents": 0,
        "scheduled_tasks": 1,
        "builtin_helpers": True,
    }
    # A connection only built-in helpers are offered is listed for that fact.
    assert summary["connections"]["ibt_idle"] == {
        "team_agents": 0,
        "disabled_team_agents": 0,
        "system_agents": 0,
        "scheduled_tasks": 0,
        "builtin_helpers": True,
    }


async def test_agents_are_linked_only_where_the_agent_page_opens(tmp_path, monkeypatch):
    """The Agent page opens for Agents in the viewer's catalog; governing an Agent alone would open a not-found page."""
    from bowhead_core.team_subagent_access import TeamSubagentAccessResolver

    async def resolve(self, db, **_kwargs):
        return {"ts_direct": _decision("usr_b", visible=True), "ts_plugin": _decision("usr_a", govern=True)}

    monkeypatch.setattr(TeamSubagentAccessResolver, "resolve_many_in_connection", resolve)
    path = await _db(tmp_path)
    impact = await disable_impact(path, "t1", "builtin_tool", "web_search", actor_user_id="usr_admin")
    links = {item["id"]: item["href"] for item in [*impact["team_agents"], *impact["disabled_team_agents"]]}
    assert links == {"ts_direct": "/agents/detail/?id=ts_direct", "ts_plugin": None, "ts_builtin": None, "ts_off": None}
    detail = await usage_detail(path, "t1", "usr_admin", "team_plugin", "tcap_pack")
    assert [(row["id"], row["href"]) for row in detail["agents"]] == [("ts_plugin", None)]
