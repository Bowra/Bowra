"""Reusable current-scope dependency preflight for Agent and Plugin authoring."""

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Any, Literal

import aiosqlite
from bowhead_core.agent_dependency_compiler import (
    AgentDependencyCompiler,
    SkillReadContext,
    exact_skill_grant_problem,
    parse_exact_skill_grants,
    with_python_sandbox_skill_grant,
)
from bowhead_core.resource_access import resource_grant_targets_for_tool
from bowhead_core.skill_instance_store import SkillInstanceStore
from bowhead_core.subagent_authoring_catalog import (
    COMPILER_DERIVED_SKILL_TOOLS,
    TOOL_DISABLED_BY_TEAM,
    TOOL_NOT_IN_DEPLOYMENT,
    SubagentAuthoringCatalogService,
    SubagentAuthoringCatalogSnapshot,
)
from bowhead_core.subagent_draft_store import SubagentDraft
from bowhead_core.user_store import User
from fastapi import Request

from bowhead_gateway._entitlement_gate import is_feature_licensed_request
from bowhead_gateway.agent_coach_resources import AuthoringResourceCatalog


class AuthoringDependencyError(ValueError):
    """A dependency failure whose `str()` stays the stable code, plus safe details naming the item."""

    def __init__(self, code: str, **details: Any) -> None:
        super().__init__(code)
        self.code = code
        self.details = {key: value for key, value in details.items() if value is not None}


_SAFE_CODE_RE = re.compile(r"^[a-z0-9_]{1,80}$")


def missing_required_skills(request: Request, selected: Iterable[str], available: set[str]) -> dict[str, list[str]]:
    """For each selected Skill, the Skills its built-in spec requires that `available` lacks (the pickers' rule)."""
    catalog = getattr(request.app.state, "skill_catalog", None)
    if catalog is None:
        return {}
    specs = {str(spec.name): spec for spec in catalog.list_specs()}
    missing: dict[str, list[str]] = {}
    for name in sorted(set(selected)):
        spec = specs.get(name)
        lacking = sorted(set(getattr(spec, "required_skills", ()) or ()) - available) if spec is not None else []
        if lacking:
            missing[name] = lacking
    return missing


@dataclass(frozen=True)
class TeamConnectionTools:
    """Team connections in an authoring catalog: which connection each Tool belongs to, and the Tools a new pick adds.

    A picker adds a team connection with all of its Tools that can be selected; Coach's writers complete additions the
    same way before validating.
    """

    connection_of: Mapping[str, str]
    offered: Mapping[str, tuple[str, ...]]

    def complete(self, tool_refs: Any, baseline: Iterable[str]) -> tuple[Any, list[dict[str, Any]]]:
        """``tool_refs`` with each newly added connection's other selectable Tools, and what was added.

        A connection counts as added when the candidate names one of its Tools that ``baseline`` lacks. A Tool that
        ``baseline`` has and the candidate leaves out was removed by the caller and is not added back.
        """
        if not isinstance(tool_refs, list) or not all(isinstance(ref, str) for ref in tool_refs):
            return tool_refs, []
        before = set(baseline)
        present = set(tool_refs)
        added_connections = dict.fromkeys(self.connection_of[ref] for ref in tool_refs if ref not in before and ref in self.connection_of)
        completed = list(tool_refs)
        expanded: list[dict[str, Any]] = []
        for connection in added_connections:
            added = [ref for ref in self.offered.get(connection, ()) if ref not in present and ref not in before]
            if added:
                completed.extend(added)
                present.update(added)
                expanded.append({"connection_id": connection, "added_tool_refs": added})
        return completed, expanded


