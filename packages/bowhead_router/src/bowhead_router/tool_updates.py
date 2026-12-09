"""Deferred Tool declarations and the loads recorded in history.

A caller may declare Tools with ``ToolSchema.defer_loading`` and record each load
as a user message named ``TOOLS_LOADED_NOTE_NAME`` whose content is a JSON list of
Tool names. The loaded set is read from those markers in the messages being sent.

Each adapter projects that request for its own route:

- a route with native deferred Tools keeps the deferred declarations and turns each
  marker into a system ``tool_addition`` block at the same position, so the earlier
  prompt stays cached (DeepSeek Messages API, beta ``mid-conversation-tool-changes``);
- every other route drops deferred Tools that no marker names, declares the named
  ones normally and drops the markers.

docs/sprints/on-demand-team-tools-2026-12-07/tech-design.md §3.5–3.6.
"""

from __future__ import annotations

import json
import logging
import threading
from dataclasses import replace
from typing import TYPE_CHECKING, Any
from urllib.parse import urlsplit

if TYPE_CHECKING:
    from collections.abc import Iterable, Mapping

    from bowhead_router.types import Message, ToolSchema

logger = logging.getLogger(__name__)

TOOLS_LOADED_NOTE_NAME = "bowhead_tools_loaded_v1"
TOOL_CHANGES_BETA = "mid-conversation-tool-changes-2026-07-01"

# Routes whose provider excludes deferred declarations from the context until a
# ``tool_addition`` names them. ``deepseek-v4-pro`` accepts the same request but bills
# deferred Tools like direct ones (spike §3), so it is not listed.
_NATIVE_ROUTES: frozenset[tuple[str, str]] = frozenset({("api.deepseek.com", "deepseek-flash")})
# Field names a provider rejection must name before a route stops using native updates.
_REJECTION_MARKERS = ("defer_loading", "tool_addition", "tool_reference", TOOL_CHANGES_BETA)

_rejected_lock = threading.Lock()
_rejected: set[tuple[str, str]] = set()


def _route(base_url: str | None, model: str) -> tuple[str, str]:
    return ((urlsplit(base_url or "").hostname or "").lower(), model)


def native_tool_updates(*, base_url: str | None, model: str) -> bool:
    """Whether this Anthropic-family route takes deferred Tools and ``tool_addition`` blocks natively."""
    route = _route(base_url, model)
    if route not in _NATIVE_ROUTES:
        return False
    with _rejected_lock:
        return route not in _rejected


def remember_native_rejected(*, base_url: str | None, model: str) -> bool:
    """Stop native updates for this route for the life of the process. True the first time."""
    route = _route(base_url, model)
    with _rejected_lock:
        first = route not in _rejected
        _rejected.add(route)
    if first:
        logger.warning("tool_updates.native_rejected host=%s model=%s", route[0], route[1])
    return first


def is_tools_loaded_note(message: Message) -> bool:
    return message.role == "user" and message.name == TOOLS_LOADED_NOTE_NAME


def tools_loaded_note_names(message: Message) -> list[str]:
    """The Tool names one marker records; an unreadable marker records none."""
    try:
        value = json.loads(message.content)
    except (TypeError, ValueError):
        return []
    return [name for name in value if isinstance(name, str) and name] if isinstance(value, list) else []


def loaded_tool_names(messages: Iterable[Message]) -> list[str]:
    """Names loaded by the markers in these messages, in load order, without repeats."""
    seen: dict[str, None] = {}
    for message in messages:
        if is_tools_loaded_note(message):
            seen.update(dict.fromkeys(tools_loaded_note_names(message)))
    return list(seen)


def has_tool_updates(tools: Iterable[ToolSchema] | None, messages: Iterable[Message]) -> bool:
    return any(tool.defer_loading for tool in tools or ()) or any(is_tools_loaded_note(message) for message in messages)


def project_tool_updates(tools: list[ToolSchema] | None, messages: list[Message], *, native: bool) -> tuple[list[ToolSchema] | None, list[Message]]:
    """The Tools and messages one route sends. Unchanged when the request uses no deferred Tools."""
    if not has_tool_updates(tools, messages):
        return tools, messages
    if native:
        return tools, messages
    loaded = set(loaded_tool_names(messages))
    projected: list[ToolSchema] = []
    for tool in tools or ():
        if not tool.defer_loading:
            projected.append(tool)
        elif tool.name in loaded:
            projected.append(replace(tool, defer_loading=False))
    return (projected or None) if tools is not None else None, [message for message in messages if not is_tools_loaded_note(message)]


def tool_addition_blocks(names: Iterable[str], *, wire_name) -> list[dict[str, Any]]:
    return [{"type": "tool_addition", "tool": {"type": "tool_reference", "name": wire_name(name)}} for name in names]


def body_has_tool_changes(body: Mapping[str, Any]) -> bool:
    for entry in body.get("messages") or ():
        content = entry.get("content") if isinstance(entry, dict) else None
        if isinstance(content, list) and any(isinstance(block, dict) and block.get("type") in {"tool_addition", "tool_removal"} for block in content):
            return True
    return False


def body_has_deferred_tools(body: Mapping[str, Any]) -> bool:
    return any(isinstance(tool, dict) and tool.get("defer_loading") is True for tool in body.get("tools") or ())


def tool_changes_headers(body: Mapping[str, Any], existing_beta: str | None) -> dict[str, str] | None:
    """Per-request ``anthropic-beta`` when the body carries Tool-change blocks, merged with the client's value."""
    if not body_has_tool_changes(body):
        return None
    values = [value.strip() for value in (existing_beta or "").split(",") if value.strip()]
    if TOOL_CHANGES_BETA not in values:
        values.append(TOOL_CHANGES_BETA)
    return {"anthropic-beta": ",".join(values)}


def rejected_tool_updates(body: Mapping[str, Any], error_text: str) -> bool:
    """A 400 for a body using native updates whose error names one of their fields."""
    if not (body_has_deferred_tools(body) or body_has_tool_changes(body)):
        return False
    lowered = (error_text or "").lower()
    return any(marker in lowered for marker in _REJECTION_MARKERS)


def unadded_deferred_wire_names(body: Mapping[str, Any]) -> frozenset[str]:
    """Deferred declarations that no ``tool_addition`` in the body names; the provider does not count them."""
    added: set[str] = set()
    for entry in body.get("messages") or ():
        content = entry.get("content") if isinstance(entry, dict) else None
        if isinstance(content, list):
            for block in content:
                if isinstance(block, dict) and block.get("type") == "tool_addition":
                    tool = block.get("tool")
                    if isinstance(tool, dict) and isinstance(tool.get("name"), str):
                        added.add(tool["name"])
    return frozenset(
        tool["name"]
        for tool in body.get("tools") or ()
        if isinstance(tool, dict) and tool.get("defer_loading") is True and isinstance(tool.get("name"), str) and tool["name"] not in added
    )


def reset_for_test() -> None:
    with _rejected_lock:
        _rejected.clear()
