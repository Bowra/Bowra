"""Durable request admission and worker ownership in the split layout."""

from __future__ import annotations

import asyncio
import json
from datetime import UTC, datetime, timedelta

import anyio
import pytest
from bowhead_core.session_store import SessionStore
from bowhead_core.space_deletion import SpaceDeletionWorker, request_space_deletion
from bowhead_core.space_erasure import erase_space_domain_rows, freeze_space_rows
from bowhead_core.space_governance import SpaceGovernanceError
from bowhead_core.sqlite_domain_runtime import connect
from bowhead_core.sqlite_domains import domain_database_path
from bowhead_core.user_store import UserStore
from test_sqlite_domain_stores import domain_directory as domain_directory


async def test_expired_archive_request_coalesces_and_survives_worker_restart(domain_directory):
    users = UserStore(domain_directory / "bowhead.db")
    team = await users.create_team(name="Space Deletion", max_seats=10)
    owner = await users.create_user(team_id=team.id, email="space-deletion-owner@example.test", password="Unused-password!")
    await users.set_team_creator(team.id, owner.id)
    first = await users.create_governed_workspace(team_id=team.id, actor_user_id=owner.id, name="Same name")
    second = await users.create_governed_workspace(team_id=team.id, actor_user_id=owner.id, name="Same name")
    sessions = SessionStore(users.db_path)
    await sessions.ensure_session(session_id="s_remove_space", workspace_id=first["workspace_id"], user_id=owner.id)
    await sessions.record_turn(turn_id="t_remove_space", session_id="s_remove_space", user_text="Target Space data")
    await sessions.ensure_session(session_id="s_keep_space", workspace_id=second["workspace_id"], user_id=owner.id)
    await sessions.record_turn(turn_id="t_keep_space", session_id="s_keep_space", user_text="Independent Space data")
    workspace_id = first["workspace_id"]
    args = {"team_id": team.id, "actor_id": owner.id, "workspace_id": workspace_id}
    with pytest.raises(SpaceGovernanceError, match="workspace_not_archived"):
        await request_space_deletion(users, **args)

    archived = await users.archive_governed_workspace(
        team_id=team.id, actor_user_id=owner.id, workspace_id=workspace_id, expected_revision=first["revision"]
    )
    async with (
        connect(users.db_path) as db,
        db.execute("SELECT archived_at FROM space_archive_clock WHERE workspace_id=?", (workspace_id,)) as cursor,
    ):
        timestamp = datetime.fromisoformat((await cursor.fetchone())[0])
    with pytest.raises(SpaceGovernanceError, match="workspace_archive_retention"):
        await request_space_deletion(users, **args, now=timestamp + timedelta(days=30))
    request_time = timestamp + timedelta(days=30, seconds=1)
    receipts = await asyncio.gather(*[request_space_deletion(users, **args, now=request_time) for _ in range(2)])
    assert receipts == ["pending", "pending"]
    with pytest.raises(SpaceGovernanceError, match="workspace_deletion_pending"):
        await users.restore_governed_workspace(
            team_id=team.id, actor_user_id=owner.id, workspace_id=workspace_id, expected_revision=archived["revision"]
        )

    async with connect(users.db_path) as db:
        await db.execute("BEGIN IMMEDIATE")
        await freeze_space_rows(db, workspace_id, retained_artifacts=set())
        async with db.execute(
            "SELECT table_name, json_extract(row_key,'$[0]') FROM space_deletion_rows "
            "WHERE workspace_id=? AND table_name IN ('sessions','turns') ORDER BY table_name",
            (workspace_id,),
        ) as cursor:
            assert await cursor.fetchall() == [("sessions", "s_remove_space"), ("turns", "t_remove_space")]
        await db.rollback()

    async def unexpected_cleanup(*_):
        pytest.fail("An ineligible Space reached cleanup")

    with pytest.raises(SpaceGovernanceError, match="workspace_archive_retention"):
        await request_space_deletion(users, **args)
    await SpaceDeletionWorker(users, unexpected_cleanup).run_once()
    async with connect(users.db_path) as db:
        async with db.execute("SELECT failure_json,next_attempt_at FROM space_deletion_jobs WHERE workspace_id=?", (workspace_id,)) as cursor:
            rejection, retry_at = await cursor.fetchone()
            assert json.loads(rejection)["code"] == "workspace_archive_retention"
            assert retry_at is None
        assert await sessions.get_turn("t_remove_space") is not None
        await db.execute(
            "UPDATE space_archive_clock SET archived_at=? WHERE workspace_id=?", ((datetime.now(UTC) - timedelta(days=31)).isoformat(), workspace_id)
        )
        await db.commit()
    assert await request_space_deletion(users, **args) == "pending"

    started = anyio.Event()
    release = anyio.Event()
    calls = []

    async def interrupted(space_id: str, team_id: str):
        calls.append((space_id, team_id))
        started.set()
        await release.wait()
        raise RuntimeError("Simulated worker interruption")

    async with anyio.create_task_group() as tasks:
        tasks.start_soon(SpaceDeletionWorker(users, interrupted).run_once)
        await started.wait()
        await SpaceDeletionWorker(users, interrupted).run_once()
        release.set()
    assert calls == [(workspace_id, team.id)]
    assert await request_space_deletion(users, **args, now=request_time) == "pending"

    async def finish(space_id: str, team_id: str):
        calls.append((space_id, team_id))
        async with connect(users.db_path) as db:
            await db.execute("BEGIN IMMEDIATE")
            primary = await freeze_space_rows(db, space_id, retained_artifacts=set())
            await db.commit()
        for domain in ("execution", "core"):
            async with connect(domain_database_path(users.db_path, domain)) as db:
                await db.execute("PRAGMA foreign_keys=ON")
                await db.execute("BEGIN IMMEDIATE")
                await erase_space_domain_rows(db, space_id, primary, domain=domain)
                if domain == "core":
                    await db.execute("DELETE FROM space_deletion_rows WHERE workspace_id=?", (space_id,))
                await db.commit()

    worker = SpaceDeletionWorker(users, finish)
    await worker.run_once()
    await worker.run_once()
    assert calls == [(workspace_id, team.id)] * 2
    assert await request_space_deletion(users, **args, now=request_time) == "completed"
    assert await users.get_workspace(workspace_id) is None
    assert await users.get_workspace(second["workspace_id"]) is not None
    assert await sessions.get_turn("t_remove_space") is None
    assert await sessions.get_turn("t_keep_space") is not None
