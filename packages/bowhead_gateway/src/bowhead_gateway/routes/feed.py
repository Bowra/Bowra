"""动态 (Feed): what happened recently in the reader's space and team (FEATURE_HOME_FEED).

docs/sprints/home-feed-2026-12-11/tech-design.md §5 and §9.4. ``GET /api/v1/feed`` reads existing records on
request through one adapter per card kind, checks each for the reader, and returns one page of cards newest
first. ``GET /api/v1/feed/rail`` returns the side column. 动态 never calls the model: a card reuses the text the
Home timeline wrote for the same key, else the browser shows the kind's fixed label.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import TYPE_CHECKING, Any, Literal, cast
from zoneinfo import ZoneInfo

from bowhead_core.home_feed import records, sources
from bowhead_core.home_feed.feed import (
    FILTER_KINDS,
    KIND_FILTER,
    Cursor,
    FeedAction,
    FeedEvent,
    FeedFilter,
    FeedKind,
    WhyCode,
    decode_cursor,
    encode_cursor,
    home_feed_enabled,
    newest_first,
    normalize_time,
    page,
    through,
)
from bowhead_core.home_feed.timeline import release_key, run_key, share_key, upload_key
from bowhead_core.home_proposals import normalize_locale
from bowhead_core.session_path import session_path
from bowhead_core.skill_access import skill_visible_by_grants
from bowhead_core.space_governance import SpaceOperation
from bowhead_core.team_plugin_store import TeamPluginStore
from bowhead_core.team_subagent_access import TeamSubagentAccessResolver
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field

from bowhead_gateway._scheduled_runner import scheduled_summary_plain_text
from bowhead_gateway.access_context import access_context_to_dict, build_access_context_from_request
from bowhead_gateway.chat_reference_start import agent_start_use_ready
from bowhead_gateway.kb_authorization import readable_kb_file_ids
from bowhead_gateway.routes import home, home_timeline
from bowhead_gateway.routes.auth import _current_user

if TYPE_CHECKING:
    from bowhead_core.home_feed.store import HomeTimelineStore
    from bowhead_core.user_store import User, UserStore

logger = logging.getLogger(__name__)
router = APIRouter()

# 动态 covers the last 30 days; a link to one card (``until``) looks back 14 days, as the timeline links 7-day cards.
FEED_WINDOW = timedelta(days=30)
UNTIL_WINDOW = timedelta(days=14)
WEEK = timedelta(days=7)
AGENT_USE_WINDOW = timedelta(days=90)
# Rows one adapter reads per request: far more than one page, and a bound on the cost of a busy team.
ROW_CAP = 200
MAX_FILE_NAMES = 10
TEAM_POPULAR_ROWS = 3
# Agent rankings are recomputed on each read; the rail keeps one result per person for ten minutes.
RANKING_TTL_S = 600.0
_RANKINGS: dict[tuple[str, str], tuple[float, list[FeedRailAgentDTO]]] = {}

UnavailableReason = Literal["file_deleted", "left_space", "share_revoked", "not_found"]


class FeedActorDTO(BaseModel):
    id: str
    name: str


class FeedObjectDTO(BaseModel):
    kind: str
    id: str
    label: str
    names: list[str] = Field(default_factory=list)


class FeedWhyDTO(BaseModel):
    code: WhyCode
    params: dict[str, str | int] = Field(default_factory=dict)


class FeedAgentDTO(BaseModel):
    id: str
    label: str


class FeedActionDTO(BaseModel):
    # ``prefill`` fills the Home composer; ``open`` opens ``href``; ``agent`` starts using the Agent.
    kind: Literal["prefill", "open", "agent"]
    href: str | None = None
    agent: FeedAgentDTO | None = None
    # ``source == "fixed"``: the browser shows the kind's fixed label and message.
    label: str | None = None
    prompt: str | None = None
    source: Literal["model", "fixed"] = "fixed"


class FeedFollowedDTO(BaseModel):
    session_id: str


class FeedCardDTO(BaseModel):
    key: str
    kind: FeedKind
    occurred_at: str
    actor: FeedActorDTO | None = None
    count: int = 1
    object: FeedObjectDTO
    params: dict[str, str | int] = Field(default_factory=dict)
    why: FeedWhyDTO
    action: FeedActionDTO | None = None
    followed: FeedFollowedDTO | None = None


class FeedTargetDTO(BaseModel):
    key: str
    status: Literal["visible", "unavailable"]
    reason: UnavailableReason | None = None
    space: str | None = None


class FeedResponseDTO(BaseModel):
    version: Literal["feed.v1"] = "feed.v1"
    cards: list[FeedCardDTO] = Field(default_factory=list)
    next_before: str | None = None
    has_more: bool = False
    partial: list[FeedKind] = Field(default_factory=list)
    target: FeedTargetDTO | None = None
    tz: str


class FeedRailCountDTO(BaseModel):
    filter: FeedFilter
    count: int


class FeedRailAgentDTO(BaseModel):
    agent_id: str
    name: str
    people: int


class FeedRailAuthorDTO(BaseModel):
    agents: int
    uses: int
    eval_runs: int
    coach_proposals: int


class FeedRailResponseDTO(BaseModel):
    space: str
    week: list[FeedRailCountDTO] = Field(default_factory=list)
    team_popular: list[FeedRailAgentDTO] = Field(default_factory=list)
    yours: FeedRailAuthorDTO | None = None


@dataclass(frozen=True, slots=True)
class _Reader:
    request: Request
    user: User
    user_store: UserStore
    core_path: str
    scope: Any
    access_context: Any
    zone: str
    now: datetime

    @property
    def team_id(self) -> str | None:
        return getattr(self.access_context, "team_id", None)


Adapter = Callable[[_Reader, str, str | None, int], Awaitable[list[FeedEvent]]]


def _require_enabled() -> None:
    if not home_feed_enabled():
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail={"code": "home_feed_disabled", "message": "Feed is not enabled."})


def _store(request: Request) -> HomeTimelineStore:
    store: HomeTimelineStore | None = getattr(request.app.state, "home_timeline_store", None)
    if store is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "home timeline store not configured")
    return store


def _iso(moment: datetime) -> str:
    return moment.astimezone(UTC).isoformat()


def _at(value: str) -> str:
    return normalize_time(value) or value


async def _scheduled_runs(reader: _Reader, since: str, before: str | None, want: int) -> list[FeedEvent]:
    runs = await sources.scheduled_runs(
        reader.core_path,
        user_id=reader.user.id,
        workspace_ids=reader.scope.query_workspace_ids,
        since=since,
        before=before,
        limit=ROW_CAP,
    )
    return [
        FeedEvent(
            key=run_key(run.run_id),
            kind="scheduled_run",
            occurred_at=_at(run.finished_at),
            actor_user_id=None,
            object_kind="scheduled_job",
            object_id=run.job_id,
            label=run.job_name,
            why="your_task",
            params={"summary": scheduled_summary_plain_text(run.final_answer)},
            action=FeedAction("prefill"),
        )
        for run in runs
    ]


async def _scheduled_alerts(reader: _Reader, since: str, before: str | None, want: int) -> list[FeedEvent]:
    alerts = await sources.routine_alerts(
        reader.core_path,
        user_id=reader.user.id,
        workspace_ids=reader.scope.query_workspace_ids,
        since=since,
        before=before,
        limit=ROW_CAP,
    )
    return [
        FeedEvent(
            key=f"alert:{alert.notification_id}",
            kind="scheduled_alert",
            occurred_at=_at(alert.created_at),
            actor_user_id=None,
            object_kind="scheduled_job",
            object_id=alert.job_id,
            label=alert.job_name,
            why="your_task",
            action=FeedAction("open", href=session_path(alert.session_id) if alert.session_id else "/scheduled/"),
        )
        for alert in alerts
    ]


async def _shares(reader: _Reader, since: str, before: str | None, want: int) -> list[FeedEvent]:
    shares = await records.shared_to_you(reader.core_path, user_id=reader.user.id, since=since)
    events: list[FeedEvent] = []
    seen: set[tuple[str, str]] = set()
    for item in shares:
        shared_at = _at(item.shared_at)
        if (before is not None and shared_at > before) or (item.kind, item.resource_id) in seen or not item.actor_user_id:
            continue
        seen.add((item.kind, item.resource_id))
        # Each share is opened as its recipient: a revoked share or a deleted file is left out at once.
        label = await home_timeline._share_label(reader.request, reader.user, item)
        if not label:
            continue
        events.append(
            FeedEvent(
                key=share_key(item.kind, item.resource_id, item.notification_id),
                kind="shared_to_you",
                occurred_at=shared_at,
                actor_user_id=item.actor_user_id,
                object_kind=item.kind,
                object_id=item.resource_id,
                label=label,
                why="shared_with_you",
                action=FeedAction("open", href=home_timeline._share_href(item.kind, item.resource_id)),
            )
        )
        if len(events) >= want:
            break
    return events


async def _usable_agents(reader: _Reader, agent_ids: set[str]) -> set[str]:
    if not agent_ids or not reader.team_id:
        return set()
    decisions = await TeamSubagentAccessResolver(reader.core_path).resolve_subset(
        team_id=reader.team_id,
        actor_user_id=reader.user.id,
        subagent_ids=sorted(agent_ids),
    )
    return {agent_id for agent_id in agent_ids if (decision := decisions.get(agent_id)) is not None and decision.resolution.can_consume}


async def _releases(reader: _Reader, since: str, before: str | None) -> tuple[list[sources.TeamRelease], dict[str, tuple[int, str]], set[str]]:
    """Releases by other people of Agents the reader can use, the reader's Agent use counts, and the usable ids."""
    if not reader.team_id:
        return [], {}, set()
    releases = await sources.team_releases(reader.core_path, team_id=reader.team_id, since=since, before=before, limit=ROW_CAP)
    releases = [release for release in releases if release.actor_user_id != reader.user.id]
    if not releases:
        return [], {}, set()
    used = await records.agent_use_counts(reader.core_path, user_id=reader.user.id, since=_iso(reader.now - AGENT_USE_WINDOW))
    usable = await _usable_agents(reader, {release.subagent_id for release in releases})
    return releases, used, usable


