"""Team-owned Feishu app configuration and provider callbacks."""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import re
import secrets
import sqlite3
from dataclasses import replace
from typing import Any, Literal
from urllib.parse import parse_qs, urlencode, urlsplit

import httpx2
from bowhead_core.language_context import _normalize_accept_language
from bowhead_core.session_path import session_path
from bowhead_core.space_governance import SpaceOperation
from bowhead_core.sqlite_capacity import SQLiteCapacityError
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse, PlainTextResponse, RedirectResponse, Response
from pydantic import BaseModel, Field

from bowhead_gateway.access_context import build_access_context_for_user_from_request
from bowhead_gateway.feishu.channel import FeishuChannel, security_config
from bowhead_gateway.feishu.client import FeishuAPIError, FeishuClient
from bowhead_gateway.feishu.config import FeishuAppConfig, FeishuEventIngress
from bowhead_gateway.feishu.connections import RESULT_OPEN, ConnectionConflict, FeishuConnection
from bowhead_gateway.feishu.security import FeishuSecurityError, extract_challenge, parse_callback_body
from bowhead_gateway.feishu.store import FeishuTurnLink
from bowhead_gateway.im.error_messages import im_interface_message
from bowhead_gateway.post_login_hooks import schedule_post_login_hooks
from bowhead_gateway.public_entry_context import _cookie_values, current_public_access_context, current_request_public_access_context
from bowhead_gateway.public_url import (
    PublicEntryRequiredError,
    oauth_return_path,
    public_app_url_for_base,
    restore_oauth_public_access_context,
    team_public_access_context,
)
from bowhead_gateway.routes._deps import require_team_admin
from bowhead_gateway.routes.auth import _current_user, _email_verify_required, _issue_token_pair, _multi_team_authz_enabled, _safe_next_path
from bowhead_gateway.routes.oauth import _consume_state_snapshot, _store_state

router = APIRouter()
ADMIN = Depends(require_team_admin)
CURRENT_USER = Depends(_current_user)
FEISHU_OAUTH_CALLBACK = "/api/v1/integrations/feishu/binding/oauth"
PREFIX = "/api/v1/integrations/feishu/connections"
_LOGIN_START = "/api/v1/integrations/feishu/login/start"
_RESULT_HEADERS = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}
_STATE_TTL_SECONDS = 600
logger = logging.getLogger(__name__)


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


class LoginStatus(BaseModel):
    revision: int = Field(description="Revision of the saved team Feishu connection.")
    login_revision: int = Field(description="Revision of the current Feishu sign-in setting.")
    allowed: bool = Field(description="Allow active members of this Team to use Feishu to sign in to Bowhead.")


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
        "binding_callback_url": public_app_url_for_base(base, FEISHU_OAUTH_CALLBACK) if base else None,
        "login_public_base": base if base and base.startswith("https://") else None,
        "login_allowed": connection.login_allowed,
        "login_revision": connection.login_revision,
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


@router.patch("/admin/connection/login")
async def change_login_status(body: LoginStatus, request: Request, admin: Any = ADMIN) -> dict[str, Any]:
    runtime = channel(request)
    connection = await runtime.connections.get(team_id=str(admin.team_id))
    if connection is None or (body.revision, body.login_revision) != (connection.revision, connection.login_revision):
        raise HTTPException(409, {"code": "feishu_login_settings_changed"})
    if body.allowed:
        if not connection.config.enabled or not connection.api_verified:
            raise HTTPException(409, {"code": "feishu_login_application_disabled"})
        if not connection.public_base or not connection.public_base.startswith("https://"):
            raise HTTPException(409, {"code": "feishu_login_https_required"})
    try:
        return view(runtime, await runtime.connections.set_login_allowed(connection, body.allowed))
    except ConnectionConflict as exc:
        raise HTTPException(409, {"code": "feishu_login_settings_changed"}) from exc
    except (sqlite3.Error, SQLiteCapacityError) as exc:
        raise HTTPException(503, {"code": "feishu_login_unavailable"}) from exc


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


