"""Per-call Datarc workspace reads for the native data Tools.

``bi_schema``, ``bi_query`` and ``bi_concept_resolve`` accept an optional ``workspace``
argument. It names another Datarc workspace the caller can access and applies to that one
call: the run's accepted selection, its revision, the switch counter and the Chat preference
stay unchanged. Design: ``docs/sprints/datarc-cross-workspace-2026-11-29/tech-design.md``.

Resolution needs only the Team connection binding's ``workspace_reader``, which every entry
point receives from the gateway's one binding producer, or, in Agent evaluation, the
attempt's Owner reader on ``ctx.eval_datarc``. It never uses the Chat-only selection service.

Datarc selects rows by the member UID, not by the workspace ID: a query sent with another
workspace's member silently returns that workspace's data. A workspace and its member are
therefore resolved, cached and projected as one pair, and a refusal never reads anything.
"""

from __future__ import annotations

import copy
import difflib
import functools
import logging
import unicodedata
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import replace
from typing import Any, Protocol

from bowhead_core.datarc_selection import (
    DatarcExecutionScope,
    DatarcSelection,
    accepted_datarc_selection,
    ensure_datarc_run,
    project_datarc_scope,
)

logger = logging.getLogger(__name__)

WORKSPACE_ARG = "workspace"
WORKSPACE_ARG_MAX_LENGTH = 160
# A per-call scope is never published to the run, so it carries no run revision.
READ_SCOPE_REVISION = -1

DATARC_WORKSPACE_ARG_SCHEMA: dict[str, Any] = {
    "type": "string",
    "maxLength": WORKSPACE_ARG_MAX_LENGTH,
    "description": (
        "Optional. Name or ID of an accessible Datarc workspace (see tool_list_workspaces). "
        "Reads that workspace for this call only; the Chat's selected workspace stays unchanged. "
        "Omit to read the selected workspace."
    ),
}

_HINTS = {
    "workspace_invalid": (
        "`workspace` must be one workspace name or ID as a string. Nothing was read. "
        "Pass one name from tool_list_workspaces, or omit `workspace` to read the selected workspace."
    ),
    "workspace_reader_unavailable": (
        "This run has no Team Datarc connection that can read another workspace. Nothing was read. Omit `workspace` to read the selected workspace."
    ),
    "workspace_roster_unavailable": (
        "Your accessible Datarc workspaces could not be read right now. Nothing was read. "
        "Retry later, or omit `workspace` to read the selected workspace."
    ),
    "workspace_not_found": (
        "No Datarc workspace accessible to you matches `workspace`. Nothing was read. "
        "Use a name from tool_list_workspaces; close matches, if any, are in `candidates`."
    ),
    "workspace_selection_ambiguous": (
        "`workspace` matches several accessible workspaces. Nothing was read. Pass one exact name or ID from `candidates`."
    ),
    "datarc_identity_required": (
        "Your Datarc member in that workspace could not be confirmed from your verified sign-in email. Nothing was read. "
        "Ask the workspace administrator to check your Datarc account."
    ),
    "datarc_workspace_unavailable": (
        "That workspace is not accessible to you now. Nothing was read. "
        "List workspaces again; if it should be available, ask its administrator to check your access."
    ),
    "datarc_space_access_denied": (
        "Your role in this Space does not allow data reads now. Nothing was read. Ask a Space administrator to check your access."
    ),
    "workspace_authorization_failed": (
        "Your access to that workspace could not be checked. Nothing was read. Retry later, or omit `workspace` to read the selected workspace."
    ),
}
_AUTHORIZATION_CODES = frozenset({"datarc_identity_required", "datarc_workspace_unavailable", "datarc_space_access_denied"})
_MAX_CANDIDATES = 20


class DatarcWorkspaceReader(Protocol):
    """Read-only workspace access on one Datarc connection, for one caller."""

    async def roster(self, user_id: str) -> Sequence[Mapping[str, Any]]:
        """The caller's accessible workspaces as ``{"id", "name"}`` items; raises when it cannot be read."""
        ...

    async def authorize(self, *, user_id: str, space_id: str, workspace_id: str) -> str:
        """The caller's member UID in ``workspace_id``; raises ``ValueError`` with a ``datarc_*`` code on refusal."""
        ...


def _refusal(kind: str, *, candidates: Sequence[Mapping[str, str]] = ()) -> dict[str, Any]:
    hint = _HINTS[kind]
    return {
        "ok": False,
        "error": kind,
        "error_kind": kind,
        "error_message": hint,
        "field": WORKSPACE_ARG,
        "candidates": [dict(item) for item in candidates[:_MAX_CANDIDATES]],
        "hint": hint,
    }


