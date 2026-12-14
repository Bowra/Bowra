"""Home timeline routes: the switch, what the reader sees, and which actions are accepted (tech design §4, §9.4)."""

from __future__ import annotations

import json
from dataclasses import replace
from types import SimpleNamespace
from typing import Any, cast

import pytest
from bowhead_core.home_feed import records
from bowhead_core.home_feed.store import StoredText, TimelineItemState
from bowhead_gateway.routes import home, home_proposals, home_timeline
from bowhead_router.usage import current_usage_context
from fastapi import HTTPException, Request
from pydantic import ValidationError

USER = SimpleNamespace(id="u1", team_id="team_1", timezone="Asia/Shanghai")


class FakeStore:
    db_path = "/unused/bowhead.db"

    def __init__(self) -> None:
        self.rows: dict[str, TimelineItemState] = {}
        self.dismissed: set[str] = set()
        self.shown: list[str] = []
        self.texts_by_key: dict[tuple[str, str], StoredText] = {}

    async def texts(self, user_id: str, keys: Any, locale: str) -> dict[str, StoredText]:
        return {key: self.texts_by_key[(key, locale)] for key in keys if (key, locale) in self.texts_by_key}

    async def put_text(self, user_id: str, item_key: str, locale: str, text: StoredText) -> None:
        self.texts_by_key[(item_key, locale)] = text

    async def states(self, user_id: str, keys: Any) -> dict[str, TimelineItemState]:
        return {key: self.rows[key] for key in keys if key in self.rows}

    async def dismissed_keys(self, user_id: str) -> frozenset[str]:
        return frozenset(self.dismissed)

    async def mark_shown(self, user_id: str, items: Any, *, now: Any = None) -> list[str]:
        first = [key for key, _type in items if key not in self.shown]
        self.shown.extend(first)
        return first

    async def record(self, user_id: str, key: str, item_type: str, action: str, **kwargs: Any) -> TimelineItemState:
        state = self.rows.get(key) or TimelineItemState(key, item_type, None, None, None, None, None, None, None)
        if action == "click":
            state = replace(state, clicked_at="2026-12-12T08:00:00+00:00")
        elif action == "open":
            state = replace(state, clicked_at="2026-12-12T08:00:00+00:00", done_at="2026-12-12T08:00:00+00:00")
        elif action == "done":
            state = replace(state, done_at="2026-12-12T08:05:00+00:00", done_session_id=kwargs["session_id"], done_turn_id=kwargs["turn_id"])
        elif action == "dismiss":
            state = replace(state, dismissed_at="2026-12-12T08:05:00+00:00", dismiss_key=kwargs["dismiss_key"])
        self.rows[key] = state
        return state


class FakeArtifacts:
    async def get_ready_uploads_for_chat(self, ids: list[str], *, user_id: str, workspace_id: str) -> dict[str, Any]:
        readable = {"art_kept": SimpleNamespace(id="art_kept", filename="contract.pdf", size=10, mime="application/pdf")}
        return {key: readable[key] for key in ids if key in readable}


class FakeMetrics:
    def __init__(self) -> None:
        self.events: list[tuple[str, dict[str, object]]] = []

    async def track(self, name: str, *, user_id: str | None = None, attrs: dict[str, object] | None = None) -> None:
        self.events.append((name, dict(attrs or {})))


class FakeRouter:
    def __init__(self, replies: dict[str, Any]) -> None:
        self.replies = replies
        self.inputs: list[dict[str, Any]] = []
        self.reasons: list[str | None] = []

    async def invoke(self, role: str, request: Any) -> Any:
        payload = json.loads(request.messages[0].content)
        self.inputs.append(payload)
        self.reasons.append(current_usage_context().reason)
        reply = self.replies[payload["type"]]
        if isinstance(reply, BaseException):
            raise reply
        return SimpleNamespace(content=reply, tool_calls=[], provider="qwen", model="qwen3.6-flash")


class FakeUsers:
    async def get_users_by_ids(self, user_ids: list[str]) -> dict[str, str]:
        return {"u_publisher": "Wang Min"}


