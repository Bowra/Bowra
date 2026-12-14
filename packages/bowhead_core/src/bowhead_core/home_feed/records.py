"""Reads of existing records for the Home timeline (tech design §4.2 and §9.3).

Every timestamp compared here is an ISO-8601 UTC string with a ``T`` separator and ``+00:00`` offset, as
all source tables store them (checked on 116, 2026-12-12), so string order is time order. A human send
is a ``chat_turn_user_sources`` row: scheduled-run Turns never write one.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, replace
from datetime import datetime
from typing import TYPE_CHECKING, Any

from bowhead_core._db import open_pooled_read_ctx
from bowhead_core.sqlite_domains import domain_database_path

if TYPE_CHECKING:
    from collections.abc import Sequence
    from pathlib import Path

_TEAM_AGENT_PREFIX = "osa_"


@dataclass(frozen=True, slots=True)
class ScheduledResult:
    run_id: str
    job_id: str
    job_name: str
    turn_id: str | None
    session_id: str | None
    finished_at: str
    final_answer: str | None


@dataclass(frozen=True, slots=True)
class AgentRelease:
    subagent_id: str
    agent_name: str
    release_id: str
    sequence: int
    released_at: str
    publisher_user_id: str | None
    release_note: str
    uses: int
    last_used_at: str
    last_turn_id: str | None


async def scheduled_results(
    core_path: str | Path,
    *,
    user_id: str,
    workspace_ids: Sequence[str],
    since: str,
) -> list[ScheduledResult]:
    """The newest successful run of each of the person's scheduled tasks since ``since``, not yet followed up."""
    if not workspace_ids:
        return []
    placeholders = ",".join("?" * len(workspace_ids))
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "execution")) as db,
        db.execute(
            "SELECT r.id, r.job_id, j.name, r.turn_id, r.finished_at, t.session_id, t.final_answer "
            "FROM scheduled_job_runs r JOIN scheduled_jobs j ON j.id = r.job_id "
            "LEFT JOIN turns t ON t.id = r.turn_id "
            f"WHERE j.user_id = ? AND j.workspace_id IN ({placeholders}) "
            "AND r.status = 'success' AND r.finished_at >= ? "
            "ORDER BY r.finished_at DESC",
            (user_id, *workspace_ids, since),
        ) as cursor,
    ):
        rows = await cursor.fetchall()
    newest: dict[str, ScheduledResult] = {}
    for run_id, job_id, name, turn_id, finished_at, session_id, final_answer in rows:
        if job_id in newest:
            continue
        newest[job_id] = ScheduledResult(
            run_id=run_id,
            job_id=job_id,
            job_name=name or "",
            turn_id=turn_id,
            session_id=session_id,
            finished_at=finished_at,
            final_answer=final_answer,
        )
    followed = await sessions_sent_after(
        core_path,
        user_id=user_id,
        after={item.session_id: item.finished_at for item in newest.values() if item.session_id},
    )
    return [item for item in newest.values() if item.session_id not in followed]


async def sessions_sent_after(
    core_path: str | Path,
    *,
    user_id: str,
    after: dict[str, str],
) -> set[str]:
    """Sessions in which the person sent a message after the given time."""
    if not after:
        return set()
    placeholders = ",".join("?" * len(after))
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "execution")) as db,
        db.execute(
            "SELECT session_id, MAX(created_at) FROM chat_turn_user_sources "
            f"WHERE user_id = ? AND session_id IN ({placeholders}) GROUP BY session_id",
            (user_id, *after),
        ) as cursor,
    ):
        rows = await cursor.fetchall()
    return {session_id for session_id, latest in rows if latest and latest > after[session_id]}