async def team_connection_tools(
    resource: AuthoringResourceCatalog, catalog: SubagentAuthoringCatalogSnapshot, refs: Iterable[str]
) -> TeamConnectionTools:
    """The connections of ``refs`` and, for each, the Tools the caller can newly select, as the pickers add them.

    Locked Tools, Tools the Team turned off or this deployment lacks, and Tools the caller has no access to are left out.
    """
    connection_of = {tool.stable_ref: tool.source_id for tool in catalog.team_tools if tool.source_kind == "team_mcp" and tool.source_id}
    wanted = {connection_of[ref] for ref in refs if isinstance(ref, str) and ref in connection_of}
    if not wanted:
        return TeamConnectionTools({}, {})
    actor = await resource._access()
    offered: dict[str, list[str]] = {}
    for tool in catalog.team_tools:
        connection = connection_of.get(tool.stable_ref)
        if connection not in wanted:
            continue
        picked = tool.for_selection()
        if not picked.discoverable or not picked.selectable or picked.locked_reason or tool.kept_only_reason is not None:
            continue
        if await resource._allowed(actor, resource_grant_targets_for_tool(tool.stable_ref, include_argument_targets=False)):
            offered.setdefault(connection, []).append(tool.stable_ref)
    return TeamConnectionTools(connection_of, {connection: tuple(tools) for connection, tools in offered.items()})


def expanded_connections_fact(expanded: list[dict[str, Any]]) -> str:
    """The model-facing sentence for Tools a writer added to complete team connections; empty when none were added."""
    if not expanded:
        return ""
    return (
        "An Agent takes a team connection whole, so tool_refs also holds the other selectable Tools of each team connection "
        "this candidate adds (listed in expanded_connections), while Tools removed from a connection the current definition "
        "already has stay removed."
    )


def dependency_rule_fact(details: Mapping[str, Any] | None) -> str | None:
    """A model-facing sentence for a dependency rule whose fix is in the candidate's own `skill_grants`."""
    if not isinstance(details, Mapping):
        return None
    rule = details.get("rule")
    if rule == "skill_grant_malformed":
        item = f"skill_grants[{details['index']}]" if isinstance(details.get("index"), int) else "skill_grants"
        return (
            f"{item} is not an exact Skill grant. agent_resource_get returns a selectable Skill's grant as exact_read_grant; "
            "that object, unchanged, is the item."
        )
    if rule == "skill_dependency_missing":
        missing = ", ".join(str(name) for name in details.get("missing_skills") or [])
        source = (
            "missing_grants holds their exact grants; add them to skill_grants unchanged."
            if details.get("missing_grants")
            else "Each needs its own exact_read_grant from agent_resource_get in the same skill_grants array."
        )
        return f"Skill {details.get('skill_name')} requires Skills that have no grant in this candidate: {missing}. {source}"
    not_runnable = [
        str(item.get("name"))
        for item in details.get("blocked_items") or []
        if isinstance(item, Mapping) and item.get("kind") == "skill" and "skill_not_invokable" in (item.get("reason_codes") or [])
    ]
    if not_runnable:
        return (
            f"Skill {', '.join(not_runnable)} has no runnable scripts, so its grant gives read only, without invoke. "
            "The Skill itself is available: agent_resource_get's exact_read_grant for it carries the permissions to send."
        )
    return None


