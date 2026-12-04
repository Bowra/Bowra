"""Each user chooses whether Coach runs the release check after writing a draft (``agent_coach_after_edit``)."""

from __future__ import annotations

from typing import TYPE_CHECKING

import pytest
from bowhead_core.user_settings_store import UserSettingsStore
from bowhead_core.user_store import User
from bowhead_gateway.agent_coach_after_edit import coach_after_edit
from bowhead_gateway.routes import user_settings
from bowhead_gateway.routes.auth import _current_user
from fastapi import FastAPI
from fastapi.testclient import TestClient

if TYPE_CHECKING:
    from pathlib import Path

pytestmark = pytest.mark.unit


@pytest.fixture
async def client(tmp_path: Path) -> TestClient:
    store = UserSettingsStore(tmp_path / "settings.db")
    await store.init()
    app = FastAPI()
    app.state.user_settings_store = store
    app.include_router(user_settings.router)
    current = {"id": "u_a"}
    app.dependency_overrides[_current_user] = lambda: User(
        id=current["id"], email=f"{current['id']}@example.test", team_id="team_1", tier="ultra", email_verified=True
    )
    test_client = TestClient(app)
    test_client.current = current  # type: ignore[attr-defined]
    return test_client


@pytest.mark.parametrize("value", ["check", "ask"])
def test_choice_is_saved(client: TestClient, value: str) -> None:
    assert client.put("/api/v1/user-settings/agent_coach_after_edit", json={"value": value}).status_code == 200
    assert client.get("/api/v1/user-settings").json()["settings"]["agent_coach_after_edit"] == value


@pytest.mark.parametrize("value", ["always", "", "Ask"])
def test_unknown_choice_is_rejected(client: TestClient, value: str) -> None:
    assert client.put("/api/v1/user-settings/agent_coach_after_edit", json={"value": value}).status_code == 400
    assert "agent_coach_after_edit" not in client.get("/api/v1/user-settings").json()["settings"]


def test_unset_means_check_after_edit() -> None:
    assert coach_after_edit(None) == "check" and coach_after_edit("ask") == "ask"
