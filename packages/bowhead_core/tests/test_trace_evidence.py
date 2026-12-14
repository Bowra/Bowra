"""Private trace lifecycle across the actual split stores and a pre-evidence installation."""

import hashlib
import json
import sqlite3
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from importlib import import_module
from types import SimpleNamespace

import pytest
from alembic import command
from bowhead_core._db import open_shared_ctx
from bowhead_core.chat_reference_storage import ReferenceCipher, ReferenceScope
from bowhead_core.context_assembly import cleared_marker
from bowhead_core.session_store import SessionStore
from bowhead_core.sqlite_domains import domain_database_path
from bowhead_core.tool_action_trace import tool_action_trace
from bowhead_core.trace_capture import Fact, Part
from bowhead_core.trace_completeness import SourceAccess, inspect_turn_trace
from bowhead_core.trace_evidence import ACTIONS, DECISIONS, OBSERVATIONS, Anchor, open_fact, prepare, wire_items
from bowhead_gateway.llm_request_recorder import LLMRequestRecorder
from bowhead_router.invocation import canonical_transport_bytes as encode
from bowhead_router.request_record import ObservationSource, RequestRecordEntry
from bowhead_router.types import LLMResponse, LLMResponseDiagnostics, ToolCall
from bowhead_router.usage import UsageContext, usage_context
from cryptography.fernet import Fernet
from test_office_upload_confirmation_migration import _config
from test_sqlite_domain_stores import domain_directory as domain_directory

from bowhead_core import account_erasure, trace_capture

USAGE = UsageContext(team_id="team_1", workspace_id="ws_1", user_id="u_1", turn_id="t_trace", reason="turn")
SCOPE = ReferenceScope(team_id="team_1", workspace_id="ws_1", user_id="u_1", session_id="s_1", policy_epoch=0)


def test_upgrade_retains_requests_and_registers_erasure(tmp_path):
    path = tmp_path / "obs.db"
    cfg = _config(path, "observability")
    with sqlite3.connect(path) as db:
        for sql in import_module("bowhead_core.migrations.versions.0192_llm_request_records").TABLES:
            db.execute(sql)
        db.execute(
            "INSERT INTO llm_request_records VALUES('lrq_existing','t','s','team','u','w','turn',NULL,NULL,'p','m',NULL,'invoke',?,'[]','now','later')",
            ("a" * 64,),
        )
    command.stamp(cfg, "0257_home_timeline")
    for _ in range(2):
        command.upgrade(cfg, "0258_trace_evidence")
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT id FROM llm_request_records").fetchall() == [("lrq_existing",)]
        for table in (DECISIONS, ACTIONS, OBSERVATIONS):
            assert [r[1] for r in db.execute(f"PRAGMA table_info({table})")] == account_erasure._POLICY["tables"][table]["columns"]
            assert len(db.execute(f"PRAGMA index_list({table})").fetchall()) == 3
            assert not db.execute(f"SELECT * FROM {table}").fetchall()


def _send(i: int) -> RequestRecordEntry:
    messages = [{"role": "user", "content": "synthetic"}]
    if i:
        messages.append({"role": "tool", "tool_call_id": "tc", "content": '{"count":1}'})
    data = encode({"messages": messages, "tools": [{"type": "function", "function": {"name": "lookup"}}]})
    return RequestRecordEntry(
        USAGE,
        "p",
        "m",
        "openai",
        "invoke",
        data,
        hashlib.sha256(data).hexdigest(),
        None,
        "lead",
        datetime.now(UTC),
        record_id=f"lrq_{i:032x}",
        trace_call_id=f"call{i}",
        purpose="decision",
        observations=(ObservationSource("tc", "call0.0", True),) if i else (),
    )


def _decision(i: int) -> Fact:
    proposals = [] if i else [{"id": "tc", "name": "lookup", "arguments": {"key": "synthetic"}}]
    response = Part("complete", encode({"text": "finished" if i else "", "tool_calls": proposals}))
    return Fact(
        USAGE,
        "lead",
        _send(i).record_id,
        f"call{i}",
        None,
        "complete",
        encode({"execution": "exec", "revision": "rev", "proposals": len(proposals)}),
        (("response", response),),
    )


async def _access(scope, turn):
    assert scope == SCOPE and turn == USAGE.turn_id
    return SourceAccess(True)


