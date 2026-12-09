"""Reviewed helper observations use the caller's existing review and evidence scope."""

import json
from dataclasses import replace
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from bowhead_core.events import OrchestratorEvent
from bowhead_core.subagent import PROFILES, SubagentResult, _materialize_system_profile_snapshot, register_subagent_tool
from bowhead_core.subagent_return_tool import register_subagent_return_tool
from bowhead_core.tool_delivery_review import (
    ReviewedDeliveryResult,
    delivery_summary_input,
    failed_calls,
    requires_delivery_review,
    review_guidance,
)
from bowhead_core.tool_outcome import classify_tool_outcome
from bowhead_core.tool_registry import ToolExecutionContext, build_default_registry
from bowhead_core.types import ToolInvocation
from test_agent_collaboration_runner import RunnerFixture, receipts
from test_agent_collaboration_runner import collab as collab

from bowhead_router import LLMResponse, ToolCall

pytestmark = pytest.mark.integration


async def test_native_helper_review_sets_only_current_run_witness(collab, monkeypatch):
    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "1")
    requests = 0

    async def rejected(args, ctx):
        return {"ok": False, "error_kind": "invalid_input"}

    async def provider(request):
        nonlocal requests
        requests += 1
        if requests == 1:
            return LLMResponse(content="", tool_calls=[ToolCall(id="rejected", name="probe", arguments={})])
        payload = {"delivery_surface": "chat", "exec_summary": "The requested invalid probe input was rejected."}
        if requests == 3:
            context = next(item["review_context"] for item in receipts(request) if "review_context" in item)
            failed = context["failed_calls"][0]["call_id"]
            payload["delivery_review"] = {
                "requirements": [
                    {
                        "requirement": "Observe the requested rejection",
                        "expected_outcome": "failure",
                        "status": "fulfilled",
                        "evidence_call_ids": [failed],
                    }
                ],
                "issues": [
                    {
                        "call_id": failed,
                        "resolution": "expected",
                        "evidence_call_ids": [failed],
                        "explanation": "The requested invalid input was rejected before the probe handler performed business work.",
                    }
                ],
            }
        return LLMResponse(content="", tool_calls=[ToolCall(id=f"return-{requests}", name="subagent_return", arguments={"payload": payload})])

    harness = RunnerFixture(collab, provider)
    harness.register("probe", rejected)
    register_subagent_return_tool(harness.registry)
    result = await harness.run(collab.requester)
    assert not harness.provider.failures, harness.provider.failures
    assert requests == 3 and result.ok and result.completion == "complete"
    assert result.reviewed_delivery_complete is True
    assert len(failed_calls(result.tool_invocations)) == 1


@pytest.mark.parametrize("kind", ["reviewed", "plain", "partial", "unknown"])
async def test_native_spawn_marks_reviewed_failures_without_reclassifying_delegation(kind):
    class Child:
        async def run(self, **kwargs):
            return SubagentResult(
                profile="compute",
                subagent_id="sub_child",
                ok=True,
                final_answer="The requested observation was delivered.",
                payload={"delivery_surface": "chat", "exec_summary": "The requested observation was delivered."},
                completion="partial" if kind == "partial" else "complete",
                ordinary_completion_reason="tool_unknown" if kind == "unknown" else "completed",
                reviewed_delivery_complete=kind != "plain",
                tool_invocations=[ToolInvocation("bi_query", {}, call_id="child_failed", result={"ok": False})],
            )

    registry = build_default_registry()
    register_subagent_tool(registry)
    context = ToolExecutionContext(
        workspace_id="ws_test", member_uid="m", user_id="u", turn_id="t", datarc=None, subagent_runner=Child(), parent_bus=SimpleNamespace(emit=_emit)
    )
    invocation = await registry.execute("subagent_spawn", {"profile": "compute", "task": "Observe rejection", "delegation_role": "helper"}, context)
    assert invocation.error is None
    assert isinstance(invocation.result, ReviewedDeliveryResult) is (kind == "reviewed")
    assert ("_chat_direct_delivery" in invocation.result) is False
    assert classify_tool_outcome(invocation.result).state == ("partial" if kind == "partial" else "success")
    assert requires_delivery_review([invocation]) is (kind in {"reviewed", "partial"})
    assert not requires_delivery_review([ToolInvocation("subagent_spawn", {}, call_id="plain", result=dict(ReviewedDeliveryResult(ok=True)))])


async def _emit(event):
    return None


