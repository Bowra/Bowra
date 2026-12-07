"""The ordinary Lead reviews delivery without acquiring terminal write authority."""

import asyncio
import copy
import json

import pytest
from bowhead_core.agents.lead_orchestrator import _LEAD_TOOL_DENY
from bowhead_core.report_chrome_text import chrome_text
from bowhead_core.subagent_return_tool import register_subagent_return_tool
from bowhead_core.tool_delivery_review import delivery_summary_input, validate_delivery_review
from bowhead_core.types import ToolInvocation
from test_agent_collaboration_runner import RunnerFixture, receipts
from test_agent_collaboration_runner import collab as collab

from bowhead_router import LLMResponse, ToolCall

pytestmark = pytest.mark.integration


@pytest.mark.parametrize("parallel", [False, True], ids=["serial", "parallel"])
@pytest.mark.parametrize("case", ["complete", "gap", "ignored", "stale", "feature_off", "denied", "no_delegation"])
async def test_successful_delegation_reviews_original_required_scope(collab, monkeypatch, tmp_path, parallel, case):
    from bowhead_core.agents.lead_orchestrator import _emit_event
    from bowhead_core.events import TurnEventBus
    from bowhead_core.turn_log_store import TurnLogStore

    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "0" if case == "feature_off" else "1")
    monkeypatch.setenv("BOWHEAD_TOOL_FINDING_ENABLED", "0")
    monkeypatch.setenv("BOWHEAD_CHI_PARALLEL_EXEC", "1" if parallel else "0")
    original_request = "Deliver revenue and actual profit. Missing profit is not a delivered profit value."
    answer = "Revenue is 4200; required profit is unavailable." if case == "gap" else "Revenue is 4200; profit is 900."
    if case == "no_delegation":
        original_request = "Explain the difference between revenue and profit."
        answer = "Revenue is sales income; profit subtracts the relevant costs."
    requests, corrections, reviews = 0, 0, 0
    business_calls = []
    business_ids = []
    review = None

    async def spawn(args, ctx):
        business_calls.append(args["profile"])
        # Legacy helper success omits completion; a softened subtask does not redefine the original request.
        return {"ok": True, "final_answer": answer}

    async def provider(request):
        nonlocal requests, corrections, reviews, business_ids, review
        requests += 1
        assert any(original_request in message.content for message in request.messages)
        if requests == 1 and case != "no_delegation":
            return LLMResponse(
                content="",
                tool_calls=[
                    ToolCall(id=f"helper-{i}", name="subagent_spawn", arguments={"profile": f"selected-{i}", "task": "Profit may be null."})
                    for i in range(2)
                ],
            )
        guidance = [message.content for message in request.messages if message.role == "user" and "review_context (JSON data): " in message.content]
        if guidance:
            corrections = len(guidance)
            context = json.loads(guidance[-1].split("review_context (JSON data): ", 1)[1])
            assert context["failed_calls"] == [], "Successful execution still needs whole-request scope review"
            business_ids = [item["call_id"] for item in context["successful_calls"]]
        if case in {"feature_off", "denied", "no_delegation", "ignored"}:
            return LLMResponse(content=answer)
        if guidance and reviews == 0:
            review = {
                "requirements": [
                    {"requirement": "Revenue", "status": "fulfilled", "evidence_call_ids": [business_ids[0]]},
                    {
                        "requirement": "Actual profit",
                        "status": "unfulfilled" if case == "gap" else "fulfilled",
                        "evidence_call_ids": [] if case == "gap" else [business_ids[0]],
                    },
                ],
                "issues": [],
            }
            reviews += 1
            return LLMResponse(
                content="", tool_calls=[ToolCall(id=f"review-{reviews}", name="review_delivery", arguments={"payload": {"delivery_review": review}})]
            )
        if case == "stale" and requests == 4:
            return LLMResponse(content="", tool_calls=[ToolCall(id="late-helper", name="subagent_spawn", arguments={"profile": "later"})])
        return LLMResponse(content=answer)

    harness = RunnerFixture(collab, provider)
    harness.register("subagent_spawn", spawn)
    store = TurnLogStore(tmp_path / "scope-review.db")
    await store.initialize()
    published = []

    async def persist(event):
        await store.record(turn_id=event.turn_id, event_type=event.event_type, payload=event.payload)
        published.append(event)

    harness.bus = TurnEventBus(log_sink=persist, persist_before_live=True)
    try:
        result = await asyncio.wait_for(
            harness.run(collab.lead, tool_deny=_LEAD_TOOL_DENY | ({"review_delivery"} if case == "denied" else set()), task=original_request), 15
        )
        assert not harness.provider.failures, harness.provider.failures
        assert result.ok, result.error
        partial = case in {"gap", "ignored", "stale"}
        assert result.completion == ("partial" if partial else "complete"), [
            (inv.tool_name, inv.call_id, inv.result) for inv in result.tool_invocations
        ]
        assert result.final_answer.startswith(answer), "Useful results survive bounded closeout"
        assert corrections == (1 if case in {"complete", "gap", "ignored", "stale"} else 0)
        assert reviews == (1 if case in {"complete", "gap", "stale"} else 0)
        assert requests <= 7, "Ignoring review must not create an unbounded correction loop"
        assert len(business_calls) == (0 if case == "no_delegation" else 3 if case == "stale" else 2)
        if case == "ignored":
            assert result.final_answer == answer, "Missing scope review alone adds no generic user warning"
        assert '"delivery_review"' not in result.final_answer
        await _emit_event(harness.bus, collab.worker.turn_id, "done", {"status": "completed", **delivery_summary_input(result)})
        saved = await store.list_events(collab.worker.turn_id)
        assert [(event.event_type, event.payload) for event in saved] == [(event.event_type, event.payload) for event in published]
        done = next(event.payload for event in saved if event.event_type == "done")
        assert done["step_outcome"]["answer_affected"] is partial
        assert "_delivery_completion" not in done
    finally:
        await harness.bus.close()


