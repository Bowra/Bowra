"""Who uses a Tool or a Plugin: the one usage definition behind the Tools page, the Plugins page and their
switch confirmations (Tools page S3 technical design).

Capability Center tech design §8.6 and IA P1 tech design §2.3: which Agents (system and team) and active
scheduled tasks would lose something. A general built-in Plugin has no switch of its own; its preview is the
group's: every Agent that can call any of its Tools, from any source. Team Agents are read from their live
revision the way a run reads it; enabled and disabled Agents are counted apart. Display only; never used as an
authorization decision.
"""

from __future__ import annotations

import json
import logging
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from typing import Any, Literal

from bowhead_core.resource_disable import runtime_tool_name

logger = logging.getLogger(__name__)

ImpactKind = Literal["builtin_plugin", "team_plugin", "builtin_tool", "external_tool"]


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


def _selected_team_plugin_order(definition: dict[str, Any]) -> tuple[str, ...]:
    """Team Plugin ids a team Agent selected (``capability_ids``) in selection order; a malformed selection counts as none."""
    from bowhead_core.team_plugin_store import TeamPluginError, selected_plugin_ids

    try:
        return tuple(selected_plugin_ids(definition))
    except TeamPluginError:
        return ()


def _selected_team_plugins(definition: dict[str, Any]) -> frozenset[str]:
    """Team Plugin ids a team Agent selected (``capability_ids``); a malformed selection counts as none."""
    return frozenset(_selected_team_plugin_order(definition))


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


async def _team_plugin_names(db: Any, team_id: str) -> dict[str, str]:
    """Team Plugin names at their current revision, for saying which Plugin brought a Tool."""
    async with db.execute(
        """SELECT capability.id, revision.name FROM team_capability capability
           JOIN team_capability_revision revision
             ON revision.capability_id=capability.id AND revision.revision=capability.current_revision
           WHERE capability.team_id=?""",
        (team_id,),
    ) as cursor:
        return {str(row[0]): str(row[1]) for row in await cursor.fetchall()}


@dataclass(frozen=True)
class _TeamAgent:
    id: str
    name: str
    display_name: str
    enabled: bool
    team_plugins: frozenset[str]
    builtin_plugins: frozenset[str]
    # Runtime Tool names it can call: its own selection plus every Tool its built-in and team Plugins bring.
    tools: frozenset[str]
    description: str = ""
    # Where its Tools come from, for saying how it got one: its own selection, the connections it selected whole,
    # then each selected Team Plugin's Tools in selection order.
    own_tools: frozenset[str] = frozenset()
    connections: frozenset[str] = frozenset()
    team_plugin_tools: tuple[tuple[str, frozenset[str]], ...] = ()


def _definition_tool_refs(definition: dict[str, Any]) -> list[str]:
    """The Agent's own Tool selection, read as a run reads it: ``tool_refs``, else an imported baseline's
    ``tool_refs_json``; an unreadable value counts as none."""
    value = definition.get("tool_refs")
    if value is None and "tool_refs_json" in definition:
        try:
            value = json.loads(str(definition["tool_refs_json"]))
        except (TypeError, ValueError):
            value = None
    return [item for item in value if isinstance(item, str)] if isinstance(value, list) else []


