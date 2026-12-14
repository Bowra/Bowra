"""Best-effort, in-memory capture at decision and handler boundaries. No execution reads these facts."""

from __future__ import annotations

import json
import logging
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from bowhead_router.request_record import bind_observation, selected_request_id
from bowhead_router.usage import UsageContext, current_usage_context

if TYPE_CHECKING:
    from bowhead_router.types import LLMResponse, Message

    from bowhead_core.agent_execution_binding import ExactAgentExecutionBinding
    from bowhead_core.tool_action_trace import ToolActionTrace
    from bowhead_core.tool_registry import ToolRegistry

log = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class Part:
    state: str
    data: bytes = field(default=b"", repr=False)


@dataclass(frozen=True, slots=True)
class Fact:
    usage: UsageContext
    executor: str
    record_id: str | None
    call: str | None
    action: str | None
    state: str
    metadata: bytes = field(repr=False)
    parts: tuple[tuple[str, Part], ...] = field(repr=False)

    @property
    def size(self) -> int:
        return len(self.metadata) + sum(len(p.data) for _, p in self.parts)


_sink: Callable[[Fact], None] | None = None


def install(sink: Callable[[Fact], None] | None) -> None:
    global _sink
    _sink = sink


def enabled() -> bool:
    return _sink is not None


def _encode(value: object) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def _snapshot(value: object) -> Part:
    """Bound work before copying. Never stringify unsupported application objects."""
    from bowhead_core.llm_request_record import OMIT_CHUNK_BYTES

    budget = OMIT_CHUNK_BYTES

    def check(item: object, depth: int) -> None:
        nonlocal budget
        budget -= 1
        if depth > 48 or budget < 0:
            raise OverflowError
        if type(item) is str:
            budget -= len(item)
        elif type(item) is dict:
            for key, child in item.items():
                if type(key) is not str:
                    raise TypeError
                check(key, depth + 1)
                check(child, depth + 1)
        elif type(item) is list:
            for child in item:
                check(child, depth + 1)
        elif item is not None and type(item) not in (bool, int, float):
            raise TypeError
        if budget < 0:
            raise OverflowError

    try:
        check(value, 0)
        data = _encode(value)
        return Part("complete", data) if len(data) <= OMIT_CHUNK_BYTES else Part("omitted")
    except OverflowError:
        return Part("omitted")
    except Exception:
        return Part("unavailable")


def _private(name: str, registry: ToolRegistry) -> bool:
    from bowhead_core.agents._generated.tool_renames import canonical_tool_name

    name = canonical_tool_name(name)
    if not registry.has(name) and "__" in name:
        name = name.replace("__", ".", 1)
    return name.startswith("personalmcp.") or name == "agent_message" or not registry.has(name) or registry.get(name).runtime_access is not None


def decision(
    turn: str, executor: str, call: str | None, response: LLMResponse, registry: ToolRegistry, binding: ExactAgentExecutionBinding | None = None
) -> None:
    if _sink is None or not call:
        return
    try:
        usage = current_usage_context()
        record = selected_request_id(response)
        if usage.turn_id != turn or not record:
            return
        proposals = []
        restricted = False
        for tc in response.tool_calls:
            private = _private(tc.name, registry)
            restricted |= private
            proposals.append({"id": tc.id, "name": tc.name, "arguments": None if private else tc.arguments, "restricted": private})
        finish = response.finish_reason
        diagnostics = response.diagnostics
        upstream = getattr(diagnostics, "upstream_tool_call_count", None)
        incomplete = (
            finish not in ("stop", "tool_use", "tool_calls")
            or not (response.content or proposals)
            or bool(getattr(diagnostics, "incomplete_reason", None))
            or bool(getattr(diagnostics, "legacy_function_call", False))
            or (upstream is not None and upstream != len(proposals))
        )
        state = "incomplete" if incomplete else "complete"
        meta = {
            "finish": finish,
            "execution": getattr(binding, "execution_id", None),
            "revision": getattr(binding, "revision_ref", None),
            "parent": getattr(binding, "parent_execution_id", None),
            "proposals": len(proposals),
        }
        # The normalized response is frozen before orchestration can repair or filter it.
        # Never serialize the response object, provider_reasoning, thinking or transport metadata.
        part = _snapshot({"text": response.content or "", "tool_calls": proposals})
        _sink(Fact(usage, executor, record, call, None, "restricted" if restricted else state, _encode(meta), (("response", part),)))
    except Exception:
        log.warning("trace.decision_unavailable")


@dataclass(slots=True)
class HandlerInput:
    registry: ToolRegistry
    resolved: str | None = None
    arguments: Part = Part("not_dispatched")


_handler: ContextVar[HandlerInput | None] = ContextVar("trace_handler", default=None)


@contextmanager
def handler_scope(registry: ToolRegistry) -> Iterator[HandlerInput | None]:
    if _sink is None:
        yield None
        return
    snapshot = HandlerInput(registry)
    token = _handler.set(snapshot)
    try:
        yield snapshot
    finally:
        _handler.reset(token)


def handler_entered(registry: ToolRegistry, name: str, arguments: dict[str, Any]) -> None:
    active = _handler.get()
    if active is None or active.registry is not registry or active.resolved is not None:
        return
    try:
        active.resolved = name
        active.arguments = Part("restricted") if _private(name, registry) else _snapshot(arguments)
    except Exception:
        active.arguments = Part("unavailable")


def action(
    trace: ToolActionTrace | None,
    executor: str,
    call_id: str,
    name: str,
    registry: ToolRegistry,
    handler: HandlerInput | None,
    result: object,
    failure: str | None,
    *,
    step_id: str,
    outcome: str,
) -> None:
    if _sink is None or trace is None:
        return
    try:
        usage = current_usage_context()
        if usage.turn_id != trace.turn_id or (trace.origin != "server" and not trace.selected_request_id):
            return
        resolved = handler.resolved if handler else None
        restricted = _private(resolved or name, registry)
        args = handler.arguments if handler else Part("not_dispatched")
        if restricted:
            args = Part("restricted")
        # Source-guarded readers reauthorize their private body independently.
        output = Part("restricted") if restricted or (resolved or name) in {"read_report", "read_chart", "edit_chart"} else _snapshot(result)
        metadata = {
            "origin": trace.origin,
            "proposal_index": trace.proposal_index,
            "call_id": call_id,
            "name": name,
            "resolved": resolved,
            "step_id": step_id,
            "failure": failure,
        }
        _sink(
            Fact(
                usage,
                executor,
                trace.selected_request_id,
                trace.trace_call_id,
                trace.action_id,
                outcome,
                _encode(metadata),
                (("arguments", args), ("result", output)),
            )
        )
    except Exception:
        log.warning("trace.action_unavailable")


def observe(message: Message, trace: ToolActionTrace | None, invocation: Any = None) -> None:
    if _sink is None or trace is None:
        return
    try:
        full = getattr(invocation, "result_full", None)
        bind_observation(message, trace.action_id, transformed=full is not None and full is not invocation.result)
    except Exception:
        log.warning("trace.observation_unavailable")