@pytest.mark.parametrize("withdrawn", [True, False], ids=["withdrawn", "kept"])
async def test_an_accepted_review_says_when_the_reply_before_it_left_the_chat(collab, monkeypatch, withdrawn):
    """116, 1.7.67 (an observed task): Lead wrote a 9,414-character handbook, was sent back for its delivery review,
    and closed with "《……手册》已按你的格式写在上面". The correction note says the answer was not delivered; for an
    answer this long Lead still pointed at it in 3 of 10 replays until the accepted review said so too.

    Mutation: drop the statement, or make it without a withdrawal → this test fails.
    """
    from bowhead_core.tool_delivery_review import WITHDRAWN_REPLY_FACT

    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "1")
    monkeypatch.setenv("BOWHEAD_TOOL_FINDING_ENABLED", "0")
    handbook = "## Opening checks\n\n- Count the float before the doors open.\n\n## Closing checks\n\n- Lock the stock room."
    withdrawals: list[int] = []
    results: list[str] = []
    requests = 0

    async def spawn(args, ctx):
        return {"ok": True, "final_answer": "Footfall generated for two stores."}

    async def provider(request):
        nonlocal requests
        requests += 1
        if requests == 1:
            return LLMResponse(
                content="", tool_calls=[ToolCall(id="helper", name="subagent_spawn", arguments={"profile": "selected", "task": "Generate footfall."})]
            )
        notes = [message.content for message in request.messages if message.role == "user" and "review_context (JSON data): " in message.content]
        results[:] = [
            str(message.content) for message in request.messages if message.role == "tool" and "reviewed_completion" in str(message.content)
        ]
        if notes and not results:
            call_id = json.loads(notes[-1].split("review_context (JSON data): ", 1)[1])["successful_calls"][0]["call_id"]
            review = {"requirements": [{"requirement": "Handbook", "status": "fulfilled", "evidence_call_ids": [call_id]}], "issues": []}
            return LLMResponse(
                content="", tool_calls=[ToolCall(id="review", name="review_delivery", arguments={"payload": {"delivery_review": review}})]
            )
        return LLMResponse(content=handbook)

    harness = RunnerFixture(collab, provider)
    harness.register("subagent_spawn", spawn)
    try:
        result = await asyncio.wait_for(
            harness.run(
                collab.lead,
                tool_deny=_LEAD_TOOL_DENY,
                task="Generate footfall, then write the store handbook in your answer.",
                context_changes={"_final_answer_rejected": lambda: withdrawals.append(1)} if withdrawn else None,
            ),
            15,
        )
        assert not harness.provider.failures, harness.provider.failures
        assert result.ok and result.final_answer.startswith(handbook)
        assert len(withdrawals) == (1 if withdrawn else 0)
        instruction = json.loads(results[-1])["instruction"]
        assert instruction.startswith("Answer the user in ordinary prose. ")
        assert instruction.endswith(WITHDRAWN_REPLY_FACT) is withdrawn
    finally:
        await harness.bus.close()


