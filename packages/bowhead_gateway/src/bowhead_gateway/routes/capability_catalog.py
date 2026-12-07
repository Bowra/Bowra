"""Member-safe discovery metadata, independent from authoring and administration."""

from __future__ import annotations

from functools import lru_cache
from typing import Any

import anyio
from bowhead_core.agents._generated.tool_kinds import TOOL_KINDS
from bowhead_core.agents.registry import AgentRegistry
from bowhead_core.subagent_authoring_catalog import CatalogAccessDenied, SubagentAuthoringCatalogService
from bowhead_core.system_plugins import builtin_plugin
from bowhead_core.team_plugin_store import TeamPluginStore
from bowhead_core.team_tool_categories import effective_admin_category, load_team_tool_categories
from bowhead_core.team_tool_confirmation import team_tool_confirmation_enabled
from bowhead_core.user_store import TeamToolSource, User, UserStore
from fastapi import APIRouter, Depends, HTTPException, Request, Response

from bowhead_gateway._entitlement_gate import is_feature_licensed_request
from bowhead_gateway.routes.auth import _current_user, _store

router = APIRouter()

_TOOL_FIELDS = (
    "stable_ref",
    "display_name",
    "description",
    "display_name_zh",
    "description_zh",
    "display_name_en",
    "description_en",
    "display_name_de",
    "description_de",
    "display_name_fr",
    "description_fr",
    "display_name_es",
    "description_es",
    "source_kind",
    "source_display_name",
    "risk",
    "selectable",
    "locked_reason",
    "plugin_template",
)


_WRITES = frozenset({"external_write", "destructive"})


def _connection_facts(src: TeamToolSource) -> dict[str, Any]:
    """Whose account a team connection's calls use and whether it needs attention, without any credential or address.

    The OAuth grant is decrypted only to read the workspace name and whether the service stopped renewing it; its Tools
    stay listed from the cached definitions then, but every call fails until an administrator authorizes again.
    """
    if src.auth_type == "oauth":
        from bowhead_core.llm_config_crypto import decrypt_llm_config
        from bowhead_core.mcp_oauth import oauth_sign_in_ended, oauth_workspace_name

        try:
            auth = decrypt_llm_config(src.auth_ref) if src.auth_ref else None
        except Exception:  # noqa: BLE001 - unreadable credentials state nothing rather than guess
            auth = None
        return {
            "account": "oauth",
            "workspace_name": oauth_workspace_name(auth),
            "attention": "sign_in_ended" if oauth_sign_in_ended(auth) else None,
        }
    return {"account": "none" if src.auth_type == "none" or not src.auth_ref else "credential", "workspace_name": None, "attention": None}


async def _team_tool_facts(store: UserStore, team_id: str, tools: list[Any], *, admin: bool) -> dict[str, dict[str, Any]]:
    """What the Tools page says about each team-connection Tool beyond its catalog row (S4 tech design 3.1): the
    service's own name and operation, who set its category, whether calls wait for the requester, whether its
    category can or must be confirmed again, whether the team rewrote its description, and its connection's account.
    Source ids, revisions and confirmation text stay private; an OpenAPI path is connection configuration, so only
    owners and administrators get it."""
    sources = {src.id: src for src in await store.list_team_tool_sources(team_id, only_enabled=True)}
    confirmation = team_tool_confirmation_enabled()
    categories = (
        await load_team_tool_categories(store.db_path, team_id) if confirmation and any(src.kind == "mcp" for src in sources.values()) else {}
    )
    connections = {source_id: _connection_facts(src) for source_id, src in sources.items() if any(tool.source_id == source_id for tool in tools)}
    # A remote MCP source's own Tools by the server's name: the ones its category dialog lists.
    own_tools = {
        source_id: {str(meta.get("name") or ""): meta for meta in (src.tools_schema or [])} for source_id, src in sources.items() if src.kind == "mcp"
    }
    facts: dict[str, dict[str, Any]] = {}
    for tool in tools:
        src = sources.get(tool.source_id or "")
        # An OpenAPI operation is known by its operationId (the row name); a remote MCP Tool by the server's own name.
        service_name = tool.display_name if tool.method else tool.operation_id
        raw = own_tools.get(tool.source_id or "", {})
        own = tool.plugin_template is None and bool(service_name) and service_name in raw
        record = (categories.get(src.id) or {}).get(service_name) if own and src is not None else None
        override = ((src.tool_overrides or {}).get(service_name) or {}) if src is not None and service_name else {}
        facts[tool.stable_ref] = {
            "operation_id": service_name,
            "method": tool.method,
            **({"path": tool.path} if admin else {}),
            "risk_source": tool.risk_source,
            # Requester confirmation runs a write that needs no administrator approval executor; writes that need
            # one are locked until an executor exists (AuthoringTool.for_selection).
            "requester_confirms": tool.risk in _WRITES and not tool.approval_required,
            "category_confirmable": confirmation and own,
            "category_needs_reconfirmation": isinstance(record, dict) and effective_admin_category(raw[service_name], record) is None,
            "description_edited": bool(override.get("description")),
            "connection": connections.get(tool.source_id or ""),
        }
    return facts


