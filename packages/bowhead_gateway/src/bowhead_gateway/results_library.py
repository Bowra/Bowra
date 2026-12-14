"""One authorized, keyset-paged list of personal reports and delivered file versions."""

from __future__ import annotations

import hashlib
import json
import logging
from datetime import UTC
from pathlib import PurePath
from typing import Any, Literal
from urllib.parse import urlencode

from bowhead_core._db import open_pooled_read_ctx
from bowhead_core.artifact_store import _parse_iso_utc
from bowhead_core.canvas_store import LIBRARY_REPORT_SECTION_SQL, LibraryReportFilter
from bowhead_core.share_service import grants_for_viewer
from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator

from bowhead_core import file_library
from bowhead_gateway.results_cursor import ResultsCursorCodec, ResultsCursorTokenError, ResultsCursorUnavailable
from bowhead_gateway.routes import canvas, files
from bowhead_gateway.routes import file_library as library

log = logging.getLogger(__name__)
type Boundary = tuple[str, str, str]
type Row = dict[str, Any]


class Target(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["artifact", "report"]
    id: str = Field(min_length=1, max_length=256)


class LibraryQuery(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    view: Literal["all", "reports", "deliverables", "shared"] = "all"
    scope: Literal["current", "all_spaces"] = "current"
    workspace_id: str = Field(default="", max_length=256)
    q: str = Field(default="", max_length=512)
    sort: Literal["newest", "oldest"] = "newest"
    limit: int = Field(default=50, ge=1, le=200)
    report_state: Literal["active", "archived"] = "active"
    include_empty: bool = False
    source_session_id: str = Field(default="", max_length=256)
    source_query: str = Field(default="", max_length=512)
    target: Target | None = None
    cursor: str | None = Field(default=None, max_length=2048)

    @model_validator(mode="after")
    def consistent(self):
        if self.scope == "all_spaces" and self.workspace_id:
            raise ValueError("Choose one Space or all Spaces")
        if self.view != "reports" and (self.include_empty or self.report_state != "active"):
            raise ValueError("Report filters require the Reports view")
        if self.source_session_id and self.source_query or self.view != "deliverables" and (self.source_session_id or self.source_query):
            raise ValueError("Use one source filter in Delivered files")
        if self.target and (self.cursor or self.view != "all" and (self.target.kind == "artifact") != (self.view == "deliverables")):
            raise ValueError("Select one target within the initial view")
        return self


def _time(value: str) -> str:
    stamp = _parse_iso_utc(value)
    if stamp is None:
        raise ValueError("Missing result timestamp")
    return stamp.astimezone(UTC).isoformat()


def _key(row: Row) -> Boundary:
    return row["event_at"], row["kind"], row["key"]


def _failure(code: str, source: str = "", status: int = 503) -> HTTPException:
    return HTTPException(status, {"code": code, "source": source}, headers={"Cache-Control": "private, no-store"})


async def _reports(
    request: Request,
    user_id: str,
    query: LibraryQuery,
    spaces: list[str],
    grants: list[str] | None,
    boundary: Boundary | None,
    target: str | None = None,
) -> list[Row]:
    store = canvas._store(request)
    shared = grants is not None
    rows = await store.list_for_user(
        user_id=user_id,
        workspace_ids=spaces,
        session_ids=grants,
        exclude_user_id=user_id if shared else None,
        include_archived=query.report_state == "archived",
        limit=1 if target else query.limit + 1,
        library=LibraryReportFilter(
            oldest=query.sort == "oldest",
            archived=query.report_state == "archived",
            include_empty=query.include_empty,
            query=query.q,
            boundary=boundary,
            target=target,
        ),
    )
    items = []
    for row in rows:
        item = {
            "key": "report:" + row["id"],
            "kind": "report",
            "canvas_id": row["id"],
            "session_id": row["session_id"],
            "workspace_id": row["workspace_id"],
            "title": row["title"] or row["first_section_title"] or "",
            "event_at": _time(row["updated_at"]),
            "created_at": row["created_at"],
            "sections_count": row["sections_count"],
            "status": row["status"],
            "effective_status": row["effective_status"],
            "shared": shared,
            "capabilities": ["read"] if shared else ["read", "open"],
        }
        if not shared and row.get("source_title"):
            item["source"] = {"session_id": row["session_id"], "title": row["source_title"]}
        items.append(item)
    return items


async def _delivered(
    request: Request, user_id: str, query: LibraryQuery, spaces: list[str], boundary: Boundary | None
) -> tuple[list[Row], Row | None]:
    store = files._store(request)
    async with open_pooled_read_ctx(store.db_path) as db:
        await db.execute("BEGIN")
        proofs = await file_library.delivery_roots(db, user_id, await file_library.deliveries(db, user_id))
        if query.q:
            # A sparse filename hit must not load every version of every delivery.
            # This is a broad candidate set only. Inventory still checks the selected
            # version, scope and occurrence for every result before it can be returned.
            needle = query.q.casefold()
            async with db.execute(
                """SELECT COALESCE(lineage_id,id),id,filename FROM artifacts
                WHERE created_by=? AND deleted_at IS NULL AND status='ready'
                AND COALESCE(lineage_id,id) IN (SELECT value FROM json_each(?))""",
                (user_id, json.dumps(list(proofs))),
            ) as cur:
                names = {root for root, aid, name in await cur.fetchall() if needle in name.casefold() or query.q == aid}
            proofs = {root: group for root, group in proofs.items() if root in names or any(needle in (d.title or "").casefold() for d in group)}
    source = query.source_session_id or query.source_query

    def matches(proof):
        return proof.workspace_id in spaces and library.matches_source(source, proof.session_id, proof.title, exact=bool(query.source_session_id))

    proofs = {root: filtered for root, group in proofs.items() if (filtered := [proof for proof in group if matches(proof)])}
    descending = query.sort == "newest"
    # A denied occurrence can move a row toward either end of the range.
    # Prune only when *every* possible time falls outside the requested page.
    bounds = []
    for root, group in proofs.items():
        choices = [(_time(d.delivered_at), "artifact", "artifact:" + root) for d in group]
        low, high = min(choices), max(choices)
        if boundary and (low >= boundary if descending else high <= boundary):
            continue
        bounds.append((high if descending else low, root))
    bounds.sort(reverse=descending)

    async def read(roots=None, exact=None):
        return await library.inventory(request, view="deliverables", roots=roots, exact=exact, keyword=query.q, proofs=proofs)

    def project(entry):
        art = entry.row.art
        delivery = entry.delivery
        item = {
            "key": "artifact:" + art.lineage_root,
            "kind": "artifact",
            "file_id": art.id,
            "version_no": art.version_no or 1,
            "version_delivered_at": _time(entry.version_delivered_at) if entry.version_delivered_at else None,
            "title": art.filename,
            "mime": art.mime,
            "format": PurePath(art.filename).suffix[1:].upper(),
            "workspace_id": entry.space,
            "event_at": _time(entry.stamp),
            "created_at": art.created_at,
            "capabilities": ["download"],
            "source": {"session_id": delivery.session_id, "title": delivery.title},
        }
        return item

    rows = []
    selected = None
    if query.target and query.target.kind == "artifact":
        try:
            exact = await read(exact=query.target.id)
            if exact and exact[0].space in spaces:
                selected = project(exact[0])
        except HTTPException as exc:
            if exc.status_code not in (403, 404):
                raise
    for start in range(0, len(bounds), 200):
        if len(rows) > query.limit and (bounds[start][0] < _key(rows[-1]) if descending else bounds[start][0] > _key(rows[-1])):
            break
        for entry in await read(roots={root for _, root in bounds[start : start + 200]}):
            if entry.space not in spaces:
                continue
            item = project(entry)
            if boundary is None or (_key(item) < boundary if descending else _key(item) > boundary):
                rows.append(item)
        rows.sort(key=_key, reverse=descending)
        del rows[query.limit + 1 :]
    return rows, selected


async def _attach_sessions(request: Request, user_id: str, items: list[Row], spaces: list[str]) -> None:
    """Only direct producers and still-attached versions qualify for a session link."""
    versions = [r for r in items if r["kind"] == "artifact"]
    if not versions:
        return
    async with (
        open_pooled_read_ctx(files._store(request).db_path) as db,
        db.execute(
            f"""SELECT a.id,s.id,s.workspace_id,
            CASE WHEN c.session_id=s.id AND c.user_id=s.user_id AND c.workspace_id=s.workspace_id AND c.status!='archived'
                AND EXISTS(SELECT 1 FROM canvas_sections WHERE canvas_id=c.id AND hidden_for_chat_mode=0 AND {LIBRARY_REPORT_SECTION_SQL})
                THEN c.id END FROM artifacts a
            LEFT JOIN turns t ON t.id=a.created_by_turn LEFT JOIN canvases c ON c.id=a.canvas_id
            JOIN sessions s ON s.id=COALESCE(t.session_id,c.session_id,
                (SELECT sa.session_id FROM session_attachments sa WHERE sa.artifact_id=a.id AND sa.detached_at IS NULL ORDER BY sa.pinned_at LIMIT 1))
            WHERE a.id IN (SELECT value FROM json_each(?)) AND a.created_by=? AND s.user_id=a.created_by AND s.deleted_at IS NULL""",
            (json.dumps([r["file_id"] for r in versions]), user_id),
        ) as cursor,
    ):
        links = {aid: (sid, report) for aid, sid, space, report in await cursor.fetchall() if space in spaces}
    for row in versions:
        if link := links.get(row["file_id"]):
            sid, report = link
            if report:
                row["related_canvas_id"] = report
            row["open_session_id"] = sid
            row["capabilities"].append("open")


async def query_library(request: Request, user: Any, query: LibraryQuery, *, home: bool = False) -> Row:
    if not file_library.results_library_enabled():
        raise _failure("results_library_disabled", status=404)
    if user.id != files._user_id(request):
        raise _failure("results_identity_changed", status=403)
    users = request.app.state.user_store
    active = query.workspace_id or request.headers.get("X-Space-Id", "")
    shared = query.view == "shared"
    grants = None
    try:
        if shared:
            if not await users.filter_active_team_members(user.team_id, {user.id}):
                raise _failure("results_identity_changed", status=403)
            access = getattr(request.app.state, "access_control_store", None)
            if access is None:
                raise _failure("results_configuration_required", "shared")
            grants = sorted(await grants_for_viewer(access, team_id=user.team_id, user_id=user.id, kind="report"))
            candidates = await canvas._store(request).list_workspace_ids_for_user(user_id=user.id, session_ids=grants, exclude_user_id=user.id)
        else:
            memberships = await users.list_workspaces_for_user(user.id, team_id=user.team_id)
            candidates = [row["workspace_id"] for row in memberships]
        if query.scope == "current":
            if not active or not shared and active not in candidates:
                raise _failure("results_space_unavailable", status=403)
            candidates = [active]
        spaces = sorted(await canvas._readable_report_workspaces(request, user.id, candidates, enforce_space_membership=not shared))
        if query.scope == "current" and active not in spaces:
            raise _failure("results_space_unavailable", status=403)
    except HTTPException:
        raise
    except Exception as exc:
        raise _failure("results_source_unavailable", "shared" if shared else "spaces") from exc
    binding = hashlib.sha256(
        json.dumps([user.id, user.team_id, spaces, grants, query.model_dump(exclude={"cursor", "target"})], sort_keys=True).encode()
    ).hexdigest()
    try:
        codec = None if home else ResultsCursorCodec.from_environment()
        boundary = codec.read_library(query.cursor, binding) if codec and query.cursor else None
    except ResultsCursorTokenError as exc:
        raise _failure("results_cursor_stale", status=409) from exc
    except ResultsCursorUnavailable as exc:
        raise _failure("results_configuration_required", "cursor") from exc

    items = []
    issues = []
    selected = None
    for source in ["reports", "deliverables"] if query.view == "all" else [query.view]:
        try:
            if source == "deliverables":
                batch, file_target = await _delivered(request, user.id, query, spaces, boundary)
                await _attach_sessions(request, user.id, batch + ([file_target] if file_target else []), spaces)
                selected = file_target or selected
            else:
                batch = await _reports(request, user.id, query, spaces, grants, boundary)
                if query.target and query.target.kind == "report":
                    matches = await _reports(request, user.id, query, spaces, grants, None, query.target.id)
                    selected = next(iter(matches), None)
            items.extend(batch)
        except Exception as exc:
            if isinstance(exc, HTTPException) and exc.status_code in (401, 403):
                raise
            log.warning("Result reader %s unavailable", source, exc_info=True)
            issues.append({"source": source, "code": "results_source_unavailable"})
    if issues and (query.view != "all" or len(issues) == 2):
        raise _failure("results_source_unavailable", query.view)
    items.sort(key=_key, reverse=query.sort == "newest")
    token = codec.issue_library(binding, _key(items[query.limit - 1])) if codec and not issues and len(items) > query.limit else None
    selection = None
    if query.target:
        if selected:
            selection = {"state": "ready", "item": selected}
        elif not any((i["source"] == "deliverables") == (query.target.kind == "artifact") for i in issues):
            selection = {"state": "unavailable"}
    return {"items": items[: query.limit], "issues": issues, "next_cursor": token, "selection": selection}


def result_href(row: Row, workspace_id: str) -> str:
    target = {"artifact_id": row["file_id"]} if row["kind"] == "artifact" else {"canvas_id": row["canvas_id"]}
    return "/results/?" + urlencode({"workspace_id": workspace_id, **target})