@pytest.mark.parametrize(
    "case", ["complete", "expected_negative", "missing", "corrected_review", "stale", "revoked", "mixed", "malformed_limit", "text_only"]
)
async def test_lead_reviews_corrected_dispatch_through_native_control(collab, monkeypatch, tmp_path, case):
    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "1")
    requests = 0
    business_calls, views = [], []
    review = None
    availability_checks = 0
    if case == "revoked":

        async def unavailable_after_acceptance(*args):
            nonlocal availability_checks
            availability_checks += 1
            return None if availability_checks == 1 else "Evidence is no longer available."

        monkeypatch.setattr("bowhead_core.tool_delivery_review.review_evidence_availability", unavailable_after_acceptance)

    async def spawn(args, ctx):
        business_calls.append(args["profile"])
        views.append(ctx.tool_view)
        if case == "expected_negative":
            from bowhead_core.events import OrchestratorEvent

            started = ctx.parent_bus._step_outcome_facts[-1]
            assert started.event_type == "step_started" and started.tool_name == "subagent_spawn"
            await ctx.parent_bus.emit(
                OrchestratorEvent(
                    event_type="peer_dispatch_failed" if args["profile"] == "wrong" else "lead.subagent_summary",
                    turn_id=ctx.turn_id,
                    payload={
                        "call_id": started.call_id,
                        "subagent_id": "sub_invalid" if args["profile"] == "wrong" else "sub_valid",
                        **({"peer_name": "wrong"} if args["profile"] == "wrong" else {"profile": "selected", "status": "succeeded"}),
                    },
                )
            )
        if args["profile"] == "selected" and case == "complete":
            child = await harness.run(collab.requester, context_changes={"tool_view": ctx.tool_view})
            assert child.ok and child.completion == "complete", child.error
        return (
            {"ok": False, "error_kind": "invalid_args", "error": "Correct the selected profile."}
            if args["profile"] == "wrong"
            else {"ok": True, "final_answer": "ROE is 60%."}
        )

    async def probe(args, ctx):
        business_calls.append("probe")
        return {"ok": True}

    def submit(value):
        return LLMResponse(content="", tool_calls=[ToolCall(id="review", name="review_delivery", arguments={"payload": value})])

    async def provider(request):
        nonlocal requests, review
        schemas = {schema.name: schema.input_schema for schema in request.tools}
        if request.invocation_execution_id == collab.requester:
            assert "review_delivery" not in schemas, "An inherited view must not grant the Lead control to a helper"
            assert "delivery_review" in schemas["subagent_return"]["properties"]["payload"]["properties"]
            return LLMResponse(
                content="",
                tool_calls=[
                    ToolCall(
                        id="helper-return",
                        name="subagent_return",
                        arguments={"payload": {"delivery_surface": "chat", "exec_summary": "Read-only result."}},
                    )
                ],
            )
        requests += 1
        assert "subagent_return" not in schemas
        assert "review_delivery" in schemas, "The actual Lead request needs a reachable native review carrier"
        if requests <= 2:
            return LLMResponse(
                content="",
                tool_calls=[ToolCall(id=f"spawn-{requests}", name="subagent_spawn", arguments={"profile": "wrong" if requests == 1 else "selected"})],
            )
        if requests == 3:
            return LLMResponse(content="ROE is 60%.")
        if requests == 4:
            guidance = next(message.content for message in request.messages if "Before finishing, check the current user request" in message.content)
            assert "review_delivery" in guidance and "identical arguments" in guidance
            context = json.loads(guidance.split("review_context (JSON data): ", 1)[1])
            failed = context["failed_calls"][0]["call_id"]
            success = context["successful_calls"][0]["call_id"]
            review = {
                "requirements": [
                    {
                        "requirement": "Calculate ROE",
                        "status": "unfulfilled" if case == "missing" else "fulfilled",
                        "evidence_call_ids": [] if case == "missing" else [success],
                    }
                ],
                "issues": [
                    {
                        "call_id": failed,
                        "resolution": "unfulfilled" if case == "missing" else "covered",
                        "evidence_call_ids": [] if case == "missing" else [success],
                        "explanation": "The selected profile supplied the requested calculation.",
                    }
                ],
            }
            if case == "expected_negative":
                review["requirements"].append(
                    {
                        "requirement": "Observe one requested invalid-profile rejection",
                        "status": "fulfilled",
                        "expected_outcome": "failure",
                        "evidence_call_ids": [failed],
                    }
                )
                review["issues"][0].update(
                    resolution="expected",
                    evidence_call_ids=[failed],
                    explanation="The requested invalid-profile attempt was rejected; the calculation was delivered separately.",
                )
            if case == "text_only":
                return LLMResponse(content="<delivery_review>" + json.dumps(review) + "</delivery_review>")
            if case == "corrected_review":
                bad = copy.deepcopy(review)
                bad["issues"][0]["resolution"] = "recovered"
                return submit({"delivery_review": bad})
            if case == "mixed":
                response = submit({"delivery_review": review})
                response.tool_calls.append(ToolCall(id="probe", name="probe", arguments={}))
                return response
        if case == "malformed_limit" and requests in {4, 5, 6}:
            if requests > 4:
                assert receipts(request)[-1]["error_kind"] == "tool_delivery_review_required"
            return submit({"exec_summary": "A review cannot finalize or write a report."})
        if case in {"mixed", "corrected_review"} and requests == 5:
            failures = [item for item in receipts(request) if item.get("error_kind") == "tool_delivery_review_required"]
            assert len(failures) == 1
            assert "review_delivery" in failures[0]["error"] and "terminal payload" not in failures[0]["error"]
            return submit({"delivery_review": review})
        if requests == 4:
            return submit({"delivery_review": review})
        if case == "stale" and requests == 5:
            return LLMResponse(content="", tool_calls=[ToolCall(id="later-probe", name="probe", arguments={})])
        assert receipts(request)[-1].get("ok") is True, receipts(request)[-1]
        return LLMResponse(content="The calculation is unavailable." if case == "missing" else "ROE is 60%.")

    harness = RunnerFixture(collab, provider)
    if case == "expected_negative":
        from bowhead_core.events import TurnEventBus
        from bowhead_core.turn_log_store import TurnLogStore

        store = TurnLogStore(tmp_path / "native-review-events.db")
        await store.initialize()
        published = []

        async def persist(event):
            await store.record(turn_id=event.turn_id, event_type=event.event_type, payload=event.payload)
            published.append(event)

        harness.bus = TurnEventBus(log_sink=persist, persist_before_live=True)
    harness.register("subagent_spawn", spawn)
    harness.register("probe", probe)
    # After a failed call, Lead's review correction may run only declared read-only checks;
    # such a check still makes an accepted review stale.
    from bowhead_core.terminal_effect_contract import TOOL_EFFECT_READ_ONLY

    harness.registry.get("probe").effect_spec = TOOL_EFFECT_READ_ONLY
    register_subagent_return_tool(harness.registry)
    original_return = harness.registry.get("subagent_return").handler

    async def helper_return(args, ctx):
        assert ctx.tool_view is None or not ctx.tool_view.has("review_delivery"), "A helper cannot access another run's control handler"
        return await original_return(args, ctx)

    harness.registry.get("subagent_return").handler = helper_return
    result = await asyncio.wait_for(harness.run(collab.lead, tool_deny=_LEAD_TOOL_DENY), 15)
    assert not harness.provider.failures, harness.provider.failures
    assert result.ok, result.error
    complete = case in {"complete", "expected_negative", "corrected_review", "mixed"}
    assert result.completion == ("complete" if complete else "partial")
    assert getattr(result, "reviewed_delivery_complete", False) is complete
    assert delivery_summary_input(result) == {"_delivery_completion": "reviewed_complete" if complete else "partial"}
    assert business_calls == ["wrong", "selected"] + (["probe"] if case in {"stale", "mixed"} else [])
    assert requests == {"corrected_review": 6, "stale": 6, "mixed": 6, "malformed_limit": 7, "text_only": 4}.get(case, 5)
    assert result.payload is None, "Review does not become a report/terminal payload"
    assert ("<delivery_review>" in result.final_answer) == (case == "text_only"), "Answer text is never promoted into review evidence"
    assert not harness.registry.has("review_delivery"), "Run-local control must not widen the shared registry"
    if complete:
        assert "not yet" not in result.final_answer and "unverified" not in result.final_answer
    if case == "complete":
        assert not views[-1].overlay_names.intersection({"review_delivery"}), "The native control must not be unioned into helper permissions"
    if case == "expected_negative":
        from bowhead_core.agents.lead_orchestrator import _emit_event
        from bowhead_core.turn_step_outcome import step_outcome_field

        before = step_outcome_field(harness.bus, "completed")["step_outcome"]
        assert before["answer_affected"] is True, "The original failed peer must reproduce the structural mismatch"
        await _emit_event(
            harness.bus, collab.worker.turn_id, "done", {"turn_id": collab.worker.turn_id, "status": "completed", **delivery_summary_input(result)}
        )
        done = next(event.payload for event in published if event.event_type == "done")
        assert done["step_outcome"] == {**before, "answer_affected": False}
        assert "_delivery_completion" not in done and "reviewed_delivery_complete" not in done
        saved = await store.list_events(collab.worker.turn_id)
        assert next(event.payload for event in saved if event.event_type == "done") == done


