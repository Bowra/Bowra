"""Durable, create-once deletion identity shared by manual purge and GC.

A committed claim is irrevocable: uncertain storage outcomes are retried against
the same exact key, never unlocked by age. No database transaction spans blob I/O.
This is not document retention or authorization; callers still own those checks.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import TYPE_CHECKING

import aiosqlite
import structlog

from bowhead_core.artifact_store import _open_db
from bowhead_core.artifact_views import delete_views
from bowhead_core.documents.retention import active_ref_sql
from bowhead_core.sqlite_domains import domain_database_path, domain_layout_active
from bowhead_core.sqlite_readable_schema import readable_table_exists

if TYPE_CHECKING:
    from collections.abc import Sequence

    from bowhead_core.artifact_store import ArtifactBackend

log = structlog.get_logger(__name__)

SNAPSHOT_PIN_SQL = (
    "EXISTS(SELECT 1 FROM canvas_export_snapshot_assets p "
    "JOIN canvas_export_snapshots s ON s.id=p.snapshot_id "
    "WHERE p.artifact_id=artifacts.id AND julianday(s.expires_at)>julianday('now'))"
)


def _now() -> str:
    return datetime.now(tz=UTC).isoformat(timespec="microseconds")


async def purge_schema_available(db: aiosqlite.Connection) -> bool:
    """Read-only legacy-store compatibility; never bootstrap lifecycle DDL."""
    async with db.execute("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='artifact_purge_claims'") as cur:
        return await cur.fetchone() is not None


@dataclass(frozen=True)
class PurgeClaim:
    """Exact persisted target; never substitute a newly resolved storage key."""

    artifact_id: str
    path: str
    size: int = 0


@dataclass(frozen=True)
class PurgeResult:
    """Confirmed row removals and this invocation's storage operation outcomes."""

    rows_removed: int = 0
    files_removed: int = 0
    files_failed: int = 0
    bytes_reclaimed: int = 0


async def claim_artifact_purge(
    db_path: str,
    *,
    artifact_id: str,
    user_id: str | None,
    cutoff: str | None = None,
) -> PurgeClaim | None:
    """Recheck trash, owner/age and snapshot retention under a short writer lock.

    A missing migration fails before storage I/O. Already claimed identities may
    be resumed, including after a crash; a completed tombstone is a no-op.
    """
    db_path = domain_database_path(db_path, "content")
    async with _open_db(db_path) as db:
        await db.execute("BEGIN IMMEDIATE")
        if await readable_table_exists(db, "space_deletion_rows"):
            async with db.execute(
                "SELECT 1 FROM space_deletion_rows WHERE table_name='artifacts' AND row_key=json_array(?) LIMIT 1",
                (artifact_id,),
            ) as cursor:
                if await cursor.fetchone() is not None:
                    return None
        async with db.execute(
            "SELECT artifact_id,path,created_by,completed_at FROM artifact_purge_claims WHERE artifact_id=?",
            (artifact_id,),
        ) as cur:
            existing = await cur.fetchone()
        if existing is not None:
            if existing[3] is not None or (user_id is not None and existing[2] != user_id):
                return None
            async with db.execute("SELECT size FROM artifacts WHERE id=?", (artifact_id,)) as cur:
                size_row = await cur.fetchone()
            return PurgeClaim(str(existing[0]), str(existing[1]), int(size_row[0]) if size_row else 0)
        async with db.execute(
            "SELECT id,path,size FROM artifacts WHERE id=? AND deleted_at IS NOT NULL "
            "AND (? IS NULL OR created_by=?) AND (? IS NULL OR deleted_at<?) "
            f"AND NOT {SNAPSHOT_PIN_SQL} AND NOT {await active_ref_sql(db)} "
            "AND NOT EXISTS(SELECT 1 FROM artifacts other WHERE other.path=artifacts.path AND other.id<>artifacts.id)",
            (artifact_id, user_id, user_id, cutoff, cutoff),
        ) as cur:
            row = await cur.fetchone()
        if row is None:
            return None
        from bowhead_core.file_retention import auto_purge_allowed

        if not await auto_purge_allowed(db, db_path, artifact_id):
            return None
        await db.execute(
            "INSERT INTO artifact_purge_claims(artifact_id,path,created_by,claimed_at) SELECT id,path,created_by,? FROM artifacts WHERE id=?",
            (_now(), artifact_id),
        )
        await db.commit()
        return PurgeClaim(str(row[0]), str(row[1]), int(row[2]))