@pytest.mark.parametrize("budget_enabled", [False, True])
@pytest.mark.parametrize("retained_source", [False, True])
async def test_lead_reviews_current_delegation_observation_and_preserves_raw_child_failure(collab, monkeypatch, budget_enabled, retained_source):
    from bowhead_core.agents.lead_orchestrator import _LEAD_TOOL_DENY, _emit_event

    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "1")
    monkeypatch.setenv("BOWHEAD_PSI_CAP_ENABLED", "1" if budget_enabled else "0")
    requests = 0
    live = []

    async def child(args, context):
        if retained_source:
            context.knowledge_source_uses["kbf_retained"] = "generation_current"
        for event, payload in [
            ("step_started", {"step_id": "child_query", "tool_name": "bi_query", "subagent_id": "child"}),
            ("step_done", {"step_id": "child_query", "tool_name": "bi_query", "subagent_id": "child", "state": "failure"}),
            ("lead.subagent_summary", {"subagent_id": "child", "profile": "compute", "status": "succeeded_with_warnings"}),
        ]:
            await context.parent_bus.emit(OrchestratorEvent(event_type=event, turn_id=context.turn_id, payload=payload))
        return ReviewedDeliveryResult(ok=True, final_answer="The requested rejection was observed.", padding="x" * 6000)

    async def provider(request):
        nonlocal requests
        requests += 1
        if requests == 1:
            return LLMResponse(content="", tool_calls=[ToolCall(id="delegation", name="subagent_spawn", arguments={})])
        if requests == 2:
            return LLMResponse(content="The requested rejection was observed.")
        if requests == 3:
            guidance = next(message.content for message in request.messages if "review_context (JSON data): " in message.content)
            context = json.loads(guidance.split("review_context (JSON data): ", 1)[1])
            assert not context["failed_calls"]
            success = context["successful_calls"][0]["call_id"]
            assert "child_failed" not in guidance
            review = {
                "requirements": [
                    {
                        "requirement": "Observe the requested rejection",
                        "status": "fulfilled",
                        "expected_outcome": "success",
                        "evidence_call_ids": [success],
                    }
                ],
                "issues": [],
            }
            return LLMResponse(
                content="", tool_calls=[ToolCall(id="review", name="review_delivery", arguments={"payload": {"delivery_review": review}})]
            )
        return LLMResponse(content="The requested rejection was observed.")

    harness = RunnerFixture(collab, provider)
    harness.register("subagent_spawn", child)
    register_subagent_return_tool(harness.registry)
    from bowhead_core.events import TurnEventBus

    async def collect(event):
        live.append(event)

    harness.bus = TurnEventBus(log_sink=collect, persist_before_live=True)
    context_changes = {}
    if retained_source:
        from bowhead_core.agent_knowledge_policy import KnowledgeScope

        worker = collab.worker
        source = SimpleNamespace(
            file_id="kbf_retained",
            team_id=worker.team_id,
            scope="space",
            scope_id=worker.workspace_id,
            soft_deleted_at=None,
            active_generation_id="generation_current",
        )
        context_changes = {
            "knowledge_scope": KnowledgeScope(
                schema_version=1,
                user_id=worker.user_id,
                team_id=worker.team_id,
                workspace_id=worker.workspace_id,
                file_ids=(source.file_id,),
                bindings=(),
            ),
            "knowledge_source_uses": {source.file_id: source.active_generation_id},
            "kb_files_store": SimpleNamespace(get=AsyncMock(return_value=source)),
            "kb_file_authorizer": AsyncMock(return_value=True),
        }
    result = await harness.run(collab.lead, tool_deny=_LEAD_TOOL_DENY, context_changes=context_changes)
    assert not harness.provider.failures, harness.provider.failures
    assert requests == 4 and result.completion == "complete" and result.reviewed_delivery_complete
    original = result.tool_invocations[0]
    assert classify_tool_outcome(original.result).state == "success"
    if retained_source:
        assert original.result["knowledge_provenance"]["sources"] == {"kbf_retained": "generation_current"}
    assert not failed_calls(result.tool_invocations)
    if budget_enabled:
        assert isinstance(original.result_full, ReviewedDeliveryResult)
    await _emit_event(harness.bus, collab.worker.turn_id, "done", {"status": "completed", **delivery_summary_input(result)})
    done = next(event.payload for event in live if event.event_type == "done")
    assert done["step_outcome"]["answer_affected"] is False
    assert done["step_outcome"]["issue_steps"] == 1
    assert done["step_outcome"]["unresolved_steps"] == 1
    assert "_delivery_completion" not in done


def test_readback_guidance_names_original_granted_python_binding():
    calls = [ToolInvocation("bi_query", {}, call_id="mixed", result={"ok": True, "completion": "partial"})]
    guidance = review_guidance(calls)
    assert 'inputs={"rows":{"artifact_id":"<original reference>"}}' in guidance
    assert "INPUTS['rows']['path']" in guidance
    assert "without querying BI again" in guidance
    assert "Never cite child call IDs" in guidance


