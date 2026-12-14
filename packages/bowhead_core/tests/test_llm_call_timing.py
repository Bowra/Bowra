"""Content-free model-call diagnostics use the persisted/live event seam."""

from __future__ import annotations

import contextlib
import json
from collections.abc import Iterator
from dataclasses import asdict

import httpx2
import pytest
import respx
from bowhead_core.events import OrchestratorEvent, TurnEventBus
from bowhead_core.subagent import PROFILES, SubagentProfile, SubagentRunner
from bowhead_core.tool_registry import ToolExecutionContext, ToolRegistry, ToolSpec, build_default_registry
from bowhead_router.adapters.anthropic_compat import AnthropicCompatibleAdapter
from bowhead_router.request_record import RequestRecordEntry, set_request_recorder
from bowhead_router.usage import usage_context

from bowhead_core import trace_capture
from bowhead_router import (
    AgentBinding,
    LLMResponse,
    MockAdapter,
    OpenAICompatibleAdapter,
    ProviderConfig,
    ProviderRegistry,
    Router,
    ToolCall,
    ToolSchema,
)


@pytest.fixture
def captures() -> Iterator[list[trace_capture.Fact]]:
    facts: list[trace_capture.Fact] = []
    trace_capture.install(facts.append)
    try:
        yield facts
    finally:
        trace_capture.install(None)


@pytest.fixture
def physical_sends() -> Iterator[list[RequestRecordEntry]]:
    sends: list[RequestRecordEntry] = []
    previous = set_request_recorder(sends.append)
    try:
        with usage_context(team_id="team", workspace_id="w", user_id="u", turn_id="t", reason="turn"):
            yield sends
    finally:
        set_request_recorder(previous)


def _assert_selected_sends(timings: list[dict], sends: list[RequestRecordEntry], bodies: list[dict]) -> None:
    assert [json.loads(send.canonical_body) for send in sends] == bodies
    assert len({send.record_id for send in sends}) == len(sends)
    for timing in timings:
        payload = timing["payload"]
        attempts = [send for send in sends if send.trace_call_id == payload["trace_call_id"]]
        assert attempts and all(send.purpose == "decision" for send in attempts)
        if payload["ok"]:
            # These providers reject every earlier send for the same decision.
            assert payload["selected_request_id"] == attempts[-1].record_id
            assert attempts[-1].record_id and attempts[-1].mode == payload["mode"]
        else:
            assert not payload.get("selected_request_id")


@pytest.mark.unit
@pytest.mark.asyncio
async def test_invoke_and_stream_timing_are_persisted_with_distinct_first_chunk_values() -> None:
    adapter = MockAdapter(provider_name="p1")
    adapter.scripted_responses = [
        LLMResponse(content="", tool_calls=[ToolCall(id="c1", name="no_such_tool", arguments={})]),
        LLMResponse(content="已完成"),
    ]
    providers = ProviderRegistry()
    providers.load([ProviderConfig(name="p1", type="mock")])
    providers._adapters["p1"] = adapter  # type: ignore[attr-defined]
    router = Router(providers)
    for agent_type in ("lead", "analyst", "compute", "narrative", "echo"):
        router.bind(AgentBinding(agent_type=agent_type, primary=("p1", "mock")))

    recorded: list[OrchestratorEvent] = []

    async def sink(event: OrchestratorEvent) -> None:
        recorded.append(event)

    bus = TurnEventBus(log_sink=sink, persist_before_live=True)
    runner = SubagentRunner(router=router, tool_registry=build_default_registry(), backend="legacy")
    ctx = ToolExecutionContext(workspace_id="w", member_uid="m", user_id="u", turn_id="t", datarc=None)  # type: ignore[arg-type]
    result = await runner.run(profile_name="compute", task="记录耗时", parent_turn_id="t", parent_bus=bus, parent_ctx=ctx)

    assert result.ok, result.error
    timings = [event.payload for event in recorded if event.event_type == "llm.call_timing"]
    assert len(timings) == 2
    starts = [event for event in recorded if event.event_type == "llm.call_started"]
    assert len(starts) == 2
    for start, timing in zip(starts, timings, strict=True):
        assert start.payload["trace_call_id"] == timing["trace_call_id"]
        assert start.payload["started_at"] == timing["started_at"]
        assert start.seq < timing["seq"]
    prose = [event for event in recorded if event.event_type == "partial_answer" and event.payload.get("delta")]
    assert prose
    assert all(event.payload["trace_call_id"] == starts[-1].payload["trace_call_id"] for event in prose)
    assert [timing["mode"] for timing in timings] == ["invoke", "stream"]
    assert timings[0]["first_chunk_ms"] is None
    assert timings[0]["first_text_ms"] is None
    assert timings[1]["first_chunk_ms"] is not None
    assert timings[1]["first_text_ms"] is not None
    assert 0 <= timings[1]["first_chunk_ms"] <= timings[1]["first_text_ms"] <= timings[1]["duration_ms"]
    assert all(timing["ok"] for timing in timings)
    assert all(timing["started_at"] <= timing["ended_at"] for timing in timings)
    assert timings[0]["seq"] < timings[1]["seq"]