async def _complete_purge(db_path: str, claim: PurgeClaim) -> int:
    db_path = domain_database_path(db_path, "content")
    split = domain_layout_active(db_path)
    if split:
        async with _open_db(db_path) as content:
            async with content.execute("SELECT path,completed_at FROM artifact_purge_claims WHERE artifact_id=?", (claim.artifact_id,)) as cursor:
                existing = await cursor.fetchone()
            if existing is None or existing[0] != claim.path:
                raise RuntimeError("artifact purge identity mismatch")
            if existing[1] is not None:
                return 0
        # The durable content purge claim already fences new attachment refs.
        # Release the execution writer before recording content completion.
        async with _open_db(domain_database_path(db_path, "execution")) as execution:
            await execution.execute("BEGIN IMMEDIATE")
            await execution.execute("DELETE FROM session_attachments WHERE artifact_id=?", (claim.artifact_id,))
            await execution.execute("DELETE FROM turn_attachments WHERE artifact_id=?", (claim.artifact_id,))
            await execution.commit()
    async with _open_db(db_path) as db:
        await db.execute("BEGIN IMMEDIATE")
        async with db.execute("SELECT path,completed_at FROM artifact_purge_claims WHERE artifact_id=?", (claim.artifact_id,)) as cur:
            row = await cur.fetchone()
        if row is None or row[0] != claim.path:
            raise RuntimeError("artifact purge identity mismatch")
        if row[1] is not None:
            return 0
        # Triggers prevent restoration/new references after claim. These legacy
        # attachment FKs predate CASCADE; all removals and completion commit once.
        if not split:
            await db.execute("DELETE FROM session_attachments WHERE artifact_id=?", (claim.artifact_id,))
            await db.execute("DELETE FROM turn_attachments WHERE artifact_id=?", (claim.artifact_id,))
        cur = await db.execute("DELETE FROM artifacts WHERE id=? AND path=?", (claim.artifact_id, claim.path))
        removed = cur.rowcount
        await db.execute(
            "UPDATE artifact_purge_claims SET completed_at=? WHERE artifact_id=? AND completed_at IS NULL",
            (_now(), claim.artifact_id),
        )
        await db.commit()
        return removed


async def purge_artifacts(
    db_path: str,
    backend: ArtifactBackend,
    artifact_ids: Sequence[str],
    *,
    user_id: str | None,
    cutoff: str | None = None,
) -> PurgeResult:
    """Delete exact claimed keys; failures keep the durable recovery work item."""
    removed = files = failed = reclaimed = 0
    for artifact_id in dict.fromkeys(artifact_ids):
        claim = await claim_artifact_purge(db_path, artifact_id=artifact_id, user_id=user_id, cutoff=cutoff)
        if claim is None:
            continue
        acknowledged_bytes = 0
        try:
            try:
                await backend.delete(claim.path)
                files += 1
                acknowledged_bytes = claim.size
            except FileNotFoundError:
                pass  # Confirmed absence is an idempotent successful storage result.
            # Kept renders hold the file's content too; they go before the row (docx design §5.2).
            await delete_views(backend, artifact_id)
        except Exception as exc:  # noqa: BLE001 - next artifact may still be collectible
            failed += 1
            log.warning("artifact.purge_storage_failed", artifact_id=artifact_id, error_type=type(exc).__name__)
            continue
        completed = await _complete_purge(db_path, claim)
        removed += completed
        if completed:
            reclaimed += acknowledged_bytes
    return PurgeResult(rows_removed=removed, files_removed=files, files_failed=failed, bytes_reclaimed=reclaimed)