def _result_error(request: Request, status: int, reason: str) -> PlainTextResponse:
    locale = request.cookies.get("NEXT_LOCALE") or _normalize_accept_language(request.headers.get("accept-language"))
    code = f"feishu_result_{reason}"
    return PlainTextResponse(im_interface_message(code, locale), status_code=status, headers={**_RESULT_HEADERS, "X-Bowhead-Error-Code": code})


async def _result_target(runtime: FeishuChannel, turn_id: str) -> tuple[FeishuTurnLink, FeishuConnection] | None:
    link = await runtime.app.state.feishu_event_store.get_turn_link(turn_id)
    if link is None:
        return None
    connection = await runtime.connections.get(connection_id=link.tenant_key.split(":", 1)[0])
    if connection is None or not connection.config.enabled or not link.tenant_key.startswith(scope(connection)):
        return None
    return link, connection


def _team_oauth_callback_uri(connection: FeishuConnection) -> str | None:
    base = connection.public_base
    address = current_request_public_access_context()
    if not base or not base.startswith("https://") or address is None:
        return None
    pinned = urlsplit(base)
    if address.origin != f"{pinned.scheme}://{pinned.netloc}" or (address.prefix_known and address.base_url != base):
        return None
    return public_app_url_for_base(base, FEISHU_OAUTH_CALLBACK)


def _browser_state_key(state: str, browser: str) -> str:
    # A callback without the browser's PKCE verifier cannot consume this state.
    return hashlib.sha256(f"{state}:{browser}".encode()).hexdigest()