async def _live_team_agents(db: Any, team_id: str) -> list[_TeamAgent]:
    """Active team Agents with a live revision, enabled or not, with what that revision can call; malformed
    definitions are skipped."""
    async with db.execute(
        """SELECT agent.id, agent.name, agent.display_name, agent.status, revision.definition_json, agent.description
           FROM team_subagent agent
           JOIN team_subagent_revision revision ON revision.id=agent.live_revision_id AND revision.team_id=agent.team_id
           WHERE agent.team_id=? AND COALESCE(agent.lifecycle_state, 'active')='active'
           ORDER BY agent.display_name, agent.name""",
        (team_id,),
    ) as cursor:
        rows = await cursor.fetchall()
    parsed: list[tuple[str, str, str, bool, str, dict[str, Any]]] = []
    for agent_id, name, display_name, status, definition_json, description in rows:
        try:
            definition = json.loads(definition_json)
        except (TypeError, ValueError):
            continue
        if isinstance(definition, dict):
            parsed.append((str(agent_id), str(name), str(display_name or name), status == "enabled", str(description or ""), definition))
    wanted = {plugin_id for *_rest, definition in parsed for plugin_id in _selected_team_plugins(definition)}
    plugin_tools = await _team_plugin_tools(db, team_id, wanted)
    agents = []
    for agent_id, name, display_name, enabled, description, definition in parsed:
        team_plugins = _selected_team_plugins(definition)
        builtin = frozenset(_selected_builtin_names(definition))
        own = frozenset(runtime_tool_name(tool) for tool in _definition_tool_refs(definition))
        raw_connections = definition.get("team_tool_connections")
        connections = frozenset(item for item in raw_connections if isinstance(item, str)) if isinstance(raw_connections, list) else frozenset()
        tools = set(own)
        for plugin_id in team_plugins:
            tools |= plugin_tools.get(plugin_id, set())
        for plugin_name in builtin:
            tools |= (_builtin_plugin_tools(plugin_name) or (frozenset(), ""))[0]
        selection_order = _selected_team_plugin_order(definition)
        agents.append(
            _TeamAgent(
                agent_id,
                name,
                display_name,
                enabled,
                team_plugins,
                builtin,
                frozenset(tools),
                description=description,
                own_tools=own,
                connections=connections,
                team_plugin_tools=tuple((plugin_id, frozenset(plugin_tools.get(plugin_id, set()))) for plugin_id in selection_order),
            )
        )
    return agents


@dataclass(frozen=True)
class TeamToolFacts:
    """What the team Tool registry and loader say about connection Tools, read once per request."""

    # Stable ref → the connection (team Tool source) it belongs to.
    source_of: Mapping[str, str] = field(default_factory=dict)
    # Connection Tools built-in helpers are offered at run time (writes the deployment cannot confirm are not).
    helper_refs: frozenset[str] = frozenset()


async def team_tool_facts(team_id: str, store: Any) -> TeamToolFacts:
    """Read which connection each team Tool belongs to and which ones built-in helpers are offered.

    Built-in helpers (every built-in Agent except Lead, the configuration assistant and Coach) receive the
    loader's Tools of every enabled team Tool source (agents/agent_runner_adapter.py, ``team_tool_bundle=None``).
    Reading the same loader keeps the statement true: a source it yields nothing for (an OAuth source never
    authorized, no imported operation) offers helpers nothing. A Tool that needs the approval queue the deployment
    cannot execute (an OpenAPI write today) is left out, as advertising drops it (``drop_unapprovable``). The
    registry adds the Tools of sources that are turned off. A failed read states nothing rather than guess.
    """
    from bowhead_core.approval_gate import approval_executable
    from bowhead_core.resource_dependency_projection import team_tool_source_map
    from bowhead_core.team_tool_confirmation import team_tool_confirmation_enabled
    from bowhead_core.team_tool_loader import load_team_tool_entries
    from bowhead_core.team_tool_registry_view import team_entry_needs_approval

    source_of: dict[str, str] = {}
    try:
        source_of.update(await team_tool_source_map(str(store.db_path), team_id))
    except Exception:
        logger.warning("resource_usage.tool_source_map_failed team=%s", team_id, exc_info=True)
    try:
        entries, _ = await load_team_tool_entries(team_id, store)
    except Exception:
        logger.warning("resource_usage.builtin_helper_tools_failed team=%s", team_id, exc_info=True)
        entries = []
    for entry in entries:
        source_of[entry.advertised_name] = entry.source_id
    confirm_mcp = team_tool_confirmation_enabled()
    offered = frozenset(
        entry.advertised_name
        for entry in entries
        if approval_executable(entry.advertised_name) or not team_entry_needs_approval(entry, confirm_mcp=confirm_mcp)
    )
    return TeamToolFacts(source_of=source_of, helper_refs=offered)


def _tool_via(agent: _TeamAgent, tool: str, source_of: Mapping[str, str], plugin_names: Mapping[str, str]) -> list[dict[str, str]]:
    """How the Agent got one Tool, every way that brings it: its own selection, a whole connection, a Plugin."""
    via: list[dict[str, str]] = []
    if tool in agent.own_tools:
        source = source_of.get(tool)
        via.append({"kind": "connection", "id": source} if source is not None and source in agent.connections else {"kind": "selected"})
    for plugin_name in sorted(agent.builtin_plugins):
        if tool in (_builtin_plugin_tools(plugin_name) or (frozenset(), ""))[0]:
            via.append({"kind": "builtin_plugin", "name": plugin_name})
    for plugin_id, contents in agent.team_plugin_tools:
        if tool in contents:
            via.append({"kind": "team_plugin", "id": plugin_id, "name": plugin_names.get(plugin_id, plugin_id)})
    return via


