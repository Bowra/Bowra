"""A Chat Turn reads two Datarc workspaces through per-call `workspace`, end to end over HTTP.

Live, persisted and replayed events name the same workspace per read, and the Chat's
selected workspace and saved preference stay unchanged.
"""

import json
from dataclasses import replace

import anyio
import pytest
import respx
from bowhead_core.datarc_selection import DatarcPreferenceScope
from bowhead_core.subagent import PROFILES, SubagentProfile
from test_datarc_picker_http import _prepare_source
from test_ordinary_lead_question_http import call, response
from test_reference_http_start import enable_lead_writer, rows, settled
from test_reference_http_start import http_start as http_start
from test_reference_http_start import receiver_case as receiver_case
from test_reference_http_start import start_case as start_case

from bowhead_core import events

pytestmark = [
    pytest.mark.integration,
    pytest.mark.asyncio,
    pytest.mark.parametrize("start_case", ["team"], indirect=True),
    pytest.mark.parametrize("receiver_case", ["admission"], indirect=True),
]


def _bi_query_results(items):
    return [item for item in items if item.get("tool_name") == "bi_query" and "data_source" in json.dumps(item)]


async def test_helper_reads_another_workspace_without_changing_the_selection(http_start, monkeypatch):
    case, scope = http_start, http_start.fixture.scope
    case.client.headers["Content-Type"] = "application/json"
    enable_lead_writer(case, monkeypatch)
    monkeypatch.setitem(PROFILES, "lead", replace(PROFILES["lead"], max_iterations=3))
    monkeypatch.setitem(
        PROFILES,
        "compute",
        SubagentProfile(
            name="compute",
            llm_agent_type="compute",
            max_iterations=5,
            tool_whitelist=("bi_schema", "bi_query", "subagent_return"),
            system_prompt="Compare sales across two sources.",
        ),
    )
    source = await _prepare_source(case, monkeypatch)
    preference = DatarcPreferenceScope(scope.team_id, source.connection.id)
    await source.memory.commit_datarc_workspace(scope.user_id, preference, context_id="1", context_name="Source A", remember=True, session_id=None)
    live_events = []
    original_emit = events.TurnEventBus.emit

    async def observe_emit(bus, event):
        live_events.append(event)
        return await original_emit(bus, event)

    monkeypatch.setattr(events.TurnEventBus, "emit", observe_emit)
    lead_calls, helper_calls = [], []

    def respond(request):
        body = json.loads(request.content)
        names = {tool["function"]["name"] for tool in body.get("tools", [])}
        if "subagent_spawn" in names:
            lead_calls.append(body)
            if len(lead_calls) == 1:
                return response(
                    body,
                    call(
                        "delegate",
                        "subagent_spawn",
                        {"profile": "compute", "required_source_urls": [], "task": "Compare Source A and Source B sales."},
                    ),
                    "tool_calls",
                )
            return response(body, {"role": "assistant", "content": "Source A and Source B both sold 1288."}, "stop")
        if "bi_query" in names:
            helper_calls.append(body)
            if len(helper_calls) == 1:
                return response(body, call("read-b", "bi_query", {"queries": ["2025-09 Sales"], "workspace": "Source B"}), "tool_calls")
            if len(helper_calls) == 2:
                other = json.loads(next(m["content"] for m in body["messages"] if m.get("tool_call_id") == "read-b"))
                assert other["data_source"] == {"tool": "datarc", "context_id": "2", "context_name": "Source B"}
                return response(body, call("read-a", "bi_query", {"queries": ["2025-09 Sales by store"]}), "tool_calls")
            selected = json.loads(next(m["content"] for m in body["messages"] if m.get("tool_call_id") == "read-a"))
            assert selected["data_source"] == {"tool": "datarc", "context_id": "1", "context_name": "Source A"}
            return response(
                body,
                call("returned", "subagent_return", {"payload": {"delivery_surface": "chat", "exec_summary": "Both sources sold 1288."}}),
                "tool_calls",
            )
        return response(body, {"role": "assistant", "content": "Sales"}, "stop")

    with respx.mock(assert_all_called=False) as mock:
        mock.post(url__regex=r"https://api\..*").mock(side_effect=respond)
        accepted = await case.client.post(
            "/api/v1/chat/send", json={"workspace_id": scope.workspace_id, "message": "Compare sales in Source A and Source B."}
        )
        assert accepted.status_code == 200, accepted.text
        turn_id = accepted.json()["turn_id"]
        await settled(turn_id)
        with anyio.fail_after(5):
            replay = await case.client.get(accepted.json()["stream_url"])
    assert replay.status_code == 200

    turn = next(row for row in rows(case, "turns") if row["id"] == turn_id)
    assert turn["status"] == "completed", turn["error"]
    # Each workspace was read once, with its own member (the fake client asserts the pairing).
    assert [read for read in source.source_reads if read[0] == "query"] == [("query", "2"), ("query", "1")]
    saved = [json.loads(row["payload_json"]) for row in rows(case, "turn_events") if row["turn_id"] == turn_id and row["event_type"] == "tool_result"]
    live = [event.payload for event in live_events if event.event_type == "tool_result"]
    replayed = [json.loads(line[6:]) for line in replay.text.splitlines() if line.startswith("data: ")]
    saved_reads = _bi_query_results(saved)
    assert len(saved_reads) == 2
    assert ['"context_id": "2"' in json.dumps(item) for item in saved_reads] == [True, False]
    assert _bi_query_results(live) == saved_reads
    assert [item for item in _bi_query_results(replayed) if item in saved_reads] == saved_reads
    # The step row names the other workspace; the selected-workspace read has no prefix.
    labels = [
        json.loads(row["payload_json"]).get("input_preview")
        for row in rows(case, "turn_events")
        if row["turn_id"] == turn_id and row["event_type"] == "step_started" and "bi_query" in row["payload_json"]
    ]
    assert "Source B · 2025-09 Sales" in labels and "2025-09 Sales by store" in labels
    # The Chat's selection and saved preference are unchanged.
    assert (await source.memory.get_datarc_workspace(scope.user_id, preference))["id"] == "1"
    session_choice = await source.memory.get_datarc_workspace(scope.user_id, preference, session_id=turn["session_id"])
    assert session_choice is None or session_choice["id"] == "1"
