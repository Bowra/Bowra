"""Process files of a finished Turn: settle which sandbox files a newer copy or the answer left behind.

docs/sprints/sandbox-intermediate-files-2026-12-07/detailed-design.md. A sandbox call saves every file it
writes as a new artifact. Once a Turn has ended, its sandbox files split into:

- **result files**: the answer's file cards, files ``present_artifacts`` named and, for a Turn that ended
  without an answer file (failed, cancelled, aborted, waiting on a question card, or an answer with no file),
  the newest copy of each document;
- **process files**: a copy the same helper wrote again later (``superseded``), a document the Turn never
  delivered (``draft``), and a run's printed output (``run_output``);
- **run data**: everything else, such as the newest copy of a data file. It follows the Team's run-data period.

Settlement records process files once per Turn, with the time they fall due: 24 hours after the Turn ended.
Holds (pins, shares, knowledge base, report sections…) are checked when a file falls due (``clean_due``), and
a due file nothing holds is removed for good: trashed with a stamp, then purged through the shared claim.
"""

from __future__ import annotations

import json
import os
from collections import Counter
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any

import structlog

from bowhead_core.artifact_store import _open_db, _open_read_db, _parse_iso_utc
from bowhead_core.file_library import answer_generation_sql
from bowhead_core.final_deliverables import superseded_deliverable_ids
from bowhead_core.sqlite_readable_schema import readable_table_exists

if TYPE_CHECKING:
    from collections.abc import Sequence

    from bowhead_core.artifact_store import ArtifactStore

log = structlog.get_logger(__name__)

#: Bump to resettle Turns when the classification changes.
RULE_VERSION = 1
#: How long a finished Turn's process files stay: follow-ups on 116 read them within 20.3 hours (30 days, 31 reads).
TTL = timedelta(hours=24)
#: Statuses a Turn ends in. A Turn waiting on a question card keeps ``clarification_pending`` for good; it is
#: settled once none of its cards is pending (the answer continues the work in a new Turn).
SETTLED_STATUSES = ("completed", "failed", "cancelled", "aborted", "clarification_pending")
#: A Turn in one of these ended without its answer; the newest copy of each document is what it had.
_UNFINISHED = frozenset({"failed", "cancelled", "aborted", "clarification_pending"})
REASONS = ("superseded", "draft", "run_output")

_PRESENT_STEP = "present_artifacts"
_OFF = frozenset({"0", "false", "no", "off"})

#: Canvas section kinds that no longer keep run data alive while cleanup is on. A code run's record names every
#: file the run read and wrote; on 116, 99% of old run data stayed only because a code block named it.
#: ``sql_block`` keeps holding: a BI result is what its query section shows.
RETENTION_IGNORED_SECTION_KINDS = ("code_block",)
#: Holds that rarely end. A row still held by one of them 30 days after it fell due is left out of later passes;
#: the person can still delete the file by hand.
_DURABLE_HOLDS = ("knowledge", "shared", "attachment", "delivered", "purge_refused")
_DURABLE_AFTER = timedelta(days=30)
#: ``held_reason`` of a row whose file a pass has trashed and is purging, written in the same transaction as the
#: trash stamp (with ``checked_at`` set to that stamp). A pass that stops before its marks is finished by the next.
_REMOVING = "removing"
#: A held row is checked again at most this often, so held rows never crowd out newly due ones.
_RECHECK = timedelta(hours=1)
#: Turn statuses of a session that is still working (the ``busy`` term of ``file_retention.evaluate``).
_BUSY_STATUSES = ("running", "pending", "queued", "paused", "suspended", "awaiting_user", "waiting_for_user")
#: A resource grant on the file, its lineage root or another version of it (``file_retention.evaluate``).
_SHARED_SQL = """EXISTS(SELECT 1 FROM resource_grants g WHERE g.resource_kind='artifact' AND g.revoked_at IS NULL
    AND (g.expires_at IS NULL OR julianday(g.expires_at)>julianday('now')) AND
    (g.resource_id=artifacts.id OR g.resource_id=COALESCE(artifacts.lineage_id,artifacts.id) OR g.resource_id IN (
      SELECT sibling.id FROM artifacts sibling WHERE sibling.lineage_id=COALESCE(artifacts.lineage_id,artifacts.id))))"""


def cleanup_enabled() -> bool:
    """``FEATURE_PROCESS_FILE_CLEANUP``: on unless set to 0/false/no/off (the maintainer's decision, 2026-12-07)."""
    return os.getenv("FEATURE_PROCESS_FILE_CLEANUP", "").strip().lower() not in _OFF


