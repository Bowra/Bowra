"""A model call's reasoning streams to the conversation as ``thinking.delta``.

The shared Lead/helper model loop combines reasoning chunks, closes the call's
reasoning at its first text or Tool-argument chunk (or at the end of the
stream) and drops the unsent reasoning of a restarted attempt.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

import pytest
from bowhead_core.events import OrchestratorEvent, TurnEventBus, model_trace_call
from bowhead_core.subagent import SubagentRunner
from bowhead_core.tool_registry import ToolRegistry

from bowhead_core import subagent as subagent_module
from bowhead_router import LLMChunk, LLMRequest, LLMResponse, Message, ToolCall

if TYPE_CHECKING:
    from collections.abc import AsyncIterator

_TURN = "t_think"


@dataclass
class _Router:
    chunks: list[LLMChunk]

    async def invoke(self, agent_type: str, req: LLMRequest, **kw: Any) -> LLMResponse:
        raise AssertionError("a streamed call must not fall back to invoke")

    async def stream(self, agent_type: str, req: LLMRequest, **kw: Any) -> AsyncIterator[LLMChunk]:
        for chunk in self.chunks:
            yield chunk


class _Bus(TurnEventBus):
    def __init__(self) -> None:
        super().__init__()
        self.emitted: list[OrchestratorEvent] = []

    async def emit(self, event: OrchestratorEvent) -> bool:
        self.emitted.append(event)
        return await super().emit(event)


async def _invoke(chunks: list[LLMChunk], *, profile: str, subagent_id: str) -> tuple[LLMResponse, list[OrchestratorEvent]]:
    bus = _Bus()
    runner = SubagentRunner(router=_Router(chunks), tool_registry=ToolRegistry())  # type: ignore[arg-type]

    async def on_restart() -> int:
        return 0

    token = model_trace_call.set((_TURN, "call-1"))
    try:
        response = await runner._stream_invoke(
            agent_type=profile,
            llm_req=LLMRequest(model="m", messages=[Message(role="user", content="x")]),
            stream_callback=None,
            stream_restart_callback=on_restart,
            timeout=10.0,
            bus=bus,
            turn_id=_TURN,
            subagent_id=subagent_id,
            profile_name=profile,
        )
    finally:
        model_trace_call.reset(token)
    return response, [event for event in bus.emitted if event.event_type == "thinking.delta"]


def _shape(event: OrchestratorEvent) -> tuple[str, bool, str | None]:
    return event.payload["delta"], event.payload.get("done") is True, event.parent_agent_id


@pytest.mark.unit
@pytest.mark.asyncio
async def test_lead_reasoning_is_combined_and_closed_at_the_first_text() -> None:
    response, events = await _invoke(
        [
            LLMChunk(thinking_delta="The user asks "),
            LLMChunk(thinking_delta="for sales."),
            LLMChunk(delta="Sales were 42."),
            LLMChunk(finish_reason="stop"),
        ],
        profile="lead",
        subagent_id="lead_root",
    )

    assert response.thinking == "The user asks for sales."
    assert [_shape(event) for event in events] == [("The user asks for sales.", True, None)]
    payload = events[0].payload
    assert payload["card_id"] == _TURN
    assert payload["trace_call_id"] == "call-1"
    assert isinstance(payload["elapsed_ms"], int) and payload["elapsed_ms"] >= 0


@pytest.mark.unit
@pytest.mark.asyncio
async def test_helper_reasoning_flushes_large_buffers_and_closes_at_tool_arguments() -> None:
    call = ToolCall(id="call_q", name="bi_query", arguments={"q": "x"})
    long_part = "x" * subagent_module._WRITING_FLUSH_CHARS
    _, events = await _invoke(
        [
            LLMChunk(thinking_delta=long_part),
            LLMChunk(thinking_delta="then query."),
            LLMChunk(tool_call_partial={"tool_name": "bi_query", "tool_call_id": "call_q", "partial_args_json": "{"}),
            LLMChunk(tool_call_delta=call),
            LLMChunk(finish_reason="tool_use"),
        ],
        profile="compute",
        subagent_id="sub_helper",
    )

    assert [_shape(event) for event in events] == [(long_part, False, "sub_helper"), ("then query.", True, "sub_helper")]


@pytest.mark.unit
@pytest.mark.asyncio
async def test_reasoning_is_sent_on_the_flush_interval(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(subagent_module, "_WRITING_FLUSH_SECONDS", 0.0)
    _, events = await _invoke(
        [LLMChunk(thinking_delta="a"), LLMChunk(thinking_delta="b"), LLMChunk(finish_reason="stop")],
        profile="lead",
        subagent_id="lead_root",
    )

    # Each chunk goes out on its own; the end of the stream closes the reasoning with nothing left to send.
    assert [_shape(event) for event in events] == [("a", False, None), ("b", False, None), ("", True, None)]


@pytest.mark.unit
@pytest.mark.asyncio
async def test_reasoning_that_resumes_after_text_appends_without_a_second_close() -> None:
    _, events = await _invoke(
        [
            LLMChunk(thinking_delta="first"),
            LLMChunk(delta="Text."),
            LLMChunk(thinking_delta="second"),
            LLMChunk(finish_reason="stop"),
        ],
        profile="lead",
        subagent_id="lead_root",
    )

    assert [_shape(event) for event in events] == [("first", True, None), ("second", False, None)]


@pytest.mark.unit
@pytest.mark.asyncio
async def test_a_restart_drops_the_unsent_reasoning_of_the_attempt() -> None:
    _, events = await _invoke(
        [
            LLMChunk(thinking_delta="old attempt"),
            LLMChunk(stream_restart=True),
            LLMChunk(thinking_delta="new attempt"),
            LLMChunk(delta="Answer."),
            LLMChunk(finish_reason="stop"),
        ],
        profile="lead",
        subagent_id="lead_root",
    )

    assert [_shape(event) for event in events] == [("new attempt", True, None)]


@pytest.mark.unit
@pytest.mark.asyncio
async def test_a_call_without_reasoning_sends_nothing() -> None:
    _, events = await _invoke([LLMChunk(delta="Answer."), LLMChunk(finish_reason="stop")], profile="lead", subagent_id="lead_root")

    assert events == []
