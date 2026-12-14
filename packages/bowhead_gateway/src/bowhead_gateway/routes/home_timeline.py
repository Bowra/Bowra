"""Home timeline: up to three next steps from the reader's own records (FEATURE_HOME_TIMELINE).

docs/sprints/home-feed-2026-12-11/tech-design.md §4 and §9.4. ``GET /api/v1/home/timeline`` builds candidates
from existing records, drops what Home already shows and what the person finished or dismissed, and returns
the chosen items. A button only fills the composer; the browser reports ``click`` and, after the person sends,
``done`` through ``POST /api/v1/home/timeline/actions``.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any, Literal
from urllib.parse import urlencode
from weakref import WeakValueDictionary
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from bowhead_core.home_feed import records, writer
from bowhead_core.home_feed.feed import follow_kind_for_key, home_feed_enabled
from bowhead_core.home_feed.timeline import (
    Candidate,
    ItemType,
    home_timeline_enabled,
    item_type_for_key,
    output_key,
    rank_candidates,
    release_key,
    repeat_key,
    run_key,
    share_key,
    upload_key,
)
from bowhead_core.home_proposals import normalize_locale
from bowhead_core.session_path import session_path
from bowhead_core.space_governance import SpaceOperation
from bowhead_core.team_subagent_access import TeamSubagentAccessResolver
from bowhead_router.usage import usage_context
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field

from bowhead_gateway._scheduled_runner import scheduled_summary_plain_text
from bowhead_gateway.access_context import build_access_context_from_request
from bowhead_gateway.chat_reference_start import agent_start_use_ready
from bowhead_gateway.kb_authorization import readable_kb_file_ids
from bowhead_gateway.routes import home, home_proposals
from bowhead_gateway.routes.auth import _current_user

if TYPE_CHECKING:
    from bowhead_core.home_feed.store import HomeTimelineStore
    from bowhead_core.user_store import User, UserStore

logger = logging.getLogger(__name__)
router = APIRouter()

SCHEDULED_WINDOW = timedelta(days=3)
RELEASE_WINDOW = timedelta(days=14)
AGENT_USE_WINDOW = timedelta(days=90)
SHARE_WINDOW = timedelta(days=7)
UPLOAD_WINDOW = timedelta(days=7)
REPEAT_WINDOW = timedelta(days=90)
OUTPUT_WINDOW = timedelta(days=14)
# Types that need model text: only the newest few per type can be written in one request (two rounds of three).
MODEL_CANDIDATES_PER_TYPE = 6
MAX_FILE_NAMES = 10
# One writer per person and locale in this process, so two tabs do not write the same items twice (O2).
_WRITE_LOCKS: WeakValueDictionary[tuple[str, str], asyncio.Lock] = WeakValueDictionary()


FactCode = Literal[
    "scheduled_result",
    "shared_file",
    "shared_report",
    "agent_new_version",
    "space_files",
    "repeat_task",
    "continue_output",
]


class TimelineFactDTO(BaseModel):
    code: FactCode
    params: dict[str, str | int]


class TimelineAttachmentDTO(BaseModel):
    fileId: str
    filename: str
    size: int
    mime: str


class TimelineAgentDTO(BaseModel):
    id: str
    label: str


class TimelineActionDTO(BaseModel):
    # ``open``: a shared page or report, which its recipient opens; it cannot go into the composer.
    kind: Literal["prefill", "open"] = "prefill"
    href: str | None = None
    # ``source == "fixed"``: no model text; the browser shows the type's fixed label and prompt.
    label: str | None = None
    prompt: str | None = None
    attachments: list[TimelineAttachmentDTO] = Field(default_factory=list)
    agent: TimelineAgentDTO | None = None
    source: Literal["model", "fixed"]


class TimelineItemDTO(BaseModel):
    key: str
    type: ItemType
    occurred_at: str
    fact: TimelineFactDTO
    action: TimelineActionDTO
    feed_key: str | None = None
    state: Literal["clicked"] | None = None


class TimelineMoreNameDTO(BaseModel):
    key: str
    label: str


class TimelineMoreDTO(BaseModel):
    """The last line (FR8): this week's other 动态 cards; ``named`` holds the newest two, each linking to its card."""

    count: int
    named: list[TimelineMoreNameDTO] = Field(default_factory=list)


