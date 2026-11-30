"""Upgrade deployed WeCom authorization state without dropping active associations."""

import json
import sqlite3
from importlib import import_module
from pathlib import Path

from alembic import command
from test_office_upload_confirmation_migration import _config

from bowhead_core import account_erasure

REVISION = "0243_wecom_binding_revocation"
PREVIOUS = "0242_member_storage"


def test_wecom_revocation_migration_preserves_existing_state(tmp_path: Path) -> None:
    path = tmp_path / "core.db"
    config = _config(path)
    binding_schema = import_module("bowhead_core.migrations.versions.0236_wecom_integration")
    with sqlite3.connect(path) as db:
        for statement in binding_schema.DDL:
            db.execute(statement)
        db.execute("INSERT INTO wecom_oauth_states VALUES ('state','app','browser',1,'https://example.test/oauth','member',100)")
        db.execute("INSERT INTO wecom_bindings VALUES ('app','member','user','fingerprint',200,'ws_existing')")
    command.stamp(config, PREVIOUS)
    command.upgrade(config, REVISION)
    command.upgrade(config, REVISION)
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT * FROM wecom_oauth_states").fetchone() == (
            "state",
            "app",
            "browser",
            1,
            "https://example.test/oauth",
            "member",
            100,
            0,
        )
        assert db.execute("SELECT * FROM wecom_bindings").fetchone() == ("app", "member", "user", "fingerprint", 200, "ws_existing")
        assert db.execute("SELECT * FROM wecom_binding_revocations").fetchall() == []
        policy = json.loads(Path(account_erasure.__file__).with_name("account_erasure_policy.json").read_text())["tables"]
        for (table,) in db.execute("SELECT name FROM sqlite_schema WHERE type='table' AND name GLOB 'wecom_*'"):
            assert [row[1] for row in db.execute("SELECT * FROM pragma_table_info(?)", (table,))] == policy[table]["columns"]
        assert policy["wecom_binding_revocations"]["owner_columns"] == ["user_id"]
