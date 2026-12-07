"""Lead's scheduled_job_create creates through the Scheduled tasks page's creation path.

Both entry points call ``routes.scheduled.create_owner_job``, so a job made in chat stores the same
snapshots and passes the same checks as one made on the page.
"""

from __future__ import annotations

import sqlite3
from types import SimpleNamespace

import pytest
from bowhead_core.scheduled_job_tool import ScheduledJobCreateRefused, _handler
from bowhead_core.scheduled_store import ScheduledJobStore
from bowhead_core.user_store import UserStore
from fastapi import FastAPI


class _PersonalSkills:
    def __init__(self, rows: dict[tuple[str, str], SimpleNamespace]) -> None:
        self._rows = rows

    async def get(self, *, user_id: str, name: str) -> SimpleNamespace | None:
        return self._rows.get((user_id, name))


class _PublicEntries:
    def __init__(self, team_id: str) -> None:
        self._team_id = team_id

    async def get(self, entry_id: str) -> SimpleNamespace:
        return SimpleNamespace(id=entry_id, status="active", team_id=self._team_id)


class _DatarcMemory:
    async def get_datarc_workspace(self, _user_id: str, _scope: object) -> dict[str, str]:
        return {"id": "dp_retail"}


@pytest.fixture
async def creator_app(tmp_path, monkeypatch: pytest.MonkeyPatch):
    user_store = UserStore(tmp_path / "creator.db")
    await user_store.initialize()
    team = await user_store.create_team(name="Creator Team")
    owner = await user_store.create_user(team_id=team.id, email="owner@example.com", password="StrongPass123!")
    outsider = await user_store.create_user(team_id=team.id, email="outsider@example.com", password="StrongPass123!")
    await user_store.set_team_creator(team.id, owner.id)
    workspace_id = await user_store.create_local_workspace(team_id=team.id, name="Retail", creator_user_id=owner.id)
    scheduled_store = ScheduledJobStore(str(user_store.db_path))
    await scheduled_store.initialize()
    # recipe_ref is added by a later migration; the transitional schema lacks it.
    with sqlite3.connect(str(user_store.db_path)) as conn:
        conn.execute("ALTER TABLE scheduled_jobs ADD COLUMN recipe_ref TEXT")
        conn.commit()

    from bowhead_gateway.routes import scheduled

    from bowhead_gateway import datarc_context

    async def _binding(_app: object, team_id: str | None) -> SimpleNamespace | None:
        return SimpleNamespace(team_id=team_id, connection_id="dc_1") if team_id else None

    monkeypatch.setattr(datarc_context, "resolve_team_datarc_binding", _binding)
    monkeypatch.setattr(scheduled, "current_public_access_context", lambda: SimpleNamespace(entry_id="pe_browser"))

    skill_dir = tmp_path / "weekly-report"
    skill_dir.mkdir()
    (skill_dir / "SKILL.md").write_text(
        "---\nname: weekly-report\ndescription: weekly\nversion: 1.0.0\n---\n\n1. Read\n2. Report\n",
        encoding="utf-8",
    )

    app = FastAPI()
    app.state.user_store = user_store
    app.state.scheduled_store = scheduled_store
    app.state.user_memory_store = _DatarcMemory()
    app.state.public_entry_store = _PublicEntries(team.id)
    app.state.skill_instance_store = _PersonalSkills(
        {(owner.id, "weekly-report"): SimpleNamespace(source_path=str(skill_dir), description="weekly", enabled=True)},
    )
    return SimpleNamespace(
        app=app,
        create=scheduled.scheduled_job_creator(app),
        store=scheduled_store,
        owner=owner.id,
        outsider=outsider.id,
        workspace_id=workspace_id,
    )


