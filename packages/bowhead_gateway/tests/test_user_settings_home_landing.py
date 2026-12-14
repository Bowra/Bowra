"""The pinned start page (home-feed PRD FR1–FR4) is one account setting, so every browser opens the same page.

``home_landing_page`` is ``home`` or ``feed`` (unset = home); ``home_landing_intro`` is ``dismissed`` once the
explanation card is closed. ``/me`` reports both only while 动态 exists.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

import pytest
from bowhead_core.user_settings_store import UserSettingsStore
from bowhead_core.user_store import User
from bowhead_gateway.routes import auth, user_settings
from bowhead_gateway.routes.auth import _current_user
from fastapi import FastAPI
from fastapi.testclient import TestClient

if TYPE_CHECKING:
    from pathlib import Path


@pytest.fixture
async def store(tmp_path: Path) -> UserSettingsStore:
    settings = UserSettingsStore(tmp_path / "settings.db")
    await settings.init()
    return settings


@pytest.fixture
def client(store: UserSettingsStore) -> TestClient:
    app = FastAPI()
    app.state.user_settings_store = store
    app.include_router(user_settings.router)
    app.dependency_overrides[_current_user] = lambda: User(id="u_a", email="u_a@example.test", team_id="team_1", tier="ultra", email_verified=True)
    return TestClient(app)


@pytest.mark.parametrize(("key", "value"), [("home_landing_page", "feed"), ("home_landing_page", "home"), ("home_landing_intro", "dismissed")])
def test_the_pin_and_the_card_are_kept_on_the_account(client: TestClient, key: str, value: str) -> None:
    assert client.put(f"/api/v1/user-settings/{key}", json={"value": value}).status_code == 200
    assert client.get("/api/v1/user-settings").json()["settings"][key] == value


@pytest.mark.parametrize(("key", "value"), [("home_landing_page", "dashboard"), ("home_landing_page", "Feed"), ("home_landing_intro", "seen")])
def test_an_unknown_value_is_refused_and_nothing_is_kept(client: TestClient, key: str, value: str) -> None:
    response = client.put(f"/api/v1/user-settings/{key}", json={"value": value})

    assert response.status_code == 400
    assert key in response.json()["detail"]
    assert key not in client.get("/api/v1/user-settings").json()["settings"]


class _Request:
    def __init__(self, store: object) -> None:
        self.app = type("App", (), {"state": type("State", (), {"user_settings_store": store})()})()


async def test_me_reads_the_pin_with_home_as_the_default(store: UserSettingsStore) -> None:
    assert await auth._home_landing(_Request(store), "u_a") == {"page": "home", "intro_dismissed": False}

    await store.set("u_a", "home_landing_page", "feed")
    await store.set("u_a", "home_landing_intro", "dismissed")
    assert await auth._home_landing(_Request(store), "u_a") == {"page": "feed", "intro_dismissed": True}


async def test_an_unreadable_pin_opens_home_without_the_card() -> None:
    class Broken:
        async def get(self, user_id: str, key: str) -> str | None:
            raise OSError("database is locked")

    assert await auth._home_landing(_Request(Broken()), "u_a") is None
    assert await auth._home_landing(_Request(None), "u_a") is None
