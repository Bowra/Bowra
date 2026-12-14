"""Reads of existing records for 动态 (tech design §3 and §5).

Each reader returns rows between ``since`` and ``before`` (both inclusive ISO-8601 UTC strings; ``before`` may
be ``None``), newest first and at most ``limit``. The gateway checks what a row's reader may see and turns rows
into cards. The Home timeline readers live in ``records``; the two share ``ScheduledResult`` and the Agent use
counts.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import TYPE_CHECKING

from bowhead_core._db import open_pooled_read_ctx
from bowhead_core.home_feed.records import ScheduledResult
from bowhead_core.sqlite_domains import domain_database_path

if TYPE_CHECKING:
    from collections.abc import Sequence
    from pathlib import Path

# The furthest any time is compared: later than every stored timestamp.
_END = "9999-12-31T23:59:59+00:00"


def _marks(values: Sequence[object]) -> str:
    return ",".join("?" * len(values))


async def scheduled_runs(
    core_path: str | Path,
    *,
    user_id: str,
    workspace_ids: Sequence[str],
    since: str,
    before: str | None,
    limit: int,
) -> list[ScheduledResult]:
    """Successful runs of the person's scheduled tasks in these spaces, newest first."""
    if not workspace_ids:
        return []
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "execution")) as db,
        db.execute(
            "SELECT r.id, r.job_id, j.name, r.turn_id, r.finished_at, t.session_id, t.final_answer "
            "FROM scheduled_job_runs r JOIN scheduled_jobs j ON j.id = r.job_id "
            "LEFT JOIN turns t ON t.id = r.turn_id "
            f"WHERE j.user_id = ? AND j.workspace_id IN ({_marks(workspace_ids)}) "
            "AND r.status = 'success' AND r.finished_at >= ? AND r.finished_at <= ? "
            "ORDER BY r.finished_at DESC LIMIT ?",
            (user_id, *workspace_ids, since, before or _END, limit),
        ) as cursor,
    ):
        rows = await cursor.fetchall()
    return [
        ScheduledResult(
            run_id=str(run_id),
            job_id=str(job_id),
            job_name=str(name or ""),
            turn_id=turn_id,
            session_id=session_id,
            finished_at=str(finished_at),
            final_answer=final_answer,
        )
        for run_id, job_id, name, turn_id, finished_at, session_id, final_answer in rows
    ]


@dataclass(frozen=True, slots=True)
class RoutineAlert:
    notification_id: str
    job_id: str
    job_name: str
    session_id: str | None
    created_at: str


async def routine_alerts(
    core_path: str | Path,
    *,
    user_id: str,
    workspace_ids: Sequence[str],
    since: str,
    before: str | None,
    limit: int,
) -> list[RoutineAlert]:
    """Alerts the person's own scheduled tasks in these spaces raised for them, newest first."""
    if not workspace_ids:
        return []
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "notifications")) as db,
        db.execute(
            "SELECT i.id, i.subject_id, i.metadata_json, i.created_at "
            "FROM notification_recipients rc JOIN notification_items i ON i.id = rc.notification_id "
            "WHERE rc.user_id = ? AND i.type = 'routine.alert' AND i.subject_type = 'scheduled_job' "
            "AND i.created_at >= ? AND i.created_at <= ? ORDER BY i.created_at DESC LIMIT ?",
            (user_id, since, before or _END, limit),
        ) as cursor,
    ):
        rows = await cursor.fetchall()
    if not rows:
        return []
    job_ids = list({str(row[1]) for row in rows if row[1]})
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "execution")) as db,
        db.execute(
            f"SELECT id, name FROM scheduled_jobs WHERE id IN ({_marks(job_ids)}) AND user_id = ? AND workspace_id IN ({_marks(workspace_ids)})",
            (*job_ids, user_id, *workspace_ids),
        ) as cursor,
    ):
        jobs = {str(row[0]): str(row[1] or "") for row in await cursor.fetchall()}
    alerts: list[RoutineAlert] = []
    for notification_id, job_id, metadata_json, created_at in rows:
        if str(job_id) not in jobs:
            continue
        try:
            metadata = json.loads(metadata_json or "{}")
        except (TypeError, ValueError):
            metadata = {}
        session_id = metadata.get("sessionId") if isinstance(metadata, dict) else None
        alerts.append(
            RoutineAlert(
                notification_id=str(notification_id),
                job_id=str(job_id),
                job_name=jobs[str(job_id)],
                session_id=session_id if isinstance(session_id, str) and session_id else None,
                created_at=str(created_at),
            )
        )
    return alerts


@dataclass(frozen=True, slots=True)
class TeamRelease:
    subagent_id: str
    agent_name: str
    sequence: int
    actor_user_id: str | None
    released_at: str


