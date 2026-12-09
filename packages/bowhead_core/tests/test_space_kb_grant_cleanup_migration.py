"""Upgrade old Space deletion receipts and frozen cleanup plans."""

from contextlib import closing
from importlib import import_module
from pathlib import Path

from alembic import command
from alembic.config import Config
from bowhead_core.sqlite_domain_runtime import connect_sync
from test_sqlite_domain_stores import domain_directory as domain_directory

from bowhead_core import migrations


def test_upgrade_cleans_already_deleted_spaces_and_repairs_sealed_plans(domain_directory):
    revision = import_module("bowhead_core.migrations.versions.0255_space_kb_grant_cleanup")
    path = domain_directory / "bowhead.db"
    config = Config()
    config.set_main_option("script_location", str(Path(migrations.__file__).parent))
    config.set_main_option("sqlalchemy.url", f"sqlite:///{path}")
    config.attributes["bowhead_target"] = "core"
    command.stamp(config, revision.down_revision)
    with closing(connect_sync(path)) as db, db:
        db.executemany(
            "INSERT INTO workspaces(id,team_id,name,status,created_at,updated_at) VALUES (?,'team_1',?,'archived','t','t')",
            [("ws_sealed", "Sealed"), ("ws_queued", "Queued")],
        )
        db.executemany(
            "INSERT INTO space_deletion_jobs(workspace_id,team_id,requested_by,requested_at,state,plan_sealed) VALUES (?,'team_1','u_1','t',?,?)",
            [("ws_deleted", "completed", 1), ("ws_missing_receipt", "running", 1), ("ws_sealed", "pending", 1), ("ws_queued", "pending", 0)],
        )
        db.executemany(
            "INSERT INTO resource_grants(id,team_id,resource_kind,resource_id,principal_type,principal_id,permission,effect,created_at,updated_at) "
            "VALUES (?,'team_1','kb_scope',?,'user','u_1','read','allow','t','t')",
            [
                ("grant_deleted", "workspace:ws_deleted"),
                ("grant_deleted_legacy", "space:ws_deleted"),
                ("grant_missing_receipt", "workspace:ws_missing_receipt"),
                ("grant_sealed", "space:ws_sealed"),
                ("grant_queued", "workspace:ws_queued"),
                ("grant_active", "workspace:ws_1"),
                ("grant_team", "team:team_1"),
            ],
        )

    command.upgrade(config, revision.revision)

    with closing(connect_sync(path)) as db:
        assert {row[0] for row in db.execute("SELECT id FROM resource_grants")} == {
            "grant_sealed",
            "grant_queued",
            "grant_active",
            "grant_team",
        }
        assert db.execute("SELECT workspace_id,table_name,row_key FROM space_deletion_rows").fetchall() == [
            ("ws_sealed", "resource_grants", '["grant_sealed"]')
        ]