@pytest.mark.parametrize("disabled", ["feature", "denied"])
async def test_unavailable_lead_control_does_not_advertise_an_impossible_carrier(collab, monkeypatch, disabled):
    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "0" if disabled == "feature" else "1")
    calls = 0

    async def failed(args, ctx):
        return {"ok": False, "error_kind": "invalid_args", "error": "Controlled failure."}

    async def provider(request):
        nonlocal calls
        calls += 1
        assert "review_delivery" not in {schema.name for schema in request.tools}
        assert "subagent_return" not in {schema.name for schema in request.tools}
        if calls == 1:
            return LLMResponse(content="", tool_calls=[ToolCall(id="failure", name="subagent_spawn", arguments={})])
        return LLMResponse(content="The requested operation failed.")

    harness = RunnerFixture(collab, provider)
    harness.register("subagent_spawn", failed)
    register_subagent_return_tool(harness.registry)
    result = await harness.run(collab.lead, tool_deny=_LEAD_TOOL_DENY | ({"review_delivery"} if disabled == "denied" else set()))
    assert not harness.provider.failures and calls == 2
    assert result.completion == ("complete" if disabled == "feature" else "partial")


def test_review_control_receipts_cannot_be_business_evidence():
    calls = [
        ToolInvocation("probe", {}, call_id="failed", result={"ok": False, "error_kind": "invalid_args"}),
        ToolInvocation("review_delivery", {}, call_id="control", result={"ok": True, "reviewed_completion": "complete"}),
    ]
    review = {
        "requirements": [{"requirement": "Business work", "status": "fulfilled", "evidence_call_ids": ["control"]}],
        "issues": [
            {
                "call_id": "failed",
                "resolution": "covered",
                "evidence_call_ids": ["control"],
                "explanation": "A control response is not delivered work.",
            }
        ],
    }
    assert not validate_delivery_review(review, calls).valid


def test_review_control_declares_no_durable_business_effect():
    from bowhead_core.terminal_effect_contract import EffectClass, ToolEffectIdempotency
    from bowhead_core.tool_delivery_review import LeadDeliveryReview

    spec = LeadDeliveryReview().tool_spec()
    assert spec.effect_spec.effect_class is EffectClass.NONE
    assert spec.effect_spec.idempotency is ToolEffectIdempotency.NONE
    assert spec.allowed_for_roles == frozenset({"lead"})
    assert spec.terminal_payload_field is None, "Review cannot invoke a terminal business handler"
    assert spec.annotations.read_only and not spec.annotations.destructive


@pytest.mark.parametrize("reader_ok", [True, False])
async def test_source_failure_review_requires_original_reader_attempt(reader_ok, monkeypatch):
    from types import SimpleNamespace

    from bowhead_core.tool_delivery_review import LeadDeliveryReview

    items = [{"artifact_id": "art_original"}]
    calls = [
        ToolInvocation(
            "subagent_spawn",
            {},
            call_id="s",
            result={
                "ok": False,
                "failure_stage": "source_verification",
                "retained_artifacts": items,
            },
        )
    ]
    monkeypatch.setattr("bowhead_core.agents._lead_context.run_invocations", lambda ctx: calls)
    review = {
        "payload": {
            "delivery_review": {
                "requirements": [{"requirement": "Verify required source", "status": "unfulfilled", "evidence_call_ids": []}],
                "issues": [{"call_id": "s", "resolution": "unfulfilled", "explanation": "No verified source read.", "evidence_call_ids": []}],
            }
        }
    }
    ctx = SimpleNamespace()
    control = LeadDeliveryReview(reader_available=True).tool_spec()
    correction = await control.handler(review, ctx)
    assert correction["ok"] is False and "present_artifacts" in correction["error"] and "art_original" in correction["error"]
    without_reader = await LeadDeliveryReview().tool_spec().handler(review, ctx)
    assert without_reader["reviewed_completion"] == "partial"
    calls.append(ToolInvocation("present_artifacts", {"artifacts": items}, call_id="r", result={"ok": reader_ok}))
    if not reader_ok:
        review["payload"]["delivery_review"]["issues"].append(
            {
                "call_id": "r",
                "resolution": "unfulfilled",
                "explanation": "Original read denied.",
                "evidence_call_ids": [],
            }
        )
    outcome = await control.handler(review, ctx)
    assert outcome.get("reviewed_completion") == "partial", outcome


