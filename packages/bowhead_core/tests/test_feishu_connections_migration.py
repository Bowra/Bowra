"""Preserve legacy Feishu binding sessions through the Team connection migration."""

import json
import sqlite3
from pathlib import Path

from alembic import command
from test_office_upload_confirmation_migration import _config

from bowhead_core import account_erasure

REVISION = "0244_feishu_connections"
PREVIOUS = "0243_wecom_binding_revocation"


def test_feishu_connections_migration_preserves_existing_binding_session(tmp_path: Path) -> None:
    db_path = tmp_path / "core.db"
    config = _config(db_path)
    with sqlite3.connect(db_path) as db:
        db.execute(
            """CREATE TABLE feishu_binding_sessions(
                   id TEXT PRIMARY KEY, tenant_key TEXT, open_id TEXT, union_id TEXT, email TEXT, chat_id TEXT,
                   source_message_id TEXT, state TEXT, bound_user_id TEXT, expires_at TEXT,
                   created_at TEXT, updated_at TEXT, completed_at TEXT)"""
        )
        db.execute("INSERT INTO feishu_binding_sessions (id,state) VALUES ('legacy','pending')")
    command.stamp(config, PREVIOUS)
    command.upgrade(config, REVISION)
    command.upgrade(config, REVISION)
    policy = json.loads(Path(account_erasure.__file__).with_name("account_erasure_policy.json").read_text())["tables"]
    with sqlite3.connect(db_path) as db:
        assert db.execute("SELECT id,state,proof_digest,redirect_uri FROM feishu_binding_sessions").fetchone() == (
            "legacy",
            "pending",
            None,
            None,
        )
        for table in ("feishu_binding_sessions", "feishu_connections", "feishu_inbox"):
            assert [row[1] for row in db.execute("SELECT * FROM pragma_table_info(?)", (table,))] == policy[table]["columns"]


def test_feishu_connections_migration_before_first_gateway_start(tmp_path: Path) -> None:
    db_path = tmp_path / "core.db"
    config = _config(db_path)
    command.stamp(config, PREVIOUS)
    command.upgrade(config, REVISION)
    with sqlite3.connect(db_path) as db:
        assert db.execute("SELECT proof_digest,redirect_uri FROM feishu_binding_sessions").fetchall() == []


def test_feishu_binding_revocations_are_appended_to_core_only(tmp_path: Path) -> None:
    revision = "0245_feishu_binding_revocations"
    for target in ("core", "files"):
        path = tmp_path / f"{target}.db"
        config = _config(path, target)
        command.stamp(config, REVISION)
        command.upgrade(config, revision)
        command.upgrade(config, revision)
        with sqlite3.connect(path) as db:
            columns = [row[1] for row in db.execute("PRAGMA table_info(feishu_binding_revocations)")]
            assert columns == (["tenant_key", "open_id", "user_id"] if target == "core" else [])


def test_space_intro_upgrade_leaves_existing_messaging_bindings_quiet(tmp_path: Path) -> None:
    path = tmp_path / "core.db"
    config = _config(path)
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE feishu_user_bindings (tenant_key TEXT, open_id TEXT, bowhead_user_id TEXT)")
        db.execute("CREATE TABLE wecom_bindings (connection_id TEXT, member_id TEXT, user_id TEXT)")
        db.execute("INSERT INTO feishu_user_bindings VALUES ('tenant', 'open', 'user')")
        db.execute("INSERT INTO wecom_bindings VALUES ('connection', 'member', 'user')")
    command.stamp(config, "0246_wecom_login")
    command.upgrade(config, "0247_im_space_intro")
    command.upgrade(config, "0247_im_space_intro")
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT * FROM feishu_user_bindings").fetchone() == ("tenant", "open", "user", 0)
        assert db.execute("SELECT * FROM wecom_bindings").fetchone() == ("connection", "member", "user", 0)
