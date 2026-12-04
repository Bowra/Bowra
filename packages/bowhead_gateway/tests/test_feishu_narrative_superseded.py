"""Verify how Feishu's current progress block responds to narrative restart and supersession."""

from __future__ import annotations

import json

import pytest
from bowhead_gateway.feishu import renderer

pytestmark = pytest.mark.unit

QUESTION = "改色没有成功。您回复「重画」，我就按方案1执行。"
REPLY = "绿色柱状图已经画好，并已放到画布上。"


def _stream(state: renderer.FeishuTurnCardState) -> None:
    for event_type, payload in [
        ("narrative.delta", {"delta": QUESTION}),
        ("step_started", {"step_id": "s1", "tool_name": "subagent_spawn", "header_zh": "派出智能体"}),
        ("step_done", {"step_id": "s1", "state": "success", "output_preview": "Dispatched compute"}),
        ("narrative.delta", {"delta": REPLY}),
    ]:
        renderer.apply_event_to_state(state, event_type, payload)


def test_progress_narrative_starts_after_the_latest_step() -> None:
    state = renderer.FeishuTurnCardState(status="running", locale="zh-CN")
    _stream(state)
    assert renderer.answer_progress(state) == REPLY
    assert state.narrative_stream == QUESTION + REPLY, "Restart withdrawals keep counting raw code points"
    renderer.apply_event_to_state(state, "llm.stream_restarted", {"discarded_narrative_chars": len(REPLY)})
    assert QUESTION not in renderer.answer_progress(state)
    renderer.apply_event_to_state(state, "narrative.delta", {"delta": "新的进度说明。"})
    assert renderer.answer_progress(state) == "新的进度说明。"


@pytest.mark.parametrize(
    ("event_type", "payload"),
    [
        ("done", {"turn_id": "t_1", "status": "completed", "narrative_superseded": True}),
        ("turn_started", {"turn_id": "t_1", "clarification_id": "clr_1", "narrative_superseded": True}),
    ],
)
def test_superseded_narrative_leaves_the_status_card(event_type: str, payload: dict) -> None:
    state = renderer.FeishuTurnCardState(status="running", locale="zh-CN")
    _stream(state)
    assert renderer.apply_event_to_state(state, event_type, payload) is True
    dumped = json.dumps(renderer.turn_status_card(state), ensure_ascii=False)
    assert QUESTION not in dumped and REPLY not in dumped
    assert "派出智能体" not in dumped
    renderer.apply_event_to_state(state, "narrative.delta", {"delta": "继续核对结果。"})
    assert renderer.answer_progress(state) == "继续核对结果。"


def test_done_without_the_marker_keeps_the_narrative() -> None:
    state = renderer.FeishuTurnCardState(status="running", locale="zh-CN")
    _stream(state)
    assert renderer.apply_event_to_state(state, "done", {"turn_id": "t_1", "status": "completed"}) is False
    assert renderer.answer_progress(state) == REPLY