async def _begin_browser_oauth(
    runtime: FeishuChannel,
    connection: FeishuConnection,
    callback: str,
    *,
    kind: Literal["result", "login"],
    continuation: str,
    tenant: str | None = None,
) -> Response:
    state = f"{kind}.{secrets.token_hex(24)}"
    browser = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(browser.encode()).digest()).rstrip(b"=").decode()
    await _store_state(runtime.connections.db_path, _browser_state_key(state, browser), f"feishu-{kind}", continuation, redirect_uri=callback)
    params = {
        "client_id": connection.config.app_id,
        "response_type": "code",
        "redirect_uri": callback,
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    if tenant is not None:
        params["target_tenant"] = tenant
    url = f"https://accounts.feishu.cn/open-apis/authen/v1/authorize?{urlencode(params)}"
    response: Response = (
        RedirectResponse(url, status_code=303, headers=_RESULT_HEADERS)
        if kind == "result"
        else JSONResponse({"redirect_url": url}, headers=_RESULT_HEADERS)
    )
    response.set_cookie(
        f"bowhead_feishu_{kind}_{state}",
        browser,
        max_age=_STATE_TTL_SECONDS,
        secure=True,
        httponly=True,
        samesite="lax",
        path=urlsplit(callback).path,
    )
    return response


async def _consume_browser_oauth(
    request: Request, runtime: FeishuChannel, kind: Literal["result", "login"], state: str
) -> tuple[str, str, str, str] | None:
    if not re.fullmatch(rf"{kind}\.[0-9a-f]{{48}}", state):
        return None
    cookie = f"bowhead_feishu_{kind}_{state}"
    values = _cookie_values(request.scope, cookie)
    if len(values) != 1 or not re.fullmatch(r"[A-Za-z0-9_-]{64}", values[0]):
        return None
    valid, destination, _, _, _, callback = await _consume_state_snapshot(
        runtime.connections.db_path, _browser_state_key(state, values[0]), f"feishu-{kind}", server_continuation=True
    )
    return (destination, callback, cookie, values[0]) if valid and destination and callback else None


@router.get(RESULT_OPEN.removeprefix("/api/v1/integrations/feishu"))
async def open_result(request: Request, turn: str = "", report: bool = False) -> Response:
    try:
        runtime = channel(request)
        target = await _result_target(runtime, turn) if 0 < len(turn) <= 128 else None
        if target is None:
            return _result_error(request, 404, "unavailable")
        link, connection = target
        callback = _team_oauth_callback_uri(connection)
        if callback is None:
            return _result_error(request, 409, "entry")
        params = urlencode({"turn": turn, "report": int(report), "revision": connection.revision})
        return await _begin_browser_oauth(
            runtime, connection, callback, kind="result", continuation=f"{RESULT_OPEN}?{params}", tenant=link.tenant_key.split(":", 2)[2]
        )
    except (HTTPException, sqlite3.Error, SQLiteCapacityError):
        return _result_error(request, 503, "service")


async def _finish_result_oauth(request: Request, background_tasks: BackgroundTasks, state: str, code: str) -> Response:
    try:
        runtime = channel(request)
        pending = await _consume_browser_oauth(request, runtime, "result", state)
        if pending is None:
            return _result_error(request, 400, "expired")
        destination, callback, cookie, verifier = pending
        response = await _finish_result(request, background_tasks, runtime, destination, callback, code, verifier)
        response.delete_cookie(cookie, secure=True, httponly=True, path=urlsplit(callback).path)
        return response
    except (HTTPException, sqlite3.Error, SQLiteCapacityError):
        return _result_error(request, 503, "service")


async def _finish_result(
    request: Request, background_tasks: BackgroundTasks, runtime: FeishuChannel, destination: str, callback: str, code: str, verifier: str
) -> Response:
    params = parse_qs(urlsplit(destination).query)
    target = await _result_target(runtime, params["turn"][0])
    if target is None:
        return _result_error(request, 404, "unavailable")
    link, connection = target
    if callback != _team_oauth_callback_uri(connection) or params["revision"][0] != str(connection.revision):
        return _result_error(request, 409, "entry")
    if not code:
        return _result_error(request, 401, "denied")
    try:
        profile = await feishu_profile(runtime, connection.config, callback, code, code_verifier=verifier)
    except HTTPException:
        return _result_error(request, 502, "provider")
    if profile.get("open_id") != link.sender_open_id or profile.get("tenant_key") != link.tenant_key.split(":", 2)[2]:
        return _result_error(request, 403, "identity")
    users = request.app.state.user_store
    store = request.app.state.feishu_event_store
    binding = await store.get_binding(tenant_key=link.tenant_key, open_id=link.sender_open_id)
    if binding is None or binding.created_at != link.meta.get("binding_version"):
        return _result_error(request, 403, "binding")
    user = await users.get_user(binding.bowhead_user_id)
    session = await request.app.state.orchestrator.session_store.get_session(link.session_id)
    if user is None or user.status != "active" or (_email_verify_required() and not user.email_verified):
        return _result_error(request, 403, "access")
    if session is None or session.deleted_at is not None or session.user_id != user.id:
        return _result_error(request, 403, "access")
    try:
        await build_access_context_for_user_from_request(
            request, user_id=user.id, workspace_id=session.workspace_id, operation=SpaceOperation.READ_HISTORY, expected_team_id=connection.team_id
        )
    except HTTPException as exc:
        return _result_error(request, exc.status_code, "service" if exc.status_code >= 500 else "access")
    restore_oauth_public_access_context(callback, callback_path=FEISHU_OAUTH_CALLBACK)
    path = session_path(link.session_id)
    if params.get("report") == ["1"]:
        path += "?report=1"
    response = RedirectResponse(public_app_url_for_base(callback.removesuffix(FEISHU_OAUTH_CALLBACK), path), status_code=303, headers=_RESULT_HEADERS)
    _, refresh = await _issue_token_pair(user, request, response, users)
    current_connection = await runtime.connections.get(connection_id=connection.id)
    if current_connection is None or not current_connection.config.enabled or current_connection.revision != connection.revision:
        await users.revoke_refresh_token(refresh)
        return _result_error(request, 409, "entry")
    current_binding = await store.get_binding(tenant_key=link.tenant_key, open_id=link.sender_open_id)
    if current_binding is None or (current_binding.bowhead_user_id, current_binding.created_at) != (user.id, binding.created_at):
        await users.revoke_refresh_token(refresh)
        return _result_error(request, 403, "binding")
    await schedule_post_login_hooks(background_tasks, request, user=user, team_id=connection.team_id, auth_method="oauth:feishu")
    return response


async def _login_connection(request: Request, runtime: FeishuChannel) -> FeishuConnection | None:
    address = current_request_public_access_context()
    if address is None or not address.origin.startswith("https://"):
        return None
    entry = current_public_access_context()
    team_id = entry.team_id if entry and entry.entry_id and entry.base_url == address.base_url else None
    return await runtime.connections.login_connection(address.base_url, team_id)


async def team_login_available(request: Request) -> bool:
    runtime = getattr(request.app.state, "feishu_channel", None)
    try:
        return runtime is not None and await _login_connection(request, runtime) is not None
    except (sqlite3.Error, SQLiteCapacityError, ValueError, KeyError):
        return False


@router.post(_LOGIN_START.removeprefix("/api/v1/integrations/feishu"))
async def open_login(request: Request, next_path: str = Query("/", alias="next")) -> Response:
    try:
        runtime = channel(request)
        connection = await _login_connection(request, runtime)
        callback = _team_oauth_callback_uri(connection) if connection else None
        if connection is not None and callback is not None:
            params = urlencode(
                {
                    "connection": connection.id,
                    "revision": connection.revision,
                    "login_revision": connection.login_revision,
                    "next": _safe_next_path(next_path) or "/",
                }
            )
            return await _begin_browser_oauth(runtime, connection, callback, kind="login", continuation=f"{_LOGIN_START}?{params}")
    except (HTTPException, sqlite3.Error, SQLiteCapacityError, ValueError, KeyError):
        raise HTTPException(503, {"code": "feishu_login_unavailable"}) from None
    raise HTTPException(409, {"code": "feishu_login_unavailable"})


def _login_error(code: str, next_path: str = "/") -> RedirectResponse:
    logger.info("feishu.login_rejected code=%s", code)
    query = urlencode({"oauth_error": code, "oauth_provider": "feishu", "feishu_auto": "off", "next": next_path})
    return RedirectResponse(oauth_return_path(f"/login/?{query}", callback_path=FEISHU_OAUTH_CALLBACK), status_code=303, headers=_RESULT_HEADERS)


async def _finish_login_oauth(request: Request, background_tasks: BackgroundTasks, state: str, code: str) -> Response:
    next_path = "/"
    try:
        runtime = channel(request)
        pending = await _consume_browser_oauth(request, runtime, "login", state)
        if pending is None:
            return _login_error("oauth_state_invalid")
        destination, callback, cookie, verifier = pending
        params = parse_qs(urlsplit(destination).query)
        next_path = _safe_next_path(params["next"][0]) or "/"
        connection = await runtime.connections.get(connection_id=params["connection"][0])
        if connection and callback == _team_oauth_callback_uri(connection):
            restore_oauth_public_access_context(callback, callback_path=FEISHU_OAUTH_CALLBACK)
        selected = await _login_connection(request, runtime)
        if (
            selected is None
            or connection is None
            or selected != connection
            or callback != _team_oauth_callback_uri(connection)
            or params["revision"] != [str(connection.revision)]
            or params["login_revision"] != [str(connection.login_revision)]
        ):
            response = _login_error("feishu_login_unavailable", next_path)
        elif not code:
            response = _login_error("oauth_authorization_incomplete", next_path)
        else:
            response = await _complete_team_login(request, background_tasks, runtime, connection, callback, code, verifier, next_path)
        response.delete_cookie(cookie, secure=True, httponly=True, path=urlsplit(callback).path)
        return response
    except (HTTPException, sqlite3.Error, SQLiteCapacityError, ValueError, KeyError):
        return _login_error("feishu_login_unavailable", next_path)


async def _complete_team_login(
    request: Request,
    background_tasks: BackgroundTasks,
    runtime: FeishuChannel,
    connection: FeishuConnection,
    callback: str,
    code: str,
    verifier: str,
    next_path: str,
) -> Response:
    try:
        profile = await feishu_profile(runtime, connection.config, callback, code, code_verifier=verifier)
    except HTTPException:
        return _login_error("feishu_login_provider", next_path)
    open_id, tenant = profile.get("open_id"), profile.get("tenant_key")
    if not all(isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,128}", value) for value in (open_id, tenant)):
        return _login_error("feishu_login_provider", next_path)

    store = request.app.state.feishu_event_store
    users = request.app.state.user_store
    tenant_key = scope(connection) + tenant
    binding = await store.get_binding(tenant_key=tenant_key, open_id=open_id)
    if binding is None:
        try:
            emails = await runtime.bridge(connection).client.get_user_emails(open_id=open_id, tenant_key=tenant_key)
        except (FeishuAPIError, httpx2.HTTPError, ValueError):
            return _login_error("feishu_login_directory", next_path)
        if not emails:
            return _login_error("feishu_login_email_missing", next_path)
        user_id, failure = await runtime.connections.bind_login_email(connection, tenant_key=tenant_key, open_id=open_id, emails=emails)
        if failure:
            return _login_error(failure, next_path)
        binding = await store.get_binding(tenant_key=tenant_key, open_id=open_id)
        if binding is None or binding.bowhead_user_id != user_id:
            return _login_error("feishu_login_binding_conflict", next_path)

    user = await users.get_user(binding.bowhead_user_id)
    if (
        user is None
        or user.status != "active"
        or (_email_verify_required() and not user.email_verified)
        or not await users.user_has_active_team_membership(user.id, connection.team_id)
    ):
        return _login_error("feishu_login_access", next_path)
    if await _login_connection(request, runtime) != connection:
        return _login_error("feishu_login_unavailable", next_path)
    if _multi_team_authz_enabled() and not await users.set_active_team(user.id, connection.team_id):
        return _login_error("feishu_login_access", next_path)

    response = RedirectResponse(
        public_app_url_for_base(callback.removesuffix(FEISHU_OAUTH_CALLBACK), next_path), status_code=303, headers=_RESULT_HEADERS
    )
    _, refresh = await _issue_token_pair(user, request, response, users)
    current_binding = await store.get_binding(tenant_key=tenant_key, open_id=open_id)
    if (
        await _login_connection(request, runtime) != connection
        or current_binding is None
        or (current_binding.bowhead_user_id, current_binding.created_at) != (binding.bowhead_user_id, binding.created_at)
        or not await users.user_has_active_team_membership(user.id, connection.team_id)
    ):
        await users.revoke_refresh_token(refresh)
        return _login_error("feishu_login_unavailable", next_path)
    logger.info("feishu.login_completed team_id=%s", connection.team_id)
    await schedule_post_login_hooks(background_tasks, request, user=user, team_id=connection.team_id, auth_method="oauth:feishu")
    return response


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
        redirect_uri = public_app_url_for_base(connection.public_base, FEISHU_OAUTH_CALLBACK)
    proof = await store.prepare_binding_proof(session_id, user.id, redirect_uri)
    if proof is None:
        raise HTTPException(409, "Open a new binding request from the Feishu bot.")
    if redirect_uri is None:
        return {"command": f"/bind {proof}"}
    params = urlencode({"client_id": connection.config.app_id, "redirect_uri": redirect_uri, "state": proof})
    return {"authorization_url": f"{runtime.base_url.rstrip('/')}/open-apis/authen/v1/authorize?{params}"}


@router.get(FEISHU_OAUTH_CALLBACK.removeprefix("/api/v1/integrations/feishu"))
async def finish_oauth(request: Request, background_tasks: BackgroundTasks, state: str = "", code: str = "") -> Response:
    # Binding proofs use URL-safe base64 and cannot contain the browser OAuth state separator.
    if state.startswith("result."):
        request.scope["query_string"] = b""
        return await _finish_result_oauth(request, background_tasks, state, code)
    if state.startswith("login."):
        request.scope["query_string"] = b""
        return await _finish_login_oauth(request, background_tasks, state, code)
    user = await _current_user(request)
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
    base = redirect_uri.removesuffix(FEISHU_OAUTH_CALLBACK)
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


async def feishu_profile(
    runtime: FeishuChannel, config: FeishuAppConfig, redirect_uri: str, code: str, *, code_verifier: str | None = None
) -> dict[str, Any]:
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
                    **({"code_verifier": code_verifier} if code_verifier else {}),
                },
            )
            token.raise_for_status()
            access_token = token.json()["access_token"]
            result = await client.get(f"{base}/open-apis/authen/v1/user_info", headers={"Authorization": f"Bearer {access_token}"})
            result.raise_for_status()
            profile = result.json()["data"]
    except (httpx2.HTTPError, ValueError, KeyError, TypeError) as exc:
        raise HTTPException(502, "Feishu could not verify your account. Try again or confirm in the bot.") from exc
    if not isinstance(profile, dict):
        raise HTTPException(502, "Feishu did not return the member identity. Try again or confirm in the bot.")
    return profile
