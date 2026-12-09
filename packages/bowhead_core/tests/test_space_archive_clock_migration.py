"""Historical archive dates are filled only when absent."""

import sqlite3
from datetime import UTC, datetime
from importlib import import_module
from pathlib import Path

import anyio
from alembic import command
from alembic.config import Config
from bowhead_core.sqlite_domain_runtime import connect
from bowhead_core.user_store import UserStore
from test_sqlite_domain_stores import domain_directory as domain_directory

from bowhead_core import migrations


async def test_upgrade_starts_the_clock_only_for_undated_archives(domain_directory):
    revision = import_module("bowhead_core.migrations.versions.0253_archive_clock_backfill")
    path = domain_directory / "bowhead.db"
    config = Config()
    config.set_main_option("script_location", str(Path(migrations.__file__).parent))
    config.set_main_option("sqlalchemy.url", f"sqlite:///{path}")
    config.attributes["bowhead_target"] = "core"
    await anyio.to_thread.run_sync(command.stamp, config, revision.down_revision)
    users = UserStore(path)
    missing = await users.create_local_workspace(team_id="team_1", name="Undated", creator_user_id="u_1")
    dated = await users.create_local_workspace(team_id="team_1", name="Dated", creator_user_id="u_1")
    for space_id in (missing, dated):
        assert await users.set_workspace_status(team_id="team_1", workspace_id=space_id, status="archived")
    old = "2026-01-01T00:00:00Z"
    async with connect(path) as db:
        await db.execute("DELETE FROM space_archive_clock WHERE workspace_id=?", (missing,))
        await db.execute("UPDATE space_archive_clock SET archived_at=? WHERE workspace_id=?", (old, dated))
        await db.commit()

    before = datetime.now(UTC)
    await anyio.to_thread.run_sync(command.upgrade, config, revision.revision)
    with sqlite3.connect(path) as db:
        clocks = dict(db.execute("SELECT workspace_id, archived_at FROM space_archive_clock"))
    assert clocks.keys() == {dated, missing}
    assert clocks[dated] == old
    assert before.replace(microsecond=0) <= datetime.fromisoformat(clocks[missing]) <= datetime.now(UTC)