class HomeTimelineResponseDTO(BaseModel):
    version: Literal["home.timeline.v1"] = "home.timeline.v1"
    items: list[TimelineItemDTO] = Field(default_factory=list)
    more: TimelineMoreDTO | None = None
    model: Literal["written", "fixed", "unavailable"]
    tz: str


class TimelineActionRequestDTO(BaseModel):
    key: str = Field(min_length=1, max_length=200)
    action: Literal["click", "done", "dismiss", "undo_dismiss"]
    session_id: str | None = Field(default=None, max_length=200)
    turn_id: str | None = Field(default=None, max_length=200)
    # ``feed``: a 动态 card's button filled the composer (FR28); its click and send are counted apart from Home's.
    origin: Literal["home", "feed"] = "home"


class TimelineActionResponseDTO(BaseModel):
    key: str
    state: Literal["clicked", "done", "dismissed", "shown"]


def _store(request: Request) -> HomeTimelineStore:
    store: HomeTimelineStore | None = getattr(request.app.state, "home_timeline_store", None)
    if store is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "home timeline store not configured")
    return store


def _require_enabled() -> None:
    if not home_timeline_enabled():
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            detail={"code": "home_timeline_disabled", "message": "home timeline disabled"},
        )


def _iso(moment: datetime) -> str:
    return moment.astimezone(UTC).isoformat()


def _zone(user: User, browser_tz: str | None) -> str:
    """The reader's saved time zone, then the browser's, then UTC; used to name local days."""
    for value in (getattr(user, "timezone", None), browser_tz):
        if not value:
            continue
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError):
            continue
        return value
    return "UTC"


async def _excluded_refs(request: Request, user: User, scope: Any) -> set[str]:
    """Sessions and scheduled tasks Home already shows under 待处理 or 进行中 (FR20)."""
    refs: set[str] = set()
    try:
        attention, _count = await home._collect_attention(request, user)
    except Exception:
        logger.info("home_timeline.attention_unavailable", exc_info=True)
        attention = []
    for item in attention:
        if item.subjectType == "scheduled_job" and item.subjectId:
            refs.add(f"job:{item.subjectId}")
        for name in ("sessionId", "session_id"):
            value = item.metadata.get(name)
            if isinstance(value, str) and value:
                refs.add(f"session:{value}")
    active: list[Any] = []
    try:
        sessions = await home._sessions_for_scope(request, user, scope)
        if sessions:
            active.extend(await home._collect_active_turns(request, sessions))
    except Exception:
        logger.info("home_timeline.active_turns_unavailable", exc_info=True)
    try:
        active.extend(await home._collect_active_routines(request, user, scope))
    except Exception:
        logger.info("home_timeline.active_routines_unavailable", exc_info=True)
    for item in active:
        if item.sessionId:
            refs.add(f"session:{item.sessionId}")
        job_id = item.metadata.get("jobId")
        if isinstance(job_id, str) and job_id:
            refs.add(f"job:{job_id}")
    return refs


async def _scheduled_candidates(core_path: str, user: User, scope: Any, now: datetime) -> list[Candidate]:
    results = await records.scheduled_results(
        core_path,
        user_id=user.id,
        workspace_ids=scope.query_workspace_ids,
        since=_iso(now - SCHEDULED_WINDOW),
    )
    candidates: list[Candidate] = []
    for result in results:
        refs = {f"job:{result.job_id}"}
        if result.session_id:
            refs.add(f"session:{result.session_id}")
        candidates.append(
            Candidate(
                key=run_key(result.run_id),
                item_type="scheduled_result",
                occurred_at=result.finished_at,
                fact_code="scheduled_result",
                params={"job": result.job_name, "summary": scheduled_summary_plain_text(result.final_answer)},
                objects=frozenset({f"job:{result.job_id}"}),
                refs=frozenset(refs),
                feed_key=run_key(result.run_id),
            )
        )
    return candidates