def test_checkpoint_codec_does_not_restore_current_native_review_authority():
    from bowhead_core.subagent_resume import decode_material, encode_material
    from bowhead_core.tool_outcome import invocation_result
    from bowhead_router.types import Message

    result = ReviewedDeliveryResult(ok=True, final_answer="A prior observation.")
    invocation = ToolInvocation("subagent_spawn", {}, call_id="dispatch", result=result)
    invocation.result_full = result
    messages = [
        Message(role="user", content="Observe the rejection."),
        Message(role="assistant", content="", tool_calls=[ToolCall(id="dispatch", name="subagent_spawn", arguments={})]),
        Message(role="tool", name="subagent_spawn", tool_call_id="dispatch", content=json.dumps(result)),
    ]
    assert requires_delivery_review([invocation])
    encoded, _ = encode_material(messages, [], max_sealed=600_000)
    restored = decode_material(encoded).messages
    assert len(restored) == 3
    replayed_result = json.loads(restored[-1].content)
    replayed = ToolInvocation("subagent_spawn", {}, call_id=restored[-1].tool_call_id, result=replayed_result)
    assert not isinstance(invocation_result(replayed), ReviewedDeliveryResult)
    assert not requires_delivery_review([replayed])


@pytest.mark.parametrize("valid", [True, False], ids=["accepted_review", "rejection_limit"])
async def test_a_partial_helper_carries_the_gaps_of_its_accepted_review(collab, monkeypatch, valid):
    """Regression check N1: only a review the runner can revalidate yields gaps the caller may cite."""
    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "1")
    requests = 0

    async def probe(args, ctx):
        # The fixture's helper may call only "probe": one call is rejected, the other returns the table.
        return {"ok": False, "error_kind": "invalid_input"} if args.get("province") else {"ok": True, "rows": [[4200]]}

    async def provider(request):
        nonlocal requests
        requests += 1
        if requests == 1:
            return LLMResponse(
                content="",
                tool_calls=[ToolCall(id="rejected", name="probe", arguments={"province": True}), ToolCall(id="table", name="probe", arguments={})],
            )
        payload = {"delivery_surface": "chat", "exec_summary": "The store table is delivered; the province order is not.", "completion": "partial"}
        context = next((item["review_context"] for item in _json_receipts(request) if "review_context" in item), None)
        if context is not None:
            failed = context["failed_calls"][0]["call_id"]
            success = [item["call_id"] for item in context["successful_calls"] if item["tool"] == "probe"]
            payload["delivery_review"] = {
                "requirements": [
                    {"requirement": "Store table", "status": "fulfilled", "evidence_call_ids": success if valid else [failed]},
                    {"requirement": "Sort stores by province", "status": "unfulfilled", "evidence_call_ids": []},
                ],
                "issues": [{"call_id": failed, "resolution": "unfulfilled", "evidence_call_ids": [], "explanation": "No province field."}],
            }
        return LLMResponse(content="", tool_calls=[ToolCall(id=f"return-{requests}", name="subagent_return", arguments={"payload": payload})])

    harness = RunnerFixture(collab, provider)
    harness.register("probe", probe)
    register_subagent_return_tool(harness.registry)
    result = await harness.run(collab.requester)
    assert not harness.provider.failures, harness.provider.failures
    assert result.ok and result.completion == "partial"
    assert result.reviewed_gaps == (("Sort stores by province",) if valid else None)


_CHAT_PAYLOAD = {"delivery_surface": "chat", "exec_summary": "The store table is delivered."}


