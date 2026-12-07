"""Built-in Plugin and Tool state (Capability Center tech design §8.5, IA P1 tech design §2.3).

Built-in Tools have one Team switch each, and a general built-in Plugin's Tools can be switched as a group.
Only the settings assistant's Plugins keep a Team switch of their own (it decides which settings forms the
assistant may open); there is no personal switch. Endpoints require their existing authorization and resource guards.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, Literal

from bowhead_core.agents._generated.tool_kinds import TOOL_RISKS, USER_VISIBLE_TOOLS
from bowhead_core.audit_actions import AuditAction
from bowhead_core.authoring_plugin_catalog import tools_all_turned_off
from bowhead_core.resource_disable import (
    KEY_BUILTIN_PLUGINS_DISABLED,
    KEY_TEAM_TOOL_STATES,
    REQUESTER_CONFIRMED_TOOLS,
    builtin_tool_last_change,
    disabled_names,
    runtime_tool_name,
    tool_states,
    with_name,
    with_tool_state,
)
from bowhead_core.system_plugins import BuiltinPlugin, builtin_plugin_listing, builtin_plugins
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict

from bowhead_gateway._entitlement_gate import require_not_readonly
from bowhead_gateway.routes.auth import _current_user, _require_team_role_dep
from bowhead_gateway.routes.auth import _store as _user_store

if TYPE_CHECKING:
    from bowhead_core.team_settings_store import TeamSettingsStore
    from bowhead_core.user_store import User, UserStore


router = APIRouter()

_REQUIRE_TEAM_ADMIN = _require_team_role_dep("owner", "team_admin")
_CAS_ATTEMPTS = 3


class DisabledBody(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    disabled: bool


class ToolStateBody(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    enabled: bool
    acknowledge_risk: bool = False


def _team_store(request: Request) -> TeamSettingsStore:
    store = getattr(request.app.state, "team_settings_store", None)
    if store is None:
        raise HTTPException(503, "team_settings_store not configured")
    return store


def _latest_plugins() -> dict[str, BuiltinPlugin]:
    latest: dict[str, BuiltinPlugin] = {}
    for plugin in builtin_plugins():
        if plugin.name not in latest or plugin.version > latest[plugin.name].version:
            latest[plugin.name] = plugin
    return latest


def _plugin(name: str, family: Literal["general", "settings"]) -> BuiltinPlugin:
    """The latest version of a built-in Plugin of ``family``; any other name is not found."""
    plugin = _latest_plugins().get(name)
    if plugin is None or plugin.family != family:
        raise HTTPException(404, detail={"error": {"code": "plugin_not_found"}})
    return plugin


async def _team_update(store: TeamSettingsStore, team_id: str, key: str, user_id: str, mutate: Any) -> tuple[str | None, str]:
    """Read-modify-write one team setting with compare-and-set; concurrent edits retry, then 409."""
    for _ in range(_CAS_ATTEMPTS):
        before = await store.get(team_id, key)
        after = mutate(before)
        if await store.compare_and_set(team_id, key, expected_value=before, value=after, updated_by=user_id):
            return before, after
    raise HTTPException(409, detail={"error": {"code": "setting_changed_concurrently"}})


async def _audit(request: Request, user_store: UserStore, actor: User, key: str, target: str, before: str | None, after: str) -> None:
    await user_store.write_admin_audit_log(
        actor_user_id=actor.id,
        team_id=actor.team_id,
        action=AuditAction.TEAM_SETTINGS_CHANGED,
        target_kind="team_settings",
        target_id=key,
        target_team_id=actor.team_id,
        scope="team",
        payload={"setting_key": key, "target": target, "operation": "put", "before": before, "after": after},
        ip=request.client.host if request.client else None,
    )


def _plugin_view(
    plugin: BuiltinPlugin,
    team_disabled: frozenset[str],
    unconfigured: frozenset[str] = frozenset(),
    absent: frozenset[str] = frozenset(),
    team_off: frozenset[str] = frozenset(),
) -> dict[str, Any]:
    unavailable = sorted(tool for tool in plugin.tools if tool in unconfigured)
    return {
        "name": plugin.name,
        "version": plugin.version,
        "family": plugin.family,
        "selectable": plugin.selectable,
        "listing": builtin_plugin_listing(plugin),
        "tools": list(plugin.tools),
        "tool_count": len(plugin.tools) + len(plugin.parts),
        "skill_count": len(plugin.exact_skill_grants),
        # The Skills it grants, so the Plugin detail page can name them from the authoring catalog.
        "skill_ids": [grant.id for grant in plugin.exact_skill_grants],
        "prompt_modules": list(plugin.prompt_modules),
        "availability": list(plugin.availability),
        # Only the settings assistant's Plugins have a switch of their own (Team only).
        "team_disabled": plugin.family == "settings" and plugin.name in team_disabled,
        # Same readiness rule as the authoring catalog: ready while at least one Tool is available.
        "ready": not plugin.tools or len(unavailable) < len(plugin.tools),
        "unavailable_tools": unavailable,
        # Every Tool it brings is left out by a deployment switch: the page says so instead of "not ready".
        "not_in_deployment": bool(plugin.tools) and set(plugin.tools) <= absent,
        # Every Tool it brings is turned off for the team on the Tools page: it contributes nothing, Skills included.
        "tools_disabled_by_team": tools_all_turned_off(plugin.tools, team_off),
    }


@router.get("/builtin-plugins")
async def list_builtin_plugins(
    request: Request,
    response: Response,
    user: User = Depends(_current_user),
) -> dict[str, Any]:
    response.headers["Cache-Control"] = "private, no-store"
    team_disabled = disabled_names(await _team_store(request).get(user.team_id, KEY_BUILTIN_PLUGINS_DISABLED), KEY_BUILTIN_PLUGINS_DISABLED)
    from bowhead_core.capability_resolver import deployment_absent_tools, resolve_capability_readiness, team_unavailable_tools

    # One readiness rule with the Tools page and the Agent editor (the team email service included).
    readiness = await resolve_capability_readiness(
        getattr(request.app.state, "orchestrator", None), user.team_id, user_store=getattr(request.app.state, "user_store", None)
    )
    unconfigured = team_unavailable_tools(readiness)
    absent = deployment_absent_tools(readiness)
    from bowhead_core.subagent_authoring_catalog import team_turned_off_tools

    team_off = await team_turned_off_tools(_user_store(request), user.team_id)
    return {
        "plugins": [_plugin_view(plugin, team_disabled, unconfigured, absent, team_off) for plugin in _latest_plugins().values()],
    }


@router.put("/builtin-plugins/{name}/team-state", dependencies=[Depends(require_not_readonly)])
async def put_builtin_plugin_team_state(
    name: str,
    body: DisabledBody,
    request: Request,
    user_store: UserStore = Depends(_user_store),
    user: User = Depends(_REQUIRE_TEAM_ADMIN),
) -> dict[str, Any]:
    _plugin(name, "settings")
    key = KEY_BUILTIN_PLUGINS_DISABLED
    before, after = await _team_update(_team_store(request), user.team_id, key, user.id, lambda raw: with_name(raw, key, name, body.disabled))
    await _audit(request, user_store, user, key, name, before, after)
    return {"name": name, "team_disabled": body.disabled}


@router.put("/builtin-plugins/{name}/tool-states", dependencies=[Depends(require_not_readonly)])
async def put_builtin_plugin_tool_states(
    name: str,
    body: ToolStateBody,
    request: Request,
    user_store: UserStore = Depends(_user_store),
    user: User = Depends(_REQUIRE_TEAM_ADMIN),
) -> dict[str, Any]:
    """Turn every Tool of a general built-in Plugin on or off for the Team in one write and one audit row."""
    tools = [tool for tool in _plugin(name, "general").tools if tool in USER_VISIBLE_TOOLS]
    store = _team_store(request)
    key = KEY_TEAM_TOOL_STATES
    current = tool_states(await store.get(user.team_id, key))
    turning_on_high_risk = body.enabled and any(
        not current[tool]["enabled"] and TOOL_RISKS[tool] == "external_write" for tool in tools if tool in current
    )
    if turning_on_high_risk and not body.acknowledge_risk:
        raise HTTPException(422, detail={"error": {"code": "risk_acknowledgement_required"}})

    def mutate(raw: str | None) -> str:
        for tool in tools:
            raw = with_tool_state(raw, tool, enabled=body.enabled)
        return raw or "{}"

    before, after = await _team_update(store, user.team_id, key, user.id, mutate)
    await _audit(request, user_store, user, key, f"builtin_plugin:{name}", before, after)
    return {"name": name, "enabled": body.enabled, "tools": tools}


@router.get("/builtin-tools")
async def list_builtin_tools(
    request: Request,
    response: Response,
    user: User = Depends(_current_user),
) -> dict[str, Any]:
    response.headers["Cache-Control"] = "private, no-store"
    from bowhead_core.capability_resolver import resolve_capability_readiness
    from bowhead_core.subagent_authoring_catalog import custom_agent_selectable_tools

    states = tool_states(await _team_store(request).get(user.team_id, KEY_TEAM_TOOL_STATES))
    readiness = await resolve_capability_readiness(
        getattr(request.app.state, "orchestrator", None), user.team_id, user_id=user.id, user_store=getattr(request.app.state, "user_store", None)
    )
    # False: only built-in helpers use it, so no editor offers it (the Tools page labels it).
    selectable = custom_agent_selectable_tools()
    return {
        "tools": [
            {
                "name": name,
                "risk": TOOL_RISKS[name],
                **state,
                "agent_selectable": runtime_tool_name(name) in selectable,
                # Every call waits for the member who started the task (the send handler enforces it).
                "requester_confirms": name in REQUESTER_CONFIRMED_TOOLS,
                **({"readiness": readiness[name].to_dict()} if name in readiness else {}),
            }
            for name, state in states.items()
            # A Tool this deployment does not offer is not listed: there is nothing to turn on or set up.
            if name not in readiness or readiness[name].state != "not_in_deployment"
        ]
    }


@router.get("/builtin-tools/{name}/last-change")
async def get_builtin_tool_last_change(
    name: str,
    response: Response,
    user_store: UserStore = Depends(_user_store),
    user: User = Depends(_REQUIRE_TEAM_ADMIN),
) -> dict[str, Any]:
    """Who last turned this built-in Tool on or off for the Team, and when (Tools page S4 tech design 3.2)."""
    response.headers["Cache-Control"] = "private, no-store"
    if name not in USER_VISIBLE_TOOLS:
        raise HTTPException(404, detail={"error": {"code": "tool_not_found"}})
    change = await builtin_tool_last_change(str(user_store.db_path), user.team_id, name)
    if change is None:
        return {"change": None}
    # Named like every member of the Team (display name, else the start of the email); someone who is not a
    # member of this Team stays unnamed.
    actor = change["actor_user_id"]
    labels = await user_store.get_team_member_labels(user.team_id, [actor]) if actor else {}
    return {"change": {"enabled": change["enabled"], "at": change["at"], "actor_name": labels.get(actor) if actor else None}}


@router.put("/builtin-tools/{name}/team-state", dependencies=[Depends(require_not_readonly)])
async def put_builtin_tool_team_state(
    name: str,
    body: ToolStateBody,
    request: Request,
    user_store: UserStore = Depends(_user_store),
    user: User = Depends(_REQUIRE_TEAM_ADMIN),
) -> dict[str, Any]:
    if name not in USER_VISIBLE_TOOLS:
        raise HTTPException(404, detail={"error": {"code": "tool_not_found"}})
    store = _team_store(request)
    key = KEY_TEAM_TOOL_STATES
    current = tool_states(await store.get(user.team_id, key))[name]
    turning_on_high_risk = body.enabled and not current["enabled"] and TOOL_RISKS[name] == "external_write"
    if turning_on_high_risk and not body.acknowledge_risk:
        raise HTTPException(422, detail={"error": {"code": "risk_acknowledgement_required"}})
    before, after = await _team_update(
        store,
        user.team_id,
        key,
        user.id,
        lambda raw: with_tool_state(raw, name, enabled=body.enabled),
    )
    await _audit(request, user_store, user, key, name, before, after)
    return {"name": name, "risk": TOOL_RISKS[name], "enabled": body.enabled}


@router.get("/resources/usage-summary")
async def get_usage_summary(
    request: Request,
    response: Response,
    user: User = Depends(_REQUIRE_TEAM_ADMIN),
) -> dict[str, Any]:
    """Per-row counts behind the Tools and Plugins tables' "In use" column: the same rule as the impact preview,
    for every built-in Tool, built-in Plugin, team Plugin, external Tool and connection at once; display only."""
    from bowhead_core.resource_disable_impact import team_tool_facts, usage_summary

    response.headers["Cache-Control"] = "private, no-store"
    store = _user_store(request)
    return await usage_summary(store.db_path, user.team_id, team_tools=await team_tool_facts(user.team_id, store))


@router.get("/resources/usage")
async def get_usage_detail(
    kind: Literal["builtin_plugin", "team_plugin", "builtin_tool"],
    request: Request,
    response: Response,
    resource_id: str = Query(alias="id", min_length=1, max_length=200),
    user: User = Depends(_REQUIRE_TEAM_ADMIN),
) -> dict[str, Any]:
    """Who uses one resource, for the Plugin detail page: the Agents the impact preview names with their owner, link,
    runs in 30 days and scheduled tasks, and those tasks' cadence and last result. Display only."""
    from bowhead_core.resource_disable_impact import usage_detail

    response.headers["Cache-Control"] = "private, no-store"
    store = _user_store(request)
    detail = await usage_detail(store.db_path, user.team_id, user.id, kind, resource_id)
    if detail is None:
        raise HTTPException(404, detail={"error": {"code": "resource_not_found"}})
    owners = sorted({str(item["owner_user_id"]) for item in [*detail["agents"], *detail["schedules"]] if item.get("owner_user_id")})
    labels = await store.get_team_member_labels(user.team_id, owners) if owners else {}
    for item in [*detail["agents"], *detail["schedules"]]:
        owner = item.get("owner_user_id")
        item["owner_name"] = labels.get(owner) if owner else None
    return detail


@router.get("/resources/impact")
async def get_disable_impact(
    kind: Literal["builtin_plugin", "team_plugin", "builtin_tool", "external_tool"],
    request: Request,
    response: Response,
    resource_id: str = Query(alias="id", min_length=1, max_length=240),
    user: User = Depends(_REQUIRE_TEAM_ADMIN),
) -> dict[str, Any]:
    """Who uses a resource: the Agents and active scheduled tasks a team-level disable affects (tech design §8.6),
    and for an external Tool (its catalog stable ref) the Agents that can call it; display only."""
    from bowhead_core.resource_disable_impact import disable_impact, team_tool_facts

    response.headers["Cache-Control"] = "private, no-store"
    store = _user_store(request)
    facts = await team_tool_facts(user.team_id, store) if kind == "external_tool" else None
    impact = await disable_impact(store.db_path, user.team_id, kind, resource_id, actor_user_id=user.id, team_tools=facts)
    if impact is None:
        raise HTTPException(404, detail={"error": {"code": "resource_not_found"}})
    return impact