async def _readable_attachment(
    request: Request,
    core_path: str,
    *,
    user: User,
    workspace_id: str,
    turn_id: str | None,
) -> dict[str, Any] | None:
    """The first file the person sent with ``turn_id`` that they can still attach in this space."""
    artifact_store = getattr(request.app.state, "artifact_store", None)
    if not turn_id or artifact_store is None:
        return None
    for ref in await records.turn_attachment_refs(core_path, user_id=user.id, turn_id=turn_id):
        file_id = ref.get("fileId", ref.get("file_id"))
        if (
            not isinstance(file_id, str)
            or not file_id
            or ref.get("referenceKind", ref.get("reference_kind")) not in {None, "upload"}
            or ref.get("bundleArtifactIds", ref.get("bundle_artifact_ids"))
        ):
            continue
        resolved = await artifact_store.get_ready_uploads_for_chat([file_id], user_id=user.id, workspace_id=workspace_id)
        artifact = resolved.get(file_id)
        if artifact is not None:
            return {"fileId": artifact.id, "filename": artifact.filename, "size": artifact.size, "mime": artifact.mime}
    return None


async def _release_candidates(
    request: Request,
    core_path: str,
    user_store: UserStore,
    *,
    user: User,
    team_id: str,
    workspace_id: str,
    now: datetime,
) -> list[Candidate]:
    # Its one step hands the Agent to the chat; where chats cannot take one, there is nothing to offer.
    if not agent_start_use_ready(request):
        return []
    releases = await records.agent_new_versions(
        core_path,
        team_id=team_id,
        user_id=user.id,
        used_since=_iso(now - AGENT_USE_WINDOW),
        released_since=_iso(now - RELEASE_WINDOW),
    )
    if not releases:
        return []
    decisions = await TeamSubagentAccessResolver(core_path).resolve_subset(
        team_id=team_id,
        actor_user_id=user.id,
        subagent_ids=[release.subagent_id for release in releases],
    )
    usable = [release for release in releases if (decision := decisions.get(release.subagent_id)) is not None and decision.resolution.can_consume]
    names = await user_store.get_users_by_ids([release.publisher_user_id for release in usable if release.publisher_user_id])
    requests = {release.subagent_id: await records.agent_requests(core_path, user_id=user.id, agent_id=release.subagent_id) for release in usable}
    candidates: list[Candidate] = []
    for release in usable:
        attachment = await _readable_attachment(
            request,
            core_path,
            user=user,
            workspace_id=workspace_id,
            turn_id=release.last_turn_id,
        )
        params: dict[str, str | int] = {
            "agent": release.agent_name,
            "sequence": release.sequence,
            "count": release.uses,
            "date": release.last_used_at,
        }
        publisher = names.get(release.publisher_user_id or "")
        if publisher:
            params["publisher"] = publisher
        key = release_key(release.subagent_id, release.sequence)
        candidates.append(
            Candidate(
                key=key,
                item_type="agent_new_version",
                occurred_at=release.released_at,
                fact_code="agent_new_version",
                params=params,
                objects=frozenset({f"agent:{release.subagent_id}"}),
                agent=(release.subagent_id, release.agent_name),
                attachments=(attachment,) if attachment else (),
                feed_key=key,
                context={"facts": {"release_note": release.release_note}, "earlier_requests": requests[release.subagent_id]},
            )
        )
    return candidates


async def _share_label(request: Request, user: User, item: records.SharedItem) -> str | None:
    """The current name of a shared page or report the reader can still open, else ``None``.

    Uses the checks the page and report routes apply to a recipient, so a revoked share, a deleted file or a
    recipient who left the team drops the item at once.
    """
    try:
        if item.kind == "artifact":
            from bowhead_gateway.routes.files import _read_shared_html

            artifact = await _read_shared_html(request, item.resource_id, viewer_id=user.id)
            return artifact.filename or item.label
        from bowhead_gateway.results_query_service import _report_title
        from bowhead_gateway.routes import canvas as canvas_routes

        canvas_store = getattr(request.app.state, "canvas_store", None)
        canvas = await canvas_store.get_canvas_by_session(item.resource_id) if canvas_store is not None else None
        if canvas is None or not await canvas_routes._can_read_canvas(request, canvas):
            return None
        # Named as 我的成果 names it: the report's heading, then the canvas title. The share's own label can be the
        # session id (a report shared before it had a title), so without either the conversation's title is used.
        sections = await canvas_store.list_sections(canvas.id)
        title, placeholder = _report_title(canvas, [s for s in sections if s.kind not in {"sql_block", "code_block"}])
        if not placeholder:
            return title
        session_store = getattr(request.app.state, "session_store", None)
        session = await session_store.get_session(item.resource_id) if session_store is not None else None
        if session is not None and (session.title or "").strip():
            return session.title.strip()
        return item.label if item.label and item.label != item.resource_id else None
    except Exception:
        logger.debug("home_timeline.share_unreadable kind=%s", item.kind, exc_info=True)
        return None