def _is_new_version(release: sources.TeamRelease, used: dict[str, tuple[int, str]]) -> bool:
    """A later version of an Agent the reader used: that card belongs to 和我有关, not to 新能力."""
    return release.sequence >= 2 and release.subagent_id in used


def _try_agent(reader: _Reader, release: sources.TeamRelease) -> FeedAction | None:
    """用新版试试 / 试一试 hands the Agent to a new chat; where chats cannot take one, the card stays a fact."""
    if not agent_start_use_ready(reader.request):
        return None
    return FeedAction("agent", agent_id=release.subagent_id, agent_label=release.agent_name)


async def _new_versions(reader: _Reader, since: str, before: str | None, want: int) -> list[FeedEvent]:
    releases, used, usable = await _releases(reader, since, before)
    return [
        FeedEvent(
            key=release_key(release.subagent_id, release.sequence),
            kind="agent_new_version",
            occurred_at=_at(release.released_at),
            actor_user_id=release.actor_user_id,
            object_kind="agent",
            object_id=release.subagent_id,
            label=release.agent_name,
            why="used_agent",
            params={"sequence": release.sequence, "count": used[release.subagent_id][0]},
            action=_try_agent(reader, release),
        )
        for release in releases
        if release.subagent_id in usable and _is_new_version(release, used)
    ]