@pytest.mark.unit
@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["invoke", "stream"])
@pytest.mark.parametrize("native", [True, False], ids=["native", "text-salvage"])
@respx.mock
async def test_anthropic_call_observations_match_saved_live_events_before_salvage(mode, native, monkeypatch, physical_sends, captures):
    secret = "private-response-and-argument-sentinel"
    model_calls = 0
    bodies = []

    def respond(request):
        nonlocal model_calls
        body = json.loads(request.content)
        bodies.append(body)
        first = model_calls == 0
        model_calls += 1
        text = (
            f'<｜DSML｜invoke name="diagnostic_echo"><｜DSML｜parameter name="private">{secret}</｜DSML｜parameter>'
            if first and not native
            else secret
        )
        blocks = [{"type": "text", "text": text}]
        if first and native:
            blocks.append({"type": "tool_use", "id": "native-original", "name": "diagnostic_echo", "input": {"private": secret}})
        reason = "tool_use" if first and native else "end_turn"
        usage = {"input_tokens": 5, "output_tokens": 2}
        if not body.get("stream"):
            return httpx2.Response(200, json={"content": blocks, "stop_reason": reason, "usage": usage})
        events = [{"type": "message_start", "message": {"usage": {"input_tokens": 5}}}]
        for index, block in enumerate(blocks):
            start = dict(block)
            if block["type"] == "tool_use":
                start["input"] = {}
                delta = {"type": "input_json_delta", "partial_json": json.dumps(block["input"])}
            else:
                start["text"] = ""
                delta = {"type": "text_delta", "text": block["text"]}
            events.extend(
                [
                    {"type": "content_block_start", "index": index, "content_block": start},
                    {"type": "content_block_delta", "index": index, "delta": delta},
                    {"type": "content_block_stop", "index": index},
                ]
            )
        events.extend([{"type": "message_delta", "delta": {"stop_reason": reason}, "usage": usage}, {"type": "message_stop"}])
        return httpx2.Response(200, text="".join(f"event: {event['type']}\ndata: {json.dumps(event)}\n\n" for event in events))

    respx.post("https://api.anthropic.com/v1/messages").mock(side_effect=respond)
    adapter = AnthropicCompatibleAdapter(base_url="https://api.anthropic.com", api_key="private-test-key", provider_name="p1")
    providers = ProviderRegistry()
    providers.load([ProviderConfig(name="p1", type="mock")])
    providers._adapters["p1"] = adapter
    router = Router(providers)
    router.bind(AgentBinding(agent_type="lead", primary=("p1", "synthetic")))
    profile = "compute" if mode == "invoke" else "lead"
    monkeypatch.setitem(
        PROFILES,
        profile,
        SubagentProfile(
            name=profile, llm_agent_type="lead", tool_whitelist=("diagnostic_echo",), system_prompt="Use synthetic evidence.", max_iterations=3
        ),
    )
    saved = []

    async def sink(event):
        saved.append(json.loads(json.dumps(asdict(event))))

    async def callback(_text):
        pass

    registry = ToolRegistry()
    executed = []

    async def echo(args, _ctx):
        executed.append(args)
        return {"receipt": "original-result"}

    registry.register(
        ToolSpec(schema=ToolSchema(name="diagnostic_echo", description="Synthetic echo", input_schema={"type": "object"}), handler=echo)
    )
    runner = SubagentRunner(router=router, tool_registry=registry, backend="legacy")
    bus = TurnEventBus(log_sink=sink, persist_before_live=True)
    ctx = ToolExecutionContext(workspace_id="w", member_uid="m", user_id="u", turn_id="t", datarc=None)
    try:
        result = await runner.run(
            profile_name=profile, task="Run one synthetic action.", parent_turn_id="t", parent_bus=bus, parent_ctx=ctx, stream_callback=callback
        )
    finally:
        await adapter.close()
        await bus.close()
    live = [json.loads(json.dumps(asdict(event))) async for event in bus.subscribe()]
    timings = [event for event in saved if event["event_type"] == "llm.call_timing"]
    assert timings == [event for event in live if event["event_type"] == "llm.call_timing"]
    assert secret not in json.dumps(timings) and "private-test-key" not in json.dumps(timings)
    assert result.ok, result.error
    assert model_calls == 2 and executed == [{"private": secret}]
    first = timings[0]["payload"]
    _assert_selected_sends(timings, physical_sends, bodies)
    accepted = [f for f in captures if not f.action]
    assert [f.record_id for f in accepted] == [e["payload"]["selected_request_id"] for e in timings if e["payload"]["ok"]]
    events = [event for event in saved if event["payload"].get("action_id")]
    assert [event["event_type"] for event in events] == ["step_started", "tool_result", "step_done"]
    assert events == [event for event in live if event["payload"].get("action_id")]
    assert len({event["payload"]["action_id"] for event in events}) == 1
    for event in events:
        assert event["payload"]["trace_call_id"] == first["trace_call_id"]
        assert event["payload"]["action_origin"] == ("model" if native else "model_text")
        assert event["payload"]["proposal_index"] == 0
    proposed = json.loads(dict(accepted[0].parts)["response"].data)["tool_calls"]
    assert len(proposed) == int(native)
    assert physical_sends[-1].observations[0].action_id == events[0]["payload"]["action_id"]
    assert first["mode"] == mode
    assert first["upstream_tool_call_count"] == first["tool_call_count"] == int(native)
    assert first["upstream_finish_reason"] == ("tool_use" if native else "end_turn")
    assert first["finish_reason"] == ("tool_use" if native else "stop")
    assert "original-result" in json.dumps(bodies[-1]["messages"])
    assert timings[-1]["payload"]["upstream_tool_call_count"] == 0


