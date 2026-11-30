"""Plugin section of the Agent authoring catalog (Capability Center tech design §6).

Pure projection: callers supply the team's unconfigured Tools, disable settings and team Plugins.
Display and selection guidance only; publication and run admission still validate on their own.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any

# Readiness the shared resolver cannot check yet (Datarc connection, sandbox, email service) is
# reported as ready; publication and runs still fail closed on their own.


def _readiness(tools: Iterable[str], unconfigured: frozenset[str]) -> tuple[bool, list[str]]:
    members = list(tools)
    missing = sorted(tool for tool in members if tool in unconfigured)
    return (not members or len(missing) < len(members)), missing


def tools_all_turned_off(tools: Iterable[str], team_off: frozenset[str]) -> bool:
    """Every Tool a Plugin brings is turned off for the team; without Skills, selecting it adds nothing a run can use."""
    members = list(tools)
    return bool(members) and all(tool in team_off for tool in members)


def builtin_plugin_entries(
    *,
    unconfigured: frozenset[str],
    team_disabled: frozenset[str],
    my_disabled: frozenset[str],
    absent: frozenset[str] = frozenset(),
    team_off: frozenset[str] = frozenset(),
) -> list[dict[str, Any]]:
    from bowhead_core.system_plugins import builtin_plugin_listing, builtin_plugins

    latest: dict[str, Any] = {}
    for plugin in builtin_plugins():
        if plugin.name not in latest or plugin.version > latest[plugin.name].version:
            latest[plugin.name] = plugin
    entries = []
    for plugin in latest.values():
        ready, unavailable = _readiness(plugin.tools, unconfigured)
        if plugin.family == "settings" or not plugin.selectable:
            locked_reason = "settings_assistant_only"
        elif plugin.tools and set(plugin.tools) <= absent:
            # Nobody can set it up here (a deployment switch is off): pickers hide it like its Tools.
            locked_reason = "not_in_deployment"
        elif plugin.name in team_disabled:
            locked_reason = "disabled_by_team"
        elif plugin.name in my_disabled:
            locked_reason = "disabled_by_me"
        elif tools_all_turned_off(plugin.tools, team_off) and not plugin.exact_skill_grants:
            # Like a Plugin the team disabled: only people who can turn the Tools back on see it.
            locked_reason = "tools_disabled_by_team"
        elif not ready:
            locked_reason = "not_ready"
        else:
            locked_reason = None
        entries.append(
            {
                "id": f"builtin:{plugin.name}",
                "name": plugin.name,
                "version": plugin.version,
                "family": plugin.family,
                "listing": builtin_plugin_listing(plugin),
                "tools": list(plugin.tools),
                "prompt_modules": list(plugin.prompt_modules),
                "ready": ready,
                "unavailable_tools": unavailable,
                "selectable": locked_reason is None,
                "locked_reason": locked_reason,
                "team_disabled": plugin.name in team_disabled,
                "my_disabled": plugin.name in my_disabled,
            }
        )
    return entries


def team_plugin_entries(
    plugins: Iterable[Mapping[str, Any]],
    *,
    unconfigured: frozenset[str],
    my_disabled: frozenset[str],
    team_off: frozenset[str] = frozenset(),
) -> list[dict[str, Any]]:
    entries = []
    for item in plugins:
        tools = [str(ref) for ref in item.get("tool_refs") or []]
        ready, unavailable = _readiness(tools, unconfigured)
        active = item.get("status") == "active"
        if not active:
            locked_reason = "disabled_by_team"
        elif item["id"] in my_disabled:
            locked_reason = "disabled_by_me"
        elif tools_all_turned_off(tools, team_off) and not item.get("skill_grants"):
            locked_reason = "tools_disabled_by_team"
        elif not ready:
            locked_reason = "not_ready"
        else:
            locked_reason = None
        entries.append(
            {
                "id": item["id"],
                "name": item.get("name", ""),
                "description": item.get("description", ""),
                "version": item.get("revision"),
                "tools": tools,
                "skill_count": len(item.get("skill_grants") or []),
                "ready": ready,
                "unavailable_tools": unavailable,
                "selectable": locked_reason is None,
                "locked_reason": locked_reason,
                "team_disabled": not active,
                "my_disabled": item["id"] in my_disabled,
            }
        )
    return entries