def _requested(raw: Any) -> tuple[str | None, dict[str, Any] | None]:
    """The requested workspace text, ``None`` when omitted, or a refusal for an unusable shape."""
    if isinstance(raw, (list, tuple)) and len(raw) <= 1:
        raw = raw[0] if raw else None
    if raw is None:
        return None, None
    if isinstance(raw, bool) or not isinstance(raw, (str, int)):
        return None, _refusal("workspace_invalid")
    text = str(raw).strip()
    if not text:
        return None, None
    if len(text) > WORKSPACE_ARG_MAX_LENGTH:
        return None, _refusal("workspace_invalid")
    return text, None


def _norm(text: str) -> str:
    return unicodedata.normalize("NFKC", text).strip().casefold()


def _read_access(ctx: Any, current: DatarcSelection) -> tuple[DatarcWorkspaceReader, Any, str] | None:
    """(reader, vector resolver, connection revision) for this run, or None when it cannot read another workspace."""
    binding = current.binding
    reader = getattr(binding, "workspace_reader", None) if binding is not None else None
    if reader is not None:
        return reader, binding.vector_resolver, binding.revision
    evaluation = getattr(ctx, "eval_datarc", None)
    reader = getattr(evaluation, "workspace_reader", None)
    if reader is not None:
        return reader, getattr(evaluation, "vector_resolver", None), "evaluation"
    return None


async def _roster(ctx: Any, reader: DatarcWorkspaceReader, user_id: str) -> list[dict[str, str]] | None:
    """The accessible roster: the run's snapshot, else the connection's; None when it could not be read."""
    from bowhead_core.tool_registry import CONNECTOR_CONTEXT_BINDINGS, _connector_accessible_roster

    accessible, _names = _connector_accessible_roster(ctx, CONNECTOR_CONTEXT_BINDINGS["datarc"])
    if not accessible:
        # Pinned runs (scheduled, IM, approvals) carry no roster snapshot.
        try:
            accessible = list(await reader.roster(user_id))
        except Exception as error:
            logger.warning("datarc_workspace_read.roster_failed user=%s err=%s", user_id, type(error).__name__)
            return None
    return [
        {"id": str(item["id"]), "name": str(item.get("name") or item["id"])} for item in accessible if isinstance(item, Mapping) and item.get("id")
    ]


def _match(roster: list[dict[str, str]], query: str) -> tuple[dict[str, str] | None, dict[str, Any] | None]:
    """Exact ID or name, then a unique name prefix. Ambiguity and substrings never select."""
    needle = _norm(query)
    exact = [item for item in roster if needle in {_norm(item["id"]), _norm(item["name"])}]
    if len(exact) == 1:
        return exact[0], None
    if exact:
        return None, _refusal("workspace_selection_ambiguous", candidates=exact)
    prefix = [item for item in roster if _norm(item["name"]).startswith(needle)]
    if len(prefix) == 1:
        return prefix[0], None
    contained = prefix or [item for item in roster if needle in _norm(item["name"])]
    if contained:
        return None, _refusal("workspace_selection_ambiguous", candidates=contained)
    by_name = {item["name"]: item for item in roster}
    close = difflib.get_close_matches(query, list(by_name), n=3, cutoff=0.5)
    return None, _refusal("workspace_not_found", candidates=[by_name[name] for name in close])


async def datarc_workspace_call_context(raw: Any, ctx: Any) -> tuple[Any, dict[str, Any] | None]:
    """The context one Tool call runs on for ``workspace=raw``, or a refusal that read nothing.

    Omitted, blank or the selected workspace return ``ctx`` itself. Another accessible
    workspace returns a shallow copy projected onto that workspace and its member; the run's
    selection is never modified. The only change to ``ctx`` is a missing display name of the
    selected workspace (see ``fill_selected_workspace_name``).
    """
    query, refusal = _requested(raw)
    if refusal is not None:
        return ctx, refusal
    if query is None:
        await fill_selected_workspace_name(ctx)
        return ctx, None
    state = ensure_datarc_run(ctx)
    current = accepted_datarc_selection(ctx)
    selected_id = str(current.datarc_workspace_id or "")
    if selected_id and _norm(query) in {_norm(selected_id), _norm(current.name or selected_id)}:
        await fill_selected_workspace_name(ctx)
        return ctx, None
    access = _read_access(ctx, current)
    if access is None or current.client is None:
        return ctx, _refusal("workspace_reader_unavailable")
    reader, vector_resolver, connection_revision = access
    roster = await _roster(ctx, reader, current.user_id)
    if roster is None:
        return ctx, _refusal("workspace_roster_unavailable")
    chosen, refusal = _match(roster, query)
    if refusal is not None:
        return ctx, refusal
    assert chosen is not None
    if chosen["id"] == selected_id:
        if not str(getattr(ctx, "active_datarc_workspace_name", "") or ""):
            ctx.active_datarc_workspace_name = chosen["name"]
        return ctx, None
    key = (chosen["id"], connection_revision, current.user_id)
    prepared = state.read_scopes.get(key)
    if prepared is None:
        try:
            member_uid = await reader.authorize(
                user_id=current.user_id, space_id=str(getattr(ctx, "workspace_id", "") or ""), workspace_id=chosen["id"]
            )
        except Exception as error:
            code = str(error) if isinstance(error, ValueError) and str(error) in _AUTHORIZATION_CODES else "workspace_authorization_failed"
            logger.info("datarc_workspace_read.refused user=%s code=%s err=%s", current.user_id, code, type(error).__name__)
            return ctx, _refusal(code)
        if not isinstance(member_uid, str) or not member_uid.strip():
            # An empty member turns Datarc's term permission filter off.
            return ctx, _refusal("datarc_identity_required")
        vector_client = None
        if vector_resolver is not None:
            try:
                vector_client = await vector_resolver([chosen["id"]])
            except Exception as error:
                logger.warning("datarc_workspace_read.vector_unavailable err=%s", type(error).__name__)
        prepared = replace(current, datarc_workspace_id=chosen["id"], name=chosen["name"], member_uid=member_uid, vector_client=vector_client)
        state.read_scopes[key] = prepared
    call_ctx = copy.copy(ctx)
    project_datarc_scope(call_ctx, DatarcExecutionScope(prepared, READ_SCOPE_REVISION))
    return call_ctx, None


