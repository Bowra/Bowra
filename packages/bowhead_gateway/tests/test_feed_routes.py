"""动态 routes: the switch, filters, paging, links to one card, each kind's reader checks and the rail (tech design §5)."""

from __future__ import annotations

from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any, cast

import pytest
from bowhead_core.home_feed import records, sources
from bowhead_core.home_feed.feed import FeedAction, FeedEvent, decode_cursor
from bowhead_core.home_feed.store import StoredText, TimelineItemState
from bowhead_gateway.routes import feed, home, home_timeline
from fastapi import HTTPException, Request, Response

USER = SimpleNamespace(id="u1", team_id="team_1", timezone="Asia/Shanghai")


class FakeStore:
    db_path = "/unused/bowhead.db"

    def __init__(self) -> None:
        self.text_rows: dict[str, StoredText] = {}
        self.state_rows: dict[str, TimelineItemState] = {}

    async def texts(self, user_id: str, keys: Any, locale: str) -> dict[str, StoredText]:
        return {key: self.text_rows[key] for key in keys if key in self.text_rows}

    async def states(self, user_id: str, keys: Any) -> dict[str, TimelineItemState]:
        return {key: self.state_rows[key] for key in keys if key in self.state_rows}


class FakeUsers:
    async def get_users_by_ids(self, user_ids: list[str]) -> dict[str, str]:
        return {key: value for key, value in {"u2": "Wang Min", "u3": "Li Lei"}.items() if key in user_ids}


def _event(key: str, kind: str, at: str, *, actor: str | None = "u2", action: FeedAction | None = None, **extra: Any) -> FeedEvent:
    return FeedEvent(
        key=key,
        kind=kind,  # type: ignore[arg-type]
        occurred_at=at,
        actor_user_id=actor,
        object_kind=extra.pop("object_kind", "space"),
        object_id=extra.pop("object_id", "ws_1"),
        label=extra.pop("label", "Operations"),
        why=extra.pop("why", "in_space"),
        action=action,
        **extra,
    )