def retention_ignored_section_kinds() -> tuple[str, ...]:
    """Section kinds whose mentions do not keep run data: run records while cleanup is on, nothing otherwise."""
    return RETENTION_IGNORED_SECTION_KINDS if cleanup_enabled() else ()


@dataclass(frozen=True)
class SandboxOutput:
    """One stored sandbox file of the Turn."""

    artifact_id: str
    filename: str
    mime: str
    size: int = 0
    kind: str | None = None
    producer_kind: str | None = None
    lineage_id: str | None = None
    version_no: int = 1


@dataclass(frozen=True)
class ProcessFile:
    artifact_id: str
    reason: str
    #: The newer copy that replaced it, or the Turn's result of the same file, when there is one.
    result_artifact_id: str | None = None


def _ids(items: Any, *, field: str, kinds: tuple[str, ...] | None = None) -> set[str]:
    """String ids of a list of objects, optionally only of the given ``kind`` values."""
    found: set[str] = set()
    for item in items if isinstance(items, list) else ():
        if isinstance(item, dict) and isinstance(item.get(field), str) and (kinds is None or item.get("kind") in kinds):
            found.add(item[field])
    return found


def classify(status: str, events: Sequence[tuple[str, dict[str, Any]]], outputs: Sequence[SandboxOutput]) -> list[ProcessFile]:
    """The process files of one finished Turn.

    ``events`` are the Turn's ``step_started`` and ``step_done`` events in order, and its current generation's
    ``lead.final.payload`` (the last one counts). ``outputs`` are the Turn's stored sandbox files. A file no step
    reports as its output, or reports under another name or type, is never a process file: without that
    evidence it stays under the ordinary rules.
    """
    by_id = {output.artifact_id: output for output in outputs}
    tool_of: dict[str, str] = {}
    helper_of: dict[str, str] = {}
    answer: set[str] = set()
    presented: set[str] = set()
    # artifact id -> (copy key, printed output?), in the order the steps reported them.
    reported: dict[str, tuple[tuple[str, str, str, str], bool]] = {}
    for event_type, payload in events:
        if event_type == "lead.final.payload":
            answer = _ids(payload.get("inline_artifacts"), field="id", kinds=("file", "image"))
            continue
        step_id = payload.get("step_id")
        if not isinstance(step_id, str):
            continue
        if event_type == "step_started":
            tool_of[step_id] = str(payload.get("tool_name") or "")
            helper = payload.get("subagent_id")
            helper_of[step_id] = helper if isinstance(helper, str) else ""
            continue
        meta = payload.get("result_meta")
        if event_type != "step_done" or not isinstance(meta, dict):
            continue
        declaration = meta.get("artifact_presentation")
        if isinstance(declaration, dict) and declaration.get("origin") == "explicit_tool":
            presented |= _ids(declaration.get("items"), field="artifact_id")
        if tool_of.get(step_id) == _PRESENT_STEP or step_id not in tool_of:
            continue
        for entry in meta.get("output_artifacts") or ():
            artifact_id = entry.get("artifact_id") if isinstance(entry, dict) else None
            stored = by_id.get(artifact_id) if isinstance(artifact_id, str) else None
            if stored is None or artifact_id in reported or (entry.get("filename"), entry.get("mime")) != (stored.filename, stored.mime):
                continue
            path = entry.get("path")
            stdout = entry.get("data_role") == "stdout" or (stored.producer_kind or "").endswith("stdout_v1")
            reported[stored.artifact_id] = ((helper_of.get(step_id, ""), stored.filename, stored.mime, path if isinstance(path, str) else ""), stdout)

    copies: dict[tuple[str, str, str, str], list[str]] = {}
    for artifact_id, (key, stdout) in reported.items():
        if not stdout:
            copies.setdefault(key, []).append(artifact_id)
    newest_of_key = {key: written[-1] for key, written in copies.items()}
    superseded = {artifact_id for written in copies.values() for artifact_id in written[:-1]}
    # A successful call that read exactly one same-name file of this Turn and wrote its replacement.
    identities = {artifact_id: (by_id[artifact_id].filename, by_id[artifact_id].mime) for artifact_id, (_, stdout) in reported.items() if not stdout}
    superseded |= superseded_deliverable_ids(identities, list(events)) & reported.keys()
    # Older versions of a lineage whose newer version this Turn wrote.
    newest_of_lineage: dict[str, str] = {}
    for artifact_id in reported:
        stored = by_id[artifact_id]
        root = stored.lineage_id or artifact_id
        current = newest_of_lineage.get(root)
        if current is None or by_id[current].version_no < stored.version_no:
            newest_of_lineage[root] = artifact_id
    superseded |= {artifact_id for artifact_id in reported if newest_of_lineage[by_id[artifact_id].lineage_id or artifact_id] != artifact_id}

    results = answer | presented
    if status in _UNFINISHED or not answer:
        results |= {artifact_id for artifact_id in newest_of_key.values() if by_id[artifact_id].kind == "deliverable"}

    def newer_copy(artifact_id: str) -> str | None:
        key, _ = reported[artifact_id]
        stored = by_id[artifact_id]
        for candidate in (newest_of_key.get(key), newest_of_lineage.get(stored.lineage_id or artifact_id)):
            if candidate and candidate != artifact_id:
                return candidate
        return None

    # A draft points to the Turn's result when the Turn has exactly one: the file the person was given instead.
    delivered = answer | presented
    only_result = next(iter(delivered)) if len(delivered) == 1 else None
    found: list[ProcessFile] = []
    for artifact_id, (_, stdout) in reported.items():
        if artifact_id in results:
            continue
        if artifact_id in superseded:
            found.append(ProcessFile(artifact_id, "superseded", newer_copy(artifact_id)))
        elif stdout:
            found.append(ProcessFile(artifact_id, "run_output"))
        elif by_id[artifact_id].kind == "deliverable":
            found.append(ProcessFile(artifact_id, "draft", only_result))
    return found