async def _agents_and_skills(reader: _Reader, since: str, before: str | None, want: int) -> list[FeedEvent]:
    if not reader.team_id:
        return []
    releases, used, usable = await _releases(reader, since, before)
    events = [
        FeedEvent(
            key=f"agent:{release.subagent_id}:{release.sequence}",
            kind="team_agent_or_skill",
            occurred_at=_at(release.released_at),
            actor_user_id=release.actor_user_id,
            object_kind="agent",
            object_id=release.subagent_id,
            label=release.agent_name,
            why="team_available",
            params={"sequence": release.sequence},
            action=_try_agent(reader, release),
        )
        for release in releases
        if release.subagent_id in usable and not _is_new_version(release, used)
    ]
    skills = await sources.team_skill_approvals(
        reader.core_path,
        team_id=reader.team_id,
        user_id=reader.user.id,
        since=since,
        before=before,
        limit=ROW_CAP,
    )
    if not skills:
        return events
    grants = SimpleNamespace(
        access_control_store=getattr(reader.request.app.state, "access_control_store", None),
        access_context=access_context_to_dict(reader.access_context),
    )
    for skill in skills:
        if not await skill_visible_by_grants(grants, skill.name, team_skill_id=skill.skill_id, team_skill_created_by=skill.created_by):
            continue
        events.append(
            FeedEvent(
                key=f"skill:{skill.skill_id}:{_at(skill.approved_at)}",
                kind="team_agent_or_skill",
                occurred_at=_at(skill.approved_at),
                actor_user_id=skill.created_by,
                object_kind="skill",
                object_id=skill.skill_id,
                label=skill.label,
                why="team_available",
                action=FeedAction("open", href=f"/skills/?skill={skill.skill_id}"),
            )
        )
    return events


