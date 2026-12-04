"""The Datarc workspace a query result file was read from (migration 0248).

docs/sprints/datarc-source-labels-2026-11-30/tech-design.md §3.1–§3.2: the content target gains two
write-once columns, the account erasure policy reviews them, and the store records them on insert.
"""

from __future__ import annotations

import json
import shutil
import sqlite3
from contextlib import closing
from importlib import import_module
from pathlib import Path

import aiosqlite
import pytest
from alembic import command
from bowhead_core.artifact_store import ArtifactStore, LocalBackend, datarc_workspace_label
from bowhead_core.sqlite_domains import APPENDED_COLUMNS, DOMAIN_TARGET_FILES, appended_columns
from test_office_upload_confirmation_migration import _config

from bowhead_core import account_erasure

MIGRATION = import_module("bowhead_core.migrations.versions.0248_artifact_datarc_source")
SOURCE = {"tool": "datarc", "context_id": "318", "context_name": "电商销售场景"}


@pytest.fixture(scope="module")
def migrated_content(tmp_path_factory) -> Path:
    """A fresh domain layout at the chain head; tests copy its content file."""
    from bowhead_cli.migrate import upgrade

    directory = tmp_path_factory.mktemp("sqlite")
    upgrade(f"sqlite:///{directory / 'bowhead.db'}")
    return directory / DOMAIN_TARGET_FILES["content"]


def _columns(path: Path) -> list[str]:
    with closing(sqlite3.connect(path)) as db:
        return [row[1] for row in db.execute("PRAGMA table_info(artifacts)")]


@pytest.mark.integration
def test_upgrade_from_the_released_head_adds_write_once_columns(migrated_content, tmp_path) -> None:
    path = tmp_path / "content.db"
    shutil.copyfile(migrated_content, path)
    with closing(sqlite3.connect(path)) as db:
        # Rewind the copy to the released head 0247.
        db.execute("DROP TRIGGER trg_artifact_datarc_source_immutable")
        for column, _declaration in MIGRATION.COLUMNS:
            db.execute(f"ALTER TABLE artifacts DROP COLUMN {column}")
        db.execute("UPDATE alembic_version SET version_num=?", (MIGRATION.down_revision,))
        db.commit()
    config = _config(path, "content")
    command.upgrade(config, MIGRATION.revision)
    with closing(sqlite3.connect(path)) as db:
        schema = dict(db.execute("SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'"))
    command.upgrade(config, MIGRATION.revision)
    with closing(sqlite3.connect(path)) as db:
        assert dict(db.execute("SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'")) == schema
        assert db.execute("SELECT version_num FROM alembic_version").fetchone() == (MIGRATION.revision,)
    assert _columns(path)[-2:] == ["datarc_workspace_id", "datarc_workspace_name"]
    assert "trg_artifact_datarc_source_immutable" in schema


