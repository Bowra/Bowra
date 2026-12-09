"""Viewer projection keeps narrative deltas that a Lead stream restart counts on."""

from __future__ import annotations

import pytest
from bowhead_gateway.source_access_projection import _project_legacy_chat_failures


def _project(events: list[tuple[str, dict]]) -> list[dict]:
    return _project_legacy_chat_failures(events, [dict(payload) for _, payload in events])


@pytest.mark.unit
def test_legacy_inline_reasoning_is_still_removed_without_restarts() -> None:
    events = [("narrative.delta", {"delta": "<think>private"}), ("narrative.delta", {"delta": "</think>Answer"})]
    assert [payload["delta"] for payload in _project(events)] == ["", "Answer"]


@pytest.mark.unit
def test_deltas_counted_by_a_lead_restart_reach_the_viewer_unchanged() -> None:
    events = [
        ("narrative.delta", {"delta": "<think>x</think>Partial"}),
        ("llm.retry_scheduled", {"retry": 1}),
        ("llm.stream_restarted", {"subagent_id": "lead_root", "discarded_narrative_chars": 23, "discarded_step_ids": []}),
        ("narrative.delta", {"delta": "Answer"}),
    ]
    projected = _project(events)
    assert projected == [payload for _, payload in events]


@pytest.mark.unit
def test_an_unopened_closing_tag_and_the_reasoning_tail_are_removed_per_call() -> None:
    events = [
        ("narrative.delta", {"delta": "\nThis looks correct.\n</think>\n\n答案", "trace_call_id": "call_a"}),
        ("llm.call_timing", {"trace_call_id": "call_a", "thinking_chars": 9271}),
        ("narrative.delta", {"delta": "说明</think>示例", "trace_call_id": "call_b"}),
        ("llm.call_timing", {"trace_call_id": "call_b", "thinking_chars": 0}),
        ("partial_answer", {"delta": "\n</think>\n\n", "trace_call_id": "call_c", "parent_agent_id": "sub_1"}),
    ]
    assert [payload.get("delta") for payload in _project(events)] == ["答案", None, "说明</think>示例", None, ""]


@pytest.mark.unit
def test_helper_text_counted_by_a_restart_reaches_the_viewer_unchanged() -> None:
    events = [
        ("partial_answer", {"delta": "\n</think>\n\nPartial", "trace_call_id": "call_c", "parent_agent_id": "sub_1"}),
        ("llm.stream_restarted", {"subagent_id": "sub_1", "discarded_partial_answer_chars": 18, "discarded_narrative_chars": 0}),
        ("partial_answer", {"delta": "Answer", "trace_call_id": "call_c", "parent_agent_id": "sub_1"}),
    ]
    assert _project(events) == [payload for _, payload in events]
