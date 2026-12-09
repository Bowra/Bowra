"""Retain Space deletion requests until the background cleanup is acknowledged."""

from __future__ import annotations

import fcntl
import hashlib
import json
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path

import aiosqlite
import anyio
import structlog

from bowhead_core.space_governance import SpaceGovernanceError
from bowhead_core.sqlite_domain_runtime import connect
from bowhead_core.user_store import UserStore, _read_team_role_in_tx

logger = structlog.get_logger(__name__)
ARCHIVE_RETENTION = timedelta(days=30)
ADMIN_RETRY_CODES = frozenset(
    {
        "workspace_deletion_knowledge_database_missing",
        "workspace_deletion_knowledge_schema_invalid",
        "workspace_deletion_storage_unavailable",
    }
)
STORAGE_RETRY_CODE = "workspace_deletion_file_storage_retry"


async def record_unknown_archive_times(users: UserStore, *, now: datetime) -> None:
    """Start the waiting period for historical archives with no reliable timestamp."""
    async with connect(users.db_path) as db:
        await db.execute(
            "INSERT OR IGNORE INTO space_archive_clock (workspace_id,archived_at) SELECT id,? FROM workspaces WHERE status='archived'",
            (now.isoformat(),),
        )
        await db.commit()


def space_deletion_eligibility(status: str, archived_at: str | None, now: datetime) -> datetime:
    if status != "archived":
        raise SpaceGovernanceError("workspace_not_archived")
    eligible_at = datetime.fromisoformat(archived_at) + ARCHIVE_RETENTION if archived_at else None
    if eligible_at is not None and eligible_at.tzinfo is None:
        eligible_at = eligible_at.replace(tzinfo=UTC)
    if eligible_at is None or now <= eligible_at:
        raise SpaceGovernanceError("workspace_archive_retention", {"eligible_at": eligible_at.isoformat() if eligible_at else None})
    return eligible_at


async def check_space_deletion(db: aiosqlite.Connection, *, team_id: str, workspace_id: str, now: datetime | None = None) -> str:
    async with db.execute(
        "SELECT w.status,a.archived_at,w.name FROM workspaces w LEFT JOIN space_archive_clock a ON a.workspace_id=w.id WHERE w.id=? AND w.team_id=?",
        (workspace_id, team_id),
    ) as cursor:
        space = await cursor.fetchone()
    if space is None:
        raise SpaceGovernanceError("workspace_not_found")
    space_deletion_eligibility(space[0], space[1], now or datetime.now(UTC))
    return space[2]


async def request_space_deletion(
    users: UserStore,
    *,
    team_id: str,
    workspace_id: str,
    actor_id: str,
    now: datetime | None = None,
    conn: aiosqlite.Connection | None = None,
) -> str:
    now = now or datetime.now(UTC)
    if conn is None:
        async with connect(users.db_path) as db:
            await db.execute("BEGIN IMMEDIATE")
            result = await request_space_deletion(users, team_id=team_id, workspace_id=workspace_id, actor_id=actor_id, now=now, conn=db)
            await db.commit()
            return result
    if await _read_team_role_in_tx(conn, user_id=actor_id, team_id=team_id, require_active_principal=True) not in {"owner", "team_admin"}:
        raise SpaceGovernanceError("not_team_admin")
    async with conn.execute("SELECT team_id,state FROM space_deletion_jobs WHERE workspace_id=?", (workspace_id,)) as cursor:
        job = await cursor.fetchone()
    if job is not None and job[0] == team_id and job[1] == "completed":
        return "completed"
    await check_space_deletion(conn, team_id=team_id, workspace_id=workspace_id, now=now)
    if job is None:
        await conn.execute(
            "INSERT INTO space_deletion_jobs(workspace_id,team_id,requested_by,requested_at) VALUES (?,?,?,?)",
            (workspace_id, team_id, actor_id, now.isoformat()),
        )
    elif job[0] == team_id:
        await conn.execute(
            "UPDATE space_deletion_jobs SET next_attempt_at=NULL,retry_code=NULL,failure_json=NULL WHERE workspace_id=?", (workspace_id,)
        )
    else:
        raise SpaceGovernanceError("workspace_not_found")
    return "pending"


async def space_deletion_receipt(users: UserStore, *, team_id: str, workspace_id: str) -> dict:
    async with (
        connect(users.db_path) as db,
        db.execute(
            "SELECT state,failure_json,next_attempt_at,retry_code FROM space_deletion_jobs WHERE workspace_id=? AND team_id=?",
            (workspace_id, team_id),
        ) as cursor,
    ):
        job = await cursor.fetchone()
    if job is None:
        return {}
    if job[1]:
        return {"status": "failed", **json.loads(job[1])}
    if job[0] == "completed":
        return {"status": "space_deleted"}
    if job[0] == "running":
        return {"status": "space_deletion_running"}
    if job[2]:
        retry_code = job[3] or "workspace_deletion_cleanup_retry"
        status = "space_deletion_needs_admin" if retry_code in ADMIN_RETRY_CODES else "space_deletion_retrying"
        return {"status": status, "retry_code": retry_code, "next_attempt_at": job[2]}
    return {"status": "space_deletion_queued"}


