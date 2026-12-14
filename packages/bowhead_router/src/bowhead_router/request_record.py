"""Diagnostic record of every actual model send, plus why its content was changed.

The router calls `record_request` from `begin_physical_invocation` with the exact
canonical wire body it hashed into `request_digest`. A Gateway recorder buffers it
and writes it later (docs/design/llm-request-record-tech-design.md). Recording is
diagnostics only: nothing here may block, await or raise into a model call.

Core code that changes model-visible content after assembly (tool result capping,
window guard, overflow shrink, chat-direct demotion) calls `note_request_change`.
Pending changes travel with the next recorded request of the same run.
"""

from __future__ import annotations

import logging
import re
import weakref
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from typing import Literal
from uuid import uuid4

from bowhead_router.types import LLMResponse, Message
from bowhead_router.usage import UsageContext, current_usage_context

log = logging.getLogger(__name__)

CHANGE_KINDS = frozenset({"tool_result_capped", "tool_result_cleared", "history_turns_dropped", "overflow_shrink", "chat_direct_demoted"})
type RequestPurpose = Literal["decision", "coordination", "context_summary", "wrap_up", "tool_finding", "header_insight", "narrative", "auxiliary"]


@dataclass(frozen=True, slots=True)
class RequestChange:
    kind: str
    #: Identifiers, sizes, hashes and parameters only; never content.
    detail: Mapping[str, object]


@dataclass(frozen=True, slots=True)
class ObservationSource:
    call_id: str | None
    action_id: str | None
    transformed: bool


@dataclass(frozen=True, slots=True)
class RequestRecordEntry:
    usage: UsageContext
    provider: str
    model: str
    family: str | None
    mode: str
    canonical_body: bytes
    request_digest: str
    usage_event_id: str | None
    subagent_id: str | None
    created_at: datetime
    changes: tuple[RequestChange, ...] = field(default_factory=tuple)
    trace_call_id: str | None = None
    record_id: str | None = None
    purpose: RequestPurpose | None = None
    observations: tuple[ObservationSource, ...] = ()


# Keep provenance out of Message, including dataclass serialization and model input.
type _Origins = dict[int, tuple[weakref.ReferenceType[Message], str, bool]]
_ORIGINS: ContextVar[_Origins | None] = ContextVar("request_observation_origins", default=None)


def bind_observation(message: Message, action_id: str, *, transformed: bool) -> None:
    try:
        origins = _ORIGINS.get()
        if origins is not None:
            origins[id(message)] = (weakref.ref(message), action_id, transformed)
    except Exception:
        log.warning("trace.observation_binding_failed")


def _sources(messages: list[Message] | None) -> tuple[ObservationSource, ...]:
    try:
        origins = _ORIGINS.get()
        if origins is None or not messages:
            return ()
        result = []
        for message in messages:
            if message.role == "tool":
                bound = origins.get(id(message))
                known = bound is not None and bound[0]() is message
                result.append(ObservationSource(message.tool_call_id, bound[1] if bound and known else None, bool(bound and known and bound[2])))
        return tuple(result)
    except Exception:
        log.warning("trace.observation_sources_failed")
        return ()


@dataclass(slots=True)
class RequestRecordRef:
    """Local to one physical send, including when the billing hook returns no attempt."""

    record_id: str | None = None

    def attach(self, response: LLMResponse) -> None:
        """Carry the identity out of this invocation without changing its settlement."""
        try:
            if self.record_id and response.diagnostics is not None:
                response.diagnostics = replace(response.diagnostics, selected_request_id=self.record_id)
        except Exception:
            log.warning("llm_request_record.reference_unavailable")


def selected_request_id(response: LLMResponse) -> str | None:
    """Expose only recorder-generated IDs, including for adapters with no diagnostics."""
    try:
        value = getattr(response.diagnostics, "selected_request_id", None)
        return value if isinstance(value, str) and re.fullmatch(r"lrq_[0-9a-f]{32}", value) else None
    except Exception:
        return None