@lru_cache(maxsize=1)
def _configuration_plugin_refs() -> tuple[str, ...]:
    """Cache code-owned manifest references, never deployment or team state."""
    return tuple(AgentRegistry.bootstrap().get("configuration-agent").plugins)


def _enabled_builtin_plugins() -> list[dict[str, Any]]:
    """Describe only the Plugin revisions used by the enabled system settings Agent."""
    plugins = [builtin_plugin(ref) for ref in _configuration_plugin_refs()]
    return [{"id": plugin.ref, "name": plugin.name, "tool_count": len(plugin.resources), "skill_count": 1} for plugin in plugins]


@router.get("")
async def get_catalog(
    request: Request,
    response: Response,
    user: User = Depends(_current_user),
    store: UserStore = Depends(_store),
) -> dict[str, Any]:
    """Use authenticated scope and explicit fields; never return source configuration or exact grants."""
    response.headers["Cache-Control"] = "private, no-store"
    try:
        catalog = await SubagentAuthoringCatalogService().build(
            store=store,
            team_id=user.team_id,
            actor_user_id=user.id,
            actor_active=user.status == "active",
            mcp_entitled=await is_feature_licensed_request(request, "mcp"),
        )
    except CatalogAccessDenied as exc:
        raise HTTPException(403, detail="team_membership_required") from exc
    # Owners and team admins also see disabled team Plugins, so the catalog agrees with the management page;
    # members see only the Plugins they can select.
    admin = await store.is_team_admin(user.id, user.team_id)
    listed = [
        tool
        for tool in (*catalog.native_tools, *catalog.team_tools)
        # System parts (agent_*, configuration_*, skill_* ...) are internal and never listed as Tools.
        if tool.discoverable and not (tool.source_kind == "native" and TOOL_KINDS.get(tool.stable_ref) == "part")
    ]
    team_facts = await _team_tool_facts(store, user.team_id, [tool for tool in listed if tool.source_kind != "native"], admin=admin)
    tools = []
    for tool in listed:
        public = tool.to_public_dict()
        tools.append({**{key: public[key] for key in _TOOL_FIELDS}, **team_facts.get(tool.stable_ref, {})})
    plugins = await TeamPluginStore(store.db_path).list(user.team_id, include_disabled=admin)
    return {
        "tools": tools,
        "builtin_plugins": await anyio.to_thread.run_sync(_enabled_builtin_plugins),
        "capabilities": [
            {
                "id": item["id"],
                "name": item["name"],
                "description": item["description"],
                "tool_count": len(item["tool_refs"]),
                "skill_count": len(item["skill_grants"]),
                "status": item["status"],
            }
            for item in plugins
            if admin or item["status"] == "active"
        ],
    }
