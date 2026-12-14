"""动态 paging: filters, the cursor and the newest-first cut (tech design §5)."""

from __future__ import annotations

import pytest
from bowhead_core.home_feed.feed import (
    FILTER_KINDS,
    KIND_FILTER,
    FeedEvent,
    decode_cursor,
    encode_cursor,
    normalize_time,
    page,
    through,
)


def _event(key: str, at: str, *, count: int = 1) -> FeedEvent:
    return FeedEvent(
        key=key,
        kind="space_files",
        occurred_at=at,
        actor_user_id="u2",
        object_kind="space",
        object_id="ws_1",
        label="Ops",
        why="in_space",
        count=count,
    )


EVENTS = [
    _event("a", "2026-12-12T09:00:00+00:00"),
    _event("b", "2026-12-12T08:00:00+00:00", count=40),
    _event("c", "2026-12-12T08:00:00+00:00"),
    _event("d", "2026-12-10T08:00:00+00:00"),
]


def test_every_kind_belongs_to_exactly_one_chip() -> None:
    grouped = [kind for name, kinds in FILTER_KINDS.items() if name != "all" for kind in kinds]
    assert sorted(grouped) == sorted(FILTER_KINDS["all"]) == sorted(KIND_FILTER)
    assert len(grouped) == len(set(grouped))


def test_pages_follow_the_cursor_without_repeating_or_splitting_a_card() -> None:
    first, more = page(reversed(EVENTS), before=None, limit=2)
    assert [event.key for event in first] == ["a", "c"]
    assert more
    cursor = decode_cursor(encode_cursor(first[-1].position))
    second, more = page(EVENTS, before=cursor, limit=2)
    # The grouped card (40 files) is one event, so it is never cut in two.
    assert [(event.key, event.count) for event in second] == [("b", 40), ("d", 1)]
    assert not more


def test_a_link_loads_through_its_card_and_misses_an_unknown_one() -> None:
    shown = through(EVENTS, "c")
    assert shown is not None
    assert [event.key for event in shown] == ["a", "c"]
    assert through(EVENTS, "gone") is None


@pytest.mark.parametrize("raw", ["", "not-base64!", "eyJ0IjogMX0", encode_cursor(("not a time", "k"))])
def test_a_cursor_this_module_did_not_write_is_refused(raw: str) -> None:
    with pytest.raises(ValueError, match="cursor"):
        decode_cursor(raw)


def test_times_from_every_table_compare_in_one_form() -> None:
    assert normalize_time("2026-12-12T08:00:00Z") == "2026-12-12T08:00:00+00:00"
    assert normalize_time("2026-12-12 16:00:00+08:00") == "2026-12-12T08:00:00+00:00"
    assert normalize_time("2026-12-12T08:00:00") == "2026-12-12T08:00:00+00:00"
    assert normalize_time("yesterday") is None
