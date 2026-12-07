"""Removing due process files: holds, the knowledge-base check, the switch and the purge claim.

docs/sprints/sandbox-intermediate-files-2026-12-07/detailed-design.md §4.1. Settlement records a finished Turn's
process files with a due time 24 hours after the Turn ended; a due file nothing holds is removed for good.
"""

# The layout fixtures are imported from test_process_files; pytest injects them by parameter name.
# ruff: noqa: F811

from __future__ import annotations

import json
from contextlib import closing
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING

import pytest
from bowhead_core.process_files import clean_due, cleaned_facts, cleaned_turn_files, settle_due_turns
from bowhead_core.sqlite_domain_runtime import connect_sync
from bowhead_core.sqlite_domains import DOMAIN_TARGET_FILES
from test_process_files import _call, _final, _iso, _out, _rows, _seed_turn, _store, layout, migrated_layout  # noqa: F401

from bowhead_core import process_files

if TYPE_CHECKING:
    from pathlib import Path

    from bowhead_core.artifact_store import ArtifactStore

LATER = datetime.now(UTC) + timedelta(hours=23)


class _Kb:
    def __init__(self, ids: set[str] | None = None, *, fail: bool = False) -> None:
        self.ids, self.fail = ids or set(), fail

    async def artifact_ids_in_kb(self, ids: list[str]) -> set[str]:
        if self.fail:
            raise RuntimeError("kb_files.db is locked")
        return self.ids & set(ids)


def _member(layout: Path, user: str = "u_1") -> None:
    """``user`` is an active member of team_1, which owns Space ws_1 (stored files count against a member's quota)."""
    _exec(layout, "core", "INSERT OR IGNORE INTO teams(id, name, created_at) VALUES ('team_1', 'T', ?)", (_iso(9),))
    _exec(
        layout,
        "core",
        "INSERT OR IGNORE INTO users(id, team_id, email, created_at, status) VALUES (?, 'team_1', ?, ?, 'active')",
        (user, f"{user}@example.test", _iso(9)),
    )
    _exec(
        layout,
        "core",
        "INSERT OR IGNORE INTO team_members(user_id, team_id, role, created_at, status) VALUES (?, 'team_1', 'member', ?, 'active')",
        (user, _iso(9)),
    )
    _exec(
        layout,
        "core",
        "INSERT OR IGNORE INTO workspaces(id, team_id, name, created_at, updated_at) VALUES ('ws_1', 'team_1', 'S', ?, ?)",
        (_iso(9), _iso(9)),
    )


async def _copies(store: ArtifactStore, layout: Path, *, turn: str = "t_1", session: str = "s_1", user: str = "u_1") -> tuple[str, str]:
    _member(layout, user)
    ids = []
    for body in (b"<p>draft</p>", b"<p>final</p>"):
        art = await store.put_bytes(
            content=body,
            filename="page.html",
            mime="text/html",
            source="python_sandbox",
            kind="deliverable",
            created_by=user,
            created_by_turn=turn,
            workspace_id="ws_1",
        )
        ids.append(art.id)
    old, new = ids
    _seed_turn(layout, turn, "completed", [*_call("s1", _out(old, "page.html")), *_call("s2", _out(new, "page.html")), _final(new)], session=session)
    await settle_due_turns(store)
    assert _rows(layout, f"SELECT reason, result_artifact_id FROM process_files WHERE artifact_id = '{old}'") == [("superseded", new)]
    return old, new


def _exec(layout: Path, domain: str, sql: str, args: tuple = ()) -> None:
    with closing(connect_sync(layout / DOMAIN_TARGET_FILES[domain])) as db:
        db.execute(sql, args)
        db.commit()


def _present(layout: Path, aid: str) -> bool:
    return bool(_rows(layout, f"SELECT 1 FROM artifacts WHERE id = '{aid}' AND deleted_at IS NULL"))