RequestRecorder = Callable[[RequestRecordEntry], None]
request_trace_call: ContextVar[tuple[str, str, str] | None] = ContextVar("bowhead_request_trace_call", default=None)
_PURPOSE: ContextVar[RequestPurpose | None] = ContextVar("bowhead_request_purpose", default=None)


@contextmanager
def request_purpose(purpose: RequestPurpose, *, call: tuple[str, str, str] | None = None) -> Iterator[None]:
    """Attribute an auxiliary send at its source, independently of an enclosing model call."""
    token = _PURPOSE.set(purpose)
    trace_token = request_trace_call.set(call)
    try:
        yield
    finally:
        request_trace_call.reset(trace_token)
        _PURPOSE.reset(token)


_RECORDER: RequestRecorder | None = None
# One mutable list per run; tasks started inside the run copy the context and share it.
_PENDING_CHANGES: ContextVar[list[RequestChange] | None] = ContextVar("bowhead_pending_request_changes", default=None)


def set_request_recorder(recorder: RequestRecorder | None) -> RequestRecorder | None:
    """Install (or remove with None) the process recorder; returns the previous one."""
    global _RECORDER
    previous = _RECORDER
    _RECORDER = recorder
    return previous


@contextmanager
def request_change_scope(*, trace_observations: bool = False) -> Iterator[None]:
    """Give one model-calling run its own pending-change list."""
    token = _PENDING_CHANGES.set([])
    observation_token = _ORIGINS.set({} if trace_observations else None)
    try:
        yield
    finally:
        _PENDING_CHANGES.reset(token)
        _ORIGINS.reset(observation_token)


def note_request_change(kind: str, **detail: object) -> None:
    """Remember why model-visible content changed; attached to the run's next recorded request."""
    try:
        if kind not in CHANGE_KINDS:
            raise ValueError(f"unknown request change kind: {kind}")
        pending = _PENDING_CHANGES.get()
        if pending is not None:
            pending.append(RequestChange(kind=kind, detail=dict(detail)))
    except Exception:  # noqa: BLE001 — diagnostics must never break the caller.
        log.warning("llm_request_record.change_failed kind=%s", kind, exc_info=True)


def record_request(
    *,
    provider: str,
    model: str,
    family: str | None,
    mode: str,
    canonical_body: bytes,
    request_digest: str,
    usage_event_id: str | None,
    subagent_id: str | None,
    record_ref: RequestRecordRef | None = None,
    summary_only: bool = False,
    agent_type: str = "unknown",
    messages: list[Message] | None = None,
) -> None:
    """Hand one actual send to the installed recorder. Never raises."""
    recorder = _RECORDER
    if recorder is None:
        return
    try:
        usage = current_usage_context()
        if usage.turn_id is None or usage.team_id is None or usage.user_id is None or usage.workspace_id is None:
            return
        pending = _PENDING_CHANGES.get()
        changes = tuple(pending) if pending else ()
        if pending:
            pending.clear()
        trace = request_trace_call.get()
        trace_call_id = trace[2] if trace is not None and trace[:2] == (usage.turn_id, subagent_id) else None
        purpose = _PURPOSE.get()
        if summary_only:
            purpose, trace_call_id = "context_summary", None
        elif purpose is None:
            purpose = "decision" if trace_call_id else "narrative" if agent_type == "narrative" else "auxiliary"
        record_id = "lrq_" + uuid4().hex
        recorder(
            RequestRecordEntry(
                record_id=record_id,
                purpose=purpose,
                usage=usage,
                provider=provider,
                model=model,
                family=family,
                mode=mode,
                canonical_body=canonical_body,
                request_digest=request_digest,
                usage_event_id=usage_event_id,
                subagent_id=subagent_id,
                created_at=datetime.now(UTC),
                changes=changes,
                trace_call_id=trace_call_id,
                observations=_sources(messages),
            )
        )
        if record_ref is not None:
            record_ref.record_id = record_id
    except Exception:  # noqa: BLE001 — diagnostics must never break a model call.
        log.warning("llm_request_record.enqueue_failed provider=%s model=%s", provider, model, exc_info=True)