async def agent_use_counts(core_path: str | Path, *, user_id: str, since: str) -> dict[str, tuple[int, str]]:
    """How often the person used each team Agent since ``since``, and when last: ``{agent_id: (count, last_at)}``."""
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "execution")) as db,
        db.execute(
            "SELECT requested_agent_id, COUNT(*), MAX(created_at) FROM turn_agent_binding "
            "WHERE user_id = ? AND created_at >= ? AND substr(requested_agent_id, 1, 4) = ? "
            "GROUP BY requested_agent_id",
            (user_id, since, _TEAM_AGENT_PREFIX),
        ) as cursor,
    ):
        return {str(row[0]): (int(row[1]), str(row[2])) for row in await cursor.fetchall()}


async def agent_new_versions(
    core_path: str | Path,
    *,
    team_id: str,
    user_id: str,
    used_since: str,
    released_since: str,
) -> list[AgentRelease]:
    """New releases (second or later) of team Agents the person used, which they have not used since."""
    execution = domain_database_path(core_path, "execution")
    used = await agent_use_counts(core_path, user_id=user_id, since=used_since)
    if not used:
        return []
    placeholders = ",".join("?" * len(used))
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "core")) as db,
        db.execute(
            "SELECT e.subagent_id, e.release_id, e.created_at, r.release_sequence, r.activated_by, "
            "r.release_note, s.display_name, s.name "
            "FROM team_subagent_release_event e "
            "JOIN team_subagent_release r ON r.id = e.release_id "
            "JOIN team_subagent s ON s.id = e.subagent_id AND s.team_id = e.team_id "
            f"WHERE e.team_id = ? AND e.subagent_id IN ({placeholders}) "
            "AND e.event_type = 'release.activated' AND e.created_at >= ? AND r.release_sequence >= 2 "
            "ORDER BY e.created_at DESC",
            (team_id, *used, released_since),
        ) as cursor,
    ):
        releases = await cursor.fetchall()
    found: dict[str, AgentRelease] = {}
    for subagent_id, release_id, released_at, sequence, publisher, note, display_name, name in releases:
        uses, last_used_at = used[subagent_id]
        if subagent_id in found or last_used_at > released_at:
            continue
        found[subagent_id] = AgentRelease(
            subagent_id=subagent_id,
            agent_name=display_name or name or subagent_id,
            release_id=release_id,
            sequence=int(sequence),
            released_at=released_at,
            publisher_user_id=publisher,
            release_note=note or "",
            uses=uses,
            last_used_at=last_used_at,
            last_turn_id=None,
        )
    if not found:
        return []
    async with open_pooled_read_ctx(execution) as db:
        for subagent_id, release in list(found.items()):
            async with db.execute(
                "SELECT turn_id FROM turn_agent_binding WHERE user_id = ? AND requested_agent_id = ? ORDER BY created_at DESC LIMIT 1",
                (user_id, subagent_id),
            ) as cursor:
                row = await cursor.fetchone()
            found[subagent_id] = replace(release, last_turn_id=row[0] if row else None)
    return list(found.values())


async def agent_requests(core_path: str | Path, *, user_id: str, agent_id: str, limit: int = 3) -> list[str]:
    """The text of the person's latest messages that named this Agent, newest first."""
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "execution")) as db,
        db.execute(
            "SELECT s.user_text FROM turn_agent_binding b "
            "JOIN chat_turn_user_sources s ON s.turn_id = b.turn_id AND s.user_id = b.user_id "
            "WHERE b.user_id = ? AND b.requested_agent_id = ? ORDER BY b.created_at DESC LIMIT ?",
            (user_id, agent_id, limit),
        ) as cursor,
    ):
        rows = await cursor.fetchall()
    return [str(row[0]) for row in rows if row[0]]


async def turn_attachment_refs(core_path: str | Path, *, user_id: str, turn_id: str) -> list[dict[str, Any]]:
    """The attachment references the person sent with one Turn, in order."""
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "execution")) as db,
        db.execute(
            "SELECT attachment_refs_json FROM chat_turn_user_sources WHERE turn_id = ? AND user_id = ?",
            (turn_id, user_id),
        ) as cursor,
    ):
        row = await cursor.fetchone()
    if row is None or not row[0]:
        return []
    try:
        refs = json.loads(row[0])
    except (TypeError, ValueError):
        return []
    return [ref for ref in refs if isinstance(ref, dict)] if isinstance(refs, list) else []


