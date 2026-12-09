"""A live-only event reaches the views subscribed when it is emitted, and nothing else.

It is not stored, takes no sequence number, and a view that subscribes later
(reconnect, reload) reads the stored events without it.
"""

from __future__ import annotations

import asyncio

import pytest
from bowhead_core.events import OrchestratorEvent, TurnEventBus

_TURN = "t_live_only"


def _event(event_type: str, *, live_only: bool = False) -> OrchestratorEvent:
    return OrchestratorEvent(event_type=event_type, turn_id=_TURN, payload={"card_id": _TURN}, live_only=live_only)  # type: ignore[arg-type]


async def _take(iterator: object, count: int) -> list[OrchestratorEvent]:
    return [await asyncio.wait_for(iterator.__anext__(), timeout=2) for _ in range(count)]  # type: ignore[attr-defined]


@pytest.mark.unit
@pytest.mark.asyncio
async def test_a_live_only_event_reaches_current_subscribers_without_storage_or_seq() -> None:
    stored: list[OrchestratorEvent] = []

    async def sink(event: OrchestratorEvent) -> bool:
        stored.append(event)
        return True

    bus = TurnEventBus(log_sink=sink, persist_before_live=True)
    early = bus.subscribe().__aiter__()
    await bus.emit(_event("narrative.delta"))
    first = await _take(early, 1)
    await bus.emit(_event("thinking.delta", live_only=True))
    await bus.emit(_event("narrative.delta"))
    late = bus.subscribe().__aiter__()

    rest = await _take(early, 2)
    assert [e.event_type for e in first + rest] == ["narrative.delta", "thinking.delta", "narrative.delta"]
    live = rest[0]
    assert live.seq == -1
    assert "seq" not in live.payload and "evt_seq" not in live.payload
    assert live.to_sse()["data"].count('"seq": 0') == 1
    # Stored events keep consecutive numbers around it.
    assert [e.seq for e in stored] == [1, 2]
    assert all(not e.live_only for e in stored)
    # A later subscriber reads only the stored events.
    assert [e.event_type for e in await _take(late, 2)] == ["narrative.delta", "narrative.delta"]


@pytest.mark.unit
@pytest.mark.asyncio
async def test_a_live_only_event_after_close_is_dropped() -> None:
    bus = TurnEventBus()
    await bus.emit(OrchestratorEvent(event_type="done", turn_id=_TURN, payload={}))

    assert await bus.emit(_event("thinking.delta", live_only=True)) is False