async def fill_selected_workspace_name(ctx: Any) -> None:
    """Set the selected workspace's display name when the run was started without it.

    Pinned runs (scheduled, approvals, Slack, workflow solidify) carry the selected ID but no
    name, so results would record ``context_name: ""``. One roster read, which the connection's
    reader caches, supplies it. It sets ``ctx.active_datarc_workspace_name`` only: the selection,
    its revision and its snapshot are unchanged. A failed read or no match leaves it empty.
    Each Tool call runs on its own copy of the context, so a caller that records the selected
    workspace (``add_chart``) fills its own copy; the per-run memo spares a second read.
    """
    if str(getattr(ctx, "active_datarc_workspace_name", "") or ""):
        return
    state = ensure_datarc_run(ctx)
    current = accepted_datarc_selection(ctx)
    selected_id = str(current.datarc_workspace_id or "")
    if not selected_id:
        return
    if current.name:
        ctx.active_datarc_workspace_name = current.name
        return
    if selected_id not in state.selected_names:
        # Looked up once per run, whatever the outcome, so a failing roster is not retried on every call.
        state.selected_names[selected_id] = ""
        access = _read_access(ctx, current)
        roster = await _roster(ctx, access[0], current.user_id) if access is not None else None
        name = next((item["name"] for item in roster or () if item["id"] == selected_id), "")
        state.selected_names[selected_id] = name if name != selected_id else ""
    if state.selected_names[selected_id]:
        ctx.active_datarc_workspace_name = state.selected_names[selected_id]


ToolHandler = Callable[[dict[str, Any], Any], Awaitable[Any]]


def with_datarc_workspace(handler: ToolHandler) -> ToolHandler:
    """Give a native Datarc read handler the optional per-call ``workspace`` argument."""

    @functools.wraps(handler)
    async def _run(args: dict[str, Any], ctx: Any) -> Any:
        call_ctx, refusal = await datarc_workspace_call_context(args.get(WORKSPACE_ARG), ctx)
        if refusal is not None:
            return refusal
        return await handler({key: value for key, value in args.items() if key != WORKSPACE_ARG}, call_ctx)

    _run.accepts_datarc_workspace = True  # type: ignore[attr-defined]
    return _run


def accepts_datarc_workspace(handler: Any) -> bool:
    return bool(getattr(handler, "accepts_datarc_workspace", False))


def requested_datarc_workspace(args: Any) -> str:
    """The non-blank ``workspace`` text a call names, else ``""``; never resolves or reads."""
    if not isinstance(args, Mapping):
        return ""
    query, _refused = _requested(args.get(WORKSPACE_ARG))
    return query or ""


async def connection_datarc_roster(ctx: Any) -> list[dict[str, str]]:
    """The caller's roster from the run's Team connection, for runs without a snapshot; [] when unavailable."""
    current = accepted_datarc_selection(ctx)
    access = _read_access(ctx, current)
    if access is None:
        return []
    try:
        items = await access[0].roster(current.user_id)
    except Exception as error:
        logger.warning("datarc_workspace_read.roster_failed user=%s err=%s", current.user_id, type(error).__name__)
        return []
    return [{"id": str(item["id"]), "name": str(item.get("name") or item["id"])} for item in items if isinstance(item, Mapping) and item.get("id")]


__all__ = [
    "DATARC_WORKSPACE_ARG_SCHEMA",
    "READ_SCOPE_REVISION",
    "WORKSPACE_ARG",
    "DatarcWorkspaceReader",
    "accepts_datarc_workspace",
    "connection_datarc_roster",
    "datarc_workspace_call_context",
    "requested_datarc_workspace",
    "with_datarc_workspace",
]
