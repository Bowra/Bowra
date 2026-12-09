"""A model call's reasoning streams to the conversation as ``thinking.delta``.

The shared Lead/helper model loop combines reasoning chunks and sends them to
open views only. Lead stores an opening record and, when the reasoning closes
(first text or Tool-argument chunk, end of the stream, or an early stop), one
record with the whole text; a helper's reasoning is never stored.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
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
    then_raise: BaseException | None = None
    then_hang: bool = False
    hanging: asyncio.Event = field(default_factory=asyncio.Event)

    async def invoke(self, agent_type: str, req: LLMRequest, **kw: Any) -> LLMResponse:
        raise AssertionError("a streamed call must not fall back to invoke")

    async def stream(self, agent_type: str, req: LLMRequest, **kw: Any) -> AsyncIterator[LLMChunk]:
        for chunk in self.chunks:
            yield chunk
        if self.then_raise is not None:
            raise self.then_raise
        if self.then_hang:
            self.hanging.set()
            await asyncio.Event().wait()


class _Bus(TurnEventBus):
    """The legacy chat bus: every stored event is written before it goes live."""

    def __init__(self) -> None:
        self.stored: list[OrchestratorEvent] = []

        async def sink(event: OrchestratorEvent) -> bool:
            self.stored.append(event)
            return True

        super().__init__(log_sink=sink, persist_before_live=True)
        self.emitted: list[OrchestratorEvent] = []

    async def emit(self, event: OrchestratorEvent) -> bool:
        self.emitted.append(event)
        return await super().emit(event)

    def thinking(self, events: list[OrchestratorEvent]) -> list[tuple[str, str, bool, str | None, bool]]:
        return [_shape(event) for event in events if event.event_type == "thinking.delta"]


async def _invoke(router: _Router, *, profile: str, subagent_id: str, bus: _Bus) -> LLMResponse:
    runner = SubagentRunner(router=router, tool_registry=ToolRegistry())  # type: ignore[arg-type]

    async def on_restart() -> int:
        return 0

    token = model_trace_call.set((_TURN, "call-1"))
    try:
        return await runner._stream_invoke(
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


def _shape(event: OrchestratorEvent) -> tuple[str, str, bool, str | None, bool]:
    """(record kind, its text, done, helper scope, live only)."""
    payload = event.payload
    if payload.get("open") is True:
        kind, value = "open", ""
    elif "text" in payload:
        kind, value = "text", payload["text"]
    else:
        kind, value = "delta", payload["delta"]
    return kind, value, payload.get("done") is True, event.parent_agent_id, event.live_only


@pytest.mark.unit
@pytest.mark.asyncio
async def test_lead_stores_an_opening_record_and_the_whole_text_at_the_first_text() -> None:
    bus = _Bus()
    response = await _invoke(
        _Router(
            [
                LLMChunk(thinking_delta="The user asks "),
                LLMChunk(thinking_delta="for sales."),
                LLMChunk(delta="Sales were 42."),
                LLMChunk(finish_reason="stop"),
            ]
        ),
        profile="lead",
        subagent_id="lead_root",
        bus=bus,
    )

    assert response.thinking == "The user asks for sales."
    expected = [("open", "", False, None, False), ("text", "The user asks for sales.", True, None, False)]
    assert bus.thinking(bus.emitted) == expected
    assert bus.thinking(bus.stored) == expected
    closing = [event for event in bus.stored if event.event_type == "thinking.delta"][-1].payload
    assert closing["card_id"] == _TURN
    assert closing["trace_call_id"] == "call-1"
    assert isinstance(closing["elapsed_ms"], int) and closing["elapsed_ms"] >= 0


@pytest.mark.unit
@pytest.mark.asyncio
async def test_helper_reasoning_streams_live_only_and_closes_at_tool_arguments() -> None:
    bus = _Bus()
    call = ToolCall(id="call_q", name="bi_query", arguments={"q": "x"})
    long_part = "x" * subagent_module._WRITING_FLUSH_CHARS
    await _invoke(
        _Router(
            [
                LLMChunk(thinking_delta=long_part),
                LLMChunk(thinking_delta="then query."),
                LLMChunk(tool_call_partial={"tool_name": "bi_query", "tool_call_id": "call_q", "partial_args_json": "{"}),
                LLMChunk(tool_call_delta=call),
                LLMChunk(finish_reason="tool_use"),
            ]
        ),
        profile="compute",
        subagent_id="sub_helper",
        bus=bus,
    )

    assert bus.thinking(bus.emitted) == [
        ("delta", long_part, False, "sub_helper", True),
        ("delta", "then query.", True, "sub_helper", True),
    ]
    assert bus.thinking(bus.stored) == []


@pytest.mark.unit
@pytest.mark.asyncio
async def test_lead_chunks_go_live_on_the_flush_interval_and_only_the_whole_text_is_stored(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(subagent_module, "_WRITING_FLUSH_SECONDS", 0.0)
    bus = _Bus()
    await _invoke(
        _Router([LLMChunk(thinking_delta="a"), LLMChunk(thinking_delta="b"), LLMChunk(finish_reason="stop")]),
        profile="lead",
        subagent_id="lead_root",
        bus=bus,
    )

    assert bus.thinking(bus.emitted) == [
        ("open", "", False, None, False),
        ("delta", "a", False, None, True),
        ("delta", "b", False, None, True),
        ("text", "ab", True, None, False),
    ]
    assert bus.thinking(bus.stored) == [("open", "", False, None, False), ("text", "ab", True, None, False)]


@pytest.mark.unit
@pytest.mark.asyncio
async def test_reasoning_that_resumes_after_text_stores_the_whole_text_again_with_the_first_time() -> None:
    bus = _Bus()
    await _invoke(
        _Router(
            [
                LLMChunk(thinking_delta="first"),
                LLMChunk(delta="Text."),
                LLMChunk(thinking_delta="second"),
                LLMChunk(finish_reason="stop"),
            ]
        ),
        profile="lead",
        subagent_id="lead_root",
        bus=bus,
    )

    assert bus.thinking(bus.stored) == [
        ("open", "", False, None, False),
        ("text", "first", True, None, False),
        ("text", "firstsecond", True, None, False),
    ]
    closings = [event.payload for event in bus.stored if event.payload.get("done") is True]
    assert closings[0]["elapsed_ms"] == closings[1]["elapsed_ms"]


@pytest.mark.unit
@pytest.mark.asyncio
async def test_a_restart_opens_the_call_again_and_stores_only_the_new_attempt_text() -> None:
    bus = _Bus()
    await _invoke(
        _Router(
            [
                LLMChunk(thinking_delta="old attempt"),
                LLMChunk(stream_restart=True),
                LLMChunk(thinking_delta="new attempt"),
                LLMChunk(delta="Answer."),
                LLMChunk(finish_reason="stop"),
            ]
        ),
        profile="lead",
        subagent_id="lead_root",
        bus=bus,
    )

    assert bus.thinking(bus.stored) == [
        ("open", "", False, None, False),
        ("open", "", False, None, False),
        ("text", "new attempt", True, None, False),
    ]


@pytest.mark.unit
@pytest.mark.asyncio
async def test_a_failed_call_stores_the_reasoning_it_showed() -> None:
    bus = _Bus()
    with pytest.raises(RuntimeError, match="provider dropped"):
        await _invoke(
            _Router([LLMChunk(thinking_delta="half a thought")], then_raise=RuntimeError("provider dropped")),
            profile="lead",
            subagent_id="lead_root",
            bus=bus,
        )

    assert bus.thinking(bus.stored) == [("open", "", False, None, False), ("text", "half a thought", True, None, False)]


@pytest.mark.unit
@pytest.mark.asyncio
async def test_a_stopped_call_stores_the_reasoning_it_showed() -> None:
    bus = _Bus()
    router = _Router([LLMChunk(thinking_delta="still thinking")], then_hang=True)
    task = asyncio.create_task(_invoke(router, profile="lead", subagent_id="lead_root", bus=bus))
    await asyncio.wait_for(router.hanging.wait(), timeout=5)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task

    assert bus.thinking(bus.stored) == [("open", "", False, None, False), ("text", "still thinking", True, None, False)]


@pytest.mark.unit
@pytest.mark.asyncio
async def test_a_call_without_reasoning_sends_nothing() -> None:
    bus = _Bus()
    await _invoke(_Router([LLMChunk(delta="Answer."), LLMChunk(finish_reason="stop")]), profile="lead", subagent_id="lead_root", bus=bus)

    assert bus.thinking(bus.emitted) == []
