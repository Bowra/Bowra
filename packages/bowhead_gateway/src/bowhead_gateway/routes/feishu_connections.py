"""Team-owned Feishu app configuration and provider callbacks."""

from __future__ import annotations

import json
from dataclasses import replace
from typing import Any, Literal
from urllib.parse import urlencode, urlsplit

import httpx2
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field

from bowhead_gateway.feishu.channel import FeishuChannel, security_config
from bowhead_gateway.feishu.client import FeishuAPIError, FeishuClient
from bowhead_gateway.feishu.config import FeishuAppConfig, FeishuEventIngress
from bowhead_gateway.feishu.connections import ConnectionConflict, FeishuConnection
from bowhead_gateway.feishu.security import FeishuSecurityError, extract_challenge, parse_callback_body
from bowhead_gateway.public_url import PublicEntryRequiredError, public_app_url_for_base, team_public_access_context
from bowhead_gateway.routes._deps import require_team_admin
from bowhead_gateway.routes.auth import _current_user

router = APIRouter()
ADMIN = Depends(require_team_admin)
CURRENT_USER = Depends(_current_user)
BINDING_CALLBACK = "/api/v1/integrations/feishu/binding/oauth"
PREFIX = "/api/v1/integrations/feishu/connections"


class ConnectionUpdate(BaseModel):
    revision: int = 0
    app_id: str = Field(min_length=1, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    app_secret: str | None = Field(None, max_length=4096)
    verification_token: str | None = Field(None, max_length=4096)
    encrypt_key: str | None = Field(None, max_length=4096)
    event_ingress: FeishuEventIngress = "webhook"
    group_public_answers_enabled: bool = False


class ConnectionStatus(BaseModel):
    revision: int
    enabled: bool


def channel(request: Request) -> FeishuChannel:
    runtime = getattr(request.app.state, "feishu_channel", None)
    if runtime is None:
        raise HTTPException(404, "Team-owned Feishu connections are unavailable.")
    return runtime


def view(runtime: FeishuChannel, connection: FeishuConnection | None) -> dict[str, Any]:
    if connection is None:
        return {"revision": 0, "app_id": "", "event_ingress": "webhook", "enabled": False}
    config = connection.config
    base = connection.public_base
    webhook_base = base if config.event_ingress == "webhook" else None
    worker = runtime.runtime.workers.get(connection.id)
    return {
        "revision": connection.revision,
        "app_id": config.app_id,
        "event_ingress": config.event_ingress,
        "enabled": config.enabled,
        "group_public_answers_enabled": config.group_public_answers_enabled,
        "app_secret_configured": bool(config.app_secret),
        "verification_token_configured": bool(config.verification_token),
        "encrypt_key_configured": bool(config.encrypt_key),
        "event_verified": connection.event_verified,
        "card_verified": connection.card_verified,
        "test_message_received": runtime.has_receipt(connection, "message"),
        "test_card_received": runtime.has_receipt(connection, "card"),
        "api_verified": connection.api_verified,
        "long_connection": worker[1].status if worker else None,
        "binding_callback_url": public_app_url_for_base(base, BINDING_CALLBACK) if base else None,
        "event_url": public_app_url_for_base(webhook_base, f"{PREFIX}/{connection.id}/events") if webhook_base else None,
        "card_url": public_app_url_for_base(webhook_base, f"{PREFIX}/{connection.id}/card-callback") if webhook_base else None,
    }


@router.get("/admin/connection")
async def read_connection(request: Request, admin: Any = ADMIN) -> dict[str, Any]:
    runtime = channel(request)
    team_id = str(admin.team_id)
    saved = await runtime.connections.get(team_id=team_id)
    result = view(runtime, saved)
    if saved is None and (legacy := await runtime.connections.legacy_config(team_id)):
        result.update(
            app_id=legacy.app_id,
            event_ingress=legacy.event_ingress,
            app_secret_configured=bool(legacy.app_secret),
            verification_token_configured=bool(legacy.verification_token),
            encrypt_key_configured=bool(legacy.encrypt_key),
            group_public_answers_enabled=legacy.group_public_answers_enabled,
        )
    return result


@router.patch("/admin/connection")
async def save_connection(body: ConnectionUpdate, request: Request, admin: Any = ADMIN) -> dict[str, Any]:
    runtime = channel(request)
    team_id = str(admin.team_id)
    existing = await runtime.connections.get(team_id=team_id)
    require_revision(existing, body.revision)
    if body.event_ingress == "disabled":
        raise HTTPException(422, "Choose Webhook or long connection. Use Disable to deactivate the application.")
    previous = existing.config if existing else (await runtime.connections.legacy_config(team_id) or FeishuAppConfig(enabled=False))
    same_app = body.app_id == previous.app_id
    config = FeishuAppConfig(
        app_id=body.app_id,
        app_secret=body.app_secret or (previous.app_secret if same_app else ""),
        verification_token=body.verification_token or (previous.verification_token if same_app else ""),
        encrypt_key=body.encrypt_key or (previous.encrypt_key if same_app else ""),
        event_ingress=body.event_ingress,
        enabled=previous.enabled,
        bot_open_id=previous.bot_open_id if same_app else "",
        group_public_answers_enabled=body.group_public_answers_enabled,
    )
    if not config.app_secret:
        raise HTTPException(422, "Enter the App Secret for this Feishu application.")
    try:
        public_base = (await team_public_access_context(request, team_id=team_id)).base_url
    except PublicEntryRequiredError:
        public_base = None
    if config.event_ingress == "webhook":
        if not config.verification_token or not config.encrypt_key:
            raise HTTPException(422, "Enter the Verification Token and Encrypt Key to use Webhook.")
        if not public_base or urlsplit(public_base).scheme != "https":
            raise HTTPException(422, "Open settings from the Team HTTPS entry reachable by Feishu, then save again.")
    if config.enabled and (not same_app or config.app_secret != previous.app_secret):
        config = replace(config, bot_open_id=await test_bot(runtime, config))
    saved = await persist(runtime, team_id, config, public_base, existing)
    return view(runtime, saved)


@router.patch("/admin/connection/status")
async def change_status(body: ConnectionStatus, request: Request, admin: Any = ADMIN) -> dict[str, Any]:
    runtime = channel(request)
    existing = await runtime.connections.get(team_id=str(admin.team_id))
    require_revision(existing, body.revision)
    if existing is None:
        raise HTTPException(409, "Save the Feishu application credentials first.")
    if body.enabled:
        if not existing.api_verified:
            raise HTTPException(409, "Test the Feishu application credentials before enabling it.")
        if existing.config.event_ingress == "webhook" and not (existing.event_verified and existing.card_verified):
            raise HTTPException(409, "Verify both callback addresses in the Feishu developer console before enabling the connection.")
    if existing.config.enabled != body.enabled:
        existing = await persist(runtime, existing.team_id, replace(existing.config, enabled=body.enabled), existing.public_base, existing)
    elif body.enabled:
        await runtime.reconcile(existing.id)
    return view(runtime, existing)


@router.post("/admin/connection/test")
async def test_connection(request: Request, admin: Any = ADMIN) -> dict[str, Any]:
    runtime = channel(request)
    existing = await runtime.connections.get(team_id=str(admin.team_id))
    if existing is None:
        raise HTTPException(409, "Save the application credentials before testing.")
    try:
        bot = await test_bot(runtime, existing.config)
    except HTTPException:
        await runtime.connections.verify(existing, "api", verified=False)
        raise
    await runtime.connections.verify(existing, "api", bot_open_id=bot)
    await runtime.reconcile(existing.id)
    return view(runtime, await runtime.connections.get(connection_id=existing.id))


def require_revision(connection: FeishuConnection | None, revision: int) -> None:
    if revision != (connection.revision if connection else 0):
        raise HTTPException(409, "The connection changed. Refresh its settings and apply your changes again.")


async def persist(
    runtime: FeishuChannel, team_id: str, config: FeishuAppConfig, base: str | None, existing: FeishuConnection | None
) -> FeishuConnection:
    try:
        saved = await runtime.connections.save(team_id, config, base, existing)
    except ConnectionConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    try:
        await runtime.reconcile(saved.id)
    except TimeoutError as exc:
        raise HTTPException(503, str(exc)) from exc
    return saved


async def test_bot(runtime: FeishuChannel, config: FeishuAppConfig) -> str:
    from bowhead_gateway.feishu.connections import StaticFeishuConfig

    client = FeishuClient(StaticFeishuConfig(config), base_url=runtime.base_url, max_retries=0)
    try:
        return await client.bot_open_id()
    except (FeishuAPIError, httpx2.HTTPError, ValueError) as exc:
        raise HTTPException(502, "Feishu rejected the bot check. Check App ID, App Secret, bot capability, and application availability.") from exc
    finally:
        await client.aclose()


@router.post("/connections/{connection_id}/events")
async def receive_event(connection_id: str, request: Request) -> dict[str, Any]:
    return await receive_webhook(connection_id, request, kind="event")


@router.post("/connections/{connection_id}/card-callback")
async def receive_card(connection_id: str, request: Request) -> dict[str, Any]:
    return await receive_webhook(connection_id, request, kind="card")


async def receive_webhook(connection_id: str, request: Request, *, kind: str) -> dict[str, Any]:
    runtime = channel(request)
    connection = await runtime.connections.get(connection_id=connection_id)
    if connection is None or connection.config.event_ingress != "webhook":
        raise HTTPException(404, "This Feishu Webhook is unavailable.")
    raw_body = bytearray()
    async for chunk in request.stream():
        raw_body.extend(chunk)
        if len(raw_body) > 1024 * 1024:
            raise HTTPException(413, "Feishu callback exceeds the supported request size.")
    try:
        body = parse_callback_body(
            raw_body=bytes(raw_body),
            headers=dict(request.headers),
            config=security_config(connection.config),
            allow_unsigned_challenge=True,
        )
        if challenge := extract_challenge(body):
            await runtime.connections.verify(connection, kind)
            return {"challenge": challenge}
        if not isinstance(body, dict) or "encrypt" not in json.loads(raw_body):
            raise ValueError("Expected an encrypted Feishu callback.")
        header = body.get("header")
        event_type = header.get("event_type") if isinstance(header, dict) else None
        if (event_type == "card.action.trigger") != (kind == "card"):
            raise ValueError("Unexpected Feishu callback type.")
        return await runtime.receive(connection, body)
    except (FeishuSecurityError, ValueError) as exc:
        raise HTTPException(403, "Feishu callback verification failed. Check the application, URL and callback credentials.") from exc


class BindingProofRequest(BaseModel):
    method: Literal["bot", "oauth"] = "bot"


class BindingRemoval(BaseModel):
    version: str


@router.get("/admin/connection/bindings")
async def list_bindings(request: Request, admin: Any = ADMIN) -> list[dict[str, str | bool | None]]:
    runtime = channel(request)
    connection = await runtime.connections.get(team_id=str(admin.team_id))
    if connection is None:
        return []
    rows = await request.app.state.feishu_event_store.list_team_bindings(connection.team_id, scope(connection))
    return [
        {"user_id": user_id, "name": name or user_id, "email": email, "version": version, "invalid": invalid}
        for user_id, name, email, version, invalid in rows
    ]


@router.post("/admin/connection/bindings/{user_id}/unbind")
async def unbind(user_id: str, body: BindingRemoval, request: Request, admin: Any = ADMIN) -> dict[str, bool]:
    runtime = channel(request)
    connection = await runtime.connections.get(team_id=str(admin.team_id))
    if connection is None or not await request.app.state.feishu_event_store.unbind_team_member(scope(connection), user_id, body.version):
        raise HTTPException(409, "The binding changed. Refresh the members list and try again.")
    return {"ok": True}


def scope(connection: FeishuConnection) -> str:
    return f"{connection.id}:{connection.config.app_id}:"


@router.post("/bindings/{session_id}/proof")
async def binding_proof(session_id: str, body: BindingProofRequest, request: Request, user: Any = CURRENT_USER) -> dict[str, str]:
    runtime = channel(request)
    store = request.app.state.feishu_event_store
    session = await store.get_binding_session(session_id)
    if session is None:
        raise HTTPException(404, "Open a new binding request from the Feishu bot.")
    connection = await runtime.connections.get(connection_id=session.tenant_key.split(":", 1)[0])
    if (
        connection is None
        or not connection.config.enabled
        or not session.tenant_key.startswith(scope(connection))
        or not await request.app.state.user_store.user_has_active_team_membership(user.id, connection.team_id)
    ):
        raise HTTPException(403, "Sign in as an active member of the Team connected to this Feishu app.")
    redirect_uri = None
    if body.method == "oauth":
        if not connection.public_base:
            raise HTTPException(409, "Use the bot confirmation option or ask your administrator to configure an authorization URL.")
        redirect_uri = public_app_url_for_base(connection.public_base, BINDING_CALLBACK)
    proof = await store.prepare_binding_proof(session_id, user.id, redirect_uri)
    if proof is None:
        raise HTTPException(409, "Open a new binding request from the Feishu bot.")
    if redirect_uri is None:
        return {"command": f"/bind {proof}"}
    params = urlencode({"client_id": connection.config.app_id, "redirect_uri": redirect_uri, "state": proof})
    return {"authorization_url": f"{runtime.base_url.rstrip('/')}/open-apis/authen/v1/authorize?{params}"}


@router.get("/binding/oauth")
async def finish_oauth(request: Request, state: str = "", code: str = "", user: Any = CURRENT_USER) -> RedirectResponse:
    runtime = channel(request)
    store = request.app.state.feishu_event_store
    found = await store.find_binding_proof(state, user_id=user.id)
    if not found:
        raise HTTPException(400, "This authorization expired. Start binding again from the Feishu bot.")
    session, redirect_uri = found
    connection = await runtime.connections.get(connection_id=session.tenant_key.split(":", 1)[0])
    if connection is None or not connection.config.enabled or not session.tenant_key.startswith(scope(connection)) or redirect_uri is None:
        raise HTTPException(409, "The Feishu connection changed. Start binding again from the bot.")
    if not await store.claim_oauth_binding(session.id, state, user.id):
        raise HTTPException(400, "This authorization was already used. Start binding again from the Feishu bot.")
    base = redirect_uri.removesuffix(BINDING_CALLBACK)
    result_url = public_app_url_for_base(base, f"/me/integrations/feishu/bind/?session={session.id}")
    try:
        if not code:
            return RedirectResponse(f"{result_url}&error=authorization", status_code=303)
        try:
            profile = await feishu_profile(runtime, connection.config, redirect_uri, code)
        except HTTPException:
            return RedirectResponse(f"{result_url}&error=authorization", status_code=303)
        if profile.get("open_id") != session.open_id or profile.get("tenant_key") != session.tenant_key.split(":", 2)[2]:
            return RedirectResponse(f"{result_url}&error=authorization", status_code=303)
        if not await store.redeem_binding_proof(session, state, connection.team_id, oauth=True):
            return RedirectResponse(f"{result_url}&error=authorization", status_code=303)
        return RedirectResponse(result_url, status_code=303)
    finally:
        await store.invalidate_oauth_binding(session.id, state)


async def feishu_profile(runtime: FeishuChannel, config: FeishuAppConfig, redirect_uri: str, code: str) -> dict[str, Any]:
    try:
        async with httpx2.AsyncClient(timeout=10) as client:
            base = runtime.base_url.rstrip("/")
            token = await client.post(
                f"{base}/open-apis/authen/v2/oauth/token",
                json={
                    "grant_type": "authorization_code",
                    "client_id": config.app_id,
                    "client_secret": config.app_secret,
                    "code": code,
                    "redirect_uri": redirect_uri,
                },
            )
            token.raise_for_status()
            access_token = token.json()["access_token"]
            result = await client.get(f"{base}/open-apis/authen/v1/user_info", headers={"Authorization": f"Bearer {access_token}"})
            result.raise_for_status()
            profile = result.json()["data"]
    except (httpx2.HTTPError, ValueError, KeyError) as exc:
        raise HTTPException(502, "Feishu could not verify your account. Try again or confirm in the bot.") from exc
    if not isinstance(profile, dict):
        raise HTTPException(502, "Feishu did not return the member identity. Try again or confirm in the bot.")
    return profile
