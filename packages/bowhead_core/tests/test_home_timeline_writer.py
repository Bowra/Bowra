"""Model text for Home timeline items: output shape, caching and the request budget (tech design §4.3, §9.5)."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import anyio
import pytest
from bowhead_core.home_feed import writer
from bowhead_core.home_feed.store import StoredText
from bowhead_core.home_feed.timeline import Candidate
from bowhead_router.usage import current_usage_context, usage_context

NOW = datetime(2026, 12, 12, 8, 0, tzinfo=UTC)


def _candidate(key: str, item_type: str, at: str, *objects: str, **context: Any) -> Candidate:
    return Candidate(
        key=key,
        item_type=item_type,  # type: ignore[arg-type]
        occurred_at=at,
        fact_code=item_type,
        params={"job": "Weekly sales", "summary": "Sales rose 4%."},
        objects=frozenset(objects),
        context=context,
    )


RUN = _candidate("run:a", "scheduled_result", "2026-12-11", "job:a")
OUTPUT_1 = _candidate("output:s_1", "continue_output", "2026-12-12", "session:s_1")
OUTPUT_2 = _candidate("output:s_2", "continue_output", "2026-12-10", "session:s_2")


class FakeRouter:
    def __init__(self, *replies: Any) -> None:
        self.replies = list(replies)
        self.requests: list[Any] = []
        self.reasons: list[str | None] = []

    async def invoke(self, role: str, request: Any) -> Any:
        assert role == "home_proposal"
        self.requests.append(request)
        self.reasons.append(current_usage_context().reason)
        if isinstance(self.replies[0], dict):
            reply = self.replies[0][json.loads(request.messages[0].content)["type"]]
        else:
            reply = self.replies.pop(0)
        if isinstance(reply, BaseException):
            raise reply
        if reply == "slow":
            await anyio.sleep(5)
        content, tool_calls = reply if isinstance(reply, tuple) else (reply, [])
        return SimpleNamespace(content=content, tool_calls=tool_calls, provider="qwen", model="qwen3.6-flash")


def _reply(label: str = "Ask why", prompt: str = "Why did sales rise?", decline: bool = False) -> str:
    return json.dumps({"label": label, "prompt": prompt, "decline": decline})


@pytest.mark.parametrize(
    ("content", "tool_calls", "expected"),
    [
        (_reply(), False, ("written", "Ask why", "Why did sales rise?")),
        ("```json\n" + _reply() + "\n```", False, ("written", "Ask why", "Why did sales rise?")),
        (_reply(decline=True, label="", prompt=""), False, ("declined", None, None)),
        ("not json", False, ("failed", None, None)),
        (json.dumps({"label": "Ask", "prompt": "Why?"}), False, ("failed", None, None)),
        (_reply(label="追问这次结果为什么上涨了这么多呢真的"), False, ("failed", None, None)),
        (_reply(prompt="x" * 601), False, ("failed", None, None)),
        (_reply(prompt="   "), False, ("failed", None, None)),
        (_reply(), True, ("failed", None, None)),
    ],
)
def test_output_shape_is_checked_and_nothing_else(content: str, tool_calls: bool, expected: tuple[Any, ...]) -> None:
    assert writer.validate_output(content, tool_calls=tool_calls) == expected


def test_an_item_that_opens_a_page_uses_only_the_decision() -> None:
    empty = json.dumps({"label": "", "prompt": "", "decline": False})
    assert writer.validate_output(empty, tool_calls=False, needs_text=False) == ("written", None, None)
    assert writer.validate_output(_reply(), tool_calls=False, needs_text=False) == ("written", None, None)
    assert writer.validate_output(_reply(decline=True, label="", prompt=""), tool_calls=False, needs_text=False)[0] == "declined"
    assert writer.validate_output("not json", tool_calls=False, needs_text=False)[0] == "failed"
    assert writer.validate_output(empty, tool_calls=False)[0] == "failed"


def test_label_width_counts_wide_characters_twice() -> None:
    assert writer.display_width("追问这次结果") == 12
    assert writer.display_width("Ask why") == 7
    assert writer.validate_output(_reply(label="追问这次结果为什么上涨了"), tool_calls=False)[0] == "written"


def test_model_input_holds_only_the_items_own_records() -> None:
    release = Candidate(
        key="release:osa_1:2",
        item_type="agent_new_version",
        occurred_at="2026-12-10",
        fact_code="agent_new_version",
        params={"agent": "Contract check", "sequence": 2, "count": 3},
        objects=frozenset({"agent:osa_1"}),
        agent=("osa_1", "Contract check"),
        attachments=({"fileId": "art_1", "filename": "contract.pdf", "size": 1, "mime": "application/pdf"},),
        context={"facts": {"release_note": "n" * 900}, "earlier_requests": ["a" * 400, "b", "c", "d"]},
    )
    payload = writer.build_input(release, "zh-CN")
    assert payload["type"] == "agent_new_version"
    assert payload["locale"] == "zh-CN"
    assert payload["attachments"] == [{"filename": "contract.pdf"}]
    assert len(payload["facts"]["release_note"]) == 500
    assert [len(text) for text in payload["earlier_requests"]] == [300, 1, 1]
    assert "osa_1" not in json.dumps(payload) and "art_1" not in json.dumps(payload)


async def _choose(
    router: FakeRouter | None, ranked: list[Candidate], cached: dict[str, StoredText] | None = None, **kwargs: Any
) -> writer.WriteOutcome:
    async def write(_candidate: Candidate, payload: dict[str, Any], timeout: float) -> Any:
        return await writer.call_model(router, payload, timeout=timeout)

    with usage_context(team_id="team_1", user_id="u1", reason="home_timeline"):
        return await writer.choose_with_text(ranked, locale="en-US", cached=cached or {}, write=write if router else None, now=NOW, **kwargs)


async def test_written_text_is_used_and_metered_as_home_timeline() -> None:
    router = FakeRouter({"scheduled_result": _reply(), "continue_output": _reply(label="Continue", prompt="Finish the deck.")})
    outcome = await _choose(router, [OUTPUT_1, RUN])
    assert [(item.candidate.key, item.text.label if item.text else None) for item in outcome.items] == [
        ("output:s_1", "Continue"),
        ("run:a", "Ask why"),
    ]
    assert outcome.calls == 2 and outcome.failures == 0
    assert router.reasons == ["home_timeline", "home_timeline"]
    assert {text.model_ref for text in outcome.written.values()} == {"qwen/qwen3.6-flash"}
    request = router.requests[0]
    assert (request.temperature, request.max_output_tokens, request.response_format) == (0.2, 300, {"type": "json_object"})


async def test_a_declined_item_gives_its_place_to_the_next_of_the_same_kind() -> None:
    router = FakeRouter(_reply(decline=True, label="", prompt=""), _reply(label="Continue", prompt="Finish it."))
    outcome = await _choose(router, [OUTPUT_1, OUTPUT_2])
    assert [item.candidate.key for item in outcome.items] == ["output:s_2"]
    assert outcome.written["output:s_1"].status == "declined"
    assert outcome.calls == 2


async def test_failures_fall_back_to_fixed_labels_only_where_they_exist() -> None:
    router = FakeRouter({"continue_output": "not json", "scheduled_result": TimeoutError()})
    outcome = await _choose(router, [OUTPUT_1, RUN])
    assert [(item.candidate.key, item.text) for item in outcome.items] == [("run:a", None)]
    assert outcome.failures == 2


async def test_a_slow_model_is_cut_off_by_the_request_budget() -> None:
    router = FakeRouter("slow")
    started = anyio.current_time()
    outcome = await _choose(router, [RUN], budget_seconds=1.0)
    assert anyio.current_time() - started < 3
    assert [(item.candidate.key, item.text) for item in outcome.items] == [("run:a", None)]
    assert outcome.written["run:a"].status == "failed"


async def test_no_model_binding_shows_fixed_labels_and_cached_text() -> None:
    digest = writer.candidate_digest(writer.build_input(OUTPUT_1, "en-US"))
    cached = {"output:s_1": StoredText(digest, "written", "Continue", "Finish it.", "m", NOW.isoformat())}
    outcome = await _choose(None, [OUTPUT_1, OUTPUT_2, RUN], cached)
    assert [(item.candidate.key, item.text.label if item.text else None) for item in outcome.items] == [
        ("output:s_1", "Continue"),
        ("run:a", None),
    ]
    assert outcome.calls == 0


async def test_text_is_rewritten_once_when_its_input_changes() -> None:
    old = StoredText("stale-digest", "written", "Old", "Old prompt.", "m", NOW.isoformat())
    router = FakeRouter(_reply(label="New", prompt="New prompt."))
    outcome = await _choose(router, [RUN], {"run:a": old})
    assert outcome.items[0].text is not None and outcome.items[0].text.label == "New"
    again = await _choose(FakeRouter(), [RUN], {"run:a": outcome.written["run:a"]})
    assert again.calls == 0 and again.items[0].text is not None and again.items[0].text.label == "New"


async def test_a_failure_is_retried_only_after_fifteen_minutes() -> None:
    digest = writer.candidate_digest(writer.build_input(OUTPUT_1, "en-US"))
    recent = StoredText(digest, "failed", None, None, None, (NOW - timedelta(minutes=5)).isoformat())
    outcome = await _choose(FakeRouter(), [OUTPUT_1], {"output:s_1": recent})
    assert outcome.calls == 0 and outcome.items == []
    old = StoredText(digest, "failed", None, None, None, (NOW - timedelta(minutes=16)).isoformat())
    outcome = await _choose(FakeRouter(_reply()), [OUTPUT_1], {"output:s_1": old})
    assert outcome.calls == 1 and outcome.items[0].text is not None
