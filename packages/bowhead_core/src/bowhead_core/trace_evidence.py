"""Host-private trace storage. The diagnostic request is the lifetime and deletion root."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

import aiosqlite
from bowhead_router.invocation import canonical_transport_bytes as encode
from bowhead_router.request_record import RequestRecordEntry

from bowhead_core.chat_reference_storage import ReferenceCipher, ReferenceScope
from bowhead_core.context_assembly import is_cleared
from bowhead_core.context_hygiene import is_cleared_result
from bowhead_core.llm_request_record import OMIT_CHUNK_BYTES
from bowhead_core.secret_redaction import redact_secrets
from bowhead_core.trace_capture import Fact

DECISIONS = "trace_model_decisions"
ACTIONS = "trace_tool_actions"
OBSERVATIONS = "trace_observations"
type Entry = Fact | RequestRecordEntry


@dataclass(frozen=True, slots=True)
class Anchor:
    record: str
    scope: ReferenceScope
    expires: str


@dataclass(frozen=True, slots=True)
class Item:
    field: str
    ordinal: int
    block: int
    call_id: str | None
    digest: str
    omitted: bool
    content: Any

    @property
    def key(self) -> tuple[str, int, int]:
        return (self.field, self.ordinal, self.block)


def wire_items(body: dict) -> Iterator[Item]:
    """Index the actual provider representation, including merged Anthropic user blocks."""
    for field in ("messages", "input"):
        parts = body.get(field)
        if not isinstance(parts, list):
            continue
        for index, part in enumerate(parts):
            if not isinstance(part, dict):
                continue
            blocks = []
            if part.get("role") == "tool":
                blocks.append((-1, part.get("tool_call_id"), part.get("content")))
            elif part.get("type") == "function_call_output":
                blocks.append((-1, part.get("call_id"), part.get("output")))
            elif part.get("role") == "user" and isinstance(part.get("content"), list):
                for j, b in enumerate(part["content"]):
                    if isinstance(b, dict) and b.get("type") == "tool_result":
                        blocks.append((j, b.get("tool_use_id"), b.get("content")))
            if blocks:
                raw = encode(part)
                digest = hashlib.sha256(raw).hexdigest()
                for block, call_id, content in blocks:
                    yield Item(field, index, block, call_id, digest, len(raw) > OMIT_CHUNK_BYTES, content)


async def anchor(db: aiosqlite.Connection, entry: Entry) -> Anchor | None:
    usage = entry.usage
    if not (usage.turn_id and usage.team_id and usage.workspace_id and usage.user_id):
        return None
    # A server action has no selected model request. Use a Turn record solely as
    # an erasure root. Never infer a decision from this record.
    server = isinstance(entry, Fact) and entry.action and not entry.call and not entry.record_id
    if not server and not entry.record_id:
        return None
    sql = """SELECT id,session_id,expires_at,subagent_id,json_extract(chunk_hashes_json,'$[0].call'),request_digest
            FROM llm_request_records WHERE turn_id=? AND team_id=? AND workspace_id=? AND user_id=? AND expires_at>? """
    params: tuple[object, ...] = (usage.turn_id, usage.team_id, usage.workspace_id, usage.user_id, datetime.now(UTC).isoformat())
    if server:
        sql += "ORDER BY created_at,id LIMIT 1"
    else:
        sql += "AND id=?"
        params += (entry.record_id,)
    async with db.execute(sql, params) as cur:
        row = await cur.fetchone()
    if row is None:
        return None
    if isinstance(entry, Fact):
        if not server and (row[3] != entry.executor or row[4] != entry.call):
            return None
    elif row[5] != entry.request_digest:
        return None
    scope = ReferenceScope(team_id=usage.team_id, user_id=usage.user_id, workspace_id=usage.workspace_id, session_id=row[1], policy_epoch=0)
    return Anchor(row[0], scope, row[2])


def identity(turn: str, record: str, key: tuple) -> str:
    return hashlib.sha256(encode([turn, record, *key])).hexdigest()


def prepare(entry: Entry, root: Anchor, cipher: ReferenceCipher) -> list[tuple[str, tuple]]:
    """Run parsing, secret detection, hashing and encryption outside the write lease."""
    rows = []
    turn = entry.usage.turn_id
    if not turn:
        return []
    created = datetime.now(UTC).isoformat()

    def seal(table: str, key: tuple, state: str, body: dict) -> None:
        data = encode(dict(version=1, state=state, key=key, **body))
        sealed = cipher.seal(scope=root.scope, purpose=table, identity=identity(turn, root.record, key), content=data)
        rows.append((table, (turn, root.record, *key, 1, state, hashlib.sha256(data).hexdigest(), sealed, created, root.expires)))

    if isinstance(entry, Fact):
        payload = json.loads(entry.metadata)
        payload.update(executor=entry.executor, call=entry.call, parts={})
        for name, part in entry.parts:
            state = part.state
            if part.data and redact_secrets(part.data.decode())[1]:
                state = "restricted"
            payload["parts"][name] = {"state": state}
            if state == "complete":
                payload["parts"][name]["value"] = json.loads(part.data)
        seal(ACTIONS if entry.action else DECISIONS, (entry.action or entry.call,), entry.state, payload)
    else:
        items = list(wire_items(json.loads(entry.canonical_body)))
        sources = entry.observations
        aligned = len(items) == len(sources) and all(i.call_id and i.call_id == s.call_id for i, s in zip(items, sources, strict=True))
        for n, item in enumerate(items):
            source = sources[n] if aligned else None
            action = source.action_id if source else None
            state = "observed"
            if item.omitted:
                state = "omitted"
            elif not action:
                state = "ambiguous_origin"
            elif is_cleared(item.content) or is_cleared_result(item.content):
                state = "cleared"
            elif source and source.transformed:
                state = "transformed"
            seal(OBSERVATIONS, (*item.key, action), state, {"item_digest": item.digest, "executor": entry.subagent_id})
    return rows


async def write(db: aiosqlite.Connection, rows: list[tuple[str, tuple]]) -> None:
    """All keys are internal. Preserve the first payload and make competing facts unusable."""
    for table, values in rows:
        if table not in (DECISIONS, ACTIONS, OBSERVATIONS):
            raise ValueError("unknown_trace_relation")
        marks = ",".join("?" for _ in values)
        await db.execute(
            f"""INSERT INTO {table} VALUES({marks})
            ON CONFLICT DO UPDATE SET state='digest_conflict'
            WHERE digest<>excluded.digest OR record_id<>excluded.record_id""",
            values,
        )


def open_fact(cipher: ReferenceCipher, scope: ReferenceScope, table: str, row: dict) -> dict:
    key = (row["trace_call_id"],) if table == DECISIONS else (row["action_id"],)
    if table == OBSERVATIONS:
        key = (row["field"], row["item_ordinal"], row["block_ordinal"], row["action_id"])
    if row["state"] == "digest_conflict" or row["schema_version"] != 1:
        raise ValueError("digest_conflict")
    data = cipher.open(scope=scope, purpose=table, identity=identity(row["turn_id"], row["record_id"], key), ciphertext=row["ciphertext"])
    fact = json.loads(data)
    if hashlib.sha256(data).hexdigest() != row["digest"] or fact["state"] != row["state"] or fact["version"] != 1 or fact["key"] != list(key):
        raise ValueError("digest_conflict")
    return fact
