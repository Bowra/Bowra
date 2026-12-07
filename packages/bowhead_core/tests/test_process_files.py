"""Process files of a finished Turn: classification, settlement and Lead's delivered-files list.

docs/sprints/sandbox-intermediate-files-2026-12-07/detailed-design.md §3. On 116 (an observed conversation) a helper
rewrote one page 32 times without declaring it; every copy stayed a result file forever.
"""

from __future__ import annotations

import json
import shutil
import sqlite3
from contextlib import closing
from datetime import UTC, datetime, timedelta
from importlib import import_module
from pathlib import Path

import pytest
from alembic import command
from bowhead_core.artifact_store import ArtifactStore, LocalBackend
from bowhead_core.process_files import TTL, ProcessFile, SandboxOutput, classify, settle_due_turns
from bowhead_core.sqlite_domain_runtime import connect_sync
from bowhead_core.sqlite_domains import APPENDED_TABLES, DOMAIN_TARGET_FILES
from test_office_upload_confirmation_migration import _config

from bowhead_core import account_erasure

MIGRATION = import_module("bowhead_core.migrations.versions.0250_process_files")
HTML = "text/html"


def _started(step: str, *, tool: str = "python_sandbox", helper: str = "sub_a", inputs: list[str] | None = None) -> tuple[str, dict]:
    payload: dict = {"step_id": step, "tool_name": tool, "subagent_id": helper}
    if inputs is not None:
        payload["code_input"] = {"input_artifact_ids": inputs}
    return ("step_started", payload)


def _done(step: str, *outputs: dict, selected: tuple[str, list[str]] | None = None, state: str = "success") -> tuple[str, dict]:
    meta: dict = {"output_artifacts": list(outputs)}
    if selected:
        meta["artifact_presentation"] = {"origin": selected[0], "items": [{"artifact_id": aid} for aid in selected[1]]}
    return ("step_done", {"step_id": step, "state": state, "result_meta": meta})


def _out(aid: str, filename: str, mime: str = HTML, **extra) -> dict:
    return {"artifact_id": aid, "filename": filename, "mime": mime, **extra}


def _final(*card_ids: str) -> tuple[str, dict]:
    return ("lead.final.payload", {"inline_artifacts": [{"id": aid, "kind": "file"} for aid in card_ids]})


def _stored(aid: str, filename: str, mime: str = HTML, kind: str | None = "deliverable", **extra) -> SandboxOutput:
    return SandboxOutput(aid, filename, mime, kind=kind, **extra)


def _call(step: str, *outputs: dict, helper: str = "sub_a", **done) -> list[tuple[str, dict]]:
    return [_started(step, helper=helper), _done(step, *outputs, **done)]


def _by_id(found: list[ProcessFile]) -> dict[str, tuple[str, str | None]]:
    return {f.artifact_id: (f.reason, f.result_artifact_id) for f in found}


# ── classify ────────────────────────────────────────────────────────────────


def test_a_helpers_rewrites_are_superseded_by_its_newest_copy() -> None:
    events = [
        *_call("s1", _out("art_1", "page.html")),
        *_call("s2", _out("art_2", "page.html")),
        *_call("s3", _out("art_3", "page.html")),
        _final("art_3"),
    ]
    outputs = [_stored(f"art_{n}", "page.html") for n in (1, 2, 3)]
    assert _by_id(classify("completed", events, outputs)) == {"art_1": ("superseded", "art_3"), "art_2": ("superseded", "art_3")}


def test_copies_of_different_helpers_and_folders_are_separate_files() -> None:
    events = [
        *_call("s1", _out("art_a", "index.html")),
        *_call("s2", _out("art_b", "index.html"), helper="sub_b"),
        *_call("s3", _out("art_c", "index.html", path="site/a/index.html")),
        *_call("s4", _out("art_d", "index.html", path="site/b/index.html")),
    ]
    outputs = [_stored(aid, "index.html") for aid in ("art_a", "art_b", "art_c", "art_d")]
    # An aborted Turn keeps the newest copy of each file: here every copy is the only one of its file.
    assert classify("aborted", events, outputs) == []


def test_an_input_replaced_by_the_same_name_output_is_superseded() -> None:
    events = [
        *_call("s1", _out("art_old", "page.html"), helper="sub_a"),
        _started("s2", helper="sub_b", inputs=["art_old"]),
        _done("s2", _out("art_new", "page.html")),
        _final("art_new"),
    ]
    found = _by_id(classify("completed", events, [_stored("art_old", "page.html"), _stored("art_new", "page.html")]))
    assert found["art_old"][0] == "superseded"