@pytest.mark.unit
@pytest.mark.asyncio
@pytest.mark.parametrize(
    "mode",
    [
        "invoke",
        "stream",
        pytest.param("fallback", marks=pytest.mark.slow),
        pytest.param("fallback_failure", marks=pytest.mark.slow),
        pytest.param("legacy_function", marks=pytest.mark.slow),
    ],
)
@respx.mock
async def test_native_call_diagnostics_preserve_tools_and_match_live_replay(
    mode: str, monkeypatch: pytest.MonkeyPatch, physical_sends: list[RequestRecordEntry], captures: list[trace_capture.Fact]
) -> None:
    """Exercise the real adapter, Router fallback and runner with synthetic HTTP."""
    base = "https://private-model.example.com/v1"
    bodies: list[dict] = []
    model_calls = 0
    secret = "private-response-and-argument-sentinel"

    def respond(request: httpx2.Request) -> httpx2.Response:
        nonlocal model_calls
        body = json.loads(request.content)
        bodies.append(body)
        if body["stream"] and mode in {"fallback", "fallback_failure", "legacy_function"}:
            return httpx2.Response(500, json={"error": {"message": secret}})
        if mode == "fallback_failure":
            return httpx2.Response(401, json={"error": {"message": secret}})
        first = model_calls == 0
        model_calls += 1
        calls = (
            [{"id": "c1", "type": "function", "function": {"name": "diagnostic_echo", "arguments": json.dumps({"private": secret})}}] if first else []
        )
        finish = "tool_calls" if calls else "stop"
        message = {"content": secret, "tool_calls": calls}
        if mode == "legacy_function":
            message = {"content": secret, "function_call": {"name": "diagnostic_echo", "arguments": secret}}
            finish = "function_call"
        if not body["stream"]:
            return httpx2.Response(
                200,
                json={
                    "choices": [{"message": message, "finish_reason": finish}],
                    "usage": {"prompt_tokens": 5, "completion_tokens": 2, "completion_tokens_details": {"reasoning_tokens": 1}},
                },
            )
        delta = {"content": secret, "tool_calls": [dict(tc, index=i) for i, tc in enumerate(calls)]}
        if first:
            # An incomplete second native call must remain visible in the count,
            # although the existing parser cannot dispatch a nameless call.
            delta["tool_calls"].append({"index": 1, "id": "c2", "function": {"arguments": "{}"}})
        payload = {
            "choices": [{"delta": delta, "finish_reason": finish}],
            "usage": {"prompt_tokens": 5, "completion_tokens": 2, "completion_tokens_details": {"reasoning_tokens": 1}},
        }
        return httpx2.Response(
            200,
            content="data: " + json.dumps(payload) + "\n\ndata: " + json.dumps({"choices": [], "usage": payload["usage"]}) + "\n\ndata: [DONE]\n\n",
            headers={"content-type": "text/event-stream"},
        )

    respx.post(f"{base}/chat/completions").mock(side_effect=respond)
    adapter = OpenAICompatibleAdapter(base_url=base, api_key="sk-private-test-key", provider_name="p1")
    providers = ProviderRegistry()
    providers.load([ProviderConfig(name="p1", type="mock")])
    providers._adapters["p1"] = adapter
    router = Router(providers)
    # The scripted stream fails twice before the invoke fallback: one configured retry.
    router.max_retries = 1
    for agent_type in ("lead", "compute", "analyst"):
        router.bind(AgentBinding(agent_type=agent_type, primary=("p1", "model")))
    saved: list[dict] = []

    async def sink(event: OrchestratorEvent) -> None:
        saved.append(json.loads(json.dumps(asdict(event))))

    async def callback(_text: str) -> None:
        pass

    bus = TurnEventBus(log_sink=sink, persist_before_live=True)
    executed: list[dict] = []
    registry = ToolRegistry()

    async def echo(args: dict, _ctx: ToolExecutionContext) -> dict:
        executed.append(args)
        return {"confirmation": "synthetic-handler-result"}

    registry.register(
        ToolSpec(schema=ToolSchema(name="diagnostic_echo", description="Synthetic echo", input_schema={"type": "object"}), handler=echo)
    )
    for name in ("lead", "compute"):
        monkeypatch.setitem(
            PROFILES,
            name,
            SubagentProfile(
                name=name,
                llm_agent_type="lead" if name == "lead" else "analyst",
                tool_whitelist=("diagnostic_echo",),
                system_prompt="Use the supplied synthetic tool.",
                max_iterations=3,
            ),
        )
    runner = SubagentRunner(router=router, tool_registry=registry, backend="legacy")
    ctx = ToolExecutionContext(workspace_id="w", member_uid="m", user_id="u", turn_id="t", datarc=None)  # type: ignore[arg-type]
    try:
        result = await runner.run(
            profile_name="compute" if mode == "invoke" else "lead",
            task="Run the synthetic diagnostic",
            parent_turn_id="t",
            parent_bus=bus,
            parent_ctx=ctx,
            stream_callback=callback,
        )
    finally:
        await adapter.close()
        await bus.close()
    live = [json.loads(json.dumps(asdict(event))) async for event in bus.subscribe()]
    timings = [event for event in saved if event["event_type"] == "llm.call_timing"]
    assert timings == [event for event in live if event["event_type"] == "llm.call_timing"]
    assert secret not in json.dumps(timings)
    assert "sk-private-test-key" not in json.dumps(timings)
    first_timing = timings[0]["payload"]
    _assert_selected_sends(timings, physical_sends, bodies)
    accepted = [f for f in captures if not f.action]
    assert [f.record_id for f in accepted] == [e["payload"]["selected_request_id"] for e in timings if e["payload"]["ok"]]
    if mode == "stream":
        assert accepted[0].state == "incomplete"
    assert first_timing["requested_mode"] == ("invoke" if mode == "invoke" else "stream")
    assert first_timing["mode"] == ("stream" if mode == "stream" else "invoke")
    if mode != "fallback_failure":
        assert first_timing["text_chars"] == len(secret)
        assert first_timing["thinking_chars"] == 0
        assert first_timing["reasoning_tokens"] == 1
        assert first_timing["output_tokens"] == 2
        assert first_timing["output_token_limit"] == bodies[0]["max_tokens"]
        assert first_timing["output_limit_reached"] is False
        assert first_timing["empty_response"] is False
        assert first_timing["closeout_attempt"] is False
    if mode in {"fallback", "fallback_failure", "legacy_function"}:
        assert first_timing["fallback_reason"] == "upstream"
        assert first_timing["fallback_attempt_count"] == 2
    else:
        assert "fallback_reason" not in first_timing
    if mode == "fallback_failure":
        assert not result.ok
        assert first_timing["ok"] is False
        assert "tool_call_count" not in first_timing
        assert first_timing["failure_kind"] == "auth"
        assert model_calls == 0
        assert executed == []
        return
    assert result.ok, result.error
    assert first_timing["ok"] is True
    assert first_timing["finish_reason"] == ("tool_calls" if mode == "stream" else "tool_use")
    if mode == "legacy_function":
        assert first_timing["upstream_finish_reason"] == "function_call"
        assert first_timing["legacy_function_call"] is True
        assert first_timing["upstream_tool_call_count"] == first_timing["tool_call_count"] == 0
        assert model_calls == 1
        assert executed == []
        return
    assert first_timing["tool_call_count"] == 1
    assert first_timing["upstream_tool_call_count"] == (2 if mode == "stream" else 1)
    assert first_timing["upstream_finish_reason"] == "tool_calls"
    assert first_timing["legacy_function_call"] is False
    assert model_calls == 2
    assert executed == [{"private": secret}]
    assert "synthetic-handler-result" in json.dumps(bodies[-1]["messages"])
    assert any(m["role"] == "tool" and m["tool_call_id"] == "c1" for m in bodies[-1]["messages"])
    assert timings[-1]["payload"]["tool_call_count"] == 0
    if mode != "stream":
        assert first_timing["first_chunk_ms"] is None
        assert first_timing["first_text_ms"] is None


