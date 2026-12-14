"""Check trace identity without changing the model, execution or usage path."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import httpx2
import pytest
import respx
from bowhead_core.events import OrchestratorEvent, TurnEventBus
from bowhead_core.subagent import PROFILES, SubagentProfile, SubagentRunner
from bowhead_core.tool_action_trace import ToolActionStop, set_tool_stop_recorder
from bowhead_core.tool_registry import ToolExecutionContext, ToolRegistry, ToolSpec
from bowhead_router.request_record import RequestRecordEntry, set_request_recorder
from bowhead_router.usage import LLMUsageRecord, usage_context

from bowhead_core import OrderedTurnLogSink, TurnLogStore, trace_capture
from bowhead_router import AgentBinding, OpenAICompatibleAdapter, ProviderConfig, ProviderRegistry, Router, ToolSchema


@pytest.mark.asyncio
@respx.mock
async def test_trace_is_passive_with_filtered_and_repeated_ids_in_reverse_completion_order(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from bowhead_core import _chi_runtime

    monkeypatch.setenv("BOWHEAD_CHI_PARALLEL_EXEC", "1")
    monkeypatch.setenv("BOWHEAD_CHI_MAX_CONCURRENT", "2")
    _chi_runtime._reset_for_test()
    monkeypatch.setitem(
        PROFILES,
        "lead",
        SubagentProfile(name="lead", llm_agent_type="lead", tool_whitelist=("lookup",), system_prompt="Use the lookup Tool.", max_iterations=3),
    )
    base = "https://model.example.com/v1"
    bodies: list[bytes] = []

    def respond(request: httpx2.Request) -> httpx2.Response:
        bodies.append(request.content)
        calls = (
            [
                {"id": "reused", "type": "function", "function": {"name": name, "arguments": json.dumps({"key": i})}}
                for i, name in enumerate(("unavailable", "lookup", "lookup"))
            ]
            if len(bodies) == 1
            else []
        )
        return httpx2.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {"content": "" if calls else "Both lookups succeeded.", "tool_calls": calls},
                        "finish_reason": "tool_calls" if calls else "stop",
                    }
                ],
                "usage": {"prompt_tokens": 17, "completion_tokens": 4},
            },
        )

    respx.post(f"{base}/chat/completions").mock(side_effect=respond)

    async def run(mode: str) -> tuple[Any, ...]:
        bodies.clear()
        adapter = OpenAICompatibleAdapter(base_url=base, api_key="synthetic", provider_name="test")
        providers = ProviderRegistry()
        providers.load([ProviderConfig(name="test", type="mock")])
        providers._adapters["test"] = adapter
        router = Router(providers)
        router.bind(AgentBinding(agent_type="lead", primary=("test", "model")))
        registry = ToolRegistry()
        completed: list[int] = []
        second_finished = asyncio.Event()

        async def lookup(args: dict, _ctx: ToolExecutionContext) -> dict:
            if args["key"] == 1:
                await asyncio.wait_for(second_finished.wait(), 3)
            completed.append(args["key"])
            return {"key": args["key"]}

        registry.register(ToolSpec(schema=ToolSchema(name="lookup", description="Look up a key.", input_schema={"type": "object"}), handler=lookup))
        runner = SubagentRunner(router=router, tool_registry=registry, backend="legacy")
        store = TurnLogStore(db_path=str(tmp_path / f"{mode}.db"))
        await store.initialize()
        persist = OrderedTurnLogSink(store)

        async def sink(event: OrchestratorEvent) -> bool:
            stored = await persist(event)
            if event.event_type == "tool_result" and completed == [2]:
                second_finished.set()
            return stored

        bus = TurnEventBus(log_sink=sink, persist_before_live=True)
        ctx = ToolExecutionContext(workspace_id="w", member_uid="m", user_id="u", turn_id="t", datarc=None)
        usage: list[LLMUsageRecord] = []
        sends: list[RequestRecordEntry] = []
        stops: list[ToolActionStop] = []
        evidence: list[trace_capture.Fact] = []

        def fail(_entry: object) -> None:
            raise RuntimeError("Injected recorder failure")

        previous = set_request_recorder({"off": None, "on": sends.append, "broken": fail, "capture_failed": sends.append}[mode])
        trace_capture.install({"on": evidence.append, "capture_failed": fail}.get(mode))
        set_tool_stop_recorder(stops.append)
        try:
            with usage_context(team_id="team", workspace_id="w", user_id="u", turn_id="t", reason="turn", turn_usage_sink=usage.append):
                result = await runner.run(
                    profile_name="lead",
                    task="Look up both keys.",
                    parent_turn_id="t",
                    parent_bus=bus,
                    parent_ctx=ctx,
                    pre_minted_subagent_id="sub_lead",
                )
        finally:
            set_request_recorder(previous)
            trace_capture.install(None)
            set_tool_stop_recorder(None)
            await adapter.close()
            await bus.close()
            await persist.drain()

        assert result.ok and result.final_answer == "Both lookups succeeded."
        assert completed == [2, 1] and len(bodies) == len(usage) == 2
        rows = await store.list_events("t")
        timings = [row.payload for row in rows if row.event_type == "llm.call_timing"]
        if mode in {"on", "capture_failed"}:
            assert [item["selected_request_id"] for item in timings] == [send.record_id for send in sends]
            assert len(stops) == 1 and stops[0].outcome == "denied"
            assert stops[0].trace.proposal_index == 0 and stops[0].trace.selected_request_id == sends[0].record_id
            if mode == "on":
                assert [f.call for f in evidence if not f.action] == [t["trace_call_id"] for t in timings]
                actual = [f for f in evidence if f.action]
                assert [json.loads(dict(f.parts)["arguments"].data)["key"] for f in actual] == [2, 1]
                assert [o.action_id for o in sends[1].observations] == [f"{timings[0]['trace_call_id']}.{i}" for i in (0, 1, 2)]
        else:
            assert not stops and all(item["selected_request_id"] is None for item in timings)
        actions = [row for row in rows if row.payload.get("action_id")]
        live = [json.loads(event.to_sse()["data"]) for event in bus.snapshot() if event.payload.get("action_id")]
        assert len(actions) == len(live) == 6
        assert [row.payload["proposal_index"] for row in actions if row.event_type == "tool_result"] == [2, 1]
        for row, frame in zip(actions, live, strict=True):
            for key in ("action_id", "action_origin", "proposal_index", "trace_call_id", "call_id"):
                assert row.payload[key] == frame[key]
            assert row.payload["trace_call_id"] == timings[0]["trace_call_id"]
            assert row.payload["call_id"] == "reused"
            assert row.payload["action_id"] == f"{timings[0]['trace_call_id']}.{row.payload['proposal_index']}"
        return tuple(bodies), completed, usage, result.final_answer, [(inv.tool_name, inv.arguments, inv.result) for inv in result.tool_invocations]

    baseline = await run("off")
    assert await run("on") == baseline
    assert await run("broken") == baseline
    assert await run("capture_failed") == baseline