@dataclass(frozen=True)
class _Turn:
    turn_id: str
    status: str
    ended_at: str
    session_id: str | None


async def schema_ready(store: ArtifactStore) -> bool:
    async with _open_read_db(store.db_path) as db:
        return await readable_table_exists(db, "process_files") and await readable_table_exists(db, "turn_file_settlements")


def _clock(turn: _Turn, closed: Sequence[str | None], now: datetime) -> datetime:
    """When a Turn's 24 hours start: its end, or for a question-card Turn the latest card close."""
    ended = _parse_iso_utc((turn.ended_at or "").split("#", 1)[0]) or now
    if turn.status != "clarification_pending":
        return ended
    stamps = [stamp for stamp in (_parse_iso_utc((value or "").split("#", 1)[0]) for value in closed) if stamp]
    # Every card expired without a close time: start when settlement first sees them all closed.
    return max([ended, *stamps]) if stamps else max(ended, now)


async def _due_turns(store: ArtifactStore, limit: int) -> list[_Turn]:
    statuses = ",".join("?" for _ in SETTLED_STATUSES)
    async with (
        _open_read_db(store.db_path) as db,
        db.execute(
            f"""SELECT t.id, t.status, t.ended_at, t.session_id FROM turns t
        WHERE t.ended_at IS NOT NULL AND t.status IN ({statuses})
          AND NOT EXISTS (SELECT 1 FROM turn_file_settlements s WHERE s.turn_id = t.id)
          AND (t.status <> 'clarification_pending' OR NOT EXISTS (
               SELECT 1 FROM clarification_requests c WHERE c.turn_id = t.id AND c.status = 'pending'))
        ORDER BY t.ended_at LIMIT ?""",  # noqa: S608 - placeholders only
            (*SETTLED_STATUSES, limit),
        ) as cur,
    ):
        return [_Turn(str(r[0]), str(r[1]), str(r[2] or ""), r[3]) for r in await cur.fetchall()]


async def _read_turn(
    store: ArtifactStore, turn: _Turn
) -> tuple[list[tuple[str, dict[str, Any]]], list[SandboxOutput], dict[str, str | None], list[str | None]]:
    """The Turn's step events and final payload, its stored sandbox files, their owner and its card close times."""
    async with _open_read_db(store.db_path) as db:
        async with db.execute(
            f"""SELECT e.event_type, e.payload_json FROM turn_events e JOIN turns t ON t.id = e.turn_id
            WHERE e.turn_id = ? AND (e.event_type IN ('step_started', 'step_done')
              OR (e.event_type = 'lead.final.payload' AND {answer_generation_sql("e")}))
            ORDER BY e.seq""",  # noqa: S608 - constant expression only
            (turn.turn_id,),
        ) as cur:
            rows = await cur.fetchall()
        async with db.execute(
            """SELECT a.id, a.filename, a.mime, a.size, a.kind, a.producer_kind, a.lineage_id, a.version_no, a.created_by
            FROM artifacts a WHERE a.created_by_turn = ? AND a.source = 'python_sandbox'
              AND NOT EXISTS (SELECT 1 FROM artifact_purge_claims p WHERE p.artifact_id = a.id)""",
            (turn.turn_id,),
        ) as cur:
            stored = await cur.fetchall()
        closed: list[str | None] = []
        if turn.status == "clarification_pending":
            async with db.execute("SELECT MAX(chosen_at), MAX(dismissed_at) FROM clarification_requests WHERE turn_id = ?", (turn.turn_id,)) as cur:
                row = await cur.fetchone()
            closed = list(row) if row else []
    events: list[tuple[str, dict[str, Any]]] = []
    for event_type, raw in rows:
        try:
            payload = json.loads(raw)
        except (TypeError, ValueError):
            continue
        if isinstance(payload, dict):
            events.append((str(event_type), payload))
    outputs = [SandboxOutput(str(r[0]), str(r[1] or ""), str(r[2] or ""), int(r[3] or 0), r[4], r[5], r[6], int(r[7] or 1)) for r in stored]
    owners = {str(r[0]): r[8] for r in stored}
    return events, outputs, owners, closed