def _share_href(kind: str, resource_id: str) -> str:
    if kind == "report":
        return session_path(resource_id) + "?report=1"
    return "/files/view/?" + urlencode({"file": resource_id})


async def _share_candidates(
    request: Request,
    core_path: str,
    user_store: UserStore,
    *,
    user: User,
    now: datetime,
    titles: list[str],
) -> list[Candidate]:
    shares = await records.shared_to_you(core_path, user_id=user.id, since=_iso(now - SHARE_WINDOW))
    if not shares:
        return []
    names = await user_store.get_users_by_ids(list({item.actor_user_id for item in shares if item.actor_user_id}))
    candidates: list[Candidate] = []
    seen: set[tuple[str, str]] = set()
    for item in shares:
        if (item.kind, item.resource_id) in seen or len(candidates) >= MODEL_CANDIDATES_PER_TYPE:
            continue
        seen.add((item.kind, item.resource_id))
        actor = names.get(item.actor_user_id or "")
        label = await _share_label(request, user, item) if actor else None
        if not label:
            continue
        key = share_key(item.kind, item.resource_id, item.notification_id)
        candidates.append(
            Candidate(
                key=key,
                item_type="shared_to_you",
                occurred_at=item.shared_at,
                fact_code="shared_report" if item.kind == "report" else "shared_file",
                params={"actor": actor, "name": label},
                objects=frozenset({f"{item.kind}:{item.resource_id}"}),
                feed_key=key,
                href=_share_href(item.kind, item.resource_id),
                context={"facts": {"shared": "report" if item.kind == "report" else "page"}, "recent_session_titles": titles},
            )
        )
    return candidates


async def _upload_candidates(
    request: Request,
    core_path: str,
    user_store: UserStore,
    *,
    user: User,
    scope: Any,
    access_context: Any,
    zone: str,
    now: datetime,
    titles: list[str],
) -> list[Candidate]:
    """Other people's new files in the Space's knowledge, one item per uploader and local day."""
    uploads = await records.space_uploads(core_path, workspace_ids=scope.query_workspace_ids, user_id=user.id, since=_iso(now - UPLOAD_WINDOW))
    files_store = getattr(request.app.state, "kb_files_store", None)
    if not uploads or files_store is None:
        return []
    try:
        readable = await readable_kb_file_ids(
            files_store,
            access_context,
            getattr(request.app.state, "access_control_store", None),
            user_store=user_store,
        )
    except Exception:
        logger.info("home_timeline.kb_readability_unavailable", exc_info=True)
        readable = None
    if not readable:
        return []
    allowed = set(readable)
    local = ZoneInfo(zone)
    groups: dict[tuple[str, str], list[records.SpaceUpload]] = {}
    for upload in uploads:
        if upload.file_id not in allowed:
            continue
        try:
            day = datetime.fromisoformat(upload.uploaded_at).astimezone(local).date().isoformat()
        except ValueError:
            continue
        groups.setdefault((upload.uploaded_by, day), []).append(upload)
    names = await user_store.get_users_by_ids(list({uploader for uploader, _day in groups}))
    candidates: list[Candidate] = []
    for (uploader, day), files in groups.items():
        actor = names.get(uploader)
        if not actor or len(candidates) >= MODEL_CANDIDATES_PER_TYPE:
            continue
        key = upload_key(scope.workspace_id, uploader, day)
        candidates.append(
            Candidate(
                key=key,
                item_type="space_files",
                occurred_at=files[0].uploaded_at,
                fact_code="space_files",
                params={"actor": actor, "count": len(files), "space": scope.workspace_name},
                objects=frozenset({key}),
                feed_key=key,
                context={"facts": {"files": [item.filename for item in files[:MAX_FILE_NAMES]]}, "recent_session_titles": titles},
            )
        )
    return candidates