def _affects(agent: _TeamAgent, kind: ImpactKind, ident: str) -> bool:
    """Whether turning the resource off takes something from this Agent (the one rule behind both reads)."""
    if kind == "team_plugin":
        return ident in agent.team_plugins
    if kind in ("builtin_tool", "external_tool"):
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


def _impact_target(kind: ImpactKind, ident: str, facts: TeamToolFacts | None = None) -> tuple[str, list[str]] | None:
    """The identifier a run compares and the affected system Agents; None for an unknown Tool or Plugin."""
    from bowhead_core.agents._generated.tool_kinds import USER_VISIBLE_TOOLS

    if kind == "external_tool":
        # Built-in helpers are not listed by name for a connection Tool; whether they are offered it is a fact.
        return (ident, []) if facts is not None and ident in facts.source_of else None
    if kind == "builtin_tool" and ident not in USER_VISIBLE_TOOLS:
        return None
    if kind == "builtin_tool":
        ident = runtime_tool_name(ident)
    system_agents = _affected_system_agents(kind, ident)
    return None if system_agents is None else (ident, system_agents)


async def _team_plugin_exists(db: Any, team_id: str, kind: ImpactKind, ident: str) -> bool:
    if kind != "team_plugin":
        return True
    async with db.execute("SELECT 1 FROM team_capability WHERE team_id=? AND id=?", (team_id, ident)) as cursor:
        return await cursor.fetchone() is not None


async def _access_decisions(db: Any, db_path: str, team_id: str, actor_user_id: str | None, agent_ids: list[str], now: datetime) -> dict[str, Any]:
    """The viewer's access to the listed Agents, read in the same connection; none without a viewer."""
    import aiosqlite

    from bowhead_core.team_subagent_access import TeamSubagentAccessResolver

    if not actor_user_id or not agent_ids:
        return {}
    # The access resolver reads named columns; the queries here read rows by position, which Row also allows.
    db.row_factory = aiosqlite.Row
    return await TeamSubagentAccessResolver(db_path).resolve_many_in_connection(
        db,
        team_id=team_id,
        actor_user_id=actor_user_id,
        subagent_ids=agent_ids,
        governance_action_allowed=True,
        now=now,
    )


def _agent_href(agent_id: str, decision: Any) -> str | None:
    """Link an Agent only when it is in the viewer's catalog (``catalog_visible``), the check the Agent detail route
    makes; any other Agent would open a not-found page."""
    resolution = decision.resolution if decision is not None else None
    return f"/agents/detail/?id={agent_id}" if resolution is not None and resolution.catalog_visible else None


