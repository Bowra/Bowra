"""Team member storage accounting and transactional artifact admission."""

from __future__ import annotations

import json
import time
from dataclasses import dataclass

import aiosqlite

from bowhead_core._db import open_shared_ctx
from bowhead_core.execution_limits import SETTINGS_KEY, parse_stored
from bowhead_core.team_settings_store import TeamSettingsStore

_GIB = 1024**3
_RESERVATION_SECONDS = 3600
_FILE_KINDS = frozenset({"user_upload", "deliverable", "canvas_export", "tool_data", "sandbox_output", "web_clip"})
_INTERNAL_PRODUCER = "template_document_internal_v1"


def chargeable_file(kind: str, producer: str) -> bool:
    return kind in _FILE_KINDS and producer != _INTERNAL_PRODUCER


class MemberStorageError(Exception):
    def __init__(self, code: str, status: int, **details: int | str) -> None:
        super().__init__(code)
        self.code = code
        self.status = status
        self.details = details


@dataclass(frozen=True)
class MemberStorageQuota:
    user_id: str
    team_id: str
    tier: str
    workspace_ids_json: str
    include_unassigned: bool
    limit_bytes: int

    async def usage(self, db: aiosqlite.Connection) -> dict[str, int | str]:
        async with db.execute(
            """SELECT
                COALESCE(SUM(CASE WHEN status NOT IN ('pending_upload','confirming','expiring') THEN size END), 0),
                COALESCE(SUM(CASE WHEN status IN ('pending_upload','confirming','expiring') THEN size END), 0) +
                (SELECT COALESCE(SUM(size),0) FROM member_storage_reservations WHERE team_id=? AND user_id=? AND expires_at>?)
               FROM artifacts
               WHERE created_by=? AND status <> 'missing' AND (COALESCE(producer_kind,'') <> ? OR source='template_document')
                 AND kind IN (SELECT value FROM json_each(?))
                 AND (workspace_id IN (SELECT value FROM json_each(?)) OR (? AND (workspace_id IS NULL OR workspace_id='__team__')))""",
            (
                self.team_id,
                self.user_id,
                int(time.time()),
                self.user_id,
                _INTERNAL_PRODUCER,
                json.dumps(sorted(_FILE_KINDS)),
                self.workspace_ids_json,
                self.include_unassigned,
            ),
        ) as cursor:
            row = await cursor.fetchone()
        used, pending = (int(row[0]), int(row[1])) if row is not None else (0, 0)
        return {
            "tier": self.tier,
            "used_bytes": used,
            "reserved_bytes": pending,
            "limit_bytes": self.limit_bytes,
            "remaining_bytes": max(0, self.limit_bytes - used - pending),
        }

    async def require_capacity(self, db: aiosqlite.Connection, size: int) -> None:
        """Call under the same write transaction as inserting or increasing the reservation."""
        usage = await self.usage(db)
        if size > int(usage["remaining_bytes"]):
            raise MemberStorageError("file_storage_quota_exceeded", 409, requested_bytes=size, **usage)

    async def reserve(self, db_path: str, artifact_id: str, size: int) -> None:
        async with open_shared_ctx(db_path) as db:
            await db.execute("BEGIN IMMEDIATE")
            await self.require_capacity(db, size)
            now = int(time.time())
            await db.execute("DELETE FROM member_storage_reservations WHERE expires_at<=?", (now,))
            await db.execute(
                "INSERT INTO member_storage_reservations(artifact_id,team_id,user_id,size,expires_at) VALUES (?,?,?,?,?)",
                (artifact_id, self.team_id, self.user_id, size, now + _RESERVATION_SECONDS),
            )
            await db.commit()


async def member_storage_quota(core_db_path: str, user_id: str, workspace_id: str | None) -> MemberStorageQuota:
    """Resolve the Team through authoritative membership and Space ownership."""
    async with open_shared_ctx(core_db_path) as db:
        async with db.execute(
            "SELECT m.team_id,u.tier FROM team_members m JOIN users u ON u.id=m.user_id "
            "WHERE m.user_id=? AND m.status='active' AND u.status='active'",
            (user_id,),
        ) as cursor:
            memberships = {str(team_id): tier for team_id, tier in await cursor.fetchall()}
        if workspace_id:
            async with db.execute("SELECT team_id FROM workspaces WHERE id=?", (workspace_id,)) as cursor:
                workspace = await cursor.fetchone()
            team_id = str(workspace[0]) if workspace else ""
        else:
            team_id = next(iter(memberships)) if len(memberships) == 1 else ""
        if team_id not in memberships:
            raise MemberStorageError("file_storage_scope_unavailable", 403)
        async with db.execute("SELECT id FROM workspaces WHERE team_id=?", (team_id,)) as cursor:
            spaces = [str(row[0]) for row in await cursor.fetchall()]
        stored_limits = await TeamSettingsStore.get_with_connection(db, team_id, SETTINGS_KEY)
    tier = "ultra" if memberships[team_id] == "ultra" else "pro"
    limit = parse_stored(stored_limits).member_storage_gib(tier) * _GIB
    return MemberStorageQuota(user_id, team_id, tier, json.dumps(spaces), len(memberships) == 1, limit)


async def consume_reservation(db: aiosqlite.Connection, artifact_id: str) -> None:
    """Replace a live reservation with its artifact in the caller's transaction."""
    cursor = await db.execute("DELETE FROM member_storage_reservations WHERE artifact_id=? AND expires_at>?", (artifact_id, int(time.time())))
    if cursor.rowcount != 1:
        raise MemberStorageError("file_storage_reservation_expired", 409)


async def release_reservation(db_path: str, artifact_id: str) -> None:
    async with open_shared_ctx(db_path) as db:
        await db.execute("DELETE FROM member_storage_reservations WHERE artifact_id=?", (artifact_id,))
        await db.commit()


async def reconcile_presigned_storage_size(
    db_path: str, quota: MemberStorageQuota | None, artifact_id: str, declared_size: int, actual_size: int, maximum_size: int
) -> None:
    """Retain a pending upload's capacity until its observed size can be committed."""
    if quota is None or actual_size <= declared_size:
        return
    async with open_shared_ctx(db_path) as db:
        await db.execute("BEGIN IMMEDIATE")
        try:
            if actual_size > maximum_size:
                raise MemberStorageError("file_too_large", 413, actual_bytes=actual_size, maximum_bytes=maximum_size)
            await quota.require_capacity(db, actual_size - declared_size)
        except MemberStorageError:
            await db.execute("UPDATE artifacts SET status='pending_upload' WHERE id=? AND status='confirming'", (artifact_id,))
            await db.commit()
            raise
        await db.execute("UPDATE artifacts SET size=? WHERE id=? AND status='confirming'", (actual_size, artifact_id))
        await db.commit()
