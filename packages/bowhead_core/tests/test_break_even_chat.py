"""Exercise native card selection, publication and failure at the chat entry point."""

import asyncio
import json
from dataclasses import replace
from pathlib import Path

import pytest
import respx
from bowhead_core.events import TurnEventBus
from bowhead_core.session_title import SYSTEM_PROMPT as TITLE_PROMPT
from bowhead_core.subagent import PROFILES
from test_ordinary_lead_question_http import call, response
from test_reference_http_start import enable_lead_writer, rows, settled
from test_reference_http_start import http_start as http_start
from test_reference_http_start import receiver_case as receiver_case
from test_reference_http_start import start_case as start_case

from bowhead_core import answer_cards

pytestmark = [
    pytest.mark.integration,
    pytest.mark.asyncio,
    pytest.mark.parametrize("start_case", ["team"], indirect=True),
    pytest.mark.parametrize("receiver_case", ["admission"], indirect=True),
]


@pytest.mark.parametrize(
    "mode", ["standalone", "interactive", "corrected", "mixed", "multiple", "receipt_failure", "payload_failure", "text_failure", "cancel"]
)
async def test_break_even_chat(http_start, monkeypatch, mode):
    case = http_start
    case.client.headers["Content-Type"] = "application/json"
    enable_lead_writer(case, monkeypatch)
    case.app.state.orchestrator.tool_registry.register(answer_cards.break_even_spec())
    case.app.state.orchestrator.tool_registry.register(answer_cards.interactive_answer_spec())
    interactive = mode in {"interactive", "corrected"}
    monkeypatch.setenv("FEATURE_INTERACTIVE_ANSWERS", "1" if interactive else "0")
    monkeypatch.setitem(
        PROFILES, "lead", replace(PROFILES["lead"], tool_whitelist=("subagent_spawn", answer_cards.TOOL, answer_cards.INTERACTIVE_TOOL))
    )
    if mode == "mixed":
        from bowhead_core.tool_registry import ToolSpec
        from bowhead_router.types import ToolSchema

        async def describe_costs(args, ctx):
            return {"explanation": "Variable costs change with volume."}

        case.app.state.orchestrator.tool_registry.register(
            ToolSpec(
                schema=ToolSchema(name="describe_costs", description="Explain variable costs", input_schema={"type": "object"}),
                handler=describe_costs,
            )
        )
        monkeypatch.setitem(PROFILES, "lead", replace(PROFILES["lead"], tool_whitelist=(*PROFILES["lead"].tool_whitelist, "describe_costs")))
    calls = []
    feedback = []
    titles = []
    refused = []
    recorded = asyncio.Event()
    release = asyncio.Event()
    emit = TurnEventBus.emit

    async def reject(bus, event):
        if event.persist_before_delivery and (
            (mode == "payload_failure" and event.event_type == "lead.final.payload")
            or (mode == "text_failure" and event.event_type == "final_answer")
            or (mode == "receipt_failure" and event.event_type == "tool_result" and event.payload["tool_name"] == answer_cards.TOOL)
        ):
            refused.append(event.event_type)
            return False
        accepted = await emit(bus, event)
        if mode == "cancel" and event.event_type == "tool_result" and event.payload["tool_name"] == answer_cards.TOOL:
            recorded.set()
            await release.wait()
        return accepted

    monkeypatch.setattr(TurnEventBus, "emit", reject)
    args = {"unit_price": "100", "unit_variable_cost": "60", "fixed_costs": "12000", "currency": "CNY"}

    question = "Give me an editable break-even calculator for price 100, unit cost 60 and fixed costs 12000 CNY."
    if interactive:
        question = "Let me vary 4 guests and 3 nights. Rent is 420 CNY per night and cleaning is 180 CNY once. What is each share?"
        args = json.loads((Path(__file__).parent / "fixtures/interactive-answer.json").read_text())["arguments"]

    def respond(request):
        body = json.loads(request.content)
        names = {tool["function"]["name"] for tool in body.get("tools", [])}
        if not names and TITLE_PROMPT in str(body["messages"][0].get("content")):
            titles.append(True)
            return response(body, {"role": "assistant", "content": "Break-even scenario"}, "stop")
        calls.append(names)
        if mode == "corrected" and len(calls) == 1:
            invalid = {**args, "metrics": [["total", "Total", "CNY", "rate * nights + clean"]]}
            return response(body, call("bad-expression", answer_cards.INTERACTIVE_TOOL, invalid), "tool_calls")
        if mode == "corrected" and len(calls) == 2:
            feedback.extend(m["content"] for m in body["messages"] if m.get("tool_call_id") == "bad-expression")
            return response(body, call("scenario", answer_cards.INTERACTIVE_TOOL, args), "tool_calls")
        if mode == "corrected" and len(calls) == 3:
            review = {
                "requirements": [{"requirement": "Editable rental split", "status": "fulfilled", "evidence_call_ids": ["scenario"]}],
                "issues": [
                    {
                        "call_id": "bad-expression",
                        "resolution": "covered",
                        "evidence_call_ids": ["scenario"],
                        "explanation": "The corrected expression supplies both requested amounts.",
                    }
                ],
            }
            return response(body, call("review", "review_delivery", {"payload": {"delivery_review": review}}), "tool_calls")
        if mode == "corrected":
            return response(body, {"role": "assistant", "content": "The initial total is 1440 CNY, or 360 CNY per guest."}, "stop")
        if answer_cards.TOOL in names and len(calls) == 1:
            message = call("scenario", answer_cards.INTERACTIVE_TOOL if mode == "interactive" else answer_cards.TOOL, args)
            if mode == "multiple":
                sibling = call("alternative", answer_cards.TOOL, {**args, "unit_price": "90"})["tool_calls"][0]
                sibling["index"] = 1
                message["tool_calls"].append(sibling)
            if mode == "mixed":
                sibling = call("costs", "describe_costs", {})["tool_calls"][0]
                sibling["index"] = 1
                message["tool_calls"].append(sibling)
            return response(body, message, "tool_calls")
        return response(body, {"role": "assistant", "content": "The requested scenarios are complete."}, "stop")

    with respx.mock(assert_all_called=False) as mock:
        mock.post(url__regex=r"https://api\..*").mock(side_effect=respond)
        accepted = await case.client.post(
            "/api/v1/chat/send",
            json={
                "workspace_id": case.fixture.scope.workspace_id,
                "message": question,
            },
        )
        assert accepted.status_code == 200, accepted.text
        turn_id = accepted.json()["turn_id"]
        if mode == "cancel":
            from bowhead_gateway.routes.turns import explicit_stop_request_id

            waiting = asyncio.create_task(settled(turn_id))
            await asyncio.wait_for(recorded.wait(), 10)
            scope = case.fixture.scope
            stop_id = explicit_stop_request_id(team_id=scope.team_id, user_id=scope.user_id, turn_id=turn_id, execution_generation=1)
            try:
                stopped = await case.client.post(
                    f"/api/v1/turns/{turn_id}/cancel",
                    json={
                        "source": "explicit_stop",
                        "expected_execution_generation": 1,
                        "cancel_request_id": str(stop_id),
                    },
                )
                assert stopped.status_code == 202, stopped.text
            finally:
                release.set()
            await waiting
        elif mode.endswith("failure"):
            with pytest.raises(RuntimeError, match="legacy_chat_durability_recovery_handoff"):
                await settled(turn_id)
        else:
            await settled(turn_id)

    events = [(row["event_type"], json.loads(row["payload_json"])) for row in rows(case, "turn_events") if row["turn_id"] == turn_id]
    assert (answer_cards.INTERACTIVE_TOOL in calls[0]) == interactive
    cards = [data["answer_card"] for kind, data in events if kind == "lead.final.payload" and "answer_card" in data]
    if mode.endswith("failure"):
        assert refused
        assert bool(cards) == (mode == "text_failure")
        assert not any(kind == "done" and data.get("status") == "completed" for kind, data in events)
    elif mode == "cancel":
        assert not cards
        assert not any(kind == "done" and data.get("status") == "completed" for kind, data in events)
        assert next(row for row in rows(case, "turns") if row["id"] == turn_id)["status"] == "cancelled"
    elif interactive:
        if mode == "corrected":
            assert len(feedback) == 1 and "metrics[0].formula" in str(feedback) and "mul(a,b)" in str(feedback)
            assert any(data.get("call_id") == "review" and data.get("ok") for kind, data in events if kind == "tool_result")
        assert len(calls) == (4 if mode == "corrected" else 1)
        assert len(cards) == 1
        surface = cards[0]["message"]["createSurface"]
        assert surface["surfaceId"] == f"{turn_id}-g1"
        assert surface["dataModel"]["state"]["results"] == {"total": "1440", "each": "360"}
        receipt = next(data for kind, data in events if kind == "tool_result" and data.get("call_id") == "scenario")
        assert receipt["result_meta"]["answer_card"] == {**cards[0], "ignored_fields": []}
        types = [kind for kind, _ in events]
        assert types.index("tool_result") < types.index("lead.final.payload") < types.index("final_answer") < types.index("done")
        assert "360" in next(data["text"] for kind, data in events if kind == "final_answer")
    elif mode in {"standalone", "mixed"}:
        assert cards == [{"kind": "break_even", "version": 1, "initial": args}], (calls, [kind for kind, _ in events])
        receipt = next(data for kind, data in events if kind == "tool_result" and data.get("call_id") == "scenario")
        assert receipt["result_meta"]["answer_card"] == {**cards[0], "ignored_fields": []}
        types = [kind for kind, _ in events]
        assert types.index("tool_result") < types.index("lead.final.payload") < types.index("final_answer") < types.index("done")
        text = next(data["text"] for kind, data in events if kind == "final_answer")
        if mode == "standalone":
            assert "300" in text
            assert len(calls) == 1
        else:
            assert "scenarios are complete" in text
            assert len(calls) >= 2
        assert len(titles) <= 1
    else:
        assert not cards
        assert any(kind == "done" and data.get("status") == "completed" for kind, data in events)
        assert len(calls) >= 2
