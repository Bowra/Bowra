"""Per-person state of Home timeline items (tech design §4.4 and §4.5).

One row per person and item key records when the item was first shown, clicked, done (with the Turn
that did it) or dismissed. A dismissal may carry a broader ``dismiss_key`` (for a repeated task, the
Agent or Skill), so the same suggestion does not return under a new item key. The table is created by
revision 0257; this store never issues DDL.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Literal

import aiosqlite

from bowhead_core._db import open_shared_ctx, repeat_when_authority_busy
from bowhead_core.sqlite_domains import domain_database_path, domain_layout_active, require_domain_schema

if TYPE_CHECKING:
    from collections.abc import Iterable, Sequence
    from pathlib import Path

# ``open``: a click on an item that opens a page; opening it is the step, so it is also done.
ItemAction = Literal["click", "open", "done", "dismiss", "undo_dismiss"]
TextStatus = Literal["written", "declined", "failed"]

# Model text is rewritten whenever its input changes; a row nobody reads for 30 days is dead weight.
TEXT_RETENTION = timedelta(days=30)
# Item state outlives every time window (the longest is 90 days of Agent use for a repeated task).
ITEM_RETENTION = timedelta(days=90)

_ITEM_COLUMNS = "item_key, item_type, first_shown_at, clicked_at, done_at, done_session_id, done_turn_id, dismissed_at, dismiss_key"


@dataclass(frozen=True, slots=True)
class TimelineItemState:
    item_key: str
    item_type: str
    first_shown_at: str | None
    clicked_at: str | None
    done_at: str | None
    done_session_id: str | None
    done_turn_id: str | None
    dismissed_at: str | None
    dismiss_key: str | None


@dataclass(frozen=True, slots=True)
class StoredText:
    """Model text for one item and locale, tied to the digest of the input it was written from."""

    candidate_digest: str
    status: TextStatus
    label: str | None
    prompt: str | None
    model_ref: str | None
    created_at: str


def _iso(moment: datetime) -> str:
    return moment.astimezone(UTC).isoformat(timespec="seconds")


def _state(row: aiosqlite.Row | tuple) -> TimelineItemState:
    return TimelineItemState(*(None if value is None else str(value) for value in row))


async def _run(db: aiosqlite.Connection, sql: str, params: Sequence[object]) -> int:
    """Execute one write and close its cursor at once: a pooled connection must not keep it open."""
    async with db.execute(sql, params) as cursor:
        return cursor.rowcount or 0


class HomeTimelineStore:
    def __init__(self, path: str | Path) -> None:
        self._path = str(domain_database_path(path, "core"))

    @property
    def db_path(self) -> str:
        return self._path

    async def initialize(self) -> None:
        if domain_layout_active(self._path):
            async with open_shared_ctx(self._path) as db:
                await require_domain_schema(db, "core")

    async def states(self, user_id: str, keys: Iterable[str]) -> dict[str, TimelineItemState]:
        wanted = tuple(dict.fromkeys(keys))
        if not wanted:
            return {}
        placeholders = ",".join("?" * len(wanted))
        async with (
            open_shared_ctx(self._path) as db,
            db.execute(
                f"SELECT {_ITEM_COLUMNS} FROM home_timeline_item WHERE user_id=? AND item_key IN ({placeholders})",
                (user_id, *wanted),
            ) as cursor,
        ):
            rows = await cursor.fetchall()
        return {str(row[0]): _state(row) for row in rows}

    async def dismissed_keys(self, user_id: str) -> frozenset[str]:
        """Item keys and broader dismissal keys the person said they do not need."""
        async with (
            open_shared_ctx(self._path) as db,
            db.execute(
                "SELECT item_key, dismiss_key FROM home_timeline_item WHERE user_id=? AND dismissed_at IS NOT NULL",
                (user_id,),
            ) as cursor,
        ):
            rows = await cursor.fetchall()
        return frozenset(str(value) for row in rows for value in row if value)

    async def texts(self, user_id: str, keys: Iterable[str], locale: str) -> dict[str, StoredText]:
        wanted = tuple(dict.fromkeys(keys))
        if not wanted:
            return {}
        placeholders = ",".join("?" * len(wanted))
        async with (
            open_shared_ctx(self._path) as db,
            db.execute(
                "SELECT item_key, candidate_digest, status, label, prompt, model_ref, created_at FROM home_timeline_text "
                f"WHERE user_id=? AND locale=? AND item_key IN ({placeholders})",
                (user_id, locale, *wanted),
            ) as cursor,
        ):
            rows = await cursor.fetchall()
        return {str(row[0]): StoredText(*row[1:]) for row in rows}

    @repeat_when_authority_busy()
    async def put_text(
        self,
        user_id: str,
        item_key: str,
        locale: str,
        text: StoredText,
    ) -> None:
        """Keep the newest text for an item and locale; a changed input replaces the earlier one."""
        async with open_shared_ctx(self._path) as db:
            await db.execute("BEGIN IMMEDIATE")
            try:
                await _run(
                    db,
                    "INSERT INTO home_timeline_text (user_id, item_key, locale, candidate_digest, status, label, prompt, "
                    "model_ref, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) "
                    "ON CONFLICT(user_id, item_key, locale) DO UPDATE SET candidate_digest=excluded.candidate_digest, "
                    "status=excluded.status, label=excluded.label, prompt=excluded.prompt, model_ref=excluded.model_ref, "
                    "created_at=excluded.created_at",
                    (
                        user_id,
                        item_key,
                        locale,
                        text.candidate_digest,
                        text.status,
                        text.label,
                        text.prompt,
                        text.model_ref,
                        text.created_at,
                    ),
                )
                await db.commit()
            except BaseException:
                await db.rollback()
                raise

    @repeat_when_authority_busy()
    async def mark_shown(
        self,
        user_id: str,
        items: Sequence[tuple[str, str]],
        *,
        now: datetime | None = None,
    ) -> list[str]:
        """Record the first showing of each ``(item_key, item_type)`` and return the keys shown for the first time."""
        if not items:
            return []
        stamp = _iso(now or datetime.now(UTC))
        first: list[str] = []
        async with open_shared_ctx(self._path) as db:
            await db.execute("BEGIN IMMEDIATE")
            try:
                for key, item_type in dict(items).items():
                    async with db.execute(
                        "INSERT INTO home_timeline_item (user_id, item_key, item_type, first_shown_at, updated_at) "
                        "VALUES (?, ?, ?, ?, ?) "
                        "ON CONFLICT(user_id, item_key) DO UPDATE SET first_shown_at=excluded.first_shown_at, "
                        "updated_at=excluded.updated_at WHERE home_timeline_item.first_shown_at IS NULL "
                        "RETURNING item_key",
                        (user_id, key, item_type, stamp, stamp),
                    ) as cursor:
                        if await cursor.fetchone() is not None:
                            first.append(key)
                await db.commit()
            except BaseException:
                await db.rollback()
                raise
        return first

    @repeat_when_authority_busy()
    async def record(
        self,
        user_id: str,
        item_key: str,
        item_type: str,
        action: ItemAction,
        *,
        dismiss_key: str | None = None,
        session_id: str | None = None,
        turn_id: str | None = None,
        now: datetime | None = None,
    ) -> TimelineItemState:
        stamp = _iso(now or datetime.now(UTC))
        updates = {
            "click": ("clicked_at=?", (stamp,)),
            "open": ("clicked_at=?, done_at=?", (stamp, stamp)),
            "done": ("done_at=?, done_session_id=?, done_turn_id=?", (stamp, session_id, turn_id)),
            "dismiss": ("dismissed_at=?, dismiss_key=?", (stamp, dismiss_key)),
            "undo_dismiss": ("dismissed_at=NULL, dismiss_key=NULL", ()),
        }
        assignment, values = updates[action]
        async with open_shared_ctx(self._path) as db:
            await db.execute("BEGIN IMMEDIATE")
            try:
                await _run(
                    db,
                    "INSERT INTO home_timeline_item (user_id, item_key, item_type, updated_at) VALUES (?, ?, ?, ?) "
                    "ON CONFLICT(user_id, item_key) DO NOTHING",
                    (user_id, item_key, item_type, stamp),
                )
                await _run(
                    db,
                    f"UPDATE home_timeline_item SET {assignment}, updated_at=? WHERE user_id=? AND item_key=?",
                    (*values, stamp, user_id, item_key),
                )
                async with db.execute(
                    f"SELECT {_ITEM_COLUMNS} FROM home_timeline_item WHERE user_id=? AND item_key=?",
                    (user_id, item_key),
                ) as cursor:
                    row = await cursor.fetchone()
                await db.commit()
            except BaseException:
                await db.rollback()
                raise
        assert row is not None
        return _state(row)

    @repeat_when_authority_busy()
    async def prune(self, *, now: datetime | None = None) -> int:
        """Delete stale model text and item state; dismissals keyed by Agent or Skill stay until account erasure."""
        moment = now or datetime.now(UTC)
        async with open_shared_ctx(self._path) as db:
            await db.execute("BEGIN IMMEDIATE")
            try:
                removed = await _run(
                    db,
                    "DELETE FROM home_timeline_text WHERE created_at < ?",
                    (_iso(moment - TEXT_RETENTION),),
                )
                removed += await _run(
                    db,
                    "DELETE FROM home_timeline_item WHERE updated_at < ? AND NOT (dismissed_at IS NOT NULL AND dismiss_key IS NOT NULL)",
                    (_iso(moment - ITEM_RETENTION),),
                )
                await db.commit()
            except BaseException:
                await db.rollback()
                raise
        return removed
