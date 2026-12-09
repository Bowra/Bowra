"""Team Space governance API.

These routes expose governance metadata only.  Content access continues to
require an explicit active ``workspace_members`` row.
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
from datetime import UTC, datetime
from typing import Any, Literal

import aiosqlite
from bowhead_core.space_deletion import request_space_deletion, space_deletion_eligibility
from bowhead_core.space_governance import (
    SpaceGovernanceError,
    normalize_space_name,
)
from bowhead_core.sqlite_domain_runtime import connect
from bowhead_core.user_store import User, UserStore
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

from bowhead_gateway._entitlement_gate import require_not_readonly
from bowhead_gateway.routes.auth import _current_user, _store

router = APIRouter(prefix="/api/v1/admin/spaces")
logger = logging.getLogger(__name__)

_ERROR_HTTP_STATUS = {
    "workspace_not_found": 404,
    "workspace_deletion_unavailable": 503,
    "not_team_admin": 403,
    "not_workspace_admin": 403,
    "workspace_archived": 409,
    "workspace_not_archived": 409,
    "workspace_deletion_pending": 409,
    "workspace_archive_retention": 409,
    "last_active_space": 409,
    "restore_admin_required": 409,
    "recovery_admin_not_active": 422,
    "duplicate_workspace_name": 409,
    "stale_workspace_update": 409,
    "workspace_name_required": 422,
    "workspace_name_too_long": 422,
    "invalid_workspace_status": 422,
}


def _raise_space_error(exc: SpaceGovernanceError) -> None:
    detail: dict[str, Any] = {"code": exc.code}
    if exc.details:
        detail["details"] = exc.details
    raise HTTPException(_ERROR_HTTP_STATUS.get(exc.code, 409), detail) from exc


async def pause_archived_space_jobs(
    app: Any,
    *,
    workspace_id: str,
) -> None:
    """Converge scheduled jobs after archive without weakening the archive commit.

    Every archive entry (Team governance, legacy Space status, OpenAPI) calls this
    so restore can resume exactly the jobs archiving paused.
    """

    scheduled_store = getattr(app.state, "scheduled_store", None)
    pause_jobs = getattr(
        scheduled_store,
        "pause_active_for_workspace",
        None,
    )
    if not callable(pause_jobs):
        return
    try:
        paused = await pause_jobs(
            workspace_id,
            reason="workspace_archived",
        )
        from bowhead_core import metrics

        metrics.inc(
            "space_archive_scheduled_jobs_paused_total",
            value=float(paused),
        )
    except Exception as exc:
        logger.exception(
            "space_archive.scheduled_pause_failed workspace=%s err=%s",
            workspace_id,
            exc,
        )
        from bowhead_core import metrics

        metrics.inc("space_archive_scheduled_pause_failures_total")


async def resume_restored_space_jobs(
    app: Any,
    *,
    workspace_id: str,
) -> None:
    """Resume the jobs archiving paused, after the restore commit.

    Only jobs paused with the archive reason come back; a user's own pause and
    other system pauses stay.  Like the archive-side pause this converges after
    the Space commit and never fails the restore: jobs left paused can still be
    re-enabled one by one.
    """

    scheduled_store = getattr(app.state, "scheduled_store", None)
    resume_jobs = getattr(
        scheduled_store,
        "resume_archived_for_workspace",
        None,
    )
    if not callable(resume_jobs):
        return
    from bowhead_core import metrics

    try:
        result = await resume_jobs(workspace_id)
    except Exception as exc:
        logger.exception(
            "space_restore.scheduled_resume_failed workspace=%s err=%s",
            workspace_id,
            exc,
        )
        metrics.inc("space_restore_scheduled_resume_failures_total")
        return
    metrics.inc(
        "space_restore_scheduled_jobs_resumed_total",
        value=float(len(result.resumed)),
    )
    if result.over_limit:
        metrics.inc(
            "space_restore_scheduled_jobs_over_limit_total",
            value=float(len(result.over_limit)),
        )


def _query_hash(status: str, q: str | None, date_range: tuple[str | None, str | None]) -> str:
    key = f"{status}\0{q or ''}"
    if any(date_range):
        key += "\0" + json.dumps(date_range)
    return hashlib.sha256(key.encode()).hexdigest()[:16]


def _encode_cursor(
    *,
    status: str,
    q: str | None,
    name_key: str,
    workspace_id: str,
    date_range: tuple[str | None, str | None] = (None, None),
) -> str:
    raw = json.dumps(
        {
            "filter": _query_hash(status, q, date_range),
            "name_key": name_key,
            "workspace_id": workspace_id,
        },
        separators=(",", ":"),
        sort_keys=True,
    ).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _decode_cursor(
    cursor: str | None,
    *,
    status: str,
    q: str | None,
    date_range: tuple[str | None, str | None] = (None, None),
) -> tuple[str | None, str | None]:
    if not cursor:
        return None, None
    try:
        padding = "=" * (-len(cursor) % 4)
        payload = json.loads(base64.urlsafe_b64decode(cursor + padding))
    except (ValueError, TypeError, json.JSONDecodeError) as exc:
        raise HTTPException(422, {"code": "invalid_cursor"}) from exc
    if not isinstance(payload, dict):
        raise HTTPException(422, {"code": "invalid_cursor"})
    if payload.get("filter") != _query_hash(status, q, date_range):
        raise HTTPException(422, {"code": "cursor_filter_mismatch"})
    name_key = payload.get("name_key")
    workspace_id = payload.get("workspace_id")
    if not isinstance(name_key, str) or not isinstance(workspace_id, str):
        raise HTTPException(422, {"code": "invalid_cursor"})
    return name_key, workspace_id


class CreateSpaceBody(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    description: str | None = Field(None, max_length=2000)
    set_as_current: bool = False


class RevisionBody(BaseModel):
    expected_revision: int = Field(..., ge=1)


class RestoreSpaceBody(RevisionBody):
    recovery_admin_user_id: str | None = Field(None, min_length=1, max_length=128)


@router.get("")
async def list_team_spaces(
    request: Request,
    status: Literal["active", "archived", "all"] = "active",
    q: str | None = Query(None, max_length=120),
    page_size: int = Query(50, ge=1, le=100),
    cursor: str | None = None,
    caller: User = Depends(_current_user),
    store: UserStore = Depends(_store),
) -> dict[str, Any]:
    try:
        page = await list_team_spaces_page(store, team_id=caller.team_id, user_id=caller.id, status=status, q=q, page_size=page_size, cursor=cursor)
        await annotate_space_deletion(request.app, store, caller.team_id, page["items"])
        return page
    except SpaceGovernanceError as exc:
        _raise_space_error(exc)


def space_deletion_worker(app):
    return getattr(app.state, "space_deletion_worker", None) if getattr(app.state, "space_deletion_admission_enabled", False) else None


async def annotate_space_deletion(app, store: UserStore, team_id: str, rows: list[dict]) -> None:
    if not rows or not getattr(app.state, "space_deletion_worker", None):
        return
    by_id = {row["workspace_id"]: row for row in rows}
    enabled = space_deletion_worker(app) is not None
    now = datetime.now(UTC)
    async with (
        connect(store.db_path) as db,
        db.execute(
            "SELECT w.id,w.status,a.archived_at,j.state,j.next_attempt_at,j.retry_code,j.failure_json,j.plan_sealed FROM workspaces w "
            "LEFT JOIN space_archive_clock a ON a.workspace_id=w.id LEFT JOIN space_deletion_jobs j ON j.workspace_id=w.id "
            "WHERE w.team_id=? AND w.id IN (SELECT value FROM json_each(?))",
            (team_id, json.dumps(list(by_id))),
        ) as cursor,
    ):
        for space_id, status, archived_at, state, retry_at, retry_code, failure, sealed in await cursor.fetchall():
            row = by_id[space_id]
            if failure:
                row["deletion_failure"] = json.loads(failure)
            if state in {"pending", "running"}:
                row["deletion_pending"] = failure is None
                row["deletion_retrying"] = retry_at is not None
                row["deletion_restore_blocked"] = failure is not None and bool(sealed)
                if retry_at:
                    row["deletion_retry"] = {"code": retry_code or "workspace_deletion_cleanup_retry", "next_attempt_at": retry_at}
            if status == "archived":
                row["archived_at"] = archived_at
                try:
                    eligible_at = space_deletion_eligibility(status, archived_at, now)
                except SpaceGovernanceError as exc:
                    row["deletion_eligible_at"] = (exc.details or {}).get("eligible_at")
                else:
                    row["deletion_eligible_at"] = eligible_at.isoformat()
                    if enabled:
                        row["can_permanently_delete"] = True


async def submit_space_deletion(
    app, store: UserStore, *, team_id: str, workspace_id: str, actor_id: str, conn: aiosqlite.Connection | None = None
) -> str:
    worker = space_deletion_worker(app)
    if worker is None:
        raise SpaceGovernanceError("workspace_deletion_unavailable")
    result = await request_space_deletion(store, team_id=team_id, workspace_id=workspace_id, actor_id=actor_id, conn=conn)
    if conn is None and result != "completed":
        worker.wake()
    return result


async def list_team_spaces_page(
    store: UserStore,
    *,
    team_id: str,
    user_id: str,
    status: str,
    q: str | None = None,
    page_size: int = 50,
    cursor: str | None = None,
    date_range: tuple[str | None, str | None] = (None, None),
) -> dict[str, Any]:
    after_name_key, after_workspace_id = _decode_cursor(
        cursor,
        status=status,
        q=q,
        date_range=date_range,
    )
    items, has_more = await store.list_team_workspaces_governance(
        team_id=team_id,
        caller_user_id=user_id,
        status=status,
        q=q,
        page_size=page_size,
        after_name_key=after_name_key,
        after_workspace_id=after_workspace_id,
        created_from=date_range[0],
        created_before=date_range[1],
    )
    next_cursor = None
    if has_more and items:
        last = items[-1]
        next_cursor = _encode_cursor(
            status=status,
            q=q,
            name_key=normalize_space_name(str(last["name"]))[1],
            workspace_id=str(last["workspace_id"]),
            date_range=date_range,
        )
    return {"items": items, "next_cursor": next_cursor}


@router.post(
    "",
    status_code=201,
    dependencies=[Depends(require_not_readonly)],
)
async def create_team_space(
    body: CreateSpaceBody,
    request: Request,
    caller: User = Depends(_current_user),
    store: UserStore = Depends(_store),
) -> dict[str, Any]:
    try:
        workspace = await store.create_governed_workspace(
            team_id=caller.team_id,
            actor_user_id=caller.id,
            name=body.name,
            description=body.description,
            set_as_current=body.set_as_current,
        )
    except SpaceGovernanceError as exc:
        _raise_space_error(exc)
    from bowhead_gateway.space_assignment_notifications import (
        resolve_space_assignment_if_ready,
    )

    await resolve_space_assignment_if_ready(
        request,
        store=store,
        team_id=caller.team_id,
        user_id=caller.id,
    )
    return workspace


@router.get("/{workspace_id}")
async def get_team_space(
    workspace_id: str,
    caller: User = Depends(_current_user),
    store: UserStore = Depends(_store),
) -> dict[str, Any]:
    try:
        return await store.get_team_workspace_governance(
            team_id=caller.team_id,
            caller_user_id=caller.id,
            workspace_id=workspace_id,
        )
    except SpaceGovernanceError as exc:
        _raise_space_error(exc)


@router.get("/{workspace_id}/members")
async def list_team_space_members(
    workspace_id: str,
    caller: User = Depends(_current_user),
    store: UserStore = Depends(_store),
) -> dict[str, Any]:
    """List a Space's members with their Space and Team roles for Team governance.

    The Team owner and Team administrators may read any Space in their Team, archived ones included, without being a
    member; membership grants and removals go through the member workspace-grant routes.
    """
    try:
        await store.get_team_workspace_governance(
            team_id=caller.team_id,
            caller_user_id=caller.id,
            workspace_id=workspace_id,
        )
    except SpaceGovernanceError as exc:
        _raise_space_error(exc)
    return {
        "items": await store.list_space_members_for_governance(
            team_id=caller.team_id,
            workspace_id=workspace_id,
        )
    }


@router.post(
    "/{workspace_id}/archive",
    dependencies=[Depends(require_not_readonly)],
)
async def archive_team_space(
    workspace_id: str,
    body: RevisionBody,
    request: Request,
    caller: User = Depends(_current_user),
    store: UserStore = Depends(_store),
) -> dict[str, Any]:
    try:
        return await archive_space_with_jobs(
            request, store, team_id=caller.team_id, user_id=caller.id, workspace_id=workspace_id, revision=body.expected_revision
        )
    except SpaceGovernanceError as exc:
        _raise_space_error(exc)


async def archive_space_with_jobs(
    request: Request, store: UserStore, *, team_id: str, user_id: str, workspace_id: str, revision: int
) -> dict[str, Any]:
    workspace = await store.archive_governed_workspace(team_id=team_id, actor_user_id=user_id, workspace_id=workspace_id, expected_revision=revision)
    await pause_archived_space_jobs(request.app, workspace_id=workspace_id)
    return workspace


@router.post(
    "/{workspace_id}/restore",
    dependencies=[Depends(require_not_readonly)],
)
async def restore_team_space(
    workspace_id: str,
    body: RestoreSpaceBody,
    request: Request,
    caller: User = Depends(_current_user),
    store: UserStore = Depends(_store),
) -> dict[str, Any]:
    try:
        workspace = await store.restore_governed_workspace(
            team_id=caller.team_id,
            actor_user_id=caller.id,
            workspace_id=workspace_id,
            expected_revision=body.expected_revision,
            recovery_admin_user_id=body.recovery_admin_user_id,
        )
    except SpaceGovernanceError as exc:
        _raise_space_error(exc)
    await resume_restored_space_jobs(
        request.app,
        workspace_id=workspace_id,
    )
    return workspace


@router.post("/{workspace_id}/permanent-delete", status_code=202, dependencies=[Depends(require_not_readonly)])
async def permanently_delete_team_space(
    workspace_id: str, request: Request, caller: User = Depends(_current_user), store: UserStore = Depends(_store)
) -> dict[str, str]:
    try:
        status = await submit_space_deletion(request.app, store, team_id=caller.team_id, workspace_id=workspace_id, actor_id=caller.id)
    except SpaceGovernanceError as exc:
        _raise_space_error(exc)
    return {"status": status}