@pytest.fixture
def wired(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    monkeypatch.setenv("FEATURE_HOME_FEED", "1")
    # New chats can take a Team Agent (FEATURE_AGENT_START_USE_V1); one test turns it off.
    monkeypatch.setattr(feed, "agent_start_use_ready", lambda _request: True)
    store = FakeStore()
    scope = home._WorkspaceScope("ws_1", "Operations", ("ws_1",))

    async def resolve_scope(*_args: object) -> home._WorkspaceScope:
        return scope

    async def access_context(*_args: object, **_kwargs: object) -> Any:
        return SimpleNamespace(team_id="team_1")

    monkeypatch.setattr(home, "_resolve_scope", resolve_scope)
    monkeypatch.setattr(feed, "build_access_context_from_request", access_context)
    state = SimpleNamespace(home_timeline_store=store, kb_files_store=object(), access_control_store=None)
    request = cast("Request", SimpleNamespace(app=SimpleNamespace(state=state)))
    return {"store": store, "request": request}


async def _get(wired: dict[str, Any], **params: Any) -> feed.FeedResponseDTO:
    values: dict[str, Any] = {"filter": "all", "before": None, "until": None, "tz": None, "locale": "en-US", "limit": 20, **params}
    return await feed.get_feed(
        workspace_id="ws_1",
        request=wired["request"],
        response=Response(),
        user=USER,
        user_store=FakeUsers(),
        **values,
    )


def _adapters(monkeypatch: pytest.MonkeyPatch, found: dict[str, list[FeedEvent] | Exception]) -> list[str]:
    called: list[str] = []
    for kind in feed.ADAPTERS:

        async def adapter(_reader: Any, _since: str, before: str | None, _want: int, *, kind: str = kind) -> list[FeedEvent]:
            called.append(kind)
            result = found.get(kind, [])
            if isinstance(result, Exception):
                raise result
            return [event for event in result if before is None or event.occurred_at <= before]

        monkeypatch.setitem(feed.ADAPTERS, kind, adapter)
    return called


async def test_the_switch_off_hides_every_route(wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("FEATURE_HOME_FEED", "0")
    with pytest.raises(HTTPException) as caught:
        await _get(wired)
    assert caught.value.status_code == 404
    assert caught.value.detail["code"] == "home_feed_disabled"
    with pytest.raises(HTTPException):
        await feed.get_feed_rail(workspace_id="ws_1", request=wired["request"], response=Response(), user=USER, user_store=FakeUsers())


async def test_an_unknown_filter_or_cursor_is_refused_with_its_code(wired: dict[str, Any]) -> None:
    with pytest.raises(HTTPException) as caught:
        await _get(wired, filter="everything")
    assert (caught.value.status_code, caught.value.detail["code"]) == (422, "feed_filter_invalid")
    with pytest.raises(HTTPException) as caught:
        await _get(wired, before="garbage")
    assert (caught.value.status_code, caught.value.detail["code"]) == (400, "feed_cursor_invalid")


async def test_a_chip_reads_only_its_kinds_and_pages_follow_the_cursor(wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    called = _adapters(
        monkeypatch,
        {
            "space_files": [
                _event("upload:ws_1:u2:2026-12-12", "space_files", "2026-12-12T08:00:00+00:00", count=12, names=("a.pdf", "b.pdf")),
                _event("upload:ws_1:u3:2026-12-10", "space_files", "2026-12-10T08:00:00+00:00"),
            ],
            "kb_shared_to_space": [_event("kbshare:kb_1:ws_1", "kb_shared_to_space", "2026-12-11T08:00:00+00:00", why="shared_to_space")],
            "member_joined": [_event("joined:ws_1:u3:x", "member_joined", "2026-12-12T09:00:00+00:00")],
        },
    )
    first = await _get(wired, filter="files", limit=2)
    assert sorted(called) == ["kb_shared_to_space", "space_files"]
    assert [card.key for card in first.cards] == ["upload:ws_1:u2:2026-12-12", "kbshare:kb_1:ws_1"]
    assert first.cards[0].count == 12
    assert first.cards[0].object.names == ["a.pdf", "b.pdf"]
    assert first.cards[0].actor is not None and first.cards[0].actor.name == "Wang Min"
    assert first.cards[0].why.params == {"space": "Operations"}
    assert first.has_more and first.next_before
    assert decode_cursor(first.next_before) == ("2026-12-11T08:00:00+00:00", "kbshare:kb_1:ws_1")
    second = await _get(wired, filter="files", limit=2, before=first.next_before)
    assert [card.key for card in second.cards] == ["upload:ws_1:u3:2026-12-10"]
    assert not second.has_more and second.next_before is None
    assert first.tz == "Asia/Shanghai"


async def test_a_failing_kind_is_named_and_the_rest_still_show(wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    _adapters(
        monkeypatch,
        {
            "member_joined": [_event("joined:ws_1:u3:x", "member_joined", "2026-12-12T09:00:00+00:00")],
            "team_tool": RuntimeError("tool table unreadable"),
        },
    )
    shown = await _get(wired)
    assert [card.key for card in shown.cards] == ["joined:ws_1:u3:x"]
    assert shown.partial == ["team_tool"]


async def test_cards_reuse_the_timelines_text_and_show_a_follow_up(wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    store: FakeStore = wired["store"]
    store.text_rows["run:r1"] = StoredText("d", "written", "Ask why sales rose", "Why did sales rise?", "qwen", "2026-12-12T08:00:00+00:00")
    store.text_rows["share:artifact:art_1:n1"] = StoredText("d", "written", "Read it", "Read it", "qwen", "2026-12-12T08:00:00+00:00")
    store.state_rows["run:r1"] = TimelineItemState("run:r1", "scheduled_result", None, "t", "t", "s_follow", "t_follow", None, None)
    _adapters(
        monkeypatch,
        {
            "scheduled_run": [
                _event("run:r1", "scheduled_run", "2026-12-12T08:00:00+00:00", actor=None, why="your_task", action=FeedAction("prefill"))
            ],
            "shared_to_you": [
                _event(
                    "share:artifact:art_1:n1",
                    "shared_to_you",
                    "2026-12-11T08:00:00+00:00",
                    actor="u_gone",
                    why="shared_with_you",
                    action=FeedAction("open", href="/files/view/?file=art_1"),
                )
            ],
        },
    )
    run, share = (await _get(wired, filter="mine")).cards
    assert run.action is not None
    assert (run.action.source, run.action.label, run.action.prompt) == ("model", "Ask why sales rose", "Why did sales rise?")
    assert run.followed is not None and run.followed.session_id == "s_follow"
    assert run.actor is None
    # An opening card keeps its fixed label; an actor without a name is left out rather than shown as an id.
    assert share.action is not None and (share.action.source, share.action.href) == ("fixed", "/files/view/?file=art_1")
    assert share.actor is None and share.followed is None


async def test_a_link_loads_through_its_card_or_says_why_it_is_gone(wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    now = datetime.now(UTC)
    recent = now.replace(microsecond=0).isoformat()
    _adapters(
        monkeypatch,
        {
            "member_joined": [
                _event("joined:ws_1:u2:a", "member_joined", recent),
                _event("joined:ws_1:u3:b", "member_joined", "2026-01-01T08:00:00+00:00"),
            ],
        },
    )
    shown = await _get(wired, until="joined:ws_1:u2:a")
    assert shown.target is not None and shown.target.status == "visible"
    assert [card.key for card in shown.cards] == ["joined:ws_1:u2:a"]
    assert shown.has_more

    async def deleted(_core: str, *, kind: str, resource_id: str) -> bool:
        return resource_id == "art_gone"

    async def member(_core: str, *, workspace_id: str, user_id: str) -> bool:
        return False

    async def name(_core: str, *, workspace_id: str) -> str:
        return "Finance"

    monkeypatch.setattr(sources, "shared_resource_deleted", deleted)
    monkeypatch.setattr(sources, "is_active_member", member)
    monkeypatch.setattr(sources, "workspace_name", name)
    reasons = {}
    for key in ("share:artifact:art_gone:n1", "share:report:s_live:n2", "upload:ws_9:u2:2026-12-10", "upload:ws_1:u2:2026-12-10", "run:r9"):
        target = (await _get(wired, until=key)).target
        assert target is not None and target.status == "unavailable"
        reasons[key] = (target.reason, target.space)
    assert reasons == {
        "share:artifact:art_gone:n1": ("file_deleted", None),
        "share:report:s_live:n2": ("share_revoked", None),
        "upload:ws_9:u2:2026-12-10": ("left_space", "Finance"),
        "upload:ws_1:u2:2026-12-10": ("file_deleted", None),
        "run:r9": ("not_found", None),
    }


def _reader(wired: dict[str, Any], zone: str = "Asia/Shanghai") -> Any:
    return feed._Reader(
        request=wired["request"],
        user=cast("Any", USER),
        user_store=cast("Any", FakeUsers()),
        core_path="/unused/bowhead.db",
        scope=home._WorkspaceScope("ws_1", "Operations", ("ws_1",)),
        access_context=SimpleNamespace(team_id="team_1"),
        zone=zone,
        now=datetime(2026, 12, 12, 10, tzinfo=UTC),
    )


async def test_a_new_version_of_a_used_agent_is_about_you_and_other_releases_are_new_capabilities(
    wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    releases = [
        sources.TeamRelease("osa_used", "Contracts", 2, "u2", "2026-12-11T08:00:00+00:00"),
        sources.TeamRelease("osa_new", "Pricing", 1, "u2", "2026-12-10T08:00:00+00:00"),
        sources.TeamRelease("osa_mine", "Mine", 1, "u1", "2026-12-10T08:00:00+00:00"),
        sources.TeamRelease("osa_hidden", "Hidden", 1, "u2", "2026-12-10T08:00:00+00:00"),
    ]

    async def team_releases(*_args: object, **_kwargs: object) -> list[sources.TeamRelease]:
        return releases

    async def uses(*_args: object, **_kwargs: object) -> dict[str, tuple[int, str]]:
        return {"osa_used": (4, "2026-12-01T08:00:00+00:00")}

    async def usable(_reader: Any, agent_ids: set[str]) -> set[str]:
        return agent_ids - {"osa_hidden"}

    async def no_skills(*_args: object, **_kwargs: object) -> list[sources.TeamSkillEvent]:
        return []

    monkeypatch.setattr(sources, "team_releases", team_releases)
    monkeypatch.setattr(records, "agent_use_counts", uses)
    monkeypatch.setattr(feed, "_usable_agents", usable)
    monkeypatch.setattr(sources, "team_skill_approvals", no_skills)
    reader = _reader(wired)
    mine = await feed._new_versions(reader, "2026-11-12T00:00:00+00:00", None, 21)
    assert [(event.key, event.params["count"]) for event in mine] == [("release:osa_used:2", 4)]
    assert mine[0].action == FeedAction("agent", agent_id="osa_used", agent_label="Contracts")
    team = await feed._agents_and_skills(reader, "2026-11-12T00:00:00+00:00", None, 21)
    assert [event.key for event in team] == ["agent:osa_new:1"]

    # Where new chats cannot take a Team Agent, both cards stay as facts with no step that would dead-end.
    monkeypatch.setattr(feed, "agent_start_use_ready", lambda _request: False)
    mine = await feed._new_versions(reader, "2026-11-12T00:00:00+00:00", None, 21)
    team = await feed._agents_and_skills(reader, "2026-11-12T00:00:00+00:00", None, 21)
    assert [(event.key, event.action) for event in [*mine, *team]] == [("release:osa_used:2", None), ("agent:osa_new:1", None)]


async def test_space_files_group_by_uploader_and_local_day_and_keep_only_readable_files(
    wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    uploads = [
        # 01:30 in Shanghai on the 12th, but the 11th in UTC.
        records.SpaceUpload("f_1", "art_1", "late.pdf", "u2", "2026-12-11T17:30:00+00:00"),
        records.SpaceUpload("f_2", "art_2", "morning.pdf", "u2", "2026-12-12T01:00:00+00:00"),
        records.SpaceUpload("f_3", "art_3", "earlier.pdf", "u2", "2026-12-11T03:00:00+00:00"),
        records.SpaceUpload("f_secret", "art_4", "secret.pdf", "u2", "2026-12-12T02:00:00+00:00"),
    ]

    async def space_uploads(*_args: object, **_kwargs: object) -> list[records.SpaceUpload]:
        return uploads

    async def readable(*_args: object, **_kwargs: object) -> list[str]:
        return ["f_1", "f_2", "f_3"]

    monkeypatch.setattr(records, "space_uploads", space_uploads)
    monkeypatch.setattr(feed, "readable_kb_file_ids", readable)
    events = await feed._space_files(_reader(wired), "2026-11-12T00:00:00+00:00", None, 21)
    assert sorted((event.key, event.count, event.names, event.occurred_at) for event in events) == [
        ("upload:ws_1:u2:2026-12-11", 1, ("earlier.pdf",), "2026-12-11T03:00:00+00:00"),
        ("upload:ws_1:u2:2026-12-12", 2, ("late.pdf", "morning.pdf"), "2026-12-12T01:00:00+00:00"),
    ]
    older = await feed._space_files(_reader(wired), "2026-11-12T00:00:00+00:00", "2026-12-11T12:00:00+00:00", 21)
    assert [event.key for event in older] == ["upload:ws_1:u2:2026-12-11"]


async def test_a_share_the_reader_can_no_longer_open_is_left_out(wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    shares = [
        records.SharedItem("n_1", "artifact", "art_live", "Plan", "u2", "2026-12-11T08:00:00+00:00"),
        records.SharedItem("n_2", "artifact", "art_revoked", "Old", "u2", "2026-12-10T08:00:00+00:00"),
        records.SharedItem("n_3", "report", "s_report", "Review", "u3", "2026-12-09T08:00:00+00:00"),
    ]

    async def shared(*_args: object, **_kwargs: object) -> list[records.SharedItem]:
        return shares

    async def label(_request: Any, _user: Any, item: records.SharedItem) -> str | None:
        return None if item.resource_id == "art_revoked" else f"{item.label} now"

    monkeypatch.setattr(records, "shared_to_you", shared)
    monkeypatch.setattr(home_timeline, "_share_label", label)
    events = await feed._shares(_reader(wired), "2026-11-12T00:00:00+00:00", None, 21)
    assert [(event.key, event.label, event.action.href if event.action else None) for event in events] == [
        ("share:artifact:art_live:n_1", "Plan now", "/files/view/?file=art_live"),
        ("share:report:s_report:n_3", "Review now", "/s/s_report/?report=1"),
    ]


async def test_the_rail_counts_this_week_and_shows_only_what_the_reader_may_see(wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    _adapters(
        monkeypatch,
        {
            "space_files": [_event("upload:a", "space_files", "2026-12-12T08:00:00+00:00")],
            "member_joined": [
                _event("joined:a", "member_joined", "2026-12-12T08:00:00+00:00"),
                _event("joined:b", "member_joined", "2026-12-11T08:00:00+00:00"),
            ],
        },
    )
    feed._RANKINGS.clear()
    collections = [{"state": "insufficient_sample", "rows": []}]

    async def rankings(*_args: object, **_kwargs: object) -> dict[str, Any]:
        return collections[0]

    async def no_agents(*_args: object, **_kwargs: object) -> None:
        return None

    from bowhead_gateway.routes import agents as agents_routes

    monkeypatch.setattr(agents_routes, "rankings", rankings)
    monkeypatch.setattr(sources, "author_activity", no_agents)
    rail = await feed.get_feed_rail(workspace_id="ws_1", request=wired["request"], response=Response(), user=USER, user_store=FakeUsers())
    assert rail.space == "Operations"
    assert [(row.filter, row.count) for row in rail.week] == [("mine", 0), ("capabilities", 0), ("files", 1), ("people", 2)]
    # Below the ranking's privacy floor the team list stays empty; with no Agent of their own there is no author block.
    assert rail.team_popular == [] and rail.yours is None

    feed._RANKINGS.clear()
    item = {"agent_id": "osa_1", "display_name": "Contracts"}
    collections[0] = {"state": "ready", "rows": [{"item": item, "active_members_28d": 7}]}

    async def owner(*_args: object, **_kwargs: object) -> sources.AuthorActivity:
        return sources.AuthorActivity(agents=1, uses=5, eval_runs=2, coach_proposals=1)

    monkeypatch.setattr(sources, "author_activity", owner)
    rail = await feed.get_feed_rail(workspace_id="ws_1", request=wired["request"], response=Response(), user=USER, user_store=FakeUsers())
    assert [(row.agent_id, row.name, row.people) for row in rail.team_popular] == [("osa_1", "Contracts", 7)]
    assert rail.yours == feed.FeedRailAuthorDTO(agents=1, uses=5, eval_runs=2, coach_proposals=1)
    feed._RANKINGS.clear()


async def test_a_team_skill_shows_only_when_its_grants_let_the_reader_use_it(wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    async def no_releases(*_args: object, **_kwargs: object) -> list[sources.TeamRelease]:
        return []

    async def skills(*_args: object, **_kwargs: object) -> list[sources.TeamSkillEvent]:
        return [
            sources.TeamSkillEvent("tsk_open", "brief", "Weekly brief", "u2", "2026-12-11T08:00:00+00:00"),
            sources.TeamSkillEvent("tsk_denied", "payroll", "Payroll", "u2", "2026-12-10T08:00:00+00:00"),
        ]

    async def visible(_ctx: Any, name: str, **_kwargs: Any) -> bool:
        return name != "payroll"

    monkeypatch.setattr(sources, "team_releases", no_releases)
    monkeypatch.setattr(sources, "team_skill_approvals", skills)
    monkeypatch.setattr(feed, "skill_visible_by_grants", visible)
    monkeypatch.setattr(feed, "access_context_to_dict", lambda ctx: {"team_id": ctx.team_id})
    events = await feed._agents_and_skills(_reader(wired), "2026-11-12T00:00:00+00:00", None, 21)
    assert [(event.key, event.label, event.action.href if event.action else None) for event in events] == [
        ("skill:tsk_open:2026-12-11T08:00:00+00:00", "Weekly brief", "/skills/?skill=tsk_open")
    ]


async def test_the_home_timeline_last_line_counts_the_other_cards_of_the_week(wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    _adapters(
        monkeypatch,
        {
            "scheduled_run": [_event("run:sjr_1", "scheduled_run", "2026-12-12T10:00:00+00:00", actor=None, label="Weekly sales")],
            "member_joined": [_event("joined:ws_1:u3:x", "member_joined", "2026-12-12T09:00:00+00:00", actor="u3")],
            "space_files": [_event("upload:ws_1:u2:2026-12-12", "space_files", "2026-12-12T08:00:00+00:00", count=3, names=("plan.xlsx", "b.pdf"))],
            "kb_shared_to_space": [_event("kbshare:kb_1:ws_1", "kb_shared_to_space", "2026-12-11T08:00:00+00:00", label="Contracts")],
            "team_tool": RuntimeError("tool registry down"),
        },
    )
    count, named = await feed.week_more(wired["request"], USER, FakeUsers(), "ws_1", None, exclude=frozenset({"run:sjr_1"}))
    # The timeline shows the scheduled result; a kind that fails is left out; the newest two are named.
    assert count == 3
    assert named == [("joined:ws_1:u3:x", "Li Lei"), ("upload:ws_1:u2:2026-12-12", "plan.xlsx")]