async def test_replayed_review_acknowledgement_does_not_restore_run_provenance(monkeypatch):
    from types import SimpleNamespace

    from bowhead_core.subagent import SubagentResult
    from bowhead_core.tool_delivery_review import LeadDeliveryReview

    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "1")
    calls = [
        ToolInvocation("subagent_spawn", {"profile": "invalid"}, call_id="failed", result={"ok": False, "error_kind": "invalid_args"}),
        ToolInvocation("subagent_spawn", {"profile": "valid"}, call_id="success", result={"ok": True}),
    ]
    monkeypatch.setattr("bowhead_core.agents._lead_context.run_invocations", lambda ctx: calls)
    control = LeadDeliveryReview()
    ctx = SimpleNamespace()
    payload = {
        "delivery_review": {
            "requirements": [{"requirement": "Deliver result", "status": "fulfilled", "evidence_call_ids": ["success"]}],
            "issues": [
                {
                    "call_id": "failed",
                    "resolution": "covered",
                    "explanation": "Valid Agent delivered the required result.",
                    "evidence_call_ids": ["success"],
                }
            ],
        }
    }
    acknowledgement = await control.tool_spec().handler({"payload": payload}, ctx)
    assert acknowledgement["reviewed_completion"] == "complete"
    calls.append(ToolInvocation("review_delivery", {}, call_id="review", result=json.loads(json.dumps(acknowledgement))))
    assert await control.current(calls, ctx) is not None
    assert await LeadDeliveryReview().current(calls, ctx) is None
    restored_result = SubagentResult(profile="lead", subagent_id="sub_restored", ok=True, final_answer="Old result.", tool_invocations=calls)
    assert restored_result.reviewed_delivery_complete is False
    assert delivery_summary_input(restored_result) == {"_delivery_completion": "complete"}


@pytest.mark.parametrize("with_tools", [False, True])
async def test_lead_retains_missing_requirement_without_business_failure(collab, monkeypatch, tmp_path, with_tools):
    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "1")
    requests = 0

    async def provider(request):
        nonlocal requests
        requests += 1
        if with_tools and requests == 1:
            return LLMResponse(content="", tool_calls=[ToolCall(id="calculate", name="subagent_spawn", arguments={})])
        if requests == (2 if with_tools else 1):
            review = {
                "requirements": [{"requirement": "Required profit needs cost data", "status": "unfulfilled", "evidence_call_ids": []}],
                "issues": [],
            }
            return LLMResponse(
                content="", tool_calls=[ToolCall(id="review", name="review_delivery", arguments={"payload": {"delivery_review": review}})]
            )
        return LLMResponse(content="Revenue is retained. Required profit is missing; provide costs.")

    harness = RunnerFixture(collab, provider)

    async def success(args, ctx):
        return {"ok": True, "rows": [[4200]]}

    from bowhead_core.events import TurnEventBus
    from bowhead_core.turn_log_store import TurnLogStore

    store = TurnLogStore(tmp_path / "no-failure-partial.db")
    await store.initialize()
    live = []

    async def persist(event):
        await store.record(turn_id=event.turn_id, event_type=event.event_type, payload=event.payload)
        live.append(event)

    harness.bus = TurnEventBus(log_sink=persist, persist_before_live=True)
    harness.register("subagent_spawn", success)
    register_subagent_return_tool(harness.registry)
    result = await harness.run(collab.lead, tool_deny=_LEAD_TOOL_DENY)
    assert not harness.provider.failures
    assert result.completion == "partial"
    assert not result.reviewed_delivery_complete
    assert delivery_summary_input(result) == {"_delivery_completion": "partial"}
    assert "Required profit" in result.final_answer
    from bowhead_core.agents.lead_orchestrator import _emit_event

    await _emit_event(harness.bus, collab.worker.turn_id, "done", {"status": "completed", **delivery_summary_input(result)})
    done = next(event.payload for event in live if event.event_type == "done")
    assert done["step_outcome"]["answer_affected"] is True
    assert "_delivery_completion" not in done
    saved = await store.list_events(collab.worker.turn_id)
    assert [(event.event_type, event.payload) for event in saved] == [(event.event_type, event.payload) for event in live]


def test_revision_scope_question_is_not_undelivered_work():
    """The refusal asks Lead to let the user choose; asking ends the Turn without review."""
    from bowhead_core.tool_delivery_review import failed_calls, requires_delivery_review

    scope = {"error_kind": "invalid_args", "reason_code": "revise_scope_unresolved", "path": "revise_scope"}
    question = ToolInvocation(tool_name="subagent_spawn", arguments={}, result=scope, call_id="revise-1")
    assert failed_calls([question]) == {} and not requires_delivery_review([question])
    # Other refused dispatches and other Tools claiming the same code still need review.
    invalid = ToolInvocation(tool_name="subagent_spawn", arguments={}, result={"error_kind": "invalid_args"}, call_id="spawn-1")
    forged = ToolInvocation(tool_name="teammcp.lookup", arguments={}, result=dict(scope), call_id="mcp-1")
    assert set(failed_calls([question, invalid, forged])) == {"spawn-1", "mcp-1"}