class _Attempt:
    async def confirmed_not_applied(self, *, evidence_code: str, evidence_digest: str) -> bool:
        return True

    async def complete(self, *, usage, response_digest: str) -> bool:
        return True

    async def unknown(self, *, reason_code: str) -> None:
        pass


class _PhysicalHook:
    async def begin(self, spec):
        return _Attempt()


_PROVIDER_MESSAGE = "provider-message-sentinel"
_ERROR_HEADERS = {"request-id": "req_failed_1"}


def _error_body(error_type: str) -> dict:
    return {"type": "error", "error": {"type": error_type, "message": _PROVIDER_MESSAGE}}


_FAILED_CALLS = {
    # the observed deployment an observed task: a helper's stream failed in 273 ms as an unknown outcome, and the log line naming the
    # cause went with the next deploy.
    "stream_http_500": (
        "stream",
        True,
        httpx2.Response(500, json=_error_body("api_error"), headers=_ERROR_HEADERS),
        {
            "unknown_reason": "provider_response_unclassified",
            "unknown_cause": "AnthropicCompatError",
            "upstream_status": 500,
            "upstream_error_type": "api_error",
            "upstream_request_id": "req_failed_1",
        },
    ),
    "stream_error_frame": (
        "stream",
        True,
        httpx2.Response(
            200,
            text=f"event: error\ndata: {json.dumps(_error_body('overloaded_error'))}\n\n",
            headers={"content-type": "text/event-stream", **_ERROR_HEADERS},
        ),
        {
            "unknown_reason": "provider_response_unclassified",
            "unknown_cause": "AnthropicCompatError",
            "upstream_error_type": "overloaded_error",
            "upstream_request_id": "req_failed_1",
        },
    ),
    "invoke_transport_error": (
        "invoke",
        True,
        RuntimeError(_PROVIDER_MESSAGE),
        {"unknown_reason": "transport_unclassified_error", "unknown_cause": "RuntimeError"},
    ),
    "invoke_typed_rejection": (
        "invoke",
        False,
        httpx2.Response(400, json=_error_body("invalid_request_error"), headers=_ERROR_HEADERS),
        {"upstream_status": 400, "upstream_error_type": "invalid_request_error", "upstream_request_id": "req_failed_1"},
    ),
}
_FAILURE_KEYS = ("unknown_reason", "unknown_cause", "upstream_status", "upstream_error_type", "upstream_error_code", "upstream_request_id")