async def team_releases(core_path: str | Path, *, team_id: str, since: str, before: str | None, limit: int) -> list[TeamRelease]:
    """Every activated release of the team's Agents, newest first; the caller checks who may use each."""
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "core")) as db,
        db.execute(
            "SELECT e.subagent_id, s.display_name, s.name, r.release_sequence, COALESCE(r.activated_by, e.actor_user_id), e.created_at "
            "FROM team_subagent_release_event e "
            "JOIN team_subagent_release r ON r.id = e.release_id "
            "JOIN team_subagent s ON s.id = e.subagent_id AND s.team_id = e.team_id "
            "WHERE e.team_id = ? AND e.event_type = 'release.activated' AND s.archived_at IS NULL "
            "AND e.created_at >= ? AND e.created_at <= ? ORDER BY e.created_at DESC LIMIT ?",
            (team_id, since, before or _END, limit),
        ) as cursor,
    ):
        rows = await cursor.fetchall()
    return [
        TeamRelease(str(agent_id), str(display_name or name or agent_id), int(sequence), actor, str(at))
        for agent_id, display_name, name, sequence, actor, at in rows
    ]


@dataclass(frozen=True, slots=True)
class KnowledgeBaseShare:
    knowledge_base_id: str
    name: str
    workspace_id: str
    added_by: str
    created_at: str


async def knowledge_base_shares(
    core_path: str | Path,
    *,
    workspace_ids: Sequence[str],
    user_id: str,
    since: str,
    before: str | None,
    limit: int,
) -> list[KnowledgeBaseShare]:
    """Named knowledge bases other people shared to these spaces, newest first (a space's own is not a share)."""
    if not workspace_ids:
        return []
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "files")) as db,
        db.execute(
            "SELECT k.id, k.name, m.principal_id, m.added_by, m.created_at "
            "FROM kb_knowledge_base_members m JOIN kb_knowledge_bases k ON k.id = m.knowledge_base_id "
            f"WHERE m.principal_type = 'space' AND m.principal_id IN ({_marks(workspace_ids)}) "
            "AND k.deleted_at IS NULL AND k.is_default = 0 AND NOT (k.home = 'space' AND k.home_id = m.principal_id) "
            "AND m.added_by <> ? AND m.created_at >= ? AND m.created_at <= ? ORDER BY m.created_at DESC LIMIT ?",
            (*workspace_ids, user_id, since, before or _END, limit),
        ) as cursor,
    ):
        rows = await cursor.fetchall()
    return [KnowledgeBaseShare(str(kb_id), str(name or ""), str(ws), str(added_by), str(at)) for kb_id, name, ws, added_by, at in rows]


@dataclass(frozen=True, slots=True)
class TeamSkillEvent:
    skill_id: str
    name: str
    label: str
    created_by: str | None
    approved_at: str


async def team_skill_approvals(
    core_path: str | Path,
    *,
    team_id: str,
    user_id: str,
    since: str,
    before: str | None,
    limit: int,
) -> list[TeamSkillEvent]:
    """Team-wide Skills other people put into use (approved, enabled), newest approval first."""
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "core")) as db,
        db.execute(
            "SELECT id, name, display_name, created_by, approved_at FROM team_skill "
            "WHERE team_id = ? AND approval = 'approved' AND status = 'enabled' AND visibility = 'team_wide' "
            "AND approved_at IS NOT NULL AND COALESCE(created_by, '') <> ? "
            "AND approved_at >= ? AND approved_at <= ? ORDER BY approved_at DESC LIMIT ?",
            (team_id, user_id, since, before or _END, limit),
        ) as cursor,
    ):
        rows = await cursor.fetchall()
    return [TeamSkillEvent(str(skill_id), str(name), str(label or name), created_by, str(at)) for skill_id, name, label, created_by, at in rows]


@dataclass(frozen=True, slots=True)
class TeamToolEvent:
    kind: str  # "tool_source" or "builtin_tool"
    tool_id: str
    name: str
    created_by: str | None
    created_at: str


async def team_tools(
    core_path: str | Path,
    *,
    team_id: str,
    user_id: str,
    since: str,
    before: str | None,
    limit: int,
) -> list[TeamToolEvent]:
    """Tools other people connected for the whole team and that are on, newest first."""
    window = (since, before or _END)
    async with open_pooled_read_ctx(domain_database_path(core_path, "core")) as db:
        async with db.execute(
            "SELECT id, name, created_by, created_at FROM team_tool_source "
            "WHERE team_id = ? AND status = 'enabled' AND visibility <> 'creator_only' AND COALESCE(created_by, '') <> ? "
            "AND created_at >= ? AND created_at <= ? ORDER BY created_at DESC LIMIT ?",
            (team_id, user_id, *window, limit),
        ) as cursor:
            sources = await cursor.fetchall()
        async with db.execute(
            "SELECT id, display_name, created_by, created_at FROM team_builtin_tool "
            "WHERE team_id = ? AND status = 'enabled' AND COALESCE(created_by, '') <> ? "
            "AND created_at >= ? AND created_at <= ? ORDER BY created_at DESC LIMIT ?",
            (team_id, user_id, *window, limit),
        ) as cursor:
            builtin = await cursor.fetchall()
    events = [TeamToolEvent("tool_source", str(row[0]), str(row[1] or ""), row[2], str(row[3])) for row in sources]
    events += [TeamToolEvent("builtin_tool", str(row[0]), str(row[1] or ""), row[2], str(row[3])) for row in builtin]
    events.sort(key=lambda event: event.created_at, reverse=True)
    return events[:limit]