def test_older_versions_of_a_lineage_this_turn_wrote_are_superseded() -> None:
    events = [
        *_call("s1", _out("art_v1", "deck.pptx", "application/pptx")),
        *_call("s2", _out("art_v2", "deck2.pptx", "application/pptx")),
        _final("art_v2"),
    ]
    outputs = [
        _stored("art_v1", "deck.pptx", "application/pptx", lineage_id="art_v1", version_no=1),
        _stored("art_v2", "deck2.pptx", "application/pptx", lineage_id="art_v1", version_no=2),
    ]
    assert _by_id(classify("completed", events, outputs)) == {"art_v1": ("superseded", "art_v2")}


def test_undelivered_documents_are_drafts_and_printed_output_is_run_output() -> None:
    events = [
        *_call("s1", _out("art_draft", "orig.html"), _out("art_out", "sandbox-stdout.txt", "text/plain", data_role="stdout")),
        *_call("s2", _out("art_page", "page.html")),
        _final("art_page"),
    ]
    outputs = [
        _stored("art_draft", "orig.html"),
        _stored("art_out", "sandbox-stdout.txt", "text/plain", kind="sandbox_output"),
        _stored("art_page", "page.html"),
    ]
    assert _by_id(classify("completed", events, outputs)) == {"art_draft": ("draft", "art_page"), "art_out": ("run_output", None)}


def test_the_newest_data_file_stays_run_data_and_its_older_copy_is_superseded() -> None:
    events = [*_call("s1", _out("art_c1", "monthly.csv", "text/csv")), *_call("s2", _out("art_c2", "monthly.csv", "text/csv")), _final()]
    outputs = [
        _stored("art_c1", "monthly.csv", "text/csv", kind="sandbox_output"),
        _stored("art_c2", "monthly.csv", "text/csv", kind="sandbox_output"),
    ]
    assert _by_id(classify("completed", events, outputs)) == {"art_c1": ("superseded", "art_c2")}


@pytest.mark.parametrize("status", ["aborted", "failed", "cancelled", "clarification_pending", "completed"])
def test_a_turn_without_an_answer_file_keeps_the_newest_copy_of_each_document(status: str) -> None:
    # The 116 incident: Turn 2 aborted after 32 copies of one page and single copies of others.
    events = [*_call("s1", _out("art_f1", "final.html")), *_call("s2", _out("art_f2", "final.html")), *_call("s3", _out("art_o", "orig.html"))]
    outputs = [_stored("art_f1", "final.html"), _stored("art_f2", "final.html"), _stored("art_o", "orig.html")]
    assert _by_id(classify(status, events, outputs)) == {"art_f1": ("superseded", "art_f2")}


def test_presented_files_are_results_and_unreported_files_are_left_alone() -> None:
    events = [
        *_call("s1", _out("art_a", "a.html")),
        *_call("s2", _out("art_b", "b.html", mime="text/plain")),  # reported under another type
        _started("p1", tool="present_artifacts", helper=""),
        _done("p1", _out("art_a", "a.html"), selected=("explicit_tool", ["art_a"])),
        _final(),
    ]
    outputs = [_stored("art_a", "a.html"), _stored("art_b", "b.html"), _stored("art_c", "c.html")]
    assert classify("completed", events, outputs) == []


# ── settlement on a real layout ─────────────────────────────────────────────


@pytest.fixture(scope="module")
def migrated_layout(tmp_path_factory) -> Path:
    from bowhead_cli.migrate import upgrade

    directory = tmp_path_factory.mktemp("layout")
    upgrade(f"sqlite:///{directory / 'bowhead.db'}")
    return directory


@pytest.fixture
def layout(migrated_layout: Path, tmp_path: Path) -> Path:
    target = tmp_path / "layout"
    shutil.copytree(migrated_layout, target)
    return target


def _iso(hours_ago: float) -> str:
    return (datetime.now(UTC) - timedelta(hours=hours_ago)).isoformat()