async def settle_due_turns(store: ArtifactStore, *, limit: int = 200, now: datetime | None = None) -> Counter[str]:
    """Settle up to ``limit`` finished Turns, oldest first. Safe to repeat; a settled Turn is never settled again."""
    now = now or datetime.now(UTC)
    stats: Counter[str] = Counter()
    if not await schema_ready(store):
        return stats
    for turn in await _due_turns(store, limit):
        found: list[ProcessFile] = []
        sizes: dict[str, int] = {}
        names: dict[str, str] = {}
        owners: dict[str, str | None] = {}
        clock = now
        try:
            events, outputs, owners, closed = await _read_turn(store, turn)
            clock = _clock(turn, closed, now)
            found = classify(turn.status, events, outputs) if outputs else []
            sizes = {output.artifact_id: output.size for output in outputs}
            names = {output.artifact_id: output.filename for output in outputs}
        except Exception as exc:  # noqa: BLE001 - one unreadable Turn must not stop the others
            # Recorded as settled with no process files, so it is not retried every pass; a later rule version can.
            log.warning("process_files.settle_skipped", turn=turn.turn_id, error_type=type(exc).__name__)
            found = []
        purge_after = (clock + TTL).isoformat()
        stamp = now.isoformat()
        async with _open_db(store.db_path) as db:
            await db.execute("BEGIN IMMEDIATE")
            cur = await db.execute(
                "INSERT OR IGNORE INTO turn_file_settlements(turn_id, rule_version, turn_status, clock_started_at, settled_at, "
                "process_count, process_bytes) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (turn.turn_id, RULE_VERSION, turn.status, clock.isoformat(), stamp, len(found), sum(sizes.get(f.artifact_id, 0) for f in found)),
            )
            if cur.rowcount == 0:
                await db.rollback()
                continue
            await db.executemany(
                "INSERT OR IGNORE INTO process_files(artifact_id, turn_id, session_id, owner_id, filename, size, reason, "
                "result_artifact_id, purge_after) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    (
                        f.artifact_id,
                        turn.turn_id,
                        turn.session_id,
                        owners.get(f.artifact_id),
                        names.get(f.artifact_id, ""),
                        sizes.get(f.artifact_id, 0),
                        f.reason,
                        f.result_artifact_id,
                        purge_after,
                    )
                    for f in found
                ],
            )
            await db.commit()
        stats["turns"] += 1
        for f in found:
            stats[f.reason] += 1
            stats["bytes"] += sizes.get(f.artifact_id, 0)
    if stats["turns"]:
        log.info("process_files.settled", **stats)
    return stats


# ── Cleanup (S3) ────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class CleanedFile:
    """A process file cleanup removed, as its owner may be told about it."""

    artifact_id: str
    filename: str
    cleaned_at: str
    #: The newer copy or the Turn's result, only while that file still exists for the same owner.
    result_artifact_id: str | None = None
    result_filename: str | None = None


_CLEANED_SELECT = """SELECT pf.artifact_id, pf.filename, pf.cleaned_at, r.id, r.filename FROM process_files pf
    LEFT JOIN artifacts r ON r.id = pf.result_artifact_id AND r.deleted_at IS NULL AND r.created_by = pf.owner_id
    WHERE pf.owner_id = ? AND pf.cleaned_at IS NOT NULL AND COALESCE(pf.held_reason, '') <> 'gone' AND """


def _cleaned(rows: Sequence[Any]) -> dict[str, CleanedFile]:
    return {str(r[0]): CleanedFile(str(r[0]), str(r[1] or ""), str(r[2]), r[3], r[4]) for r in rows}