def _request(store: FakeStore, metrics: FakeMetrics) -> Request:
    state = SimpleNamespace(home_timeline_store=store, artifact_store=FakeArtifacts(), metrics_log=metrics, kb_files_store=object())
    return cast("Request", SimpleNamespace(app=SimpleNamespace(state=state)))


@pytest.fixture
def wired(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    monkeypatch.setenv("FEATURE_HOME_TIMELINE", "1")
    # New chats can take a Team Agent (FEATURE_AGENT_START_USE_V1); one test turns it off.
    monkeypatch.setattr(home_timeline, "agent_start_use_ready", lambda _request: True)
    scope = home._WorkspaceScope("ws_1", "Operations", ("ws_1",))
    consumable = {"osa_contract": True, "osa_revoked": False}
    active: list[Any] = []
    model: dict[str, Any] = {"router": None}

    async def resolve_scope(*_args: object) -> home._WorkspaceScope:
        return scope

    async def access_context(*_args: object, **_kwargs: object) -> Any:
        return SimpleNamespace(team_id="team_1")

    async def no_attention(*_args: object) -> tuple[list[Any], int]:
        return [], 0

    async def no_sessions(*_args: object) -> list[Any]:
        return []

    async def routines(*_args: object) -> list[Any]:
        return active

    async def scheduled(*_args: object, **_kwargs: object) -> list[records.ScheduledResult]:
        return [
            records.ScheduledResult("sjr_1", "job_1", "Weekly sales", "t_run", "s_run", "2026-12-11T08:00:00+00:00", "**Sales** rose 4%."),
            records.ScheduledResult("sjr_2", "job_2", "Daily stock", "t_run2", "s_run2", "2026-12-12T07:00:00+00:00", "Stock is fine."),
        ]

    async def versions(*_args: object, **_kwargs: object) -> list[records.AgentRelease]:
        return [
            records.AgentRelease(
                "osa_contract", "Contract check", "arl_1", 2, "2026-12-10T08:00:00+00:00", "u_publisher", "", 3, "2026-11-26T08:00:00+00:00", "t_last"
            ),
            records.AgentRelease(
                "osa_revoked", "Old agent", "arl_2", 3, "2026-12-11T08:00:00+00:00", "u_publisher", "", 1, "2026-11-26T08:00:00+00:00", None
            ),
        ]

    async def refs(*_args: object, **_kwargs: object) -> list[dict[str, Any]]:
        return [
            {"fileId": "art_deleted", "filename": "gone.pdf", "size": 1, "mime": "application/pdf"},
            {"fileId": "art_kept", "filename": "contract.pdf", "size": 10, "mime": "application/pdf"},
        ]

    async def agent_requests(*_args: object, **_kwargs: object) -> list[str]:
        return ["Check the attached contract for renewal terms"]

    async def proposal_router(*_args: object, **_kwargs: object) -> Any:
        return model["router"]

    class Resolver:
        def __init__(self, _path: str) -> None:
            pass

        async def resolve_subset(self, *, subagent_ids: Any, **_kwargs: object) -> dict[str, Any]:
            return {key: SimpleNamespace(resolution=SimpleNamespace(can_consume=consumable[key])) for key in subagent_ids}

    monkeypatch.setattr(home, "_resolve_scope", resolve_scope)
    monkeypatch.setattr(home, "_collect_attention", no_attention)
    monkeypatch.setattr(home, "_sessions_for_scope", no_sessions)
    monkeypatch.setattr(home, "_collect_active_routines", routines)
    monkeypatch.setattr(home_timeline, "build_access_context_from_request", access_context)
    monkeypatch.setattr(home_timeline, "TeamSubagentAccessResolver", Resolver)
    monkeypatch.setattr(records, "scheduled_results", scheduled)
    monkeypatch.setattr(records, "agent_new_versions", versions)
    monkeypatch.setattr(records, "turn_attachment_refs", refs)
    monkeypatch.setattr(records, "agent_requests", agent_requests)
    monkeypatch.setattr(home_proposals, "_proposal_router", proposal_router)

    async def none(*_args: object, **_kwargs: object) -> list[Any]:
        return []

    for name in ("shared_to_you", "space_uploads", "repeated_uses", "recent_outputs", "scheduled_task_summaries", "session_requests"):
        monkeypatch.setattr(records, name, none)

    async def titles(*_args: object, **_kwargs: object) -> list[str]:
        return ["Q4 member repurchase"]

    async def session_titles(*_args: object, **_kwargs: object) -> dict[str, str]:
        return {"s_rep3": "Refresh the QBR deck"}

    monkeypatch.setattr(records, "recent_session_titles", titles)
    monkeypatch.setattr(records, "session_titles", session_titles)
    return {"active": active, "store": FakeStore(), "metrics": FakeMetrics(), "model": model}


async def _timeline(wired: dict[str, Any], tz: str | None = None, locale: str = "en-US") -> home_timeline.HomeTimelineResponseDTO:
    request = _request(wired["store"], wired["metrics"])
    return await home_timeline.get_home_timeline("ws_1", request, tz=tz, locale=locale, user=cast("Any", USER), user_store=cast("Any", FakeUsers()))


async def test_switch_off_hides_both_routes(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("FEATURE_HOME_TIMELINE", raising=False)
    request = _request(FakeStore(), FakeMetrics())
    with pytest.raises(HTTPException) as read:
        await home_timeline.get_home_timeline("ws_1", request, user=cast("Any", USER), user_store=cast("Any", FakeUsers()))
    body = home_timeline.TimelineActionRequestDTO(key="run:sjr_1", action="click")
    with pytest.raises(HTTPException) as act:
        await home_timeline.post_home_timeline_action(body, request, cast("Any", USER))
    for raised in (read.value, act.value):
        assert raised.status_code == 404
        assert raised.detail["code"] == "home_timeline_disabled"


async def test_timeline_shows_one_item_per_type_with_fixed_labels(wired: dict[str, Any]) -> None:
    result = await _timeline(wired)
    assert result.model == "fixed"
    assert result.tz == "Asia/Shanghai"
    assert [item.key for item in result.items] == ["run:sjr_2", "release:osa_contract:2"]
    scheduled, release = result.items
    assert scheduled.fact.params == {"job": "Daily stock", "summary": "Stock is fine."}
    assert scheduled.action.source == "fixed" and scheduled.action.label is None and scheduled.action.prompt is None
    # The Agent the reader can no longer use is left out; only a file they can still attach comes along.
    assert release.fact.params == {
        "agent": "Contract check",
        "sequence": 2,
        "count": 3,
        "date": "2026-11-26T08:00:00+00:00",
        "publisher": "Wang Min",
    }
    assert release.action.agent is not None and release.action.agent.id == "osa_contract"
    assert [attachment.fileId for attachment in release.action.attachments] == ["art_kept"]
    assert wired["metrics"].events == [
        ("home_timeline.shown", {"type": "scheduled_result", "source": "fixed"}),
        ("home_timeline.shown", {"type": "agent_new_version", "source": "fixed"}),
    ]
    await _timeline(wired)
    assert len(wired["metrics"].events) == 2


async def test_a_new_version_is_not_offered_where_new_chats_cannot_take_a_team_agent(wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    # Its only step hands the Agent to the chat; without FEATURE_AGENT_START_USE_V1 the composer refuses it.
    monkeypatch.setattr(home_timeline, "agent_start_use_ready", lambda _request: False)
    assert [item.key for item in (await _timeline(wired)).items] == ["run:sjr_2"]


def _reply(label: str, prompt: str, decline: bool = False) -> str:
    return json.dumps({"label": label, "prompt": prompt, "decline": decline})


async def test_model_text_replaces_fixed_labels_and_is_written_once(wired: dict[str, Any]) -> None:
    router = FakeRouter(
        {
            "scheduled_result": _reply("问问库存为什么稳定", "库存为什么稳定？和上周比呢？"),
            "agent_new_version": _reply("用新版再查一次", "用新版重新检查这份合同的续约条款。"),
        }
    )
    wired["model"]["router"] = router
    result = await _timeline(wired, locale="zh-CN")
    assert result.model == "written"
    assert [(item.key, item.action.source, item.action.label) for item in result.items] == [
        ("run:sjr_2", "model", "问问库存为什么稳定"),
        ("release:osa_contract:2", "model", "用新版再查一次"),
    ]
    release = result.items[1]
    # The Agent and the file still come from the records, not from the model.
    assert release.action.agent is not None and release.action.agent.id == "osa_contract"
    assert [attachment.fileId for attachment in release.action.attachments] == ["art_kept"]
    by_type = {payload["type"]: payload for payload in router.inputs}
    assert by_type["agent_new_version"]["earlier_requests"] == ["Check the attached contract for renewal terms"]
    assert by_type["scheduled_result"]["locale"] == "zh-CN"
    assert router.reasons == ["home_timeline", "home_timeline"]
    assert {attrs["source"] for _name, attrs in wired["metrics"].events} == {"model"}

    # The next visit reuses the stored text; another locale is written separately.
    again = await _timeline(wired, locale="zh-CN")
    assert len(router.inputs) == 2
    assert [item.action.label for item in again.items] == ["问问库存为什么稳定", "用新版再查一次"]
    await _timeline(wired, locale="en-US")
    assert len(router.inputs) == 4


async def test_a_declined_or_failed_item_keeps_its_fixed_label_or_steps_aside(wired: dict[str, Any]) -> None:
    wired["model"]["router"] = FakeRouter({"scheduled_result": _reply("", "", decline=True), "agent_new_version": TimeoutError()})
    result = await _timeline(wired)
    assert result.model == "unavailable"
    # The declined run gives way to the other run, which the model also declines; the failed Agent item keeps
    # its fixed label.
    assert [(item.key, item.action.source) for item in result.items] == [("release:osa_contract:2", "fixed")]


async def test_running_work_and_dismissed_items_are_not_suggested(wired: dict[str, Any]) -> None:
    wired["active"].append(
        home.HomeActiveItemDTO(
            id="routine:r",
            engine="routine",
            nativeStatus="running",
            title="Daily stock",
            actionUrl="/x",
            metadata={"jobId": "job_2"},
        )
    )
    wired["store"].dismissed.add("release:osa_contract:2")
    result = await _timeline(wired, tz="Europe/Berlin")
    # The other run of the same type takes the place of the one already running.
    assert [item.key for item in result.items] == ["run:sjr_1"]
    assert result.items[0].fact.params["summary"] == "Sales rose 4%."


async def test_done_needs_a_message_the_reader_sent_after_clicking(wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    sends = {"t_mine": ("s_new", "2026-12-12T08:01:00+00:00"), "t_early": ("s_old", "2026-12-12T07:59:00+00:00")}

    async def human_send(_path: str, *, user_id: str, turn_id: str) -> tuple[str, str] | None:
        return sends.get(turn_id)

    monkeypatch.setattr(records, "human_send_turn", human_send)
    request = _request(wired["store"], wired["metrics"])

    async def act(**fields: Any) -> home_timeline.TimelineActionResponseDTO:
        body = home_timeline.TimelineActionRequestDTO(key="run:sjr_1", **fields)
        return await home_timeline.post_home_timeline_action(body, request, cast("Any", USER))

    # Before the click, and afterwards for another person's Turn or an earlier one, nothing changes.
    with pytest.raises(HTTPException) as refused:
        await act(action="done", turn_id="t_mine")
    assert refused.value.status_code == 409
    assert refused.value.detail["code"] == "home_item_turn_mismatch"
    assert (await act(action="click")).state == "clicked"
    for fields in (
        {"action": "done", "turn_id": "t_theirs"},
        {"action": "done", "turn_id": "t_early"},
        {"action": "done", "turn_id": "t_mine", "session_id": "s_other"},
        {"action": "done"},
    ):
        with pytest.raises(HTTPException) as refused:
            await act(**fields)
        assert refused.value.status_code == 409
    done = await act(action="done", turn_id="t_mine")
    assert done.state == "done"
    assert wired["store"].rows["run:sjr_1"].done_session_id == "s_new"
    assert [name for name, _attrs in wired["metrics"].events] == ["home_timeline.clicked", "home_timeline.sent"]


async def test_action_keys_are_checked(wired: dict[str, Any]) -> None:
    request = _request(wired["store"], wired["metrics"])
    body = home_timeline.TimelineActionRequestDTO(key="bogus:1", action="dismiss")
    with pytest.raises(HTTPException) as refused:
        await home_timeline.post_home_timeline_action(body, request, cast("Any", USER))
    assert refused.value.status_code == 422
    assert refused.value.detail["code"] == "home_item_key_invalid"
    with pytest.raises(ValidationError):
        home_timeline.TimelineActionRequestDTO(key="run:" + "x" * 200, action="dismiss")

    repeat = home_timeline.TimelineActionRequestDTO(key="repeat:agent:osa_9", action="dismiss")
    assert (await home_timeline.post_home_timeline_action(repeat, request, cast("Any", USER))).state == "dismissed"
    assert wired["store"].rows["repeat:agent:osa_9"].dismiss_key == "repeat:agent:osa_9"
    release = home_timeline.TimelineActionRequestDTO(key="release:osa_1:2", action="dismiss")
    await home_timeline.post_home_timeline_action(release, request, cast("Any", USER))
    assert wired["store"].rows["release:osa_1:2"].dismiss_key is None


def _only(monkeypatch: pytest.MonkeyPatch, **readers: Any) -> None:
    """Leave only the given readers producing candidates."""

    async def none(*_args: object, **_kwargs: object) -> list[Any]:
        return []

    for name in ("scheduled_results", "agent_new_versions"):
        monkeypatch.setattr(records, name, none)
    for name, rows in readers.items():

        async def reader(*_args: object, _rows: Any = rows, **_kwargs: object) -> Any:
            return _rows

        monkeypatch.setattr(records, name, reader)


async def test_shares_uploads_and_repeated_tasks_need_the_model(wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    _only(
        monkeypatch,
        shared_to_you=[
            records.SharedItem("n_report", "report", "s_report", "Q4 review", "u_publisher", "2026-12-11T08:00:00+00:00"),
            records.SharedItem("n_revoked", "artifact", "art_revoked", "Old page", "u_publisher", "2026-12-12T08:00:00+00:00"),
        ],
        space_uploads=[
            records.SpaceUpload("f_1", "art_1", "contract.pdf", "u_publisher", "2026-12-10T09:00:00+00:00"),
            records.SpaceUpload("f_2", "art_2", "terms.pdf", "u_publisher", "2026-12-10T08:00:00+00:00"),
            records.SpaceUpload("f_hidden", "art_3", "hidden.pdf", "u_publisher", "2026-12-10T07:00:00+00:00"),
        ],
        repeated_uses=[
            records.RepeatedUse(
                "agent",
                "osa_contract",
                4,
                "2026-09-02T08:00:00+00:00",
                "2026-11-30T08:00:00+00:00",
                "s_rep3",
                frozenset({"s_rep1", "s_rep3"}),
                ("refresh the deck",),
            )
        ],
        recent_outputs=[records.RecentOutput("art_deck", "deck.pptx", "2026-12-12T07:00:00+00:00", "s_rep3", "t_deck")],
    )

    async def share_label(_request: Any, _user: Any, item: records.SharedItem) -> str | None:
        return None if item.resource_id == "art_revoked" else item.label

    async def readable(*_args: object, **_kwargs: object) -> tuple[str, ...]:
        return ("f_1", "f_2")

    monkeypatch.setattr(home_timeline, "_share_label", share_label)
    monkeypatch.setattr(home_timeline, "readable_kb_file_ids", readable)

    # Without the model none of these types shows (FR21), so Home keeps its proposals.
    assert (await _timeline(wired)).items == []

    router = FakeRouter(
        {
            "shared_to_you": _reply("", ""),
            "space_files": _reply("Ask about these files", "What changed in contract.pdf and terms.pdf?"),
            "repeat_task": _reply("Schedule it monthly", "Refresh the QBR deck on the 1st of every month."),
            "continue_output": _reply("Continue", "Update deck.pptx."),
        }
    )
    wired["model"]["router"] = router
    result = await _timeline(wired, tz="Asia/Shanghai")
    assert [item.key for item in result.items] == [
        "share:report:s_report:n_report",
        "upload:ws_1:u_publisher:2026-12-10",
        "repeat:agent:osa_contract",
    ]
    share, upload, repeat = result.items
    assert share.fact.code == "shared_report" and share.fact.params == {"actor": "Wang Min", "name": "Q4 review"}
    assert (share.action.kind, share.action.href, share.action.label, share.action.source) == ("open", "/s/s_report/?report=1", None, "model")
    assert upload.fact.params == {"actor": "Wang Min", "count": 2, "space": "Operations"}
    assert (upload.action.kind, upload.action.label, upload.action.attachments) == ("prefill", "Ask about these files", [])
    assert repeat.fact.params == {
        "count": 4,
        "title": "Refresh the QBR deck",
        "first": "2026-09-02T08:00:00+00:00",
        "last": "2026-11-30T08:00:00+00:00",
    }
    assert repeat.action.agent is None and repeat.feed_key is None
    by_type = {payload["type"]: payload for payload in router.inputs}
    # The output of the repeated work gives way to the repeated task, so it is never written.
    assert set(by_type) == {"shared_to_you", "space_files", "repeat_task"}
    assert by_type["shared_to_you"]["recent_session_titles"] == ["Q4 member repurchase"]
    assert by_type["space_files"]["facts"]["files"] == ["contract.pdf", "terms.pdf"]
    assert by_type["repeat_task"]["earlier_requests"] == ["refresh the deck"]

    # Opening the shared report is the step: the click also finishes it.
    request = _request(wired["store"], wired["metrics"])
    body = home_timeline.TimelineActionRequestDTO(key=share.key, action="click")
    assert (await home_timeline.post_home_timeline_action(body, request, cast("Any", USER))).state == "done"


async def test_a_recent_output_names_its_file_and_reads_the_conversation(wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    _only(
        monkeypatch,
        recent_outputs=[records.RecentOutput("art_deck", "deck.pptx", "2026-12-12T07:00:00+00:00", "s_deck", "t_deck")],
        session_requests=["Make the Q4 deck"],
    )
    router = FakeRouter({"continue_output": _reply("Refresh for December", "Refresh deck.pptx with December numbers.")})
    wired["model"]["router"] = router
    result = await _timeline(wired)
    assert [(item.key, item.fact.params, item.action.prompt) for item in result.items] == [
        ("output:art_deck", {"name": "deck.pptx"}, "Refresh deck.pptx with December numbers.")
    ]
    assert router.inputs[0]["earlier_requests"] == ["Make the Q4 deck"]


async def test_a_feed_card_records_its_click_and_send(wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    async def human_send(_path: str, *, user_id: str, turn_id: str) -> tuple[str, str] | None:
        return ("s_new", "2026-12-12T08:01:00+00:00") if turn_id == "t_mine" else None

    monkeypatch.setattr(records, "human_send_turn", human_send)
    request = _request(wired["store"], wired["metrics"])

    async def act(key: str, **fields: Any) -> home_timeline.TimelineActionResponseDTO:
        body = home_timeline.TimelineActionRequestDTO(key=key, **fields)
        return await home_timeline.post_home_timeline_action(body, request, cast("Any", USER))

    # A team Agent card's key is one only 动态 builds: Home's own actions and a dismissal do not take it.
    for fields in ({"action": "click"}, {"action": "dismiss", "origin": "feed"}):
        with pytest.raises(HTTPException) as refused:
            await act("agent:osa_team:1", **fields)
        assert refused.value.status_code == 422
    assert (await act("agent:osa_team:1", action="click", origin="feed")).state == "clicked"
    assert (await act("agent:osa_team:1", action="done", turn_id="t_mine", origin="feed")).state == "done"
    assert wired["store"].rows["agent:osa_team:1"].item_type == "team_agent_or_skill"
    assert wired["store"].rows["agent:osa_team:1"].done_session_id == "s_new"
    # A scheduled result's card shares the timeline item's key and type.
    assert (await act("run:sjr_9", action="click", origin="feed")).state == "clicked"
    assert wired["store"].rows["run:sjr_9"].item_type == "scheduled_result"
    assert wired["metrics"].events == [
        ("home_feed.clicked", {"type": "team_agent_or_skill"}),
        ("home_feed.sent", {"type": "team_agent_or_skill"}),
        ("home_feed.clicked", {"type": "scheduled_result"}),
    ]


async def test_the_last_line_counts_this_weeks_other_feed_cards(wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    from bowhead_gateway.routes import feed

    excluded: list[frozenset[str]] = []

    async def week_more(*_args: object, exclude: frozenset[str], **_kwargs: object) -> tuple[int, list[tuple[str, str]]]:
        excluded.append(exclude)
        return 5, [("upload:ws_1:u2:2026-12-12", "plan.xlsx"), ("agent:osa_9:1", "Forecaster")]

    monkeypatch.setattr(feed, "week_more", week_more)
    assert (await _timeline(wired)).more is None, "动态 is off"

    monkeypatch.setenv("FEATURE_HOME_FEED", "1")
    more = (await _timeline(wired)).more
    assert more is not None and more.count == 5
    assert [(name.key, name.label) for name in more.named] == [("upload:ws_1:u2:2026-12-12", "plan.xlsx"), ("agent:osa_9:1", "Forecaster")]
    # The cards the timeline already shows are not counted again.
    assert excluded == [frozenset({"run:sjr_2", "release:osa_contract:2"})]

    async def nothing(*_args: object, **_kwargs: object) -> tuple[int, list[tuple[str, str]]]:
        return 0, []

    async def broken(*_args: object, **_kwargs: object) -> tuple[int, list[tuple[str, str]]]:
        raise RuntimeError("feed unavailable")

    for stub in (nothing, broken):
        monkeypatch.setattr(feed, "week_more", stub)
        result = await _timeline(wired)
        assert result.more is None and len(result.items) == 2


async def test_a_shared_report_is_named_like_my_results_never_by_its_session_id(monkeypatch: pytest.MonkeyPatch) -> None:
    from bowhead_gateway.routes import canvas as canvas_routes

    def section(kind: str, payload: dict[str, Any]) -> SimpleNamespace:
        return SimpleNamespace(kind=kind, payload=payload, superseded=False)

    reports = {
        "s_heading": (SimpleNamespace(id="cv_1", title=None), [section("code_block", {}), section("h1", {"text": "Agent usage"})]),
        "s_titled": (SimpleNamespace(id="cv_2", title="Canvas title"), [section("narrative", {"markdown": "x"})]),
        "s_bare": (SimpleNamespace(id="cv_3", title=None), [section("narrative", {"markdown": "x"})]),
        "s_untitled": (SimpleNamespace(id="cv_4", title=None), []),
    }

    class Canvases:
        async def get_canvas_by_session(self, session_id: str) -> Any:
            return reports[session_id][0]

        async def list_sections(self, canvas_id: str) -> list[Any]:
            return next(sections for canvas, sections in reports.values() if canvas.id == canvas_id)

    class Sessions:
        async def get_session(self, session_id: str) -> Any:
            return SimpleNamespace(title="Conversation title") if session_id == "s_bare" else SimpleNamespace(title=None)

    async def can_read(_request: Any, _canvas: Any) -> bool:
        return True

    monkeypatch.setattr(canvas_routes, "_can_read_canvas", can_read)
    request = cast(Request, SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(canvas_store=Canvases(), session_store=Sessions()))))

    def shared(session_id: str, label: str) -> records.SharedItem:
        return records.SharedItem("ntf_1", "report", session_id, label, "u_owner", "2026-12-12T08:00:00+00:00")

    user = cast(Any, SimpleNamespace(id="u_reader"))
    assert await home_timeline._share_label(request, user, shared("s_heading", "s_heading")) == "Agent usage"
    assert await home_timeline._share_label(request, user, shared("s_titled", "s_titled")) == "Canvas title"
    assert await home_timeline._share_label(request, user, shared("s_bare", "s_bare")) == "Conversation title"
    assert await home_timeline._share_label(request, user, shared("s_untitled", "Old label")) == "Old label"
    assert await home_timeline._share_label(request, user, shared("s_untitled", "s_untitled")) is None