class SpaceDeletionWorker:
    """Run each durable request under an exclusive local-storage lock."""

    def __init__(
        self,
        users: UserStore,
        cleanup: Callable[[str, str], Awaitable[None]],
    ) -> None:
        self.users = users
        self.cleanup = cleanup
        self.lock_dir = Path(users.db_path).parent / ".space-deletion-locks"
        self._wake = anyio.Event()

    def wake(self) -> None:
        self._wake.set()

    async def run(self) -> None:
        initialized = False
        while True:
            self._wake = anyio.Event()
            try:
                if not initialized:
                    await record_unknown_archive_times(self.users, now=datetime.now(UTC))
                    initialized = True
                await self.run_once()
            except Exception:
                logger.exception("space_deletion_queue_failed")
            with anyio.move_on_after(60):
                await self._wake.wait()

    async def run_once(self) -> None:
        now = datetime.now(UTC)
        async with (
            connect(self.users.db_path) as db,
            db.execute(
                "SELECT workspace_id,team_id FROM space_deletion_jobs "
                "WHERE state!='completed' AND failure_json IS NULL AND (next_attempt_at IS NULL OR julianday(next_attempt_at)<=julianday(?)) ORDER BY requested_at",
                (now.isoformat(),),
            ) as cursor,
        ):
            jobs = await cursor.fetchall()
        if not jobs:
            return
        self.lock_dir.mkdir(mode=0o700, exist_ok=True)
        for workspace_id, team_id in jobs:
            lock_name = hashlib.sha256(workspace_id.encode()).hexdigest()
            with (self.lock_dir / lock_name).open("ab") as lock:
                try:
                    fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    continue
                await self._run_one(workspace_id, team_id)

    async def _run_one(self, workspace_id: str, team_id: str) -> None:
        async with connect(self.users.db_path) as db:
            claim = await db.execute(
                "UPDATE space_deletion_jobs SET state='running',next_attempt_at=NULL,retry_code=NULL "
                "WHERE workspace_id=? AND state!='completed' AND failure_json IS NULL "
                "AND (next_attempt_at IS NULL OR julianday(next_attempt_at)<=julianday(?))",
                (workspace_id, datetime.now(UTC).isoformat()),
            )
            await db.commit()
            if claim.rowcount != 1:
                return
        try:
            async with connect(self.users.db_path) as db:
                async with db.execute(
                    "SELECT j.plan_sealed, w.id FROM space_deletion_jobs j LEFT JOIN workspaces w ON w.id=j.workspace_id WHERE j.workspace_id=?",
                    (workspace_id,),
                ) as cursor:
                    sealed, root_id = await cursor.fetchone()
                if root_id is not None or not sealed:
                    await check_space_deletion(db, team_id=team_id, workspace_id=workspace_id)
            await self.cleanup(workspace_id, team_id)
            async with connect(self.users.db_path) as db:
                await db.execute("BEGIN IMMEDIATE")
                async with db.execute(
                    "UPDATE space_deletion_jobs SET state='completed', completed_at=?, next_attempt_at=NULL "
                    "WHERE workspace_id=? AND NOT EXISTS (SELECT 1 FROM workspaces WHERE id=?) "
                    "AND NOT EXISTS (SELECT 1 FROM space_deletion_rows WHERE workspace_id=?) "
                    "AND NOT EXISTS (SELECT 1 FROM space_deletion_objects WHERE workspace_id=?) RETURNING requested_by",
                    (datetime.now(UTC).isoformat(), workspace_id, workspace_id, workspace_id, workspace_id),
                ) as cursor:
                    completed = await cursor.fetchone()
                if completed is None:
                    raise SpaceGovernanceError("workspace_deletion_incomplete")
                await self.users.write_admin_audit_log(
                    actor_user_id=completed[0],
                    team_id=team_id,
                    action="workspace_permanently_deleted",
                    target_kind="workspace",
                    target_id=workspace_id,
                    scope="team",
                    payload={},
                    conn=db,
                )
                await db.commit()
        except Exception as exc:
            if isinstance(exc, SpaceGovernanceError) and exc.code in {"workspace_not_found", "workspace_not_archived", "workspace_archive_retention"}:
                async with connect(self.users.db_path) as db:
                    await db.execute("BEGIN IMMEDIATE")
                    for table in ("space_deletion_rows", "space_deletion_objects"):
                        await db.execute(
                            f"DELETE FROM {table} WHERE workspace_id=? AND EXISTS "
                            "(SELECT 1 FROM space_deletion_jobs WHERE workspace_id=? AND plan_sealed=0)",  # noqa: S608
                            (workspace_id, workspace_id),
                        )
                    await db.execute(
                        "UPDATE space_deletion_jobs SET state='pending',next_attempt_at=NULL,failure_json=? WHERE workspace_id=?",
                        (json.dumps({"code": exc.code, **(exc.details or {})}), workspace_id),
                    )
                    await db.commit()
                return
            logger.warning("space_deletion_retry", workspace_id=workspace_id, error_type=type(exc).__name__)
            code = exc.code if isinstance(exc, SpaceGovernanceError) else None
            retry_code = code if code in ADMIN_RETRY_CODES or code == STORAGE_RETRY_CODE else "workspace_deletion_cleanup_retry"
            delay = timedelta(minutes=5 if retry_code in ADMIN_RETRY_CODES else 1)
            async with connect(self.users.db_path) as db:
                await db.execute(
                    "UPDATE space_deletion_jobs SET state='pending',next_attempt_at=?,retry_code=? WHERE workspace_id=?",
                    ((datetime.now(UTC) + delay).isoformat(), retry_code, workspace_id),
                )
                await db.commit()
