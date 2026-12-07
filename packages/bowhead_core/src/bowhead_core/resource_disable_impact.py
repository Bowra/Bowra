"""Impact preview before turning off a built-in Tool, a built-in Plugin's group of Tools, or a team Plugin.

Capability Center tech design §8.6 and IA P1 tech design §2.3: which Agents (system and team) and active
scheduled tasks would lose something. A general built-in Plugin has no switch of its own; its preview is the
group's: every Agent that can call any of its Tools, from any source. Display only; never used as an
authorization decision.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache
from typing import Any, Literal

from bowhead_core.resource_disable import runtime_tool_name

ImpactKind = Literal["builtin_plugin", "team_plugin", "builtin_tool"]


@dataclass(frozen=True)
class _SystemAgent:
    name: str
    tools: frozenset[str]
    plugins: frozenset[str]


@lru_cache(maxsize=1)
def _system_agents() -> tuple[_SystemAgent, ...]:
    from bowhead_core.agents.registry import AgentRegistry

    registry = AgentRegistry.bootstrap()
    agents = []
    for name in registry.list_all():
        manifest = registry.get(name)
        plugins = frozenset(ref.removeprefix("builtin:").split("@", 1)[0] for ref in manifest.plugins)
        from bowhead_core.system_plugins import resolve_system_plugins

        resolved_tools, _ = resolve_system_plugins(manifest.plugins, manifest.tools.allow, manifest.skill_grants)
        allowed = set(resolved_tools)
        if name == "lead":
            # Lead's per-run deny list removes these even though the manifest allows them.
            from bowhead_core.agents.lead_orchestrator import _LEAD_TOOL_DENY

            allowed -= _LEAD_TOOL_DENY
        # Compare the names a run compares (renames; python_exec counts as the python_sandbox Tool).
        tools = frozenset(runtime_tool_name(tool) for tool in allowed)
        agents.append(_SystemAgent(name=name, tools=tools, plugins=plugins))
    return tuple(agents)


def _builtin_plugin_tools(name: str) -> tuple[frozenset[str], str] | None:
    from bowhead_core.system_plugins import builtin_plugins

    versions = [plugin for plugin in builtin_plugins() if plugin.name == name]
    if not versions:
        return None
    latest = max(versions, key=lambda plugin: plugin.version)
    return frozenset(runtime_tool_name(tool) for tool in latest.tools), latest.family


def _affected_system_agents(kind: ImpactKind, ident: str) -> list[str] | None:
    if kind == "team_plugin":
        return []
    if kind == "builtin_tool":
        return [agent.name for agent in _system_agents() if ident in agent.tools]
    found = _builtin_plugin_tools(ident)
    if found is None:
        return None
    tools, family = found
    if family == "settings":
        return [agent.name for agent in _system_agents() if ident in agent.plugins]
    # Option C (§7): a system Agent's Tool that belongs to the Plugin counts as coming from it.
    return [agent.name for agent in _system_agents() if ident in agent.plugins or agent.tools & tools]


def _selected_builtin_names(definition: dict[str, Any]) -> set[str]:
    """Built-in Plugin names a team Agent selected (``builtin_plugin_ids``); malformed values are ignored."""
    value = definition.get("builtin_plugin_ids")
    if not isinstance(value, list):
        return set()
    return {item.removeprefix("builtin:") for item in value if isinstance(item, str) and item.startswith("builtin:")}


def _selected_team_plugins(definition: dict[str, Any]) -> frozenset[str]:
    """Team Plugin ids a team Agent selected (``capability_ids``); a malformed selection counts as none."""
    from bowhead_core.team_plugin_store import TeamPluginError, selected_plugin_ids

    try:
        return frozenset(selected_plugin_ids(definition))
    except TeamPluginError:
        return frozenset()


async def _team_plugin_tools(db: Any, team_id: str, plugin_ids: set[str]) -> dict[str, set[str]]:
    contents: dict[str, set[str]] = {}
    for plugin_id in plugin_ids:
        async with db.execute(
            """SELECT resource.resource_ref FROM team_capability capability
               JOIN team_capability_resource resource
                 ON resource.capability_id=capability.id AND resource.revision=capability.current_revision
               WHERE capability.team_id=? AND capability.id=? AND resource.kind='tool'""",
            (team_id, plugin_id),
        ) as cursor:
            contents[plugin_id] = {runtime_tool_name(str(row[0])) for row in await cursor.fetchall()}
    return contents


@dataclass(frozen=True)
class _TeamAgent:
    id: str
    name: str
    display_name: str
    team_plugins: frozenset[str]
    builtin_plugins: frozenset[str]
    # Runtime Tool names it can call: its own selection plus every Tool its built-in and team Plugins bring.
    tools: frozenset[str]


async def _live_team_agents(db: Any, team_id: str) -> list[_TeamAgent]:
    """Enabled team Agents with what their live revision can call; malformed definitions are skipped."""
    async with db.execute(
        """SELECT agent.id, agent.name, agent.display_name, revision.definition_json
           FROM team_subagent agent
           JOIN team_subagent_revision revision ON revision.id=agent.live_revision_id AND revision.team_id=agent.team_id
           WHERE agent.team_id=? AND agent.status='enabled'
           ORDER BY agent.display_name, agent.name""",
        (team_id,),
    ) as cursor:
        rows = await cursor.fetchall()
    parsed: list[tuple[str, str, str, dict[str, Any]]] = []
    for agent_id, name, display_name, definition_json in rows:
        try:
            definition = json.loads(definition_json)
        except (TypeError, ValueError):
            continue
        if isinstance(definition, dict):
            parsed.append((str(agent_id), str(name), str(display_name or name), definition))
    wanted = {plugin_id for *_rest, definition in parsed for plugin_id in _selected_team_plugins(definition)}
    plugin_tools = await _team_plugin_tools(db, team_id, wanted)
    agents = []
    for agent_id, name, display_name, definition in parsed:
        team_plugins = _selected_team_plugins(definition)
        builtin = frozenset(_selected_builtin_names(definition))
        tool_refs = definition.get("tool_refs")
        tools = {runtime_tool_name(tool) for tool in tool_refs if isinstance(tool, str)} if isinstance(tool_refs, list) else set()
        for plugin_id in team_plugins:
            tools |= plugin_tools.get(plugin_id, set())
        for plugin_name in builtin:
            tools |= (_builtin_plugin_tools(plugin_name) or (frozenset(), ""))[0]
        agents.append(_TeamAgent(agent_id, name, display_name, team_plugins, builtin, frozenset(tools)))
    return agents


def _affects(agent: _TeamAgent, kind: ImpactKind, ident: str) -> bool:
    """Whether turning the resource off takes something from this Agent (the one rule behind both reads)."""
    if kind == "team_plugin":
        return ident in agent.team_plugins
    if kind == "builtin_tool":
        return ident in agent.tools
    # A general built-in Plugin's group: the Tools go from every source, so any Agent that can call one of them
    # is affected, whether it selected the Plugin or the Tool. Team Agents cannot select settings Plugins.
    found = _builtin_plugin_tools(ident)
    tools = found[0] if found is not None and found[1] == "general" else frozenset()
    return ident in agent.builtin_plugins or bool(agent.tools & tools)


async def _active_schedules(db: Any, team_id: str) -> dict[str, list[tuple[str, str]]]:
    """Active scheduled tasks with a ready Agent binding, by bound Agent id: ``[(job id, job name)]``."""
    async with db.execute(
        """SELECT job.id, job.name, binding.agent_id
           FROM scheduled_job_agent_binding binding
           JOIN scheduled_jobs job ON job.id=binding.job_id
           JOIN workspaces workspace ON workspace.id=job.workspace_id
           WHERE workspace.team_id=? AND binding.state='ready' AND job.status='active'
           ORDER BY job.name, job.id""",
        (team_id,),
    ) as cursor:
        rows = await cursor.fetchall()
    by_agent: dict[str, list[tuple[str, str]]] = {}
    for job_id, job_name, agent_id in rows:
        by_agent.setdefault(str(agent_id), []).append((str(job_id), str(job_name)))
    return by_agent


async def disable_impact(db_path: str, team_id: str, kind: ImpactKind, ident: str) -> dict[str, Any] | None:
    """Agents and active scheduled tasks affected by disabling one resource; None if it does not exist."""
    from bowhead_core._db import open_shared_ctx
    from bowhead_core.agents._generated.tool_kinds import USER_VISIBLE_TOOLS

    if kind == "builtin_tool" and ident not in USER_VISIBLE_TOOLS:
        return None
    if kind == "builtin_tool":
        ident = runtime_tool_name(ident)
    system_agents = _affected_system_agents(kind, ident)
    if system_agents is None:
        return None
    async with open_shared_ctx(db_path) as db:
        if kind == "team_plugin":
            async with db.execute("SELECT 1 FROM team_capability WHERE team_id=? AND id=?", (team_id, ident)) as cursor:
                if await cursor.fetchone() is None:
                    return None
        agents = await _live_team_agents(db, team_id)
        schedules_by_agent = await _active_schedules(db, team_id)
    team_agents = [{"id": agent.id, "name": agent.name, "display_name": agent.display_name} for agent in agents if _affects(agent, kind, ident)]
    agent_ids = [f"system:{name}" for name in system_agents] + [item["id"] for item in team_agents]
    jobs = {job: (name, agent_id) for agent_id in agent_ids for job, name in schedules_by_agent.get(agent_id, [])}
    schedules = [
        {"id": job, "name": name, "agent_id": agent_id} for job, (name, agent_id) in sorted(jobs.items(), key=lambda item: (item[1][0], item[0]))
    ]
    return {
        "kind": kind,
        "id": ident,
        "system_agents": [{"name": name} for name in system_agents],
        "team_agents": team_agents,
        "scheduled_tasks": schedules,
    }


def _count(system_agents: list[str], team_agent_ids: list[str], schedules_by_agent: dict[str, list[tuple[str, str]]]) -> dict[str, int]:
    agent_ids = [f"system:{name}" for name in system_agents] + team_agent_ids
    jobs = {job for agent_id in agent_ids for job, _name in schedules_by_agent.get(agent_id, [])}
    return {"team_agents": len(team_agent_ids), "system_agents": len(system_agents), "scheduled_tasks": len(jobs)}


async def usage_summary(db_path: str, team_id: str) -> dict[str, dict[str, dict[str, int]]]:
    """How many Agents and active scheduled tasks use each built-in Tool, built-in Plugin, team Plugin and external
    Tool: the counts of the lists ``disable_impact`` returns for each, read in one pass. Display only.

    External Tools are team-connection Tools (``teammcp.*``), keyed by the ref team Agents select (the catalog's
    stable ref), and count team Agents only; whether built-in helpers can use a source is reported on the Tool
    Source list.
    """
    from bowhead_core._db import open_shared_ctx
    from bowhead_core.agents._generated.tool_kinds import USER_VISIBLE_TOOLS
    from bowhead_core.system_plugins import builtin_plugins

    async with open_shared_ctx(db_path) as db:
        agents = await _live_team_agents(db, team_id)
        async with db.execute("SELECT id FROM team_capability WHERE team_id=? ORDER BY id", (team_id,)) as cursor:
            team_plugin_ids = [str(row[0]) for row in await cursor.fetchall()]
        schedules_by_agent = await _active_schedules(db, team_id)

    def summarize(kind: ImpactKind, ident: str, system_agents: list[str]) -> dict[str, int]:
        return _count(system_agents, [agent.id for agent in agents if _affects(agent, kind, ident)], schedules_by_agent)

    builtin_tools = {}
    for name in sorted(USER_VISIBLE_TOOLS):
        runtime = runtime_tool_name(name)
        builtin_tools[name] = summarize("builtin_tool", runtime, _affected_system_agents("builtin_tool", runtime) or [])
    plugin_names = sorted({plugin.name for plugin in builtin_plugins()})
    builtin = {name: summarize("builtin_plugin", name, _affected_system_agents("builtin_plugin", name) or []) for name in plugin_names}
    team = {plugin_id: summarize("team_plugin", plugin_id, []) for plugin_id in team_plugin_ids}
    # Only team-connection Tools; internal parts an Agent carries (``skill_read``) are not external Tools.
    external_refs = sorted({tool for agent in agents for tool in agent.tools if tool.startswith("teammcp.")})
    external = {ref: _count([], [agent.id for agent in agents if ref in agent.tools], schedules_by_agent) for ref in external_refs}
    return {"builtin_tools": builtin_tools, "builtin_plugins": builtin, "team_plugins": team, "external_tools": external}