@pytest.mark.parametrize("citable", [True, False], ids=["stated_gap", "unreviewed_helper"])
async def test_a_partial_helper_is_delivered_with_its_gap_named(collab, monkeypatch, citable):
    """Regression check N1: the report was delivered and one preference was not; the answer names that gap."""
    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "1")
    requests = 0
    reviewed: list[bool] = []
    answer = "The HTML report is ready for your meeting."

    async def spawn(args, ctx):
        result = {"ok": True, "completion": "partial", "delivered": "payload", "final_answer": "Report delivered."}
        if citable:
            result["partial_delivery"] = {"unfulfilled": ["Sort stores by province"]}
        return result

    async def provider(request):
        nonlocal requests
        requests += 1
        if requests == 1:
            return LLMResponse(content="", tool_calls=[ToolCall(id="helper", name="subagent_spawn", arguments={"profile": "compute"})])
        guidance = [message.content for message in request.messages if message.role == "user" and "review_context (JSON data): " in message.content]
        if guidance and not reviewed:
            reviewed.append(True)
            context = json.loads(guidance[-1].split("review_context (JSON data): ", 1)[1])
            helper = context["failed_calls"][0]
            assert helper.get("citable", False) is citable
            review = {
                "requirements": [
                    {"requirement": "HTML report for the meeting", "status": "fulfilled", "evidence_call_ids": [helper["call_id"]]},
                    {"requirement": "Sort stores by province.", "status": "unfulfilled", "evidence_call_ids": []},
                ],
                "issues": [{"call_id": helper["call_id"], "resolution": "unfulfilled", "evidence_call_ids": [], "explanation": "No province field."}],
            }
            return LLMResponse(
                content="", tool_calls=[ToolCall(id="review", name="review_delivery", arguments={"payload": {"delivery_review": review}})]
            )
        return LLMResponse(content=answer)

    harness = RunnerFixture(collab, provider)
    harness.register("subagent_spawn", spawn)
    register_subagent_return_tool(harness.registry)
    result = await harness.run(collab.lead, tool_deny=_LEAD_TOOL_DENY)
    assert not harness.provider.failures, harness.provider.failures
    assert result.completion == "partial" and not result.reviewed_delivery_complete
    assert delivery_summary_input(result) == {"_delivery_completion": "partial"}
    generic = chrome_text("delivery_unverified", "en-US")
    if citable:
        assert result.final_answer == f"{answer}\n\nNot completed: Sort stores by province."
    else:
        assert result.final_answer.startswith(answer) and result.final_answer.endswith(generic)


async def test_unconfirmed_gaps_are_listed_in_the_notice_not_as_bare_lines(collab, monkeypatch):
    """An accepted review leaves an empty helper delivery unfulfilled; its gaps appear once, labeled.

    A reproduced task: the requirements were appended as bare lines before the generic notice.
    """
    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "1")
    requests = 0
    reviewed: list[bool] = []
    answer = "The connected source has no sales measure, so neither result could be computed."
    gaps = ["Monthly sales for 2026", "Store ranking by sales."]

    async def spawn(args, ctx):
        return {"ok": True, "completion": "partial", "delivered": "none", "final_answer": ""}

    async def provider(request):
        nonlocal requests
        requests += 1
        if requests == 1:
            return LLMResponse(content="", tool_calls=[ToolCall(id="helper", name="subagent_spawn", arguments={"profile": "compute"})])
        guidance = [message.content for message in request.messages if message.role == "user" and "review_context (JSON data): " in message.content]
        if guidance and not reviewed:
            reviewed.append(True)
            context = json.loads(guidance[-1].split("review_context (JSON data): ", 1)[1])
            helper = context["failed_calls"][0]
            assert not helper.get("citable", False)
            review = {
                "requirements": [{"requirement": gap, "status": "unfulfilled", "evidence_call_ids": []} for gap in gaps],
                "issues": [{"call_id": helper["call_id"], "resolution": "unfulfilled", "evidence_call_ids": [], "explanation": "No sales measure."}],
            }
            return LLMResponse(
                content="", tool_calls=[ToolCall(id="review", name="review_delivery", arguments={"payload": {"delivery_review": review}})]
            )
        return LLMResponse(content=answer)

    harness = RunnerFixture(collab, provider)
    harness.register("subagent_spawn", spawn)
    register_subagent_return_tool(harness.registry)
    result = await harness.run(collab.lead, tool_deny=_LEAD_TOOL_DENY)
    assert not harness.provider.failures, harness.provider.failures
    assert result.completion == "partial" and not result.reviewed_delivery_complete
    assert result.final_answer == (
        f"{answer}\n\nThese requested items could not be confirmed as complete: Monthly sales for 2026; Store ranking by sales. "
        "Before relying on the result, check the limitations stated in the answer and the run's steps."
    )


@pytest.mark.parametrize("parallel", [False, True], ids=["serial", "parallel"])
@pytest.mark.parametrize("case", ["reviews_first", "helper_failed", "feature_off"])
async def test_a_note_after_a_helper_states_that_the_final_reply_waits_for_the_review(collab, monkeypatch, parallel, case):
    """docs/sprints/answer-written-twice-2026-11-25: Lead learned that its reply waits for the delivery review only
    when its written answer was withdrawn, so it wrote the answer twice in 243 of 244 helper Turns on 116. A note
    after a successful helper's result now states it with the evidence IDs, so a Lead that reviews first answers once.

    Mutation: drop the note, or its review context → this test fails.
    """
    from bowhead_router.runtime_notes import FINAL_REPLY_REVIEW_NOTE_NAME

    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "0" if case == "feature_off" else "1")
    monkeypatch.setenv("BOWHEAD_TOOL_FINDING_ENABLED", "0")
    monkeypatch.setenv("BOWHEAD_CHI_PARALLEL_EXEC", "1" if parallel else "0")
    answer = "Revenue is 4200."
    requests, bounces = 0, 0
    notes: list[str] = []

    async def spawn(args, ctx):
        if case == "helper_failed":
            return {"ok": False, "error": "helper failed", "error_kind": "tool_execution_failed"}
        return {"ok": True, "final_answer": answer}

    async def provider(request):
        nonlocal requests, bounces
        requests += 1
        if requests == 1:
            return LLMResponse(
                content="",
                tool_calls=[ToolCall(id=f"helper-{i}", name="subagent_spawn", arguments={"profile": f"p{i}", "task": "Revenue."}) for i in range(2)],
            )
        bounces = sum(1 for message in request.messages if message.role == "user" and "review_context (JSON data): " in message.content)
        notes[:] = [message.content for message in request.messages if message.role == "user" and message.name == FINAL_REPLY_REVIEW_NOTE_NAME]
        reviewed = any(message.role == "tool" and message.name == "review_delivery" for message in request.messages)
        if notes and not reviewed:
            ids = [item["call_id"] for item in json.loads(notes[-1].split(" review_context: ", 1)[1])["successful_calls"]]
            review = {"requirements": [{"requirement": "Revenue", "status": "fulfilled", "evidence_call_ids": ids}], "issues": []}
            return LLMResponse(
                content="", tool_calls=[ToolCall(id="review", name="review_delivery", arguments={"payload": {"delivery_review": review}})]
            )
        return LLMResponse(content=answer)

    harness = RunnerFixture(collab, provider)
    harness.register("subagent_spawn", spawn)
    try:
        result = await asyncio.wait_for(harness.run(collab.lead, tool_deny=_LEAD_TOOL_DENY, task="Report revenue."), 15)
        assert not harness.provider.failures, harness.provider.failures
        if case == "reviews_first":
            assert len(notes) == 1, "One note after the batch of helper results"
            note = notes[-1]
            assert note.startswith("Your final reply to the user after this delegation is delivered only after review_delivery is accepted")
            context = json.loads(note.split(" review_context: ", 1)[1])
            spawn_ids = {inv.call_id for inv in result.tool_invocations if inv.tool_name == "subagent_spawn"}
            assert context["failed_calls"] == [] and {item["call_id"] for item in context["successful_calls"]} == spawn_ids
            assert result.ok and result.completion == "complete" and result.final_answer.startswith(answer)
            assert (requests, bounces) == (3, 0), "Reviewed first, answered once, never bounced"
        else:
            assert notes == []
    finally:
        await harness.bus.close()