async def compile_authoring_resources(
    resource: AuthoringResourceCatalog,
    candidate: dict,
    *,
    audience_mode: Literal["private", "teamwide", "custom"],
    observed_tools: list[dict] | None = None,
    offered_skills_only: bool = False,
) -> dict:
    """Check a candidate against Coach discovery, then compile it.

    ``offered_skills_only`` refuses Skills the pickers do not offer for selection. Shared Plugins use it, because
    the original Plugin editor accepts only the Skills its picker offers.
    """
    raw_grants = candidate.get("skill_grants", [])
    try:
        grants = parse_exact_skill_grants(raw_grants)
    except ValueError:
        # Name the item and the rule, so a caller can tell a malformed grant from an unavailable Skill.
        problem = exact_skill_grant_problem(raw_grants) or {"rule": "skill_grant_malformed"}
        raise AuthoringDependencyError("plugin_dependencies_unavailable", **problem) from None
    tools, actor = await resource._items("tool")
    skills = []
    if grants:
        skills, _ = await resource._items("skill", skill_identities={(grant.kind, grant.id) for grant in grants})
    visible_tools = {item["reference"]["id"]: item for item in tools}
    # A Skill follows its latest approved revision: the compiler rebases an
    # older grant revision, so eligibility is checked on the Skill identity.
    visible_skills = {(item["reference"]["source_kind"], item["reference"]["id"]): item for item in skills}
    if observed_tools is not None:
        if len(observed_tools) != len(candidate.get("tool_refs", [])) or {item["id"] for item in observed_tools} != set(
            candidate.get("tool_refs", [])
        ):
            raise ValueError("plugin_tool_selection_invalid")
        for reference in observed_tools:
            item = visible_tools.get(reference["id"])
            if item is None or item["reference"] != {key: value for key, value in reference.items() if value is not None}:
                raise ValueError("plugin_tool_unavailable_or_changed")
    # Stored Skill wrapper Tool refs are accepted and ignored; Skill grants decide them.
    unavailable_tools = [ref for ref in candidate.get("tool_refs", []) if ref not in visible_tools and ref not in COMPILER_DERIVED_SKILL_TOOLS]
    if unavailable_tools:
        raise AuthoringDependencyError("plugin_dependencies_unavailable", rule="tool_unavailable", tool_refs=unavailable_tools[:16])
    for grant in candidate.get("skill_grants", []):
        reference = grant["skill_ref"]
        item = visible_skills.get((reference["kind"], reference["id"]))
        if item is None:
            rule = "skill_unavailable"
        elif reference["name"] != item["skill_name"]:
            rule = "skill_renamed"
        elif audience_mode not in item["allowed_audiences"]:
            rule = "skill_audience_not_allowed"
        elif offered_skills_only and not item["can_select"]:
            rule = "skill_not_offered_for_selection"
        else:
            continue
        raise AuthoringDependencyError("plugin_dependencies_unavailable", rule=rule, skill_name=str(reference.get("name") or ""))
    catalog = await SubagentAuthoringCatalogService().build(
        store=resource.store,
        team_id=resource.user.team_id,
        actor_user_id=resource.user.id,
        actor_active=True,
        mcp_entitled=await is_feature_licensed_request(resource.request, "mcp"),
    )
    compiler = AgentDependencyCompiler(personal_skill_store=SkillInstanceStore(resource.store.db_path), team_skill_store=resource.store)
    compilation = await compiler.compile(
        candidate,
        context=SkillReadContext(team_id=resource.user.team_id, owner_user_id=resource.user.id, audience_mode=audience_mode),
        tool_catalog=catalog,
    )
    if actor != await resource._access():
        raise ValueError("plugin_dependencies_changed")
    # Permissions for implied Skill wrappers must be checked as well as the
    # explicitly selected Tools. No discovery result grants execution. The
    # wrappers are not listed for selection, so check the member's access to
    # them directly.
    denied = False
    for tool in compilation.tools:
        if tool.stable_ref in COMPILER_DERIVED_SKILL_TOOLS:
            if not await resource._allowed(actor, resource_grant_targets_for_tool(tool.stable_ref, include_argument_targets=False)):
                denied = True
        elif not visible_tools.get(tool.stable_ref, {}).get("can_select") and (
            visible_tools.get(tool.stable_ref, {}).get("restriction") not in {TOOL_DISABLED_BY_TEAM, TOOL_NOT_IN_DEPLOYMENT}
        ):
            # A Tool the team turned off stays where it is (the Turn drops it); new picks are refused when saved.
            denied = True
    return {
        "status": "blocked" if denied else compilation.status,
        "reason_codes": ["plugin_tool_unavailable"] if denied else list(compilation.reason_codes),
        "blocked_items": [] if denied else list(compilation.blocked_items),
        "fingerprint": compilation.dependency_fingerprint,
        "compiler_version": compilation.compiler_version,
        "risk": compilation.risk.to_dict(),
        "effective_tool_refs": [tool.stable_ref for tool in compilation.tools],
        "skill_grants": [skill.grant.to_canonical_dict() for skill in compilation.skills],
        "safety_check": "not_run",
        "business_trial": "not_run",
    }


