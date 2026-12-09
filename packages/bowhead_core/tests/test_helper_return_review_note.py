"""A helper whose run had a failed call learns before returning that the return needs the delivery review.

docs/sprints/helper-return-review-2026-12-08/spike.md: on 116 a helper learned it only from the refusal of its first
``subagent_return`` and wrote the whole payload again (23% of helper runs over 30 days).
"""

from __future__ import annotations

import json
from typing import Any

import pytest
from bowhead_core.context_hygiene import MESSAGE_KIND_POLICY
from bowhead_core.events import TurnEventBus
from bowhead_core.subagent import PROFILES, SubagentProfile, SubagentRunner
from bowhead_core.subagent_return_tool import register_subagent_return_tool
from bowhead_core.terminal_effect_contract import TOOL_EFFECT_NONE
from bowhead_core.tool_registry import ToolRegistry, ToolSpec
from bowhead_router.adapter import MockAdapter
from bowhead_router.registry import ProviderConfig, ProviderRegistry
from bowhead_router.router import AgentBinding, Router
from bowhead_router.runtime_notes import RETURN_REVIEW_NOTE_NAME, RUNTIME_NOTE_PREFIX, model_messages
from bowhead_router.types import Message
from test_datarc_selection import context

from bowhead_router import LLMChunk, LLMResponse, ToolCall, ToolSchema

PROFILE = "return-review-note-test"
FACT_HEAD = "A call in this run failed (review_context.failed_calls). subagent_return is accepted only when payload.delivery_review"


class _Adapter(MockAdapter):
    def __init__(self, reply: Any) -> None:
        super().__init__(provider_name="review-note-test")
        self.reply = reply
        self.requests: list[Any] = []

    async def invoke(self, request):  # type: ignore[override]
        self.requests.append(request)
        return self.reply(request)

    async def stream(self, request):  # type: ignore[override]
        response = await self.invoke(request)
        if response.content:
            yield LLMChunk(delta=response.content)
        for call in response.tool_calls:
            yield LLMChunk(tool_call_delta=call)
        yield LLMChunk(finish_reason=response.finish_reason, usage=response.usage)


def _notes(request: Any) -> list[str]:
    return [m.content for m in request.messages if m.role == "user" and m.name == RETURN_REVIEW_NOTE_NAME]


def _call(call_id: str, name: str, arguments: dict[str, Any]) -> LLMResponse:
    return LLMResponse(content="", tool_calls=[ToolCall(id=call_id, name=name, arguments=arguments)])


@pytest.fixture(params=[False, True], ids=["serial", "parallel"])
def helper(monkeypatch: pytest.MonkeyPatch, request: pytest.FixtureRequest) -> None:
    monkeypatch.setenv("BOWHEAD_CHI_PARALLEL_EXEC", "1" if request.param else "0")
    monkeypatch.setitem(
        PROFILES,
        PROFILE,
        SubagentProfile(
            name=PROFILE,
            llm_agent_type="analyst",
            tool_whitelist=("lookup", "subagent_return"),
            system_prompt="Look the value up and return it.",
            max_iterations=6,
        ),
    )


async def _run(reply: Any, *, fail_first: bool) -> tuple[Any, _Adapter]:
    attempts: list[int] = []

    async def lookup(arguments: dict[str, Any], ctx: Any) -> dict[str, Any]:
        attempts.append(1)
        if fail_first and len(attempts) == 1:
            return {"ok": False, "error_kind": "tool_execution_failed", "error": "upstream timed out"}
        return {"ok": True, "value": 42}

    registry = ToolRegistry()
    register_subagent_return_tool(registry)
    registry.register(
        ToolSpec(
            schema=ToolSchema(
                name="lookup", description="Look a value up.", input_schema={"type": "object", "properties": {"q": {"type": "string"}}}
            ),
            handler=lookup,
            effect_spec=TOOL_EFFECT_NONE,
        )
    )
    adapter = _Adapter(reply)
    providers = ProviderRegistry()
    providers.load([ProviderConfig(name="review-note-test", type="mock")])
    providers._adapters["review-note-test"] = adapter
    router = Router(providers)
    for name in ("lead", "analyst"):
        router.bind(AgentBinding(agent_type=name, primary=("review-note-test", "mock")))
    ctx = context()
    ctx.tool_view = registry
    result = await SubagentRunner(router=router, tool_registry=registry).run(
        profile_name=PROFILE, task="Find the value.", parent_turn_id=ctx.turn_id, parent_ctx=ctx, parent_bus=TurnEventBus()
    )
    return result, adapter


