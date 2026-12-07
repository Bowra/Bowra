"""Impact preview before disabling a Plugin or Tool (capability-center tech design §8.6)."""

from __future__ import annotations

import json

import aiosqlite
from bowhead_core.resource_disable_impact import disable_impact, usage_summary

# Only the columns the preview reads; the gateway test runs the same queries on the migrated schema.
_SCHEMA = """
CREATE TABLE team_subagent (id TEXT, team_id TEXT, name TEXT, display_name TEXT, status TEXT, live_revision_id TEXT);
CREATE TABLE team_subagent_revision (id TEXT, team_id TEXT, definition_json TEXT);
CREATE TABLE team_capability (id TEXT, team_id TEXT, current_revision INTEGER);
CREATE TABLE team_capability_resource (capability_id TEXT, revision INTEGER, kind TEXT, resource_ref TEXT);
CREATE TABLE workspaces (id TEXT, team_id TEXT);
CREATE TABLE scheduled_jobs (id TEXT, name TEXT, workspace_id TEXT, status TEXT);
CREATE TABLE scheduled_job_agent_binding (job_id TEXT, agent_id TEXT, state TEXT);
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
            await db.execute("INSERT INTO team_subagent VALUES (?,'t1',?,?,'enabled',?)", (agent_id, name, name.title(), f"arv_{agent_id}"))
            await db.execute("INSERT INTO team_subagent_revision VALUES (?,'t1',?)", (f"arv_{agent_id}", json.dumps(definition)))
        await db.execute("INSERT INTO team_subagent VALUES ('ts_off','t1','off','Off','disabled','arv_off')")
        await db.execute("INSERT INTO team_subagent_revision VALUES ('arv_off','t1',?)", (json.dumps({"tool_refs": ["web_search"]}),))
        await db.execute("INSERT INTO team_capability VALUES ('tcap_pack','t1',2)")
        await db.executemany("INSERT INTO team_capability_resource VALUES ('tcap_pack',?, 'tool', ?)", [(1, "web_map"), (2, "web_search")])
        await db.execute("INSERT INTO workspaces VALUES ('ws1','t1')")
        await db.executemany(
            "INSERT INTO scheduled_jobs VALUES (?,?, 'ws1', ?)",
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
            "system_agents": len(impact["system_agents"]),
            "scheduled_tasks": len(impact["scheduled_tasks"]),
        }
        assert summary[section][ident] == expected, (kind, ident)
    assert summary["builtin_tools"]["web_search"]["team_agents"] == 3
    assert summary["team_plugins"]["tcap_pack"] == {"team_agents": 1, "system_agents": 0, "scheduled_tasks": 1}


async def test_usage_summary_counts_external_tools_and_skips_disabled_agents(tmp_path):
    summary = await usage_summary(await _db(tmp_path), "t1")
    assert summary["external_tools"] == {"teammcp.ibt_src.read_rows": {"team_agents": 1, "system_agents": 0, "scheduled_tasks": 0}}
    # ts_off is disabled: its web_search does not count, and the malformed selection did not stop the read.
    assert summary["builtin_tools"]["web_search"]["team_agents"] == 3
