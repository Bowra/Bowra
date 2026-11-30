"""Unit tests for the team settings integration overview."""

from types import SimpleNamespace

import pytest
from bowhead_gateway.feishu.config import FeishuAppConfig
from bowhead_gateway.routes import integration_overview
from bowhead_gateway.routes._deps import require_team_admin
from fastapi import FastAPI
from fastapi.testclient import TestClient


class _SlackStore:
    async def by_team(self, team_id: str) -> SimpleNamespace:
        assert team_id == "team_a"
        return SimpleNamespace(status="enabled")


class _TeamsStore:
    async def get_connection_for_team(self, team_id: str) -> SimpleNamespace:
        assert team_id == "team_a"
        return SimpleNamespace(status="draft")


class _FeishuConnections:
    async def get(self, *, team_id: str) -> SimpleNamespace | None:
        if team_id == "team_a":
            return SimpleNamespace(
                config=FeishuAppConfig(enabled=True),
                event_verified=True,
                card_verified=True,
                api_verified=True,
            )
        return None


@pytest.mark.unit
async def test_overview_only_marks_enabled_healthy_connections_connected() -> None:
    request = SimpleNamespace(
        app=SimpleNamespace(
            state=SimpleNamespace(
                deployment_mode="local",
                feishu_channel=SimpleNamespace(connections=_FeishuConnections()),
                slack_store=_SlackStore(),
                teams_store=_TeamsStore(),
            )
        )
    )

    result = await integration_overview.overview(request, SimpleNamespace(team_id="team_a"))

    assert [item.model_dump() for item in result.items] == [
        {"provider": "feishu", "available": True, "configured": True, "enabled": True, "healthy": True},
        {"provider": "slack", "available": True, "configured": True, "enabled": True, "healthy": True},
        {"provider": "teams", "available": True, "configured": True, "enabled": False, "healthy": False},
        {"provider": "wecom", "available": False, "configured": False, "enabled": False, "healthy": False},
    ]


@pytest.mark.unit
def test_overview_route_only_reads_feishu_connection_for_the_current_team() -> None:
    app = FastAPI()
    app.include_router(integration_overview.router)
    app.state.deployment_mode = "saas"
    app.state.feishu_channel = SimpleNamespace(connections=_FeishuConnections())
    app.dependency_overrides[require_team_admin] = lambda: SimpleNamespace(team_id="team_b")

    response = TestClient(app).get("/api/v1/team-settings/integrations/overview")

    assert response.status_code == 200, response.text
    items = {item["provider"]: item for item in response.json()["items"]}
    assert items["feishu"] == {
        "provider": "feishu",
        "available": True,
        "configured": False,
        "enabled": False,
        "healthy": False,
    }
    assert items["slack"]["available"] is False
    assert items["teams"]["available"] is False