async def human_send_turn(core_path: str | Path, *, user_id: str, turn_id: str) -> tuple[str, str] | None:
    """``(session_id, created_at)`` when ``turn_id`` is a message the person sent, else ``None``."""
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "execution")) as db,
        db.execute(
            "SELECT session_id, created_at FROM chat_turn_user_sources WHERE turn_id = ? AND user_id = ?",
            (turn_id, user_id),
        ) as cursor,
    ):
        row = await cursor.fetchone()
    return (str(row[0]), str(row[1])) if row else None


@dataclass(frozen=True, slots=True)
class SharedItem:
    notification_id: str
    kind: str
    resource_id: str
    label: str
    actor_user_id: str | None
    shared_at: str


async def shared_to_you(core_path: str | Path, *, user_id: str, since: str) -> list[SharedItem]:
    """Direct shares of a page (HTML file) or report to the person since ``since``, newest first."""
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "notifications")) as db,
        db.execute(
            "SELECT i.id, i.subject_type, i.subject_id, i.actor_user_id, i.metadata_json, i.created_at "
            "FROM notification_recipients rc JOIN notification_items i ON i.id = rc.notification_id "
            "WHERE rc.user_id = ? AND i.type = 'content_shared' AND i.created_at >= ? "
            "AND i.subject_type IN ('artifact', 'report') ORDER BY i.created_at DESC",
            (user_id, since),
        ) as cursor,
    ):
        rows = await cursor.fetchall()
    items: list[SharedItem] = []
    for notification_id, kind, resource_id, actor, metadata_json, created_at in rows:
        try:
            metadata = json.loads(metadata_json or "{}")
        except (TypeError, ValueError):
            metadata = {}
        label = metadata.get("resourceLabel") if isinstance(metadata, dict) else None
        if not resource_id:
            continue
        items.append(SharedItem(notification_id, kind, resource_id, str(label or ""), actor, created_at))
    return items


@dataclass(frozen=True, slots=True)
class SpaceUpload:
    file_id: str
    artifact_id: str | None
    filename: str
    uploaded_by: str
    uploaded_at: str


async def space_uploads(core_path: str | Path, *, workspace_ids: Sequence[str], user_id: str, since: str) -> list[SpaceUpload]:
    """Files other people added to the Space's own knowledge since ``since``, newest first."""
    if not workspace_ids:
        return []
    placeholders = ",".join("?" * len(workspace_ids))
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "files")) as db,
        db.execute(
            "SELECT file_id, artifact_id, filename, uploaded_by, uploaded_at FROM kb_files "
            f"WHERE workspace_id IN ({placeholders}) AND scope = 'space' AND soft_deleted_at IS NULL "
            "AND uploaded_at >= ? AND uploaded_by IS NOT NULL AND uploaded_by <> ? ORDER BY uploaded_at DESC",
            (*workspace_ids, since, user_id),
        ) as cursor,
    ):
        rows = await cursor.fetchall()
    return [SpaceUpload(str(row[0]), row[1], str(row[2] or ""), str(row[3]), str(row[4])) for row in rows]


@dataclass(frozen=True, slots=True)
class RepeatedUse:
    kind: str  # "agent" or "skill"
    ref_id: str
    count: int
    first_at: str
    last_at: str
    latest_session_id: str
    session_ids: frozenset[str]
    # The person's latest messages that used it, newest first (up to three).
    requests: tuple[str, ...]