async def _tools(reader: _Reader, since: str, before: str | None, want: int) -> list[FeedEvent]:
    if not reader.team_id:
        return []
    tools = await sources.team_tools(
        reader.core_path,
        team_id=reader.team_id,
        user_id=reader.user.id,
        since=since,
        before=before,
        limit=ROW_CAP,
    )
    events = [
        FeedEvent(
            key=f"tool:{tool.kind}:{tool.tool_id}",
            kind="team_tool",
            occurred_at=_at(tool.created_at),
            actor_user_id=tool.created_by,
            object_kind=tool.kind,
            object_id=tool.tool_id,
            label=tool.name,
            why="in_team",
            action=FeedAction("open", href="/capabilities/tools/"),
        )
        for tool in tools
    ]
    for plugin in await TeamPluginStore(reader.core_path).list(reader.team_id):
        created_at = _at(str(plugin.get("created_at") or ""))
        # The first revision's author added the Plugin; a later editor did not.
        actor = plugin.get("revision_created_by") if plugin.get("revision") == 1 else None
        if created_at < since or (before is not None and created_at > before) or actor == reader.user.id:
            continue
        events.append(
            FeedEvent(
                key=f"tool:plugin:{plugin['id']}",
                kind="team_tool",
                occurred_at=created_at,
                actor_user_id=actor,
                object_kind="plugin",
                object_id=str(plugin["id"]),
                label=str(plugin.get("name") or ""),
                why="in_team",
                action=FeedAction("open", href=f"/capabilities/plugins/detail/?id={plugin['id']}"),
            )
        )
    return events


async def _space_files(reader: _Reader, since: str, before: str | None, want: int) -> list[FeedEvent]:
    """Other people's new files in the Space's knowledge: one card per uploader and local day, never split."""
    uploads = await records.space_uploads(reader.core_path, workspace_ids=reader.scope.query_workspace_ids, user_id=reader.user.id, since=since)
    files_store = getattr(reader.request.app.state, "kb_files_store", None)
    if not uploads or files_store is None:
        return []
    readable = await readable_kb_file_ids(
        files_store,
        reader.access_context,
        getattr(reader.request.app.state, "access_control_store", None),
        user_store=reader.user_store,
    )
    allowed = set(readable or ())
    local = ZoneInfo(reader.zone)
    groups: dict[tuple[str, str], list[records.SpaceUpload]] = {}
    for upload in uploads:
        if upload.file_id not in allowed:
            continue
        try:
            day = datetime.fromisoformat(upload.uploaded_at).astimezone(local).date().isoformat()
        except ValueError:
            continue
        groups.setdefault((upload.uploaded_by, day), []).append(upload)
    events: list[FeedEvent] = []
    for (uploader, day), files in groups.items():
        newest = max(_at(item.uploaded_at) for item in files)
        if before is not None and newest > before:
            continue
        events.append(
            FeedEvent(
                key=upload_key(reader.scope.workspace_id, uploader, day),
                kind="space_files",
                occurred_at=newest,
                actor_user_id=uploader,
                object_kind="space",
                object_id=reader.scope.workspace_id,
                label=reader.scope.workspace_name,
                why="in_space",
                names=tuple(item.filename for item in files[:MAX_FILE_NAMES]),
                count=len(files),
                action=FeedAction("prefill"),
            )
        )
    return events


