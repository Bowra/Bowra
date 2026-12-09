"""Owner-scoped instructions and tool selection from recorded provider sends."""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import TYPE_CHECKING

import anyio

from bowhead_core.chat_reference_storage import ReferenceScope
from bowhead_core.llm_request_record import CHUNK_PURPOSE, HEADER_FIELD, LIST_FIELDS

if TYPE_CHECKING:
    import aiosqlite

    from bowhead_core.chat_reference_storage import ReferenceCipher


@dataclass(frozen=True, slots=True)
class PromptCall:
    seq: int
    call_id: str | None
    executor_id: str | None
    start: datetime | None
    end: datetime | None


@dataclass(frozen=True, slots=True)
class PromptInstruction:
    role: str
    text: str


@dataclass(frozen=True, slots=True)
class RecordedPrompt:
    call_seq: int
    request_id: str
    sent_at: str
    model: str
    instructions: tuple[PromptInstruction, ...] | None
    tool_names: tuple[str, ...] | None = None
    tool_choice: str | None = None


@dataclass(frozen=True, slots=True)
class _Send:
    call_seq: int
    request_id: str
    sent_at: str
    model: str
    refs: list[dict[str, str]]


def _find_call(calls: Sequence[PromptCall], call_id: str | None, executor_id: str | None, sent_at: str) -> PromptCall | None:
    if call_id:
        return next((call for call in calls if call.call_id == call_id), None)
    if not executor_id:
        return None
    sent = datetime.fromisoformat(sent_at)
    matches = [
        call
        for call in calls
        if call.executor_id == executor_id and call.start is not None and call.end is not None and call.start <= sent <= call.end
    ]
    return matches[0] if len(matches) == 1 else None


def _consider(ref: dict[str, str]) -> bool:
    return ref["f"] in (HEADER_FIELD, "system", "tools") or (ref["f"] in LIST_FIELDS and ref.get("role") != "other")


def _tool_name(value: object, *, fallback_to_type: bool = False) -> str | None:
    if not isinstance(value, dict):
        return None
    function = value.get("function")
    name = function.get("name") if isinstance(function, dict) else value.get("name")
    kind = value.get("type")
    if name is None and fallback_to_type and kind not in ("function", "tool"):
        name = kind
    return name if isinstance(name, str) and re.fullmatch(r"[A-Za-z0-9_.-]{1,128}", name) else None


def _tool_choice(header: dict) -> str:
    if "tool_choice" not in header:
        return "not_sent"
    value = header["tool_choice"]
    mode = value.get("type") if isinstance(value, dict) else value
    if mode in ("auto", "none", "required", "any"):
        return mode
    if mode in ("tool", "function") and (name := _tool_name(value)):
        return f"{mode}: {name}"
    return "unrecognized"


def _instructions(role: str, value: object) -> list[PromptInstruction]:
    if isinstance(value, str):
        return [PromptInstruction(role, value)] if value else []
    if isinstance(value, list):
        return [
            PromptInstruction(role, block["text"])
            for block in value
            if isinstance(block, dict) and block.get("type") in ("text", "input_text") and isinstance(block.get("text"), str)
        ]
    return []


def _project(
    cipher: ReferenceCipher,
    scope: ReferenceScope,
    turn_id: str,
    sends: Sequence[_Send],
    chunks: dict[str, str | None],
) -> list[RecordedPrompt]:
    instructions_by_chunk: dict[tuple[str, str], list[PromptInstruction] | None] = {}
    tools_by_chunk: dict[str, tuple[str, ...] | None] = {}
    choice_by_chunk: dict[str, str] = {}
    for send in sends:
        for ref in send.refs:
            if not _consider(ref):
                continue
            field = ref["f"]
            digest = ref["h"]
            key = field, digest
            if key in instructions_by_chunk or (field == "tools" and digest in tools_by_chunk):
                continue
            ciphertext = chunks.get(digest)
            if ciphertext is None:
                if field == "tools":
                    tools_by_chunk[digest] = None
                    continue
                # A known non-instruction chunk was already excluded. Legacy omitted
                # chunks do not carry enough metadata to prove their role.
                instructions_by_chunk[key] = None
                continue
            plain = cipher.open(scope=scope, purpose=CHUNK_PURPOSE, identity=f"{turn_id}:{digest}", ciphertext=ciphertext)
            if hashlib.sha256(plain).hexdigest() != digest:
                raise ValueError("turn_prompt_chunk_digest_mismatch")
            value = json.loads(plain)
            if field == "tools":
                names = [_tool_name(item, fallback_to_type=True) for item in value] if isinstance(value, list) else [None]
                tools_by_chunk[digest] = tuple(name for name in names if name is not None) if None not in names else None
            elif field == HEADER_FIELD:
                if isinstance(value, dict):
                    choice_by_chunk[digest] = _tool_choice(value)
                value = value.get("instructions") if isinstance(value, dict) else None
                instructions_by_chunk[key] = _instructions("system", value)
            elif field == "system":
                instructions_by_chunk[key] = _instructions("system", value)
            elif isinstance(value, dict) and value.get("role") in ("system", "developer"):
                instructions_by_chunk[key] = _instructions(value["role"], value.get("content"))
            else:
                instructions_by_chunk[key] = []

    prompts = []
    for send in sends:
        parts = [instructions_by_chunk[ref["f"], ref["h"]] for ref in send.refs if _consider(ref) and ref["f"] != "tools"]
        instructions = None if any(part is None for part in parts) else tuple(item for part in parts if part for item in part)
        tools = next((tools_by_chunk[ref["h"]] for ref in send.refs if ref["f"] == "tools"), ())
        choice = next((choice_by_chunk.get(ref["h"]) for ref in send.refs if ref["f"] == HEADER_FIELD), None)
        prompts.append(RecordedPrompt(send.call_seq, send.request_id, send.sent_at, send.model, instructions, tools, choice))
    return prompts


async def read_turn_prompts(
    db: aiosqlite.Connection,
    cipher: ReferenceCipher,
    *,
    scope: ReferenceScope,
    turn_id: str,
    calls: Sequence[PromptCall],
) -> list[RecordedPrompt]:
    """Read only unexpired sends associated with the exact Turn and original owner."""
    if not calls:
        return []
    now = datetime.now(UTC).isoformat()
    async with db.execute(
        "SELECT id, subagent_id, created_at, model, chunk_hashes_json FROM llm_request_records "
        "WHERE turn_id=? AND session_id=? AND team_id=? AND user_id=? AND workspace_id=? AND expires_at>? "
        "ORDER BY created_at, rowid",
        (turn_id, scope.session_id, scope.team_id, scope.user_id, scope.workspace_id, now),
    ) as cursor:
        rows = await cursor.fetchall()

    sends = []
    hashes: set[str] = set()
    for request_id, executor_id, sent_at, model, chunk_refs in rows:
        refs = json.loads(chunk_refs)
        call_id = next((ref.get("call") for ref in refs if ref["f"] == HEADER_FIELD), None)
        call = _find_call(calls, call_id, executor_id, sent_at)
        if call is not None:
            sends.append(_Send(call.seq, request_id, sent_at, model, refs))
            hashes.update(ref["h"] for ref in refs if _consider(ref))

    if not sends:
        return []
    async with db.execute(
        "SELECT chunk_hash, ciphertext FROM llm_request_chunks WHERE turn_id=? AND chunk_hash IN (SELECT value FROM json_each(?))",
        (turn_id, json.dumps(sorted(hashes))),
    ) as cursor:
        chunks = dict(await cursor.fetchall())
    return await anyio.to_thread.run_sync(_project, cipher, scope, turn_id, sends, chunks)