def test_the_final_reply_review_note_is_turn_local() -> None:
    from bowhead_core.context_hygiene import MESSAGE_KIND_POLICY
    from bowhead_router.runtime_notes import FINAL_REPLY_REVIEW_NOTE_NAME, model_messages
    from bowhead_router.types import Message

    assert MESSAGE_KIND_POLICY[FINAL_REPLY_REVIEW_NOTE_NAME] == "turn_local"
    projected = model_messages([Message(role="user", name=FINAL_REPLY_REVIEW_NOTE_NAME, content="Your final reply …")])
    assert projected[0].name is None and projected[0].content == "[Bowhead runtime note — not a message from the user.]\nYour final reply …"


# ─── Chat running state slice 2 (R2.4): the file Lead names for the reader ───────────────────────────────


def _deliverable(art_id, *, lineage=None, version=1, kind="deliverable"):
    from types import SimpleNamespace

    return SimpleNamespace(id=art_id, kind=kind, lineage_id=lineage, version_no=version)


def _store_ctx(artifacts=None, *, error=False):
    from types import SimpleNamespace

    async def list_deliverables_for_turn(turn_id):
        assert turn_id == "t_open"
        if error:
            raise RuntimeError("store unavailable")
        return list(artifacts or [])

    return SimpleNamespace(turn_id="t_open", artifact_store=SimpleNamespace(list_deliverables_for_turn=list_deliverables_for_turn))


def test_only_the_leads_review_asks_which_file_to_open(monkeypatch):
    from bowhead_core.tool_delivery_review import OPEN_FOR_READER_FIELD, LeadDeliveryReview, terminal_review_schema
    from bowhead_core.tool_registry import ToolSchema

    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "1")
    review = LeadDeliveryReview().tool_spec().schema.input_schema["properties"]["payload"]["properties"]["delivery_review"]
    assert OPEN_FOR_READER_FIELD in review["properties"]
    assert OPEN_FOR_READER_FIELD in review["required"]
    helper = terminal_review_schema(
        ToolSchema(
            name="subagent_return",
            description="",
            input_schema={"type": "object", "properties": {"payload": {"type": "object", "properties": {}}}},
        ),
        "payload",
    )
    helper_review = helper.input_schema["properties"]["payload"]["properties"]["delivery_review"]
    assert OPEN_FOR_READER_FIELD not in helper_review["properties"]


@pytest.mark.parametrize("value", [None, "", "   ", 7])
async def test_no_choice_opens_nothing_and_drops_nothing(value):
    from bowhead_core.tool_delivery_review import normalized_open_for_reader

    assert await normalized_open_for_reader(value, _store_ctx([_deliverable("art_deck")])) == ("", False)


async def test_a_delivered_file_opens_at_its_newest_version_in_the_turn():
    from bowhead_core.tool_delivery_review import normalized_open_for_reader

    ctx = _store_ctx([_deliverable("art_v1", lineage="art_v1"), _deliverable("art_v2", lineage="art_v1", version=2)])
    assert await normalized_open_for_reader("art_v2", ctx) == ("art_v2", False)
    assert await normalized_open_for_reader(" art_v1 ", ctx) == ("art_v2", False)


@pytest.mark.parametrize(
    "artifacts, error",
    [
        ([_deliverable("art_other")], False),  # not a delivered file of this Turn
        ([_deliverable("art_preview", kind="deck_preview")], False),  # a slide preview image, not a file to open
        ([], True),  # the store failed: never blocks the review
    ],
)
async def test_an_unusable_choice_is_dropped(artifacts, error):
    from bowhead_core.tool_delivery_review import normalized_open_for_reader

    chosen = "art_preview" if artifacts and artifacts[0].kind == "deck_preview" else "art_work_csv"
    assert await normalized_open_for_reader(chosen, _store_ctx(artifacts, error=error)) == ("", True)


