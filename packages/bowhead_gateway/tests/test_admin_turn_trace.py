"""Authorized browser projection and single-Turn download."""

from __future__ import annotations

import json
from contextlib import asynccontextmanager
from types import SimpleNamespace

import httpx2
import pytest
from bowhead_core.turn_prompt_replay import PromptInstruction, RecordedPrompt
from bowhead_core.user_store import User
from bowhead_gateway.dtos import TurnEventDTO, TurnEventsListDTO
from bowhead_gateway.routes import admin_turn_trace
from bowhead_gateway.routes._deps import require_team_admin
from cryptography.fernet import Fernet
from fastapi import FastAPI, HTTPException


@pytest.mark.parametrize(
    ("viewer", "team", "expected_status", "prompt_status"),
    [
        ("u_owner", "team_a", 200, "available"),
        ("u_admin", "team_a", 200, "restricted"),
        ("u_admin", "team_b", 404, None),
        ("u_member", "team_a", 403, None),
    ],
)
async def test_trace_download_observes_the_same_prompt_scope_as_replay(
    monkeypatch: pytest.MonkeyPatch, viewer: str, team: str, expected_status: int, prompt_status: str | None
) -> None:
    app = FastAPI()
    app.include_router(admin_turn_trace.router)
    calls = []

    async def principal():
        if viewer == "u_member":
            raise HTTPException(403, "team admin required")
        return User(id=viewer, team_id=team, email=f"{viewer}@example.test", email_verified=True)

    app.dependency_overrides[require_team_admin] = principal

    class Sessions:
        db_path = ":memory:"

        async def get_turn(self, _turn_id):
            return SimpleNamespace(session_id="s_sales", started_at="2026-12-04T00:00:00Z")

        async def get_session(self, _session_id):
            return SimpleNamespace(id="s_sales", user_id="u_owner", workspace_id="ws_a", deleted_at=None)

    class Users:
        async def get_workspace(self, workspace_id):
            assert workspace_id == "ws_a"
            return {"team_id": "team_a", "name": "Sales"}

        async def get_user(self, user_id):
            return User(id=user_id, team_id="team_a", email="owner@example.test", email_verified=True, display_name="Owner")

        async def log_audit(self, **kwargs):
            assert kwargs["event_type"] == "admin.turn.trace.downloaded"

    app.state.session_store = Sessions()
    app.state.user_store = Users()

    async def list_events(turn_id, *_args):
        return TurnEventsListDTO(
            turn_id=turn_id,
            events=[
                TurnEventDTO(
                    seq=7,
                    event_type="llm.call_started",
                    occurred_at="2026-12-04T00:00:00Z",
                    payload={"trace_call_id": "actual_call", "started_at": "2026-12-04T00:00:00Z"},
                )
            ],
        )

    @asynccontextmanager
    async def connect(_path):
        yield None

    async def read_prompts(_db, _cipher, *, scope, turn_id, calls: list):
        assert scope.user_id == "u_owner"
        assert turn_id == "t_sales" and [call.call_id for call in calls] == ["actual_call"]
        return [
            RecordedPrompt(
                7, "lrq_actual", "2026-12-04T00:00:00Z", "deepseek", (PromptInstruction("system", "x" * 700),), ("team_member_list",), "auto"
            )
        ]

    async def track_prompt_access(*args, **kwargs):
        calls.append(viewer)
        return await read_prompts(*args, **kwargs)

    monkeypatch.setenv("BOWHEAD_FERNET_KEY", Fernet.generate_key().decode())
    monkeypatch.setattr(admin_turn_trace, "open_shared_ctx", connect)
    monkeypatch.setattr(admin_turn_trace, "list_events", list_events)
    monkeypatch.setattr(admin_turn_trace, "read_turn_prompts", track_prompt_access)

    async with httpx2.AsyncClient(transport=httpx2.ASGITransport(app=app), base_url="http://gw") as client:
        summary = await client.get("/api/v1/admin/turns/t_sales/trace")
        download = await client.get("/api/v1/admin/turns/t_sales/trace/download")
    assert summary.status_code == download.status_code == expected_status
    if expected_status != 200:
        assert calls == []
        return

    assert summary.headers["cache-control"] == download.headers["cache-control"] == "private, no-store"
    assert download.headers["content-disposition"] == 'attachment; filename="bowhead-turn-t_sales.jsonl"'
    exported = [json.loads(line) for line in download.text.splitlines()]
    assert summary.json()["context"] == {
        "session_id": "s_sales",
        "user_id": "u_owner",
        "user_email": "owner@example.test",
        "user_display_name": "Owner",
        "workspace_id": "ws_a",
        "space_name": "Sales",
        "started_at": "2026-12-04T00:00:00Z",
    }
    assert exported[0]["session_id"] == "s_sales"
    assert exported[0]["prompt_status"] == summary.json()["prompt_status"] == prompt_status
    assert exported[1]["seq"] == summary.json()["events"][0]["seq"] == 7
    if prompt_status == "available":
        assert exported[0]["unavailable_prompt_call_seqs"] == []
        assert len(summary.json()["prompts"][0]["preview"]) == 600
        assert exported[2]["instructions"] == [{"role": "system", "text": "x" * 700}]
        assert summary.json()["prompts"][0]["tool_names"] == exported[2]["tool_names"] == ["team_member_list"]
        assert summary.json()["prompts"][0]["tool_choice"] == exported[2]["tool_choice"] == "auto"
        assert calls == ["u_owner", "u_owner"]
    else:
        assert exported[0]["unavailable_prompt_call_seqs"] == [7]
        assert summary.json()["prompts"] == []
        assert len(exported) == 2
        assert calls == []