@pytest.mark.asyncio
async def test_evidence_roundtrip_late_flush_conflict_revocation_and_deletion(domain_directory, monkeypatch):
    path = domain_directory / "bowhead.db"
    cipher = ReferenceCipher(Fernet.generate_key().decode())
    sessions = SessionStore(path)
    turn = USAGE.turn_id
    await sessions.record_turn(turn_id=turn, session_id="s_1", user_text="synthetic input")

    async def inspect(authorize=_access):
        return await inspect_turn_trace(path, cipher, scope=SCOPE, turn_id=turn, operator="test", authorize=authorize)

    pending = await inspect()
    assert pending.answer.state == pending.trajectory.state == "pending"
    await sessions.complete_turn(turn_id=turn, intent=None, final_answer="finished", tokens_input=1, tokens_output=2, cost_usd=0)

    monkeypatch.setenv("FEATURE_TRACE_EVIDENCE", "1")
    recorder = LLMRequestRecorder(str(path), cipher)
    events = []
    for i in range(2):
        send = _send(i)
        p = {"trace_call_id": send.trace_call_id, "subagent_id": "lead"}
        events.extend(
            [
                ("llm.call_started", dict(p, agent_execution_id="exec", agent_revision_id="rev")),
                ("llm.call_timing", dict(p, selected_request_id=send.record_id, ok=True, tool_call_count=1 - i)),
            ]
        )
        recorder.record(send)
        recorder.capture(_decision(i))
        if i == 0:
            a = dict(
                p,
                call_id="tc",
                action_origin="model",
                action_id="call0.0",
                proposal_index=0,
                step_type="tool_run",
                step_id="step_tc",
                tool_name="lookup",
            )
            events.extend((k, a) for k in ("step_started", "tool_result", "step_done"))
            recorder.capture(
                Fact(
                    USAGE,
                    "lead",
                    send.record_id,
                    "call0",
                    "call0.0",
                    "completed",
                    encode({"origin": "model", "call_id": "tc", "proposal_index": 0, "name": "lookup", "resolved": "lookup", "step_id": "step_tc"}),
                    (
                        ("arguments", Part("complete", encode({"key": "synthetic"}))),
                        ("result", Part("complete", encode({"count": 1, "private": "original-untrimmed"}))),
                    ),
                )
            )
    events.extend([("final_answer", {"text": "finished"}), ("done", {"status": "completed"})])
    execution = domain_database_path(path, "execution")
    async with open_shared_ctx(execution) as db:
        await db.executemany(
            "INSERT INTO turn_events(id,turn_id,seq,event_type,payload_json,occurred_at) VALUES(?,?,?,?,?,?)",
            [(f"event_{i}", turn, i, k, json.dumps(p), datetime.now(UTC).isoformat()) for i, (k, p) in enumerate(events, 1)],
        )
        await db.commit()
    late = await inspect()
    assert late.answer.state == "complete" and "request_missing" in late.decisions["call0"].reasons
    await recorder._drain()
    recorder.capture(_decision(0))
    await recorder._drain()
    report = await inspect()
    assert report.trajectory.state == "complete", report
    assert report.observations[0].state == "transformed" and report.observations[0].action_id == "call0.0"
    assert "original-untrimmed" not in repr(report)
    obs = domain_database_path(path, "observability")
    async with open_shared_ctx(obs) as db:
        async with db.execute("SELECT * FROM trace_tool_actions") as cursor:
            cursor.row_factory = sqlite3.Row
            data = dict(await cursor.fetchone())
        assert "original-untrimmed" not in str(data)
        assert open_fact(cipher, SCOPE, ACTIONS, data)["parts"]["result"]["value"]["private"] == "original-untrimmed"

    async def expired(scope, tid):
        return SourceAccess(True, trajectory_gaps=("file_expired",))

    partial = await inspect(expired)
    assert partial.answer.state == "complete" and partial.trajectory.reasons == ("file_expired",)
    grants = iter((True, False))

    async def revoked(scope, tid):
        return SourceAccess(next(grants))

    with pytest.raises(PermissionError, match="trace_unavailable"):
        await inspect(revoked)
    recorder.capture(replace(_decision(0), state="incomplete"))
    await recorder._drain()
    conflict = await inspect()
    assert "digest_conflict" in conflict.decisions["call0"].reasons
    assert conflict.answer.state == conflict.decisions["call1"].state == "complete"
    async with open_shared_ctx(obs) as db:
        await db.execute(
            "UPDATE llm_request_chunks SET ciphertext='corrupt' WHERE chunk_hash IN (SELECT json_extract(chunk_hashes_json,'$[#-1].h') FROM llm_request_records WHERE id=?)",
            (_send(1).record_id,),
        )
        await db.commit()
    damaged = await inspect()
    assert "digest_conflict" in damaged.decisions["call1"].reasons
    # The same request item cannot silently switch to another producing action.
    recorder.capture(replace(_send(1), observations=(ObservationSource("tc", "other.0", True),)))
    await recorder._drain()
    async with open_shared_ctx(obs) as db, db.execute("SELECT state FROM trace_observations") as cur:
        assert (await cur.fetchone())[0] == "digest_conflict"
    restarted = LLMRequestRecorder(str(path), cipher)
    restarted.capture(_decision(1))
    assert await restarted.purge_expired(datetime.now(UTC) + timedelta(days=15)) == 2
    await restarted._drain()
    async with open_shared_ctx(obs) as db:
        for table in (DECISIONS, ACTIONS, OBSERVATIONS):
            async with db.execute(f"SELECT count(*) FROM {table}") as cur:
                assert (await cur.fetchone())[0] == 0
    recorder.record(_send(0))
    await recorder._drain()
    recorder.capture(_decision(0))
    await recorder._drain()
    recorder.record(_send(1))
    recorder.capture(_decision(1))
    async with open_shared_ctx(execution) as db:
        await db.execute("UPDATE sessions SET deleted_at='now' WHERE id='s_1'")
        await db.commit()
    await recorder._drain()
    assert recorder.stats["written"] == 3
    async with open_shared_ctx(obs) as db, db.execute("SELECT count(*) FROM trace_model_decisions") as cur:
        assert (await cur.fetchone())[0] == 0
    with pytest.raises(PermissionError):
        await inspect()