def _seed_turn(
    layout: Path, turn_id: str, status: str, events: list[tuple[str, dict]], *, session: str = "s_1", ended_hours_ago: float = 2.0
) -> None:
    with closing(connect_sync(layout / DOMAIN_TARGET_FILES["execution"])) as db:
        db.execute(
            "INSERT OR IGNORE INTO sessions(id, workspace_id, user_id, started_at, last_active_at) VALUES (?, 'ws_1', 'u_1', ?, ?)",
            (session, _iso(5), _iso(1)),
        )
        db.execute(
            "INSERT INTO turns(id, session_id, seq, user_text, started_at, ended_at, status) "
            "VALUES (?, ?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM turns WHERE session_id = ?), 'q', ?, ?, ?)",
            (turn_id, session, session, _iso(ended_hours_ago + 1), _iso(ended_hours_ago), status),
        )
        db.executemany(
            "INSERT INTO turn_events(turn_id, seq, event_type, payload_json, occurred_at) VALUES (?, ?, ?, ?, ?)",
            [(turn_id, seq, event_type, json.dumps(payload), _iso(ended_hours_ago)) for seq, (event_type, payload) in enumerate(events, 1)],
        )
        db.commit()


def _seed_files(layout: Path, turn_id: str, files: list[tuple[str, str, str]]) -> None:
    with closing(connect_sync(layout / DOMAIN_TARGET_FILES["content"])) as db:
        db.executemany(
            "INSERT INTO artifacts(id, filename, mime, size, source, path, created_at, kind, created_by, created_by_turn) "
            "VALUES (?, ?, 'text/html', 10, 'python_sandbox', ?, ?, ?, 'u_1', ?)",
            [(aid, name, f"/blob/{aid}", _iso(3), kind, turn_id) for aid, name, kind in files],
        )
        db.commit()


def _store(layout: Path) -> ArtifactStore:
    return ArtifactStore(db_path=str(layout / "bowhead.db"), backend=LocalBackend(root_dir=layout / "blob"))


def _rows(layout: Path, sql: str) -> list[tuple]:
    with closing(connect_sync(layout / DOMAIN_TARGET_FILES["content"])) as db:
        return db.execute(sql).fetchall()


@pytest.mark.integration
async def test_settlement_records_process_files_once_with_their_due_time(layout: Path) -> None:
    _seed_turn(layout, "t_done", "completed", [*_call("s1", _out("art_1", "page.html")), *_call("s2", _out("art_2", "page.html")), _final("art_2")])
    _seed_files(layout, "t_done", [("art_1", "page.html", "deliverable"), ("art_2", "page.html", "deliverable")])
    _seed_turn(layout, "t_running", "running", [*_call("s1", _out("art_r", "x.html"))])
    store = _store(layout)

    stats = await settle_due_turns(store)
    assert stats["turns"] == 1 and stats["superseded"] == 1
    (row,) = _rows(layout, "SELECT artifact_id, turn_id, session_id, owner_id, filename, reason, result_artifact_id, purge_after FROM process_files")
    assert row[:7] == ("art_1", "t_done", "s_1", "u_1", "page.html", "superseded", "art_2")
    (clock,) = _rows(layout, "SELECT clock_started_at FROM turn_file_settlements WHERE turn_id='t_done'")[0]
    assert datetime.fromisoformat(row[7]) == datetime.fromisoformat(clock) + TTL
    assert (await settle_due_turns(store))["turns"] == 0
    assert _rows(layout, "SELECT count(*) FROM process_files") == [(1,)]


@pytest.mark.integration
async def test_a_question_card_turn_waits_for_its_cards_and_starts_its_clock_at_the_answer(layout: Path) -> None:
    _seed_turn(
        layout, "t_ask", "clarification_pending", [*_call("s1", _out("art_1", "a.html")), *_call("s2", _out("art_2", "a.html"))], ended_hours_ago=5
    )
    _seed_files(layout, "t_ask", [("art_1", "a.html", "deliverable"), ("art_2", "a.html", "deliverable")])
    with closing(connect_sync(layout / DOMAIN_TARGET_FILES["execution"])) as db:
        db.execute(
            "INSERT INTO clarification_requests(request_id, turn_id, user_id, workspace_id, token, candidates_json, created_at, status) "
            "VALUES ('cr_1', 't_ask', 'u_1', 'ws_1', 'tok', '[]', ?, 'pending')",
            (_iso(5),),
        )
        db.commit()
    store = _store(layout)
    assert (await settle_due_turns(store))["turns"] == 0

    answered = _iso(1)
    with closing(connect_sync(layout / DOMAIN_TARGET_FILES["execution"])) as db:
        db.execute("UPDATE clarification_requests SET status='resolved', chosen_at=? WHERE request_id='cr_1'", (answered,))
        db.commit()
    assert (await settle_due_turns(store))["turns"] == 1
    assert _rows(layout, "SELECT clock_started_at FROM turn_file_settlements") == [(answered,)]
    assert _rows(layout, "SELECT artifact_id, reason FROM process_files") == [("art_1", "superseded")]