def _fields(env: SimpleNamespace, **overrides: object) -> dict[str, object]:
    fields: dict[str, object] = {
        "user_id": env.owner,
        "workspace_id": env.workspace_id,
        "name": "Monthly review",
        "cron": "0 9 1 * *",
        "query": "Review last month",
        "tz": "Asia/Shanghai",
        "session_strategy": "fresh",
        "notify_channels": {},
        "recipe_ref": None,
    }
    fields.update(overrides)
    return fields


@pytest.mark.asyncio
async def test_chat_created_job_keeps_the_page_snapshots(creator_app) -> None:
    job = await creator_app.create(**_fields(creator_app))

    stored = await creator_app.store.get(job.id)
    assert stored.datarc_workspace_id == "dp_retail"
    assert stored.public_entry_id == "pe_browser"
    assert stored.next_run_at is not None


@pytest.mark.asyncio
async def test_tool_reads_back_the_job_the_shared_path_stored(creator_app) -> None:
    ctx = SimpleNamespace(
        scheduled_job_creator=creator_app.create,
        user_id=creator_app.owner,
        workspace_id=creator_app.workspace_id,
    )

    result = await _handler({"name": "Monthly review", "query": "Review last month", "cron": "0 9 1 * *", "tz": "Asia/Shanghai"}, ctx)

    assert result["ok"] is True
    assert result["human_schedule"] == "每月 1 日 09:00"
    stored = await creator_app.store.get(result["job_id"])
    assert stored.datarc_workspace_id == "dp_retail"
    assert result["next_run_at"] == stored.next_run_at


@pytest.mark.asyncio
async def test_member_without_space_write_access_is_refused(creator_app) -> None:
    with pytest.raises(ScheduledJobCreateRefused) as refused:
        await creator_app.create(**_fields(creator_app, user_id=creator_app.outsider))

    assert refused.value.code == "ws_access_denied"
    assert await creator_app.store.list_for_user(user_id=creator_app.outsider) == []


@pytest.mark.asyncio
async def test_unlicensed_team_is_refused(creator_app, monkeypatch: pytest.MonkeyPatch) -> None:
    from bowhead_gateway.routes import scheduled

    async def _denied(_team_id: str) -> bool:
        return False

    monkeypatch.setattr(scheduled, "feature_license_checker", lambda _app, _feature: _denied)

    with pytest.raises(ScheduledJobCreateRefused) as refused:
        await creator_app.create(**_fields(creator_app))

    assert refused.value.code == "feature_unlicensed"
    assert await creator_app.store.list_for_user(user_id=creator_app.owner) == []


@pytest.mark.asyncio
async def test_saved_workflow_is_bound(creator_app) -> None:
    job = await creator_app.create(**_fields(creator_app, recipe_ref={"form": "personal_skill", "id_or_name": "weekly-report"}))

    assert job.recipe_ref and "weekly-report" in job.recipe_ref


@pytest.mark.asyncio
async def test_made_up_workflow_name_refuses_the_whole_task(creator_app) -> None:
    """A wrong workflow would run unattended as the owner, so nothing is created."""
    from bowhead_core.error_catalog import default_error_catalog_dir, load_error_catalog

    creator_app.app.state.error_catalog = load_error_catalog(default_error_catalog_dir())

    with pytest.raises(ScheduledJobCreateRefused) as refused:
        await creator_app.create(**_fields(creator_app, recipe_ref={"form": "personal_skill", "id_or_name": "guessed-workflow"}))

    assert refused.value.code == "scheduled_recipe_lost"
    assert refused.value.message.startswith("The workflow")
    assert await creator_app.store.list_for_user(user_id=creator_app.owner) == []


@pytest.mark.asyncio
async def test_invalid_field_names_the_field_without_its_value(creator_app) -> None:
    with pytest.raises(ScheduledJobCreateRefused) as refused:
        await creator_app.create(**_fields(creator_app, name="x" * 61))

    assert refused.value.code == "scheduled_job_create_failed"
    assert "name" in refused.value.message
    assert "x" * 61 not in refused.value.message
