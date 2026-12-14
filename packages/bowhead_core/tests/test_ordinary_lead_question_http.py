"""Ordinary HTTP helper/question continuation without a document-only Tool set."""

import asyncio
import json
from dataclasses import replace

import anyio
import httpx2
import pytest
import respx
from bowhead_core.agents.clarification_tool import register_clarification_tool
from bowhead_core.artifact_store import ArtifactStore, LocalBackend
from bowhead_core.subagent import PROFILES
from bowhead_core.tool_registry import ToolSpec
from bowhead_gateway.routes import clarifications
from bowhead_router.types import ToolSchema
from cryptography.fernet import Fernet
from test_reference_http_start import enable_lead_writer, rows, settled
from test_reference_http_start import http_start as http_start
from test_reference_http_start import receiver_case as receiver_case
from test_reference_http_start import start_case as start_case

from bowhead_core import events
from bowhead_router import AgentBinding

pytestmark = [
    pytest.mark.integration,
    pytest.mark.asyncio,
    pytest.mark.parametrize("start_case", ["team"], indirect=True),
    pytest.mark.parametrize("receiver_case", ["admission"], indirect=True),
]


def response(body, message, finish):
    usage = {"prompt_tokens": 17, "completion_tokens": 9}
    if not body.get("stream"):
        return httpx2.Response(200, json={"choices": [{"message": message, "finish_reason": finish}], "usage": usage})
    chunks = [{"choices": [{"delta": message, "finish_reason": None}]}, {"choices": [{"delta": {}, "finish_reason": finish}], "usage": usage}]
    return httpx2.Response(
        200,
        text="".join("data: " + json.dumps(chunk) + "\n\n" for chunk in chunks) + "data: [DONE]\n\n",
        headers={"content-type": "text/event-stream"},
    )


def review_round(body):
    """Lead's scope review after a successful delegation returns its closing answer once (1bab80070)."""
    messages = body.get("messages") or []
    return (
        len(messages) > 1
        and messages[-2].get("role") == "assistant"
        and not messages[-2].get("tool_calls")
        and "delivery_review" in json.dumps(messages[-1].get("content"))
    )


def assert_restarted(case, turn_id, card_id):
    """A refused exact checkpoint restarts Lead with the answer; the card is used once."""
    turn = next(row for row in rows(case, "turns") if row["id"] == turn_id)
    assert turn["status"] == "completed", turn["error"]
    card = next(row for row in rows(case, "clarification_requests") if row["request_id"] == card_id)
    assert card["injected_at"] is not None and card["continuation_generation"] == 2


def call(call_id, name, arguments):
    return {
        "role": "assistant",
        "content": "",
        "tool_calls": [{"index": 0, "id": call_id, "type": "function", "function": {"name": name, "arguments": json.dumps(arguments)}}],
    }


