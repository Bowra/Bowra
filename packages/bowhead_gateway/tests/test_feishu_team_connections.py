from __future__ import annotations

import asyncio
from importlib import import_module
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from bowhead_core._db import open_shared_ctx
from bowhead_gateway.feishu.bridge import parse_message_event
from bowhead_gateway.feishu.channel import FeishuChannel
from bowhead_gateway.feishu.config import FeishuAppConfig
from bowhead_gateway.feishu.store import FeishuEventStore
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
        )
        async with open_shared_ctx(path) as db:
            await db.executescript("""
                CREATE TABLE teams(id TEXT PRIMARY KEY, status TEXT);
                CREATE TABLE users(id TEXT PRIMARY KEY, display_name TEXT, status TEXT, email TEXT UNIQUE, email_verified INTEGER);
                CREATE TABLE team_members(team_id TEXT, user_id TEXT, status TEXT);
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
    from urllib.parse import parse_qs, urlsplit

    app = channel_app
    app.dependency_overrides[routes._current_user] = lambda: SimpleNamespace(id="user_one")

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
        state = query["state"][0]
        result = client.get(callback, params={"state": state, "code": "from-feishu"}, follow_redirects=False)
        assert result.status_code == 303
        assert result.headers["location"].startswith("https://team-one.example.test/app/me/integrations/feishu/bind/")
        assert received == [("cli_one", query["redirect_uri"][0], "from-feishu")]
        assert client.get(callback, params={"state": state, "code": "replayed"}, follow_redirects=False).status_code == 400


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
