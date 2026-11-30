"""Storage capacity is shared across producers and follows physical removal."""

import asyncio
import sqlite3
from dataclasses import replace
from pathlib import Path

import pytest
from alembic import command
from bowhead_core.artifact_store import Artifact, ArtifactStore, LocalBackend
from bowhead_core.execution_limits import SETTINGS_KEY, defaults
from bowhead_core.member_storage import MemberStorageError
from bowhead_core.sqlite_domain_upgrade import SOURCE_REVISION
from bowhead_core.team_settings_store import TeamSettingsStore
from bowhead_core.user_store import UserStore
from test_office_upload_confirmation_migration import _config

_REVISION = "0242_member_storage"
_PREVIOUS = "0241_local_directory"
_GIB = 1024**3


@pytest.mark.integration
@pytest.mark.asyncio
async def test_upload_and_generation_compete_for_storage_until_permanent_removal(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    path = tmp_path / "quota.sqlite"
    command.upgrade(_config(path), SOURCE_REVISION)
    users = UserStore(str(path))
    await users.initialize()
    team = await users.create_team(name="Storage team", max_seats=5)
    user = await users.create_user(team_id=team.id, email="member@storage.example", password="Passw0rd!")
    backend = LocalBackend(tmp_path / "blobs")
    store = ArtifactStore(str(path), backend)
    await store.initialize()
    old = await store.put_bytes(content=b"legacy", filename="existing.csv", mime="text/csv", created_by=user.id)
    with sqlite3.connect(path) as db:
        # Model an existing large file without transferring a GiB in this transaction test.
        db.execute("UPDATE artifacts SET size=? WHERE id=?", (_GIB - 4, old.id))
    config = _config(path, "content")
    command.stamp(config, _PREVIOUS)
    command.upgrade(config, _REVISION)
    command.upgrade(config, _REVISION)
    store = ArtifactStore(str(path), backend)
    policy = replace(defaults(), member_storage_pro_gib=1).to_json()
    await TeamSettingsStore(path).set(team.id, SETTINGS_KEY, policy, user.id)

    async def save(source: str) -> Artifact:
        return await store.put_bytes(content=b"abc", filename=f"{source}.csv", mime="text/csv", created_by=user.id, source=source)

    results = await asyncio.gather(save("upload"), save("python_sandbox"), return_exceptions=True)
    accepted = [result for result in results if isinstance(result, Artifact)]
    refused = [result for result in results if isinstance(result, MemberStorageError)]
    assert len(accepted) == len(refused) == 1, results
    assert refused[0].code == "file_storage_quota_exceeded"
    assert refused[0].details["remaining_bytes"] == 1
    assert len(list(backend.root_dir.iterdir())) == 2

    assert await store.soft_delete(old.id, user_id=user.id)
    assert (await store.storage_usage(user.id, None))["used_bytes"] == _GIB - 1
    assert await store.restore(old.id, user_id=user.id)
    with pytest.raises(MemberStorageError, match="file_storage_quota_exceeded"):
        await save("upload")
    assert await store.soft_delete(old.id, user_id=user.id)
    assert await store.purge_now([old.id], user_id=user.id) == 1
    assert (await store.storage_usage(user.id, None))["remaining_bytes"] == _GIB - 3
    assert (await save("python_sandbox")).size == 3

    with sqlite3.connect(path) as db:
        assert not db.execute("SELECT artifact_id FROM member_storage_reservations").fetchall()
        db.execute("UPDATE users SET tier='ultra' WHERE id=?", (user.id,))
    usage = await store.storage_usage(user.id, None)
    assert usage and usage["limit_bytes"] == 50 * _GIB and usage["used_bytes"] == 6