async def repeated_uses(
    core_path: str | Path,
    *,
    user_id: str,
    since: str,
    min_count: int = 3,
    min_span_days: int = 21,
) -> list[RepeatedUse]:
    """Agents and Skills the person used in at least ``min_count`` messages spread over ``min_span_days``."""
    async with open_pooled_read_ctx(domain_database_path(core_path, "execution")) as db:
        async with db.execute(
            "SELECT b.requested_agent_id, s.turn_id, s.session_id, s.user_text, s.created_at FROM turn_agent_binding b "
            "JOIN chat_turn_user_sources s ON s.turn_id = b.turn_id AND s.user_id = b.user_id "
            "WHERE b.user_id = ? AND s.created_at >= ? ORDER BY s.created_at DESC",
            (user_id, since),
        ) as cursor:
            agent_rows = await cursor.fetchall()
        async with db.execute(
            "SELECT selected_skills_json, turn_id, session_id, user_text, created_at FROM chat_turn_user_sources "
            "WHERE user_id = ? AND created_at >= ? AND selected_skills_json IS NOT NULL AND selected_skills_json <> '[]' "
            "ORDER BY created_at DESC",
            (user_id, since),
        ) as cursor:
            skill_rows = await cursor.fetchall()
    sends: dict[tuple[str, str], dict[str, tuple[str, str, str]]] = {}
    for agent_id, turn_id, session_id, text, created_at in agent_rows:
        if agent_id:
            sends.setdefault(("agent", str(agent_id)), {}).setdefault(turn_id, (session_id, text or "", created_at))
    for skills_json, turn_id, session_id, text, created_at in skill_rows:
        try:
            skills = json.loads(skills_json)
        except (TypeError, ValueError):
            continue
        for skill in skills if isinstance(skills, list) else ():
            skill_id = skill.get("id") if isinstance(skill, dict) else None
            if skill_id:
                sends.setdefault(("skill", str(skill_id)), {}).setdefault(turn_id, (session_id, text or "", created_at))
    found: list[RepeatedUse] = []
    for (kind, ref_id), turns in sends.items():
        if len(turns) < min_count:
            continue
        ordered = sorted(turns.values(), key=lambda send: send[2], reverse=True)
        first_at, last_at = ordered[-1][2], ordered[0][2]
        if _days_between(first_at, last_at) < min_span_days:
            continue
        found.append(
            RepeatedUse(
                kind=kind,
                ref_id=ref_id,
                count=len(turns),
                first_at=first_at,
                last_at=last_at,
                latest_session_id=ordered[0][0],
                session_ids=frozenset(send[0] for send in ordered),
                requests=tuple(send[1] for send in ordered[:3] if send[1]),
            )
        )
    return found


def _days_between(earlier: str, later: str) -> float:
    try:
        return (datetime.fromisoformat(later) - datetime.fromisoformat(earlier)).total_seconds() / 86400
    except ValueError:
        return 0.0


@dataclass(frozen=True, slots=True)
class RecentOutput:
    artifact_id: str
    filename: str
    created_at: str
    session_id: str
    turn_id: str