def test_native_and_merged_wire_observation_positions():
    blocks = [{"type": "tool_result", "tool_use_id": f"tc{i}", "content": "v"} for i in range(2)]
    merged = list(wire_items({"messages": [{"role": "user", "content": blocks}]}))
    assert [i.key for i in merged] == [("messages", 0, 0), ("messages", 0, 1)]
    assert merged[0].digest == merged[1].digest
    item = next(wire_items({"input": [{}, {"type": "function_call_output", "call_id": "tc", "output": "x" * 262144}]}))
    assert item.key == ("input", 1, -1) and item.omitted


def test_snapshot_respects_private_tools_limits_and_handler_mutation():
    capture = []
    registry = SimpleNamespace(has=lambda _: True, get=lambda name: SimpleNamespace(runtime_access=True if name == "guarded" else None))
    rid = _send(0).record_id
    resp = LLMResponse(
        content="",
        thinking="hidden",
        provider_reasoning={"extra": "hidden"},
        raw={"credential": "hidden"},
        diagnostics=LLMResponseDiagnostics(transport_mode="invoke", selected_request_id=rid),
        tool_calls=[ToolCall(id="a", name="guarded", arguments={"value": "hidden"}), ToolCall(id="b", name="lookup", arguments={"key": 1})],
    )
    trace_capture.install(capture.append)
    try:
        with usage_context(team_id="team_1", workspace_id="ws_1", user_id="u_1", turn_id="t_trace", reason="turn"):
            trace_capture.decision("t_trace", "lead", "call0", resp, registry)
            resp.tool_calls[1].arguments["key"] = 2
            with trace_capture.handler_scope(registry) as handler:
                trace_capture.handler_entered(registry, "lookup", resp.tool_calls[1].arguments)
                resp.tool_calls[1].arguments.clear()
            trace = tool_action_trace("t_trace", "lead", "b", 1, trace_call_id="call0", selected_request_id=rid, origin="model")
            trace_capture.action(trace, "lead", "b", "lookup", registry, handler, {"body": "x" * 262145}, None, step_id="step_b", outcome="success")
    finally:
        trace_capture.install(None)
    response = dict(capture[0].parts)["response"]
    assert b"hidden" not in response.data
    assert json.loads(response.data)["tool_calls"][1]["arguments"] == {"key": 1}
    assert capture[0].state == "restricted"
    assert dict(capture[1].parts)["result"] == Part("omitted")
    assert json.loads(dict(capture[1].parts)["arguments"].data) == {"key": 2}
    assert trace_capture._snapshot("a" * 262142).state == "complete"
    assert trace_capture._snapshot("a" * 262143).state == "omitted"


def test_cleared_compacted_and_ambiguous_observations_are_not_originals():
    cipher = ReferenceCipher(Fernet.generate_key().decode())
    send = _send(1)
    root = Anchor(send.record_id, SCOPE, datetime.now(UTC).isoformat())
    body = encode({"messages": [{"role": "tool", "tool_call_id": "tc", "content": cleared_marker(500)}]})
    rows = prepare(replace(send, canonical_body=body), root, cipher)
    assert rows[0][1][-5] == "cleared"
    source = ObservationSource("different", "wrong", False)
    unknown = prepare(replace(send, observations=(source,)), root, cipher)
    assert unknown[0][1][-5] == "ambiguous_origin" and unknown[0][1][5] is None
    assert not prepare(replace(send, canonical_body=encode({"messages": []})), root, cipher)


def test_default_off_and_bounded_queue_preserve_request_buffer(tmp_path, monkeypatch):
    cipher = ReferenceCipher(Fernet.generate_key().decode())
    monkeypatch.delenv("FEATURE_TRACE_EVIDENCE", raising=False)
    off = LLMRequestRecorder(str(tmp_path / "unused.db"), cipher)
    off.capture(_decision(0))
    assert not off._evidence
    monkeypatch.setenv("FEATURE_TRACE_EVIDENCE", "1")
    on = LLMRequestRecorder(str(tmp_path / "unused.db"), cipher, max_buffer=100)
    counts = []
    monkeypatch.setattr("bowhead_core.metrics.inc", lambda name, **kwargs: counts.append((name, kwargs["value"])))
    fact = _decision(0)
    on.record(_send(0))
    for _ in range(101):
        on.capture(fact)
    assert counts == [("bowhead_trace_dropped_records_total", 1), ("bowhead_trace_dropped_bytes_total", fact.size)]
    assert on.stats == {"buffered": 1, "written": 0, "dropped": 0}