async def disable_impact(
    db_path: str,
    team_id: str,
    kind: ImpactKind,
    ident: str,
    *,
    actor_user_id: str | None = None,
    team_tools: TeamToolFacts | None = None,
) -> dict[str, Any] | None:
    """Agents and active scheduled tasks affected by disabling one resource, or using one Tool; None if it does
    not exist.

    ``team_agents`` lists enabled Agents and ``disabled_team_agents`` the others. For a Tool, each team Agent says
    how it got it (``via``). With ``actor_user_id`` an Agent carries ``href`` only when that person may open it.
    An external Tool (``external_tool``, the catalog's stable ref) needs ``team_tools`` and says whether built-in
    helpers are offered it.
    """
    from bowhead_core._db import open_shared_ctx

    facts = team_tools or TeamToolFacts()
    target = _impact_target(kind, ident, facts)
    if target is None:
        return None
    ident, system_agents = target
    tool_kind = kind in ("builtin_tool", "external_tool")
    async with open_shared_ctx(db_path) as db:
        if not await _team_plugin_exists(db, team_id, kind, ident):
            return None
        agents = [agent for agent in await _live_team_agents(db, team_id) if _affects(agent, kind, ident)]
        schedules_by_agent = await _active_schedules(db, team_id)
        plugin_names = await _team_plugin_names(db, team_id) if tool_kind and any(agent.team_plugins for agent in agents) else {}
        decisions = await _access_decisions(db, db_path, team_id, actor_user_id, [agent.id for agent in agents], datetime.now(UTC))

    def item(agent: _TeamAgent) -> dict[str, Any]:
        value: dict[str, Any] = {
            "id": agent.id,
            "name": agent.name,
            "display_name": agent.display_name,
            "href": _agent_href(agent.id, decisions.get(agent.id)),
        }
        if tool_kind:
            value["via"] = _tool_via(agent, ident, facts.source_of, plugin_names)
        return value

    team_agents = [item(agent) for agent in agents if agent.enabled]
    agent_ids = [f"system:{name}" for name in system_agents] + [entry["id"] for entry in team_agents]
    jobs = {job: (name, agent_id) for agent_id in agent_ids for job, name in schedules_by_agent.get(agent_id, [])}
    schedules = [
        {"id": job, "name": name, "agent_id": agent_id} for job, (name, agent_id) in sorted(jobs.items(), key=lambda item: (item[1][0], item[0]))
    ]
    result: dict[str, Any] = {
        "kind": kind,
        "id": ident,
        "system_agents": [{"name": name} for name in system_agents],
        "team_agents": team_agents,
        "disabled_team_agents": [item(agent) for agent in agents if not agent.enabled],
        "scheduled_tasks": schedules,
    }
    if kind == "external_tool":
        result["builtin_helpers"] = ident in facts.helper_refs
    return result


#: The Plugin page counts an Agent's runs over this window (tech design T5).
RUN_WINDOW = timedelta(days=30)


def _via(agent: _TeamAgent, plugin: str, plugin_names: dict[str, str]) -> dict[str, Any]:
    """How a team Agent reaches a general built-in Plugin's Tools, in the order the Plugin page explains it."""
    if plugin in agent.builtin_plugins:
        return {"kind": "selected_plugin"}
    group = (_builtin_plugin_tools(plugin) or (frozenset(), ""))[0]
    for plugin_id, tools in agent.team_plugin_tools:
        if tools & group:
            return {"kind": "team_plugin", "id": plugin_id, "name": plugin_names.get(plugin_id, plugin_id)}
    own = sorted(agent.own_tools & group)
    if own:
        return {"kind": "selected_tools", "tools": own}
    # The remaining source: another selected built-in Plugin that brings one of the same Tools.
    for other in sorted(agent.builtin_plugins):
        if (_builtin_plugin_tools(other) or (frozenset(), ""))[0] & group:
            return {"kind": "builtin_plugin", "name": other}
    return {"kind": "selected_tools", "tools": []}


async def _agent_runs(db: Any, team_id: str, agent_ids: list[str], since: str) -> dict[tuple[str, str], tuple[int, str | None]]:
    """Started runs per ``(agent_source_kind, agent_id)``: the count since ``since`` and the latest at any time.

    Owner draft trials ran an unreleased revision and are left out, as in the usage projection.
    """
    if not agent_ids:
        return {}
    marks = ",".join("?" for _ in agent_ids)
    async with db.execute(
        f"""SELECT execution.agent_source_kind, execution.agent_id,
                  SUM(CASE WHEN execution.created_at >= ? THEN 1 ELSE 0 END), MAX(execution.created_at)
           FROM turn_agent_execution execution
           JOIN turns turn_row ON turn_row.id=execution.turn_id
           JOIN sessions session ON session.id=turn_row.session_id
           WHERE execution.team_id=? AND execution.agent_id IN ({marks})
             AND execution.started_at IS NOT NULL AND session.origin!='agent_trial'
           GROUP BY execution.agent_source_kind, execution.agent_id""",  # noqa: S608 — placeholders only
        (since, team_id, *agent_ids),
    ) as cursor:
        return {(str(row[0]), str(row[1])): (int(row[2] or 0), str(row[3]) if row[3] is not None else None) for row in await cursor.fetchall()}