async def _knowledge_base_shares(reader: _Reader, since: str, before: str | None, want: int) -> list[FeedEvent]:
    shares = await sources.knowledge_base_shares(
        reader.core_path,
        workspace_ids=reader.scope.query_workspace_ids,
        user_id=reader.user.id,
        since=since,
        before=before,
        limit=ROW_CAP,
    )
    return [
        FeedEvent(
            key=f"kbshare:{share.knowledge_base_id}:{share.workspace_id}",
            kind="kb_shared_to_space",
            occurred_at=_at(share.created_at),
            actor_user_id=share.added_by,
            object_kind="knowledge_base",
            object_id=share.knowledge_base_id,
            label=share.name,
            why="shared_to_space",
            params={"space": reader.scope.workspace_name},
            action=FeedAction("prefill"),
        )
        for share in shares
    ]


async def _joins(reader: _Reader, since: str, before: str | None, want: int) -> list[FeedEvent]:
    joins = await sources.space_joins(
        reader.core_path,
        workspace_ids=reader.scope.query_workspace_ids,
        user_id=reader.user.id,
        since=since,
        before=before,
        limit=ROW_CAP,
    )
    return [
        FeedEvent(
            key=f"joined:{join.workspace_id}:{join.user_id}:{_at(join.joined_at)}",
            kind="member_joined",
            occurred_at=_at(join.joined_at),
            actor_user_id=join.user_id,
            object_kind="space",
            object_id=join.workspace_id,
            label=reader.scope.workspace_name,
            why="in_space",
        )
        for join in joins
    ]


ADAPTERS: dict[FeedKind, Adapter] = {
    "scheduled_run": _scheduled_runs,
    "scheduled_alert": _scheduled_alerts,
    "shared_to_you": _shares,
    "agent_new_version": _new_versions,
    "space_files": _space_files,
    "kb_shared_to_space": _knowledge_base_shares,
    "team_agent_or_skill": _agents_and_skills,
    "team_tool": _tools,
    "member_joined": _joins,
}


async def _collect(
    reader: _Reader, kinds: tuple[FeedKind, ...], *, since: str, before: str | None, want: int
) -> tuple[list[FeedEvent], list[FeedKind]]:
    """Every selected adapter's events; a failing adapter names its kind instead of failing the page."""

    async def run(kind: FeedKind) -> list[FeedEvent] | None:
        try:
            return await ADAPTERS[kind](reader, since, before, want)
        except Exception:
            logger.warning("feed.adapter_failed kind=%s", kind, exc_info=True)
            return None

    results = await asyncio.gather(*(run(kind) for kind in kinds))
    events: list[FeedEvent] = []
    partial: list[FeedKind] = []
    for kind, found in zip(kinds, results, strict=True):
        if found is None:
            partial.append(kind)
        else:
            events.extend(found)
    return events, partial


async def _reader(request: Request, user: User, user_store: UserStore, workspace_id: str, tz: str | None) -> _Reader:
    scope = await home._resolve_scope(user, user_store, workspace_id)
    access_context = await build_access_context_from_request(
        request,
        user=user,
        workspace_id=scope.workspace_id,
        operation=SpaceOperation.READ_HISTORY,
    )
    return _Reader(
        request=request,
        user=user,
        user_store=user_store,
        core_path=_store(request).db_path,
        scope=scope,
        access_context=access_context,
        zone=home_timeline._zone(user, tz),
        now=datetime.now(UTC),
    )


async def _unavailable_reason(reader: _Reader, key: str) -> tuple[UnavailableReason, str | None]:
    """Why the card a link names cannot be shown, found by reading its source record again (FR30)."""
    parts = key.split(":")
    try:
        if parts[0] == "share" and len(parts) >= 4:
            deleted = await sources.shared_resource_deleted(reader.core_path, kind=parts[1], resource_id=parts[2])
            return ("file_deleted" if deleted else "share_revoked"), None
        if parts[0] in {"upload", "kbshare", "joined"} and len(parts) >= 3:
            workspace_id = parts[1] if parts[0] != "kbshare" else parts[2]
            if workspace_id not in reader.scope.query_workspace_ids and not await sources.is_active_member(
                reader.core_path, workspace_id=workspace_id, user_id=reader.user.id
            ):
                return "left_space", await sources.workspace_name(reader.core_path, workspace_id=workspace_id)
            if parts[0] == "upload":
                return "file_deleted", None
    except Exception:
        logger.info("feed.unavailable_reason_failed", exc_info=True)
    return "not_found", None