async def recent_outputs(core_path: str | Path, *, user_id: str, workspace_ids: Sequence[str], since: str) -> list[RecentOutput]:
    """The newest delivered file of each of the person's conversations since ``since``, not yet followed up.

    Process files, result internals and template documents are left out, and so are scheduled-run conversations
    (their results are scheduled results).
    """
    from bowhead_core.results_artifact_policy import results_internal_artifact_sql

    if not workspace_ids:
        return []
    internal, internal_params = results_internal_artifact_sql("a")
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "content")) as db,
        db.execute(
            "SELECT a.id, a.filename, a.created_at, a.created_by_turn FROM artifacts a "
            "WHERE a.created_by = ? AND a.kind = 'deliverable' AND a.status = 'ready' AND a.deleted_at IS NULL "
            "AND a.created_at >= ? AND a.created_by_turn IS NOT NULL "
            "AND COALESCE(a.producer_kind, '') NOT IN ('template_document_v1', 'template_document_internal_v1') "
            f"AND NOT {internal} "
            "AND NOT EXISTS (SELECT 1 FROM process_files pf WHERE pf.artifact_id = a.id) "
            "AND NOT EXISTS (SELECT 1 FROM artifact_purge_claims p WHERE p.artifact_id = a.id) "
            "ORDER BY a.created_at DESC",
            (user_id, since, *internal_params),
        ) as cursor,
    ):
        files = await cursor.fetchall()
    if not files:
        return []
    turn_ids = list(dict.fromkeys(str(row[3]) for row in files))
    placeholders = ",".join("?" * len(turn_ids))
    spaces = ",".join("?" * len(workspace_ids))
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "execution")) as db,
        db.execute(
            "SELECT t.id, t.session_id FROM turns t JOIN sessions s ON s.id = t.session_id "
            f"WHERE t.id IN ({placeholders}) AND s.user_id = ? AND s.workspace_id IN ({spaces}) AND s.deleted_at IS NULL "
            "AND NOT EXISTS (SELECT 1 FROM scheduled_job_runs r JOIN turns rt ON rt.id = r.turn_id WHERE rt.session_id = s.id)",
            (*turn_ids, user_id, *workspace_ids),
        ) as cursor,
    ):
        sessions = {str(row[0]): str(row[1]) for row in await cursor.fetchall()}
    newest: dict[str, RecentOutput] = {}
    for artifact_id, filename, created_at, turn_id in files:
        session_id = sessions.get(str(turn_id))
        if session_id is None or session_id in newest:
            continue
        newest[session_id] = RecentOutput(str(artifact_id), str(filename or ""), str(created_at), session_id, str(turn_id))
    followed = await sessions_sent_after(core_path, user_id=user_id, after={key: item.created_at for key, item in newest.items()})
    return [item for key, item in newest.items() if key not in followed]


async def session_titles(core_path: str | Path, session_ids: Sequence[str]) -> dict[str, str]:
    ids = list(dict.fromkeys(session_ids))
    if not ids:
        return {}
    placeholders = ",".join("?" * len(ids))
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "execution")) as db,
        db.execute(f"SELECT id, title FROM sessions WHERE id IN ({placeholders}) AND deleted_at IS NULL", ids) as cursor,
    ):
        return {str(row[0]): str(row[1] or "") for row in await cursor.fetchall()}


async def recent_session_titles(core_path: str | Path, *, user_id: str, workspace_ids: Sequence[str], limit: int = 5) -> list[str]:
    """Titles of the person's latest conversations in the Space, newest first."""
    if not workspace_ids:
        return []
    placeholders = ",".join("?" * len(workspace_ids))
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "execution")) as db,
        db.execute(
            f"SELECT title FROM sessions WHERE user_id = ? AND workspace_id IN ({placeholders}) AND deleted_at IS NULL "
            "AND title IS NOT NULL AND title <> '' ORDER BY last_active_at DESC LIMIT ?",
            (user_id, *workspace_ids, limit),
        ) as cursor,
    ):
        return [str(row[0]) for row in await cursor.fetchall()]


async def session_requests(core_path: str | Path, *, user_id: str, session_id: str, limit: int = 3) -> list[str]:
    """The person's latest messages in one conversation, newest first."""
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "execution")) as db,
        db.execute(
            "SELECT user_text FROM chat_turn_user_sources WHERE user_id = ? AND session_id = ? ORDER BY created_at DESC LIMIT ?",
            (user_id, session_id, limit),
        ) as cursor,
    ):
        return [str(row[0]) for row in await cursor.fetchall() if row[0]]


async def scheduled_task_summaries(core_path: str | Path, *, user_id: str, limit: int = 20) -> list[dict[str, str]]:
    """Name and request of the person's scheduled tasks that still run, for judging a repeated task."""
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "execution")) as db,
        db.execute(
            "SELECT name, query FROM scheduled_jobs WHERE user_id = ? AND status = 'active' ORDER BY updated_at DESC LIMIT ?",
            (user_id, limit),
        ) as cursor,
    ):
        return [{"name": str(row[0] or ""), "request": str(row[1] or "")[:200]} for row in await cursor.fetchall()]