def _preflight_failure_details(exc: Exception) -> dict[str, Any]:
    """The failed check and the item it failed on; codes that are not stable tokens are not shown."""

    if isinstance(exc, PermissionError):
        return {"reason": "dependency_permission_denied"}
    code = str(getattr(exc, "code", None) or exc)
    details: dict[str, Any] = {"reason": code if _SAFE_CODE_RE.fullmatch(code) else "dependency_unavailable"}
    details.update(getattr(exc, "details", None) or {})
    return details


async def draft_dependency_preflight(
    request: Request, user: User, draft: SubagentDraft, definition: dict, catalog_fingerprint: str, *, connection: aiosqlite.Connection | None = None
) -> dict:
    """Bind validation to the exact currently permitted dependency closure.

    The final creator calls this again under its write transaction. That check
    fences database resource and permission changes between review and create.
    Ordinary draft completion does not depend on the Coach admission flag.
    """
    from bowhead_core._db import open_shared_ctx
    from bowhead_core.subagent_draft_service import definition_fingerprint
    from bowhead_core.team_plugin_store import expand_plugins_conn
    from bowhead_core.team_subagent_store import TeamSubagentStore
    from bowhead_core.team_subagent_validation import TeamSubagentValidationError

    from bowhead_gateway.builtin_plugin_fields import expand_selected_builtin_plugins, has_resource_selection

    if not has_resource_selection(definition):
        return {"effective_tool_refs": list(definition.get("tool_refs", [])), "fingerprint": catalog_fingerprint}
    try:
        store = request.app.state.user_store
        if not draft.workspace_id or not await TeamSubagentStore(store.db_path).release_semantics_active():
            raise ValueError("exact_bindings_require_revisioned_creation")
        if connection is None:
            async with open_shared_ctx(str(store.db_path)) as db:
                expanded = await expand_plugins_conn(db, team_id=user.team_id, definition=definition)
        else:
            expanded = await expand_plugins_conn(connection, team_id=user.team_id, definition=definition)
        expanded = expand_selected_builtin_plugins(expanded)
        # Selecting the Python sandbox Tool directly requests its built-in Skill, as selecting
        # Code and computation does; the draft never has to name that Skill itself.
        expanded = with_python_sandbox_skill_grant(expanded)
        resource = AuthoringResourceCatalog(request, user, draft.workspace_id, "")
        result = await compile_authoring_resources(resource, expanded, audience_mode="private")
        if result["status"] != "ready":
            raise AuthoringDependencyError(
                "dependency_compilation_blocked", reason_codes=result["reason_codes"], blocked_items=result["blocked_items"]
            )
        # A directly selected Skill brings the Skills it requires, as the pickers and an Agent save require; a
        # Plugin's Skills count towards them.
        selected = {grant["skill_ref"]["name"] for grant in definition.get("skill_grants") or []}
        missing = missing_required_skills(request, selected, {grant["skill_ref"]["name"] for grant in result["skill_grants"]} | selected)
        if missing:
            name, lacking = next(iter(missing.items()))
            # The exact grants the pickers would add for them, so the author can send them unchanged.
            listed, _ = await resource._items("skill", skill_identities={("builtin", f"builtin:{skill}") for skill in lacking})
            grants = [grant for item in listed if item["can_select"] and (grant := await resource.exact_read_grant(item))]
            raise AuthoringDependencyError(
                "plugin_dependencies_unavailable", rule="skill_dependency_missing", skill_name=name, missing_skills=lacking, missing_grants=grants
            )
    except (ValueError, PermissionError) as exc:
        raise TeamSubagentValidationError(
            "subagent_dependencies_unavailable_or_changed",
            "Selected Skills or Plugins are unavailable or changed.",
            field="skill_grants",
            details=_preflight_failure_details(exc),
        ) from exc
    return {
        "effective_tool_refs": result["effective_tool_refs"],
        "fingerprint": definition_fingerprint(
            {
                "catalog": catalog_fingerprint,
                "dependencies": result["fingerprint"],
                "plugins": expanded.get("resolved_capabilities", []),
                **({"builtin_plugins": expanded["resolved_builtin_plugins"]} if expanded.get("resolved_builtin_plugins") else {}),
            }
        ),
    }