@pytest.mark.parametrize(
    ("case", "payload", "expected"),
    [
        ("citable", _CHAT_PAYLOAD, {"unfulfilled": ["Sort stores by province"]}),
        # B3: a partial return without a trusted review still delivered; its gaps are in its summary and caveats.
        ("unreviewed", _CHAT_PAYLOAD, {"unfulfilled": [], "gaps_named": False}),
        ("complete", _CHAT_PAYLOAD, None),
        ("unreviewed_nothing_delivered", {"exec_summary": ""}, None),
        ("unreviewed_bail", {"exec_summary": "", "error": {"kind": "domain_mismatch", "message": "No province field."}}, None),
    ],
)
async def test_the_spawn_result_names_a_partial_helper_gaps_and_is_not_delivered_directly(case, payload, expected):
    class Child:
        async def run(self, **kwargs):
            return SubagentResult(
                profile="compute",
                subagent_id="sub_child",
                ok=True,
                final_answer="The store table is delivered." if payload is _CHAT_PAYLOAD else "",
                payload=dict(payload),
                completion="complete" if case == "complete" else "partial",
                ordinary_completion_reason="completed",
                reviewed_gaps=("Sort stores by province",) if case == "citable" else None,
                tool_invocations=[],
            )

    registry = build_default_registry()
    register_subagent_tool(registry)
    context = ToolExecutionContext(
        workspace_id="ws_test", member_uid="m", user_id="u", turn_id="t", datarc=None, subagent_runner=Child(), parent_bus=SimpleNamespace(emit=_emit)
    )
    invocation = await registry.execute("subagent_spawn", {"profile": "compute", "task": "Store table", "delegation_role": "primary"}, context)
    assert invocation.error is None
    if case.startswith("unreviewed_"):  # The ok=true delivery branch, which a bail or an empty delivery leaves uncitable.
        assert invocation.result["ok"] is True and (invocation.result.get("delivered") == "none" or invocation.result.get("bail")), invocation.result
    assert invocation.result.get("partial_delivery") == expected
    assert ("partial_delivery.unfulfilled" in invocation.result.get("directive", "")) is (case == "citable")
    assert ("without a validated list of what is missing" in invocation.result.get("directive", "")) is (case == "unreviewed")
    assert ("_chat_direct_delivery" in invocation.result) is (case == "complete"), "Lead reviews a partial helper answer"


def _json_receipts(request):
    """Tool results that are JSON objects; plain-text tool messages are skipped."""
    items = []
    for message in request.messages:
        if message.role == "tool":
            try:
                item = json.loads(message.content)
            except ValueError:
                continue
            if isinstance(item, dict):
                items.append(item)
    return items


@pytest.mark.parametrize("outcome", ["recovered", "stated_gap"])
async def test_a_helper_that_closes_in_plain_text_reviews_its_failed_call(collab, monkeypatch, outcome):
    """Coach on 116 (design §9): no subagent_return, one failed call, then a saved result.

    The closeout correction must name a review Tool the run has; the accepted review decides completion.
    """
    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "1")
    requests = 0
    attempts = 0
    corrections: list[str] = []

    async def save(args, ctx):
        nonlocal attempts
        attempts += 1
        return {"ok": False, "error_kind": "invalid_input", "error": "Pass the draft target."} if attempts == 1 else {"ok": True, "saved": True}

    async def provider(request):
        nonlocal requests
        requests += 1
        if requests in {1, 2}:
            return LLMResponse(content="", tool_calls=[ToolCall(id=f"save-{requests}", name="probe", arguments={"draft": "sad_1"})])
        guidance = [m.content for m in request.messages if m.role == "user" and "review_context (JSON data): " in m.content]
        if guidance and not corrections:
            corrections.append(guidance[-1])
            assert "review_delivery" in {tool.name for tool in request.tools}
            context = json.loads(guidance[-1].split("review_context (JSON data): ", 1)[1])
            failed = context["failed_calls"][0]["call_id"]
            saved = context["successful_calls"][0]["call_id"]
            requirements = [{"requirement": "Save the suggestion", "status": "fulfilled", "evidence_call_ids": [saved]}]
            if outcome == "stated_gap":
                requirements.append({"requirement": "Bind the Skill", "status": "unfulfilled", "evidence_call_ids": []})
            review = {
                "requirements": requirements,
                "issues": [{"call_id": failed, "resolution": "recovered", "evidence_call_ids": [saved], "explanation": "Saved on the retry."}],
            }
            return LLMResponse(
                content="", tool_calls=[ToolCall(id="review", name="review_delivery", arguments={"payload": {"delivery_review": review}})]
            )
        return LLMResponse(content="The suggestion is saved for you to review.")

    # Like Coach, this helper's Tools have no subagent_return, so it closes in plain text.
    profile = _materialize_system_profile_snapshot(collab.executions[collab.requester].definition, expected_name="compute")
    monkeypatch.setitem(PROFILES, "compute", replace(profile, tool_whitelist=tuple(t for t in profile.tool_whitelist if t != "subagent_return")))
    harness = RunnerFixture(collab, provider)
    harness.register("probe", save)
    # The spawning context keeps Lead's role; each helper call is dispatched as analyst (116, 2026-12-07).
    result = await harness.run(collab.requester, exact=False, context_changes={"role": "lead"})
    assert not harness.provider.failures, harness.provider.failures
    assert corrections and "Call review_delivery alone" in corrections[0] and "terminal payload" not in corrections[0]
    assert result.ok
    if outcome == "recovered":
        assert result.completion == "complete" and result.reviewed_gaps is None
    else:
        assert result.completion == "partial" and result.reviewed_gaps == ("Bind the Skill",)