@pytest.mark.parametrize("target", ["core", "execution", "notifications"])
def test_other_targets_are_unchanged(tmp_path, target) -> None:
    path = tmp_path / "other.db"
    with closing(sqlite3.connect(path)) as db:
        db.execute("CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL PRIMARY KEY)")
        db.execute("INSERT INTO alembic_version VALUES (?)", (MIGRATION.down_revision,))
        db.commit()
    command.upgrade(_config(path, target), MIGRATION.revision)
    with closing(sqlite3.connect(path)) as db:
        assert {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'")} == {"alembic_version"}
        assert db.execute("SELECT version_num FROM alembic_version").fetchone() == (MIGRATION.revision,)


def test_the_recorded_workspace_cannot_change(tmp_path) -> None:
    with closing(sqlite3.connect(tmp_path / "trigger.db")) as db:
        db.execute("CREATE TABLE artifacts (id TEXT PRIMARY KEY, filename TEXT, datarc_workspace_id TEXT, datarc_workspace_name TEXT)")
        db.execute(MIGRATION.SOURCE_IMMUTABLE)
        db.execute("INSERT INTO artifacts VALUES ('art_labelled', 'data.csv', '318', '电商销售场景'), ('art_plain', 'up.csv', NULL, NULL)")
        # Other columns, and writing the same value again, stay allowed.
        db.execute("UPDATE artifacts SET filename='renamed.csv', datarc_workspace_id='318' WHERE id='art_labelled'")
        for statement in (
            "UPDATE artifacts SET datarc_workspace_id='1' WHERE id='art_labelled'",
            "UPDATE artifacts SET datarc_workspace_name='商超零售场景' WHERE id='art_labelled'",
            "UPDATE artifacts SET datarc_workspace_id=NULL WHERE id='art_labelled'",
            "UPDATE artifacts SET datarc_workspace_id='1' WHERE id='art_plain'",
        ):
            with pytest.raises(sqlite3.IntegrityError, match="artifact_datarc_source_immutable"):
                db.execute(statement)


@pytest.mark.integration
def test_registry_and_erasure_policy_list_the_columns(migrated_content) -> None:
    assert APPENDED_COLUMNS["artifacts"][-1] == ((tuple(column for column, _declaration in MIGRATION.COLUMNS)), MIGRATION.revision)
    assert appended_columns("artifacts") == ("version_of", "lineage_id", "version_no", "datarc_workspace_id", "datarc_workspace_name")
    policy = json.loads(Path(account_erasure.__file__).with_name("account_erasure_policy.json").read_text())["tables"]["artifacts"]
    assert policy["columns"] == _columns(migrated_content)
    assert "datarc_workspace_id" not in policy["owner_columns"]


async def _store(tmp_path: Path, *, with_columns: bool) -> ArtifactStore:
    """The frozen legacy layout, with the 0248 columns appended as the content target has them."""
    store = ArtifactStore(db_path=str(tmp_path / "art.db"), backend=LocalBackend(root_dir=tmp_path / "blob"))
    await store.initialize()
    if with_columns:
        async with aiosqlite.connect(store.db_path) as db:
            for column, declaration in MIGRATION.COLUMNS:
                await db.execute(f"ALTER TABLE artifacts ADD COLUMN {column} {declaration}")
            await db.execute(MIGRATION.SOURCE_IMMUTABLE)
            await db.commit()
    return store


async def _put(store: ArtifactStore, source=SOURCE):
    return await store.put_bytes(
        content=b"a,b\n1,2\n", filename="data.csv", mime="text/csv", source="bi_fetch_rows", created_by="u", session_id="s1", datarc_source=source
    )


@pytest.mark.asyncio
async def test_a_query_result_records_its_workspace_and_older_files_stay_unlabelled(tmp_path) -> None:
    store = ArtifactStore(db_path=str(tmp_path / "art.db"), backend=LocalBackend(root_dir=tmp_path / "blob"))
    await store.initialize()
    older = await _put(store, None)
    store = await _store(tmp_path, with_columns=True)
    written = await _put(store)
    assert (written.datarc_workspace_id, written.datarc_workspace_name) == ("318", "电商销售场景")
    read = await store.get(written.id)
    assert (read.datarc_workspace_id, read.datarc_workspace_name) == ("318", "电商销售场景")
    assert datarc_workspace_label(read) == "电商销售场景"
    # No backfill: a file written before the columns existed stays unlabelled.
    assert datarc_workspace_label(await store.get(older.id)) == ""


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("source", "expected"),
    [
        ({"tool": "datarc", "context_id": "1", "context_name": ""}, ("1", None)),
        ({"tool": "datarc", "context_id": "", "context_name": "商超零售场景"}, (None, None)),
        (None, (None, None)),
    ],
)
async def test_a_source_without_a_name_or_id(tmp_path, source, expected) -> None:
    store = await _store(tmp_path, with_columns=True)
    read = await store.get((await _put(store, source)).id)
    assert (read.datarc_workspace_id, read.datarc_workspace_name) == expected
    assert datarc_workspace_label(read) == (expected[0] or "")


@pytest.mark.asyncio
async def test_the_frozen_legacy_layout_drops_the_source(tmp_path) -> None:
    store = await _store(tmp_path, with_columns=False)
    written = await _put(store)
    assert (written.datarc_workspace_id, written.datarc_workspace_name) == (None, None)
    read = await store.get(written.id)
    assert (read.datarc_workspace_id, read.datarc_workspace_name) == (None, None)