def _card(event: FeedEvent, names: dict[str, str], texts: dict[str, Any], states: dict[str, Any]) -> FeedCardDTO:
    action = None
    if event.action is not None:
        text = texts.get(event.key)
        written = text is not None and text.status == "written" and text.label and text.prompt and event.action.kind != "open"
        action = FeedActionDTO(
            kind=event.action.kind,
            href=event.action.href,
            agent=FeedAgentDTO(id=event.action.agent_id, label=event.action.agent_label or event.label) if event.action.agent_id else None,
            label=text.label if written else None,
            prompt=text.prompt if written else None,
            source="model" if written else "fixed",
        )
    state = states.get(event.key)
    actor = names.get(event.actor_user_id or "")
    why_params: dict[str, str | int] = {}
    if event.why == "used_agent":
        why_params["count"] = event.params.get("count", 0)
    elif event.why in {"in_space", "shared_to_space"}:
        why_params["space"] = str(event.params.get("space") or event.label)
    return FeedCardDTO(
        key=event.key,
        kind=event.kind,
        occurred_at=event.occurred_at,
        actor=FeedActorDTO(id=event.actor_user_id, name=actor) if event.actor_user_id and actor else None,
        count=event.count,
        object=FeedObjectDTO(kind=event.object_kind, id=event.object_id, label=event.label, names=list(event.names)),
        params=dict(event.params),
        why=FeedWhyDTO(code=event.why, params=why_params),
        action=action,
        followed=FeedFollowedDTO(session_id=state.done_session_id) if state is not None and state.done_at and state.done_session_id else None,
    )


async def _cards(reader: _Reader, events: list[FeedEvent], locale: str) -> list[FeedCardDTO]:
    if not events:
        return []
    store = _store(reader.request)
    keys = [event.key for event in events]
    names = await reader.user_store.get_users_by_ids([event.actor_user_id for event in events if event.actor_user_id])
    texts = await store.texts(reader.user.id, keys, locale)
    states = await store.states(reader.user.id, keys)
    return [_card(event, names, texts, states) for event in events]


@router.get("", response_model=FeedResponseDTO)
async def get_feed(
    workspace_id: str,
    request: Request,
    response: Response,
    filter: str = "all",  # noqa: A002 -- the query parameter's public name
    before: str | None = None,
    until: str | None = Query(default=None, max_length=200),
    tz: str | None = None,
    locale: str = "en-US",
    limit: int = 20,
    user: User = Depends(_current_user),
    user_store: UserStore = Depends(home._user_store),
) -> FeedResponseDTO:
    _require_enabled()
    response.headers["Cache-Control"] = "private, no-store"
    if filter not in FILTER_KINDS:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "feed_filter_invalid", "message": "This filter is not one 动态 offers.", "filter": "all"},
        )
    cursor: Cursor | None = None
    if before:
        try:
            cursor = decode_cursor(before)
        except ValueError:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                detail={"code": "feed_cursor_invalid", "message": "This page position is no longer valid; reload from the top."},
            ) from None
    limit = max(1, min(limit, 50))
    reader = await _reader(request, user, user_store, workspace_id, tz)
    kinds = FILTER_KINDS[cast("FeedFilter", filter)]
    since = _iso(reader.now - FEED_WINDOW)
    target: FeedTargetDTO | None = None
    if until and cursor is None:
        events, partial = await _collect(reader, kinds, since=since, before=None, want=ROW_CAP)
        recent = [event for event in events if event.occurred_at >= _iso(reader.now - UNTIL_WINDOW)]
        shown = through(recent, until)
        if shown is not None:
            ordered = newest_first(events)
            target = FeedTargetDTO(key=until, status="visible")
            has_more = len(ordered) > len(shown)
        else:
            reason, space = await _unavailable_reason(reader, until)
            target = FeedTargetDTO(key=until, status="unavailable", reason=reason, space=space)
            shown, has_more = page(events, before=None, limit=limit)
    else:
        events, partial = await _collect(reader, kinds, since=since, before=cursor[0] if cursor else None, want=limit + 1)
        shown, has_more = page(events, before=cursor, limit=limit)
    return FeedResponseDTO(
        cards=await _cards(reader, shown, normalize_locale(locale)),
        next_before=encode_cursor(shown[-1].position) if has_more and shown else None,
        has_more=has_more and bool(shown),
        partial=partial,
        target=target,
        tz=reader.zone,
    )


