from __future__ import annotations

import asyncio
import base64
import hashlib
import json
from importlib import import_module
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock
from urllib.parse import parse_qs, urlsplit

import pytest
import respx
from bowhead_core._db import open_shared_ctx
from bowhead_core.sqlite_capacity import SQLiteCapacityError
from bowhead_gateway.feishu.bridge import parse_message_event
from bowhead_gateway.feishu.channel import FeishuChannel
from bowhead_gateway.feishu.config import FeishuAppConfig
from bowhead_gateway.feishu.store import FeishuEventStore
from bowhead_gateway.public_entry_context import PublicEntryContextMiddleware
from bowhead_gateway.routes import auth
from bowhead_gateway.routes import feishu_connections as routes
from cryptography.fernet import Fernet
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
from test_feishu_adapter import _encrypted_feishu_body, _message_event


@pytest.fixture
def channel_app(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> FastAPI:
    monkeypatch.setenv("BOWHEAD_FERNET_KEY", Fernet.generate_key().decode())
    path = tmp_path / "feishu.db"
    app = FastAPI()
    app.state.feishu_event_store = FeishuEventStore(path)
    app.state.feishu_channel = FeishuChannel(app, str(path), "https://open.feishu.cn")
    app.include_router(routes.router, prefix="/api/v1/integrations/feishu")

    async def schema():
        await app.state.feishu_event_store.initialize()
        ddl = (
            *import_module("bowhead_core.migrations.versions.0244_feishu_connections").DDL,
            *import_module("bowhead_core.migrations.versions.0245_feishu_binding_revocations").DDL,
            *import_module("bowhead_core.migrations.versions.0247_im_space_intro").FEISHU_DDL,
            *import_module("bowhead_core.migrations.versions.0256_feishu_login").DDL,
        )
        async with open_shared_ctx(path) as db:
            await db.executescript("""
                CREATE TABLE teams(id TEXT PRIMARY KEY, status TEXT);
                CREATE TABLE users(id TEXT PRIMARY KEY, display_name TEXT, status TEXT, email TEXT UNIQUE, email_verified INTEGER);
                CREATE TABLE team_members(team_id TEXT, user_id TEXT, status TEXT);
                CREATE TABLE oauth_state(state TEXT PRIMARY KEY, provider TEXT, next_path TEXT, public_entry_id TEXT,
                    expires_at TEXT, created_at TEXT, flow_kind TEXT, invite_intent_hash TEXT, redirect_uri TEXT);
                INSERT INTO teams VALUES ('team_one','active'), ('team_two','active');
                INSERT INTO users VALUES ('user_one','One','active','one@example.test',1), ('user_two','Two','active','two@example.test',1),
                    ('user_unverified','Unverified','active','unverified@example.test',0);
                INSERT INTO team_members VALUES ('team_one','user_one','active'), ('team_two','user_two','active'),
                    ('team_one','user_unverified','active');
                """)
            for sql in ddl:
                await db.execute(sql)
            await db.commit()

    asyncio.run(schema())

    async def admin(request: Request):
        return SimpleNamespace(team_id=request.headers["x-test-team"], id="admin")

    async def context(request: Request, *, team_id: str):
        return SimpleNamespace(base_url=f"https://{team_id.replace('_', '-')}.example.test/app")

    async def bot(*args):
        return "ou_bot"

    app.dependency_overrides[routes.require_team_admin] = admin
    monkeypatch.setattr(routes, "team_public_access_context", context)
    monkeypatch.setattr(routes, "test_bot", bot)
    return app


@pytest.mark.parametrize("operator", [{"open_id": "ou_user"}, {"operator_id": {"open_id": "ou_user"}}], ids=["flat", "nested"])
async def test_space_selection_dispatches_and_confirms_for_the_bound_operator(channel_app, monkeypatch, operator):
    channel = channel_app.state.feishu_channel
    store = channel_app.state.feishu_event_store
    channel_app.state.user_store = SimpleNamespace(
        get_user=AsyncMock(return_value=SimpleNamespace(team_id="team_one")),
        user_has_active_team_membership=AsyncMock(return_value=True),
        list_workspaces_for_user=AsyncMock(return_value=[{"workspace_id": "ws_sales", "name": "Sales"}]),
        touch_workspace_member_active=AsyncMock(),
    )
    connection = await channel.connections.save("team_one", FeishuAppConfig(enabled=True, app_id="cli_space"), "https://bowhead.example.test", None)
    tenant_key = f"{routes.scope(connection)}tenant_1"
    await store.upsert_binding(
        tenant_key=tenant_key, open_id="ou_user", union_id=None, email=None, bowhead_user_id="user_one", binding_method="verified"
    )
    binding = await store.get_binding(tenant_key=tenant_key, open_id="ou_user")
    assert binding is not None
    update = AsyncMock()
    monkeypatch.setattr(channel.bridge(connection).client, "update_callback_card", update)
    result = await channel.receive(
        connection,
        {
            "header": {"app_id": "cli_space", "tenant_key": "tenant_1", "event_type": "card.action.trigger", "event_id": "switch"},
            "event": {
                "operator": operator,
                "token": "callback-token",
                "action": {
                    "option": "ws_sales",
                    "value": {
                        "bowhead_action": "workspace_select",
                        "chat_id": "oc_chat",
                        "allowed_open_id": "ou_user",
                        "binding_version": binding.created_at,
                        "locale": "zh-CN",
                    },
                },
            },
        },
    )
    assert result["toast"]["type"] == "info"
    async with open_shared_ctx(channel.connections.db_path) as db:
        await db.execute("UPDATE feishu_inbox SET due_at=0")
        await db.commit()
    queued = await channel.connections.next_event()
    assert queued is not None
    await channel._deliver(*queued)
    selected = await store.get_workspace_binding(tenant_key=tenant_key, chat_id="oc_chat", open_id="ou_user")
    assert selected is not None and selected.workspace_id == "ws_sales"
    assert update.await_args.kwargs["open_id"] == "ou_user"
    assert update.await_args.kwargs["card"]["elements"][0]["text"]["content"] == "已切换到空间「Sales」，请发送你的问题。"


def test_webhook_setup_requires_both_addresses_and_keeps_app_credentials_team_scoped(channel_app: FastAPI) -> None:
    admin = "/api/v1/integrations/feishu/admin/connection"
    one = {"x-test-team": "team_one"}
    two = {"x-test-team": "team_two"}
    with TestClient(channel_app) as client:
        configured = client.patch(
            admin,
            headers=one,
            json={
                "app_id": "cli_one",
                "app_secret": "app-secret",
                "verification_token": "one-token",
                "encrypt_key": "one-key",
            },
        )
        assert configured.status_code == 200
        assert client.get(admin, headers=two).json()["revision"] == 0
        assert "app-secret" not in configured.text
        config = configured.json()
        assert config["event_url"].startswith("https://team-one.example.test/app/")
        assert (
            client.patch(
                admin,
                headers=two,
                json={
                    "app_id": "cli_one",
                    "app_secret": "other",
                    "verification_token": "other-token",
                    "encrypt_key": "other-key",
                },
            ).status_code
            == 409
        )
        assert client.post(f"{admin}/test", headers=one).json()["api_verified"]
        enable = {"revision": config["revision"], "enabled": True}
        assert client.patch(f"{admin}/status", headers=one, json=enable).status_code == 409
        body = {"type": "url_verification", "challenge": "verify", "token": "one-token"}
        signed, headers = _encrypted_feishu_body(body, "one-key")
        unsigned_headers = {name: value for name, value in headers.items() if name != "x-lark-signature"}
        wrong_token, _ = _encrypted_feishu_body({**body, "token": "other-token"}, "one-key")
        for key in ("event_url", "card_url"):
            url = config[key].split("/app", 1)[1]
            assert client.post(url, headers=unsigned_headers, content=wrong_token).status_code == 403
            result = client.post(url, headers=headers, content=signed)
            assert result.json() == {"challenge": "verify"}
            result = client.post(url, headers=unsigned_headers, content=signed)
            assert result.status_code == 200
            assert result.json() == {"challenge": "verify"}
        assert client.patch(f"{admin}/status", headers=one, json=enable).json()["enabled"]
        url = config["event_url"].split("/app", 1)[1]
        event = _message_event()
        event["header"].update({"app_id": "cli_other", "token": "one-token"})
        signed, headers = _encrypted_feishu_body(event, "one-key")
        assert client.post(url, headers=headers, content=signed).status_code == 403
        event["header"]["app_id"] = "cli_one"
        signed, headers = _encrypted_feishu_body(event, "one-key")
        headers.pop("x-lark-signature")
        assert client.post(url, headers=headers, content=signed).status_code == 403

        event["header"]["app_id"] = "cli_one"
        signed, headers = _encrypted_feishu_body(event, "one-key")
        assert client.post(url, headers=headers, content=signed).status_code == 200
        assert client.post(url, headers=headers, content=signed).status_code == 200

    async def check_queue():
        store = channel_app.state.feishu_channel.connections
        event = await store.next_event()
        assert event is not None and event[1] == "om_msg"
        assert await store.next_event() is None

    asyncio.run(check_queue())


def test_binding_roster_lists_current_app_records_and_can_unlink_invalid_bindings(channel_app: FastAPI, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BOWHEAD_EMAIL_VERIFY_REQUIRED", "1")
    endpoint = "/api/v1/integrations/feishu/admin/connection"
    headers = {"x-test-team": "team_one"}
    store = channel_app.state.feishu_event_store
    version = "2026-11-30T08:00:00Z"

    async def seed_bindings() -> None:
        connection = await channel_app.state.feishu_channel.connections.get(team_id="team_one")
        async with open_shared_ctx(store.db_path) as db:
            await db.execute(
                """INSERT INTO users VALUES ('user_removed',NULL,'active','removed@example.test',1),
                   ('user_never_linked','Never linked','active','never@example.test',1),
                   ('user_old','Old app','active','old@example.test',1)"""
            )
            await db.execute(
                """INSERT INTO team_members VALUES ('team_one','user_removed','removed'),
                   ('team_one','user_never_linked','active'), ('team_one','user_old','active')"""
            )
            await db.executemany(
                """INSERT INTO feishu_user_bindings (tenant_key, open_id, bowhead_user_id, binding_method, created_at, updated_at)
                   VALUES (?, ?, ?, 'verified', ?, ?)""",
                [
                    (f"{routes.scope(connection)}tenant", "ou_active", "user_one", version, version),
                    (f"{routes.scope(connection)}tenant", "ou_removed", "user_removed", version, version),
                    (f"{routes.scope(connection)}tenant", "ou_unverified", "user_unverified", version, version),
                    (f"{connection.id}:cli_old:tenant", "ou_old", "user_old", version, version),
                    ("fsc_other:cli_one:tenant", "ou_other", "user_two", version, version),
                ],
            )
            await db.commit()

    with TestClient(channel_app) as client:
        configured = client.patch(
            endpoint, headers=headers, json={"app_id": "cli_one", "app_secret": "app-secret", "event_ingress": "long_connection"}
        )
        assert configured.status_code == 200
        asyncio.run(seed_bindings())
        response = client.get(f"{endpoint}/bindings", headers=headers)
        assert response.status_code == 200
        roster = {row["user_id"]: row for row in response.json()}
        assert {user_id: {key: value for key, value in row.items() if key != "version"} for user_id, row in roster.items()} == {
            "user_one": {"user_id": "user_one", "name": "One", "email": "one@example.test", "invalid": False},
            "user_removed": {
                "user_id": "user_removed",
                "name": "user_removed",
                "email": "removed@example.test",
                "invalid": True,
            },
            "user_unverified": {
                "user_id": "user_unverified",
                "name": "Unverified",
                "email": "unverified@example.test",
                "invalid": True,
            },
        }

        removed = client.post(f"{endpoint}/bindings/user_removed/unbind", headers=headers, json={"version": roster["user_removed"]["version"]})
        assert removed.json() == {"ok": True}
        assert {row["user_id"] for row in client.get(f"{endpoint}/bindings", headers=headers).json()} == {"user_one", "user_unverified"}


@pytest.mark.asyncio
async def test_unlink_checks_and_removes_all_identities_for_the_account(channel_app: FastAPI) -> None:
    store = channel_app.state.feishu_event_store
    scope = "fsc_one:cli_one:"
    tenant = f"{scope}tenant"

    async def bind(open_id: str, tenant_key: str = tenant) -> None:
        await store.upsert_binding(
            tenant_key=tenant_key, open_id=open_id, union_id=None, email=None, bowhead_user_id="user_one", binding_method="verified"
        )

    await bind("ou_first")
    [(user_id, _, _, previous, _)] = await store.list_team_bindings("team_one", scope)
    await bind("ou_second")
    await bind("ou_other_app", "fsc_one:cli_other:tenant")
    assert not await store.unbind_team_member(scope, user_id, previous)
    [(user_id, _, _, current, _)] = await store.list_team_bindings("team_one", scope)
    results = await asyncio.gather(
        store.unbind_team_member(scope, user_id, current),
        store.unbind_team_member(scope, user_id, current),
    )
    assert sorted(results) == [False, True]
    assert await store.list_team_bindings("team_one", scope) == []
    assert await store.get_binding(tenant_key="fsc_one:cli_other:tenant", open_id="ou_other_app") is not None
    async with (
        open_shared_ctx(store.db_path) as db,
        db.execute("SELECT open_id FROM feishu_binding_revocations WHERE tenant_key=? AND user_id=? ORDER BY open_id", (tenant, user_id)) as rows,
    ):
        assert await rows.fetchall() == [("ou_first",), ("ou_second",)]


@pytest.mark.asyncio
async def test_bot_binding_proof_requires_original_sender_active_membership_and_single_redemption(channel_app: FastAPI) -> None:
    store = channel_app.state.feishu_event_store
    session = await store.create_binding_session(
        tenant_key="fsc_1:cli_one:tenant",
        open_id="ou_one",
        union_id=None,
        email=None,
        chat_id="chat",
        source_message_id="message",
    )
    proof = await store.prepare_binding_proof(session.id, "user_one")
    assert proof
    assert await store.find_binding_proof(proof, tenant_key=session.tenant_key, open_id="ou_other") is None
    verified = await store.find_binding_proof(proof, tenant_key=session.tenant_key, open_id=session.open_id)
    assert verified
    assert not await store.redeem_binding_proof(verified[0], proof, "team_two")
    assert await store.redeem_binding_proof(verified[0], proof, "team_one")
    assert not await store.redeem_binding_proof(verified[0], proof, "team_one")
    binding = await store.get_binding(tenant_key=session.tenant_key, open_id=session.open_id)
    assert binding and binding.bowhead_user_id == "user_one" and binding.space_intro_pending
    [(user_id, _, _, version, _)] = await store.list_team_bindings("team_one", "fsc_1:cli_one:")
    assert not await store.unbind_team_member("fsc_other:cli_other:", user_id, version)
    assert await store.unbind_team_member("fsc_1:cli_one:", user_id, version)
    assert await store.get_binding(tenant_key=session.tenant_key, open_id=session.open_id) is None


def test_feishu_authorization_uses_the_saved_prefix_and_consumes_state_once(channel_app: FastAPI, monkeypatch: pytest.MonkeyPatch) -> None:
    app = channel_app
    app.dependency_overrides[routes._current_user] = lambda: SimpleNamespace(id="user_one")

    async def current_user(request: Request):
        if request.headers.get("x-test-signed-in") != "yes":
            raise routes.HTTPException(401)
        return SimpleNamespace(id="user_one")

    monkeypatch.setattr(routes, "_current_user", current_user)

    async def membership(user_id, team_id):
        return (user_id, team_id) == ("user_one", "team_one")

    app.state.user_store = SimpleNamespace(user_has_active_team_membership=membership)
    received = []

    async def profile(runtime, config, redirect_uri, code):
        received.append((config.app_id, redirect_uri, code))
        return {"open_id": "ou_one", "tenant_key": "tenant"}

    monkeypatch.setattr(routes, "feishu_profile", profile)
    admin = "/api/v1/integrations/feishu/admin/connection"
    headers = {"x-test-team": "team_one"}
    with TestClient(app) as client:
        config = client.patch(
            admin,
            headers=headers,
            json={
                "app_id": "cli_one",
                "app_secret": "app-secret",
                "verification_token": "token",
                "encrypt_key": "key",
            },
        ).json()
        client.post(f"{admin}/test", headers=headers)
        for key in ("event_url", "card_url"):
            signed, _ = _encrypted_feishu_body({"type": "url_verification", "challenge": "verify", "token": "token"}, "key")
            assert client.post(config[key].split("/app", 1)[1], content=signed).json() == {"challenge": "verify"}
        assert client.patch(f"{admin}/status", headers=headers, json={"revision": config["revision"], "enabled": True}).json()["enabled"]

        async def binding_session():
            connection = await app.state.feishu_channel.connections.get(team_id="team_one")
            return await app.state.feishu_event_store.create_binding_session(
                tenant_key=f"{routes.scope(connection)}tenant",
                open_id="ou_one",
                union_id=None,
                email=None,
                chat_id="chat",
                source_message_id="message",
            )

        session = asyncio.run(binding_session())
        endpoint = f"/api/v1/integrations/feishu/bindings/{session.id}/proof"
        authorization = client.post(endpoint, json={"method": "oauth"}).json()["authorization_url"]
        query = parse_qs(urlsplit(authorization).query)
        callback = "/api/v1/integrations/feishu/binding/oauth"
        assert query["redirect_uri"] == [f"https://team-one.example.test/app{callback}"]
        state = query["state"][0]
        params = {"state": state, "code": "from-feishu"}
        signed_in = {"x-test-signed-in": "yes"}
        assert client.get(callback, params=params, follow_redirects=False).status_code == 401
        rejected = client.get(callback, params={**params, "state": f"result.{state}"}, headers=signed_in, follow_redirects=False)
        assert rejected.headers["x-bowhead-error-code"] == "feishu_result_expired"
        assert not received
        result = client.get(callback, params=params, headers=signed_in, follow_redirects=False)
        assert result.status_code == 303
        assert result.headers["location"].startswith("https://team-one.example.test/app/me/integrations/feishu/bind/")
        assert received == [("cli_one", query["redirect_uri"][0], "from-feishu")]
        assert client.get(callback, params=params, headers=signed_in, follow_redirects=False).status_code == 400


@pytest.mark.parametrize(
    ("prefix", "report", "failure"),
    [
        ("", False, None),
        ("/bowhead", True, None),
        ("/bowhead", True, "identity"),
        ("/bowhead", True, "tenant"),
        ("/bowhead", True, "binding"),
        ("/bowhead", False, "access"),
        ("/bowhead", False, "denied"),
        ("/bowhead", True, "connection_changed"),
        ("/bowhead", False, "binding_revoked"),
        ("/bowhead", False, "capacity"),
    ],
)
def test_result_sign_in_preserves_destination_and_checks_live_access(
    channel_app: FastAPI, monkeypatch: pytest.MonkeyPatch, prefix: str, report: bool, failure: str | None
) -> None:
    app = channel_app
    app.add_middleware(PublicEntryContextMiddleware)
    origin = "https://team-one.example.test"
    base = origin + prefix
    user = SimpleNamespace(id="user_one", team_id="team_one", status="active", email="one@example.test", tier="pro", email_verified=True)
    app.state.user_store = SimpleNamespace(get_user=AsyncMock(return_value=user), record_refresh_token=AsyncMock(), revoke_refresh_token=AsyncMock())
    session = SimpleNamespace(user_id=user.id, workspace_id="ws_sales", deleted_at=None)
    app.state.orchestrator = SimpleNamespace(session_store=SimpleNamespace(get_session=AsyncMock(return_value=session)))
    monkeypatch.setenv("BOWHEAD_JWT_SECRET", "test-only-feishu-result-sign-in-secret")
    binding_auth = AsyncMock(side_effect=routes.HTTPException(401))
    monkeypatch.setattr(routes, "_current_user", binding_auth)
    hooks = AsyncMock()
    monkeypatch.setattr(routes, "schedule_post_login_hooks", hooks)
    access = AsyncMock(side_effect=routes.HTTPException(403) if failure == "access" else None)
    monkeypatch.setattr(routes, "build_access_context_for_user_from_request", access)
    store = app.state.feishu_event_store

    async def seed():
        connection = await app.state.feishu_channel.connections.save(
            user.team_id, FeishuAppConfig(enabled=True, app_id="cli_team", app_secret="app-secret"), base, None
        )
        tenant_key = f"{routes.scope(connection)}tenant"
        await store.upsert_binding(
            tenant_key=tenant_key, open_id="ou_one", union_id=None, email=None, bowhead_user_id=user.id, binding_method="verified"
        )
        binding = await store.get_binding(tenant_key=tenant_key, open_id="ou_one")
        assert binding is not None
        await store.upsert_turn_link(
            turn_id="t_result",
            session_id="s_result",
            tenant_key=tenant_key,
            chat_id="oc_chat",
            sender_open_id="ou_one",
            source_message_id="om_result",
            meta={"binding_version": "revoked" if failure == "binding" else binding.created_at},
        )
        return connection

    connection = asyncio.run(seed())

    async def record_refresh(**kwargs):
        if failure == "connection_changed":
            await app.state.feishu_channel.connections.save(
                connection.team_id, FeishuAppConfig(enabled=False, app_id="cli_team", app_secret="app-secret"), base, connection
            )
        if failure == "binding_revoked":
            bindings = await store.list_team_bindings(connection.team_id, routes.scope(connection))
            assert await store.unbind_team_member(routes.scope(connection), user.id, bindings[0][3])

    app.state.user_store.record_refresh_token.side_effect = record_refresh
    with TestClient(app, base_url=origin, root_path=prefix, follow_redirects=False) as client, respx.mock:
        if failure == "capacity":
            with monkeypatch.context() as scoped:
                scoped.setattr(store, "get_turn_link", AsyncMock(side_effect=SQLiteCapacityError))
                unavailable = client.get(f"{prefix}{routes.RESULT_OPEN}", params={"turn": "t_result", "report": int(report)})
                assert unavailable.status_code == 503
                assert unavailable.headers["x-bowhead-error-code"] == "feishu_result_service"
        start = client.get(f"{prefix}{routes.RESULT_OPEN}", params={"turn": "t_result", "report": int(report)})
        assert start.status_code == 303, start.text
        authorize = urlsplit(start.headers["location"])
        assert authorize.netloc == "accounts.feishu.cn"
        query = parse_qs(authorize.query)
        callback_path = "/api/v1/integrations/feishu/binding/oauth"
        callback_url = f"{base}{callback_path}"
        assert query["redirect_uri"] == [callback_url]
        assert query["client_id"] == ["cli_team"]
        assert query["target_tenant"] == ["tenant"]
        assert query["code_challenge_method"] == ["S256"]
        state = query["state"][0]
        verifier = start.cookies[f"bowhead_feishu_result_{state}"]
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        assert query["code_challenge"] == [challenge]
        assert f"Path={prefix}{callback_path}" in start.headers["set-cookie"]
        assert "HttpOnly" in start.headers["set-cookie"] and "Secure" in start.headers["set-cookie"]

        callback_params = {"state": state, "code": "" if failure == "denied" else "issued-by-feishu"}
        with TestClient(app, base_url=origin, root_path=prefix, follow_redirects=False) as other_browser:
            rejected = other_browser.get(callback_url, params=callback_params, headers={"accept-language": "zh-CN, en;q=0.8"})
            assert rejected.status_code == 400
            assert rejected.headers["x-bowhead-error-code"] == "feishu_result_expired"
            assert "请回到飞书聊天重新点击卡片按钮" in rejected.text

        if failure != "denied":
            token = respx.post("https://open.feishu.cn/open-apis/authen/v2/oauth/token").respond(json={"access_token": "feishu-token"})
            respx.get("https://open.feishu.cn/open-apis/authen/v1/user_info").respond(
                json={
                    "data": {
                        "open_id": "ou_forwarded" if failure == "identity" else "ou_one",
                        "tenant_key": "foreign" if failure == "tenant" else "tenant",
                    }
                }
            )
        if failure == "capacity":
            app.state.orchestrator.session_store.get_session.side_effect = SQLiteCapacityError
        result = client.get(callback_url, params=callback_params)
        if failure != "denied":
            assert json.loads(token.calls.last.request.content)["code_verifier"] == verifier
            assert json.loads(token.calls.last.request.content)["redirect_uri"] == callback_url
        if failure is None:
            assert result.status_code == 303, result.text
            assert result.headers["location"] == f"{base}/s/s_result/" + ("?report=1" if report else "")
            assert result.cookies.get("bowhead_jwt")
            assert result.cookies.get("bowhead_refresh")
            assert any(f"Path={prefix}/api/v1/auth" in cookie for cookie in result.headers.get_list("set-cookie"))
            assert access.await_args.kwargs["expected_team_id"] == "team_one"
            hooks.assert_awaited_once()
        else:
            assert result.status_code == {"denied": 401, "connection_changed": 409, "capacity": 503}.get(failure, 403)
            error = {"tenant": "identity", "connection_changed": "entry", "binding_revoked": "binding", "capacity": "service"}.get(failure, failure)
            assert result.headers["x-bowhead-error-code"] == f"feishu_result_{error}"
            assert result.cookies.get("bowhead_jwt") is None
            assert result.cookies.get("bowhead_refresh") is None
            if failure in {"binding_revoked", "connection_changed"}:
                app.state.user_store.revoke_refresh_token.assert_awaited_once()
            hooks.assert_not_awaited()
        assert client.get(callback_url, params=callback_params).status_code == 400
        binding_auth.assert_not_awaited()


@pytest.mark.parametrize(
    ("case", "error"),
    [
        ("bound", None),
        ("email", None),
        ("long_next", None),
        ("concurrent_binding", None),
        ("intro_while_issuing", None),
        ("no_email", "feishu_login_email_missing"),
        ("directory", "feishu_login_directory"),
        ("unverified", "feishu_login_email_unmatched"),
        ("outside_team", "feishu_login_email_unmatched"),
        ("conflict", "feishu_login_binding_conflict"),
        ("revoked", "feishu_login_binding_conflict"),
        ("disabled", "feishu_login_unavailable"),
        ("disabled_while_lookup", "feishu_login_unavailable"),
        ("disabled_while_issuing", "feishu_login_unavailable"),
    ],
)
def test_team_feishu_login_uses_shared_callback_and_verified_member_identity(
    channel_app: FastAPI, monkeypatch: pytest.MonkeyPatch, case: str, error: str | None
) -> None:
    app = channel_app
    app.add_middleware(PublicEntryContextMiddleware)
    app.include_router(auth.router, prefix="/api/v1/auth")
    monkeypatch.setenv("BOWHEAD_JWT_SECRET", "test-only-team-feishu-login-secret")
    monkeypatch.setattr(routes, "schedule_post_login_hooks", AsyncMock())
    user = SimpleNamespace(id="user_one", team_id="team_one", status="active", email="one@example.test", tier="pro", email_verified=True)
    app.state.user_store = SimpleNamespace(
        get_user=AsyncMock(return_value=user),
        user_has_active_team_membership=AsyncMock(return_value=True),
        record_refresh_token=AsyncMock(),
        revoke_refresh_token=AsyncMock(),
    )
    runtime = app.state.feishu_channel
    store = app.state.feishu_event_store
    base = "https://team-one.example.test/bowhead"
    next_path = "/team/?q=" + "%E4%B8%AD" * 170 if case == "long_next" else "/team/"

    async def seed():
        connection = await runtime.connections.save(
            user.team_id, FeishuAppConfig(enabled=True, app_id="cli_team", app_secret="app-secret"), base, None
        )
        await runtime.connections.verify(connection, "api", verified=True)
        connection = await runtime.connections.get(team_id=user.team_id)
        tenant_key = f"{routes.scope(connection)}tenant"
        if case in {"bound", "conflict"}:
            await store.upsert_binding(
                tenant_key=tenant_key,
                open_id="ou_one" if case == "bound" else "ou_other",
                union_id=None,
                email=None,
                bowhead_user_id=user.id,
                binding_method="verified",
            )
        if case == "revoked":
            async with open_shared_ctx(runtime.connections.db_path) as db:
                await db.execute("INSERT INTO feishu_binding_revocations VALUES (?,?,?)", (tenant_key, "ou_one", user.id))
                await db.commit()
        return connection, tenant_key

    connection, tenant_key = asyncio.run(seed())

    async def record_refresh(*args, **kwargs):
        if case == "intro_while_issuing":
            binding = await store.get_binding(tenant_key=tenant_key, open_id="ou_one")
            assert binding and binding.space_intro_pending
            assert await store.take_space_intro(tenant_key=tenant_key, open_id="ou_one", user_id=user.id, binding_version=binding.created_at)
        if case == "disabled_while_issuing":
            current = await runtime.connections.get(team_id=user.team_id)
            await runtime.connections.set_login_allowed(current, False)

    app.state.user_store.record_refresh_token.side_effect = record_refresh

    async def lookup(*, open_id: str, tenant_key: str) -> tuple[str, ...]:
        if case == "directory":
            raise routes.FeishuAPIError("directory failure")
        if case == "concurrent_binding":
            await store.upsert_binding(
                tenant_key=tenant_key, open_id=open_id, union_id=None, email=None, bowhead_user_id=user.id, binding_method="verified"
            )
        if case == "disabled_while_lookup":
            current = await runtime.connections.get(team_id=user.team_id)
            await runtime.connections.set_login_allowed(current, False)
        return {
            "no_email": (),
            "unverified": ("unverified@example.test",),
            "outside_team": ("two@example.test",),
        }.get(case, ("two@example.test", user.email))

    lookup_emails = AsyncMock(side_effect=lookup)
    monkeypatch.setattr(runtime.bridge(connection).client, "get_user_emails", lookup_emails)
    access = "/bowhead/api/v1/auth/login-capabilities"
    callback = f"{base}/api/v1/integrations/feishu/binding/oauth"
    admin = "/bowhead/api/v1/integrations/feishu/admin/connection/login"
    admin_headers = {"x-test-team": "team_one"}
    browser_headers = {"x-bowhead-public-base": base}
    with TestClient(app, base_url="https://team-one.example.test", root_path="/bowhead", follow_redirects=False) as client, respx.mock:
        assert not client.get(access, headers=browser_headers).json().get("team_feishu")
        enabled = client.patch(admin, headers=admin_headers, json={"revision": connection.revision, "login_revision": 0, "allowed": True})
        assert enabled.status_code == 200, enabled.text
        assert enabled.json()["login_allowed"] is True and enabled.json()["login_revision"] == 1
        assert client.get(access, headers=browser_headers).json()["team_feishu"] is True
        start = client.post("/bowhead/api/v1/integrations/feishu/login/start", params={"next": next_path}, headers=browser_headers)
        assert start.status_code == 200, start.text
        query = parse_qs(urlsplit(start.json()["redirect_url"]).query)
        assert query["redirect_uri"] == [callback]
        assert query["client_id"] == ["cli_team"]
        assert query["code_challenge_method"] == ["S256"]
        state = query["state"][0]
        params = {"state": state, "code": "from-feishu"}
        with TestClient(app, base_url="https://team-one.example.test", root_path="/bowhead", follow_redirects=False) as other:
            assert "oauth_state_invalid" in other.get(callback, params=params).headers["location"]
        if case == "disabled":
            stopped = client.patch(admin, headers=admin_headers, json={"revision": connection.revision, "login_revision": 1, "allowed": False})
            assert stopped.status_code == 200
            assert not client.get(access, headers=browser_headers).json().get("team_feishu")
        else:
            token = respx.post("https://open.feishu.cn/open-apis/authen/v2/oauth/token").respond(json={"access_token": "feishu-token"})
            respx.get("https://open.feishu.cn/open-apis/authen/v1/user_info").respond(json={"data": {"open_id": "ou_one", "tenant_key": "tenant"}})
        result = client.get(callback, params=params)
        assert result.status_code == 303
        if case != "disabled":
            assert json.loads(token.calls.last.request.content)["code_verifier"] == start.cookies[f"bowhead_feishu_login_{state}"]
        if error:
            assert parse_qs(urlsplit(result.headers["location"]).query)["oauth_error"] == [error]
            assert urlsplit(result.headers["location"]).path == "/bowhead/login/"
            assert not result.cookies.get("bowhead_jwt")
            assert not result.cookies.get("bowhead_refresh")
            if case == "disabled_while_issuing":
                app.state.user_store.revoke_refresh_token.assert_awaited_once()
            else:
                assert asyncio.run(store.get_binding(tenant_key=tenant_key, open_id="ou_one")) is None
        else:
            assert result.headers["location"] == f"{base}{next_path}"
            assert result.cookies.get("bowhead_jwt") and result.cookies.get("bowhead_refresh")
            binding = asyncio.run(store.get_binding(tenant_key=tenant_key, open_id="ou_one"))
            assert binding and binding.bowhead_user_id == user.id
            if case == "concurrent_binding":
                assert binding.binding_method == "verified"
            if case == "intro_while_issuing":
                assert not binding.space_intro_pending
        if case in {"bound", "disabled"}:
            lookup_emails.assert_not_awaited()
        else:
            lookup_emails.assert_awaited_once_with(open_id="ou_one", tenant_key=tenant_key)
        assert "oauth_state_invalid" in client.get(callback, params=params).headers["location"]


@pytest.mark.parametrize(
    ("mode", "profile", "expected_lookups"),
    [
        ("webhook", {"enterprise_email": "two@example.test", "email": "one@example.test"}, ["two@example.test", "one@example.test"]),
        ("long_connection", {"enterprise_email": "one@example.test", "email": "other@example.test"}, ["one@example.test"]),
    ],
)
async def test_directory_binding_adopts_and_dispatches_the_first_message(channel_app, monkeypatch, mode, profile, expected_lookups):
    channel = channel_app.state.feishu_channel
    store = channel_app.state.feishu_event_store
    connection = await channel.connections.save(
        "team_one", FeishuAppConfig(enabled=True, app_id="cli_test", event_ingress=mode), "https://bowhead.example.test", None
    )
    bridge = channel.bridge(connection)
    handled = []

    async def lookup(method, path, *, tenant_key, retryable):
        assert (method, path, tenant_key, retryable) == (
            "GET",
            "/open-apis/contact/v3/users/ou_user?user_id_type=open_id",
            f"{routes.scope(connection)}tenant_1",
            True,
        )
        return {"user": {"open_id": "ou_user", **profile}}

    tried = []
    bind = channel.connections.bind_email_and_adopt_message

    async def track_binding(*args, **kwargs):
        version, checked = await bind(*args, **kwargs)
        tried.extend(checked)
        return version, checked

    async def unexpected_reply(**kwargs):
        pytest.fail("Automatic binding must not send a notification")

    async def handle(body):
        inbound = parse_message_event(body)
        binding = await store.get_binding(tenant_key=inbound.tenant_key, open_id=inbound.sender_open_id)
        assert binding and binding.bowhead_user_id == "user_one"
        assert body["_binding_version"] == binding.created_at
        assert body["_space_intro_pending"] is True
        async with open_shared_ctx(channel.connections.db_path) as db, db.execute("SELECT user_id FROM feishu_inbox") as cursor:
            assert (await cursor.fetchone())[0] == "user_one"
        handled.append(inbound.text)
        return {"status": "started"}

    monkeypatch.setattr(bridge.client, "_request", lookup)
    monkeypatch.setattr(channel.connections, "bind_email_and_adopt_message", track_binding)
    monkeypatch.setattr(bridge.client, "reply_message", unexpected_reply)
    monkeypatch.setattr(bridge, "handle_message_event", handle)

    event = _message_event(content={"text": "上个月的销售情况是什么"})
    event["header"]["app_id"] = "cli_test"
    event["event"]["sender"]["email"] = "two@example.test"
    await channel.receive(connection, event)
    await channel.receive(connection, event)
    await channel._deliver(*(await channel.connections.next_event()))
    assert await channel.connections.next_event() is None
    assert handled == ["上个月的销售情况是什么"]
    assert tried == expected_lookups


@pytest.mark.parametrize(
    ("directory_email", "secondary_email", "existing", "checked"),
    [
        (None, None, None, ()),
        ("two@example.test", "unverified@example.test", None, ("two@example.test", "unverified@example.test")),
        ("unverified@example.test", " UNVERIFIED@EXAMPLE.TEST ", "no_link", ("unverified@example.test",)),
        ("one@example.test", "two@example.test", "revoked", ("one@example.test",)),
        ("one@example.test", "two@example.test", "other_sender", ("one@example.test",)),
    ],
)
async def test_directory_binding_reports_checked_emails_and_respects_existing_bindings(
    channel_app, monkeypatch, directory_email, secondary_email, existing, checked
):
    if existing != "no_link":
        channel_app.state.public_entry_store = object()
    channel = channel_app.state.feishu_channel
    store = channel_app.state.feishu_event_store
    connection = await channel.connections.save(
        "team_one", FeishuAppConfig(enabled=True, app_id="cli_test", event_ingress="long_connection"), "https://bowhead.example.test", None
    )
    bridge = channel.bridge(connection)
    scope = routes.scope(connection)
    tenant = f"{scope}tenant_1"
    if existing in {"revoked", "other_sender"}:
        async with open_shared_ctx(channel.connections.db_path) as db:
            await db.execute("INSERT INTO team_members VALUES ('team_one','user_two','active')")
            await db.commit()
        await store.upsert_binding(
            tenant_key=tenant,
            open_id="ou_user" if existing == "revoked" else "ou_other",
            union_id=None,
            email=None,
            bowhead_user_id="user_one",
            binding_method="verified",
        )
        if existing == "revoked":
            [(user_id, _, _, version, _)] = await store.list_team_bindings("team_one", scope)
            assert await store.unbind_team_member(scope, user_id, version)

    async def lookup(*args, **kwargs):
        return {"user": {"enterprise_email": directory_email, "email": secondary_email}}

    tried = []
    bind = channel.connections.bind_email_and_adopt_message

    async def track_binding(*args, **kwargs):
        version, checked = await bind(*args, **kwargs)
        tried.extend(checked)
        return version, checked

    prompts = []

    async def send_prompt(inbound, card):
        prompts.append(card["elements"][0]["text"]["content"])

    async def handle(*args):
        pytest.fail("An unmatched or revoked Feishu identity must not dispatch a Turn")

    monkeypatch.setattr(bridge.client, "_request", lookup)
    monkeypatch.setattr(bridge, "_send_user_scoped_card", send_prompt)
    monkeypatch.setattr(channel.connections, "bind_email_and_adopt_message", track_binding)
    monkeypatch.setattr(bridge, "handle_message_event", handle)
    event = _message_event(content={"text": "What are the sales figures?"})
    event["header"]["app_id"] = "cli_test"
    event["event"]["sender"]["email"] = "one@example.test"
    await channel.receive(connection, event)
    await channel._deliver(*(await channel.connections.next_event()))
    assert len(prompts) == 1
    assert tuple(tried) == checked
    if existing == "no_link":
        assert "no available public entry" in prompts[0]
    if checked:
        assert ", ".join(checked) in prompts[0]
        assert prompts[0].count("@example.test") == len(checked)
    else:
        assert "@example.test" not in prompts[0]
    assert await store.get_binding(tenant_key=tenant, open_id="ou_user") is None
    assert await channel.connections.next_event() is None
