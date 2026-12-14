"""Content-free links between model proposals and Tool events. Never used for dispatch."""

from __future__ import annotations

import hashlib
import logging
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal

log = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class ToolActionTrace:
    turn_id: str
    action_id: str
    origin: Literal["model", "model_text", "coordination", "server"]
    trace_call_id: str | None = None
    proposal_index: int | None = None
    selected_request_id: str | None = None

    def event_fields(self) -> dict[str, object]:
        fields: dict[str, object] = {"action_id": self.action_id, "action_origin": self.origin}
        if self.trace_call_id is not None:
            fields.update(trace_call_id=self.trace_call_id, proposal_index=self.proposal_index)
        if self.origin == "coordination" and self.selected_request_id is not None:
            # Coordination has no ordinary llm.call_timing event.
            fields["selected_request_id"] = self.selected_request_id
        return fields


def tool_action_trace(
    turn_id: str,
    subagent_id: str,
    call_id: str,
    index: int,
    *,
    trace_call_id: str | None = None,
    selected_request_id: str | None = None,
    origin: Literal["model", "model_text", "coordination", "server"] = "server",
) -> ToolActionTrace | None:
    """Use the unfiltered proposal position even when providers repeat a Tool ID."""
    try:
        if origin == "server":
            # A forced continuation already has a server-assigned Tool identity.
            key = f"{turn_id}\0{subagent_id}\0{call_id}\0{index}"
            return ToolActionTrace(turn_id, hashlib.sha256(key.encode()).hexdigest()[:32], origin)
        if trace_call_id is None:
            return None
        return ToolActionTrace(turn_id, f"{trace_call_id}.{index}", origin, trace_call_id, index, selected_request_id)
    except Exception:
        log.warning("tool_action_trace.identity_unavailable")
        return None


@dataclass(frozen=True, slots=True)
class ToolActionStop:
    """A proposal stopped before dispatch. There may be no corresponding step event."""

    trace: ToolActionTrace
    outcome: Literal["denied", "intercepted", "approval_pending"]


_stop_recorder: Callable[[ToolActionStop], None] | None = None


def set_tool_stop_recorder(recorder: Callable[[ToolActionStop], None] | None) -> None:
    global _stop_recorder
    _stop_recorder = recorder


def record_tool_stop(trace: ToolActionTrace | None, *, intercepted: bool = False, admission_result: object = None) -> None:
    """Only enqueue against an exact private request. Never emit a synthetic execution event."""
    try:
        if _stop_recorder is None or trace is None or not trace.selected_request_id:
            return
        pending = isinstance(admission_result, dict) and admission_result.get("status") == "approval_pending"
        _stop_recorder(ToolActionStop(trace, "approval_pending" if pending else "intercepted" if intercepted else "denied"))
    except Exception:
        log.warning("tool_action_trace.stop_unavailable")
