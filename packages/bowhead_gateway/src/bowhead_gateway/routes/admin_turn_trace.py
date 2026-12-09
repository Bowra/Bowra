"""Administrative Turn Replay and one-Turn JSONL download."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
from collections.abc import Iterator
from dataclasses import asdict
from datetime import UTC, datetime
from typing import Annotated, Literal

from bowhead_core._db import open_shared_ctx
from bowhead_core.chat_reference_storage import ReferenceCipher, ReferenceScope
from bowhead_core.sqlite_domains import domain_database_path
from bowhead_core.turn_prompt_replay import PromptCall, RecordedPrompt, read_turn_prompts
from bowhead_core.user_store import User
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from bowhead_gateway.dtos import TurnEventDTO
from bowhead_gateway.routes._deps import require_team_admin
from bowhead_gateway.routes.turns import _optional_log, _session_store, _user_store, list_events

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/admin/turns")
PRIVATE_HEADERS = {"Cache-Control": "private, no-store"}
PROMPT_PREVIEW_CHARS = 600


class PromptPreviewDTO(BaseModel):
    call_seq: int
    request_id: str
    sent_at: str
    model: str
    fingerprint: str | None
    preview: str | None
    tool_names: tuple[str, ...] | None
    tool_choice: str | None


PromptStatus = Literal["available", "unavailable", "restricted"]


class AdminTurnContextDTO(BaseModel):
    """Where the Turn belongs, so the replay can be matched with the Session, member and Space."""

    session_id: str
    user_id: str
    user_email: str | None = None
    user_display_name: str | None = None
    workspace_id: str
    space_name: str | None = None
    started_at: str | None = None


class AdminTurnTraceDTO(BaseModel):
    turn_id: str
    context: AdminTurnContextDTO
    server_now: str
    events: list[TurnEventDTO]
    prompt_status: PromptStatus
    prompts: list[PromptPreviewDTO]


def _time(value: object) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value.split("#", 1)[0])
    except ValueError:
        return None
    return parsed if parsed.tzinfo is not None else None


def _prompt_calls(events: list[TurnEventDTO]) -> list[PromptCall]:
    calls: dict[str, PromptCall] = {}
    for event in events:
        if event.event_type not in {"llm.call_started", "llm.call_timing"}:
            continue
        payload = event.payload
        call_id = payload.get("trace_call_id")
        call_id = call_id if isinstance(call_id, str) and call_id else None
        key = call_id or str(event.seq)
        current = calls.get(key)
        executor = payload.get("subagent_id") or payload.get("parent_agent_id")
        calls[key] = PromptCall(
            seq=current.seq if current else event.seq,
            call_id=call_id,
            executor_id=executor if isinstance(executor, str) else (current.executor_id if current else None),
            start=_time(payload.get("started_at")) or (current.start if current else None),
            end=_time(payload.get("ended_at")),
        )
    return list(calls.values())


async def _turn_context(user_store: object, turn: object, session: object, workspace: dict[str, object]) -> AdminTurnContextDTO:
    """Project the Turn's owner context; a failed member lookup leaves the member's names empty."""
    user_id = str(getattr(session, "user_id", ""))
    member: User | None = None
    try:
        member = await user_store.get_user(user_id)  # type: ignore[attr-defined]
    except Exception as exc:
        logger.warning("turn_trace.member_unavailable turn_session=%s error=%s", getattr(session, "id", ""), type(exc).__name__)
    space_name = workspace.get("name")
    started_at = getattr(turn, "started_at", None)
    return AdminTurnContextDTO(
        session_id=str(getattr(session, "id", "")),
        user_id=user_id,
        user_email=member.email if member else None,
        user_display_name=member.display_name if member else None,
        workspace_id=str(getattr(session, "workspace_id", "")),
        space_name=space_name if isinstance(space_name, str) and space_name else None,
        started_at=started_at if isinstance(started_at, str) and started_at else None,
    )


async def _read_trace(
    turn_id: str, request: Request, admin: User
) -> tuple[list[TurnEventDTO], PromptStatus, list[RecordedPrompt], AdminTurnContextDTO]:
    session_store = _session_store(request)
    user_store = _user_store(request)
    turn = await session_store.get_turn(turn_id)
    session = await session_store.get_session(turn.session_id) if turn else None
    workspace = await user_store.get_workspace(session.workspace_id) if session else None
    if session is None or session.deleted_at is not None or not workspace or workspace.get("team_id") != admin.team_id:
        raise HTTPException(404, {"error": {"code": "turn_not_found"}})
    context = await _turn_context(user_store, turn, session, workspace)
    # This reader rechecks Turn history access and projects the same event content as replay.
    try:
        history = await list_events(turn_id, request, _optional_log(request))
    except HTTPException as exc:
        if exc.status_code == 404 and exc.detail == "turn not found in event log":
            return [], "unavailable", [], context
        raise
    if session.user_id != admin.id:
        return history.events, "restricted", [], context
    try:
        cipher = ReferenceCipher(os.environ.get("BOWHEAD_FERNET_KEY", ""))
        scope = ReferenceScope(
            team_id=admin.team_id,
            user_id=admin.id,
            workspace_id=session.workspace_id,
            session_id=session.id,
            policy_epoch=0,
        )
        async with open_shared_ctx(domain_database_path(session_store.db_path, "observability")) as db:
            prompts = await read_turn_prompts(db, cipher, scope=scope, turn_id=turn_id, calls=_prompt_calls(history.events))
    except Exception as exc:
        logger.warning("turn_trace.prompt_unavailable turn=%s error=%s", turn_id, type(exc).__name__)
        return history.events, "unavailable", [], context
    return history.events, "available", prompts, context


@router.get("/{turn_id}/trace", response_model_exclude_none=True)
async def get_turn_trace(
    turn_id: str, request: Request, response: Response, admin: Annotated[User, Depends(require_team_admin)]
) -> AdminTurnTraceDTO:
    events, prompt_status, prompts, context = await _read_trace(turn_id, request, admin)
    response.headers.update(PRIVATE_HEADERS)
    return AdminTurnTraceDTO(
        turn_id=turn_id,
        context=context,
        server_now=datetime.now(UTC).isoformat(),
        events=events,
        prompt_status=prompt_status,
        prompts=[
            PromptPreviewDTO(
                call_seq=entry.call_seq,
                request_id=entry.request_id,
                sent_at=entry.sent_at,
                model=entry.model,
                fingerprint=(
                    hashlib.sha256(json.dumps([asdict(part) for part in entry.instructions], ensure_ascii=False).encode()).hexdigest()
                    if entry.instructions is not None
                    else None
                ),
                preview=("\n\n".join(part.text for part in entry.instructions)[:PROMPT_PREVIEW_CHARS] if entry.instructions is not None else None),
                tool_names=entry.tool_names,
                tool_choice=entry.tool_choice,
            )
            for entry in prompts
        ],
    )


@router.get("/{turn_id}/trace/download")
async def download_turn_trace(turn_id: str, request: Request, admin: Annotated[User, Depends(require_team_admin)]) -> StreamingResponse:
    events, prompt_status, prompts, context = await _read_trace(turn_id, request, admin)
    try:
        await _user_store(request).log_audit(
            user_id=admin.id,
            team_id=admin.team_id,
            event_type="admin.turn.trace.downloaded",
            payload={"turn_id": turn_id},
        )
    except Exception as exc:
        logger.warning("turn_trace.download_audit_failed turn=%s error=%s", turn_id, type(exc).__name__)
    observed_at = datetime.now(UTC).isoformat()

    def lines() -> Iterator[str]:
        def line(value: dict[str, object]) -> str:
            return json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n"

        readable_calls = {prompt.call_seq for prompt in prompts if prompt.instructions is not None}
        yield line(
            {
                "type": "manifest",
                "version": 1,
                "turn_id": turn_id,
                "session_id": context.session_id,
                "observed_at": observed_at,
                "prompt_status": prompt_status,
                "unavailable_prompt_call_seqs": [call.seq for call in _prompt_calls(events) if call.seq not in readable_calls],
            }
        )
        for event in events:
            yield line({"type": "event", **event.model_dump(exclude_none=True)})
        for prompt in prompts:
            yield line({"type": "prompt", **asdict(prompt)})

    filename = re.sub(r"[^a-zA-Z0-9_-]", "_", turn_id)
    return StreamingResponse(
        lines(),
        media_type="application/x-ndjson",
        headers={**PRIVATE_HEADERS, "Content-Disposition": f'attachment; filename="bowhead-turn-{filename}.jsonl"'},
    )