async def cleaned_facts(db: Any, artifact_ids: Sequence[str], owner: str | None) -> dict[str, CleanedFile]:
    """Which of these missing ids are process files cleanup removed for this owner.

    Only the owner is told; anyone else gets the usual not-found answer, so nothing reveals that a file existed.
    A file that went another way (the owner deleted it, version pruning) is not reported as cleaned.
    """
    ids = [item for item in dict.fromkeys(artifact_ids) if isinstance(item, str) and item]
    if not ids or not owner or not await readable_table_exists(db, "process_files"):
        return {}
    async with db.execute(_CLEANED_SELECT + "pf.artifact_id IN (SELECT value FROM json_each(?))", (owner, json.dumps(ids))) as cur:
        return _cleaned(await cur.fetchall())


async def cleaned_away(store: Any, artifact_id: str, owner: str | None, *, connection: Any = None) -> bool:
    """Whether cleanup removed this file of ``owner``, for a saved conversation that read or wrote it.

    The conversation keeps what it saw: the owner's own run produced the file, and cleanup only freed its storage.
    A file the owner deleted, or that went another way, is not reported, so its content still leaves the
    conversation. A lookup that fails answers no, and the caller's own refusal stands.
    """
    if not owner or not artifact_id:
        return False
    try:
        if connection is not None:
            found = await cleaned_facts(connection, [artifact_id], owner)
        elif getattr(store, "db_path", None):
            found = await lookup_cleaned(store, [artifact_id], owner)
        else:
            return False
    except Exception as exc:  # noqa: BLE001 - the dependency check refuses the file as before
        log.warning("process_files.cleaned_lookup_failed", error_type=type(exc).__name__)
        return False
    return artifact_id in found


async def cleaned_turn_files(db: Any, turn_id: str, owner: str | None) -> dict[str, CleanedFile]:
    """The process files of one Turn that cleanup removed, for its owner."""
    if not turn_id or not owner or not await readable_table_exists(db, "process_files"):
        return {}
    async with db.execute(_CLEANED_SELECT + "pf.turn_id = ?", (owner, turn_id)) as cur:
        return _cleaned(await cur.fetchall())


async def lookup_cleaned(store: ArtifactStore, artifact_ids: Sequence[str], owner: str | None) -> dict[str, CleanedFile]:
    """``cleaned_facts`` on the store's own read connection (readers outside a transaction)."""
    if not owner or not artifact_ids:
        return {}
    async with _open_read_db(store.db_path) as db:
        return await cleaned_facts(db, artifact_ids, owner)


async def lookup_cleaned_turn(store: ArtifactStore, turn_id: str, owner: str | None) -> dict[str, CleanedFile]:
    """``cleaned_turn_files`` on the store's own read connection."""
    if not owner or not turn_id:
        return {}
    async with _open_read_db(store.db_path) as db:
        return await cleaned_turn_files(db, turn_id, owner)


def cleaned_sentence(found: CleanedFile) -> str:
    """The fact a model gets for an id cleanup removed: what the file was, and the file to use instead."""
    sentence = f"'{found.artifact_id}' ({found.filename}) was a process file of an earlier Turn and was removed 24 hours after that Turn ended; "
    if found.result_artifact_id:
        return sentence + f"use its result file '{found.result_artifact_id}' ({found.result_filename}) or produce the data again"
    return sentence + "produce the data again"


async def cleaned_for_ctx(ctx: Any, artifact_ids: Sequence[str]) -> dict[str, CleanedFile]:
    """Cleaned process files among ids a run could not find, for the run's own user. Lookup failures find none."""
    store = getattr(ctx, "artifact_store", None)
    owner = str(getattr(ctx, "user_id", "") or "")
    if store is None or not owner or not getattr(store, "db_path", None):
        return {}
    try:
        return await lookup_cleaned(store, artifact_ids, owner)
    except Exception as exc:  # noqa: BLE001 - the plain not-found answer still stands
        log.warning("process_files.cleaned_lookup_failed", error_type=type(exc).__name__)
        return {}


def cleaned_wire(found: CleanedFile) -> dict[str, str]:
    """A cleaned file as readers send it: its name, and the file to open instead while that one exists."""
    wire = {"filename": found.filename, "cleaned_at": found.cleaned_at}
    if found.result_artifact_id:
        wire["result_artifact_id"] = found.result_artifact_id
        wire["result_filename"] = found.result_filename or ""
    return wire


@dataclass(frozen=True)
class _Due:
    artifact_id: str
    owner_id: str | None
    session_id: str | None
    size: int
    held_reason: str | None = None
    checked_at: str | None = None