async def _repeat_candidates(core_path: str, *, user: User, team_id: str | None, now: datetime) -> list[Candidate]:
    """Agents and Skills the person ran by hand at least three times over three weeks (FR19 type 5)."""
    uses = await records.repeated_uses(core_path, user_id=user.id, since=_iso(now - REPEAT_WINDOW))
    if not uses:
        return []
    uses.sort(key=lambda use: use.last_at, reverse=True)
    uses = uses[:MODEL_CANDIDATES_PER_TYPE]
    team_agents = [use.ref_id for use in uses if use.kind == "agent" and use.ref_id.startswith("osa_")]
    blocked = set(team_agents)
    if team_agents and team_id:
        decisions = await TeamSubagentAccessResolver(core_path).resolve_subset(
            team_id=team_id,
            actor_user_id=user.id,
            subagent_ids=team_agents,
        )
        blocked = {agent_id for agent_id in team_agents if not ((decision := decisions.get(agent_id)) and decision.resolution.can_consume)}
    titles = await records.session_titles(core_path, [use.latest_session_id for use in uses])
    tasks = await records.scheduled_task_summaries(core_path, user_id=user.id)
    candidates: list[Candidate] = []
    for use in uses:
        title = titles.get(use.latest_session_id)
        if use.ref_id in blocked or not title:
            continue
        key = repeat_key(use.kind, use.ref_id)
        candidates.append(
            Candidate(
                key=key,
                item_type="repeat_task",
                occurred_at=use.last_at,
                fact_code="repeat_task",
                params={"count": use.count, "title": title, "first": use.first_at, "last": use.last_at},
                objects=frozenset({f"{use.kind}:{use.ref_id}", *(f"session:{session_id}" for session_id in use.session_ids)}),
                dismiss_key=key,
                context={"facts": {"used": use.kind}, "earlier_requests": list(use.requests), "scheduled_tasks": tasks},
            )
        )
    return candidates


async def _output_candidates(core_path: str, *, user: User, scope: Any, now: datetime) -> list[Candidate]:
    """The newest delivered file of the person's recent conversations, not yet followed up (FR19 type 6).

    A new conversation cannot attach a file from another one, so the step names the file and the assistant
    finds it among the person's results.
    """
    outputs = await records.recent_outputs(core_path, user_id=user.id, workspace_ids=scope.query_workspace_ids, since=_iso(now - OUTPUT_WINDOW))
    candidates: list[Candidate] = []
    for output in outputs[:MODEL_CANDIDATES_PER_TYPE]:
        requests = await records.session_requests(core_path, user_id=user.id, session_id=output.session_id)
        candidates.append(
            Candidate(
                key=output_key(output.artifact_id),
                item_type="continue_output",
                occurred_at=output.created_at,
                fact_code="continue_output",
                params={"name": output.filename},
                objects=frozenset({f"session:{output.session_id}"}),
                refs=frozenset({f"session:{output.session_id}"}),
                context={"earlier_requests": requests},
            )
        )
    return candidates


def _item_dto(chosen: writer.ChosenItem, state: Any) -> TimelineItemDTO:
    candidate, text = chosen.candidate, chosen.text
    agent = candidate.agent
    if candidate.href:
        return TimelineItemDTO(
            key=candidate.key,
            type=candidate.item_type,
            occurred_at=candidate.occurred_at,
            fact=TimelineFactDTO.model_validate({"code": candidate.fact_code, "params": candidate.params}),
            action=TimelineActionDTO(kind="open", href=candidate.href, source="model" if text else "fixed"),
            feed_key=candidate.feed_key,
            state="clicked" if state is not None and state.clicked_at else None,
        )
    return TimelineItemDTO(
        key=candidate.key,
        type=candidate.item_type,
        occurred_at=candidate.occurred_at,
        fact=TimelineFactDTO.model_validate({"code": candidate.fact_code, "params": candidate.params}),
        action=TimelineActionDTO(
            attachments=[TimelineAttachmentDTO(**attachment) for attachment in candidate.attachments],
            agent=TimelineAgentDTO(id=agent[0], label=agent[1]) if agent else None,
            label=text.label if text else None,
            prompt=text.prompt if text else None,
            source="model" if text else "fixed",
        ),
        feed_key=candidate.feed_key,
        state="clicked" if state is not None and state.clicked_at else None,
    )


