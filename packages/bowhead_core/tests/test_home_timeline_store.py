"""Home timeline item state on the real migrated core database (tech design §4.4 and §4.5)."""

from __future__ import annotations

import shutil
import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from bowhead_core.home_feed.store import HomeTimelineStore, StoredText

NOW = datetime(2026, 12, 12, 8, 0, tzinfo=UTC)


@pytest.fixture(scope="module")
def migrated_template(tmp_path_factory) -> Path:
    from bowhead_cli.migrate import upgrade

    core = tmp_path_factory.mktemp("home-timeline-store") / "sqlite" / "bowhead.db"
    upgrade(f"sqlite:///{core}")
    return core.parent


@pytest.fixture
async def store(tmp_path, migrated_template) -> HomeTimelineStore:
    directory = tmp_path / "sqlite"
    shutil.copytree(migrated_template, directory, ignore=shutil.ignore_patterns("*.lock"))
    timeline = HomeTimelineStore(str(directory / "bowhead.db"))
    await timeline.initialize()
    return timeline


async def test_first_showing_is_reported_once(store: HomeTimelineStore) -> None:
    items = [("run:a", "scheduled_result"), ("release:osa_1:2", "agent_new_version")]
    assert await store.mark_shown("u1", items, now=NOW) == ["run:a", "release:osa_1:2"]
    assert await store.mark_shown("u1", items, now=NOW + timedelta(minutes=5)) == []
    assert await store.mark_shown("u2", items[:1], now=NOW) == ["run:a"]
    states = await store.states("u1", ["run:a", "release:osa_1:2", "run:missing"])
    assert set(states) == {"run:a", "release:osa_1:2"}
    assert states["run:a"].first_shown_at == "2026-12-12T08:00:00+00:00"


async def test_actions_record_click_done_and_dismissal(store: HomeTimelineStore) -> None:
    clicked = await store.record("u1", "run:a", "scheduled_result", "click", now=NOW)
    assert clicked.clicked_at and not clicked.done_at
    done = await store.record("u1", "run:a", "scheduled_result", "done", session_id="s_1", turn_id="t_1", now=NOW + timedelta(minutes=1))
    assert (done.done_session_id, done.done_turn_id) == ("s_1", "t_1")
    assert done.clicked_at == clicked.clicked_at

    await store.record("u1", "repeat:agent:osa_9", "repeat_task", "dismiss", dismiss_key="repeat:agent:osa_9", now=NOW)
    await store.record("u1", "release:osa_1:2", "agent_new_version", "dismiss", now=NOW)
    assert await store.dismissed_keys("u1") == {"repeat:agent:osa_9", "release:osa_1:2"}
    assert await store.dismissed_keys("u2") == frozenset()

    undone = await store.record("u1", "release:osa_1:2", "agent_new_version", "undo_dismiss", now=NOW)
    assert undone.dismissed_at is None and undone.dismiss_key is None
    assert await store.dismissed_keys("u1") == {"repeat:agent:osa_9"}


async def test_opening_a_shared_page_also_finishes_the_item(store: HomeTimelineStore) -> None:
    state = await store.record("u1", "share:report:s_1:n_1", "shared_to_you", "open", now=NOW)
    assert state.clicked_at == state.done_at == "2026-12-12T08:00:00+00:00"
    assert state.done_session_id is None and state.done_turn_id is None


async def test_prune_drops_old_text_and_state_but_keeps_task_dismissals(store: HomeTimelineStore) -> None:
    old = NOW - timedelta(days=100)
    await store.record("u1", "run:old", "scheduled_result", "click", now=old)
    await store.record("u1", "release:osa_1:2", "agent_new_version", "dismiss", now=old)
    await store.record("u1", "repeat:agent:osa_9", "repeat_task", "dismiss", dismiss_key="repeat:agent:osa_9", now=old)
    await store.record("u1", "run:new", "scheduled_result", "click", now=NOW)
    with sqlite3.connect(store.db_path) as db:
        db.executemany(
            "INSERT INTO home_timeline_text (user_id, item_key, locale, candidate_digest, status, created_at) "
            "VALUES ('u1', ?, 'en-US', 'digest', 'written', ?)",
            [("run:old", (NOW - timedelta(days=31)).isoformat()), ("run:new", (NOW - timedelta(days=1)).isoformat())],
        )
    assert await store.prune(now=NOW) == 3
    with sqlite3.connect(store.db_path) as db:
        assert {row[0] for row in db.execute("SELECT item_key FROM home_timeline_item")} == {"repeat:agent:osa_9", "run:new"}
        assert [row[0] for row in db.execute("SELECT item_key FROM home_timeline_text")] == ["run:new"]


async def test_text_is_kept_per_item_and_locale_and_replaced_by_newer_input(store: HomeTimelineStore) -> None:
    first = StoredText("sha-1", "written", "Ask why", "Why did sales rise?", "qwen/qwen3.6-flash", NOW.isoformat())
    await store.put_text("u1", "run:a", "en-US", first)
    await store.put_text("u1", "run:a", "zh-CN", StoredText("sha-1", "declined", None, None, "m", NOW.isoformat()))
    assert await store.texts("u1", ["run:a", "run:b"], "en-US") == {"run:a": first}
    assert (await store.texts("u1", ["run:a"], "zh-CN"))["run:a"].status == "declined"
    assert await store.texts("u2", ["run:a"], "en-US") == {}

    newer = StoredText("sha-2", "failed", None, None, None, (NOW + timedelta(hours=1)).isoformat())
    await store.put_text("u1", "run:a", "en-US", newer)
    assert await store.texts("u1", ["run:a"], "en-US") == {"run:a": newer}
    assert await store.texts("u1", [], "en-US") == {}