async def _due_files(store: ArtifactStore, now: datetime, limit: int) -> list[_Due]:
    """Due rows: first those a stopped pass was removing, then never-checked ones, then the longest unchecked."""
    durable = ",".join("?" for _ in _DURABLE_HOLDS)
    async with (
        _open_read_db(store.db_path) as db,
        db.execute(
            f"""SELECT artifact_id, owner_id, session_id, size, held_reason, checked_at FROM process_files
            WHERE cleaned_at IS NULL AND purge_after <= ?
              AND (checked_at IS NULL OR checked_at <= ? OR held_reason = '{_REMOVING}')
              AND NOT (COALESCE(held_reason, '') IN ({durable}) AND purge_after <= ?)
            ORDER BY COALESCE(held_reason, '') <> '{_REMOVING}', checked_at IS NOT NULL, checked_at, purge_after
            LIMIT ?""",  # noqa: S608 - constants and placeholders only
            (now.isoformat(), (now - _RECHECK).isoformat(), *_DURABLE_HOLDS, (now - _DURABLE_AFTER).isoformat(), limit),
        ) as cur,
    ):
        return [_Due(str(r[0]), r[1], r[2], int(r[3] or 0), r[4], r[5]) for r in await cur.fetchall()]


async def _holds(store: ArtifactStore, due: Sequence[_Due], in_kb: set[str]) -> tuple[dict[str, str], dict[str, str]]:
    """The first hold that applies to each due file (``gone`` when its record no longer exists), and the held
    files cleanup itself left in the trash, with their trash stamp, to put back. One read.

    Cleanup left a held file in the trash when a pass stopped after trashing it (its row is still ``removing``
    with that pass's stamp), or when it trashed a file of an account whose deletion keeps its data: nobody else
    trashes such a file after the deletion request, except Team retention, which records its own stamp.
    """
    from bowhead_core import file_library, file_retention
    from bowhead_core.artifact_purge import SNAPSHOT_PIN_SQL
    from bowhead_core.artifact_references import active_reference_sql
    from bowhead_core.artifact_store import _canvas_mentions

    ids = [d.artifact_id for d in due]
    held: dict[str, str] = {}
    restore: dict[str, str] = {}
    async with _open_read_db(store.db_path) as db:
        await db.execute("BEGIN")
        optional = {
            name: await readable_table_exists(db, name)
            for name in (
                "artifact_purge_claims",
                "file_retention_state",
                "resource_grants",
                "turn_attachments",
                "canvas_export_snapshot_assets",
                "account_deletions",
            )
        }
        purged = (
            "EXISTS(SELECT 1 FROM artifact_purge_claims c WHERE c.artifact_id = pf.artifact_id AND c.completed_at IS NOT NULL)"
            if optional["artifact_purge_claims"]
            else "0"
        )
        kept = "(SELECT st.kept FROM file_retention_state st WHERE st.artifact_id = artifacts.id)" if optional["file_retention_state"] else "0"
        shared = _SHARED_SQL if optional["resource_grants"] else "0"
        sent = "artifacts.id IN (SELECT artifact_id FROM turn_attachments)" if optional["turn_attachments"] else "0"
        snapshot = SNAPSHOT_PIN_SQL if optional["canvas_export_snapshot_assets"] else "0"
        by_retention = (
            "EXISTS(SELECT 1 FROM file_retention_state st WHERE st.artifact_id = artifacts.id AND st.trashed_at = artifacts.deleted_at)"
            if optional["file_retention_state"]
            else "0"
        )
        # The same test as trg_account_deletion_file_retention, which refuses the purge claim of such a file.
        # 2: the file is in the trash since after the deletion request, and Team retention did not put it there.
        account = (
            f"""(SELECT CASE WHEN artifacts.deleted_at IS NOT NULL AND julianday(artifacts.deleted_at) > julianday(d.requested_at)
                AND NOT {by_retention} THEN 2 ELSE 1 END FROM account_deletions d
                WHERE d.user_id = artifacts.created_by AND julianday(d.purge_after) > julianday('now'))"""
            if optional["account_deletions"]
            else "NULL"
        )
        busy = ",".join("?" for _ in _BUSY_STATUSES)
        async with db.execute(
            f"""SELECT pf.artifact_id, artifacts.id IS NOT NULL, {purged}, artifacts.source, artifacts.canvas_id, artifacts.created_by,
                {kept}, {shared}, {sent}, {snapshot}, {await active_reference_sql(db)},
                EXISTS(SELECT 1 FROM turns t WHERE t.session_id = pf.session_id AND t.status IN ({busy})), w.team_id,
                {account}, artifacts.deleted_at
            FROM process_files pf LEFT JOIN artifacts ON artifacts.id = pf.artifact_id
            LEFT JOIN sessions s ON s.id = pf.session_id LEFT JOIN workspaces w ON w.id = s.workspace_id
            WHERE pf.artifact_id IN (SELECT value FROM json_each(?))""",  # noqa: S608 - fixed fragments and placeholders
            (*_BUSY_STATUSES, json.dumps(ids)),
        ) as cur:
            rows = list(await cur.fetchall())
        mentioned = await _canvas_mentions(db, [str(r[0]) for r in rows if r[1]])
        delivered: dict[str, set[str] | None] = {}
        for owner in {r[5] for r in rows if r[1] and r[5]}:
            try:
                delivered[owner] = {d.artifact_id for d in await file_library.deliveries(db, owner, for_retention=True)}
            except file_library.UnverifiableDeliveryHistory:
                delivered[owner] = None
        team_off: dict[str | None, bool] = {}
        for team in {r[12] for r in rows if r[1]}:
            days = (await file_retention.policy(db, team))["effective_days"] if team else file_retention.deployment_days()
            team_off[team] = days == 0
        await db.rollback()
    stopped = {d.artifact_id: d.checked_at for d in due if d.held_reason == _REMOVING}
    for r in rows:
        aid = str(r[0])
        if not r[1] or r[2]:
            held[aid] = "gone"
            continue
        owner_deliveries = delivered.get(r[5], set())
        checks = (
            (r[13] is not None, "account_retention"),
            (aid in in_kb or r[3] in ("kb_upload", "kb_bundle_upload"), "knowledge"),
            (r[6], "kept"),
            (r[7], "shared"),
            (r[8], "attachment"),
            (r[9], "export_snapshot"),
            (r[10], "reference"),
            (r[4] or aid in mentioned, "report"),
            (owner_deliveries is None, "unverifiable_history"),
            (owner_deliveries is not None and aid in owner_deliveries, "delivered"),
            (r[11], "busy"),
            (team_off.get(r[12], False), "team_off"),
        )
        reason = next((label for value, label in checks if value), None)
        if not reason:
            continue
        held[aid] = reason
        trashed_at = r[14]
        if trashed_at and (r[13] == 2 or (aid in stopped and stopped[aid] == trashed_at)):
            restore[aid] = trashed_at
    return held, restore