async def _track(request: Request, name: str, user: User, attrs: dict[str, object]) -> None:
    metrics_log = getattr(request.app.state, "metrics_log", None)
    if metrics_log is not None:
        await metrics_log.track(name, user_id=user.id, attrs=attrs)


def _write_lock(user_id: str, locale: str) -> asyncio.Lock:
    key = (user_id, locale)
    lock = _WRITE_LOCKS.get(key)
    if lock is None:
        lock = asyncio.Lock()
        _WRITE_LOCKS[key] = lock
    return lock


async def _choose(
    request: Request,
    store: HomeTimelineStore,
    ranked: list[Candidate],
    *,
    user: User,
    team_id: str | None,
    workspace_id: str,
    locale: str,
) -> tuple[writer.WriteOutcome, Literal["written", "fixed", "unavailable"]]:
    """Choose up to three items, with model text where it can be written (§4.3)."""
    if not ranked:
        return writer.WriteOutcome(items=[], written={}, calls=0, failures=0), "written"
    model_router = None
    try:
        model_router = await home_proposals._proposal_router(request, team_id=team_id)
    except Exception:
        logger.info("home_timeline.router_unavailable", exc_info=True)

    async def write(candidate: Candidate, payload: dict[str, Any], timeout: float) -> tuple[str, str | None, str | None, str | None]:
        return await writer.call_model(model_router, payload, timeout=timeout, needs_text=not candidate.opens)

    async with _write_lock(user.id, locale):
        cached = await store.texts(user.id, [candidate.key for candidate in ranked], locale)
        # Metered as the member's team usage; no credits are deducted (like session titles).
        with usage_context(team_id=team_id, user_id=user.id, workspace_id=workspace_id, reason="home_timeline"):
            outcome = await writer.choose_with_text(
                ranked,
                locale=locale,
                cached=cached,
                write=write if model_router is not None else None,
            )
        for key, text in outcome.written.items():
            try:
                await store.put_text(user.id, key, locale, text)
            except Exception:
                logger.warning("home_timeline.text_store_failed", exc_info=True)
    if model_router is None:
        return outcome, "fixed"
    return outcome, "unavailable" if outcome.failures else "written"


@router.get("/timeline", response_model=HomeTimelineResponseDTO)
async def get_home_timeline(
    workspace_id: str,
    request: Request,
    tz: str | None = None,
    locale: str = "en-US",
    user: User = Depends(_current_user),
    user_store: UserStore = Depends(home._user_store),
) -> HomeTimelineResponseDTO:
    _require_enabled()
    store = _store(request)
    scope = await home._resolve_scope(user, user_store, workspace_id)
    access_context = await build_access_context_from_request(
        request,
        user=user,
        workspace_id=scope.workspace_id,
        operation=SpaceOperation.READ_HISTORY,
    )
    now = datetime.now(UTC)
    core_path = store.db_path
    zone = _zone(user, tz)
    titles = await records.recent_session_titles(core_path, user_id=user.id, workspace_ids=scope.query_workspace_ids)
    candidates: list[Candidate] = []
    candidates.extend(await _scheduled_candidates(core_path, user, scope, now))
    candidates.extend(await _share_candidates(request, core_path, user_store, user=user, now=now, titles=titles))
    candidates.extend(
        await _upload_candidates(
            request,
            core_path,
            user_store,
            user=user,
            scope=scope,
            access_context=access_context,
            zone=zone,
            now=now,
            titles=titles,
        )
    )
    candidates.extend(await _repeat_candidates(core_path, user=user, team_id=access_context.team_id, now=now))
    candidates.extend(await _output_candidates(core_path, user=user, scope=scope, now=now))
    if access_context.team_id:
        candidates.extend(
            await _release_candidates(
                request,
                core_path,
                user_store,
                user=user,
                team_id=access_context.team_id,
                workspace_id=scope.workspace_id,
                now=now,
            )
        )
    states = await store.states(user.id, [candidate.key for candidate in candidates])
    ranked = rank_candidates(
        candidates,
        excluded_refs=await _excluded_refs(request, user, scope) if candidates else (),
        dismissed_keys=await store.dismissed_keys(user.id),
        states=states,
    )
    outcome, model = await _choose(
        request,
        store,
        ranked,
        user=user,
        team_id=access_context.team_id,
        workspace_id=scope.workspace_id,
        locale=normalize_locale(locale),
    )
    chosen = outcome.items
    first = await store.mark_shown(user.id, [(item.candidate.key, item.candidate.item_type) for item in chosen], now=now)
    for item in chosen:
        if item.candidate.key in first:
            source = "model" if item.text else "fixed"
            await _track(request, "home_timeline.shown", user, {"type": item.candidate.item_type, "source": source})
    return HomeTimelineResponseDTO(
        items=[_item_dto(item, states.get(item.candidate.key)) for item in chosen],
        more=await _feed_more(request, user, user_store, workspace_id, tz, chosen) if chosen else None,
        model=model,
        tz=zone,
    )