MORE_NAMES = 2


def _short_name(event: FeedEvent, members: dict[str, str]) -> str:
    """What the Home timeline's last line calls a card: who joined, a group's first file, otherwise its object."""
    if event.kind == "member_joined":
        return members.get(event.actor_user_id or "") or ""
    if event.kind == "space_files" and event.names:
        return event.names[0]
    return event.label


async def week_more(
    request: Request,
    user: User,
    user_store: UserStore,
    workspace_id: str,
    tz: str | None,
    *,
    exclude: frozenset[str],
) -> tuple[int, list[tuple[str, str]]]:
    """The Home timeline's last line (FR8): how many of this week's 动态 cards the timeline does not show, and the
    newest two by name. As on the rail, a kind that fails to load is left out rather than failing the line."""
    reader = await _reader(request, user, user_store, workspace_id, tz)
    events, _partial = await _collect(reader, FILTER_KINDS["all"], since=_iso(reader.now - WEEK), before=None, want=ROW_CAP)
    rest = [event for event in newest_first(events) if event.key not in exclude]
    joined = [event.actor_user_id for event in rest[: MORE_NAMES * 4] if event.kind == "member_joined" and event.actor_user_id]
    members = await user_store.get_users_by_ids(joined) if joined else {}
    named: list[tuple[str, str]] = []
    for event in rest:
        if len(named) == MORE_NAMES:
            break
        name = _short_name(event, members)
        if name:
            named.append((event.key, name))
    return len(rest), named


async def _team_popular(request: Request, user: User, user_store: UserStore) -> list[FeedRailAgentDTO]:
    """The team's most used Agents from the existing ranking, which lists only Agents above its privacy floor."""
    key = (user.team_id or "", user.id)
    cached = _RANKINGS.get(key)
    if cached is not None and time.monotonic() - cached[0] < RANKING_TTL_S:
        return cached[1]
    from bowhead_gateway.routes import agents as agents_routes

    collection = await agents_routes.rankings(request, Response(), ranking_kind="popular", domain=None, user=user, store=user_store)
    rows = (collection.get("rows") or []) if collection.get("state") == "ready" else []
    popular = [
        FeedRailAgentDTO(
            agent_id=str(row["item"]["agent_id"]),
            name=str(row["item"].get("display_name") or row["item"]["agent_id"]),
            people=int(row.get("active_members_28d") or 0),
        )
        for row in rows[:TEAM_POPULAR_ROWS]
    ]
    _RANKINGS[key] = (time.monotonic(), popular)
    return popular


@router.get("/rail", response_model=FeedRailResponseDTO)
async def get_feed_rail(
    workspace_id: str,
    request: Request,
    response: Response,
    tz: str | None = None,
    user: User = Depends(_current_user),
    user_store: UserStore = Depends(home._user_store),
) -> FeedRailResponseDTO:
    _require_enabled()
    response.headers["Cache-Control"] = "private, no-store"
    reader = await _reader(request, user, user_store, workspace_id, tz)
    since = _iso(reader.now - WEEK)
    events, _partial = await _collect(reader, FILTER_KINDS["all"], since=since, before=None, want=ROW_CAP)
    counts: dict[FeedFilter, int] = {}
    for event in newest_first(events):
        counts[KIND_FILTER[event.kind]] = counts.get(KIND_FILTER[event.kind], 0) + 1
    popular: list[FeedRailAgentDTO] = []
    try:
        popular = await _team_popular(request, user, user_store)
    except Exception:
        logger.info("feed.rail_rankings_unavailable", exc_info=True)
    yours = None
    if reader.team_id:
        try:
            activity = await sources.author_activity(reader.core_path, team_id=reader.team_id, user_id=user.id, since=since)
        except Exception:
            logger.info("feed.rail_author_unavailable", exc_info=True)
            activity = None
        if activity is not None:
            yours = FeedRailAuthorDTO(
                agents=activity.agents, uses=activity.uses, eval_runs=activity.eval_runs, coach_proposals=activity.coach_proposals
            )
    return FeedRailResponseDTO(
        space=reader.scope.workspace_name,
        week=[FeedRailCountDTO(filter=name, count=counts.get(name, 0)) for name in ("mine", "capabilities", "files", "people")],
        team_popular=popular,
        yours=yours,
    )