async def _mark(store: ArtifactStore, now: str, *, held: dict[str, str], cleaned: Sequence[str]) -> None:
    if not held and not cleaned:
        return
    async with _open_db(store.db_path) as db:
        await db.execute("BEGIN IMMEDIATE")
        await db.executemany(
            "UPDATE process_files SET held_reason = ?, checked_at = ?, cleaned_at = CASE WHEN ? = 'gone' THEN ? ELSE cleaned_at END "
            "WHERE artifact_id = ? AND cleaned_at IS NULL",
            [(reason, now, reason, now, aid) for aid, reason in held.items()],
        )
        await db.executemany(
            "UPDATE process_files SET held_reason = NULL, checked_at = ?, cleaned_at = ? WHERE artifact_id = ? AND cleaned_at IS NULL",
            [(now, now, aid) for aid in cleaned],
        )
        await db.commit()


async def _trash(store: ArtifactStore, ids: Sequence[str], stamp: str) -> tuple[set[str], set[str]]:
    """Trash the live ones with ``stamp`` and return (trashed now, already in the trash).

    The WHERE repeats the reference, snapshot and attachment holds, so one that appeared after the hold read
    keeps the file live; it is held on the next pass. Every row whose file is now in the trash is marked
    ``removing`` in the same transaction.
    """
    from bowhead_core.artifact_purge import SNAPSHOT_PIN_SQL
    from bowhead_core.artifact_references import active_reference_sql

    payload = json.dumps(list(ids))
    async with _open_db(store.db_path) as db:
        refs = await active_reference_sql(db)
        snapshot = f"AND NOT {SNAPSHOT_PIN_SQL}" if await readable_table_exists(db, "canvas_export_snapshot_assets") else ""
        sent = "AND id NOT IN (SELECT artifact_id FROM turn_attachments)" if await readable_table_exists(db, "turn_attachments") else ""
        await db.execute("BEGIN IMMEDIATE")
        await db.execute(
            f"UPDATE artifacts SET deleted_at = ? WHERE id IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL "  # noqa: S608
            f"AND NOT {refs} {snapshot} {sent}",
            (stamp, payload),
        )
        async with db.execute(
            "SELECT id, deleted_at FROM artifacts WHERE id IN (SELECT value FROM json_each(?)) AND deleted_at IS NOT NULL", (payload,)
        ) as cur:
            rows = await cur.fetchall()
        await db.execute(
            "UPDATE process_files SET held_reason = ?, checked_at = ? WHERE artifact_id IN (SELECT value FROM json_each(?)) AND cleaned_at IS NULL",
            (_REMOVING, stamp, json.dumps([str(r[0]) for r in rows])),
        )
        await db.commit()
    trashed = {str(r[0]) for r in rows if r[1] == stamp}
    return trashed, {str(r[0]) for r in rows} - trashed


