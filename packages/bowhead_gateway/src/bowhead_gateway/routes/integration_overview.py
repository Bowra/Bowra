"""Team-admin integration overview used by the settings landing page."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel

from bowhead_gateway.routes._deps import require_team_admin

router = APIRouter(prefix="/api/v1/team-settings/integrations", tags=["team-settings"])
TEAM_ADMIN_DEP = Depends(require_team_admin)


class IntegrationOverviewItem(BaseModel):
    provider: str
    available: bool
    configured: bool
    enabled: bool
    healthy: bool


class IntegrationOverview(BaseModel):
    items: list[IntegrationOverviewItem]


@router.get("/overview", response_model=IntegrationOverview)
async def overview(
    request: Request,
    admin: Any = TEAM_ADMIN_DEP,
) -> IntegrationOverview:
    """Return only the state needed to sort integration cards.

    Credentials and callback URLs remain exclusively in each provider's admin
    endpoint.  Slack is intentionally unavailable outside local deployments.
    """
    channel = getattr(request.app.state, "feishu_channel", None)
    connection = await channel.connections.get(team_id=str(admin.team_id)) if channel is not None else None
    feishu_configured = connection is not None
    feishu_enabled = bool(connection and connection.config.enabled)
    feishu_healthy = False
    if connection and connection.config.enabled and connection.api_verified:
        if connection.config.event_ingress == "webhook":
            feishu_healthy = connection.event_verified and connection.card_verified
        else:
            worker = channel.runtime.workers.get(connection.id)
            feishu_healthy = bool(worker and worker[1].status["phase"] == "connected")

    slack_available = getattr(request.app.state, "deployment_mode", "saas") == "local"
    slack_connection = None
    if slack_available:
        slack_store = getattr(request.app.state, "slack_store", None)
        if slack_store is not None:
            slack_connection = await slack_store.by_team(str(admin.team_id))

    teams_store = getattr(request.app.state, "teams_store", None)
    teams_connection = await teams_store.get_connection_for_team(str(admin.team_id)) if teams_store is not None else None

    wecom_store = getattr(request.app.state, "wecom_store", None)
    wecom = await wecom_store.connection(team_id=str(admin.team_id)) if wecom_store is not None else None

    return IntegrationOverview(
        items=[
            IntegrationOverviewItem(
                provider="feishu",
                available=True,
                configured=feishu_configured,
                enabled=feishu_enabled,
                healthy=feishu_healthy,
            ),
            IntegrationOverviewItem(
                provider="slack",
                available=slack_available,
                configured=slack_connection is not None,
                enabled=bool(slack_connection and slack_connection.status == "enabled"),
                healthy=bool(slack_connection and slack_connection.status == "enabled"),
            ),
            IntegrationOverviewItem(
                provider="teams",
                available=teams_store is not None,
                configured=teams_connection is not None,
                enabled=bool(teams_connection and teams_connection.status == "enabled"),
                healthy=bool(teams_connection and teams_connection.status == "enabled"),
            ),
            IntegrationOverviewItem(
                provider="wecom",
                available=wecom_store is not None,
                configured=wecom is not None,
                enabled=bool(wecom and wecom.enabled),
                healthy=bool(wecom and wecom.enabled and wecom.api_verified and wecom.callback_verified),
            ),
        ],
    )