@pytest.mark.unit
@pytest.mark.asyncio
@pytest.mark.parametrize("case", list(_FAILED_CALLS))
@respx.mock
async def test_failed_call_timing_keeps_status_provider_ids_and_unknown_cause_without_text(case: str, monkeypatch, captures, physical_sends) -> None:
    from bowhead_router import physical_invocation_scope

    mode, physical, reply, expected = _FAILED_CALLS[case]
    respx.post("https://api.anthropic.com/v1/messages").mock(side_effect=reply if isinstance(reply, Exception) else (lambda _request: reply))
    adapter = AnthropicCompatibleAdapter(base_url="https://api.anthropic.com", api_key="private-test-key", provider_name="p1")
    providers = ProviderRegistry()
    providers.load([ProviderConfig(name="p1", type="mock")])
    providers._adapters["p1"] = adapter
    router = Router(providers)
    router.bind(AgentBinding(agent_type="lead", primary=("p1", "synthetic")))
    profile = "lead" if mode == "stream" else "compute"
    monkeypatch.setitem(
        PROFILES, profile, SubagentProfile(name=profile, llm_agent_type="lead", tool_whitelist=(), system_prompt="Answer.", max_iterations=2)
    )
    saved = []

    async def sink(event):
        saved.append(json.loads(json.dumps(asdict(event))))

    async def callback(_text):
        pass

    runner = SubagentRunner(router=router, tool_registry=ToolRegistry(), backend="legacy")
    bus = TurnEventBus(log_sink=sink, persist_before_live=True)
    ctx = ToolExecutionContext(workspace_id="w", member_uid="m", user_id="u", turn_id="t", datarc=None)
    scope = physical_invocation_scope(_PhysicalHook()) if physical else contextlib.nullcontext()
    try:
        with scope, contextlib.suppress(Exception):
            await runner.run(profile_name=profile, task="Answer.", parent_turn_id="t", parent_bus=bus, parent_ctx=ctx, stream_callback=callback)
    finally:
        await adapter.close()
        await bus.close()

    timings = [event["payload"] for event in saved if event["event_type"] == "llm.call_timing"]
    assert timings and timings[0]["ok"] is False
    first = timings[0]
    assert not captures
    assert first["mode"] == mode
    assert first["failure_kind"] == ("unknown" if physical else "request_rejected")
    assert {key: first[key] for key in _FAILURE_KEYS if key in first} == expected
    assert _PROVIDER_MESSAGE not in json.dumps(timings) and "private-test-key" not in json.dumps(timings)