async def _feed_more(
    request: Request,
    user: User,
    user_store: UserStore,
    workspace_id: str,
    tz: str | None,
    chosen: list[writer.ChosenItem],
) -> TimelineMoreDTO | None:
    """The last line (FR8): nothing while 动态 is off, when it cannot be read, or when the timeline shows it all."""
    if not home_feed_enabled():
        return None
    from bowhead_gateway.routes import feed  # imported here: feed imports this module

    shown = frozenset(key for item in chosen for key in (item.candidate.key, item.candidate.feed_key) if key)
    try:
        count, named = await feed.week_more(request, user, user_store, workspace_id, tz, exclude=shown)
    except Exception:
        logger.info("home_timeline.more_unavailable", exc_info=True)
        return None
    if count == 0:
        return None
    return TimelineMoreDTO(count=count, named=[TimelineMoreNameDTO(key=key, label=label) for key, label in named])


@router.post("/timeline/actions", response_model=TimelineActionResponseDTO)
async def post_home_timeline_action(
    body: TimelineActionRequestDTO,
    request: Request,
    user: User = Depends(_current_user),
) -> TimelineActionResponseDTO:
    _require_enabled()
    store = _store(request)
    item_type: str | None = item_type_for_key(body.key)
    if item_type is None and body.origin == "feed" and body.action in {"click", "done"}:
        item_type = follow_kind_for_key(body.key)
    if item_type is None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "home_item_key_invalid", "message": "This suggestion key is not one Home builds."},
        )
    session_id = await _check_done(store, user, body) if body.action == "done" else None
    # Opening a shared page or report is the step itself, so its click also finishes it.
    action: Literal["click", "open", "done", "dismiss", "undo_dismiss"] = (
        "open" if body.action == "click" and item_type == "shared_to_you" else body.action
    )
    state = await store.record(
        user.id,
        body.key,
        item_type,
        action,
        # A repeated task is dismissed by its Agent or Skill, so a new month does not bring it back (FR17).
        dismiss_key=body.key if body.action == "dismiss" and item_type == "repeat_task" else None,
        session_id=session_id,
        turn_id=body.turn_id if body.action == "done" else None,
    )
    event = {"click": "clicked", "done": "sent", "dismiss": "dismissed", "undo_dismiss": "undone"}[body.action]
    await _track(request, f"{'home_feed' if body.origin == 'feed' else 'home_timeline'}.{event}", user, {"type": item_type})
    if state.done_at:
        result: Literal["clicked", "done", "dismissed", "shown"] = "done"
    elif state.dismissed_at:
        result = "dismissed"
    elif state.clicked_at:
        result = "clicked"
    else:
        result = "shown"
    return TimelineActionResponseDTO(key=body.key, state=result)


async def _check_done(store: HomeTimelineStore, user: User, body: TimelineActionRequestDTO) -> str:
    """``done`` names a message the reader sent after clicking the item; return its session."""
    mismatch = HTTPException(
        status.HTTP_409_CONFLICT,
        detail={"code": "home_item_turn_mismatch", "message": "This message was not sent from this suggestion."},
    )
    if not body.turn_id:
        raise mismatch
    state = (await store.states(user.id, [body.key])).get(body.key)
    sent = await records.human_send_turn(store.db_path, user_id=user.id, turn_id=body.turn_id)
    if state is None or not state.clicked_at or sent is None:
        raise mismatch
    session_id, created_at = sent
    if created_at < state.clicked_at or (body.session_id and body.session_id != session_id):
        raise mismatch
    return session_id