def _state(layout: Path, aid: str) -> tuple:
    return _rows(layout, f"SELECT held_reason, cleaned_at IS NOT NULL FROM process_files WHERE artifact_id = '{aid}'")[0]


@pytest.fixture(autouse=True)
def _cleanup_on(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("FEATURE_PROCESS_FILE_CLEANUP", raising=False)


@pytest.mark.integration
async def test_a_due_process_file_is_removed_for_good_and_its_result_stays(layout: Path) -> None:
    store = _store(layout)
    old, new = await _copies(store, layout)
    blobs = sum(1 for item in (layout / "blob").rglob("*") if item.is_file())

    assert (await clean_due(store, _Kb(), now=datetime.now(UTC)))["count"] == 0  # not due yet
    stats = await clean_due(store, _Kb(), now=LATER)
    assert stats["count"] == 1 and stats["bytes"] == len(b"<p>draft</p>")
    assert _rows(layout, f"SELECT 1 FROM artifacts WHERE id = '{old}'") == []
    assert _state(layout, old) == (None, 1)
    assert _present(layout, new)
    assert sum(1 for item in (layout / "blob").rglob("*") if item.is_file()) == blobs - 1
    # The quota counts stored rows, so the removed copy no longer counts.
    assert _rows(layout, "SELECT COALESCE(SUM(size), 0) FROM artifacts WHERE created_by = 'u_1'") == [(len(b"<p>final</p>"),)]
    assert (await clean_due(store, _Kb(), now=LATER))["count"] == 0


def _hold_knowledge(layout: Path, aid: str) -> _Kb:
    return _Kb({aid})


def _hold_kept(layout: Path, aid: str) -> None:
    _exec(layout, "content", "INSERT INTO file_retention_state(artifact_id, kept) VALUES (?, 1)", (aid,))


def _hold_shared(layout: Path, aid: str) -> None:
    _exec(
        layout,
        "core",
        "INSERT INTO resource_grants(team_id, resource_kind, resource_id, principal_type, principal_id, permission, created_at, updated_at) "
        "VALUES ('team_1', 'artifact', ?, 'user', 'u_2', 'read', ?, ?)",
        (aid, _iso(1), _iso(1)),
    )


def _hold_attachment(layout: Path, aid: str) -> None:
    _exec(layout, "execution", "INSERT INTO turn_attachments(turn_id, artifact_id, seq) VALUES ('t_1', ?, 0)", (aid,))


def _hold_reference(layout: Path, aid: str) -> None:
    _exec(layout, "execution", "INSERT INTO turn_citations(turn_id, seq, artifact_id) VALUES ('t_1', 1, ?)", (aid,))


def _hold_report(layout: Path, aid: str) -> None:
    _exec(
        layout,
        "content",
        "INSERT INTO canvases(id, session_id, workspace_id, user_id, created_at, updated_at) VALUES ('cv_1', 's_1', 'ws_1', 'u_1', ?, ?)",
        (_iso(1), _iso(1)),
    )
    _exec(
        layout,
        "content",
        "INSERT INTO canvas_sections(id, canvas_id, seq, kind, payload, created_at, updated_at) VALUES ('cs_1', 'cv_1', 0, 'markdown', ?, ?, ?)",
        (json.dumps({"markdown": f"See {aid}"}), _iso(1), _iso(1)),
    )


def _hold_delivered(layout: Path, aid: str) -> None:
    _seed_turn(layout, "t_later", "completed", [_final(aid)], ended_hours_ago=1)


def _hold_busy(layout: Path, aid: str) -> None:
    _seed_turn(layout, "t_running", "running", [], ended_hours_ago=0)


def _hold_team_off(layout: Path, aid: str) -> None:
    _exec(layout, "core", "INSERT INTO team_file_retention(team_id, version, days, effective_at) VALUES ('team_1', 1, 0, ?)", (_iso(9),))


@pytest.mark.integration
@pytest.mark.parametrize(
    ("hold", "reason"),
    [
        (_hold_knowledge, "knowledge"),
        (_hold_kept, "kept"),
        (_hold_shared, "shared"),
        (_hold_attachment, "attachment"),
        (_hold_reference, "reference"),
        (_hold_report, "report"),
        (_hold_delivered, "delivered"),
        (_hold_busy, "busy"),
        (_hold_team_off, "team_off"),
    ],
)
async def test_a_held_process_file_stays_with_its_reason(layout: Path, hold, reason: str) -> None:  # type: ignore[no-untyped-def]
    store = _store(layout)
    old, _new = await _copies(store, layout)
    kb = hold(layout, old) or _Kb()
    stats = await clean_due(store, kb, now=LATER)
    assert stats["count"] == 0 and stats[f"held.{reason}"] == 1
    assert _present(layout, old)
    assert _state(layout, old) == (reason, 0)


@pytest.mark.integration
async def test_a_code_run_record_naming_the_file_does_not_hold_it(layout: Path) -> None:
    store = _store(layout)
    old, _new = await _copies(store, layout)
    _exec(
        layout,
        "content",
        "INSERT INTO canvases(id, session_id, workspace_id, user_id, created_at, updated_at) VALUES ('cv_1', 's_1', 'ws_1', 'u_1', ?, ?)",
        (_iso(1), _iso(1)),
    )
    _exec(
        layout,
        "content",
        "INSERT INTO canvas_sections(id, canvas_id, seq, kind, payload, created_at, updated_at) VALUES ('cs_1', 'cv_1', 0, 'code_block', ?, ?, ?)",
        (json.dumps({"output_artifact_ids": [old]}), _iso(1), _iso(1)),
    )
    assert (await clean_due(store, _Kb(), now=LATER))["count"] == 1


@pytest.mark.integration
async def test_a_held_file_is_checked_again_an_hour_later_and_removed_once_released(layout: Path) -> None:
    store = _store(layout)
    old, _new = await _copies(store, layout)
    _hold_busy(layout, old)
    assert (await clean_due(store, _Kb(), now=LATER))["held.busy"] == 1
    _exec(layout, "execution", "UPDATE turns SET status = 'completed', ended_at = ? WHERE id = 't_running'", (_iso(0),))
    assert (await clean_due(store, _Kb(), now=LATER + timedelta(minutes=1)))["count"] == 0  # checked a minute ago
    assert (await clean_due(store, _Kb(), now=LATER + timedelta(hours=2)))["count"] == 1


@pytest.mark.integration
async def test_without_the_knowledge_base_check_nothing_is_removed(layout: Path) -> None:
    store = _store(layout)
    old, _new = await _copies(store, layout)
    assert await clean_due(store, _Kb(fail=True), now=LATER) == {}
    assert await clean_due(store, None, now=LATER) == {}
    assert _present(layout, old)
    assert _rows(layout, f"SELECT held_reason, checked_at, cleaned_at FROM process_files WHERE artifact_id = '{old}'") == [(None, None, None)]


@pytest.mark.integration
async def test_with_the_switch_off_nothing_is_removed(layout: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = _store(layout)
    old, _new = await _copies(store, layout)
    monkeypatch.setenv("FEATURE_PROCESS_FILE_CLEANUP", "0")
    assert await clean_due(store, _Kb(), now=LATER) == {}
    assert _present(layout, old)


@pytest.mark.integration
async def test_a_process_file_already_in_the_trash_is_removed(layout: Path) -> None:
    store = _store(layout)
    old, _new = await _copies(store, layout)
    assert await store.soft_delete(old, user_id="u_1")
    assert (await clean_due(store, _Kb(), now=LATER))["count"] == 1
    assert _rows(layout, f"SELECT 1 FROM artifacts WHERE id = '{old}'") == []


@pytest.mark.integration
async def test_a_refused_purge_puts_the_file_back(layout: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = _store(layout)
    old, _new = await _copies(store, layout)

    async def refuse(*args, **kwargs):  # type: ignore[no-untyped-def]
        return None

    monkeypatch.setattr("bowhead_core.artifact_purge.claim_artifact_purge", refuse)
    stats = await clean_due(store, _Kb(), now=LATER)
    assert stats["count"] == 0 and stats["held.purge_refused"] == 1
    assert _present(layout, old)
    assert _state(layout, old) == ("purge_refused", 0)


@pytest.mark.integration
async def test_a_file_that_went_another_way_is_closed_and_not_reported_as_cleaned(layout: Path) -> None:
    store = _store(layout)
    old, _new = await _copies(store, layout)
    _exec(layout, "content", "DELETE FROM artifacts WHERE id = ?", (old,))
    assert (await clean_due(store, _Kb(), now=LATER))["held.gone"] == 1
    assert _state(layout, old) == ("gone", 1)
    async with process_files._open_read_db(store.db_path) as db:
        assert await cleaned_facts(db, [old], "u_1") == {}


@pytest.mark.integration
async def test_only_the_owner_learns_a_file_was_cleaned_and_which_file_replaced_it(layout: Path) -> None:
    store = _store(layout)
    old, new = await _copies(store, layout)
    await clean_due(store, _Kb(), now=LATER)
    async with process_files._open_read_db(store.db_path) as db:
        facts = await cleaned_facts(db, [old, new], "u_1")
        assert list(facts) == [old]
        assert (facts[old].filename, facts[old].result_artifact_id, facts[old].result_filename) == ("page.html", new, "page.html")
        assert await cleaned_facts(db, [old], "u_2") == {}
        assert list(await cleaned_turn_files(db, "t_1", "u_1")) == [old]
        assert await cleaned_turn_files(db, "t_1", "u_2") == {}
    assert await store.soft_delete(new, user_id="u_1")
    async with process_files._open_read_db(store.db_path) as db:
        facts = await cleaned_facts(db, [old], "u_1")
        assert (facts[old].result_artifact_id, facts[old].result_filename) == (None, None)


def _delete_account(layout: Path, user: str, *, requested_hours_ago: float = 1.0) -> None:
    """An account deletion that keeps the account's data for 30 days (``trg_account_deletion_file_retention``)."""
    requested = datetime.now(UTC) - timedelta(hours=requested_hours_ago)
    _exec(
        layout,
        "core",
        "INSERT INTO account_deletions(user_id, operation_id, requested_at, purge_after, time_source) VALUES (?, ?, ?, ?, 'request')",
        (user, f"op_{user}", requested.isoformat(), (requested + timedelta(days=30)).isoformat()),
    )


@pytest.mark.integration
async def test_a_file_whose_account_deletion_keeps_its_data_stays_and_the_others_go(layout: Path) -> None:
    store = _store(layout)
    kept, _ = await _copies(store, layout, user="u_2")
    gone, _ = await _copies(store, layout, turn="t_2", session="s_2")
    _delete_account(layout, "u_2")

    stats = await clean_due(store, _Kb(), now=LATER)
    assert stats["count"] == 1 and stats["held.account_retention"] == 1
    assert _present(layout, kept) and _state(layout, kept) == ("account_retention", 0)
    assert _rows(layout, f"SELECT 1 FROM artifacts WHERE id = '{gone}'") == []


@pytest.mark.integration
async def test_a_file_cleanup_trashed_after_an_account_deletion_goes_back(layout: Path) -> None:
    store = _store(layout)
    trashed, _ = await _copies(store, layout, user="u_2")
    by_retention, _ = await _copies(store, layout, turn="t_2", session="s_2", user="u_2")
    _delete_account(layout, "u_2", requested_hours_ago=5)
    stamp = datetime.now(UTC).isoformat()
    _exec(layout, "content", "UPDATE artifacts SET deleted_at = ? WHERE id IN (?, ?)", (stamp, trashed, by_retention))
    _exec(layout, "content", "INSERT INTO file_retention_state(artifact_id, trashed_at, policy_version) VALUES (?, ?, 1)", (by_retention, stamp))

    assert (await clean_due(store, _Kb(), now=LATER))["held.account_retention"] == 2
    assert _present(layout, trashed)
    assert not _present(layout, by_retention)  # Team retention trashed it; it stays where retention put it.


@pytest.mark.integration
async def test_a_purge_claim_that_raises_puts_that_file_back_and_the_pass_goes_on(layout: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import sqlite3

    from bowhead_core import artifact_purge

    store = _store(layout)
    refused, _ = await _copies(store, layout)
    removed, _ = await _copies(store, layout, turn="t_2", session="s_2")
    original = artifact_purge.claim_artifact_purge

    async def claim(db_path, *, artifact_id, **kwargs):  # type: ignore[no-untyped-def]
        if artifact_id == refused:
            raise sqlite3.IntegrityError("account data retention has not expired")
        return await original(db_path, artifact_id=artifact_id, **kwargs)

    monkeypatch.setattr(artifact_purge, "claim_artifact_purge", claim)
    stats = await clean_due(store, _Kb(), now=LATER)
    assert stats["count"] == 1 and stats["held.purge_refused"] == 1
    assert _present(layout, refused) and _state(layout, refused) == ("purge_refused", 0)
    assert _rows(layout, f"SELECT 1 FROM artifacts WHERE id = '{removed}'") == []
    assert _state(layout, removed) == (None, 1)


@pytest.mark.integration
async def test_a_pass_that_stopped_after_its_purge_is_finished_as_cleaned(layout: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = _store(layout)
    old, new = await _copies(store, layout)
    original = process_files._mark

    async def stop(*args, **kwargs):  # type: ignore[no-untyped-def]
        raise RuntimeError("database is locked")

    monkeypatch.setattr(process_files, "_mark", stop)
    with pytest.raises(RuntimeError):
        await clean_due(store, _Kb(), now=LATER)
    assert _rows(layout, f"SELECT 1 FROM artifacts WHERE id = '{old}'") == []
    assert _state(layout, old) == ("removing", 0)

    monkeypatch.setattr(process_files, "_mark", original)
    # A row a stopped pass was removing is taken up at once, without waiting for the hourly recheck.
    assert (await clean_due(store, _Kb(), now=LATER + timedelta(minutes=1)))["count"] == 1
    assert _state(layout, old) == (None, 1)
    async with process_files._open_read_db(store.db_path) as db:
        assert (await cleaned_facts(db, [old], "u_1"))[old].result_artifact_id == new


@pytest.mark.integration
async def test_a_file_a_stopped_pass_left_in_the_trash_goes_back_once_something_holds_it(layout: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from bowhead_core import artifact_purge

    store = _store(layout)
    old, _ = await _copies(store, layout)
    original = process_files._left_after_purge

    async def no_purge(*args, **kwargs):  # type: ignore[no-untyped-def]
        raise OSError("object store unreachable")

    async def stop(*args, **kwargs):  # type: ignore[no-untyped-def]
        raise RuntimeError("database is locked")

    monkeypatch.setattr(artifact_purge, "purge_artifacts", no_purge)
    monkeypatch.setattr(process_files, "_left_after_purge", stop)
    with pytest.raises(RuntimeError):
        await clean_due(store, _Kb(), now=LATER)
    assert not _present(layout, old) and _state(layout, old) == ("removing", 0)

    monkeypatch.setattr(process_files, "_left_after_purge", original)
    _hold_reference(layout, old)
    stats = await clean_due(store, _Kb(), now=LATER + timedelta(minutes=1))
    assert stats["count"] == 0 and stats["held.reference"] == 1
    assert _present(layout, old) and _state(layout, old) == ("reference", 0)