@pytest.mark.unit
def test_call_failure_fields_keep_only_bounded_identifiers() -> None:
    from bowhead_core.llm_failure import call_failure_fields
    from bowhead_router.errors import InvocationOutcomeUnknownError, LLMTargetFailure, ProviderFailureKind

    def unknown(**failure: object) -> InvocationOutcomeUnknownError:
        record = LLMTargetFailure(
            provider="p1",
            model="m",
            provider_family="anthropic_compatible",
            mode="stream",
            target_index=1,
            attempt=1,
            kind=ProviderFailureKind.UPSTREAM,
            retryable=False,
            **failure,
        )
        try:
            try:
                raise ValueError(_PROVIDER_MESSAGE)
            except ValueError:
                raise InvocationOutcomeUnknownError("provider_response_unclassified", failure=record)  # noqa: B904 — the context is the cause
        except InvocationOutcomeUnknownError as exc:
            return exc

    assert call_failure_fields(unknown(status_code=502, upstream_error_code="E" * 60)) == {
        "unknown_reason": "provider_response_unclassified",
        "unknown_cause": "ValueError",
        "upstream_status": 502,
        "upstream_error_code": "E" * 48,
    }
    assert call_failure_fields(
        unknown(
            status_code=700,
            upstream_error_type="see https://example.com/leak",
            upstream_error_code="sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789",
            upstream_request_id="req 1",
        )
    ) == {"unknown_reason": "provider_response_unclassified", "unknown_cause": "ValueError"}
    assert call_failure_fields(InvocationOutcomeUnknownError("durable_invocation_fenced")) == {"unknown_reason": "durable_invocation_fenced"}
    assert call_failure_fields(RuntimeError(_PROVIDER_MESSAGE)) == {}