@pytest.mark.parametrize(
    "mode",
    [
        "custom",
        "candidate",
        "multi",
        "partial",
        "skip",
        "lost_key",
        "restart",
        "reused_call",
        "second_question",
        "legacy_window_guard",
        "legacy_context_overflow",
        "mixed_prefix",
        "external_prefix",
        "capture_size",
        "question_batch",
        "question_batch_serial",
        "race",
        "streamed",
        "repair",
        "hard_reject",
        "narrative",
        "no_tools",
        "unclassified_return",
        "capture_internal",
        "receipt_mismatch",
        "worker_lost",
        "changed_return",
        "reused_child",
        "reused_rejection",
        "protocol_repair",
        "self_closing_protocol_repair",
        "answer_card",
        "legacy_card_entry",
    ],
)
async def test_original_answer_continues_non_document_tools_without_replaying_helper(http_start, monkeypatch, caplog, mode):
    case = http_start
    live_events = []
    original_emit = events.TurnEventBus.emit

    async def observe_emit(bus, event):
        live_events.append(event)
        return await original_emit(bus, event)

    monkeypatch.setattr(events.TurnEventBus, "emit", observe_emit)
    own_tool = "skill_list"
    external_runs = []
    if mode == "external_prefix":
        # A write with an external effect: the resume continues from its
        # retained result and must not execute it a second time.
        own_tool, mode = "ticket_create", "mixed_prefix"

        async def create_ticket(args, ctx):
            external_runs.append(args)
            return {"ticket_id": "T-1"}

        schema = ToolSchema(name=own_tool, description="Create a ticket.", input_schema={"type": "object", "properties": {}})
        case.app.state.orchestrator.tool_registry.register(ToolSpec(schema=schema, handler=create_ticket))
    if mode == "question_batch_serial":
        monkeypatch.setenv("BOWHEAD_CHI_PARALLEL_EXEC", "0")
        mode = "question_batch"
    if mode == "capture_size":
        from bowhead_core.ordinary_lead_checkpoint import OrdinaryLeadCheckpoint

        monkeypatch.setattr(OrdinaryLeadCheckpoint, "payload_limit", property(lambda self: 512))
        caplog.set_level("INFO", logger="bowhead_core.ordinary_lead_runtime")
    protocol_repair = mode in {"protocol_repair", "self_closing_protocol_repair"}
    if mode == "capture_internal":
        from bowhead_core import ordinary_lead_runtime

        async def fail_capture(**kwargs):
            raise RuntimeError("Internal capture implementation failed: password=raw-secret")

        monkeypatch.setattr(ordinary_lead_runtime, "capture_ordinary_lead_loop", fail_capture)
    if mode == "receipt_mismatch":
        from bowhead_core.documents import upload_confirmation

        from bowhead_core import ordinary_lead_runtime

        async def mismatched_receipt(**kwargs):
            # Sealing an attached file whose upload receipt no longer names it.
            upload_confirmation._confirmed_digest({"phase": "rejected"}, None, user_id="", workspace_id="")

        monkeypatch.setattr(ordinary_lead_runtime, "capture_ordinary_lead_loop", mismatched_receipt)
    if mode == "worker_lost":
        from bowhead_core.ordinary_lead_continuation import OrdinaryWorkerUnavailable

        from bowhead_core import ordinary_lead_runtime

        async def lose_worker(**kwargs):
            # Cancellation or a moved lease still stops the live loop.
            capture_buses.append(kwargs["bus"])
            raise OrdinaryWorkerUnavailable()

        monkeypatch.setattr(ordinary_lead_runtime, "capture_ordinary_lead_loop", lose_worker)
    case.client.headers["Content-Type"] = "application/json"
    enable_lead_writer(case, monkeypatch)
    monkeypatch.setenv("BOWHEAD_WS_MEMBERSHIP_ENFORCE", "1")
    monkeypatch.setenv("BOWHEAD_PAYLOAD_SOFT_GATE", "1")
    if mode == "streamed":
        monkeypatch.setenv("BOWHEAD_LEAD_CANVAS_AUTOCHOP", "1")
    repair = mode in {"repair", "hard_reject", "narrative", "unclassified_return", "changed_return", "reused_child", "reused_rejection"}
    rejection_count = 5 if mode == "narrative" else 1
    # A helper prefix this run cannot prove is refused as an optional question:
    # the live Lead keeps its results and completes without a card.
    capture_fallback = mode in {"unclassified_return", "changed_return", "reused_child", "receipt_mismatch"}
    capture_buses = []
    if capture_fallback:
        caplog.set_level("INFO", logger="bowhead_core.subagent")
    if mode in {"unclassified_return", "changed_return"}:
        from bowhead_core import ordinary_lead_runtime

        record_rejection = ordinary_lead_runtime.note_ordinary_return_rejection

        def incomplete_evidence(ctx, result):
            if mode == "unclassified_return":
                return result
            record_rejection(ctx, result)
            # Only the observed bytes change; a native refusal keeps its type, as the real helper does.
            return type(result)({**result, "error": "A changed result cannot reuse the original rejection evidence."})

        monkeypatch.setattr(ordinary_lead_runtime, "note_ordinary_return_rejection", incomplete_evidence)
    lead_tools = ("subagent_spawn", "clarification_ask", "skill_list", own_tool)
    orchestrator = case.app.state.orchestrator
    if mode in {"answer_card", "legacy_card_entry"}:
        from bowhead_core.answer_cards import INTERACTIVE_TOOL, TOOL, break_even_spec, interactive_answer_spec

        # A plain first send offers the answer-card Tool; the resumed generation must offer the same Tools.
        if not orchestrator.tool_registry.has(TOOL):
            orchestrator.tool_registry.register(break_even_spec())
        monkeypatch.setenv("FEATURE_INTERACTIVE_ANSWERS", "1" if mode == "answer_card" else "0")
        if not orchestrator.tool_registry.has(INTERACTIVE_TOOL):
            orchestrator.tool_registry.register(interactive_answer_spec())
        lead_tools = (*lead_tools, TOOL, INTERACTIVE_TOOL)
    if mode == "legacy_card_entry":
        from bowhead_core import ordinary_lead_runtime

        original_capture = ordinary_lead_runtime.capture_ordinary_lead_loop

        async def capture_without_card_entry(**kwargs):
            # A card saved before the paused generation's answer-card eligibility was retained.
            captured = await original_capture(**kwargs)
            return captured.model_copy(update={"answer_card_entry": None})

        monkeypatch.setattr(ordinary_lead_runtime, "capture_ordinary_lead_loop", capture_without_card_entry)
    monkeypatch.setitem(PROFILES, "lead", replace(PROFILES["lead"], tool_whitelist=lead_tools))
    context_reductions = []
    overflow_raised = False
    if mode in {"legacy_window_guard", "legacy_context_overflow"}:
        from bowhead_router.errors import LLMTargetFailure, ProviderFailureKind, StreamingTargetsExhaustedError

        from bowhead_core import context_assembly

        # Readers without rendered preflight retain their accepted legacy path.
        # Native semantic compaction has its own rendered-request regressions.
        monkeypatch.setattr(orchestrator.router, "supports_context_maintenance", lambda *args, **kwargs: False)
        original_guard = context_assembly.guard_window
        original_stream = orchestrator.router.stream
        monkeypatch.setattr(orchestrator.router, "context_window_for", lambda *args, **kwargs: 1_000_000)

        def reduce_resumed_context(messages, **kwargs):
            answered = any(message.role == "tool" and message.tool_call_id == "question-native" for message in messages)
            if answered and not context_reductions and (mode == "legacy_window_guard" or overflow_raised):
                cleared = original_guard(messages, budget_tokens=1, extra_tokens=0, estimate=len, hysteresis=1.0)
                assert cleared > 0
                context_reductions.append(cleared)
                return cleared
            return original_guard(messages, **kwargs)

        async def stream_with_overflow(agent_type, request, **kwargs):
            nonlocal overflow_raised
            if (
                mode == "legacy_context_overflow"
                and not overflow_raised
                and any(message.role == "tool" and message.tool_call_id == "question-native" for message in request.messages)
            ):
                overflow_raised = True
                raise StreamingTargetsExhaustedError(
                    [
                        LLMTargetFailure(
                            provider="primary",
                            model="large",
                            provider_family="openai",
                            mode="stream",
                            target_index=1,
                            attempt=1,
                            kind=ProviderFailureKind.CONTEXT_OVERFLOW,
                            retryable=False,
                            status_code=400,
                        )
                    ]
                )
            async for chunk in original_stream(agent_type, request, **kwargs):
                yield chunk

        monkeypatch.setattr(context_assembly, "guard_window", reduce_resumed_context)
        monkeypatch.setattr(orchestrator.router, "stream", stream_with_overflow)
    register_clarification_tool(orchestrator.tool_registry)
    orchestrator.router.bind(AgentBinding(agent_type="echo", primary=("primary", "large")))
    case.app.include_router(clarifications.router, prefix="/api/v1/clarifications")
    monkeypatch.setattr(events, "_default_registry", orchestrator.event_registry)
    artifacts = ArtifactStore(str(case.path), LocalBackend(case.path.parent / "ordinary-question-uploads"))
    await artifacts.initialize()
    case.app.state.artifact_store = orchestrator.artifact_store = artifacts
    scope = case.fixture.scope
    original = "Inspect the request, ask which audience to address, then list the available Skills."
    options = ["Board members", "Operations"] if mode in {"candidate", "multi"} else []
    question = {
        "question": "Which audience?",
        "options": options,
        "type": "multi_select" if mode == "multi" else "single_select" if options else "free_text",
    }
    questions = ([{"question": "Which date?", "options": [], "type": "free_text"}] if mode == "partial" else []) + [question]
    lead_calls, helper_calls = [], []
    review_calls = []

    def respond(request):
        body = json.loads(request.content)
        names = {item["function"]["name"] for item in body.get("tools", [])}
        if "subagent_spawn" in names:
            if review_round(body):
                review_calls.append(body)
                return response(body, {"role": "assistant", "content": body["messages"][-2]["content"]}, "stop")
            lead_calls.append(body)
            index = len(lead_calls)
            if mode in {"mixed_prefix", "question_batch", "capture_size"}:
                if mode == "mixed_prefix":
                    if index == 1:
                        return response(body, call("list-before-helper", own_tool, {}), "tool_calls")
                    index -= 1
                elif index == 3:
                    return response(body, {"role": "assistant", "content": "The inspection is complete; the audience is still unspecified."}, "stop")
            if protocol_repair and index == 2:
                from test_stray_clarification_ask import ARGUMENT_TEXT, SELF_CLOSING_CALL

                text = SELF_CLOSING_CALL if mode == "self_closing_protocol_repair" else ARGUMENT_TEXT
                return response(body, {"role": "assistant", "content": text}, "stop")
            if protocol_repair and index > 2:
                index -= 1
            if capture_fallback and index == 3:
                return response(body, {"role": "assistant", "content": "The inspection is complete; the audience is still unspecified."}, "stop")
            if index == 1:
                message = call(
                    "helper-native",
                    "subagent_spawn",
                    {
                        "profile": case.fixture.case.args["reference_start"].profile_name,
                        "task": "Inspect this request.",
                        "delegation_role": "helper",
                        "required_source_urls": [],
                    },
                )
            elif index == 2:
                message = call("question-native", "clarification_ask", {"questions": questions})
                if mode == "question_batch":
                    message["tool_calls"].extend(call("parallel-list", "skill_list", {})["tool_calls"])
                    message["tool_calls"][1]["index"] = 1
            elif index == 3:
                message = (
                    call("second-question", "clarification_ask", {"questions": [question]})
                    if mode == "second_question"
                    else call(
                        "helper-native" if mode == "reused_call" else "invalid-return" if mode == "reused_rejection" else "new-list", "skill_list", {}
                    )
                )
            else:
                assert index == 4
                return response(body, {"role": "assistant", "content": "The available Skills have been listed for the selected audience."}, "stop")
            if mode == "streamed":
                message["content"] = "## Inspection progress\n\nChecking the requested audience.\n"
            return response(body, message, "tool_calls")
        if "subagent_return" in names:
            helper_calls.append(body)
            if mode == "no_tools":
                assert len(helper_calls) == 1
                return response(body, {"role": "assistant", "content": "The request needs an audience before its Skill list."}, "stop")
            if repair:
                if len(helper_calls) <= rejection_count:
                    rejection_id = "invalid-return" if len(helper_calls) == 1 else f"invalid-return-{len(helper_calls)}"
                    return response(
                        body,
                        call(
                            "helper-return" if mode == "reused_child" else rejection_id,
                            "subagent_return",
                            {
                                "payload": {}
                                if mode == "hard_reject"
                                else {"delivery_surface": "chat", "title": f"Synthetic correction {len(helper_calls)}"}
                            },
                        ),
                        "tool_calls",
                    )
                if mode in {"unclassified_return", "changed_return"}:
                    # Lost native provenance remains a business failure. Allow
                    # both shared review corrections before the partial fallback;
                    # ordinary continuation must still reject the unproven return.
                    assert rejection_count < len(helper_calls) <= rejection_count + 3
                else:
                    assert len(helper_calls) == rejection_count + 1
                if mode == "narrative":
                    return response(body, {"role": "assistant", "content": "The request needs an audience before its Skill list."}, "stop")
            else:
                assert len(helper_calls) == 1
            return response(
                body,
                call(
                    "helper-return",
                    "subagent_return",
                    {"payload": {"delivery_surface": "chat", "exec_summary": "The request needs an audience before its Skill list."}},
                ),
                "tool_calls",
            )
        return response(body, {"role": "assistant", "content": "Skill selection"}, "stop")

    with respx.mock(assert_all_called=False) as mock:
        mock.post(url__regex=r"https://api\..*").mock(side_effect=respond)
        accepted = await case.client.post("/api/v1/chat/send", json={"workspace_id": scope.workspace_id, "message": original})
        assert accepted.status_code == 200, accepted.text
        turn_id = accepted.json()["turn_id"]
        await settled(turn_id)
        cards = [row for row in rows(case, "clarification_requests") if row["turn_id"] == turn_id]
        if mode in {"question_batch", "capture_size"}:
            assert cards == []
            assert len(helper_calls) == 1
            turn = next(row for row in rows(case, "turns") if row["id"] == turn_id)
            assert turn["status"] == "completed", turn["error"]
            refusal = next(message for message in lead_calls[-1]["messages"] if message.get("tool_call_id") == "question-native")
            assert json.loads(refusal["content"])["error_kind"] == "clarification_capture_unavailable"
            native = [
                json.loads(row["payload_json"])
                for row in rows(case, "turn_events")
                if row["turn_id"] == turn_id
                and row["event_type"] == "tool_result"
                and json.loads(row["payload_json"]).get("call_id") == "question-native"
            ]
            assert len(native) == 1
            assert native[0]["ok"] is False
            steps = [
                json.loads(row["payload_json"])
                for row in rows(case, "turn_events")
                if row["turn_id"] == turn_id
                and row["event_type"] == "step_done"
                and json.loads(row["payload_json"]).get("call_id") == "question-native"
            ]
            assert len(steps) == 1
            assert steps[0]["state"] == "failure" and steps[0]["ok"] is False
            assert steps[0]["error"]["type"] == "clarification_capture_unavailable"
            assert steps[0]["output_preview"] == "Question not created · add the needed details in chat"
            assert [
                event.payload for event in live_events if event.event_type == "tool_result" and event.payload.get("call_id") == "question-native"
            ] == native
            assert [
                event.payload for event in live_events if event.event_type == "step_done" and event.payload.get("call_id") == "question-native"
            ] == steps
            completed_tools = [
                json.loads(row["payload_json"])["tool_name"]
                for row in rows(case, "turn_events")
                if row["turn_id"] == turn_id and row["event_type"] == "tool_result"
            ]
            assert completed_tools.count("skill_list") == (0 if mode == "capture_size" else 1)
            assert "_clarification_pending" not in json.dumps(native)
            assert "clarification_capture_unavailable" in json.dumps(native)
            with anyio.fail_after(5):
                replay = await case.client.get(accepted.json()["stream_url"])
            assert replay.status_code == 200
            assert "clarification_capture_unavailable" in replay.text
            assert steps[0]["output_preview"] in replay.text
            assert "clarification_required" not in replay.text
            if mode == "capture_size":
                diagnostics = [record for record in caplog.records if "ordinary_lead.question_capture_unavailable" in record.message]
                assert len(diagnostics) == 1
                assert "failure_site=bowhead_core.ordinary_lead_checkpoint.encode:" in diagnostics[0].message
                assert "next_iteration=2" in diagnostics[0].message
                assert original not in diagnostics[0].message and question["question"] not in diagnostics[0].message
            return
        if mode == "capture_internal":
            assert cards == []
            turn = next(row for row in rows(case, "turns") if row["id"] == turn_id)
            assert turn["status"] == "failed" and turn["error"] == "lead_internal_error"
            terminal = [
                json.loads(row["payload_json"])
                for row in rows(case, "turn_events")
                if row["turn_id"] == turn_id and row["event_type"] == "turn_failed"
            ][-1]
            assert terminal["diagnostics"]["safe_detail"] == "phase=chat; failure_class=internal"
            assert terminal["diagnostics"]["retryable"] is True
            assert "raw-secret" not in str(terminal)
            return
        expected_helper_calls = 4 if mode in {"unclassified_return", "changed_return"} else 2 if mode == "reused_child" else 1
        if capture_fallback:
            from bowhead_core.ordinary_lead_continuation import CAPTURE_REFUSED_NOTE

            assert cards == []
            # The existing scope review after delegation returns the first closing answer once (1bab80070).
            assert len(lead_calls) == 3 and len(review_calls) == 1 and len(helper_calls) == expected_helper_calls
            turn = next(row for row in rows(case, "turns") if row["id"] == turn_id)
            assert turn["status"] == "completed", turn["error"]
            refusal = json.loads(
                next(message for message in lead_calls[-1]["messages"] if message.get("tool_call_id") == "question-native")["content"]
            )
            assert refusal["error_kind"] == "clarification_capture_unavailable"
            assert refusal["note"] == CAPTURE_REFUSED_NOTE
            persisted = [
                json.loads(row["payload_json"]) for row in rows(case, "turn_events") if row["turn_id"] == turn_id and row["event_type"] == "step_done"
            ]
            question_steps = [payload for payload in persisted if payload.get("call_id") == "question-native"]
            assert len(question_steps) == 1 and question_steps[0]["error"]["type"] == "clarification_capture_unavailable"
            assert not [row for row in rows(case, "turn_events") if row["turn_id"] == turn_id and row["event_type"] == "turn_failed"]
            with anyio.fail_after(5):
                replay = await case.client.get(accepted.json()["stream_url"])
            assert "clarification_required" not in replay.text
            diagnostics = [record.getMessage() for record in caplog.records if "ordinary_lead.question_capture_unavailable" in record.getMessage()]
            assert len(diagnostics) == 1
            assert "failure_site=bowhead_core." in diagnostics[0]
            assert original not in diagnostics[0] and question["question"] not in diagnostics[0]
            return
        if mode == "worker_lost":
            assert cards == []
            assert len(lead_calls) == 2 and len(helper_calls) == expected_helper_calls
            turn = next(row for row in rows(case, "turns") if row["id"] == turn_id)
            assert turn["status"] == "failed" and turn["error"] == "clarification_resume_unavailable"
            persisted = [
                json.loads(row["payload_json"])
                for row in rows(case, "turn_events")
                if row["turn_id"] == turn_id and row["event_type"] in {"turn_failed", "done"}
            ]
            failures = [payload["diagnostics"] for payload in persisted if payload.get("diagnostics")]
            assert len(failures) == 2
            assert failures[0] == failures[1]
            assert failures[0]["turn_id"] == turn_id
            assert failures[0]["safe_detail"] == "phase=clarification_capture; failure_class=configuration"
            assert failures[0]["retryable"] is False
            assert persisted[-1]["recovery_action"] == "edit_and_resend"
            assert len(capture_buses) == 1
            bus = capture_buses[0]
            live = [
                event.payload["diagnostics"]
                for event in bus.snapshot()
                if event.event_type in {"turn_failed", "done"} and event.payload.get("diagnostics")
            ]
            assert live == failures
            with anyio.fail_after(5):
                replay = await case.client.get(accepted.json()["stream_url"])
            assert replay.status_code == 200
            replayed = [json.loads(line[6:]) for line in replay.text.splitlines() if line.startswith("data: ")]
            replayed_diagnostics = [
                payload["diagnostics"]
                for payload in replayed
                if (payload.get("diagnostics") or {}).get("occurrence_id") == failures[0]["occurrence_id"]
            ]
            assert replayed_diagnostics == failures
            return
        assert len(cards) == 1 and json.loads(cards[0]["resume_context_json"])["__schema_version"] == 4
        if protocol_repair:
            assert len(lead_calls) == 3 and len(helper_calls) == 1
            paused = [
                json.loads(row["payload_json"])
                for row in rows(case, "turn_events")
                if row["turn_id"] == turn_id and row["event_type"] in {"clarification_required", "done"}
            ]
            assert len(paused) == 2 and all(event["narrative_superseded"] for event in paused)
        card_id = cards[0]["request_id"]
        if mode == "streamed":
            paused_sections = [
                json.loads(row["payload_json"])["section_id"]
                for row in rows(case, "turn_events")
                if row["turn_id"] == turn_id and row["event_type"] == "canvas.section_streaming"
            ]
            assert paused_sections
        visible = await case.client.get(f"/api/v1/clarifications/{card_id}")
        assert visible.status_code == 200 and visible.json()["questions"] == questions
        if mode in {"candidate", "multi"}:
            answers = [
                {"question": question["question"], "source": "candidate", "answer": option, "option_index": index}
                for index, option in enumerate(options[: 2 if mode == "multi" else 1])
            ]
            answer_payload = {"answers": answers}
        elif mode == "skip":
            answer_payload = {"skip": True}
        else:
            answer_payload = {"answers": [{"question": question["question"], "source": "custom", "answer": "Board members"}]}
        if mode == "lost_key":
            monkeypatch.setenv("BOWHEAD_FERNET_KEY", Fernet.generate_key().decode())
        if mode == "restart":
            from bowhead_core.ordinary_lead_continuation import OrdinaryContinuationUnavailable

            from bowhead_core import ordinary_lead_runtime

            async def refuse_retained(*args, **kwargs):
                # Retained work changed during the pause, as after a deleted output or a prompt release.
                raise OrdinaryContinuationUnavailable(condition="retained_input")

            monkeypatch.setattr(ordinary_lead_runtime, "validate_ordinary_retained_materials", refuse_retained)
            caplog.set_level("INFO", logger="bowhead_gateway.turn_service")
            caplog.set_level("INFO", logger="bowhead_core.ordinary_lead_runtime")
        if mode == "legacy_card_entry":
            caplog.set_level("INFO", logger="bowhead_core.subagent")
        if mode == "race":
            concurrent = await asyncio.gather(*[case.client.post(f"/api/v1/clarifications/{card_id}/resolve", json=answer_payload) for _ in range(2)])
            assert all(result.status_code in {200, 409} for result in concurrent)
            answered = next(result for result in concurrent if result.status_code == 200)
        else:
            answered = await case.client.post(f"/api/v1/clarifications/{card_id}/resolve", json=answer_payload)
        if mode == "lost_key":
            assert answered.status_code == 409
            assert len(lead_calls) == 2 and len(helper_calls) == 1
            return
        assert answered.status_code == 200, answered.text
        assert answered.json()["resume_turn_id"] == turn_id
        await settled(turn_id)
        if mode == "restart":
            # The exact checkpoint is refused, so Lead restarts from the original
            # request with the saved answer instead of leaving the Turn waiting.
            turn = next(row for row in rows(case, "turns") if row["id"] == turn_id)
            assert turn["status"] == "completed", turn["error"]
            assert len(lead_calls) == 4 and len(helper_calls) == 1
            restarted = lead_calls[2]["messages"]
            assert any(original in str(m.get("content")) and '"original_request"' in str(m.get("content")) for m in restarted)
            responses = [m for m in restarted if m.get("role") == "user" and "clarification_responses" in str(m.get("content"))]
            assert len(responses) == 1 and "Board members" in responses[0]["content"]
            assert not [m for m in restarted if m.get("tool_call_id") in {"helper-native", "question-native"}]
            card = next(row for row in rows(case, "clarification_requests") if row["request_id"] == card_id)
            assert card["injected_at"] is not None and card["continuation_generation"] == 2
            messages = [record.getMessage() for record in caplog.records]
            assert any("ordinary_lead.question_restart" in message and "OrdinaryContinuationUnavailable" in message for message in messages)
            assert any("ordinary_lead.question_restarted" in message for message in messages)
            assert original not in " ".join(message for message in messages if "question_restart" in message)
            return
        if mode == "legacy_card_entry":
            # The resumed generation denies the answer-card Tool, so the saved transcript
            # cannot continue exactly. The worker restarts Lead from the original request
            # with the saved answer instead of failing the Turn; the card stays used once.
            turn = next(row for row in rows(case, "turns") if row["id"] == turn_id)
            assert turn["status"] == "completed", turn["error"]
            assert len(lead_calls) == 4 and len(helper_calls) == 1
            restarted = lead_calls[2]["messages"]
            assert TOOL in {item["function"]["name"] for item in lead_calls[1]["tools"]}
            assert TOOL not in {item["function"]["name"] for item in lead_calls[2]["tools"]}
            assert any(original in str(m.get("content")) and '"original_request"' in str(m.get("content")) for m in restarted)
            responses = [m for m in restarted if m.get("role") == "user" and "clarification_responses" in str(m.get("content"))]
            assert len(responses) == 1 and "Board members" in responses[0]["content"]
            assert "clarification_responses from the original answered cards" in json.dumps(restarted[0]["content"])
            assert not [m for m in restarted if m.get("tool_call_id") in {"helper-native", "question-native"}]
            card = next(row for row in rows(case, "clarification_requests") if row["request_id"] == card_id)
            assert card["injected_at"] is not None and card["continuation_generation"] == 2
            persisted = [
                json.loads(row["payload_json"]) | {"type": row["event_type"]} for row in rows(case, "turn_events") if row["turn_id"] == turn_id
            ]
            assert not [event for event in persisted if event["type"] == "turn_failed"]
            resumed_at = next(index for index, event in enumerate(persisted) if event["type"] == "turn.resumed")
            # One Lead agent card for the resumed generation (agent_spawned repeats its ID on completion).
            assert (
                len({event["subagent_id"] for event in persisted[resumed_at:] if event["type"] == "agent_spawned" and event.get("profile") == "lead"})
                == 1
            )
            messages = [record.getMessage() for record in caplog.records]
            refused = [message for message in messages if "ordinary_lead.exact_resume_refused" in message]
            assert len(refused) == 1
            assert "conditions=tool_schemas " in refused[0] and "added_tools=- " in refused[0] and f"removed_tools={TOOL} " in refused[0]
            assert "restart=True" in refused[0]
            assert any("ordinary_lead.question_restarted" in message and "site=worker" in message for message in messages)
            assert original not in " ".join(refused) and "Board members" not in " ".join(refused)
            return
        if mode == "streamed":
            all_sections = [
                json.loads(row["payload_json"])["section_id"]
                for row in rows(case, "turn_events")
                if row["turn_id"] == turn_id and row["event_type"] == "canvas.section_streaming"
            ]
            assert all_sections[: len(paused_sections)] == paused_sections
            assert len(all_sections) > len(paused_sections)
            assert len(all_sections) == len(set(all_sections)), "Resuming a Turn must not reopen its previous preview sections"
        assert len(helper_calls) == (rejection_count + 1 if repair else 1)
        refused = mode in {"reused_call", "reused_rejection"}
        # Lead's own call before the helper stays in the retained transcript.
        own = 1 if mode == "mixed_prefix" else 0
        assert len(lead_calls) == (3 if refused else 5 if protocol_repair else 4) + own
        if mode == "answer_card":
            # The paused and resumed generations advertise both tools with identical schemas.
            assert all({TOOL, INTERACTIVE_TOOL} <= {item["function"]["name"] for item in body.get("tools", [])} for body in lead_calls)
        messages = lead_calls[(3 if protocol_repair else 2) + own]["messages"]
        if own:
            listed = [m for m in lead_calls[1]["messages"] if m.get("tool_call_id") == "list-before-helper"]
            assert len(listed) == 1 and listed == [m for m in messages if m.get("tool_call_id") == "list-before-helper"]
        original_helper = [
            message for message in lead_calls[1 + own]["messages"] if message.get("role") == "tool" and message.get("tool_call_id") == "helper-native"
        ]
        retained_helper = [message for message in messages if message.get("role") == "tool" and message.get("tool_call_id") == "helper-native"]
        assert len(original_helper) == len(retained_helper) == 1
        if mode in {"legacy_window_guard", "legacy_context_overflow"}:
            assert len(context_reductions) == 1
            assert retained_helper[0]["content"] != original_helper[0]["content"]
            assert context_assembly.is_cleared(retained_helper[0]["content"])
        else:
            assert retained_helper == original_helper
        answered_tools = [message for message in messages if message.get("role") == "tool" and message.get("tool_call_id") == "question-native"]
        assert len(answered_tools) == 1
        typed = json.loads(answered_tools[0]["content"])["answers"]
        assert all(answer["question"] == question["question"] for answer in typed)
        assert typed[0]["source"] == ("skip" if mode == "skip" else "candidate" if options else "custom")
        results = [
            json.loads(row["payload_json"]) for row in rows(case, "turn_events") if row["turn_id"] == turn_id and row["event_type"] == "tool_result"
        ]
        expected_returns = rejection_count if mode == "narrative" else 0 if mode == "no_tools" else 2 if repair else 1
        if mode == "custom":
            # A clarification resumes the Turn without relabeling the earlier delegation.
            before = next(result for result in results if result.get("call_id") == "helper-native")
            question_trace = next(result for result in results if result.get("call_id") == "question-native")
            resumed = next(result for result in results if result.get("tool_name") == "skill_list")
            actions = [before, question_trace, resumed]
            assert len({item["action_id"] for item in actions}) == len({item["trace_call_id"] for item in actions}) == 3
            starts = {event.payload["trace_call_id"]: event.payload for event in live_events if event.event_type == "llm.call_started"}
            assert all(starts[item["trace_call_id"]]["subagent_id"] == item["subagent_id"] for item in actions)
            assert starts[before["trace_call_id"]]["agent_execution_id"] == starts[resumed["trace_call_id"]]["agent_execution_id"]
        assert sum(result.get("tool_name") == "subagent_return" for result in results) == expected_returns
        assert sum(result.get("tool_name") == "skill_list" for result in results) == (0 if refused or mode == "second_question" else 1) + (
            own and own_tool == "skill_list"
        )
        assert sum(result.get("tool_name") == own_tool for result in results) >= own
        assert len(external_runs) == (own if own_tool == "ticket_create" else 0)
        if refused:
            turn = next(row for row in rows(case, "turns") if row["id"] == turn_id)
            assert turn["status"] == "failed" and turn["error"] == "clarification_resume_unavailable"
            failures = [
                json.loads(row["payload_json"])
                for row in rows(case, "turn_events")
                if row["turn_id"] == turn_id and row["event_type"] == "turn_failed"
            ]
            assert failures[-1]["reason"] == turn["error"]
            assert failures[-1]["diagnostics"]["retryable"] is False
        if mode in {"legacy_window_guard", "legacy_context_overflow"}:
            saved = next(row for row in rows(case, "clarification_requests") if row["request_id"] == card_id)
            assert saved["resume_context_json"] == cards[0]["resume_context_json"]
        if not refused:
            turn = next(row for row in rows(case, "turns") if row["id"] == turn_id)
            assert turn["status"] == "completed", turn["error"]
        if mode == "second_question":
            refusal = next(message for message in lead_calls[-1]["messages"] if message.get("tool_call_id") == "second-question")
            assert "clarification_refused_on_resume" in refusal["content"]
            assert len([row for row in rows(case, "clarification_requests") if row["turn_id"] == turn_id]) == 1
        source = await orchestrator.session_store.get_chat_turn_user_source(turn_id=turn_id, user_id=scope.user_id, workspace_id=scope.workspace_id)
        assert source.user_text == original