async def _schedule_details(db: Any, job_ids: list[str]) -> dict[str, dict[str, Any]]:
    if not job_ids:
        return {}
    marks = ",".join("?" for _ in job_ids)
    async with db.execute(
        f"SELECT id, cron, tz, next_run_at, last_run_at, failure_count, user_id FROM scheduled_jobs WHERE id IN ({marks})",  # noqa: S608 — placeholders only
        job_ids,
    ) as cursor:
        rows = await cursor.fetchall()
    return {
        str(row[0]): {
            "cron": str(row[1]),
            "tz": str(row[2]),
            "next_run_at": row[3],
            "last_run_at": row[4],
            "failure_count": int(row[5] or 0),
            "owner_user_id": str(row[6]) if row[6] is not None else None,
        }
        for row in rows
    }


async def usage_detail(db_path: str, team_id: str, actor_user_id: str, kind: ImpactKind, ident: str) -> dict[str, Any] | None:
    """Who uses one resource, for the Plugin detail page: the Agents ``disable_impact`` names, with owner, link, runs
    and scheduled tasks, plus the active scheduled tasks with their cadence and last result. None if it does not exist.

    Run counts are per Agent, not per use of the resource. Owners are user ids; the route adds names. Display only.
    """
    from bowhead_core._db import open_shared_ctx

    target = _impact_target(kind, ident)
    if target is None:
        return None
    ident, system_agents = target
    now = datetime.now(UTC)
    async with open_shared_ctx(db_path) as db:
        if not await _team_plugin_exists(db, team_id, kind, ident):
            return None
        # The Plugin page lists the Agents a run would use now: enabled ones.
        agents = [agent for agent in await _live_team_agents(db, team_id) if agent.enabled and _affects(agent, kind, ident)]
        schedules_by_agent = await _active_schedules(db, team_id)
        plugin_names = await _team_plugin_names(db, team_id) if kind == "builtin_plugin" else {}
        decisions = await _access_decisions(db, db_path, team_id, actor_user_id, [agent.id for agent in agents], now)
        agent_ids = [agent.id for agent in agents] + [f"system:{name}" for name in system_agents]
        runs = await _agent_runs(db, team_id, agent_ids, (now - RUN_WINDOW).isoformat())
        listed_jobs = {job: (name, agent_id) for agent_id in agent_ids for job, name in schedules_by_agent.get(agent_id, [])}
        details = await _schedule_details(db, sorted(listed_jobs))

    def jobs_of(agent_id: str) -> int:
        return len(schedules_by_agent.get(agent_id, []))

    rows: list[dict[str, Any]] = []
    for agent in agents:
        decision = decisions.get(agent.id)
        runs_30d, last_run_at = runs.get(("team", agent.id), (0, None))
        rows.append(
            {
                "id": agent.id,
                "kind": "team",
                "name": agent.name,
                "display_name": agent.display_name,
                "description": agent.description,
                "owner_user_id": decision.owner_user_id if decision is not None else None,
                "href": _agent_href(agent.id, decision),
                "runs_30d": runs_30d,
                "last_run_at": last_run_at,
                "schedule_count": jobs_of(agent.id),
                **({"via": _via(agent, ident, plugin_names)} if kind == "builtin_plugin" else {}),
            }
        )
    for name in system_agents:
        agent_id = f"system:{name}"
        runs_30d, last_run_at = runs.get(("system", agent_id), (0, None))
        rows.append(
            {
                "id": agent_id,
                "kind": "system",
                "name": name,
                "display_name": name,
                "description": "",
                "owner_user_id": None,
                "href": f"/agents/manage/builtin/{name}/",
                "runs_30d": runs_30d,
                "last_run_at": last_run_at,
                "schedule_count": jobs_of(agent_id),
                **({"via": {"kind": "builtin"}} if kind == "builtin_plugin" else {}),
            }
        )
    names = {row["id"]: row["display_name"] for row in rows}
    schedules = [
        {"id": job, "name": name, "agent_id": agent_id, "agent_name": names.get(agent_id, agent_id), **details.get(job, {})}
        for job, (name, agent_id) in sorted(listed_jobs.items(), key=lambda item: (item[1][0], item[0]))
    ]
    latest = max((row["last_run_at"] for row in rows if row["last_run_at"]), default=None)
    return {
        "kind": kind,
        "id": ident,
        "agents": rows,
        "schedules": schedules,
        "totals": {
            "team_agents": len(agents),
            "system_agents": len(system_agents),
            "scheduled_tasks": len(schedules),
            "runs_30d": sum(row["runs_30d"] for row in rows),
            "last_run_at": latest,
        },
    }