async def test_the_review_keeps_the_choice_and_says_when_it_was_dropped_without_refusing(monkeypatch):
    from bowhead_core.tool_delivery_review import OPEN_FOR_READER_DROPPED_FACT, LeadDeliveryReview

    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "1")
    calls = [ToolInvocation("subagent_spawn", {"profile": "compute"}, call_id="spawn", result={"ok": True})]
    monkeypatch.setattr("bowhead_core.agents._lead_context.run_invocations", lambda ctx: calls)
    ctx = _store_ctx([_deliverable("art_page")])

    def review(choice):
        return {
            "payload": {
                "delivery_review": {
                    "requirements": [{"requirement": "Deliver the page", "status": "fulfilled", "evidence_call_ids": ["spawn"]}],
                    "issues": [],
                    "open_for_reader": choice,
                }
            }
        }

    control = LeadDeliveryReview()
    accepted = await control.tool_spec().handler(review("art_page"), ctx)
    assert accepted["ok"] is True and "open_for_reader" not in accepted
    assert (await control.current(calls, ctx))["open_for_reader"] == "art_page"

    dropped = await control.tool_spec().handler(review("art_scratch.csv"), ctx)
    assert dropped["ok"] is True
    assert dropped["open_for_reader"] == OPEN_FOR_READER_DROPPED_FACT
    assert "art_scratch.csv" not in json.dumps(dropped)
    assert (await control.current(calls, ctx))["open_for_reader"] == ""


def test_the_final_payload_keeps_the_choice_only_for_a_file_the_answer_shows():
    from bowhead_core.agents.lead_orchestrator import open_for_reader_in

    items = [{"kind": "chart", "id": "sec_1"}, {"kind": "file", "id": "art_page"}, {"kind": "image", "id": "art_png"}]
    assert open_for_reader_in("art_page", items) == "art_page"
    assert open_for_reader_in("art_png", items) == "art_png"
    assert open_for_reader_in("sec_1", items) == ""
    assert open_for_reader_in("art_draft", items) == ""
    assert open_for_reader_in("art_page", None) == ""


# ─── Office comments (tech design §9): each comment's outcome as the review states it ──────────────


def test_only_the_leads_review_offers_comment_outcomes_and_never_requires_them(monkeypatch):
    from bowhead_core.tool_delivery_review import COMMENT_OUTCOMES_FIELD, LeadDeliveryReview

    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "1")
    review = LeadDeliveryReview().tool_spec().schema.input_schema["properties"]["payload"]["properties"]["delivery_review"]
    assert review["properties"][COMMENT_OUTCOMES_FIELD]["items"]["properties"]["status"]["enum"] == ["done", "partial", "not_done"]
    assert COMMENT_OUTCOMES_FIELD not in review["required"]


async def test_the_review_keeps_well_formed_outcomes_and_never_refuses_for_them(monkeypatch):
    from bowhead_core.tool_delivery_review import LeadDeliveryReview

    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "1")
    calls = [ToolInvocation("subagent_spawn", {"profile": "compute"}, call_id="spawn", result={"ok": True})]
    monkeypatch.setattr("bowhead_core.agents._lead_context.run_invocations", lambda ctx: calls)
    ctx = _store_ctx([_deliverable("art_deck")])
    outcomes = [
        {"file": "art_deck", "n": 1, "status": "done", "explanation": "标题已改。"},
        {"file": "art_deck", "n": 1, "status": "not_done", "explanation": "repeat"},  # only the first per comment
        {"file": "art_deck", "n": 2, "status": "partial", "explanation": "x " * 300},
        {"file": "art_deck", "n": "3", "status": "done", "explanation": ""},  # malformed: dropped
        {"file": "art_deck", "n": 4, "status": "maybe", "explanation": ""},
        "not an object",
    ]
    review = {
        "payload": {
            "delivery_review": {
                "requirements": [{"requirement": "Apply the comments", "status": "fulfilled", "evidence_call_ids": ["spawn"]}],
                "issues": [],
                "open_for_reader": "",
                "comment_outcomes": outcomes,
            }
        }
    }

    control = LeadDeliveryReview()
    accepted = await control.tool_spec().handler(review, ctx)

    assert accepted["ok"] is True
    kept = (await control.current(calls, ctx))["comment_outcomes"]
    assert [(item["n"], item["status"]) for item in kept] == [(1, "done"), (2, "partial")]
    assert kept[0]["explanation"] == "标题已改。" and len(kept[1]["explanation"]) == 200


async def test_the_review_takes_outcomes_sent_beside_delivery_review(monkeypatch):
    """116, 1.8.32: outcomes beside delivery_review were refused, and the retry dropped them."""
    from bowhead_core.tool_delivery_review import LeadDeliveryReview

    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "1")
    calls = [ToolInvocation("subagent_spawn", {"profile": "compute"}, call_id="spawn", result={"ok": True})]
    monkeypatch.setattr("bowhead_core.agents._lead_context.run_invocations", lambda ctx: calls)
    ctx = _store_ctx([_deliverable("art_deck")])
    review = {
        "payload": {
            "comment_outcomes": [{"file": "art_deck", "n": 1, "status": "done", "explanation": "汇报人已填上。"}],
            "open_for_reader": "art_deck",
            "delivery_review": {
                "requirements": [{"requirement": "Apply the comments", "status": "fulfilled", "evidence_call_ids": ["spawn"]}],
                "issues": [],
            },
        }
    }

    control = LeadDeliveryReview()
    accepted = await control.tool_spec().handler(review, ctx)

    assert accepted["ok"] is True
    current = await control.current(calls, ctx)
    assert [(item["n"], item["status"]) for item in current["comment_outcomes"]] == [(1, "done")]
    assert current["open_for_reader"] == "art_deck"


def test_review_fields_inside_delivery_review_win_over_a_copy_beside_it():
    from bowhead_core.tool_delivery_review import with_review_fields_inside

    inside = [{"file": "art_deck", "n": 1, "status": "done", "explanation": "inside"}]
    payload = {"comment_outcomes": [], "delivery_review": {"comment_outcomes": inside}, "other": 1}
    assert with_review_fields_inside(payload) == {"other": 1, "delivery_review": {"comment_outcomes": inside}}
    assert with_review_fields_inside({"comment_outcomes": []}) == {"comment_outcomes": []}
    assert with_review_fields_inside(None) is None