@pytest.mark.integration
async def test_a_legacy_turn_resumed_after_a_question_card_reads_its_answer(layout: Path) -> None:
    # The answer shows both copies. Answering the card raised the Turn's execution generation; legacy events carry none.
    events = [*_call("s1", _out("art_1", "page.html")), *_call("s2", _out("art_2", "page.html")), _final("art_1", "art_2")]
    _seed_turn(layout, "t_resumed", "completed", events)
    _seed_files(layout, "t_resumed", [("art_1", "page.html", "deliverable"), ("art_2", "page.html", "deliverable")])
    with closing(connect_sync(layout / DOMAIN_TARGET_FILES["execution"])) as db:
        db.execute("UPDATE turns SET execution_generation = 2 WHERE id = 't_resumed'")
        db.commit()

    assert (await settle_due_turns(_store(layout)))["turns"] == 1
    assert _rows(layout, "SELECT count(*) FROM process_files") == [(0,)]


@pytest.mark.integration
async def test_lead_delivered_files_leave_out_recorded_process_files(layout: Path) -> None:
    _seed_turn(layout, "t_done", "completed", [*_call("s1", _out("art_1", "page.html")), *_call("s2", _out("art_2", "page.html")), _final("art_2")])
    _seed_files(layout, "t_done", [("art_1", "page.html", "deliverable"), ("art_2", "page.html", "deliverable")])
    store = _store(layout)
    before = {a.id for a in await store.list_session_deliverables(session_id="s_1", user_id="u_1")}
    assert before == {"art_1", "art_2"}

    await settle_due_turns(store)
    after = await store.list_session_deliverables(session_id="s_1", user_id="u_1")
    assert [a.id for a in after] == ["art_2"]
    assert await store.count_session_deliverables(session_id="s_1", user_id="u_1") == 1


# ── migration ───────────────────────────────────────────────────────────────


@pytest.mark.integration
def test_upgrade_from_the_released_head_adds_the_two_tables(migrated_layout: Path, tmp_path: Path) -> None:
    path = tmp_path / "content.db"
    shutil.copyfile(migrated_layout / DOMAIN_TARGET_FILES["content"], path)
    with closing(sqlite3.connect(path)) as db:
        db.execute("DROP TABLE process_files")
        db.execute("DROP TABLE turn_file_settlements")
        db.execute("UPDATE alembic_version SET version_num=?", (MIGRATION.down_revision,))
        db.commit()
    config = _config(path, "content")
    command.upgrade(config, MIGRATION.revision)
    with closing(sqlite3.connect(path)) as db:
        names = {row[0] for row in db.execute("SELECT name FROM sqlite_master")}
        assert {"process_files", "turn_file_settlements", "idx_process_files_due"} <= names
        assert db.execute("SELECT version_num FROM alembic_version").fetchone() == (MIGRATION.revision,)


@pytest.mark.parametrize("target", ["core", "execution", "notifications"])
def test_other_targets_are_unchanged(tmp_path: Path, target: str) -> None:
    path = tmp_path / "other.db"
    with closing(sqlite3.connect(path)) as db:
        db.execute("CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL PRIMARY KEY)")
        db.execute("INSERT INTO alembic_version VALUES (?)", (MIGRATION.down_revision,))
        db.commit()
    command.upgrade(_config(path, target), MIGRATION.revision)
    with closing(sqlite3.connect(path)) as db:
        assert {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'")} == {"alembic_version"}


@pytest.mark.integration
def test_registry_and_erasure_policy_list_the_tables(migrated_layout: Path) -> None:
    policy = json.loads(Path(account_erasure.__file__).with_name("account_erasure_policy.json").read_text())["tables"]
    with closing(sqlite3.connect(migrated_layout / DOMAIN_TARGET_FILES["content"])) as db:
        for table in ("process_files", "turn_file_settlements"):
            assert APPENDED_TABLES[table] == ("content", MIGRATION.revision)
            assert policy[table]["columns"] == [row[1] for row in db.execute(f"PRAGMA table_info({table})")]
    assert policy["process_files"]["owner_columns"] == ["owner_id"]