@dataclass(frozen=True, slots=True)
class SpaceJoin:
    workspace_id: str
    user_id: str
    joined_at: str


async def space_joins(
    core_path: str | Path,
    *,
    workspace_ids: Sequence[str],
    user_id: str,
    since: str,
    before: str | None,
    limit: int,
) -> list[SpaceJoin]:
    """Other people who joined these spaces and are still active members, newest first."""
    if not workspace_ids:
        return []
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "core")) as db,
        db.execute(
            f"SELECT workspace_id, user_id, joined_at FROM workspace_members WHERE workspace_id IN ({_marks(workspace_ids)}) "
            "AND status = 'active' AND user_id <> ? AND joined_at >= ? AND joined_at <= ? ORDER BY joined_at DESC LIMIT ?",
            (*workspace_ids, user_id, since, before or _END, limit),
        ) as cursor,
    ):
        rows = await cursor.fetchall()
    return [SpaceJoin(str(ws), str(member), str(at)) for ws, member, at in rows]


async def is_active_member(core_path: str | Path, *, workspace_id: str, user_id: str) -> bool:
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "core")) as db,
        db.execute(
            "SELECT 1 FROM workspace_members WHERE workspace_id = ? AND user_id = ? AND status = 'active'",
            (workspace_id, user_id),
        ) as cursor,
    ):
        return await cursor.fetchone() is not None


async def workspace_name(core_path: str | Path, *, workspace_id: str) -> str | None:
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "core")) as db,
        db.execute("SELECT name FROM workspaces WHERE id = ?", (workspace_id,)) as cursor,
    ):
        row = await cursor.fetchone()
    return str(row[0]) if row and row[0] else None


async def shared_resource_deleted(core_path: str | Path, *, kind: str, resource_id: str) -> bool:
    """Whether a shared page (artifact) or report (conversation) no longer exists."""
    if kind == "report":
        domain, sql = "execution", "SELECT deleted_at FROM sessions WHERE id = ?"
    else:
        domain, sql = "content", "SELECT deleted_at FROM artifacts WHERE id = ?"
    async with open_pooled_read_ctx(domain_database_path(core_path, domain)) as db, db.execute(sql, (resource_id,)) as cursor:
        row = await cursor.fetchone()
    return row is None or row[0] is not None


@dataclass(frozen=True, slots=True)
class AuthorActivity:
    """What happened to the Agents a person owns (FR27 你做的)."""

    agents: int
    uses: int
    eval_runs: int
    coach_proposals: int


async def author_activity(core_path: str | Path, *, team_id: str, user_id: str, since: str) -> AuthorActivity | None:
    """``None`` when the person owns no live team Agent."""
    async with open_pooled_read_ctx(domain_database_path(core_path, "core")) as db:
        async with db.execute(
            "SELECT id FROM team_subagent WHERE team_id = ? AND owner_user_id = ? AND archived_at IS NULL AND live_release_id IS NOT NULL",
            (team_id, user_id),
        ) as cursor:
            owned = [str(row[0]) for row in await cursor.fetchall()]
        if not owned:
            return None
        async with db.execute(
            f"SELECT COUNT(*) FROM agent_eval_run WHERE team_id = ? AND agent_id IN ({_marks(owned)}) "
            "AND finished_at IS NOT NULL AND finished_at >= ?",
            (team_id, *owned, since),
        ) as cursor:
            eval_runs = int((await cursor.fetchone())[0])
        async with db.execute(
            f"SELECT COUNT(*) FROM agent_change_proposal WHERE team_id = ? AND agent_id IN ({_marks(owned)}) "
            "AND source_type = 'coach' AND status = 'open'",
            (team_id, *owned),
        ) as cursor:
            proposals = int((await cursor.fetchone())[0])
    async with (
        open_pooled_read_ctx(domain_database_path(core_path, "execution")) as db,
        db.execute(
            "SELECT COUNT(*) FROM turn_agent_binding b JOIN chat_turn_user_sources s ON s.turn_id = b.turn_id "
            f"WHERE b.requested_agent_id IN ({_marks(owned)}) AND b.user_id <> ? AND s.created_at >= ?",
            (*owned, user_id, since),
        ) as cursor,
    ):
        uses = int((await cursor.fetchone())[0])
    return AuthorActivity(agents=len(owned), uses=uses, eval_runs=eval_runs, coach_proposals=proposals)
