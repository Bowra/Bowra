"""Revision 0257 adds the Home timeline tables to core and an Agent-use index to execution only."""

import json
import sqlite3
from pathlib import Path

from alembic import command
from bowhead_core.sqlite_domains import APPENDED_TABLES, DOMAIN_TABLES
from test_office_upload_confirmation_migration import _config

from bowhead_core import account_erasure

REVISION = "0257_home_timeline"
PREVIOUS = "0256_feishu_login"
TABLES = ("home_timeline_item", "home_timeline_text")


def _tables(path: Path) -> set[str]:
    with sqlite3.connect(path) as db:
        return {row[0] for row in db.execute("SELECT name FROM sqlite_schema WHERE type='table'")}


def test_core_gets_both_tables_matching_the_erasure_policy(tmp_path: Path) -> None:
    path = tmp_path / "core.db"
    config = _config(path)
    command.stamp(config, PREVIOUS)
    command.upgrade(config, REVISION)
    command.upgrade(config, REVISION)
    policy = json.loads(Path(account_erasure.__file__).with_name("account_erasure_policy.json").read_text())["tables"]
    with sqlite3.connect(path) as db:
        for table in TABLES:
            assert [row[1] for row in db.execute("SELECT * FROM pragma_table_info(?)", (table,))] == policy[table]["columns"]
            assert policy[table]["owner_columns"] == ["user_id"]
        indexes = {row[0] for row in db.execute("SELECT name FROM sqlite_schema WHERE type='index' AND tbl_name='home_timeline_item'")}
    assert "idx_home_timeline_item_dismiss" in indexes
    for table in TABLES:
        assert table in DOMAIN_TABLES["core"]
        assert APPENDED_TABLES[table] == ("core", REVISION)


def test_text_status_is_limited_to_the_three_outcomes(tmp_path: Path) -> None:
    path = tmp_path / "core.db"
    config = _config(path)
    command.stamp(config, PREVIOUS)
    command.upgrade(config, REVISION)
    with sqlite3.connect(path) as db:
        db.execute(
            "INSERT INTO home_timeline_text (user_id, item_key, locale, candidate_digest, status, created_at) "
            "VALUES ('u', 'run:1', 'en-US', 'd', 'written', '2026-12-12T00:00:00+00:00')"
        )
        try:
            db.execute(
                "INSERT INTO home_timeline_text (user_id, item_key, locale, candidate_digest, status, created_at) "
                "VALUES ('u', 'run:2', 'en-US', 'd', 'pending', '2026-12-12T00:00:00+00:00')"
            )
        except sqlite3.IntegrityError:
            pass
        else:
            raise AssertionError("an unknown text status was accepted")


def test_execution_gets_only_the_agent_use_index(tmp_path: Path) -> None:
    path = tmp_path / "execution.db"
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE turn_agent_binding (turn_id TEXT PRIMARY KEY, user_id TEXT, created_at TEXT)")
    config = _config(path, "execution")
    command.stamp(config, PREVIOUS)
    command.upgrade(config, REVISION)
    with sqlite3.connect(path) as db:
        indexes = {row[0] for row in db.execute("SELECT name FROM sqlite_schema WHERE type='index' AND tbl_name='turn_agent_binding'")}
        columns = [row[2] for row in db.execute("PRAGMA index_info('idx_turn_agent_binding_user_created')")]
    assert "idx_turn_agent_binding_user_created" in indexes
    assert columns == ["user_id", "created_at"]
    assert not set(TABLES) & _tables(path)


def test_other_targets_are_untouched(tmp_path: Path) -> None:
    path = tmp_path / "files.db"
    config = _config(path, "files")
    command.stamp(config, PREVIOUS)
    command.upgrade(config, REVISION)
    assert not set(TABLES) & _tables(path)