def _count(
    system_agents: list[str],
    team_agent_ids: list[str],
    disabled_agent_ids: list[str],
    schedules_by_agent: dict[str, list[tuple[str, str]]],
) -> dict[str, int]:
    agent_ids = [f"system:{name}" for name in system_agents] + team_agent_ids
    jobs = {job for agent_id in agent_ids for job, _name in schedules_by_agent.get(agent_id, [])}
    return {
        "team_agents": len(team_agent_ids),
        "disabled_team_agents": len(disabled_agent_ids),
        "system_agents": len(system_agents),
        "scheduled_tasks": len(jobs),
    }


async def usage_summary(db_path: str, team_id: str, *, team_tools: TeamToolFacts | None = None) -> dict[str, dict[str, dict[str, Any]]]:
    """How many Agents and active scheduled tasks use each built-in Tool, built-in Plugin, team Plugin, external
    Tool and connection: the counts of the lists ``disable_impact`` returns for each, read in one pass. Display only.

    External Tools are team-connection Tools (``teammcp.*``), keyed by the ref team Agents select (the catalog's
    stable ref). With ``team_tools`` each also says whether built-in helpers are offered it, and ``connections``
    gives each connection the union of its Tools, so a connection's number is never a separate count.
    """
    from bowhead_core._db import open_shared_ctx
    from bowhead_core.agents._generated.tool_kinds import USER_VISIBLE_TOOLS
    from bowhead_core.system_plugins import builtin_plugins

    async with open_shared_ctx(db_path) as db:
        agents = await _live_team_agents(db, team_id)
        async with db.execute("SELECT id FROM team_capability WHERE team_id=? ORDER BY id", (team_id,)) as cursor:
            team_plugin_ids = [str(row[0]) for row in await cursor.fetchall()]
        schedules_by_agent = await _active_schedules(db, team_id)

    def split(matches: list[_TeamAgent]) -> tuple[list[str], list[str]]:
        return [agent.id for agent in matches if agent.enabled], [agent.id for agent in matches if not agent.enabled]

    def summarize(kind: ImpactKind, ident: str, system_agents: list[str]) -> dict[str, Any]:
        return _count(system_agents, *split([agent for agent in agents if _affects(agent, kind, ident)]), schedules_by_agent)

    builtin_tools = {}
    for name in sorted(USER_VISIBLE_TOOLS):
        runtime = runtime_tool_name(name)
        builtin_tools[name] = summarize("builtin_tool", runtime, _affected_system_agents("builtin_tool", runtime) or [])
    plugin_names = sorted({plugin.name for plugin in builtin_plugins()})
    builtin = {name: summarize("builtin_plugin", name, _affected_system_agents("builtin_plugin", name) or []) for name in plugin_names}
    team = {plugin_id: summarize("team_plugin", plugin_id, []) for plugin_id in team_plugin_ids}
    # Only team-connection Tools; internal parts an Agent carries (``skill_read``) are not external Tools.
    external_refs = sorted({tool for agent in agents for tool in agent.tools if tool.startswith("teammcp.")})
    external: dict[str, dict[str, Any]] = {}
    for ref in external_refs:
        external[ref] = _count([], *split([agent for agent in agents if ref in agent.tools]), schedules_by_agent)
        if team_tools is not None:
            external[ref]["builtin_helpers"] = ref in team_tools.helper_refs
    connections: dict[str, dict[str, Any]] = {}
    if team_tools is not None:
        refs_by_source: dict[str, set[str]] = {}
        for ref in (*external_refs, *team_tools.helper_refs):
            source = team_tools.source_of.get(ref)
            if source is not None:
                refs_by_source.setdefault(source, set()).add(ref)
        for source, refs in sorted(refs_by_source.items()):
            connections[source] = _count([], *split([agent for agent in agents if agent.tools & refs]), schedules_by_agent)
            connections[source]["builtin_helpers"] = bool(refs & team_tools.helper_refs)
    return {"builtin_tools": builtin_tools, "builtin_plugins": builtin, "team_plugins": team, "external_tools": external, "connections": connections}