async def _left_after_purge(store: ArtifactStore, ids: Sequence[str]) -> tuple[set[str], set[str]]:
    """Of these ids, (still present without a purge claim, still present with an unfinished claim)."""
    payload = json.dumps(list(ids))
    async with (
        _open_read_db(store.db_path) as db,
        db.execute(
            "SELECT a.id, EXISTS(SELECT 1 FROM artifact_purge_claims c WHERE c.artifact_id = a.id) FROM artifacts a "
            "WHERE a.id IN (SELECT value FROM json_each(?))",
            (payload,),
        ) as cur,
    ):
        rows = await cur.fetchall()
    return {str(r[0]) for r in rows if not r[1]}, {str(r[0]) for r in rows if r[1]}


async def _restore(store: ArtifactStore, ids: Sequence[str], stamp: str) -> None:
    if not ids:
        return
    async with _open_db(store.db_path) as db:
        await db.execute("BEGIN IMMEDIATE")
        await db.execute(
            "UPDATE artifacts SET deleted_at = NULL WHERE id IN (SELECT value FROM json_each(?)) AND deleted_at = ? "
            "AND id NOT IN (SELECT artifact_id FROM artifact_purge_claims)",
            (json.dumps(list(ids)), stamp),
        )
        await db.commit()


async def clean_due(store: ArtifactStore, kb: Any, *, limit: int = 500, now: datetime | None = None) -> Counter[str]:
    """Remove due process files nothing holds; record the hold of every other due file.

    Removal is for good: the file is trashed with a stamp and purged through ``artifact_purge``, which rechecks
    snapshots and template references under its own claim. Each file is purged on its own: a claim that is
    refused or raises puts that file back and the pass goes on. Without the knowledge-base check nothing is removed.
    """
    now = now or datetime.now(UTC)
    stats: Counter[str] = Counter()
    if not cleanup_enabled() or not await schema_ready(store):
        return stats
    due = await _due_files(store, now, limit)
    if not due:
        return stats
    if kb is None:
        log.info("process_files.clean_deferred", reason="knowledge_check")
        return stats
    try:
        in_kb = set(await kb.artifact_ids_in_kb([d.artifact_id for d in due]))
    except Exception as exc:  # noqa: BLE001 - an unknown knowledge-base state removes nothing
        log.warning("process_files.clean_deferred", reason="knowledge_check", error_type=type(exc).__name__)
        return stats
    held, restore = await _holds(store, due, in_kb)
    stamp = now.isoformat()
    # A pass that stopped after its purge: the row still says removing and the record is gone.
    purged = [d.artifact_id for d in due if d.held_reason == _REMOVING and held.get(d.artifact_id) == "gone"]
    for aid in purged:
        del held[aid]
    for trash_stamp in sorted(set(restore.values())):
        await _restore(store, sorted(aid for aid, value in restore.items() if value == trash_stamp), trash_stamp)
    candidates = [d.artifact_id for d in due if d.artifact_id not in held and d.artifact_id not in purged]
    if candidates:
        from bowhead_core.artifact_purge import purge_artifacts

        trashed, already = await _trash(store, candidates, stamp)
        for aid in candidates:
            if aid not in trashed and aid not in already:
                held[aid] = "reference"  # A hold appeared after the read; checked again next time.
        removing = sorted(trashed | already)
        for aid in removing:
            try:
                result = await purge_artifacts(store.db_path, store.backend, [aid], user_id=None)
            except Exception as exc:  # noqa: BLE001 - one file the purge refuses must not stop the others
                log.warning("process_files.purge_failed", artifact_id=aid, error_type=type(exc).__name__)
                continue
            stats["bytes"] += result.bytes_reclaimed
        refused, unfinished = await _left_after_purge(store, removing)
        await _restore(store, sorted(refused & trashed), stamp)
        for aid in refused:
            held[aid] = "purge_refused"
        for aid in unfinished:
            held[aid] = "purge_pending"  # The claim stays as the durable recovery item; the next pass resumes it.
        purged += [aid for aid in removing if aid not in refused and aid not in unfinished]
    await _mark(store, stamp, held=held, cleaned=purged)
    stats["count"] = len(purged)
    holds = Counter(held.values())
    log.info("process_files.cleaned", count=len(purged), bytes=stats["bytes"], held=dict(holds))
    stats.update({f"held.{reason}": n for reason, n in holds.items()})
    return stats