@pytest.mark.integration
@pytest.mark.parametrize("case", ["failed_then_recovered", "no_failure", "review_off"])
async def test_a_failed_call_is_followed_by_the_review_fact_and_the_first_return_carries_the_review(
    helper: None, monkeypatch: pytest.MonkeyPatch, case: str
) -> None:
    """Mutation: drop the note, its review context, or the failure condition → this test fails."""
    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "0" if case == "review_off" else "1")
    fail_first = case != "no_failure"

    def reply(request: Any) -> LLMResponse:
        step = len([m for m in request.messages if m.role == "assistant"])
        if step == 0:
            return _call("lookup-1", "lookup", {"q": "value"})
        if step == 1 and fail_first:
            return _call("lookup-2", "lookup", {"q": "value"})
        payload: dict[str, Any] = {"delivery_surface": "chat", "exec_summary": "The value is 42."}
        notes = _notes(request)
        if notes:
            review_context = json.loads(notes[-1].split(" review_context: ", 1)[1])
            # The note lists the calls up to the failing batch; the retry after it is in the transcript.
            successes = [item["call_id"] for item in review_context["successful_calls"]] + ["lookup-2"]
            payload["delivery_review"] = {
                "requirements": [{"requirement": "Find the value", "status": "fulfilled", "evidence_call_ids": successes}],
                "issues": [
                    {
                        "call_id": item["call_id"],
                        "resolution": "recovered",
                        "evidence_call_ids": successes,
                        "explanation": "Retried with the same arguments.",
                    }
                    for item in review_context["failed_calls"]
                ],
            }
        return _call(f"return-{step}", "subagent_return", {"payload": payload})

    result, adapter = await _run(reply, fail_first=fail_first)

    notes_seen = [_notes(request) for request in adapter.requests]
    returns = [inv for inv in result.tool_invocations if inv.tool_name == "subagent_return"]
    assert result.ok
    if case == "failed_then_recovered":
        # The note follows the failing batch, before the retry, and stays in the transcript once.
        assert [len(notes) for notes in notes_seen] == [0, 1, 1]
        note = notes_seen[1][0]
        assert note.startswith(FACT_HEAD)
        review_context = json.loads(note.split(" review_context: ", 1)[1])
        assert [item["call_id"] for item in review_context["failed_calls"]] == ["lookup-1"]
        assert review_context["successful_calls"] == []
        later = json.loads(notes_seen[2][0].split(" review_context: ", 1)[1])
        assert later == review_context, "The note records the batch it followed; the retry adds no second note"
        assert len(returns) == 1 and returns[0].error is None, "The first return carried the review and was accepted"
    else:
        assert all(notes == [] for notes in notes_seen)
        assert len(returns) == 1


@pytest.mark.unit
def test_the_return_review_note_is_turn_local_and_framed_as_a_runtime_note() -> None:
    assert MESSAGE_KIND_POLICY[RETURN_REVIEW_NOTE_NAME] == "turn_local"
    projected = model_messages([Message(role="user", name=RETURN_REVIEW_NOTE_NAME, content="A call in this run failed …")])
    assert projected[0].name is None and projected[0].content == RUNTIME_NOTE_PREFIX + "A call in this run failed …"


@pytest.mark.unit
def test_the_note_names_each_issue_resolution_the_return_schema_offers(monkeypatch: pytest.MonkeyPatch) -> None:
    """On 1.8.47 the note said only that a review was needed; first reviews then used `disclosed` for a lasting
    failure and were refused (docs/sprints/helper-return-review-2026-12-08/spike.md §9).

    Mutation: drop a resolution from the note, or add one to the schema without the note → this test fails.
    """
    from bowhead_core.tool_delivery_review import return_review_note, terminal_review_schema
    from bowhead_core.types import ToolInvocation

    monkeypatch.setenv("FEATURE_TOOL_DELIVERY_REVIEW", "1")
    registry = ToolRegistry()
    register_subagent_return_tool(registry)
    spec = registry.get("subagent_return")
    schema = terminal_review_schema(spec.schema, spec.terminal_payload_field)
    review = schema.input_schema["properties"]["payload"]["properties"]["delivery_review"]
    offered = review["properties"]["issues"]["items"]["properties"]["resolution"]["enum"]
    failed = ToolInvocation(tool_name="lookup", arguments={}, call_id="call-1", result={"ok": False, "error": "timed out"})
    note = return_review_note([failed], tool="subagent_return", field="payload")
    assert set(offered) == {"recovered", "covered", "expected", "unfulfilled", "disclosed"}
    for value in offered:
        assert f"{value} (" in note or f"{value} is only for review_context.visual_disclosures" in note, value
    assert '"failed_calls": [{"call_id": "call-1"' in note
