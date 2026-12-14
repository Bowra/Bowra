from __future__ import annotations

import asyncio
import base64
import copy
import hashlib
import json
import os
import re
import threading
from collections.abc import Callable
from dataclasses import dataclass, replace
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock
from urllib.parse import parse_qs, urlsplit

import httpx2 as httpx
import lark_oapi.ws.client as lark_ws_client
import pytest
from bowhead_core._db import open_shared_ctx
from bowhead_core.clarification_store import ClarificationCandidate, ClarificationStore
from bowhead_core.document_chat_continuation import DocumentTurnOwner
from bowhead_core.events import OrchestratorEvent, get_event_registry
from bowhead_core.public_entries import PublicEntryStore, normalize_public_base_url
from bowhead_core.session_lifecycle import SessionLifecycleCoordinator
from bowhead_core.terminal_protocol_store import TerminalProtocolStore
from bowhead_core.types import IntentType, TurnRequest, TurnResult, TurnStatus
from bowhead_core.user_store import UserStore
from bowhead_gateway.feishu import long_connection as feishu_long_connection_module
from bowhead_gateway.feishu import renderer
from bowhead_gateway.feishu.bridge import FeishuTurnBridge, extract_text, parse_message_event
from bowhead_gateway.feishu.channel import FeishuChannel
from bowhead_gateway.feishu.config import (
    DbBackedFeishuAppConfigResolver,
    EnvFeishuAppConfigResolver,
)
from bowhead_gateway.feishu.long_connection import (
    FeishuCardAwareWSClient,
    FeishuConnectionRuntime,
    FeishuLongConnectionWorker,
)
from bowhead_gateway.feishu.qr import QrPayloadTooLongError, render_setup_qr_svg
from bowhead_gateway.feishu.security import (
    FeishuSecurityConfig,
    FeishuSecurityError,
    parse_callback_body,
)
from bowhead_gateway.feishu.store import FeishuEventStore
from bowhead_gateway.im.error_messages import im_error_message
from bowhead_gateway.main import _load_dotenv_into_process
from bowhead_gateway.member_resolver import MemberUidResolver
from bowhead_gateway.public_entry_context import (
    PublicAccessContext,
    reset_public_access_context,
    set_public_access_context,
)
from bowhead_gateway.routes import chat as chat_routes
from bowhead_gateway.routes import feishu as feishu_routes
from bowhead_gateway.settings import Settings
from cryptography.fernet import Fernet
from fastapi import FastAPI
from fastapi.testclient import TestClient
from gateway_legacy_database import TARGET_FILES
from lark_oapi.ws.const import (
    HEADER_MESSAGE_ID,
    HEADER_SEQ,
    HEADER_SUM,
    HEADER_TRACE_ID,
    HEADER_TYPE,
)
from lark_oapi.ws.enum import FrameType, MessageType
from lark_oapi.ws.pb.pbbp2_pb2 import Frame

from bowhead_core import OrderedTurnLogSink, SessionStore, TurnLogStore
from bowhead_router import AgentBinding, ProviderConfig

REAL_FEISHU_WEBHOOK_FIXTURE = Path(__file__).parent / "fixtures" / "feishu" / "encrypted_webhook_real.json"


@pytest.fixture(autouse=True)
def business_copy_identity(monkeypatch):
    """Pin historical display copy without changing the installed adapters."""
    from bowhead_gateway import product_identity

    monkeypatch.setattr(product_identity, "read_build_edition", lambda: "business")


class _LegacySurfaceProtocolStore:
    def __init__(self, *, version: int | None = None, error=None) -> None:
        self.version = version
        self.error = error

    async def read_persisted_turn_protocol_binding(self, **_kwargs):
        if self.error is not None:
            raise self.error
        return "feishu:tenant_1:oc_chat:ou_user", self.version


def test_feishu_security_verifies_challenge_token() -> None:
    body = {"type": "url_verification", "token": "tok", "challenge": "abc"}
    parsed = parse_callback_body(
        raw_body=json.dumps(body).encode(),
        headers={},
        config=FeishuSecurityConfig(verification_token="tok"),
    )
    assert parsed["challenge"] == "abc"

    with pytest.raises(FeishuSecurityError):
        parse_callback_body(
            raw_body=json.dumps({**body, "token": "bad"}).encode(),
            headers={},
            config=FeishuSecurityConfig(verification_token="tok"),
        )


def test_feishu_security_decrypts_encrypted_callback_with_signature() -> None:
    encrypt_key = "encrypt_key_for_test"
    payload = {
        "schema": "2.0",
        "header": {
            "token": "tok",
            "event_id": "evt_encrypted",
            "event_type": "im.message.receive_v1",
            "tenant_key": "tenant_1",
        },
        "event": {
            "message": {
                "message_id": "om_encrypted",
                "message_type": "text",
                "content": '{"text":"hello"}',
            },
        },
    }
    raw_body, headers = _encrypted_feishu_body(payload, encrypt_key)

    parsed = parse_callback_body(
        raw_body=raw_body,
        headers=headers,
        config=FeishuSecurityConfig(verification_token="tok", encrypt_key=encrypt_key),
    )

    assert parsed["header"]["event_id"] == "evt_encrypted"
    assert parsed["event"]["message"]["message_id"] == "om_encrypted"

    with pytest.raises(FeishuSecurityError):
        parse_callback_body(
            raw_body=raw_body,
            headers={**headers, "x-lark-signature": "bad"},
            config=FeishuSecurityConfig(verification_token="tok", encrypt_key=encrypt_key),
        )

    with pytest.raises(FeishuSecurityError):
        parse_callback_body(
            raw_body=raw_body,
            headers={**headers, "x-lark-signature": "坏签名"},
            config=FeishuSecurityConfig(verification_token="tok", encrypt_key=encrypt_key),
        )


def test_feishu_security_non_ascii_token_returns_security_error() -> None:
    with pytest.raises(FeishuSecurityError):
        parse_callback_body(
            raw_body=json.dumps(
                {
                    "type": "url_verification",
                    "token": "坏token",
                    "challenge": "abc",
                },
                ensure_ascii=False,
            ).encode(),
            headers={},
            config=FeishuSecurityConfig(verification_token="tok"),
        )


def test_feishu_security_real_encrypted_webhook_fixture_if_available() -> None:
    fixture_path = Path(
        os.environ.get("BOWHEAD_REAL_FEISHU_WEBHOOK_FIXTURE", str(REAL_FEISHU_WEBHOOK_FIXTURE)),
    )
    require_real = os.environ.get("BOWHEAD_REQUIRE_REAL_FEISHU_WEBHOOK_FIXTURE") == "1"
    if not fixture_path.exists():
        if require_real:
            pytest.fail(f"missing real Feishu encrypted webhook fixture: {fixture_path}")
        pytest.skip("real Feishu encrypted webhook fixture not captured yet")

    fixture = json.loads(fixture_path.read_text(encoding="utf-8"))
    if require_real and fixture.get("derived_from_real_feishu_callback") is not True:
        pytest.fail("fixture must be marked derived_from_real_feishu_callback=true")
    raw_body = _fixture_raw_body(fixture)
    headers = {str(k).lower(): str(v) for k, v in fixture.get("headers", {}).items()}
    config = FeishuSecurityConfig(
        verification_token=str(fixture.get("verification_token") or ""),
        encrypt_key=str(fixture.get("encrypt_key") or ""),
    )

    parsed = parse_callback_body(raw_body=raw_body, headers=headers, config=config)
    expected = fixture.get("expected") or {}
    if expected.get("event_type"):
        assert parsed["header"]["event_type"] == expected["event_type"]
    if expected.get("message_type"):
        assert parsed["event"]["message"]["message_type"] == expected["message_type"]
    if expected.get("challenge"):
        assert parsed["challenge"] == expected["challenge"]

    with pytest.raises(FeishuSecurityError):
        parse_callback_body(
            raw_body=raw_body,
            headers={**headers, "x-lark-signature": "bad"},
            config=config,
        )


def test_feishu_webhook_encrypted_challenge_route_returns_challenge() -> None:
    encrypt_key = "encrypt_key_for_test"
    app = _feishu_route_app(
        Settings(
            feishu_enabled=True,
            feishu_app_id="cli_app",
            feishu_app_secret="cli_secret",
            feishu_verification_token="tok",
            feishu_encrypt_key=encrypt_key,
            feishu_event_ingress="webhook",
        )
    )
    client = TestClient(app)
    raw_body, headers = _encrypted_feishu_body(
        {"type": "url_verification", "token": "tok", "challenge": "abc"},
        encrypt_key,
    )

    resp = client.post(
        "/api/v1/integrations/feishu/events",
        content=raw_body,
        headers=headers,
    )

    assert resp.status_code == 200
    assert resp.json() == {"challenge": "abc"}


def test_feishu_webhook_encrypted_event_rejects_missing_signature() -> None:
    encrypt_key = "encrypt_key_for_test"
    app = _feishu_route_app(
        Settings(
            feishu_enabled=True,
            feishu_app_id="cli_app",
            feishu_app_secret="cli_secret",
            feishu_verification_token="tok",
            feishu_encrypt_key=encrypt_key,
            feishu_event_ingress="webhook",
        )
    )
    client = TestClient(app)
    raw_body, headers = _encrypted_feishu_body(_message_event(), encrypt_key)

    resp = client.post(
        "/api/v1/integrations/feishu/events",
        content=raw_body,
        headers={key: value for key, value in headers.items() if key != "x-lark-signature"},
    )

    assert resp.status_code == 400
    assert resp.json()["detail"]["error"]["code"] == "feishu_security_error"
    assert "missing Feishu signature headers" in resp.json()["detail"]["error"]["message"]


def test_feishu_extract_text_keeps_words_matching_mention_display_name() -> None:
    text = extract_text(
        {
            "content": json.dumps(
                {"text": '<at id="bot">data</at> 看下 data 域收入'},
                ensure_ascii=False,
            ),
            "mentions": [{"key": '<at id="bot">data</at>', "name": "data"}],
        }
    )

    assert text == "看下 data 域收入"


def test_feishu_settings_and_app_config_resolver(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BOWHEAD_FEISHU_GROUP_PUBLIC_ANSWERS_ENABLED", "true")
    settings = Settings(
        feishu_enabled=True,
        feishu_app_id="cli_app",
        feishu_app_secret="cli_secret",
    )
    resolver = EnvFeishuAppConfigResolver(settings)
    config = resolver.resolve("tenant_1")

    assert settings.feishu_group_public_answers_enabled is True
    assert config.enabled is True
    assert config.app_type == "internal"
    assert config.group_public_answers_enabled is True
    assert config.token_cache_key("tenant_1") == ("cli_app", "tenant_1", "internal")


def test_gateway_loads_dotenv_for_non_settings_provider_env(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class _Log:
        def info(self, *args: Any, **kwargs: Any) -> None:
            pass

        def warning(self, *args: Any, **kwargs: Any) -> None:
            pass

    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    (tmp_path / ".env").write_text("DEEPSEEK_API_KEY=from-dotenv\n", encoding="utf-8")

    _load_dotenv_into_process(_Log())  # type: ignore[arg-type]

    assert os.environ["DEEPSEEK_API_KEY"] == "from-dotenv"

    monkeypatch.setenv("DEEPSEEK_API_KEY", "preexisting")
    (tmp_path / ".env").write_text("DEEPSEEK_API_KEY=from-dotenv\n", encoding="utf-8")

    _load_dotenv_into_process(_Log())  # type: ignore[arg-type]

    assert os.environ["DEEPSEEK_API_KEY"] == "preexisting"


def test_feishu_public_health_is_minimal_when_disabled() -> None:
    app = _feishu_route_app(Settings(feishu_enabled=False))
    client = TestClient(app)

    resp = client.get("/api/v1/integrations/feishu/health")

    assert resp.status_code == 200
    assert resp.json() == {"ok": True, "enabled": False, "degraded": False}


def test_feishu_public_health_does_not_require_public_entry_context() -> None:
    app = FastAPI()
    app.state.settings = Settings(feishu_enabled=False)
    app.include_router(feishu_routes.router, prefix="/api/v1/integrations/feishu")
    client = TestClient(app)

    resp = client.get("/api/v1/integrations/feishu/health")

    assert resp.status_code == 200
    assert resp.json() == {"ok": True, "enabled": False, "degraded": False}


def test_feishu_disabled_diagnostics_still_reports_missing_credentials() -> None:
    app = _feishu_route_app(Settings(feishu_enabled=False))
    app.dependency_overrides[feishu_routes.require_team_admin] = _test_team_admin
    client = TestClient(app)

    resp = client.get("/api/v1/integrations/feishu/admin/diagnostics")

    assert resp.status_code == 200
    diagnostics = resp.json()
    assert diagnostics["ok"] is True
    assert diagnostics["enabled"] is False
    assert diagnostics["degraded"] is False
    assert diagnostics["missing_config"] == []
    assert diagnostics["missing_credentials"] == [
        "app_id",
        "app_secret",
        "verification_token",
        "bot_open_id",
    ]


def test_feishu_admin_config_rejects_disabled_event_ingress() -> None:
    app = _feishu_route_app(Settings(feishu_enabled=False))
    app.dependency_overrides[feishu_routes.require_team_admin] = _test_team_admin
    client = TestClient(app)

    resp = client.patch(
        "/api/v1/integrations/feishu/admin/config",
        json={"event_ingress": "disabled"},
    )

    assert resp.status_code == 422


def test_feishu_disabled_health_degrades_when_stale_long_connection_restart_is_pending() -> None:
    app = _feishu_route_app(
        Settings(
            feishu_enabled=False,
            feishu_event_ingress="disabled",
        )
    )
    app.state.feishu_event_store = object()
    app.state.feishu_long_connection_runtime = {
        "worker_signature": "1|long_connection|cli_app|deadbeefcafe",
        "restart_required": True,
        "message": "Long-connection settings changed. Restart the gateway/worker before claiming production readiness.",
        "changed_fields": ["enabled"],
    }
    client = TestClient(app)

    resp = client.get("/api/v1/integrations/feishu/health")

    assert resp.status_code == 200
    assert resp.json() == {"ok": False, "enabled": False, "degraded": True}


def test_feishu_event_callback_fails_closed_when_disabled_or_unconfigured() -> None:
    disabled = TestClient(_feishu_route_app(Settings(feishu_enabled=False)))
    resp = disabled.post("/api/v1/integrations/feishu/events", json={})
    assert resp.status_code == 503
    assert resp.json()["detail"]["error"]["code"] == "feishu_disabled_or_unconfigured"

    unconfigured = TestClient(
        _feishu_route_app(
            Settings(
                feishu_enabled=True,
                feishu_app_id="cli_app",
                feishu_app_secret="cli_secret",
                feishu_event_ingress="webhook",
            )
        )
    )
    resp = unconfigured.post("/api/v1/integrations/feishu/events", json={})
    assert resp.status_code == 503
    assert "verification token" in resp.json()["detail"]["error"]["message"]


def test_feishu_long_connection_ingress_does_not_require_webhook_token() -> None:
    app = _feishu_route_app(
        Settings(
            feishu_enabled=True,
            feishu_app_id="cli_app",
            feishu_app_secret="cli_secret",
            feishu_bot_open_id="ou_bot",
            feishu_event_ingress="long_connection",
        )
    )
    app.state.feishu_event_store = object()
    app.state.feishu_long_connection_worker = _FakeRunningLongConnectionWorker()
    app.dependency_overrides[feishu_routes.require_team_admin] = _test_team_admin
    client = TestClient(app)

    diag = client.get("/api/v1/integrations/feishu/admin/diagnostics").json()
    assert diag["degraded"] is False
    assert diag["event_ingress"] == "long_connection"
    assert diag["auth_mode"] == "dev"
    assert diag["prod_auth_mode"] is False
    assert "verification_token" not in diag["missing_config"]
    checklist = {item["key"]: item for item in diag["setup_checklist"]}
    assert checklist["prod_auth_mode"]["status"] == "degraded"

    resp = client.post("/api/v1/integrations/feishu/events", json={})
    assert resp.status_code == 503
    assert "current ingress is long_connection" in resp.json()["detail"]["error"]["message"]


def test_feishu_long_connection_health_degrades_without_worker() -> None:
    app = _feishu_route_app(
        Settings(
            feishu_enabled=True,
            feishu_app_id="cli_app",
            feishu_app_secret="cli_secret",
            feishu_bot_open_id="ou_bot",
            feishu_event_ingress="long_connection",
        )
    )
    app.state.feishu_event_store = object()
    app.dependency_overrides[feishu_routes.require_team_admin] = _test_team_admin
    client = TestClient(app)

    diag = client.get("/api/v1/integrations/feishu/admin/diagnostics").json()
    public = client.get("/api/v1/integrations/feishu/health").json()

    assert diag["degraded"] is True
    assert "long_connection_worker" in diag["missing_config"]
    assert public == {"ok": False, "enabled": True, "degraded": True}


def test_feishu_admin_diagnostics_reports_missing_llm_provider_secret(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("MISSING_LLM_KEY", raising=False)
    app = _feishu_route_app(
        Settings(
            feishu_enabled=True,
            feishu_app_id="cli_app",
            feishu_app_secret="cli_secret",
            feishu_bot_open_id="ou_bot",
            feishu_event_ingress="long_connection",
        )
    )
    app.state.feishu_event_store = object()
    app.state.feishu_long_connection_worker = _FakeRunningLongConnectionWorker()
    app.state.routing_config_loaded = SimpleNamespace(
        providers=[
            ProviderConfig(
                name="missing_provider",
                type="anthropic_compatible",
                api_key_ref="env://MISSING_LLM_KEY",
            ),
        ],
        agent_bindings=[
            AgentBinding(
                agent_type="lead",
                primary=("missing_provider", "model"),
            ),
        ],
    )
    app.dependency_overrides[feishu_routes.require_team_admin] = _test_team_admin
    client = TestClient(app)

    diag = client.get("/api/v1/integrations/feishu/admin/diagnostics").json()

    assert diag["degraded"] is True
    assert "llm_provider_secret:missing_provider" in diag["missing_config"]
    assert diag["missing_llm_provider_secrets"] == ["missing_provider"]
    assert diag["llm_provider_secrets"] == [
        {
            "provider": "missing_provider",
            "type": "anthropic_compatible",
            "secret_ref": "env://MISSING_LLM_KEY",
            "configured": False,
        }
    ]


def test_feishu_long_connection_starts_after_runtime_dependencies() -> None:
    source = (Path(__file__).resolve().parents[1] / "src/bowhead_gateway/main.py").read_text(encoding="utf-8")
    start_idx = source.index("feishu_channel_task = asyncio.create_task(feishu_channel.run()")

    for marker in (
        "app.state.user_store = user_store",
        # Entitlements are installed by the edition composition step.
        "await initialize_entitlement_services(app, user_store, _deployment_mode)",
        "app.state.team_router_registry = _team_router_registry",
        "app.state.tool_auth_registry = tool_auth_registry",
        "app.state.member_resolver = MemberUidResolver()",
    ):
        assert source.index(marker) < start_idx


@pytest.mark.asyncio
async def test_feishu_reconcile_closes_socket_and_joins_thread_without_stopping_gateway(monkeypatch) -> None:
    from dataclasses import replace

    from fastapi.responses import StreamingResponse
    from websockets.asyncio.server import serve

    app = FastAPI()
    stream_started = asyncio.Event()
    finish_stream = asyncio.Event()
    schedule_ticks = 0

    @app.get("/events")
    async def stream():
        async def events():
            stream_started.set()
            yield "data: before\n\n"
            await finish_stream.wait()
            yield "data: after\n\n"

        return StreamingResponse(events(), media_type="text/event-stream")

    @app.get("/existing-request")
    async def request():
        return {"ok": True}

    async def scheduled_work():
        nonlocal schedule_ticks
        while True:
            schedule_ticks += 1
            await asyncio.sleep(0.01)

    gateway_loop = asyncio.get_running_loop()
    accepted = asyncio.Queue()
    disconnected = asyncio.Queue()

    async def handle_socket(socket):
        await accepted.put(socket)
        await socket.wait_closed()
        await disconnected.put(socket)

    async def wait_until_connected(worker):
        async with asyncio.timeout(5):
            while worker.status["phase"] != "connected":
                await asyncio.sleep(0.01)

    async with serve(handle_socket, "127.0.0.1", 0) as server:
        port = server.sockets[0].getsockname()[1]

        async def discover(self, *args, **kwargs):
            return httpx.Response(
                200,
                request=httpx.Request("POST", "https://example.test"),
                json={"code": 0, "data": {"URL": f"ws://127.0.0.1:{port}/?device_id=client&service_id=1"}},
            )

        monkeypatch.setattr(feishu_long_connection_module.httpx2.AsyncClient, "post", discover)
        http = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://example.test")
        schedule = asyncio.create_task(scheduled_work())
        stream_request = asyncio.create_task(http.get("/events"))
        await asyncio.wait_for(stream_started.wait(), 5)
        before = schedule_ticks
        runtime = FeishuConnectionRuntime()
        config = EnvFeishuAppConfigResolver(
            Settings(feishu_enabled=True, feishu_app_id="cli_test", feishu_app_secret="one", feishu_event_ingress="long_connection")
        ).resolve("")
        original_sdk_loop = lark_ws_client.loop

        def make_worker(config):
            return FeishuLongConnectionWorker(
                bridge=_FakeLongConnectionBridge(),
                store=object(),
                app_config_resolver=None,
                connection_config=config,
            )

        try:
            first = await runtime.reconcile("team", lambda: config, make_worker)
            assert first is not None
            first_socket = await asyncio.wait_for(accepted.get(), 5)
            await wait_until_connected(first)
            config = replace(config, app_secret="two")
            second = await runtime.reconcile("team", lambda: config, make_worker)
            assert second is not None and second is not first
            assert not first.status["thread_alive"]
            assert await asyncio.wait_for(disconnected.get(), 5) is first_socket
            assert first_socket.close_code == 1000
            second_socket = await asyncio.wait_for(accepted.get(), 5)
            await wait_until_connected(second)
            config = replace(config, event_ingress="webhook")
            assert await runtime.reconcile("team", lambda: config, make_worker) is None
            assert await asyncio.wait_for(disconnected.get(), 5) is second_socket
            assert second_socket.close_code == 1000
            assert not second.status["thread_alive"]
            assert not runtime.workers
            assert asyncio.get_running_loop() is gateway_loop
            assert lark_ws_client.loop is original_sdk_loop
            assert (await http.get("/existing-request")).json() == {"ok": True}
            assert not stream_request.done()
            finish_stream.set()
            assert (await asyncio.wait_for(stream_request, 5)).text == "data: before\n\ndata: after\n\n"
            assert schedule_ticks > before
        finally:
            schedule.cancel()
            await asyncio.gather(schedule, return_exceptions=True)
            finish_stream.set()
            await asyncio.gather(stream_request, return_exceptions=True)
            await http.aclose()
            await runtime.close()


def test_feishu_admin_diagnostics_exposes_setup_details() -> None:
    app = _feishu_route_app(
        Settings(
            feishu_enabled=True,
            feishu_app_id="cli_app",
            feishu_app_secret="cli_secret",
            feishu_event_ingress="webhook",
        )
    )
    app.dependency_overrides[feishu_routes.require_team_admin] = _test_team_admin
    client = TestClient(app)

    resp = client.get("/api/v1/integrations/feishu/admin/diagnostics")

    assert resp.status_code == 200
    data = resp.json()
    assert data["enabled"] is True
    assert data["degraded"] is True
    assert "verification_token" in data["missing_config"]
    assert data["event_subscription_url"].endswith("/api/v1/integrations/feishu/events")
    assert "im.message.receive_v1" in data["required_event_subscriptions"][0]
    assert any("im:message:send_as_bot" in item for item in data["required_permissions"])
    checklist = {item["key"]: item for item in data["setup_checklist"]}
    assert checklist["app_credentials"]["status"] == "ok"
    assert checklist["prod_auth_mode"]["status"] == "degraded"
    assert checklist["webhook_security"]["status"] == "missing"
    assert checklist["card_callback_routing"]["status"] == "manual"
    assert checklist["contact_email_permission"]["status"] == "manual"
    launch_record = data["launch_record_template"]
    assert "Bowhead x Feishu Launch Record" in launch_record
    assert "cli_***" in launch_record
    assert "cli_secret" not in launch_record
    assert "Gateway auth mode" in launch_record
    assert "Smoke Tests" in launch_record


def test_feishu_diagnostics_callback_urls_do_not_trust_request_host() -> None:
    # A bare request Host is not a public URL authority.
    app = _feishu_route_app(
        Settings(
            feishu_enabled=True,
            feishu_app_id="cli_app",
            feishu_app_secret="cli_secret",
            feishu_event_ingress="webhook",
        )
    )
    app.dependency_overrides[feishu_routes.require_team_admin] = _test_team_admin
    client = TestClient(app, base_url="http://bowhead.acme.test")

    data = client.get("/api/v1/integrations/feishu/admin/diagnostics").json()

    assert data["event_subscription_url"] == ("https://bowhead.example.com/api/v1/integrations/feishu/events")
    assert data["card_callback_url"] == ("https://bowhead.example.com/api/v1/integrations/feishu/card-callback")
    assert "bowhead.acme.test" not in data["event_subscription_url"]


def test_feishu_diagnostics_callback_urls_use_resolved_public_entry() -> None:
    app = _feishu_route_app(
        Settings(
            feishu_enabled=True,
            feishu_app_id="cli_app",
            feishu_app_secret="cli_secret",
            feishu_event_ingress="webhook",
        )
    )
    app.dependency_overrides[feishu_routes.require_team_admin] = _test_team_admin
    client = TestClient(app, base_url="http://internal-host")

    data = client.get("/api/v1/integrations/feishu/admin/diagnostics").json()

    assert data["event_subscription_url"] == ("https://bowhead.example.com/api/v1/integrations/feishu/events")


def test_feishu_diagnostics_callback_urls_use_resolved_entry_prefix() -> None:
    app = _feishu_route_app(
        Settings(
            feishu_enabled=True,
            feishu_app_id="cli_app",
            feishu_app_secret="cli_secret",
            feishu_event_ingress="webhook",
        ),
        public_base_url="https://dev.example.com/bowhead",
    )
    app.dependency_overrides[feishu_routes.require_team_admin] = _test_team_admin
    client = TestClient(app, base_url="http://internal-host")

    data = client.get("/api/v1/integrations/feishu/admin/diagnostics").json()

    assert data["event_subscription_url"] == ("https://dev.example.com/bowhead/api/v1/integrations/feishu/events")
    assert data["card_callback_url"] == ("https://dev.example.com/bowhead/api/v1/integrations/feishu/card-callback")


def test_feishu_diagnostics_callback_urls_ignore_forged_x_forwarded_host() -> None:
    # B2 security: there is no reverse proxy in front (direct docker port-map), so a
    # client-supplied X-Forwarded-Host must NOT be trusted — otherwise a caller could inject
    # an arbitrary origin into the Feishu callback / OAuth-redirect URLs (host-header injection).
    app = _feishu_route_app(
        Settings(
            feishu_enabled=True,
            feishu_app_id="cli_app",
            feishu_app_secret="cli_secret",
            feishu_event_ingress="webhook",
        )
    )
    app.dependency_overrides[feishu_routes.require_team_admin] = _test_team_admin
    client = TestClient(app, base_url="http://real.host")

    data = client.get(
        "/api/v1/integrations/feishu/admin/diagnostics",
        headers={"X-Forwarded-Host": "attacker.evil", "X-Forwarded-Proto": "https"},
    ).json()

    # Neither bare Host nor untrusted forwarding headers become URL authority.
    assert data["event_subscription_url"] == "https://bowhead.example.com/api/v1/integrations/feishu/events"
    assert "real.host" not in data["event_subscription_url"]
    assert "attacker.evil" not in data["event_subscription_url"]
    assert "attacker.evil" not in data["card_callback_url"]


def test_feishu_admin_diagnostics_accepts_production_equivalent_auth_mode() -> None:
    app = _feishu_route_app(
        Settings(
            auth_mode="jwt",
            feishu_enabled=True,
            feishu_app_id="cli_app",
            feishu_app_secret="cli_secret",
            feishu_bot_open_id="ou_bot",
            feishu_event_ingress="long_connection",
        )
    )
    app.state.feishu_event_store = object()
    app.state.feishu_long_connection_worker = _FakeRunningLongConnectionWorker()
    app.dependency_overrides[feishu_routes.require_team_admin] = _test_team_admin
    client = TestClient(app)

    diag = client.get("/api/v1/integrations/feishu/admin/diagnostics").json()

    assert diag["degraded"] is False
    assert diag["auth_mode"] == "jwt"
    assert diag["prod_auth_mode"] is True
    checklist = {item["key"]: item for item in diag["setup_checklist"]}
    assert checklist["prod_auth_mode"]["status"] == "ok"


def test_feishu_admin_create_setup_session(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    store = FeishuEventStore(tmp_path / "feishu.db")
    asyncio.run(store.initialize())
    app = _feishu_route_app(
        Settings(
            feishu_enabled=True,
        )
    )
    app.state.feishu_event_store = store
    app.dependency_overrides[feishu_routes.require_team_admin] = _test_team_admin_with_identity
    client = TestClient(app)

    resp = client.post(
        "/api/v1/integrations/feishu/admin/setup-sessions",
        json={"workspace_id": "ws_1", "tenant_key": "tenant_1"},
    )

    assert resp.status_code == 200
    data = resp.json()
    assert data["id"].startswith("fss_")
    assert data["workspace_id"] == "ws_1"
    assert data["tenant_key"] == "tenant_1"
    assert data["app_type"] == "internal_guided"
    assert data["setup_url"] == (f"https://bowhead.example.com/team/settings/integrations/feishu/?stage=02&setup={data['id']}")
    assert data["qr_payload"] == data["setup_url"]
    assert data["qr_svg_url"].endswith(f"/admin/setup-sessions/{data['id']}/qr.svg")
    assert data["test_phrase"].endswith(data["id"][-8:])
    serialized = json.dumps(data, ensure_ascii=False).lower()
    assert "secret" not in serialized
    assert "nonce" not in serialized

    qr_resp = client.get(data["qr_svg_url"])
    assert qr_resp.status_code == 200
    assert qr_resp.headers["content-type"].startswith("image/svg+xml")
    assert qr_resp.headers["cache-control"] == "no-store"
    assert "<svg" in qr_resp.text
    assert 'viewBox="0 0 65 65"' in qr_resp.text
    assert "<path" in qr_resp.text

    stored = asyncio.run(store.get_setup_session(data["id"]))
    assert stored is not None
    assert stored.team_id == "team_1"
    assert stored.created_by_user_id == "usr_admin"


def test_feishu_setup_qr_svg_renderer_rejects_oversized_payload() -> None:
    svg = render_setup_qr_svg("https://bowhead.example.com/settings?feishuSetup=fss_test")

    assert svg.startswith("<svg")
    assert 'role="img"' in svg
    assert 'shape-rendering="crispEdges"' in svg
    assert "<path" in svg

    with pytest.raises(QrPayloadTooLongError):
        render_setup_qr_svg("x" * 272)


def test_feishu_setup_qr_is_scoped_to_admin_team(tmp_path) -> None:
    store = FeishuEventStore(tmp_path / "feishu.db")
    asyncio.run(store.initialize())
    app = _feishu_route_app(Settings(feishu_enabled=True))
    app.state.feishu_event_store = store
    app.dependency_overrides[feishu_routes.require_team_admin] = _test_team_admin_with_identity
    client = TestClient(app)
    created = client.post("/api/v1/integrations/feishu/admin/setup-sessions").json()

    app.dependency_overrides[feishu_routes.require_team_admin] = _test_other_team_admin
    denied = client.get(created["qr_svg_url"])

    assert denied.status_code == 404


def test_feishu_admin_config_rejects_secret_without_fernet(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("BOWHEAD_FERNET_KEY", raising=False)
    store = FeishuEventStore(tmp_path / "feishu.db")
    asyncio.run(store.initialize())
    app = _feishu_route_app(Settings(feishu_enabled=True))
    app.state.feishu_event_store = store
    app.dependency_overrides[feishu_routes.require_team_admin] = _test_team_admin_with_identity
    client = TestClient(app)

    resp = client.patch(
        "/api/v1/integrations/feishu/admin/config",
        json={"app_secret": "secret_should_not_persist"},
    )

    assert resp.status_code == 409
    assert asyncio.run(store.get_app_config()) is None


def test_feishu_admin_config_patch_is_write_only_and_refreshes_runtime(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("BOWHEAD_FERNET_KEY", Fernet.generate_key().decode())
    store = FeishuEventStore(tmp_path / "feishu.db")
    asyncio.run(store.initialize())
    app = _feishu_route_app(
        Settings(
            feishu_enabled=False,
            feishu_app_id="cli_env",
            feishu_app_secret="env_secret",
            feishu_verification_token="env_token",
            feishu_encrypt_key="env_encrypt",
        )
    )
    app.state.feishu_event_store = store
    clearable = _ClearableFeishuClient()
    app.state.feishu_client = clearable
    app.dependency_overrides[feishu_routes.require_team_admin] = _test_team_admin_with_identity
    client = TestClient(app)

    before = client.get("/api/v1/integrations/feishu/admin/config").json()
    assert before["source"] == "env"
    assert before["app_id"] == "cli_env"
    assert before["app_secret_configured"] is True
    assert before["secret_sources"]["app_secret"] == "env"

    resp = client.patch(
        "/api/v1/integrations/feishu/admin/config",
        json={
            "enabled": True,
            "event_ingress": "webhook",
            "app_id": "cli_db",
            "app_secret": "db_secret",
            "verification_token": "db_token",
            "encrypt_key": "db_encrypt",
            "bot_open_id": "ou_bot_db",
            "group_public_answers_enabled": True,
        },
    )

    assert resp.status_code == 200
    data = resp.json()
    serialized = json.dumps(data, ensure_ascii=False)
    assert "db_secret" not in serialized
    assert "db_token" not in serialized
    assert "db_encrypt" not in serialized
    assert data["source"] == "db"
    assert data["enabled"] is True
    assert data["app_id"] == "cli_db"
    assert data["bot_open_id"] == "ou_bot_db"
    assert data["secret_sources"]["app_secret"] == "db"
    assert clearable.cleared == 1

    resolver = app.state.feishu_app_config_resolver
    assert isinstance(resolver, DbBackedFeishuAppConfigResolver)
    resolved = resolver.resolve("")
    assert resolved.app_id == "cli_db"
    assert resolved.app_secret == "db_secret"
    assert resolved.verification_token == "db_token"
    assert resolved.encrypt_key == "db_encrypt"
    assert resolved.group_public_answers_enabled is True
    assert app.state.feishu_security_config.bot_open_id == "ou_bot_db"
    assert app.state.feishu_security_config.verification_token == "db_token"


def test_feishu_restart_flag_clears_when_not_on_long_connection_and_no_worker_signature() -> None:
    app = _feishu_route_app(
        Settings(
            feishu_enabled=False,
            feishu_event_ingress="disabled",
        )
    )
    app.state.feishu_event_store = object()
    app.state.feishu_long_connection_runtime = {
        "worker_signature": None,
        "restart_required": True,
        "message": "stale restart requirement",
        "changed_fields": ["event_ingress"],
    }
    app.dependency_overrides[feishu_routes.require_team_admin] = _test_team_admin
    client = TestClient(app)

    diag = client.get("/api/v1/integrations/feishu/admin/diagnostics").json()

    assert diag["degraded"] is False
    assert diag["long_connection_restart_required"] is False
    assert "long_connection_restart_required" not in diag["missing_config"]
    checklist = {item["key"]: item for item in diag["setup_checklist"]}
    assert checklist["long_connection_restart"]["status"] == "ok"


def test_feishu_db_config_resolver_preserves_env_secret_fallback(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("BOWHEAD_FERNET_KEY", Fernet.generate_key().decode())
    store = FeishuEventStore(tmp_path / "feishu.db")
    asyncio.run(store.initialize())
    app = _feishu_route_app(
        Settings(
            feishu_enabled=True,
            feishu_app_id="cli_env",
            feishu_app_secret="env_secret",
        )
    )
    app.state.feishu_event_store = store
    app.dependency_overrides[feishu_routes.require_team_admin] = _test_team_admin_with_identity
    client = TestClient(app)

    resp = client.patch(
        "/api/v1/integrations/feishu/admin/config",
        json={"app_id": "cli_db"},
    )

    assert resp.status_code == 200
    resolver = app.state.feishu_app_config_resolver
    assert resolver.resolve("").app_id == "cli_db"
    assert resolver.resolve("").app_secret == "env_secret"
    assert resp.json()["secret_sources"]["app_secret"] == "env"


def test_feishu_admin_config_write_invalidates_cached_db_resolver(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("BOWHEAD_FERNET_KEY", Fernet.generate_key().decode())
    store = FeishuEventStore(tmp_path / "feishu.db")
    asyncio.run(store.initialize())
    app = _feishu_route_app(
        Settings(
            feishu_enabled=True,
            feishu_app_id="cli_env",
            feishu_app_secret="env_secret",
        )
    )
    app.state.feishu_event_store = store
    app.state.feishu_app_config_resolver = DbBackedFeishuAppConfigResolver(
        app.state.settings,
        str(store.db_path),
    )
    app.dependency_overrides[feishu_routes.require_team_admin] = _test_team_admin_with_identity
    resolver = app.state.feishu_app_config_resolver
    assert resolver.resolve("").app_id == "cli_env"
    client = TestClient(app)

    resp = client.patch(
        "/api/v1/integrations/feishu/admin/config",
        json={"app_id": "cli_new"},
    )

    assert resp.status_code == 200
    assert app.state.feishu_app_config_resolver is resolver
    assert resolver.resolve("").app_id == "cli_new"


def test_feishu_binding_session_complete_binds_current_user(tmp_path) -> None:
    store = FeishuEventStore(tmp_path / "feishu.db")
    asyncio.run(store.initialize())
    session = asyncio.run(
        store.create_binding_session(
            tenant_key="tenant_1",
            open_id="ou_user",
            union_id="on_union",
            email="feishu-alias@example.com",
            chat_id="oc_chat",
            source_message_id="om_1",
        )
    )
    app = _feishu_route_app(Settings(feishu_enabled=True))
    app.state.feishu_event_store = store
    app.dependency_overrides[feishu_routes._current_user] = _test_current_user
    client = TestClient(app)

    detail = client.get(f"/api/v1/integrations/feishu/bindings/{session.id}")
    assert detail.status_code == 200
    assert detail.json()["can_complete"] is True

    resp = client.post(f"/api/v1/integrations/feishu/bindings/{session.id}/complete")

    assert resp.status_code == 200
    data = resp.json()
    assert data["state"] == "bound"
    assert data["already_bound_to_current_user"] is True
    binding = asyncio.run(store.get_binding(tenant_key="tenant_1", open_id="ou_user"))
    assert binding is not None
    assert binding.bowhead_user_id == "usr_web"
    assert binding.email == "web@example.com"
    assert binding.binding_method == "manual_web"


def test_feishu_binding_session_complete_rejects_existing_other_user(tmp_path) -> None:
    store = FeishuEventStore(tmp_path / "feishu.db")
    asyncio.run(store.initialize())
    session = asyncio.run(
        store.create_binding_session(
            tenant_key="tenant_1",
            open_id="ou_user",
            union_id=None,
            email=None,
            chat_id="oc_chat",
            source_message_id="om_1",
        )
    )
    asyncio.run(
        store.upsert_binding(
            tenant_key="tenant_1",
            open_id="ou_user",
            union_id=None,
            email="other@example.com",
            bowhead_user_id="usr_other",
            binding_method="manual_web",
        )
    )
    app = _feishu_route_app(Settings(feishu_enabled=True))
    app.state.feishu_event_store = store
    app.dependency_overrides[feishu_routes._current_user] = _test_current_user
    client = TestClient(app)

    resp = client.post(f"/api/v1/integrations/feishu/bindings/{session.id}/complete")

    assert resp.status_code == 409


def _test_team_admin() -> object:
    return SimpleNamespace(id="usr_admin", team_id="team_1")


def _test_team_admin_with_identity() -> object:
    return SimpleNamespace(id="usr_admin", team_id="team_1")


def _test_other_team_admin() -> object:
    return SimpleNamespace(id="usr_admin_2", team_id="team_2")


def _test_current_user() -> object:
    return SimpleNamespace(id="usr_web", team_id="team_1", email="web@example.com")


class _ClearableFeishuClient:
    def __init__(self) -> None:
        self.cleared = 0

    def clear_tenant_token_cache(self) -> None:
        self.cleared += 1

    def tenant_token_cache_keys(self) -> list[tuple[str, str, str]]:
        return []


class _FakeLongConnectionBridge:
    def __init__(self) -> None:
        self.config = FeishuSecurityConfig(bot_open_id="ou_bot")
        self.handled = 0

    async def handle_message_event(self, body: dict[str, Any]) -> dict[str, Any]:
        del body
        self.handled += 1
        return {"status": "started"}

    async def handle_card_callback(self, body: dict[str, Any]) -> dict[str, Any]:
        del body
        return {"toast": {"type": "success", "content": "ok"}}


class _FailingLongConnectionBridge(_FakeLongConnectionBridge):
    async def handle_card_callback(self, body: dict[str, Any]) -> dict[str, Any]:
        raise RuntimeError("bridge down")


def _card_click(locale: str | None) -> dict[str, Any]:
    value: dict[str, Any] = {"bowhead_action": "live_callback_probe"}
    if locale is not None:
        value["locale"] = locale
    return {
        "schema": "2.0",
        "header": {"event_type": "card.action.trigger", "tenant_key": "tenant_1"},
        "event": {"operator": {"open_id": "ou_user"}, "action": {"value": value}},
    }


class _FakeRunningLongConnectionWorker:
    @property
    def status(self) -> dict[str, Any]:
        return {"running": True, "thread_alive": True, "start_error": None}


class _FakeWSDispatcher:
    def __init__(self) -> None:
        self.payloads: list[dict[str, Any]] = []

    def _do_without_validation(self, payload: bytes) -> dict[str, Any]:
        parsed = json.loads(payload.decode())
        self.payloads.append(parsed)
        return {"toast": {"type": "success", "content": "ok"}}


class _CapturingCardAwareWSClient(FeishuCardAwareWSClient):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self.written: list[bytes] = []

    async def _write_message(self, data: bytes) -> None:
        self.written.append(data)


def _add_frame_header(frame: Frame, key: str, value: str) -> None:
    header = frame.headers.add()
    header.key = key
    header.value = value


@pytest.mark.asyncio
async def test_feishu_event_store_claims_message_once(tmp_path) -> None:
    store = FeishuEventStore(tmp_path / "feishu.db")
    await store.initialize()

    assert await store.claim_message(event_id="evt_1", message_id="msg_1") is True
    assert await store.claim_message(event_id="evt_1", message_id="msg_1") is False
    assert await store.claim_message(event_id="evt_2", message_id="msg_1") is False
    await store.mark_message_status(message_id="msg_1", status="done")
    assert await store.claim_message(event_id="evt_3", message_id="msg_1") is False
    await store.mark_message_status(message_id="msg_1", status="failed")
    assert await store.claim_message(event_id="evt_4", message_id="msg_1") is True
    await store.upsert_turn_link(
        turn_id="turn_msg_1",
        session_id="s_1",
        tenant_key="tenant_1",
        chat_id="oc_chat",
        sender_open_id="ou_user",
        source_message_id="msg_1",
    )
    await store.mark_message_status(message_id="msg_1", status="failed")
    assert await store.claim_message(event_id="evt_5", message_id="msg_1") is False


@pytest.mark.asyncio
async def test_feishu_long_connection_worker_claims_and_dispatches_message(tmp_path) -> None:
    store = FeishuEventStore(tmp_path / "feishu.db")
    await store.initialize()
    bridge = _FakeLongConnectionBridge()
    worker = FeishuLongConnectionWorker(
        bridge=bridge,
        store=store,
        app_config_resolver=EnvFeishuAppConfigResolver(Settings()),
    )
    body = _message_event()

    await worker.handle_message_payload(body)
    await worker.handle_message_payload(body)

    assert bridge.handled == 1
    assert await store.get_message_status("om_msg") == "started"


@pytest.mark.asyncio
async def test_feishu_card_click_failure_toast_uses_the_card_language() -> None:
    """English run audit: card-click toasts were fixed Chinese; they follow the language the card was rendered in."""
    worker = FeishuLongConnectionWorker(
        bridge=_FailingLongConnectionBridge(),  # type: ignore[arg-type]
        store=object(),  # type: ignore[arg-type]
        app_config_resolver=EnvFeishuAppConfigResolver(Settings()),
    )

    english = await worker.handle_card_action_payload(_card_click("en-US"))
    chinese = await worker.handle_card_action_payload(_card_click("zh-CN"))
    unmarked = await worker.handle_card_action_payload(_card_click(None))

    assert english["toast"] == {"type": "warning", "content": "The action failed. Check its status in Bowhead Web."}
    assert chinese["toast"] == {"type": "warning", "content": "操作失败，请在 Bowhead Web 查看状态。"}
    # A card from before buttons carried a language: English, the product default.
    assert unmarked["toast"]["content"] == english["toast"]["content"]


def test_feishu_card_click_without_a_running_loop_answers_in_the_card_language() -> None:
    worker = FeishuLongConnectionWorker(
        bridge=_FakeLongConnectionBridge(),  # type: ignore[arg-type]
        store=object(),  # type: ignore[arg-type]
        app_config_resolver=EnvFeishuAppConfigResolver(Settings()),
    )

    assert worker._run_card_action_sync(_card_click("zh-CN"))["toast"]["content"] == "Bowhead 暂时无法处理卡片操作，请稍后再试。"
    assert worker._run_card_action_sync(_card_click("en-US"))["toast"]["content"] == "Bowhead can't handle card actions right now. Try again shortly."


def test_feishu_long_connection_card_action_returns_bridge_toast(tmp_path) -> None:
    loop = asyncio.new_event_loop()
    thread = threading.Thread(target=loop.run_forever, daemon=True)
    thread.start()
    try:
        worker = FeishuLongConnectionWorker(
            bridge=_FakeLongConnectionBridge(),  # type: ignore[arg-type]
            store=object(),  # type: ignore[arg-type]
            app_config_resolver=EnvFeishuAppConfigResolver(Settings()),
            loop=loop,
        )

        resp = worker._on_card_action(
            {
                "schema": "2.0",
                "header": {"event_type": "card.action.trigger", "tenant_key": "tenant_1"},
                "event": {
                    "operator": {"open_id": "ou_user"},
                    "action": {"value": {"bowhead_action": "live_callback_probe"}},
                },
            }
        )

        assert resp == {"toast": {"type": "success", "content": "ok"}}
    finally:
        loop.call_soon_threadsafe(loop.stop)
        thread.join(timeout=1)
        loop.close()


@pytest.mark.asyncio
async def test_feishu_card_aware_ws_client_dispatches_card_frames() -> None:
    handler = _FakeWSDispatcher()
    client = _CapturingCardAwareWSClient("cli_app", "secret", event_handler=handler)
    frame = Frame()
    frame.method = FrameType.DATA.value
    frame.SeqID = 1
    frame.LogID = 1
    frame.service = 1
    _add_frame_header(frame, HEADER_MESSAGE_ID, "card_msg_1")
    _add_frame_header(frame, HEADER_TRACE_ID, "trace_1")
    _add_frame_header(frame, HEADER_SUM, "1")
    _add_frame_header(frame, HEADER_SEQ, "0")
    _add_frame_header(frame, HEADER_TYPE, MessageType.CARD.value)
    frame.payload = json.dumps(
        {
            "schema": "2.0",
            "header": {
                "event_type": "card.action.trigger",
                "tenant_key": "tenant_1",
            },
            "event": {
                "operator": {"open_id": "ou_user"},
                "action": {"value": {"probe_id": "callback_1"}},
            },
        }
    ).encode()

    await client._handle_data_frame(frame)

    assert handler.payloads[0]["header"]["event_type"] == "card.action.trigger"
    assert client.written
    ack = Frame()
    ack.ParseFromString(client.written[-1])
    assert json.loads(ack.payload.decode())["code"] == 200


@pytest.mark.asyncio
async def test_feishu_card_aware_ws_client_ignores_unknown_event_frames() -> None:
    handler = _FakeWSDispatcher()
    client = _CapturingCardAwareWSClient("cli_app", "secret", event_handler=handler)
    frame = Frame()
    frame.method = FrameType.DATA.value
    frame.SeqID = 1
    frame.LogID = 1
    frame.service = 1
    _add_frame_header(frame, HEADER_MESSAGE_ID, "read_msg_1")
    _add_frame_header(frame, HEADER_TRACE_ID, "trace_1")
    _add_frame_header(frame, HEADER_SUM, "1")
    _add_frame_header(frame, HEADER_SEQ, "0")
    _add_frame_header(frame, HEADER_TYPE, MessageType.EVENT.value)
    frame.payload = json.dumps(
        {
            "schema": "2.0",
            "header": {
                "event_type": "im.message.message_read_v1",
                "tenant_key": "tenant_1",
            },
            "event": {},
        }
    ).encode()

    await client._handle_data_frame(frame)

    assert handler.payloads == []
    assert client.written
    ack = Frame()
    ack.ParseFromString(client.written[-1])
    assert json.loads(ack.payload.decode())["code"] == 200


@pytest.mark.asyncio
async def test_feishu_event_store_workspace_binding(tmp_path) -> None:
    store = FeishuEventStore(tmp_path / "feishu.db")
    await store.initialize()

    assert (
        await store.get_workspace_binding(
            tenant_key="tenant_1",
            chat_id="oc_chat",
            open_id="ou_user",
        )
        is None
    )
    await store.upsert_workspace_binding(
        tenant_key="tenant_1",
        chat_id="oc_chat",
        open_id="ou_user",
        bowhead_user_id="u_1",
        workspace_id="ws_1",
    )
    await store.upsert_workspace_binding(
        tenant_key="tenant_1",
        chat_id="oc_chat",
        open_id="ou_user",
        bowhead_user_id="u_1",
        workspace_id="ws_2",
    )

    binding = await store.get_workspace_binding(
        tenant_key="tenant_1",
        chat_id="oc_chat",
        open_id="ou_user",
    )
    assert binding is not None
    assert binding.workspace_id == "ws_2"


@pytest.mark.asyncio
async def test_feishu_event_store_binding_session_lifecycle(tmp_path) -> None:
    store = FeishuEventStore(tmp_path / "feishu.db")
    await store.initialize()

    session = await store.create_binding_session(
        tenant_key="tenant_1",
        open_id="ou_user",
        union_id="on_union",
        email=None,
        chat_id="oc_chat",
        source_message_id="om_1",
    )

    assert session.id.startswith("fbs_")
    assert session.state == "pending"
    assert session.bound_user_id is None
    fetched = await store.get_binding_session(session.id)
    assert fetched is not None
    assert fetched.open_id == "ou_user"
    assert fetched.email is None

    await store.complete_binding_session(session_id=session.id, bowhead_user_id="usr_1")
    completed = await store.get_binding_session(session.id)
    assert completed is not None
    assert completed.state == "bound"
    assert completed.bound_user_id == "usr_1"
    assert completed.completed_at is not None


@pytest.mark.asyncio
async def test_feishu_event_store_setup_session_is_unguessable_and_expiring(tmp_path) -> None:
    store = FeishuEventStore(tmp_path / "feishu.db")
    await store.initialize()

    session = await store.create_setup_session(
        team_id="team_1",
        workspace_id="ws_1",
        created_by_user_id="usr_admin",
        tenant_key="tenant_1",
        app_type="internal_guided",
        expires_in_seconds=900,
    )
    loaded = await store.get_setup_session(session.id)

    assert loaded is not None
    assert loaded.id.startswith("fss_")
    assert len(loaded.id) > 30
    assert len(loaded.nonce) > 16
    assert loaded.expires_at > loaded.created_at
    assert loaded.state == "created"
    assert loaded.app_type == "internal_guided"
    assert loaded.tenant_key == "tenant_1"


def test_parse_group_mention_event_cleans_bot_mention() -> None:
    body = _message_event(
        chat_type="group",
        content={"text": '<at id="bot">Bowhead</at> 帮我看 GMV'},
        mentions=[{"id": {"open_id": "ou_bot"}, "key": '<at id="bot">Bowhead</at>'}],
    )
    inbound = parse_message_event(body, bot_open_id="ou_bot")

    assert inbound is not None
    assert inbound.mentions_bot is True
    assert inbound.text == "帮我看 GMV"
    assert inbound.event_id == "evt_1"

    no_mention = _message_event(chat_type="group", mentions=[])
    inbound = parse_message_event(no_mention, bot_open_id="ou_bot")
    assert inbound is not None
    assert inbound.mentions_bot is False


def test_workspace_picker_card_has_owner_scoped_action() -> None:
    card = renderer.workspace_picker_card(
        [{"workspace_id": "ws_1", "name": "Demo", "role": "admin"}],
        allowed_open_id="ou_user",
        tenant_key="tenant_1",
        chat_id="oc_chat",
    )

    action = card["elements"][1]["actions"][0]
    assert action["value"]["bowhead_action"] == "workspace_select"
    assert action["value"]["allowed_open_id"] == "ou_user"
    assert action["value"]["workspace_id"] == "ws_1"


def test_spanish_workspace_picker_retains_locale_in_callback() -> None:
    card = renderer.workspace_picker_card(
        [{"workspace_id": "ws_1", "name": "Demo", "role": "admin"}],
        allowed_open_id="ou_user",
        tenant_key="tenant_1",
        chat_id="oc_chat",
        locale="es-MX",
    )
    assert card["header"]["title"]["content"] == "Elija un espacio"
    assert card["elements"][1]["actions"][0]["value"]["locale"] == "es-ES"


@pytest.mark.parametrize(("answer", "body"), [("", "完成。"), ("最终答案单独回复。", "最终答案已发送")])
def test_completed_status_card_is_a_short_receipt(answer, body) -> None:
    state = renderer.FeishuTurnCardState(locale="zh-CN")
    renderer.apply_event_to_state(state, "step_started", {"step_id": "step_query", "header_zh": "查询指标"})
    renderer.apply_event_to_state(state, "narrative.delta", {"delta": "核对去年同期。"})
    renderer.apply_event_to_state(state, "final_answer", {"text": answer})

    card = renderer.turn_status_card(state)
    assert len(card["elements"]) == 1
    assert body in card["elements"][0]["text"]["content"]
    assert "核对去年同期" not in json.dumps(card, ensure_ascii=False)
    assert "查询指标" not in json.dumps(card, ensure_ascii=False)


def test_status_card_strips_response_kind_and_headline_markers_from_narrative() -> None:
    """Old persisted narrative deltas may still carry the internal Lead markers."""
    state = renderer.FeishuTurnCardState(status="running", locale="zh-CN")
    for delta in ["<response_kind>chat</response_kind>\n\n<headline>营收", "持平</headline>\n\n正在查询 BI schema。"]:
        renderer.apply_event_to_state(state, "narrative.delta", {"delta": delta})

    dumped = json.dumps(renderer.turn_status_card(state), ensure_ascii=False)

    assert "正在查询 BI schema" in dumped
    assert "response_kind" not in dumped
    assert "headline" not in dumped
    assert "营收持平" not in dumped


def test_status_card_withdraws_narrative_of_a_restarted_model_attempt() -> None:
    """A Lead restart removes exactly its code points; a helper restart leaves Lead prose."""
    long_prefix = "前" * 2600
    state = renderer.FeishuTurnCardState(status="running", locale="zh-CN")
    for kind, payload in [
        ("narrative.delta", {"delta": long_prefix}),
        ("narrative.delta", {"delta": "中断的回答 😀"}),
        (
            "llm.stream_restarted",
            {"subagent_id": "sub_1", "parent_agent_id": "sub_1", "discarded_narrative_chars": 0, "discarded_partial_answer_chars": 4},
        ),
        ("llm.stream_restarted", {"subagent_id": "lead_root", "profile": "lead", "discarded_narrative_chars": 7, "discarded_step_ids": []}),
        ("narrative.delta", {"delta": "营收持平。"}),
    ]:
        renderer.apply_event_to_state(state, kind, payload)

    # Withdrawals count code points in the unclipped stream.
    assert state.narrative_stream == long_prefix + "营收持平。"
    assert renderer.answer_progress(state) == "前" * 71 + "…"
    short = renderer.FeishuTurnCardState(status="running", locale="zh-CN")
    renderer.apply_event_to_state(short, "narrative.delta", {"delta": "中断的回答 😀"})
    assert renderer.apply_event_to_state(short, "llm.stream_restarted", {"discarded_narrative_chars": 7})
    renderer.apply_event_to_state(short, "narrative.delta", {"delta": "营收持平。"})
    assert renderer.answer_progress(short) == "营收持平。"


def test_answer_card_converts_markdown_tables_to_feishu_table_component() -> None:
    card = renderer.answer_card(
        "**经营概览**\n\n| 指标 | 数值 |\n|---|---|\n| 营业额 | **51.80亿** |\n| 利润 | 8.94亿 |\n\n后续说明。", locale="zh-CN"
    )

    table = next(element for element in card["elements"] if element["tag"] == "table")
    dumped = json.dumps(card, ensure_ascii=False)

    assert table["columns"][0]["display_name"] == "指标"
    assert table["rows"][0]["col_0"] == "营业额"
    assert table["rows"][0]["col_1"] == "51.80亿"
    assert "| 指标 | 数值 |" not in dumped
    assert "后续说明" in dumped


def test_answer_card_converts_inline_chart_artifacts_to_feishu_chart_component() -> None:
    card = renderer.answer_card(
        "营业额趋势如下。",
        artifacts=[_sample_inline_chart_artifact()],
        locale="zh-CN",
    )

    chart = next(element for element in card["elements"] if element["tag"] == "chart")

    assert chart["aspect_ratio"] == "16:9"
    assert chart["chart_spec"]["type"] == "line"
    assert chart["chart_spec"]["xField"] == "月份"
    assert chart["chart_spec"]["yField"] == "营业额"
    assert chart["chart_spec"]["data"]["values"][0]["月份"] == "1月"


def test_large_result_tables_leave_room_for_the_answer_and_full_result_link() -> None:
    tables = [
        {"kind": "table", "data": {"columns": ["A", "B", "C", "D"], "rows": [["明" * 160] * 4] * 10}} for _ in range(renderer.MAX_TABLES_PER_CARD)
    ]
    card = renderer.answer_card("分析完成。", artifacts=tables, locale="zh-CN", result_url="https://bowhead.example/portal/s/s_result/")
    assert renderer.card_request_bytes(card) <= renderer.MAX_CARD_BODY_BYTES
    assert 0 < sum(element["tag"] == "table" for element in card["elements"]) < len(tables)
    assert card["elements"][0]["content"] == "分析完成。"
    button = card["elements"][-1]["actions"][0]
    assert button["text"]["content"] == "打开会话"
    assert button["url"] == "https://bowhead.example/portal/s/s_result/"


def test_report_card_drops_leading_newline_markers_and_keeps_markdown_layout() -> None:
    text = "<newline>\r\n<newline>\r\n你好！\r\n\r\n```text\r\n<newline>\r\n```"
    card = renderer.answer_card(text, locale="zh-CN", result_url="https://bowhead.example/report", has_report=True)
    assert card["elements"][0]["content"] == "你好！\n\n```text\n<newline>\n```"
    assert card["elements"][-1]["actions"][0]["text"]["content"] == "查看完整报告"
    assert renderer.answer_text("    <newline>\n") == "    <newline>\n"


def test_answer_card_preserves_the_data_of_a_chart_without_a_native_mapping() -> None:
    artifact = _sample_inline_chart_artifact()
    artifact["spec"]["kind"] = "heatmap"
    card = renderer.answer_card("分析完成。", artifacts=[artifact], locale="zh-CN")
    table = next(element for element in card["elements"] if element["tag"] == "table")
    assert table["rows"][0]["col_0"] == "1月"
    assert all(element["tag"] != "chart" for element in card["elements"])


def test_answer_card_never_draws_a_silently_partial_chart() -> None:
    """A chart that exceeds the card row limit links to the complete web view."""
    too_many = renderer.MAX_CHART_ROWS + 1
    artifact = _sample_inline_chart_artifact()
    artifact["spec"]["rows"] = [{"月份": f"D{i}", "营业额": float(i)} for i in range(too_many)]
    artifact["spec"]["row_count"] = too_many

    card = renderer.answer_card("营业额趋势如下。", artifacts=[artifact], locale="zh-CN")
    dumped = json.dumps(card, ensure_ascii=False)

    assert not [element for element in card["elements"] if element["tag"] == "chart"]
    assert f"共 {too_many} 行数据" in dumped
    assert "查看完整图表" in dumped


def _long_chart(title: str, n_rows: int, n_series: int = 1) -> dict[str, Any]:
    artifact = _sample_inline_chart_artifact()
    spec = artifact["spec"]
    spec["title"] = title
    spec["columns"] = [
        {"key": "月份", "header": "月份", "type": "categorical"},
        *[{"key": f"营业额{k}", "header": f"营业额{k}", "type": "numeric"} for k in range(n_series)],
    ]
    spec["rows"] = [{"月份": f"2026-01-{i:03d}", **{f"营业额{k}": 123456789.123 + i + k for k in range(n_series)}} for i in range(n_rows)]
    spec["row_count"] = n_rows
    return artifact


def test_answer_card_request_stays_under_the_feishu_limit() -> None:
    """飞书卡片请求体上限 30KB，超了整张答案卡发不出去（230025）——用户什么都收不到。

    review 实测：3 张 120 行的图 34.5KB（改动前同形状 15.5KB，因为后端只带 50 行）。
    超了从最后一张图起换成提示，直到请求体放得下。
    """
    charts = [_long_chart(f"图{n}", renderer.MAX_CHART_ROWS, n_series=2) for n in range(3)]
    unshrunk = renderer._card(title="t", template="green", elements=renderer._answer_elements(["营业额趋势如下。"], set(), artifacts=charts))
    assert renderer.card_request_bytes(unshrunk) > renderer.MAX_CARD_BODY_BYTES, "正对照：不收缩时确实超限"

    card = renderer.answer_card("营业额趋势如下。", artifacts=charts, locale="zh-CN")
    dumped = json.dumps(card, ensure_ascii=False)

    assert renderer.card_request_bytes(card) <= renderer.MAX_CARD_BODY_BYTES
    assert [e for e in card["elements"] if e["tag"] == "chart"], "放得下的图照画"
    assert "「图2」" in dumped and "卡片里放不下" in dumped, "换掉的是最后一张，且要说出来"


def test_answer_card_keeps_charts_that_fit() -> None:
    """放得下就照画：不能因为图「看起来大」就换成提示（review：4 指标 × 50 行的图约 15.7KB）。"""
    card = renderer.answer_card("营业额趋势如下。", artifacts=[_long_chart("四指标", 50, n_series=4)], locale="zh-CN")
    assert [e for e in card["elements"] if e["tag"] == "chart"]
    assert "卡片里放不下" not in json.dumps(card, ensure_ascii=False)


def test_long_answer_text_pushes_charts_out_before_the_card_breaks() -> None:
    """正文很长时，图 + 正文会一起顶破上限——先让图让位（此前正文长 + 图也会发不出去）。"""
    text = "营业额分析。" * 1300  # ≈7800 characters, near `MAX_CARD_MARKDOWN_CHARS`.
    charts = [_long_chart(f"图{n}", 100) for n in range(2)]
    card = renderer.answer_card(text, artifacts=charts, locale="zh-CN")
    assert renderer.card_request_bytes(card) <= renderer.MAX_CARD_BODY_BYTES
    assert "卡片里放不下" in json.dumps(card, ensure_ascii=False)


def test_answer_card_discloses_backend_top_n_under_the_chart() -> None:
    """后端取了 top-N（spec 只带部分行）时照画，但图下写明——与网页图下那句同一口径。"""
    artifact = _sample_inline_chart_artifact()
    artifact["spec"]["row_count"] = 98

    card = renderer.answer_card("营业额趋势如下。", artifacts=[artifact], locale="zh-CN")
    tags = [element["tag"] for element in card["elements"]]
    dumped = json.dumps(card, ensure_ascii=False)

    assert "chart" in tags
    assert tags[tags.index("chart") + 1] == "note"
    assert "仅显示前 2 项 / 共 98 项" in dumped


def test_answer_card_uses_the_series_wording_when_series_were_capped() -> None:
    """★ 系列被后端截过时要按**系列**的量词说 —— 少掉的行就是被截掉的系列，按行数说是假话。

    59 个省取前 15 时行数 708→180：卡片若沿用「仅显示前 180 项 / 共 708 项」，
    就把系列数说成了行数。网页图下同一口径（`ChartSubcaptions`），两处不能各说各的。
    """
    artifact = _sample_inline_chart_artifact()
    artifact["spec"]["row_count"] = 708
    artifact["spec"]["series_shown"] = 15
    artifact["spec"]["series_total"] = 59

    card = renderer.answer_card("各省走势如下。", artifacts=[artifact], locale="zh-CN")
    dumped = json.dumps(card, ensure_ascii=False)

    assert "共 59 条系列 / 按合计显示前 15 条" in dumped
    assert "仅显示前" not in dumped, "同一件事不能再按错误的量词说第二遍"


def test_answer_card_says_how_many_charts_did_not_fit() -> None:
    """Disclose every chart omitted because the card has reached its chart limit."""
    charts = []
    for i in range(6):
        a = _sample_inline_chart_artifact()
        a["id"] = f"sec_{i}"
        a["spec"] = {**a["spec"], "title": f"图{i}"}
        charts.append(a)

    card = renderer.answer_card("六张图如下。", artifacts=charts, locale="zh-CN")
    dumped = json.dumps(card, ensure_ascii=False)

    assert dumped.count('"tag": "chart"') == renderer.MAX_CHARTS_PER_CARD, "放得下的就画 3 张"
    assert "还有 3 张图" in dumped, f"没放下的必须说出来：{dumped[-400:]}"
    assert "「图3」" in dumped and "「图5」" in dumped, "要点名是哪几张"
    assert "网页端" in dumped, "要给出口"


def test_answer_card_reports_a_single_overflow_chart() -> None:
    """★ 正好 4 张图（只溢出 1 张）是最常见的形态，必须单独钉 —— 复审突变
    `if len(overflow) > 1` 在整套用例里存活过（4 张时又静默丢弃）。"""
    charts = []
    for i in range(4):
        a = _sample_inline_chart_artifact()
        a["id"] = f"sec_{i}"
        a["spec"] = {**a["spec"], "title": f"图{i}"}
        charts.append(a)

    dumped = json.dumps(renderer.answer_card("四张图。", artifacts=charts, locale="zh-CN"), ensure_ascii=False)
    assert dumped.count('"tag": "chart"') == 3
    assert "还有 1 张图" in dumped and "「图3」" in dumped, dumped[-300:]


def test_overflow_note_keeps_the_exit_even_with_very_long_titles() -> None:
    """★ 出口那半句在句尾，而 `_note` 会硬切在 300 字 —— 长标题必须先截短。"""
    charts = []
    for i in range(6):
        a = _sample_inline_chart_artifact()
        a["id"] = f"sec_{i}"
        a["spec"] = {**a["spec"], "title": "这是一个非常非常长的图表标题" * 30}
        charts.append(a)

    dumped = json.dumps(renderer.answer_card("t", artifacts=charts, locale="zh-CN"), ensure_ascii=False)
    assert "网页端" in dumped, "出口被 300 字硬切吃掉了"
    assert "还有 3 张图" in dumped


def test_overflow_note_does_not_say_the_count_twice() -> None:
    """★ 张数在句首已经说过一次，点名后面不必再说「等 N 张」。"""
    charts = []
    for i in range(7):
        a = _sample_inline_chart_artifact()
        a["id"] = f"sec_{i}"
        a["spec"] = {**a["spec"], "title": f"图{i}"}
        charts.append(a)

    dumped = json.dumps(renderer.answer_card("t", artifacts=charts, locale="zh-CN"), ensure_ascii=False)
    assert "还有 4 张图" in dumped
    assert "等 4 张" not in dumped, "同一个数说了两遍"
    assert "」 等）" in dumped or "」等）" in dumped, dumped[-260:]


def test_answer_card_says_nothing_extra_when_every_chart_fits() -> None:
    """负对照：3 张及以内一个字都不多说。"""
    for n in (1, 3):
        charts = []
        for i in range(n):
            a = _sample_inline_chart_artifact()
            a["id"] = f"sec_{i}"
            a["spec"] = {**a["spec"], "title": f"图{i}"}
            charts.append(a)
        dumped = json.dumps(renderer.answer_card("t", artifacts=charts, locale="zh-CN"), ensure_ascii=False)
        assert "一张卡片放不下" not in dumped, f"{n} 张图不该冒出溢出提示"


def test_undrawable_chart_kinds_do_not_count_toward_the_card_limit() -> None:
    """★ 表格 / KPI 本来就不画进卡片，不占图位，也不能被算进「没放下」里吓唬用户。"""
    charts = []
    for kind in ("table", "kpi", "table"):
        a = _sample_inline_chart_artifact()
        a["spec"] = {**a["spec"], "kind": kind, "title": f"{kind}段"}
        charts.append(a)
    for i in range(2):
        a = _sample_inline_chart_artifact()
        a["id"] = f"sec_line_{i}"
        a["spec"] = {**a["spec"], "title": f"折线{i}"}
        charts.append(a)

    dumped = json.dumps(renderer.answer_card("t", artifacts=charts, locale="zh-CN"), ensure_ascii=False)
    assert dumped.count('"tag": "chart"') == 2
    assert "一张卡片放不下" not in dumped, "只有 2 张画得出的图，不该说有图没放下"


def test_answer_card_reports_downsampling_with_the_time_point_wording() -> None:
    """★ 降采样按**时间点**说，且不再叠加按行数那句 —— 整段时间还在，只是点稀疏了。"""
    artifact = _sample_inline_chart_artifact()
    artifact["spec"]["row_count"] = 4500
    artifact["spec"]["points_shown"] = 805
    artifact["spec"]["points_total"] = 900

    dumped = json.dumps(renderer.answer_card("t", artifacts=[artifact], locale="zh-CN"), ensure_ascii=False)
    assert "共 900 个时间点 / 已按整体走势降采样至 805 个（首尾时刻保留）" in dumped
    assert "仅显示前" not in dumped, "按行数说会把「点稀疏」说成「后面那截没画」"


def test_answer_card_keeps_both_notes_when_rows_were_also_cut() -> None:
    """★ 行另有一刀（`top_n` 有值）时两句都要出 —— 让位只在行损失全来自系列截断时成立。"""
    artifact = _sample_inline_chart_artifact()
    artifact["spec"]["row_count"] = 708
    artifact["spec"]["top_n"] = 400
    artifact["spec"]["series_shown"] = 15
    artifact["spec"]["series_total"] = 59

    dumped = json.dumps(renderer.answer_card("t", artifacts=[artifact], locale="zh-CN"), ensure_ascii=False)
    assert "共 59 条系列 / 按合计显示前 15 条" in dumped
    assert "仅显示前 2 项 / 共 708 项" in dumped, "另一刀造成的行损失不能被吞掉"


def test_answer_card_keeps_row_wording_when_series_were_not_capped() -> None:
    """负对照：没截系列（字段缺省 / 相等）时仍按行数说，一个字都不改。"""
    for extra in ({}, {"series_shown": 15, "series_total": 15}):
        artifact = _sample_inline_chart_artifact()
        artifact["spec"]["row_count"] = 98
        artifact["spec"].update(extra)
        dumped = json.dumps(renderer.answer_card("t", artifacts=[artifact], locale="zh-CN"), ensure_ascii=False)
        assert "仅显示前 2 项 / 共 98 项" in dumped, f"extra={extra}"
        assert "条系列" not in dumped, f"extra={extra}：没截就别说"


def _sample_inline_chart_artifact() -> dict[str, Any]:
    return {
        "kind": "chart",
        "id": "sec_sales_line",
        "spec": {
            "kind": "line",
            "title": "营业额趋势",
            "rows": [
                {"月份": "1月", "营业额": 100.0},
                {"月份": "2月", "营业额": 120.0},
            ],
            "columns": [
                {"key": "月份", "header": "月份", "type": "categorical", "role": "x"},
                {"key": "营业额", "header": "营业额", "type": "numeric", "role": "y"},
            ],
            "row_count": 2,
        },
    }


def test_composed_children_follow_the_existing_card_chart_budget() -> None:
    artifact = _sample_inline_chart_artifact()
    children = []
    for index in range(4):
        child = copy.deepcopy(artifact["spec"])
        child["title"] = f"Panel {index}"
        children.append({"id": f"panel_{index}", "kind": "chart", "spec": child})
    children.append({"id": "details", "kind": "chart", "spec": {**artifact["spec"], "kind": "table"}})
    artifact["spec"] = {**artifact["spec"], "views": children}
    card = json.dumps(renderer.answer_card("Panels", artifacts=[artifact], locale="en-US"))
    assert card.count('"tag": "chart"') == 3
    assert "Panel 3" in card


@pytest.mark.asyncio
async def test_bridge_auto_binds_email_and_mirrors_turn_events(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    db_path = tmp_path / TARGET_FILES["core"]
    initialize_migrated_core_database(db_path.with_name("bowhead.db"))

    user_store = UserStore(db_path)
    await user_store.initialize()
    session_store = SessionStore(db_path)
    await session_store.initialize()
    turn_log_store = TurnLogStore(str(db_path))
    await turn_log_store.initialize()
    feishu_store = FeishuEventStore(db_path)
    await feishu_store.initialize()

    team = await user_store.create_team(name="Acme", domain="example.com", max_seats=5)
    await user_store.update_team_llm_config(team.id, _valid_team_llm_config())
    user = await user_store.create_user(
        team_id=team.id,
        email="alice@example.com",
        display_name="Alice",
        email_verified=True,
    )
    workspace_id = await user_store.sync_workspace_from_datarc(
        team_id=team.id,
        datarc_workspace_id="datarc_ws_1",
        name="Demo Workspace",
    )
    await user_store.add_member(workspace_id=workspace_id, user_id=user.id, role="member")

    fake_client = FakeFeishuClient(email="alice@example.com")
    orchestrator = FakeOrchestrator(
        session_store,
        inline_artifacts=[
            _sample_inline_chart_artifact(),
            {
                "kind": "table",
                "id": "sec_results",
                "data": {
                    "caption": "经营明细",
                    "columns": [
                        {"key": "amount", "header": "营业额", "unit": "万元"},
                        {"key": "rate", "header": "毛利率", "percent_scale": "fraction"},
                        {"key": "count", "header": "订单数"},
                        {"key": "flag", "header": "有效"},
                        {"key": "extra", "header": "其他"},
                    ],
                    "rows": [{"amount": 43964.125, "rate": 0.02125, "count": 0, "flag": False}] * 12,
                },
            },
        ],
    )
    registry = get_event_registry()
    registry.set_log_sink(OrderedTurnLogSink(turn_log_store))
    orchestrator.event_registry = registry
    app = FastAPI()
    app.state.settings = Settings()
    app.state.user_store = user_store
    app.state.session_store = session_store
    app.state.turn_log_store = turn_log_store
    app.state.orchestrator = orchestrator
    app.state.legacy_session_lifecycle_allowed = True
    app.state.member_resolver = StaticMemberResolver("member_1")
    app.state.datarc_connection_store = FakeDatarcConnectionStore(auth_key="team-key")
    app.state.datarc_client_factory = FakeDatarcClientFactory(object())
    app.state.entitlements = None
    app.state.team_router_registry = _StubTeamRouterRegistry()

    async def fast_run_turn_and_cleanup(
        orchestrator: FakeOrchestrator,
        req: TurnRequest,
        user_store: Any = None,
        team_id: str | None = None,
        metrics_log: Any = None,
        entitlements: Any = None,
        admitted_legacy_bus: Any = None,
        cleanup_grace_s: float = 5.0,
    ) -> None:
        assert admitted_legacy_bus is not None
        assert cleanup_grace_s == 5.0
        await orchestrator.run_turn(req)

    monkeypatch.setattr(chat_routes, "_run_turn_and_cleanup", fast_run_turn_and_cleanup)

    bridge = FeishuTurnBridge(
        app=app,
        client=fake_client,  # type: ignore[arg-type]
        store=feishu_store,
        config=FeishuSecurityConfig(bot_open_id="ou_bot"),
    )
    result = await bridge.handle_message_event(_message_event(content={"text": "看一下 GMV"}))

    assert result["status"] == "started"
    await _wait_for(lambda: len(_answer_cards(fake_client)) == 1)

    binding = await feishu_store.get_binding(tenant_key="tenant_1", open_id="ou_user")
    assert binding is not None
    assert binding.bowhead_user_id == user.id
    assert re.fullmatch(r"s_feishu_[0-9a-f]{64}", orchestrator.requests[0].session_id)
    assert orchestrator.requests[0].workspace_id == workspace_id
    assert orchestrator.requests[0].active_datarc_project == "datarc_ws_1"
    assert orchestrator.requests[0].member_uid == "member_1"
    assert fake_client.card_replies
    assert fake_client.patches
    assert fake_client.text_replies == []
    answer_card = _answer_cards(fake_client)[-1]
    assert answer_card["msg_type"] == "interactive"
    # No saved language preference: the Chinese question sets the turn and card language.
    assert orchestrator.requests[0].language_context.output_language == "zh-CN"
    assert "header" not in answer_card["content"]
    assert answer_card["content"]["elements"][0]["tag"] == "markdown"
    assert any(element["tag"] == "chart" for element in answer_card["content"]["elements"])
    table = next(element for element in answer_card["content"]["elements"] if element["tag"] == "table")
    assert table["columns"][0]["display_name"] == "营业额 (万元)"
    assert table["rows"][0] == {"col_0": "43964.125", "col_1": "2.12500", "col_2": "0", "col_3": "False"}
    assert len(table["rows"]) == 10 and len(table["columns"]) == 4
    assert "显示前 10/12 行 · 前 4/5 列" in json.dumps(answer_card["content"], ensure_ascii=False)
    assert "这是最终答案" in json.dumps(answer_card["content"], ensure_ascii=False)
    assert fake_client.patches[-1]["card"] == answer_card["content"]

    link = None
    for _ in range(100):
        link = await feishu_store.get_turn_link(orchestrator.requests[0].turn_id)
        if link is not None and link.answer_message_id is not None:
            break
        await asyncio.sleep(0.01)
    assert link is not None
    assert link.meta["workspace_id"] == workspace_id
    assert link.meta["datarc_workspace_id"] == "datarc_ws_1"
    assert link.answer_message_id is not None
    await _wait_for_dispatch_settlement_and_close(
        orchestrator,
        orchestrator.requests[0].turn_id,
    )


@pytest.mark.asyncio
async def test_bridge_threads_team_datarc_client_into_turn_request(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    team_datarc_client = FakeDatarcMembers("member_1")
    factory = FakeDatarcClientFactory(team_datarc_client)
    connections = FakeDatarcConnectionStore(auth_key="team-key")
    fixture.bridge.app.state.datarc_connection_store = connections
    fixture.bridge.app.state.datarc_client_factory = factory
    fixture.bridge.app.state.member_resolver = MemberUidResolver()

    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "看 GMV"}))

    assert result["status"] == "started"
    await _wait_for(lambda: len(_answer_cards(fixture.fake_client)) == 1)
    req = fixture.orchestrator.requests[0]
    assert req.datarc_client is team_datarc_client
    assert req.datarc_unavailable is False
    assert req.vector_client is None
    await _wait_for_dispatch_settlement_and_close(fixture.orchestrator, req.turn_id)
    assert req.datarc_binding.client is team_datarc_client
    assert req.datarc_source_evidence["connection_revision"] == req.datarc_binding.revision
    assert req.datarc_source_evidence["member_uid"] == "member_1"
    assert factory.calls == [("https://org.datarc.example", "team-key")]
    assert connections.listed_team_ids == [fixture.user.team_id]
    assert team_datarc_client.calls == [(fixture.datarc_workspace_ids[0], fixture.user.email)]


@pytest.mark.asyncio
async def test_bridge_fails_closed_when_team_datarc_connection_is_broken(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    fixture.bridge.app.state.datarc_connection_store = FakeDatarcConnectionStore(auth_key=None)
    fixture.bridge.app.state.datarc_client_factory = FakeDatarcClientFactory(object())

    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "看 GMV"}))

    assert result["status"] == "denied"
    assert fixture.orchestrator.requests == []


@pytest.mark.asyncio
async def test_legacy_feishu_resume_rebinds_the_pinned_datarc_source(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    from bowhead_gateway import turn_service

    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    store = ClarificationStore(fixture.feishu_store.db_path)
    await store.initialize()
    fixture.bridge.app.state.clarification_store = store
    datarc_client = FakeDatarcMembers("member_1")
    fixture.bridge.app.state.datarc_client_factory = FakeDatarcClientFactory(datarc_client)
    fixture.bridge.app.state.member_resolver = MemberUidResolver()
    clarification = await store.put(
        turn_id="t_legacy_datarc",
        user_id=fixture.user.id,
        workspace_id=fixture.workspace_ids[0],
        token="metric",
        rationale="Choose a metric",
        candidates=[ClarificationCandidate(value="revenue", label="Revenue")],
        kind="options",
        resume_context={
            "session_id": "feishu:legacy",
            "team_id": fixture.user.team_id,
            "user_text": "Compare sales",
            "active_datarc_project": fixture.datarc_workspace_ids[0],
            "member_uid": "legacy_member",
        },
    )
    await store.resolve(clarification.request_id, "revenue")
    captured = []

    async def spawn(_orchestrator, request, **_kwargs):
        captured.append(request)
        return SimpleNamespace(execution_generation=2)

    monkeypatch.setattr(turn_service, "spawn_resume_turn", spawn)
    assert await fixture.bridge._resume_clarification_turn(clarification.request_id, team_router=object()) is None
    assert len(captured) == 1
    request = captured[0]
    assert request.active_datarc_project == fixture.datarc_workspace_ids[0]
    assert request.member_uid == "member_1"
    assert request.datarc_binding.client is request.datarc_client
    assert request.datarc_source_evidence["connection_revision"] == request.datarc_binding.revision

    datarc_client.member_uid = ""
    assert await fixture.bridge._resume_clarification_turn(clarification.request_id, team_router=object()) == "terminal_protocol_surface_unavailable"
    assert len(captured) == 1


@pytest.mark.asyncio
async def test_bridge_email_miss_creates_manual_binding_session(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(
        tmp_path,
        monkeypatch,
        initialize_migrated_core_database,
        workspace_count=1,
    )
    fixture.fake_client.email = "missing@example.com"
    public_entries = PublicEntryStore(fixture.feishu_store.db_path)
    await public_entries.initialize()
    assert await public_entries.migrate_legacy("https://bowhead.example.com/bowhead") == 1
    fixture.bridge.app.state.public_entry_store = public_entries

    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "看 GMV"}))

    assert result["status"] == "needs_binding"
    assert fixture.orchestrator.requests == []
    assert not fixture.fake_client.patches
    assert await fixture.feishu_store.get_binding(tenant_key="tenant_1", open_id="ou_user") is None
    assert fixture.fake_client.card_replies
    card = fixture.fake_client.card_replies[-1]["content"]
    action = card["elements"][1]["actions"][0]
    assert action["url"].startswith(
        "https://bowhead.example.com/bowhead/me/integrations/feishu/bind/?session=fbs_",
    )
    session_id = action["url"].split("session=", 1)[1]
    session = await fixture.feishu_store.get_binding_session(session_id)
    assert session is not None
    assert session.email == "missing@example.com"
    assert session.source_message_id == "om_msg"


@pytest.mark.asyncio
async def test_bridge_binding_link_fails_closed_without_public_entry(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(
        tmp_path,
        monkeypatch,
        initialize_migrated_core_database,
        workspace_count=1,
    )
    fixture.fake_client.email = "missing@example.com"
    public_entries = PublicEntryStore(fixture.feishu_store.db_path)
    await public_entries.initialize()
    fixture.bridge.app.state.public_entry_store = public_entries

    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "看 GMV"}))

    assert result["status"] == "needs_binding"
    assert fixture.orchestrator.requests == []
    assert fixture.fake_client.card_replies
    card_text = json.dumps(fixture.fake_client.card_replies[-1]["content"], ensure_ascii=False)
    # No Bowhead account is known yet, so the copy follows the message language.
    assert "暂时无法生成绑定链接" in card_text
    assert "公开入口" in card_text
    assert "/me/integrations/feishu/bind/" not in card_text


@pytest.mark.asyncio
async def test_long_connection_message_status_moves_to_done_after_turn_completion(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    worker = FeishuLongConnectionWorker(
        bridge=fixture.bridge,
        store=fixture.feishu_store,
        app_config_resolver=EnvFeishuAppConfigResolver(Settings()),
    )

    await worker.handle_message_payload(_message_event(content={"text": "看 GMV"}))
    await _wait_for(lambda: len(_answer_cards(fixture.fake_client)) == 1)
    await _wait_for_message_status(fixture.feishu_store, "om_msg", "done")

    assert await fixture.feishu_store.get_message_status("om_msg") == "done"
    await _wait_for_dispatch_settlement_and_close(
        fixture.orchestrator,
        fixture.orchestrator.requests[0].turn_id,
    )


@pytest.mark.asyncio
async def test_bridge_throttles_progress_card_patches_and_flushes_final(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(
        tmp_path,
        monkeypatch,
        initialize_migrated_core_database,
        workspace_count=1,
        orchestrator_cls=BurstProgressOrchestrator,
    )

    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "看 GMV"}))

    assert result["status"] == "started"
    await _wait_for(
        lambda: len(_answer_cards(fixture.fake_client)) == 1 and len(fixture.fake_client.patches) == 2,
    )
    assert len(fixture.fake_client.patches) == 2
    assert not _answer_replies(fixture.fake_client)
    assert "burst final" in json.dumps(_answer_cards(fixture.fake_client)[-1]["content"])
    assert fixture.fake_client.text_replies == []
    await _wait_for_dispatch_settlement_and_close(
        fixture.orchestrator,
        fixture.orchestrator.requests[0].turn_id,
    )


@pytest.mark.asyncio
async def test_group_public_policy_disabled_blocks_group_turn(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(
        tmp_path,
        monkeypatch,
        initialize_migrated_core_database,
        workspace_count=1,
        group_public=False,
    )

    result = await fixture.bridge.handle_message_event(_group_message_event())

    assert result["status"] == "denied"
    assert fixture.orchestrator.requests == []
    assert fixture.fake_client.ephemeral_cards


@pytest.mark.asyncio
async def test_bridge_blocks_unverified_user_when_email_verification_required(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    monkeypatch.setenv("BOWHEAD_EMAIL_VERIFY_REQUIRED", "1")
    fixture = await _build_bridge_fixture(
        tmp_path,
        monkeypatch,
        initialize_migrated_core_database,
        workspace_count=1,
        email_verified=False,
    )

    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "看 GMV"}))

    assert result["status"] == "account_unavailable"
    assert fixture.orchestrator.requests == []
    assert fixture.fake_client.card_replies
    assert "邮箱验证" in fixture.fake_client.card_replies[-1]["content"]["elements"][0]["text"]["content"]
    assert (
        await fixture.feishu_store.get_binding(
            tenant_key="tenant_1",
            open_id="ou_user",
        )
        is None
    )


@pytest.mark.asyncio
async def test_bridge_fails_closed_when_member_uid_missing_in_prod_mode(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    fixture.bridge.app.state.member_resolver = None
    fixture.bridge.app.state.settings = Settings(auth_mode="jwt")

    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "看 GMV"}))

    assert result["status"] == "denied"
    assert fixture.orchestrator.requests == []
    assert fixture.fake_client.card_replies
    denied_card = fixture.fake_client.card_replies[-1]["content"]
    assert denied_card["header"]["title"]["content"] == "无法确认数据权限"
    assert "账号关联" in json.dumps(denied_card, ensure_ascii=False)
    assert fixture.fake_client.patches == []
    assert _answer_cards(fixture.fake_client) == []


@pytest.mark.asyncio
async def test_bridge_resolves_member_uid_with_datarc_workspace_and_user_email(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    fake_datarc = FakeDatarcMembers(member_uid="member_from_datarc")
    fixture.bridge.app.state.member_resolver = MemberUidResolver(fake_datarc)  # type: ignore[arg-type]
    fixture.bridge.app.state.datarc_client_factory = FakeDatarcClientFactory(fake_datarc)
    fixture.bridge.app.state.settings = Settings(auth_mode="jwt")

    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "看 GMV"}))

    assert result["status"] == "started"
    await _wait_for(lambda: len(_answer_cards(fixture.fake_client)) == 1)
    assert fake_datarc.calls == [("datarc_ws_0", "alice@example.com")]
    assert fixture.orchestrator.requests[0].workspace_id == fixture.workspace_ids[0]
    assert fixture.orchestrator.requests[0].active_datarc_project == "datarc_ws_0"
    assert fixture.orchestrator.requests[0].member_uid == "member_from_datarc"
    await _wait_for_dispatch_settlement_and_close(
        fixture.orchestrator,
        fixture.orchestrator.requests[0].turn_id,
    )


@pytest.mark.asyncio
async def test_bridge_member_uid_transient_error_sends_retryable_card(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    fixture.bridge.app.state.member_resolver = BoomMemberResolver()
    fixture.bridge.app.state.settings = Settings(auth_mode="jwt")

    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "看 GMV"}))

    assert result["status"] == "failed"
    assert fixture.orchestrator.requests == []
    card = fixture.fake_client.card_replies[-1]["content"]
    assert card["header"]["title"]["content"] == "数据权限服务暂时不可用"


@pytest.mark.asyncio
async def test_bridge_credit_deny_does_not_start_turn(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    async with open_shared_ctx(fixture.feishu_store.db_path) as db:
        await db.execute(
            "UPDATE users SET credit_balance=0 WHERE id=?",
            (fixture.user.id,),
        )
        await db.commit()

    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "看 GMV"}))

    assert result["status"] == "denied"
    assert fixture.orchestrator.requests == []
    assert fixture.fake_client.card_replies
    deny_card = fixture.fake_client.card_replies[-1]["content"]
    assert deny_card["header"]["title"]["content"] == "无法开始对话"
    assert "额度" in json.dumps(deny_card, ensure_ascii=False)
    assert fixture.fake_client.patches == []
    assert _answer_cards(fixture.fake_client) == []


@pytest.mark.asyncio
async def test_group_entitlement_deny_is_ephemeral_and_does_not_start_turn(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(
        tmp_path,
        monkeypatch,
        initialize_migrated_core_database,
        workspace_count=1,
        group_public=True,
    )
    fixture.bridge.app.state.entitlements = DenyingEntitlements("license suspended")

    result = await fixture.bridge.handle_message_event(_group_message_event())

    assert result["status"] == "denied"
    assert fixture.orchestrator.requests == []
    assert fixture.fake_client.card_replies == []
    assert fixture.fake_client.ephemeral_cards
    deny_card = fixture.fake_client.ephemeral_cards[-1]["card"]
    assert deny_card["header"]["title"]["content"] == "无法开始对话"
    assert "权限" in json.dumps(deny_card, ensure_ascii=False)
    assert fixture.fake_client.patches == []
    assert _answer_cards(fixture.fake_client) == []


@pytest.mark.asyncio
async def test_group_public_policy_enabled_allows_group_turn(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(
        tmp_path,
        monkeypatch,
        initialize_migrated_core_database,
        workspace_count=1,
        group_public=True,
    )

    result = await fixture.bridge.handle_message_event(_group_message_event())

    assert result["status"] == "started"
    await _wait_for(lambda: len(_answer_cards(fixture.fake_client)) == 1)
    assert fixture.orchestrator.requests[0].workspace_id == fixture.workspace_ids[0]
    assert fixture.orchestrator.requests[0].active_datarc_project == fixture.datarc_workspace_ids[0]
    assert _answer_cards(fixture.fake_client)[-1]["message_id"] == "om_msg"
    await _wait_for_dispatch_settlement_and_close(
        fixture.orchestrator,
        fixture.orchestrator.requests[0].turn_id,
    )


@pytest.mark.parametrize(
    ("preference", "selection", "expected_index"),
    [
        (None, None, 0),
        (1, None, 1),
        ("ws_missing", "ws_revoked", 0),
        (0, 1, 1),
    ],
    ids=["first-space", "web-preference", "stale-spaces", "explicit-channel-selection"],
)
async def test_team_feishu_starts_original_message_in_default_space(
    tmp_path, monkeypatch, initialize_migrated_core_database, preference, selection, expected_index
):
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=2)
    bridge = fixture.bridge
    bridge.team_id = fixture.user.team_id
    users = bridge.app.state.user_store
    spaces = await users.list_workspaces_for_user(fixture.user.id, team_id=bridge.team_id)
    ordered_ids = [space["workspace_id"] for space in spaces]
    if preference is not None:
        await users.set_user_preference_key(
            fixture.user.id, "last_workspace_id", ordered_ids[preference] if isinstance(preference, int) else preference
        )
    await fixture.feishu_store.upsert_binding(
        tenant_key="tenant_1", open_id="ou_user", union_id=None, email=None, bowhead_user_id=fixture.user.id, binding_method="verified"
    )
    scope = {"tenant_key": "tenant_1", "chat_id": "oc_chat", "open_id": "ou_user"}
    if selection is not None:
        await fixture.feishu_store.upsert_workspace_binding(
            **scope, bowhead_user_id=fixture.user.id, workspace_id=ordered_ids[selection] if isinstance(selection, int) else selection
        )
    prior_selection = await fixture.feishu_store.get_workspace_binding(**scope)
    original_text = "看看上个月的销售额"
    result = await bridge.handle_message_event(_message_event(content={"text": original_text}))

    assert result["status"] == "started"
    await _wait_for(lambda: len(fixture.orchestrator.requests) == 1)
    request = fixture.orchestrator.requests[0]
    assert (request.text, request.workspace_id, request.team_id) == (original_text, ordered_ids[expected_index], bridge.team_id)
    assert await fixture.feishu_store.get_workspace_binding(**scope) == prior_selection
    await _wait_for_dispatch_settlement_and_close(fixture.orchestrator, request.turn_id)


@pytest.mark.asyncio
async def test_legacy_multi_workspace_requires_picker_then_uses_selected_binding(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=2)

    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "看 GMV"}))

    assert result["status"] == "needs_workspace"
    assert fixture.orchestrator.requests == []
    assert fixture.fake_client.card_replies
    action = fixture.fake_client.card_replies[-1]["content"]["elements"][1]["actions"][1]
    selected_workspace_id = action["value"]["workspace_id"]

    wrong_click = await fixture.bridge.handle_card_callback(
        {
            "tenant_key": "tenant_1",
            "event": {
                "operator": {"operator_id": {"open_id": "ou_other"}},
                "action": {"value": action["value"]},
            },
        }
    )
    assert wrong_click["toast"]["type"] == "warning"
    assert (
        await fixture.feishu_store.get_workspace_binding(
            tenant_key="tenant_1",
            chat_id="oc_chat",
            open_id="ou_user",
        )
        is None
    )

    ok_click = await fixture.bridge.handle_card_callback(
        {
            "tenant_key": "tenant_1",
            "event": {
                "operator": {"operator_id": {"open_id": "ou_user"}},
                "action": {"value": action["value"]},
            },
        }
    )
    assert ok_click["toast"]["type"] == "success"
    selected = await fixture.feishu_store.get_workspace_binding(
        tenant_key="tenant_1",
        chat_id="oc_chat",
        open_id="ou_user",
    )
    assert selected is not None
    assert selected.workspace_id == selected_workspace_id

    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "再看 GMV"}))
    assert result["status"] == "started"
    await _wait_for(lambda: len(_answer_cards(fixture.fake_client)) == 1)
    selected_index = fixture.workspace_ids.index(selected_workspace_id)
    assert fixture.orchestrator.requests[0].workspace_id == fixture.workspace_ids[selected_index]
    assert fixture.orchestrator.requests[0].active_datarc_project == fixture.datarc_workspace_ids[selected_index]
    await _wait_for_dispatch_settlement_and_close(
        fixture.orchestrator,
        fixture.orchestrator.requests[0].turn_id,
    )


@pytest.mark.asyncio
async def test_switch_workspace_command_prompts_picker_without_starting_turn(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=2)
    await fixture.feishu_store.upsert_binding(
        tenant_key="tenant_1",
        open_id="ou_user",
        union_id="on_user",
        email="alice@example.com",
        bowhead_user_id=fixture.user.id,
        binding_method="email_match",
    )
    await fixture.feishu_store.upsert_workspace_binding(
        tenant_key="tenant_1",
        chat_id="oc_chat",
        open_id="ou_user",
        bowhead_user_id=fixture.user.id,
        workspace_id=fixture.workspace_ids[0],
    )

    result = await fixture.bridge.handle_message_event(
        _message_event(content={"text": "/space"}),
    )

    assert result["status"] == "needs_workspace"
    assert fixture.orchestrator.requests == []
    assert fixture.fake_client.card_replies
    picker = fixture.fake_client.card_replies[-1]["content"]
    # Without a saved preference the picker follows the English command, not users.locale.
    assert picker["header"]["title"]["content"] == "Choose a space"
    actions = picker["elements"][1]["actions"]
    assert {action["value"]["workspace_id"] for action in actions} == set(fixture.workspace_ids)
    assert {action["value"]["locale"] for action in actions} == {"en-US"}

    switch_click = await fixture.bridge.handle_card_callback(
        {
            "tenant_key": "tenant_1",
            "event": {
                "operator": {"operator_id": {"open_id": "ou_user"}},
                "action": {"value": actions[1]["value"]},
            },
        }
    )
    selected = await fixture.feishu_store.get_workspace_binding(
        tenant_key="tenant_1",
        chat_id="oc_chat",
        open_id="ou_user",
    )
    name = f"Workspace {fixture.workspace_ids.index(actions[1]['value']['workspace_id'])}"
    assert switch_click["toast"] == {"type": "success", "content": f"Switched to the Space “{name}”. Send your question."}
    assert selected is not None
    assert selected.workspace_id == actions[1]["value"]["workspace_id"]


@pytest.mark.asyncio
async def test_switch_workspace_picker_follows_message_language_not_account_column(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=2, locale="en-US")
    await fixture.feishu_store.upsert_binding(
        tenant_key="tenant_1",
        open_id="ou_user",
        union_id="on_user",
        email="alice@example.com",
        bowhead_user_id=fixture.user.id,
        binding_method="email_match",
    )

    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "切换工作区"}))

    assert result["status"] == "needs_workspace"
    picker = fixture.fake_client.card_replies[-1]["content"]
    assert picker["header"]["title"]["content"] == "选择空间"
    actions = picker["elements"][1]["actions"]
    assert {action["value"]["locale"] for action in actions} == {"zh-CN"}
    switch_click = await fixture.bridge.handle_card_callback(
        {"tenant_key": "tenant_1", "event": {"operator": {"operator_id": {"open_id": "ou_user"}}, "action": {"value": actions[0]["value"]}}}
    )
    name = f"Workspace {fixture.workspace_ids.index(actions[0]['value']['workspace_id'])}"
    assert switch_click["toast"] == {"type": "success", "content": f"已切换到空间「{name}」，请发送你的问题。"}


@pytest.mark.asyncio
async def test_mirror_fallback_locale_uses_saved_preference_not_account_column(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    from bowhead_core.user_settings_store import UserSettingsStore

    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1, locale="zh-CN")
    await fixture.feishu_store.upsert_binding(
        tenant_key="tenant_1",
        open_id="ou_user",
        union_id="on_user",
        email="alice@example.com",
        bowhead_user_id=fixture.user.id,
        binding_method="email_match",
    )
    settings = UserSettingsStore(fixture.feishu_store.db_path)
    await settings.init()
    fixture.bridge.app.state.user_settings_store = settings

    # The account column says zh-CN, but without a saved preference the fallback is English.
    assert await fixture.bridge._presentation_locale(tenant_key="tenant_1", open_id="ou_user") == "en-US"
    await settings.set(fixture.user.id, "ui_language", "fr-FR")
    assert await fixture.bridge._presentation_locale(tenant_key="tenant_1", open_id="ou_user") == "fr-FR"
    assert await fixture.bridge._presentation_locale(tenant_key="tenant_1", open_id="ou_unbound") == "en-US"


@pytest.mark.asyncio
async def test_group_disabled_notice_follows_message_language_not_account_column(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(
        tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1, group_public=False, locale="en-US"
    )
    await fixture.feishu_store.upsert_binding(
        tenant_key="tenant_1",
        open_id="ou_user",
        union_id="on_user",
        email="alice@example.com",
        bowhead_user_id=fixture.user.id,
        binding_method="email_match",
    )

    result = await fixture.bridge.handle_message_event(_group_message_event())

    assert result["status"] == "denied"
    notice = json.dumps(fixture.fake_client.ephemeral_cards[-1]["card"], ensure_ascii=False)
    assert "群聊公开答案未开启" in notice


@pytest.mark.asyncio
async def test_invalid_workspace_binding_prompts_picker(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=2)
    await fixture.feishu_store.upsert_workspace_binding(
        tenant_key="tenant_1",
        chat_id="oc_chat",
        open_id="ou_user",
        bowhead_user_id=fixture.user.id,
        workspace_id="ws_missing",
    )

    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "看 GMV"}))

    assert result["status"] == "needs_workspace"
    assert fixture.orchestrator.requests == []
    assert fixture.fake_client.card_replies


@pytest.mark.asyncio
async def test_workspace_select_rejects_workspace_without_datarc_mapping(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=2)
    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "看 GMV"}))

    assert result["status"] == "needs_workspace"
    action = fixture.fake_client.card_replies[-1]["content"]["elements"][1]["actions"][0]
    selected_workspace_id = action["value"]["workspace_id"]
    async with open_shared_ctx(fixture.feishu_store.db_path) as db:
        await db.execute(
            "UPDATE workspaces SET datarc_workspace_id=NULL WHERE id=?",
            (selected_workspace_id,),
        )
        await db.commit()

    click = await fixture.bridge.handle_card_callback(
        {
            "tenant_key": "tenant_1",
            "event": {
                "operator": {"operator_id": {"open_id": "ou_user"}},
                "action": {"value": action["value"]},
            },
        }
    )

    assert click["toast"]["type"] == "warning"
    assert "北极九章" in click["toast"]["content"]
    assert (
        await fixture.feishu_store.get_workspace_binding(
            tenant_key="tenant_1",
            chat_id="oc_chat",
            open_id="ou_user",
        )
        is None
    )


@pytest.mark.asyncio
async def test_clarification_callback_requires_clicker_and_resolves_owner(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    clarification_store = ClarificationStore(fixture.feishu_store.db_path)
    await clarification_store.initialize()
    fixture.bridge.app.state.clarification_store = clarification_store
    turn_log_store = TurnLogStore(str(fixture.feishu_store.db_path))
    await turn_log_store.initialize()
    fixture.bridge.app.state.turn_log_store = turn_log_store
    registry = get_event_registry()
    await registry.close("turn_hitl")
    monkeypatch.setattr(
        registry,
        "_default_log_sink",
        OrderedTurnLogSink(turn_log_store),
    )
    await fixture.feishu_store.upsert_binding(
        tenant_key="tenant_1",
        open_id="ou_user",
        union_id="on_user",
        email="alice@example.com",
        bowhead_user_id=fixture.user.id,
        binding_method="email",
    )
    clarification = await clarification_store.put(
        turn_id="turn_hitl",
        user_id=fixture.user.id,
        workspace_id=fixture.workspace_ids[0],
        token="经营指标",
        rationale="请选择要分析的指标。",
        candidates=[
            ClarificationCandidate(value="营业额", label="营业额"),
            ClarificationCandidate(value="利润", label="利润"),
        ],
        kind="options",
    )
    action_value = {
        "bowhead_action": "clarification_resolve",
        "request_id": clarification.request_id,
        "chosen_value": "营业额",
        "allowed_open_id": "ou_user",
    }

    wrong_click = await fixture.bridge.handle_card_callback(
        {
            "tenant_key": "tenant_1",
            "event": {
                "operator": {"operator_id": {"open_id": "ou_other"}},
                "action": {"value": action_value},
            },
        }
    )
    still_pending = await clarification_store.get(clarification.request_id)
    assert wrong_click["toast"]["type"] == "warning"
    assert still_pending is not None
    assert still_pending.status == "pending"

    ok_click = await fixture.bridge.handle_card_callback(
        {
            "tenant_key": "tenant_1",
            "event": {
                "operator": {"operator_id": {"open_id": "ou_user"}},
                "action": {"value": action_value},
            },
        }
    )
    resolved = await clarification_store.get(clarification.request_id)

    assert ok_click["toast"]["type"] == "success"
    assert resolved is not None
    assert resolved.status == "resolved"
    assert resolved.chosen_value == "营业额"
    assert resolved.chosen_values == ["营业额"]
    events = await turn_log_store.list_events("turn_hitl")
    assert [event.event_type for event in events] == ["clarification.resolved"]
    assert events[0].payload["chosen_value"] == "营业额"

    # A delayed second card click cannot overwrite the first answer or append
    # another durable resolution event.
    second_value = {**action_value, "chosen_value": "利润"}
    second_click = await fixture.bridge.handle_card_callback(
        {
            "tenant_key": "tenant_1",
            "event": {
                "operator": {"operator_id": {"open_id": "ou_user"}},
                "action": {"value": second_value},
            },
        }
    )
    replayed = await clarification_store.get(clarification.request_id)
    replayed_events = await turn_log_store.list_events("turn_hitl")
    assert second_click["toast"]["type"] == "success"
    assert replayed is not None
    assert replayed.chosen_value == "营业额"
    assert [event.event_type for event in replayed_events] == ["clarification.resolved"]
    assert replayed_events[0].payload["chosen_value"] == "营业额"
    await registry.close("turn_hitl")


@pytest.mark.asyncio
async def test_team_feishu_dropdown_resumes_with_current_space_access(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    from bowhead_gateway import turn_service

    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    bridge = fixture.bridge
    bridge.team_id = fixture.user.team_id
    user_id, workspace_id = fixture.user.id, fixture.workspace_ids[0]
    session_id, turn_id = "feishu:tenant_1:oc_chat:ou_user", "turn_dropdown_scope"
    store = ClarificationStore(fixture.feishu_store.db_path)
    await store.initialize()
    bridge.app.state.clarification_store = store
    await fixture.feishu_store.upsert_binding(
        tenant_key="tenant_1", open_id="ou_user", union_id=None, email=None, bowhead_user_id=user_id, binding_method="verified"
    )
    binding = await fixture.feishu_store.get_binding(tenant_key="tenant_1", open_id="ou_user")
    assert binding is not None
    card = await store.put(
        turn_id=turn_id,
        session_id=session_id,
        user_id=user_id,
        workspace_id=workspace_id,
        token="",
        rationale="Select a metric",
        kind="options",
        candidates=[ClarificationCandidate(value="sales", label="Sales")],
        resume_context={
            "session_id": session_id,
            "team_id": bridge.team_id,
            "user_text": "Compare metrics",
            "access_context": {"workspace_role": "admin"},
        },
    )
    monkeypatch.setattr(fixture.orchestrator.session_store, "is_turn_resume_ready", AsyncMock(return_value=True))
    spawn = AsyncMock(return_value=SimpleNamespace(execution_generation=2))
    monkeypatch.setattr(turn_service, "spawn_resume_turn", spawn)
    callback = {
        "header": {"tenant_key": "tenant_1"},
        "event": {
            "operator": {"open_id": "ou_user"},
            "action": {
                "option": "sales",
                "value": {
                    "bowhead_action": "clarification_resolve",
                    "request_id": card.request_id,
                    "turn_id": turn_id,
                    "allowed_open_id": "ou_user",
                    "binding_version": binding.created_at,
                    "single_choice": True,
                },
            },
        },
    }

    user_store = bridge.app.state.user_store
    primary_team = await user_store.create_team(name="Other Team")
    get_user = user_store.get_user

    async def get_user_with_other_primary_team(user_id, **kwargs):
        user = await get_user(user_id, **kwargs)
        return replace(user, team_id=primary_team.id) if user else None

    monkeypatch.setattr(user_store, "get_user", get_user_with_other_primary_team)
    assert await user_store.remove_member(workspace_id, user_id)
    denied = await bridge.handle_card_callback(callback)
    assert denied["toast"]["type"] == "warning"
    pending = await store.get(card.request_id)
    assert pending is not None and pending.status == "pending" and pending.chosen_value is None
    spawn.assert_not_awaited()

    await user_store.add_member(workspace_id=workspace_id, user_id=user_id, role="member")
    async with open_shared_ctx(user_store.db_path) as db:
        await db.execute("UPDATE teams SET team_credit_balance = 0 WHERE id = ?", (bridge.team_id,))
        await db.commit()
    exhausted = await bridge.handle_card_callback(callback)
    assert exhausted["toast"]["content"] == im_error_message("team_pool_exhausted", "en-US")
    pending = await store.get(card.request_id)
    assert pending is not None and pending.status == "pending"
    spawn.assert_not_awaited()

    async with open_shared_ctx(user_store.db_path) as db:
        await db.execute("UPDATE teams SET team_credit_balance = 1 WHERE id = ?", (bridge.team_id,))
        await db.execute("UPDATE teams SET team_credit_balance = 0 WHERE id = ?", (primary_team.id,))
        await db.commit()
    accepted = await bridge.handle_card_callback(callback)
    assert accepted["toast"]["type"] == "success"
    resolved = await store.get(card.request_id)
    assert resolved is not None and resolved.status == "resolved" and resolved.chosen_value == "sales"
    spawn.assert_awaited_once()
    request = spawn.await_args.args[1]
    assert (request.turn_id, request.session_id) == (turn_id, session_id)
    assert request.text == "Compare metrics"
    assert json.loads(request.resume_answer_context) == {
        "clarification_responses": [{"clarification_id": card.request_id, "answers": [], "skipped": False, "legacy_selected_values": ["sales"]}]
    }
    assert request.access_context["user_id"] == user_id
    assert request.access_context["workspace_id"] == workspace_id
    assert request.access_context["team_id"] == bridge.team_id
    assert request.access_context["workspace_role"] == "member"


@pytest.mark.asyncio
async def test_clarification_readiness_failure_keeps_feishu_choice_pending(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    from bowhead_gateway import turn_service

    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    clarification_store = ClarificationStore(fixture.feishu_store.db_path)
    await clarification_store.initialize()
    fixture.bridge.app.state.clarification_store = clarification_store
    readiness = {"ready": False}

    async def _resume_ready(_turn_id: str) -> bool:
        return readiness["ready"]

    monkeypatch.setattr(
        fixture.orchestrator.session_store,
        "is_turn_resume_ready",
        _resume_ready,
    )
    emitted: list[str] = []

    async def _emit_once(_app_state, *, turn_id: str, **_kwargs) -> bool:
        emitted.append(turn_id)
        return True

    monkeypatch.setattr(
        turn_service,
        "emit_clarification_resolution_once",
        _emit_once,
    )
    clarification = await clarification_store.put(
        turn_id="turn_feishu_resume_fence",
        user_id=fixture.user.id,
        workspace_id=fixture.workspace_ids[0],
        token="",
        rationale="请选择",
        candidates=[ClarificationCandidate(value="营业额", label="营业额")],
        kind="options",
        resume_context={
            "session_id": "feishu:tenant_1:oc_chat:ou_user",
            "workspace_id": fixture.workspace_ids[0],
            "user_id": fixture.user.id,
            "user_text": "继续分析营业额",
        },
    )

    with pytest.raises(RuntimeError, match="clarification_resume_not_ready"):
        await fixture.bridge._resolve_clarification(
            request_id=clarification.request_id,
            user_id=fixture.user.id,
            chosen_value="营业额",
        )

    pending = await clarification_store.get(clarification.request_id)
    assert pending is not None and pending.status == "pending"
    assert emitted == []

    readiness["ready"] = True
    result = await fixture.bridge._resolve_clarification(
        request_id=clarification.request_id,
        user_id=fixture.user.id,
        chosen_value="营业额",
    )
    resolved = await clarification_store.get(clarification.request_id)
    assert result["action"] == "turn_resume"
    assert resolved is not None and resolved.status == "resolved"
    assert emitted == [clarification.turn_id]


@pytest.mark.asyncio
async def test_clarification_model_unavailable_leaves_feishu_card_pending(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    from bowhead_gateway import turn_service

    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    clarification_store = ClarificationStore(fixture.feishu_store.db_path)
    await clarification_store.initialize()
    fixture.bridge.app.state.clarification_store = clarification_store
    clarification = await clarification_store.put(
        turn_id="turn_model_unavailable",
        user_id=fixture.user.id,
        workspace_id=fixture.workspace_ids[0],
        token="",
        rationale="请选择",
        candidates=[ClarificationCandidate(value="营业额", label="营业额")],
        kind="options",
        resume_context={
            "session_id": "session_model_unavailable",
            "user_text": "继续分析",
            "team_id": "team_unavailable",
        },
    )

    async def _unavailable(*_args, **_kwargs):
        return turn_service.TeamModelRuntimeResolution(
            result="resolver_error",
            reason="router_build_failed",
        )

    monkeypatch.setattr(
        turn_service,
        "resolve_team_model_runtime",
        _unavailable,
    )

    with pytest.raises(RuntimeError, match="team_model_runtime_unavailable"):
        await fixture.bridge._resolve_clarification(
            request_id=clarification.request_id,
            user_id=fixture.user.id,
            chosen_value="营业额",
        )

    stored = await clarification_store.get(clarification.request_id)
    assert stored is not None
    assert stored.status == "pending"
    assert stored.chosen_value is None


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "protocol_store",
    [
        None,
        _LegacySurfaceProtocolStore(version=1),
        _LegacySurfaceProtocolStore(error=RuntimeError("binding unavailable")),
    ],
)
async def test_clarification_terminal_surface_guard_blocks_source_write(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    protocol_store,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(
        tmp_path,
        monkeypatch,
        initialize_migrated_core_database,
        workspace_count=1,
    )
    clarification_store = ClarificationStore(fixture.feishu_store.db_path)
    await clarification_store.initialize()
    fixture.bridge.app.state.clarification_store = clarification_store
    fixture.bridge.app.state.terminal_protocol_store = protocol_store
    await fixture.feishu_store.upsert_binding(
        tenant_key="tenant_1",
        open_id="ou_user",
        union_id="on_user",
        email="alice@example.com",
        bowhead_user_id=fixture.user.id,
        binding_method="email",
    )
    clarification = await clarification_store.put(
        turn_id="turn_managed",
        user_id=fixture.user.id,
        workspace_id=fixture.workspace_ids[0],
        token="经营指标",
        rationale="请选择要分析的指标。",
        candidates=[ClarificationCandidate(value="营业额", label="营业额")],
        kind="options",
        resume_context={
            "session_id": "feishu:tenant_1:oc_chat:ou_user",
        },
    )

    response = await fixture.bridge.handle_card_callback(
        {
            "tenant_key": "tenant_1",
            "event": {
                "operator": {"operator_id": {"open_id": "ou_user"}},
                "action": {
                    "value": {
                        "bowhead_action": "clarification_resolve",
                        "request_id": clarification.request_id,
                        "chosen_value": "营业额",
                        "allowed_open_id": "ou_user",
                        "locale": "zh-CN",
                    }
                },
            },
        }
    )

    pending = await clarification_store.get(clarification.request_id)
    assert response["toast"]["type"] == "warning"
    assert "Web" in response["toast"]["content"]
    assert pending is not None and pending.status == "pending"


@pytest.mark.asyncio
async def test_feishu_delivers_published_office_files_and_falls_back_per_file(
    tmp_path, monkeypatch: pytest.MonkeyPatch, initialize_migrated_core_database
) -> None:
    from bowhead_gateway.feishu.attachments import FILE_LIMIT
    from bowhead_gateway.feishu.client import FeishuAPIError

    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    fixture.bridge.app_config_resolver = SimpleNamespace(public_base="https://example.com/nested/bowhead")
    formats = {
        "art_pdf": ("report.pdf", "application/pdf"),
        "art_word": ("report.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        "art_excel": ("report.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
        "art_deck": ("report.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"),
        "art_csv": ("report.csv", "text/csv"),
        "art_upload_fails": ("unavailable.pdf", "application/pdf"),
        "art_reply_fails": ("refused.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        "art_large": ("large.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
        "art_input": ("source.pdf", "application/pdf"),
        "art_other": ("someone-elses.pdf", "application/pdf"),
    }
    artifacts = {
        aid: SimpleNamespace(
            id=aid,
            filename=filename,
            mime=mime,
            size=FILE_LIMIT + 1 if aid == "art_large" else len(b"file content"),
            path=aid,
            kind="user_upload" if aid == "art_input" else "deliverable",
            producer_kind=None,
            created_by="other_user" if aid == "art_other" else fixture.user.id,
            workspace_id=fixture.workspace_ids[0],
        )
        for aid, (filename, mime) in formats.items()
    }
    fixture.orchestrator.inline_artifacts = [{"id": aid, "kind": "file"} for aid in (*formats, "art_deck")]
    file_store = SimpleNamespace(
        get_result_artifact_for_scope=AsyncMock(side_effect=lambda *, artifact_id, **_: artifacts.get(artifact_id)),
        backend=SimpleNamespace(read_bounded=AsyncMock(return_value=b"file content")),
    )
    fixture.bridge.app.state.artifact_store = file_store

    async def upload_file(*, filename, **_kwargs):
        if filename == "unavailable.pdf":
            raise FeishuAPIError("Upload refused")
        return f"key-{filename}"

    upload = AsyncMock(side_effect=upload_file)
    monkeypatch.setattr(fixture.fake_client, "upload_file", upload, raising=False)
    original_reply = fixture.fake_client.reply_message

    async def reply(**kwargs):
        if kwargs["msg_type"] == "file" and kwargs["content"]["file_key"] == "key-refused.docx":
            raise FeishuAPIError("File reply refused")
        return await original_reply(**kwargs)

    monkeypatch.setattr(fixture.fake_client, "reply_message", reply)
    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "把成果文件发给我"}))
    assert result["status"] == "started"
    await asyncio.wait_for(asyncio.gather(*fixture.bridge._mirror_tasks), timeout=5)

    native = fixture.fake_client.text_replies
    assert [message["content"]["file_key"] for message in native] == [
        "key-report.pdf",
        "key-report.docx",
        "key-report.xlsx",
        "key-report.pptx",
        "key-report.csv",
    ]
    assert all(message["msg_type"] == "file" and message["message_id"] == "om_msg" for message in native)
    assert {call.kwargs["filename"] for call in upload.await_args_list} == {
        "report.pdf",
        "report.docx",
        "report.xlsx",
        "report.pptx",
        "report.csv",
        "unavailable.pdf",
        "refused.docx",
    }
    fallback = [message for message in fixture.fake_client.card_replies if (message["uuid"] or "").startswith("feishu_file_web_")]
    assert len(fallback) == 3
    for message, artifact_id in zip(fallback, ("art_upload_fails", "art_reply_fails", "art_large"), strict=True):
        assert message["message_id"] == "om_msg"
        assert f"https://example.com/nested/bowhead/s/{result['session_id']}/?result={artifact_id}&mode=preview" in json.dumps(message["content"])
    assert _answer_cards(fixture.fake_client)
    link = await fixture.feishu_store.get_turn_link(result["turn_id"])
    assert link is not None and sorted(link.meta["result_files"].values()) == ["fallback"] * 3 + ["sent"] * 5

    # Rebuilding a mirror keeps delivery receipts on the persisted Turn link.
    await fixture.feishu_store.upsert_turn_link(
        turn_id=link.turn_id,
        session_id=link.session_id,
        tenant_key=link.tenant_key,
        chat_id=link.chat_id,
        sender_open_id=link.sender_open_id,
        source_message_id=link.source_message_id,
        meta={key: value for key, value in link.meta.items() if key != "result_files"},
    )
    turn = await fixture.orchestrator.session_store.get_turn(result["turn_id"])
    await fixture.bridge._report_turn_without_events(
        turn,
        card_message_id=None,
        source_message_id="om_msg",
        tenant_key="tenant_1",
        sender_open_id="ou_user",
        locale="zh-CN",
        answer_locale="zh-CN",
        router=None,
    )
    assert len(fixture.fake_client.text_replies) == 5
    assert upload.await_count == 7


@pytest.mark.asyncio
async def test_new_feishu_message_starts_a_fresh_session_after_clear(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    store = fixture.orchestrator.session_store
    event = _message_event()
    inbound = parse_message_event(event)
    assert inbound is not None
    previous_id = fixture.bridge._session_id(inbound, user_id=fixture.user.id, workspace_id=fixture.workspace_ids[0])
    await store.ensure_session(session_id=previous_id, user_id=fixture.user.id, workspace_id=fixture.workspace_ids[0])
    clear = _message_event(content={"text": "/clear"})
    clear["event"]["message"]["message_id"] = "om_clear"
    assert await fixture.bridge.handle_message_event(clear) == {"status": "clear_handled"}
    assert fixture.orchestrator.requests == []
    assert fixture.fake_client.text_replies[-1]["content"]["text"].startswith("Conversation cleared. You’re in Workspace 0.")

    result = await fixture.bridge.handle_message_event(event)

    assert result["status"] == "started"
    new_id = result["session_id"]
    assert new_id != previous_id
    assert (await store.get_session(previous_id)).deleted_at is not None
    assert (await store.get_session(new_id)).deleted_at is None
    await _wait_for(lambda: len(_answer_cards(fixture.fake_client)) == 1)

    event = _message_event(content={"text": "Follow up"})
    event["event"]["message"]["message_id"] = "om_follow_up"
    follow_up = await fixture.bridge.handle_message_event(event)

    assert follow_up == {"status": "buffered", "turn_id": result["turn_id"]}


@pytest.mark.asyncio
@pytest.mark.parametrize("send_fails", [False, True], ids=["delivered", "delivery-failed"])
async def test_feishu_new_binding_gets_one_private_space_tip_before_processing(
    tmp_path, monkeypatch, initialize_migrated_core_database, send_fails
) -> None:
    from importlib import import_module

    from bowhead_gateway.feishu.config import FeishuAppConfig

    monkeypatch.setenv("BOWHEAD_FERNET_KEY", Fernet.generate_key().decode())
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1, group_public=True)
    bridge = fixture.bridge
    bridge.team_id = fixture.user.team_id
    bridge.app.state.feishu_event_store = fixture.feishu_store
    channel = FeishuChannel(bridge.app, str(fixture.feishu_store.db_path), "https://open.feishu.cn")
    ddl = (
        *import_module("bowhead_core.migrations.versions.0244_feishu_connections").DDL,
        *import_module("bowhead_core.migrations.versions.0245_feishu_binding_revocations").DDL,
        *import_module("bowhead_core.migrations.versions.0247_im_space_intro").FEISHU_DDL,
        *import_module("bowhead_core.migrations.versions.0256_feishu_login").DDL,
    )
    async with open_shared_ctx(channel.connections.db_path) as db:
        for statement in ddl:
            await db.execute(statement)
        await db.commit()
    connection = await channel.connections.save(
        bridge.team_id,
        FeishuAppConfig(enabled=True, app_id="cli_intro", bot_open_id="ou_bot", group_public_answers_enabled=True),
        "https://bowhead.example",
        None,
    )
    monkeypatch.setattr(channel, "bridge", lambda _: bridge)
    monkeypatch.setattr(bridge, "lookup_directory_emails", AsyncMock(return_value=(fixture.user.email,)))

    async def send_private(**_kwargs):
        assert not fixture.orchestrator.requests and not fixture.fake_client.card_replies
        if send_fails:
            raise RuntimeError("Provider unavailable")
        return {}

    send = AsyncMock(side_effect=send_private)
    monkeypatch.setattr(fixture.fake_client, "send_message", send, raising=False)
    for index, question in enumerate(("Show sales", "Show profit"), start=1):
        event = _message_event(
            chat_type="group", content={"text": f"@_user_1 {question}"}, mentions=[{"key": "@_user_1", "id": {"open_id": "ou_bot"}}]
        )
        event["header"].update(app_id=connection.config.app_id, event_id=f"evt_intro_{index}")
        event["event"]["message"]["message_id"] = f"om_intro_{index}"
        event["event"]["message"]["chat_id"] = f"oc_intro_{index}"
        await channel.receive(connection, event)
        queued = await channel.connections.next_event()
        assert queued is not None
        await channel._deliver(*queued)
        await _wait_for(lambda expected=index: len(fixture.orchestrator.requests) == expected)
        request = fixture.orchestrator.requests[-1]
        assert request.text == question
        await _wait_for_dispatch_settlement_and_close(fixture.orchestrator, request.turn_id)

    send.assert_awaited_once()
    assert send.await_args.kwargs["receive_id"] == "ou_user"
    assert send.await_args.kwargs["content"] == {"text": "I’ll handle this task in Workspace 0. To switch Spaces later, send /space."}


@pytest.mark.asyncio
@pytest.mark.parametrize("has_session", [True, False], ids=["existing-session", "empty"])
async def test_feishu_clear_deletes_only_the_original_session_on_inbox_retry(
    tmp_path, monkeypatch, initialize_migrated_core_database, has_session
) -> None:
    from importlib import import_module

    from bowhead_core.user_settings_store import UserSettingsStore
    from bowhead_gateway.feishu.config import FeishuAppConfig
    from bowhead_gateway.turn_service import current_im_session_id

    monkeypatch.setenv("BOWHEAD_FERNET_KEY", Fernet.generate_key().decode())
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1, group_public=True)
    bridge = fixture.bridge
    bridge.team_id = fixture.user.team_id
    bridge.app.state.feishu_event_store = fixture.feishu_store
    bridge.app.state.member_resolver = None
    settings = UserSettingsStore(fixture.feishu_store.db_path)
    await settings.init()
    await settings.set(fixture.user.id, "ui_language", "zh-CN")
    bridge.app.state.user_settings_store = settings
    channel = FeishuChannel(bridge.app, str(fixture.feishu_store.db_path), "https://open.feishu.cn")
    ddl = (
        *import_module("bowhead_core.migrations.versions.0244_feishu_connections").DDL,
        *import_module("bowhead_core.migrations.versions.0256_feishu_login").DDL,
    )
    async with open_shared_ctx(channel.connections.db_path) as db:
        for statement in ddl:
            await db.execute(statement)
        await db.commit()
    connection = await channel.connections.save(
        bridge.team_id, FeishuAppConfig(enabled=True, app_id="cli_clear", bot_open_id="ou_bot"), "https://bowhead.example", None
    )
    monkeypatch.setattr(channel, "bridge", lambda _: bridge)
    event = _message_event(chat_type="group", content={"text": "@_user_1 /clear"}, mentions=[{"key": "@_user_1", "id": {"open_id": "ou_bot"}}])
    event["header"]["app_id"] = connection.config.app_id
    tenant_key = f"{connection.id}:{connection.config.app_id}:tenant_1"
    await fixture.feishu_store.upsert_binding(
        tenant_key=tenant_key, open_id="ou_user", union_id=None, email=None, bowhead_user_id=fixture.user.id, binding_method="manual"
    )
    await channel.receive(connection, event)
    queued = await channel.connections.next_event()
    assert queued is not None
    inbound = parse_message_event(queued[3], bot_open_id="ou_bot")
    assert inbound is not None
    store = fixture.orchestrator.session_store
    scope = {"user_id": fixture.user.id, "workspace_id": fixture.workspace_ids[0]}
    original = bridge._session_id(inbound, **scope)
    if has_session:
        await store.ensure_session(session_id=original, **scope)
    send_private = AsyncMock(side_effect=[RuntimeError("Delivery unavailable"), {}])
    monkeypatch.setattr(fixture.fake_client, "send_message", send_private, raising=False)

    await channel._deliver(*queued)

    original_session = await store.get_session(original)
    if has_session:
        assert original_session is not None and original_session.deleted_at is not None
    else:
        assert original_session is None
    replacement = await current_im_session_id(fixture.orchestrator, original, "s_feishu_")
    assert (replacement != original) == has_session
    assert await store.get_session(replacement) is None
    await store.ensure_session(session_id=replacement, **scope)
    async with open_shared_ctx(channel.connections.db_path) as db:
        await db.execute("UPDATE feishu_inbox SET due_at=0")
        await db.commit()
    await channel._deliver(*(await channel.connections.next_event()))

    assert (await store.get_session(replacement)).deleted_at is None
    assert not fixture.orchestrator.requests
    assert not fixture.fake_client.card_replies and not fixture.fake_client.text_replies
    assert send_private.await_count == 2
    assert send_private.await_args.kwargs["receive_id"] == "ou_user"
    assert [call.kwargs["content"]["text"] for call in send_private.await_args_list] == [
        "当前对话已清除。你现在在「Workspace 0」空间，发条新消息就能开启新对话。"
    ] * 2


@pytest.mark.asyncio
async def test_feishu_clarification_cannot_resume_deleted_session(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    clarification_store = ClarificationStore(fixture.feishu_store.db_path)
    await clarification_store.initialize()
    fixture.bridge.app.state.clarification_store = clarification_store
    await fixture.feishu_store.upsert_binding(
        tenant_key="tenant_1",
        open_id="ou_user",
        union_id="on_user",
        email="alice@example.com",
        bowhead_user_id=fixture.user.id,
        binding_method="email",
    )
    store = fixture.orchestrator.session_store
    session_id = "feishu:tenant_1:oc_chat:ou_user"
    workspace_id = fixture.workspace_ids[0]
    await store.ensure_session(session_id=session_id, user_id=fixture.user.id, workspace_id=workspace_id)
    deleted = await fixture.bridge.app.state.session_lifecycle_coordinator.soft_delete(
        session_id=session_id,
        actor_audit_ref=fixture.user.id,
        request_id="delete-card-session",
        require_idle=True,
    )
    assert deleted.changed
    clarification = await clarification_store.put(
        turn_id="turn_resume_rejected",
        user_id=fixture.user.id,
        workspace_id=workspace_id,
        token="经营指标",
        rationale="请选择要分析的指标。",
        candidates=[ClarificationCandidate(value="营业额", label="营业额")],
        kind="options",
        resume_context={
            "session_id": session_id,
            "workspace_id": workspace_id,
            "user_id": fixture.user.id,
            "member_uid": "member_1",
            "user_text": "继续分析营业额",
            "team_id": fixture.user.team_id,
        },
    )

    response = await fixture.bridge.handle_card_callback(
        {
            "tenant_key": "tenant_1",
            "event": {
                "operator": {"operator_id": {"open_id": "ou_user"}},
                "action": {
                    "value": {
                        "bowhead_action": "clarification_resolve",
                        "request_id": clarification.request_id,
                        "chosen_value": "营业额",
                        "allowed_open_id": "ou_user",
                        "locale": "zh-CN",
                    }
                },
            },
        }
    )

    pending = await clarification_store.get(clarification.request_id)
    assert response["toast"]["type"] == "warning"
    assert "该会话已被删除" in response["toast"]["content"]
    assert pending is not None and pending.status == "pending"
    assert (await store.get_session(session_id)).deleted_at is not None
    assert fixture.orchestrator.requests == []


@pytest.mark.asyncio
async def test_clarification_resume_credit_exhausted_keeps_card_pending(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    """卡片续跑与新消息同一 credit 准入：拦在答案被消费之前——卡片保持 pending、如实告知额度用完，
    充值后再点同一张卡就继续（web 侧同形，见 test_clarifications_routes）。"""
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    clarification_store = ClarificationStore(fixture.feishu_store.db_path)
    await clarification_store.initialize()
    fixture.bridge.app.state.clarification_store = clarification_store
    await fixture.feishu_store.upsert_binding(
        tenant_key="tenant_1",
        open_id="ou_user",
        union_id="on_user",
        email="alice@example.com",
        bowhead_user_id=fixture.user.id,
        binding_method="email",
    )

    async def resume_ready(_turn_id: str) -> bool:
        return True

    monkeypatch.setattr(
        fixture.orchestrator.session_store,
        "is_turn_resume_ready",
        resume_ready,
    )
    turn_log_store = TurnLogStore(str(fixture.feishu_store.db_path))
    await turn_log_store.initialize()
    fixture.bridge.app.state.turn_log_store = turn_log_store
    registry = get_event_registry()
    await registry.close("turn_resume_credit")
    monkeypatch.setattr(
        registry,
        "_default_log_sink",
        OrderedTurnLogSink(turn_log_store),
    )
    clarification = await clarification_store.put(
        turn_id="turn_resume_credit",
        user_id=fixture.user.id,
        workspace_id=fixture.workspace_ids[0],
        token="经营指标",
        rationale="请选择要分析的指标。",
        candidates=[ClarificationCandidate(value="营业额", label="营业额")],
        kind="options",
        resume_context={
            "session_id": "feishu:tenant_1:oc_chat:ou_user",
            "workspace_id": fixture.workspace_ids[0],
            "user_id": fixture.user.id,
            "member_uid": "member_1",
            "user_text": "继续分析营业额",
            "team_id": fixture.user.team_id,
        },
    )
    async with open_shared_ctx(fixture.feishu_store.db_path) as db:
        await db.execute(
            "UPDATE users SET credit_balance=-30 WHERE id=?",
            (fixture.user.id,),
        )
        await db.commit()

    response = await fixture.bridge.handle_card_callback(
        {
            "tenant_key": "tenant_1",
            "event": {
                "operator": {"operator_id": {"open_id": "ou_user"}},
                "action": {
                    "value": {
                        "bowhead_action": "clarification_resolve",
                        "request_id": clarification.request_id,
                        "chosen_value": "营业额",
                        "allowed_open_id": "ou_user",
                        "locale": "zh-CN",
                    }
                },
            },
        }
    )

    blocked_row = await clarification_store.get(clarification.request_id)
    assert response["toast"]["type"] == "warning"
    assert "额度已用完" in response["toast"]["content"]
    assert blocked_row is not None
    assert blocked_row.status == "pending", "答案不该被消费——消费了卡片就没了，用户再也点不回来"
    assert blocked_row.chosen_value is None
    assert fixture.orchestrator.requests == []

    # After top-up, click the same card again: continue with saved choices (help instructs users to click again accordingly).
    # This fixture does not put the turn into a resumable paused state; intercept resume dispatch and verify only that dispatch was reached.
    from bowhead_gateway import turn_service

    spawned: list[str] = []

    async def _record_spawn(_orchestrator, turn_req, **_kwargs):
        spawned.append(turn_req.turn_id)
        return SimpleNamespace(execution_generation=2)

    monkeypatch.setattr(turn_service, "spawn_resume_turn", _record_spawn)
    async with open_shared_ctx(fixture.feishu_store.db_path) as db:
        await db.execute(
            "UPDATE users SET credit_balance=500 WHERE id=?",
            (fixture.user.id,),
        )
        await db.commit()
    retried = await fixture.bridge.handle_card_callback(
        {
            "tenant_key": "tenant_1",
            "event": {
                "operator": {"operator_id": {"open_id": "ou_user"}},
                "action": {
                    "value": {
                        "bowhead_action": "clarification_resolve",
                        "request_id": clarification.request_id,
                        "chosen_value": "营业额",
                        "allowed_open_id": "ou_user",
                        "locale": "zh-CN",
                    }
                },
            },
        }
    )
    assert retried["toast"]["type"] == "success"
    assert spawned == ["turn_resume_credit"]
    settled = await clarification_store.get(clarification.request_id)
    assert settled is not None and settled.status == "resolved"
    assert settled.chosen_value == "营业额"


@pytest.mark.asyncio
async def test_retry_skip_callbacks_return_honest_ack_only(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    turn_log_store = TurnLogStore(str(fixture.feishu_store.db_path))
    await turn_log_store.initialize()
    fixture.bridge.app.state.turn_log_store = turn_log_store
    await turn_log_store.record(
        turn_id="turn_retry_skip",
        event_type="step_started",
        payload={"step_id": "step_1", "header_zh": "查询数据"},
    )

    retry = await fixture.bridge.handle_card_callback(
        {
            "tenant_key": "tenant_1",
            "event": {
                "operator": {"operator_id": {"open_id": "ou_user"}},
                "action": {
                    "value": {
                        "bowhead_action": "retry_step",
                        "turn_id": "turn_retry_skip",
                        "step_id": "step_1",
                    },
                },
            },
        }
    )
    skip = await fixture.bridge.handle_card_callback(
        {
            "tenant_key": "tenant_1",
            "event": {
                "operator": {"operator_id": {"open_id": "ou_user"}},
                "action": {
                    "value": {
                        "bowhead_action": "skip_step",
                        "turn_id": "turn_retry_skip",
                        "step_id": "step_1",
                    },
                },
            },
        }
    )

    assert retry["toast"]["type"] == "success"
    assert retry["toast"]["content"] == "Your request was received. This acknowledgment does not mean the step has run again."
    assert skip["toast"]["type"] == "success"
    assert skip["toast"]["content"] == "Your request was received. This acknowledgment does not mean the step has run again."
    await get_event_registry().close("turn_retry_skip")


@pytest.mark.asyncio
async def test_member_uid_dev_fallback_is_dev_only(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    fixture.bridge.app.state.member_resolver = None
    fixture.bridge.app.state.settings = Settings(auth_mode="jwt")

    member_uid = await fixture.bridge._resolve_member_uid(
        identity="alice@example.com",
        datarc_workspace_id="datarc_ws_0",
    )

    assert member_uid is None


@dataclass
class BridgeFixture:
    bridge: FeishuTurnBridge
    feishu_store: FeishuEventStore
    fake_client: FakeFeishuClient
    orchestrator: FakeOrchestrator
    user: Any
    workspace_ids: list[str]
    datarc_workspace_ids: list[str]


async def _build_bridge_fixture(
    tmp_path: Any,
    monkeypatch: pytest.MonkeyPatch,
    initialize_database: Callable[[Path], None],
    *,
    workspace_count: int,
    group_public: bool = False,
    email_verified: bool = True,
    locale: str | None = "zh-CN",
    orchestrator_cls: type[Any] | None = None,
) -> BridgeFixture:
    db_path = tmp_path / TARGET_FILES["core"]
    initialize_database(db_path)

    user_store = UserStore(db_path)
    await user_store.initialize()
    session_store = SessionStore(db_path)
    await session_store.initialize()
    turn_log_store = TurnLogStore(str(db_path))
    await turn_log_store.initialize()
    feishu_store = FeishuEventStore(db_path)
    await feishu_store.initialize()

    team = await user_store.create_team(name="Acme", domain="example.com", max_seats=5)
    await user_store.update_team_llm_config(team.id, _valid_team_llm_config())
    user = await user_store.create_user(
        team_id=team.id,
        email="alice@example.com",
        display_name="Alice",
        email_verified=email_verified,
    )
    if locale is not None:
        async with open_shared_ctx(db_path) as db:
            await db.execute("UPDATE users SET locale=? WHERE id=?", (locale, user.id))
            await db.commit()
        user = await user_store.get_user(user.id)
        assert user is not None
    workspace_ids: list[str] = []
    datarc_workspace_ids: list[str] = []
    for idx in range(workspace_count):
        datarc_workspace_id = f"datarc_ws_{idx}"
        workspace_id = await user_store.sync_workspace_from_datarc(
            team_id=team.id,
            datarc_workspace_id=datarc_workspace_id,
            name=f"Workspace {idx}",
        )
        await user_store.add_member(workspace_id=workspace_id, user_id=user.id, role="member")
        workspace_ids.append(workspace_id)
        datarc_workspace_ids.append(datarc_workspace_id)

    fake_client = FakeFeishuClient(email="alice@example.com")
    orchestrator = (orchestrator_cls or FakeOrchestrator)(session_store)
    registry = get_event_registry()
    registry.set_log_sink(OrderedTurnLogSink(turn_log_store))
    orchestrator.event_registry = registry
    app = FastAPI()
    app.state.settings = Settings(feishu_group_public_answers_enabled=group_public)
    app.state.user_store = user_store
    app.state.session_store = session_store
    app.state.turn_log_store = turn_log_store
    app.state.orchestrator = orchestrator
    app.state.legacy_session_lifecycle_allowed = True
    app.state.session_lifecycle_coordinator = SessionLifecycleCoordinator(session_store, TerminalProtocolStore(str(db_path)))
    app.state.member_resolver = StaticMemberResolver("member_1")
    app.state.datarc_connection_store = FakeDatarcConnectionStore(auth_key="team-key")
    app.state.datarc_client_factory = FakeDatarcClientFactory(object())
    app.state.entitlements = None
    app.state.team_router_registry = _StubTeamRouterRegistry()
    app.state.terminal_protocol_store = _LegacySurfaceProtocolStore()

    async def fast_run_turn_and_cleanup(
        orchestrator: FakeOrchestrator,
        req: TurnRequest,
        user_store: Any = None,
        team_id: str | None = None,
        metrics_log: Any = None,
        entitlements: Any = None,
        admitted_legacy_bus: Any = None,
        cleanup_grace_s: float = 5.0,
    ) -> None:
        assert admitted_legacy_bus is not None
        assert cleanup_grace_s == 5.0
        await orchestrator.run_turn(req)

    monkeypatch.setattr(chat_routes, "_run_turn_and_cleanup", fast_run_turn_and_cleanup)

    return BridgeFixture(
        bridge=FeishuTurnBridge(
            app=app,
            client=fake_client,  # type: ignore[arg-type]
            store=feishu_store,
            config=FeishuSecurityConfig(
                bot_open_id="ou_bot",
                group_public_answers_enabled=group_public,
            ),
        ),
        feishu_store=feishu_store,
        fake_client=fake_client,
        orchestrator=orchestrator,
        user=user,
        workspace_ids=workspace_ids,
        datarc_workspace_ids=datarc_workspace_ids,
    )


def _message_event(
    *,
    chat_type: str = "p2p",
    content: dict[str, Any] | None = None,
    mentions: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    return {
        "schema": "2.0",
        "header": {
            "event_id": "evt_1",
            "event_type": "im.message.receive_v1",
            "tenant_key": "tenant_1",
        },
        "event": {
            "sender": {
                "sender_id": {"open_id": "ou_user", "union_id": "on_user"},
                "sender_type": "user",
            },
            "message": {
                "message_id": "om_msg",
                "chat_id": "oc_chat",
                "chat_type": chat_type,
                "message_type": "text",
                "content": json.dumps(content or {"text": "hello"}, ensure_ascii=False),
                "mentions": mentions or [],
            },
        },
    }


def _group_message_event() -> dict[str, Any]:
    return _message_event(
        chat_type="group",
        content={"text": '<at id="bot">Bowhead</at> 看 GMV'},
        mentions=[{"id": {"open_id": "ou_bot"}, "key": '<at id="bot">Bowhead</at>'}],
    )


def _feishu_route_app(
    settings: Settings,
    *,
    public_base_url: str = "https://bowhead.example.com",
) -> FastAPI:
    app = FastAPI()
    app.state.settings = settings
    normalized = normalize_public_base_url(public_base_url)

    @app.middleware("http")
    async def public_entry_context(request, call_next):  # type: ignore[no-untyped-def]
        token = set_public_access_context(
            PublicAccessContext(
                base_url=normalized.base_url,
                origin=normalized.origin,
                base_path=normalized.base_path,
                app_root=normalized.app_root,
                match_source="forwarded_url",
            ),
        )
        try:
            return await call_next(request)
        finally:
            reset_public_access_context(token)

    app.include_router(feishu_routes.router, prefix="/api/v1/integrations/feishu")
    return app


class FakeFeishuClient:
    def __init__(self, *, email: str) -> None:
        self.email = email
        self.card_replies: list[dict[str, Any]] = []
        self.text_replies: list[dict[str, Any]] = []
        self.patches: list[dict[str, Any]] = []
        self.ephemeral_cards: list[dict[str, Any]] = []
        self.reactions: list[dict[str, Any]] = []

    async def reply_message(
        self,
        *,
        message_id: str,
        msg_type: str,
        content: dict[str, Any],
        tenant_key: str | None = None,
        uuid: str | None = None,
    ) -> dict[str, Any]:
        record = {
            "message_id": message_id,
            "msg_type": msg_type,
            "content": content,
            "tenant_key": tenant_key,
            "uuid": uuid,
        }
        if msg_type == "interactive":
            self.card_replies.append(record)
            return {"message_id": f"card_{len(self.card_replies)}"}
        self.text_replies.append(record)
        return {"message_id": f"text_{len(self.text_replies)}"}

    async def patch_card(
        self,
        *,
        message_id: str,
        card: dict[str, Any],
        tenant_key: str | None = None,
    ) -> dict[str, Any]:
        self.patches.append({"message_id": message_id, "card": card, "tenant_key": tenant_key})
        return {}

    async def send_ephemeral_card(
        self,
        *,
        chat_id: str,
        open_id: str,
        card: dict[str, Any],
        tenant_key: str | None = None,
    ) -> dict[str, Any]:
        self.ephemeral_cards.append(
            {
                "chat_id": chat_id,
                "open_id": open_id,
                "card": card,
                "tenant_key": tenant_key,
            }
        )
        return {}

    async def add_reaction(
        self,
        *,
        message_id: str,
        emoji_type: str,
        tenant_key: str | None = None,
    ) -> dict[str, Any]:
        self.reactions.append(
            {
                "message_id": message_id,
                "emoji_type": emoji_type,
                "tenant_key": tenant_key,
            }
        )
        return {}

    async def get_user_emails(
        self,
        *,
        open_id: str,
        tenant_key: str | None = None,
    ) -> tuple[str, ...]:
        del tenant_key
        return (self.email,) if self.email else ()


async def test_legacy_feishu_directory_lookup_skips_an_inactive_account():
    disabled = SimpleNamespace(id="disabled", status="disabled")
    active = SimpleNamespace(id="active", status="active", email_verified=True)
    users = SimpleNamespace(get_user_by_email=AsyncMock(side_effect=[disabled, active]))
    store = SimpleNamespace(get_binding=AsyncMock(return_value=None), upsert_binding=AsyncMock())
    client = SimpleNamespace(get_user_emails=AsyncMock(return_value=("enterprise@example.com", "directory@example.com")))
    bridge = FeishuTurnBridge(
        app=SimpleNamespace(state=SimpleNamespace(user_store=users)),
        client=client,
        store=store,
        config=FeishuSecurityConfig(bot_open_id="ou_bot"),
    )
    inbound = parse_message_event(_message_event(content={"text": "Check sales"}))
    assert inbound is not None
    _, user, email, outcome = await bridge._resolve_user_context(inbound)
    assert (user, email, outcome) == (active, "directory@example.com", "ok")
    assert store.upsert_binding.await_args.kwargs["bowhead_user_id"] == active.id


class _StubTeamRouterRegistry:
    """credential-readiness 批2：bridge 现要求有团队的 turn 解析出团队 router，
    未配置即渠道内提示不建 turn。本文件用例测的是 turn 语义（配置视为就绪），
    stub 恒返一个占位 router；「未配置 → 提示」用例显式置 None 注册表。"""

    async def get(self, team_id: str, cfg: object, version: int = 0) -> object:
        return object()


def _valid_team_llm_config() -> dict[str, Any]:
    provider = "team"
    model = "team-model"
    binding = {
        "primary": {"provider": provider, "model": model},
        "fallback": [],
    }
    return {
        "schema_version": 2,
        "providers": {
            provider: {
                "type": "openai_compatible",
                "base_url": "https://api.openai.com/v1",
                "api_key": "test-team-secret",
                "models": [model],
            },
        },
        "agents": {
            "lead": binding,
            "modeler": binding,
            "analyst": {"default": binding, "profiles": {}},
            "narrative": binding,
            "echo": binding,
            "judge": binding,
        },
    }


class StaticMemberResolver:
    def __init__(self, member_uid: str) -> None:
        self.member_uid = member_uid

    async def resolve(self, identity: str, workspace_id: str, *, datarc: object) -> str:
        return self.member_uid


class FakeDatarcMembers:
    def __init__(self, member_uid: str) -> None:
        self.member_uid = member_uid
        self.calls: list[tuple[str, str]] = []

    async def fetch_workspace_member(self, *, datarc_workspace_id: str, username: str) -> dict[str, str]:
        self.calls.append((datarc_workspace_id, username))
        return {"uid": self.member_uid}


class BoomMemberResolver:
    async def resolve(self, identity: str, workspace_id: str, *, datarc: object = None) -> str:
        del identity, workspace_id
        if datarc is None:
            return "fallback_member"
        raise TypeError("Datarc member lookup failed")


class FakeDatarcConnectionStore:
    def __init__(self, *, auth_key: str | None) -> None:
        self.auth_key = auth_key
        self.listed_team_ids: list[str] = []

    async def resolve_active_binding(self, team_id: str):
        self.listed_team_ids.append(team_id)
        if self.auth_key is None:
            return None
        return SimpleNamespace(id="dc_1", base_url="https://org.datarc.example"), self.auth_key, "test-binding-revision"

    async def list_connections(self, team_id: str) -> list[Any]:
        self.listed_team_ids.append(team_id)
        return [SimpleNamespace(id="dc_1", base_url="https://org.datarc.example")]

    async def get_connection_auth(self, dc_id: str, team_id: str) -> str | None:
        del dc_id, team_id
        return self.auth_key


class FakeDatarcClientFactory:
    def __init__(self, client: object) -> None:
        self.client = client
        self.calls: list[tuple[str, str]] = []

    def get_client(self, base_url: str, auth_key: str) -> object:
        self.calls.append((base_url, auth_key))
        return self.client


class DenyingEntitlements:
    def __init__(self, message: str) -> None:
        self.message = message
        self.team_ids: list[str | None] = []

    async def assert_can_run_turn(self, team_id: str | None) -> None:
        self.team_ids.append(team_id)
        raise RuntimeError(self.message)


@dataclass
class FakeOrchestrator:
    session_store: SessionStore
    requests: list[TurnRequest] | None = None
    inline_artifacts: list[dict[str, Any]] | None = None
    final_answer: str = "这是最终答案"

    def __post_init__(self) -> None:
        if self.requests is None:
            self.requests = []
        self.event_registry = get_event_registry()
        self.dispatch_owner_id = "test_feishu"
        self._cancel_events: dict[str, asyncio.Event] = {}

    async def run_turn(self, req: TurnRequest) -> TurnResult:
        assert self.requests is not None
        self.requests.append(req)
        await asyncio.sleep(0.01)
        bus, _floor = await self.event_registry.projection_checkpoint(
            req.turn_id,
        )
        assert bus is not None
        await bus.emit(
            OrchestratorEvent(
                event_type="step_list_card_created",
                turn_id=req.turn_id,
                payload={},
            )
        )
        await bus.emit(
            OrchestratorEvent(
                event_type="step_started",
                turn_id=req.turn_id,
                payload={"step_id": "s1", "header_zh": "查询指标"},
            )
        )
        await bus.emit(
            OrchestratorEvent(
                event_type="step_done",
                turn_id=req.turn_id,
                payload={"step_id": "s1", "state": "success", "output_preview": "ok"},
            )
        )
        final_payload: dict[str, Any] = {"text": self.final_answer}
        await bus.emit(
            OrchestratorEvent(
                event_type="final_answer",
                turn_id=req.turn_id,
                payload=final_payload,
            )
        )
        if self.inline_artifacts:
            await bus.emit(
                OrchestratorEvent(event_type="lead.final.payload", turn_id=req.turn_id, payload={"inline_artifacts": self.inline_artifacts})
            )
        assert await self.session_store.mark_completed(
            turn_id=req.turn_id,
            intent=IntentType.LOOKUP.value,
            final_answer=self.final_answer,
            tokens_input=0,
            tokens_output=0,
            cost_usd=0.0,
        )
        await bus.emit(
            OrchestratorEvent(
                event_type="done",
                turn_id=req.turn_id,
                payload={"status": "completed"},
            )
        )
        return TurnResult(
            turn_id=req.turn_id,
            status=TurnStatus.COMPLETED,
            intent=IntentType.LOOKUP,
            final_answer=self.final_answer,
        )


class BurstProgressOrchestrator(FakeOrchestrator):
    async def run_turn(self, req: TurnRequest) -> TurnResult:
        assert self.requests is not None
        self.requests.append(req)
        await asyncio.sleep(0.01)
        bus, _floor = await self.event_registry.projection_checkpoint(
            req.turn_id,
        )
        assert bus is not None
        await bus.emit(
            OrchestratorEvent(
                event_type="step_list_card_created",
                turn_id=req.turn_id,
                payload={},
            )
        )
        await bus.emit(
            OrchestratorEvent(
                event_type="step_started",
                turn_id=req.turn_id,
                payload={"step_id": "s1", "header_zh": "查询指标"},
            )
        )
        for idx in range(8):
            await bus.emit(
                OrchestratorEvent(
                    event_type="step_progress",
                    turn_id=req.turn_id,
                    payload={"step_id": "s1", "content_delta": f"p{idx} ", "completed": idx, "total": 8},
                )
            )
            await bus.emit(
                OrchestratorEvent(
                    event_type="narrative.delta",
                    turn_id=req.turn_id,
                    payload={"delta": f"n{idx} "},
                )
            )
        await bus.emit(
            OrchestratorEvent(
                event_type="final_answer",
                turn_id=req.turn_id,
                payload={"text": "burst final"},
            )
        )
        assert await self.session_store.mark_completed(
            turn_id=req.turn_id,
            intent=IntentType.LOOKUP.value,
            final_answer="burst final",
            tokens_input=0,
            tokens_output=0,
            cost_usd=0.0,
        )
        await bus.emit(
            OrchestratorEvent(
                event_type="done",
                turn_id=req.turn_id,
                payload={"status": "completed"},
            )
        )
        return TurnResult(
            turn_id=req.turn_id,
            status=TurnStatus.COMPLETED,
            intent=IntentType.LOOKUP,
            final_answer="burst final",
        )


async def _wait_for(predicate: Any, *, timeout_s: float = 1.0) -> None:
    deadline = asyncio.get_event_loop().time() + timeout_s
    while asyncio.get_event_loop().time() < deadline:
        if predicate():
            return
        await asyncio.sleep(0.01)
    raise AssertionError("condition did not become true before timeout")


async def _wait_for_message_status(
    store: FeishuEventStore,
    message_id: str,
    status: str,
    *,
    timeout_s: float = 1.0,
) -> None:
    deadline = asyncio.get_event_loop().time() + timeout_s
    while asyncio.get_event_loop().time() < deadline:
        if await store.get_message_status(message_id) == status:
            return
        await asyncio.sleep(0.01)
    raise AssertionError(f"message {message_id} did not reach status {status}")


async def _wait_for_dispatch_settlement_and_close(
    orchestrator: FakeOrchestrator,
    turn_id: str,
) -> None:
    async def _wait_for_settlement() -> None:
        while (
            await orchestrator.session_store.get_chat_spawn_dispatch_projection_state(
                turn_id=turn_id,
            )
            != "settled"
        ):
            await asyncio.sleep(0)

    await asyncio.wait_for(_wait_for_settlement(), timeout=1)
    await orchestrator.event_registry.close(turn_id)


def _encrypted_feishu_body(
    payload: dict[str, Any],
    encrypt_key: str,
) -> tuple[bytes, dict[str, str]]:
    from cryptography.hazmat.primitives.ciphers import (
        Cipher,
        algorithms,
        modes,
    )

    key = hashlib.sha256(encrypt_key.encode("utf-8")).digest()
    iv = b"1234567890abcdef"
    plain = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    pad_len = 16 - (len(plain) % 16)
    padded = plain + bytes([pad_len]) * pad_len
    encryptor = Cipher(algorithms.AES(key), modes.CBC(iv)).encryptor()
    encrypted = encryptor.update(padded) + encryptor.finalize()
    body = {"encrypt": base64.b64encode(iv + encrypted).decode("ascii")}
    raw_body = json.dumps(body, separators=(",", ":")).encode("utf-8")
    timestamp = "1234567890"
    nonce = "nonce_for_test"
    signature = hashlib.sha256(
        f"{timestamp}{nonce}{encrypt_key}".encode() + raw_body,
    ).hexdigest()
    return raw_body, {
        "x-lark-request-timestamp": timestamp,
        "x-lark-request-nonce": nonce,
        "x-lark-signature": signature,
    }


def _fixture_raw_body(fixture: dict[str, Any]) -> bytes:
    raw_body = fixture.get("raw_body", fixture.get("body"))
    if isinstance(raw_body, str):
        return raw_body.encode("utf-8")
    if isinstance(raw_body, dict):
        return json.dumps(raw_body, separators=(",", ":"), ensure_ascii=False).encode()
    raise AssertionError("fixture must include raw_body string or body object")


def _answer_replies(client: FakeFeishuClient) -> list[dict[str, Any]]:
    return [reply for reply in client.card_replies if str(reply.get("uuid") or "").startswith("feishu_answer_")]


def _answer_cards(client: FakeFeishuClient) -> list[dict[str, Any]]:
    initial_cards = {f"card_{i}": reply for i, reply in enumerate(client.card_replies, start=1)}
    updates = [
        {**initial_cards[patch["message_id"]], "content": patch["card"]}
        for patch in client.patches
        if patch["message_id"] in initial_cards and any(element["tag"] == "markdown" for element in patch["card"]["elements"])
    ]
    return updates + _answer_replies(client)


async def test_bridge_replies_unconfigured_card_and_skips_turn(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, initialize_migrated_core_database
) -> None:
    """credential-readiness 批2：有团队但解析不出团队 router → 渠道内 error_card
    （文案走 IM 双语目录单源）+ 不建 turn；此前不带 router 继续跑，prod 下 turn 内
    打到 RefusalAdapter loud 失败但无渠道级归因。"""
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    fixture.bridge.app.state.team_router_registry = None  # Unconfigured state.

    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "看 GMV"}))

    assert result["status"] == "team_model_unconfigured"
    assert fixture.orchestrator.requests == []  # Do not create a turn.
    cards = fixture.fake_client.card_replies
    assert cards, "渠道内必须有提示卡"
    body = str(cards[-1])
    assert "团队还未配置模型" in body  # Role-neutral IM catalog wording (zh default).


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "locale, selected, choice, approval",
    [
        (
            "de-DE",
            "Sie sind jetzt im Space „Workspace 0“. Senden Sie Ihre Frage.",
            "Ihre Auswahl wurde übermittelt.",
            "Schließen Sie diese Genehmigung in Bowhead Web ab.",
        ),
        (
            "fr-FR",
            "Vous êtes maintenant dans l’espace « Workspace 0 ». Envoyez votre question.",
            "Votre choix a été envoyé.",
            "Effectuez cette approbation dans Bowhead Web.",
        ),
        (
            "es-ES",
            "Ahora está en el espacio «Workspace 0». Envíe su pregunta.",
            "Su selección se ha enviado.",
            "Complete esta aprobación en Bowhead Web.",
        ),
    ],
)
async def test_card_snapshot_then_saved_preference_reach_real_card_callbacks(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    locale: str,
    selected: str,
    choice: str,
    approval: str,
    initialize_migrated_core_database,
) -> None:
    from bowhead_core.user_settings_store import UserSettingsStore
    from bowhead_gateway.im.error_messages import im_interface_message

    # The account column disagrees on purpose: only the saved preference selects card copy.
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1, locale="zh-CN")
    settings = UserSettingsStore(fixture.feishu_store.db_path)
    await settings.init()
    await settings.set(fixture.user.id, "ui_language", locale)
    fixture.bridge.app.state.user_settings_store = settings
    await fixture.feishu_store.upsert_binding(
        tenant_key="tenant_1",
        open_id="ou_user",
        union_id="on_user",
        email="alice@example.com",
        bowhead_user_id=fixture.user.id,
        binding_method="email",
    )

    async def click(action: str, **params: Any) -> dict[str, Any]:
        # Cards rendered before buttons carried a locale snapshot: the saved preference applies.
        return await fixture.bridge.handle_card_callback(
            {
                "event": {
                    "operator": {"operator_id": {"open_id": "ou_user"}},
                    "action": {"value": {"bowhead_action": action, "tenant_key": "tenant_1", **params}},
                },
            }
        )

    # A card's own snapshot wins over the saved preference.
    assert (await click("unknown", locale="zh-CN"))["toast"]["content"] == im_interface_message("unknown_action", "zh-CN")

    for action, params, key in [
        ("workspace_select", {}, "space_selection_missing"),
        ("workspace_select", {"chat_id": "oc_chat", "workspace_id": "ws_missing"}, "space_access_lost"),
        ("clarification_resolve", {}, "clarification_missing"),
        ("retry_step", {}, "step_missing"),
        ("approval_open_web", {"allowed_open_id": "ou_original"}, "owner_only"),
        ("unknown", {}, "unknown_action"),
    ]:
        response = await click(action, **params)
        assert response == {"toast": {"type": "warning", "content": im_interface_message(key, locale)}}
    assert (await click("approval_open_web"))["toast"]["content"] == approval
    turn_log_store = fixture.bridge.app.state.turn_log_store
    fixture.bridge.app.state.turn_log_store = None
    assert (await click("retry_step", turn_id="turn_1", step_id="step_1"))["toast"]["content"] == im_interface_message(
        "step_service_unavailable", locale
    )

    response = await click("workspace_select", chat_id="oc_chat", workspace_id=fixture.workspace_ids[0])
    assert response == {"toast": {"type": "success", "content": selected}}
    binding = await fixture.feishu_store.get_workspace_binding(tenant_key="tenant_1", chat_id="oc_chat", open_id="ou_user")
    assert binding is not None and binding.workspace_id == fixture.workspace_ids[0]

    fixture.bridge.app.state.turn_log_store = turn_log_store
    clarifications = ClarificationStore(fixture.feishu_store.db_path)
    await clarifications.initialize()
    fixture.bridge.app.state.clarification_store = clarifications
    pending = await clarifications.put(
        turn_id="turn_localized_choice",
        user_id=fixture.user.id,
        workspace_id=fixture.workspace_ids[0],
        token="metric",
        rationale="Choose a metric",
        candidates=[ClarificationCandidate(value="revenue", label="Revenue")],
        kind="options",
    )
    response = await click("clarification_resolve", request_id=pending.request_id, chosen_value="revenue", allowed_open_id="ou_user")
    assert response == {"toast": {"type": "success", "content": choice}}
    resolved = await clarifications.get(pending.request_id)
    assert resolved is not None and resolved.status == "resolved" and resolved.chosen_value == "revenue"
    await get_event_registry().close("turn_localized_choice")


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "locale, processing",
    [("de-DE", "Bowhead arbeitet"), ("fr-FR", "Bowhead travaille")],
)
async def test_saved_interface_language_reaches_mirrored_cards_and_answer_language_policy(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    locale: str,
    processing: str,
    initialize_migrated_core_database,
) -> None:
    from bowhead_core.team_settings_store import TeamSettingsStore
    from bowhead_core.user_settings_store import UserSettingsStore

    monkeypatch.setenv("FEATURE_GERMAN_AI_OUTPUT", "1")
    # The account locale column is not a saved preference; the saved interface setting is.
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1, locale="zh-CN")
    settings = UserSettingsStore(fixture.feishu_store.db_path)
    await settings.init()
    await settings.set(fixture.user.id, "ui_language", locale)
    await settings.set(fixture.user.id, "output_language", "auto")
    fixture.bridge.app.state.user_settings_store = settings
    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "Revenue"}))
    assert result["status"] == "started"
    await _wait_for(lambda: len(_answer_cards(fixture.fake_client)) == 1)
    assert fixture.fake_client.card_replies[0]["content"]["header"]["title"]["content"] == processing
    assert "header" not in _answer_cards(fixture.fake_client)[0]["content"]
    request = fixture.orchestrator.requests[0]
    assert request.language_context.ui_language == locale
    assert request.language_context.output_language == locale
    # Model-authored content keeps its persisted language; only static card copy is localized.
    assert "这是最终答案" in json.dumps(_answer_cards(fixture.fake_client)[0], ensure_ascii=False)
    await _wait_for_dispatch_settlement_and_close(fixture.orchestrator, request.turn_id)

    inbound = parse_message_event(_message_event(), bot_open_id="ou_bot")
    assert inbound is not None
    bound, status = await fixture.bridge._resolve_identity_and_workspace(inbound)
    assert bound is not None and status == "ok"
    await settings.set(fixture.user.id, "output_language", "en-US")
    context = await fixture.bridge._resolve_im_language_context(bound, "Revenue", request.session_id)
    assert context.ui_language == locale and context.output_language == "en-US"
    team_settings = TeamSettingsStore(fixture.feishu_store.db_path)
    await team_settings.init()
    await team_settings.set(
        fixture.user.team_id,
        "language_policy",
        json.dumps({"defaults": {"output_language": "zh-CN"}, "locks": {"output_language": True}}),
        "test_admin",
    )
    fixture.bridge.app.state.team_settings_store = team_settings
    context = await fixture.bridge._resolve_im_language_context(bound, "Revenue", request.session_id)
    assert context.ui_language == locale and context.output_language == "zh-CN"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("answer", "title"),
    [
        ("From January to November, foot traffic fell 2.53% year over year.", "Jan–Nov foot traffic fell 2.53% year over year"),
        ("Select a calendar month in the date picker to see its foot traffic.", "Viewing monthly foot traffic"),
        ("The result is ready.", ""),
    ],
)
async def test_answer_card_title_follows_answer_language_while_other_cards_follow_interface(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
    answer: str,
    title: str,
) -> None:
    from bowhead_core.user_settings_store import UserSettingsStore

    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1, locale="zh-CN")
    fixture.orchestrator.final_answer = answer
    invoke = AsyncMock(return_value=SimpleNamespace(content=title))
    monkeypatch.setattr(_StubTeamRouterRegistry, "get", AsyncMock(return_value=SimpleNamespace(invoke=invoke)))
    settings = UserSettingsStore(fixture.feishu_store.db_path)
    await settings.init()
    await settings.set(fixture.user.id, "ui_language", "zh-CN")
    await settings.set(fixture.user.id, "output_language", "en-US")
    fixture.bridge.app.state.user_settings_store = settings
    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "看一下上个月的 GMV"}))
    assert result["status"] == "started"
    await _wait_for(lambda: len(_answer_cards(fixture.fake_client)) == 1)
    request = fixture.orchestrator.requests[0]
    assert (request.language_context.ui_language, request.language_context.output_language) == ("zh-CN", "en-US")
    assert fixture.fake_client.card_replies[0]["content"]["header"]["title"]["content"] == "Bowhead 正在处理"
    card = _answer_cards(fixture.fake_client)[0]["content"]
    if title:
        assert card["header"]["title"]["content"] == title
    else:
        assert "header" not in card
    assert fixture.orchestrator.final_answer in json.dumps(card)
    invoke.assert_awaited_once()
    role, title_request = invoke.await_args.args
    assert role == "narrative" and "en-US" in title_request.system
    assert "otherwise name the topic" in title_request.system
    assert title_request.messages[0].content == fixture.orchestrator.final_answer
    link = await fixture.feishu_store.get_turn_link(request.turn_id)
    assert link.meta["result_title"] == title
    assert await fixture.bridge._result_title(link, fixture.orchestrator.final_answer, "en-US", request.team_router) == title
    invoke.assert_awaited_once()
    await _wait_for_dispatch_settlement_and_close(fixture.orchestrator, request.turn_id)
    turn = await fixture.orchestrator.session_store.get_turn(request.turn_id)
    await fixture.bridge._report_turn_without_events(
        turn,
        card_message_id=link.card_message_id,
        source_message_id=link.source_message_id,
        tenant_key=link.tenant_key,
        sender_open_id=link.sender_open_id,
        locale="zh-CN",
        answer_locale="en-US",
        router=request.team_router,
    )
    assert _answer_cards(fixture.fake_client)[-1]["content"].get("header") == card.get("header")
    invoke.assert_awaited_once()


@pytest.mark.asyncio
@pytest.mark.parametrize("delivery", ["patch", "entity", "refused", "missing", "too_long"])
async def test_feishu_recovers_the_persisted_answer_in_the_existing_card_when_possible(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, initialize_migrated_core_database, delivery: str
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    client = fixture.fake_client
    answer = "Sales grew.\n\n- North grew.\n- South held steady."
    if delivery == "too_long":
        answer += "\n" + "报" * renderer.MAX_CARD_MARKDOWN_CHARS
    turn = SimpleNamespace(id="t_answer", session_id="s_chat", status="completed", final_answer=answer)
    card_message_id = None if delivery == "missing" else "om_progress"
    await fixture.feishu_store.upsert_turn_link(
        turn_id=turn.id,
        session_id=turn.session_id,
        tenant_key="tenant_1",
        chat_id="oc_chat",
        sender_open_id="ou_user",
        source_message_id="om_source",
        card_message_id=card_message_id,
        meta={"card_entity_id": "card_entity"} if delivery == "entity" else {},
    )
    replace_card = AsyncMock()
    monkeypatch.setattr(client, "replace_card_entity", replace_card, raising=False)
    if delivery == "refused":
        monkeypatch.setattr(client, "patch_card", AsyncMock(side_effect=RuntimeError("Card update refused")))

    await fixture.bridge._report_turn_without_events(
        turn,
        card_message_id=card_message_id,
        source_message_id="om_source",
        tenant_key="tenant_1",
        sender_open_id="ou_user",
        locale="en-US",
        answer_locale="en-US",
        router=None,
    )
    link = await fixture.feishu_store.get_turn_link(turn.id)
    assert link is not None
    if delivery == "too_long":
        assert not _answer_replies(client)
        assert "".join(reply["content"]["text"] for reply in client.text_replies) == answer
        assert link.answer_message_id == "text_1"
        assert client.patches[0]["message_id"] == card_message_id
        return
    if delivery == "entity":
        replace_card.assert_awaited_once()
        card = replace_card.await_args.args[1]["body"]
    elif delivery == "patch":
        [patch] = client.patches
        assert patch["message_id"] == card_message_id
        card = patch["card"]
    else:
        [reply] = _answer_replies(client)
        assert reply["message_id"] == "om_source"
        card = reply["content"]
    assert any(element.get("content") == answer for element in card["elements"])
    assert not client.text_replies
    if delivery in {"patch", "entity"}:
        assert not _answer_replies(client)
        assert link.answer_message_id == card_message_id
    else:
        assert link.answer_message_id == "card_1"


def test_feishu_answer_card_omits_missing_title_and_localizes_empty_fallback() -> None:
    card = renderer.answer_card("", locale="zh-CN", answer_locale="en-US", sources_lines=["[1] a.md"])
    dumped = json.dumps(card, ensure_ascii=False)
    assert "header" not in card and "header" not in renderer.card_entity(card)
    assert "Done." in dumped and "**来源**" in dumped
    titled = renderer.answer_card("按月选择日期范围。", title="月度客流查询", locale="zh-CN")
    assert renderer.card_entity(titled)["header"]["title"]["content"] == "月度客流查询"


@pytest.mark.asyncio
async def test_unset_language_follows_the_feishu_message_then_the_previous_answer(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    initialize_migrated_core_database,
) -> None:
    from bowhead_gateway.im.error_messages import im_interface_message

    # The account locale column says English; nothing is saved, so the Chinese question wins.
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1, locale="en-US")
    result = await fixture.bridge.handle_message_event(_message_event(content={"text": "看一下上个月的 GMV"}))
    assert result["status"] == "started"
    await _wait_for(lambda: len(_answer_cards(fixture.fake_client)) == 1)
    request = fixture.orchestrator.requests[0]
    assert (request.language_context.ui_language, request.language_context.output_language) == ("zh-CN", "zh-CN")
    assert fixture.fake_client.card_replies[0]["content"]["header"]["title"]["content"] == im_interface_message("processing_title", "zh-CN")
    assert "header" not in _answer_cards(fixture.fake_client)[0]["content"]
    await _wait_for_dispatch_settlement_and_close(fixture.orchestrator, request.turn_id)

    inbound = parse_message_event(_message_event(), bot_open_id="ou_bot")
    assert inbound is not None
    bound, status = await fixture.bridge._resolve_identity_and_workspace(inbound)
    assert bound is not None and status == "ok"
    # A bare choice carries no language; it follows the Chinese answer persisted in this session.
    follow_up = await fixture.bridge._resolve_im_language_context(bound, "1", request.session_id)
    assert follow_up.output_language == "zh-CN"
    switched = await fixture.bridge._resolve_im_language_context(bound, "Show revenue by region", request.session_id)
    assert switched.output_language == "en-US"


@pytest.mark.asyncio
async def test_unbound_feishu_messages_and_callbacks_default_to_english(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, initialize_migrated_core_database
) -> None:
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1, locale=None)
    result = await fixture.bridge.handle_message_event(_message_event(content={"text": ""}))
    assert result["status"] == "empty_message"
    card = fixture.fake_client.card_replies[-1]["content"]
    assert card["header"]["title"]["content"] == "Empty message"
    assert card["elements"][0]["text"]["content"] == "Send a text question."
    response = await fixture.bridge.handle_card_callback(
        {
            "tenant_key": "tenant_1",
            "event": {"operator": {"open_id": "ou_unbound"}, "action": {"value": {"bowhead_action": "clarification_resolve", "request_id": "req_1"}}},
        }
    )
    assert response == {"toast": {"type": "warning", "content": "Link your Bowhead account first."}}


@pytest.mark.parametrize("locale, title", [("de-DE", "Daten abfragen"), ("fr-FR", "Interroger les données")])
def test_feishu_step_headers_localize_generated_names_and_preserve_custom_titles(locale: str, title: str) -> None:
    state = renderer.FeishuTurnCardState(locale=locale)
    payload = {"step_id": "step_1", "tool_name": "bi_ask_question", "header_zh": "查询数据"}
    assert renderer.apply_event_to_state(state, "step_started", payload)
    assert state.steps["step_1"].title == title
    renderer.apply_event_to_state(
        state, "step_started", {"step_id": "team_step", "tool_name": "teammcp.connection.read", "header_zh": "团队工具 · read"}
    )
    expected_prefix = "Teamwerkzeug" if locale == "de-DE" else "Outil d’équipe"
    assert state.steps["team_step"].title == f"{expected_prefix} · read"
    payload["header_zh"] = "Profit < Target"
    renderer.apply_event_to_state(state, "step_started", payload)
    assert state.steps["step_1"].title == "Profit < Target"


@pytest.mark.parametrize(
    ("locale", "remember", "recall"),
    [
        ("zh-CN", "存入记忆", "查找记忆"),
        ("en-US", "Save to memory", "Recall memory"),
        ("de-DE", "Im Gedächtnis speichern", "Erinnerungen abrufen"),
        ("fr-FR", "Enregistrer en mémoire", "Retrouver en mémoire"),
        ("es-MX", "Guardar en memoria", "Consultar memoria"),
    ],
)
def test_feishu_step_titles_name_memory_tools(locale: str, remember: str, recall: str) -> None:
    """remember/recall used to show their bare tool names on status cards."""
    state = renderer.FeishuTurnCardState(locale=locale)
    for step_id, tool_name, header in (("s_remember", "remember", "remember"), ("s_recall", "recall", "查找记忆")):
        renderer.apply_event_to_state(state, "step_started", {"step_id": step_id, "tool_name": tool_name, "header_zh": header})
    assert state.steps["s_remember"].title == remember
    assert state.steps["s_recall"].title == recall


@pytest.mark.parametrize("locale, phrase", [("de-DE", "Datenzeilen"), ("fr-FR", "lignes de données")])
def test_localized_chart_notes_preserve_comparison_characters_and_exit(locale: str, phrase: str) -> None:
    artifact = _sample_inline_chart_artifact()
    artifact["spec"]["title"] = "Profit < Target"
    artifact["spec"]["rows"] = [{"month": "Jan", "value": 1}] * (renderer.MAX_CHART_ROWS + 1)
    card = renderer.answer_card("Results", artifacts=[artifact], locale=locale)
    dumped = json.dumps(card, ensure_ascii=False)
    assert "Profit < Target" in dumped
    assert phrase in dumped
    assert "Bowhead Web" in dumped
    assert not any(element["tag"] == "chart" for element in card["elements"])


@pytest.mark.parametrize("locale, expected", [("de-DE", "Abgebrochen."), ("fr-FR", "Annulé.")])
def test_feishu_step_errors_use_safe_localized_copy(locale: str, expected: str) -> None:
    state = renderer.FeishuTurnCardState(locale=locale)
    renderer.apply_event_to_state(state, "step_started", {"step_id": "step_1"})
    renderer.apply_event_to_state(
        state, "step_done", {"step_id": "step_1", "state": "failure", "error": {"code": "user_cancel", "message_zh": "HTTP 500 raw secret"}}
    )
    assert state.steps["step_1"].output == expected
    renderer.apply_event_to_state(state, "step_done", {"step_id": "step_1", "state": "failure", "error": {"message_zh": "HTTP 500 raw secret"}})
    assert "raw secret" not in state.steps["step_1"].output


class FollowUpOrchestrator(FakeOrchestrator):
    """The first Turn waits for a buffered message, then hands it to a continuation Turn."""

    follow_up_turn_id = "t_followup001"

    def __post_init__(self) -> None:
        super().__post_init__()
        self.steer_buffered = asyncio.Event()

    async def run_turn(self, req: TurnRequest) -> TurnResult:
        assert self.requests is not None
        self.requests.append(req)
        await asyncio.wait_for(self.steer_buffered.wait(), timeout=3)
        bus, _floor = await self.event_registry.projection_checkpoint(req.turn_id)
        assert bus is not None
        await bus.emit(OrchestratorEvent(event_type="final_answer", turn_id=req.turn_id, payload={"text": "GMV 是 100 万"}))
        # The shared executor announces the continuation before the parent's done.
        await bus.emit(
            OrchestratorEvent(
                event_type="turn.follow_up",
                turn_id=req.turn_id,
                payload={"follow_up_turn_id": self.follow_up_turn_id, "reason": "steer_drain", "buffered_count": 1},
            )
        )
        assert await self.session_store.mark_completed(
            turn_id=req.turn_id,
            intent=IntentType.LOOKUP.value,
            final_answer="GMV 是 100 万",
            tokens_input=0,
            tokens_output=0,
            cost_usd=0.0,
        )
        await bus.emit(OrchestratorEvent(event_type="done", turn_id=req.turn_id, payload={"status": "completed"}))
        # It then admits and runs the continuation Turn on its own bus.
        child = await self.event_registry.get_or_create(self.follow_up_turn_id, exclusive_producer=True)
        for event_type, payload in (
            ("step_list_card_created", {}),
            ("final_answer", {"text": "华东 60 万，华南 40 万"}),
            ("done", {"status": "completed"}),
        ):
            await child.emit(OrchestratorEvent(event_type=event_type, turn_id=self.follow_up_turn_id, payload=payload))
        return TurnResult(turn_id=req.turn_id, status=TurnStatus.COMPLETED, intent=IntentType.LOOKUP, final_answer="GMV 是 100 万")


@pytest.mark.asyncio
async def test_message_buffered_during_a_turn_gets_its_continuation_answer(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, initialize_migrated_core_database
) -> None:
    fixture = await _build_bridge_fixture(
        tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1, orchestrator_cls=FollowUpOrchestrator
    )
    orchestrator = fixture.orchestrator
    follow_up_turn_id = FollowUpOrchestrator.follow_up_turn_id

    assert (await fixture.bridge.handle_message_event(_message_event(content={"text": "看 GMV"})))["status"] == "started"
    await _wait_for(lambda: len(orchestrator.requests) == 1)
    steer = _message_event(content={"text": "按区域拆一下"})
    steer["header"]["event_id"] = "evt_2"
    steer["event"]["message"]["message_id"] = "om_msg_2"
    assert (await fixture.bridge.handle_message_event(steer))["status"] == "buffered"
    orchestrator.steer_buffered.set()

    await _wait_for(lambda: len(_answer_cards(fixture.fake_client)) == 2, timeout_s=3)
    first, follow_up = _answer_cards(fixture.fake_client)
    assert first["message_id"] == "om_msg"
    # The continuation answers the buffered message, with its own status card under it.
    assert follow_up["message_id"] == "om_msg_2"
    assert follow_up["uuid"] == f"feishu_card_{follow_up_turn_id}"
    assert "华东 60 万，华南 40 万" in json.dumps(follow_up["content"], ensure_ascii=False)
    status_cards = [reply for reply in fixture.fake_client.card_replies if reply["uuid"] == f"feishu_card_{follow_up_turn_id}"]
    assert [reply["message_id"] for reply in status_cards] == ["om_msg_2"]
    link = await fixture.feishu_store.get_turn_link(follow_up_turn_id)
    assert link is not None and link.source_message_id == "om_msg_2" and link.card_message_id
    assert "steer_source_message_id" not in link.meta
    await _wait_for(lambda: any(patch["message_id"] == link.card_message_id for patch in fixture.fake_client.patches), timeout_s=3)
    # This fake Turn never drains the steer buffer, so its dispatch is not settled here.
    await orchestrator.event_registry.close(orchestrator.requests[0].turn_id)
    await orchestrator.event_registry.close(follow_up_turn_id)


@pytest.mark.asyncio
async def test_continuation_that_never_starts_reports_its_persisted_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, initialize_migrated_core_database
) -> None:
    from bowhead_gateway.feishu import bridge as feishu_bridge

    monkeypatch.setattr(feishu_bridge, "_UNSTARTED_TURN_CHECK_S", 0.01)
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    store = fixture.orchestrator.session_store
    session_id = "feishu:tenant_1:oc_chat:ou_user"
    await store.ensure_session(session_id=session_id, workspace_id=fixture.workspace_ids[0], user_id=fixture.user.id)
    # Credits ran out before the continuation could run: it settles without a producer.
    await store.record_turn(turn_id="t_child000001", session_id=session_id, user_text="按区域拆一下")
    assert await store.mark_failed(turn_id="t_child000001", error="accepted steer could not be executed", error_kind="user_credit_exhausted")
    await fixture.feishu_store.upsert_turn_link(
        turn_id="t_parent00001",
        session_id=session_id,
        tenant_key="tenant_1",
        chat_id="oc_chat",
        sender_open_id="ou_user",
        source_message_id="om_msg",
    )
    await fixture.feishu_store.set_steer_source_message_id(turn_id="t_parent00001", message_id="om_msg_2")

    await asyncio.wait_for(
        fixture.bridge._mirror_follow_up(
            parent_turn_id="t_parent00001",
            follow_up_turn_id="t_child000001",
            tenant_key="tenant_1",
            sender_open_id="ou_user",
            locale="en-US",
            answer_locale="en-US",
        ),
        timeout=3,
    )

    status_card = next(reply for reply in fixture.fake_client.card_replies if reply["uuid"] == "feishu_card_t_child000001")
    assert status_card["message_id"] == "om_msg_2"
    assert len(status_card["content"]["elements"]) == 1
    patch = fixture.fake_client.patches[-1]
    assert patch["message_id"] == "card_1"
    assert im_error_message("user_credit_exhausted", "en-US") in json.dumps(patch["card"], ensure_ascii=False)
    assert _answer_cards(fixture.fake_client) == []


def test_feishu_progress_keeps_one_current_block_across_both_card_formats() -> None:
    state = renderer.FeishuTurnCardState(locale="zh-CN")
    renderer.apply_event_to_state(state, "narrative.delta", {"delta": "准备查询销售情况。"})
    renderer.apply_event_to_state(state, "step_started", {"step_id": "one", "header_zh": "读取数据"})
    renderer.apply_event_to_state(state, "step_started", {"step_id": "two", "header_zh": "分析趋势", "input_preview": "对比本月和上月 +7 more"})

    def check(expected: str) -> None:
        assert renderer.answer_progress(state) == expected
        card = renderer.turn_status_card(state)
        assert len(card["elements"]) == 1
        assert renderer.card_entity(card)["body"]["elements"] == [{"tag": "markdown", "content": expected}]

    check("**分析趋势**\n对比本月和上月")
    assert not renderer.apply_event_to_state(state, "step_done", {"step_id": "one", "output_preview": "查询统计"})
    assert not renderer.apply_event_to_state(state, "step_progress", {"step_id": "two", "content_delta": "SELECT * FROM raw"})
    check("**分析趋势**\n对比本月和上月")
    assert renderer.apply_event_to_state(state, "step_done", {"step_id": "two", "state": "success"})
    check("✓ **分析趋势**\n对比本月和上月")
    renderer.apply_event_to_state(state, "narrative.delta", {"delta": "现在整理结果。"})
    check("现在整理结果。")


def test_feishu_failed_card_shows_localized_reason_only() -> None:
    state = renderer.FeishuTurnCardState(locale="zh-CN")
    renderer.apply_event_to_state(state, "step_started", {"step_id": "one", "header_zh": "读取数据"})
    renderer.apply_event_to_state(state, "turn_failed", {"reason": "user_credit_exhausted", "message": "A raw provider error"})
    card = renderer.turn_status_card(state)
    assert card["header"]["template"] == "red"
    assert card["elements"] == [renderer._markdown(im_error_message("user_credit_exhausted", "zh-CN"))]


@pytest.mark.parametrize("delivery", ["entity", "patch", "web", "group", "rejected", "coded"])
async def test_clarification_updates_task_card_or_uses_scoped_fallback(tmp_path, monkeypatch, initialize_migrated_core_database, delivery):
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    bridge = fixture.bridge
    bridge.team_id = fixture.user.team_id
    bridge.app_config_resolver = SimpleNamespace(public_base="https://bowhead.example/customer/bowhead")
    client = fixture.fake_client
    store = ClarificationStore(fixture.feishu_store.db_path)
    await store.initialize()
    bridge.app.state.clarification_store = store
    tenant_key, open_id, turn_id = "tenant_1", "ou_user", "turn_select"
    session_id = "feishu:tenant_1:oc_chat:ou_user"
    await fixture.feishu_store.upsert_binding(
        tenant_key=tenant_key,
        open_id=open_id,
        union_id=None,
        email=None,
        bowhead_user_id=fixture.user.id,
        binding_method="verified",
    )
    binding = await fixture.feishu_store.get_binding(tenant_key=tenant_key, open_id=open_id)
    clarification = await store.put(
        turn_id=turn_id,
        user_id=fixture.user.id,
        workspace_id=fixture.workspace_ids[0],
        session_id=session_id,
        token="",
        rationale="Lead clarification_ask: query 太模糊, 候选挑选或自定义",
        kind="tool_context_select" if delivery == "group" else "options",
        multi_select=delivery == "web",
        candidates=[ClarificationCandidate(value=letter, label=letter) for letter in "abc"],
    )
    await fixture.feishu_store.upsert_turn_link(
        turn_id=turn_id,
        session_id=session_id,
        tenant_key=tenant_key,
        chat_id="oc_chat",
        sender_open_id=open_id,
        source_message_id="om_source",
        card_message_id="om_progress",
        meta={
            "binding_version": binding.created_at,
            "chat_type": "group" if delivery == "group" else "p2p",
            "card_entity_id": "card_entity" if delivery in {"entity", "rejected"} else None,
        },
    )
    entity_updates = []

    async def replace_card(card_id, card, sequence, **kwargs):
        if delivery == "rejected":
            raise RuntimeError("CardKit unavailable")
        entity_updates.append((card_id, card, sequence))

    async def events():
        payload = {"clarification_id": clarification.request_id}
        if delivery in {"entity", "patch", "web"}:
            payload["fallback_text"] = "Which letters fit your task?"
        if delivery == "coded":
            # A product-written heading arrives as a code and is worded in the card's locale.
            payload |= {"fallback_text": None, "fallback_kind": "datarc_workspace_select", "fallback_params": {"count": 3}}
        if delivery == "entity":
            payload["questions"] = [{"type": "single_select", "question": "Which letter should we use?", "options": list("abc")}]
        for seq in (10, 11):
            yield OrchestratorEvent(
                event_type="clarification_required",
                turn_id=turn_id,
                seq=seq,
                payload=payload,
            )
        yield OrchestratorEvent(event_type="done", turn_id=turn_id, seq=12, payload={"status": "clarification_pending"})

    monkeypatch.setattr(client, "replace_card_entity", replace_card, raising=False)
    await bridge._mirror_turn_events(
        turn_id=turn_id,
        tenant_key=tenant_key,
        card_message_id="om_progress",
        source_message_id="om_source",
        sender_open_id=open_id,
        locale="en-US",
        bus=SimpleNamespace(subscribe=events),
    )
    if delivery == "entity":
        [(card_id, content, sequence)] = entity_updates
        assert card_id == "card_entity" and sequence >= 80
        assert [item["content"] for item in content["body"]["elements"] if item["tag"] == "markdown"] == ["Which letter should we use?"]
        buttons = [item for item in content["body"]["elements"] if item["tag"] == "button"]
        value = buttons[1]["behaviors"][0]["value"]
        assert buttons[-1]["behaviors"][0]["default_url"].startswith("https://bowhead.example/customer/bowhead/s/")
    else:
        if delivery == "group":
            [record] = client.ephemeral_cards
            assert record["open_id"] == open_id
            assert client.patches == []
            content = record["card"]
        elif delivery == "rejected":
            [record] = client.card_replies
            assert record["uuid"] == f"feishu_clarify_{clarification.request_id}"
            content = record["content"]
        else:
            [record] = client.patches
            assert record["message_id"] == "om_progress"
            content = record["card"]
        buttons = [button for element in content["elements"] for button in element.get("actions", [])]
        question_text = [element["text"]["content"] for element in content["elements"] if element["tag"] == "div"]
        expected_question = {
            "patch": ["Which letters fit your task?"],
            "web": ["Which letters fit your task?"],
            "coded": ["Which Datarc workspace should this query use? You have access to 3."],
        }
        assert question_text == expected_question.get(delivery, [])
        if not question_text:
            assert content["header"]["title"]["content"] == "Choose an option"
        assert buttons[-1]["url"].startswith("https://bowhead.example/customer/bowhead/s/")
        if delivery == "web":
            assert all("value" not in button for button in buttons)
            value = None
        else:
            value = buttons[1]["value"]
    assert buttons[-1]["text"]["content"] == ("Answer on the web" if delivery in {"web", "group"} else "Write your own answer on the web")
    if delivery != "rejected":
        assert client.card_replies == []
    if value is not None:
        assert value["binding_version"] == binding.created_at
        assert value["chosen_value"] == "b"
    if delivery == "patch":
        result = await bridge.handle_card_callback(
            {"tenant_key": tenant_key, "event": {"operator": {"open_id": open_id}, "action": {"value": value}}}
        )
        assert result["toast"]["type"] == "success"
        resolved = await store.get(clarification.request_id)
        assert resolved.chosen_values == ["b"]


def test_clarification_dropdown_uses_choice_placeholder():
    card = renderer.clarification_card(
        {"candidates": [{"value": letter, "label": letter.upper()} for letter in "abcd"]},
        allowed_open_id="ou_user",
        locale="zh-CN",
        native_selector=True,
        web_url="https://bowhead.example/s/s_test/",
    )

    [selector_row, web_row] = card["elements"]
    [selector] = selector_row["actions"]
    assert selector["tag"] == "select_static"
    assert selector["placeholder"]["content"] == "请选择一个选项"
    assert [option["value"] for option in selector["options"]] == list("abcd")
    assert web_row["actions"][0]["text"]["content"] == "在网页中回答"


async def test_clarification_callback_leaves_resumed_progress_card_to_mirror():
    client = SimpleNamespace(update_callback_card=AsyncMock())
    bridge = SimpleNamespace(
        client=client,
        handle_card_callback=AsyncMock(return_value={"toast": {"type": "success", "content": "Submitted"}, "progress_message_id": "om_progress"}),
    )
    channel = FeishuChannel(None, ":memory:", "https://open.feishu.cn")
    body = {
        "header": {"tenant_key": "tenant_1"},
        "event": {"token": "test", "operator": {"open_id": "ou_user"}, "context": {"open_message_id": "om_progress"}},
    }
    await channel._deliver_card(bridge, body)
    client.update_callback_card.assert_not_awaited()
    body["event"]["context"]["open_message_id"] = "om_fallback"
    await channel._deliver_card(bridge, body)
    client.update_callback_card.assert_awaited_once()


async def test_space_selection_callback_preserves_the_full_space_name_as_plain_text():
    name = "Regional reporting and analysis " * 2 + "[North]"
    receipt = f"Switched to the Space “{name}”. Send your question."
    client = SimpleNamespace(update_callback_card=AsyncMock())
    bridge = SimpleNamespace(client=client, handle_card_callback=AsyncMock(return_value={"toast": {"type": "success", "content": receipt}}))
    channel = FeishuChannel(None, ":memory:", "https://open.feishu.cn")
    await channel._deliver_card(
        bridge,
        {
            "header": {"tenant_key": "tenant_1"},
            "event": {
                "token": "test",
                "operator": {"open_id": "ou_user"},
                "action": {"value": {"bowhead_action": "workspace_select"}},
            },
        },
    )
    [element] = client.update_callback_card.await_args.kwargs["card"]["elements"]
    assert element["text"] == {"tag": "plain_text", "content": receipt}


@pytest.mark.parametrize("chat_type", ["p2p", "group"])
async def test_resumed_card_sends_selection_receipt_then_final_result(tmp_path, monkeypatch, initialize_migrated_core_database, chat_type):
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    bridge = fixture.bridge
    turn_id, session_id = "turn_resumed_card", "feishu:resumed-card"
    store = ClarificationStore(fixture.feishu_store.db_path)
    await store.initialize()
    bridge.app.state.clarification_store = store
    card = await store.put(
        turn_id=turn_id,
        session_id=session_id,
        user_id=fixture.user.id,
        workspace_id=fixture.workspace_ids[0],
        token="",
        rationale="Choose an option",
        kind="options",
        candidates=[ClarificationCandidate(value="a_internal", label="Option A")],
    )
    await store.resolve(card.request_id, "a_internal")
    await fixture.feishu_store.upsert_turn_link(
        turn_id=turn_id,
        session_id=session_id,
        tenant_key="tenant_1",
        chat_id="oc_chat",
        sender_open_id="ou_user",
        source_message_id="om_source",
        card_message_id="om_progress",
        meta={"card_entity_id": "card_entity", "chat_type": chat_type},
    )
    replace_card = AsyncMock()
    monkeypatch.setattr(fixture.fake_client, "replace_card_entity", replace_card, raising=False)

    async def events():
        yield OrchestratorEvent(event_type="turn.resumed", turn_id=turn_id, seq=20, payload={"request_id": card.request_id})
        for seq in range(21, 121):
            yield OrchestratorEvent(event_type="narrative.delta", turn_id=turn_id, seq=seq, payload={"delta": "Progress "})
        yield OrchestratorEvent(event_type="final_answer", turn_id=turn_id, seq=121, payload={"text": "The task is complete."})
        yield OrchestratorEvent(event_type="step_list_card_finalized", turn_id=turn_id, seq=122, payload={"status": "completed"})
        yield OrchestratorEvent(event_type="done", turn_id=turn_id, seq=123, payload={"status": "completed"})

    await bridge._mirror_turn_events(
        turn_id=turn_id,
        tenant_key="tenant_1",
        card_message_id="om_progress",
        source_message_id="om_source",
        sender_open_id="ou_user",
        locale="en-US",
        bus=SimpleNamespace(subscribe=events),
    )
    receipt, final = replace_card.await_args_list
    assert receipt.args[0] == final.args[0] == "card_entity"
    assert receipt.args[2] < final.args[2]
    expected_receipt = "You selected Option A. Continuing…" if chat_type == "p2p" else "Your choice was submitted."
    assert receipt.args[1]["body"]["elements"][0]["content"] == expected_receipt
    assert "The task is complete." in final.args[1]["body"]["elements"][0]["content"]
    assert (await fixture.feishu_store.get_turn_link(turn_id)).answer_message_id == "om_progress"


async def test_team_messages_reuse_the_localized_feishu_session(tmp_path, monkeypatch, initialize_migrated_core_database):
    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    bridge = fixture.bridge
    bridge.team_id = fixture.user.team_id
    bridge.app_config_resolver = SimpleNamespace(public_base="https://bowhead.example/portal")
    fixture.orchestrator.inline_artifacts = [_sample_inline_chart_artifact()]
    card_updates = []
    stream_attempts = []

    async def create_card(card, **kwargs):
        assert card["config"]["streaming_mode"]
        return "card_entity"

    async def reject_stream(card_id, text, sequence, **kwargs):
        stream_attempts.append(text)
        raise RuntimeError("The card stream is unavailable")

    async def replace_card(card_id, card, sequence, **kwargs):
        assert card_id == "card_entity"
        card_updates.append((sequence, card))

    monkeypatch.setattr(fixture.fake_client, "create_card_entity", create_card, raising=False)
    monkeypatch.setattr(fixture.fake_client, "stream_card_text", reject_stream, raising=False)
    monkeypatch.setattr(fixture.fake_client, "replace_card_entity", replace_card, raising=False)
    tenant_key = f"fsc_{'a' * 32}:cli_{'b' * 16}:{'c' * 16}"
    chat_id = f"oc_{'d' * 32}"
    open_id = f"ou_{'e' * 32}"
    await fixture.feishu_store.upsert_binding(
        tenant_key=tenant_key,
        open_id=open_id,
        union_id=None,
        email=None,
        bowhead_user_id=fixture.user.id,
        binding_method="verified",
    )
    binding = await fixture.feishu_store.get_binding(tenant_key=tenant_key, open_id=open_id)
    assert binding is not None

    first = _message_event(content={"text": "本月的销售额是多少"})
    first["header"]["tenant_key"] = tenant_key
    first["event"]["sender"]["sender_id"]["open_id"] = open_id
    first["event"]["message"]["chat_id"] = chat_id
    first["_binding_version"] = binding.created_at
    result = await bridge.handle_message_event(first)
    assert result["status"] == "started", result
    await asyncio.gather(*bridge._mirror_tasks)
    (request,) = fixture.orchestrator.requests
    assert request.session_id == result["session_id"]
    DocumentTurnOwner(
        team_id=request.team_id,
        user_id=request.user_id,
        workspace_id=request.workspace_id,
        session_id=request.session_id,
        turn_id=request.turn_id,
        generation=1,
        owner_id="test_worker",
    )
    assert re.fullmatch(r"s_feishu_[0-9a-f]{64}", request.session_id)
    session = await fixture.orchestrator.session_store.get_session(result["session_id"])
    assert session is not None and session.title == "飞书会话"
    assert len(card_updates) >= 2
    assert card_updates[0][1]["body"]["elements"] == [{"tag": "markdown", "content": stream_attempts[0]}]
    assert all(next_sequence > sequence + 1 for (sequence, _), (next_sequence, _) in zip(card_updates, card_updates[1:], strict=False))
    assert "这是最终答案" in json.dumps(card_updates[-1][1], ensure_ascii=False)
    elements = card_updates[-1][1]["body"]["elements"]
    assert any(element["tag"] == "chart" for element in elements)
    button = elements[-1]
    assert button["text"]["content"] == "打开会话"
    applink = urlsplit(button["behaviors"][0]["default_url"])
    assert (applink.netloc, applink.path) == ("applink.feishu.cn", "/client/web_url/open")
    assert parse_qs(applink.query) == {
        "mode": ["window"],
        "url": [f"https://bowhead.example/portal/api/v1/integrations/feishu/result/open?turn={request.turn_id}&report=0"],
    }
    second = copy.deepcopy(first)
    second["event"]["message"]["content"] = json.dumps({"text": "再看看上个月"})
    second["header"]["event_id"] = "evt_2"
    second["event"]["message"]["message_id"] = "om_msg_2"
    followup = await bridge.handle_message_event(second)
    assert followup == {"status": "buffered", "turn_id": result["turn_id"]}
    await fixture.orchestrator.event_registry.close(result["turn_id"])


@pytest.mark.parametrize("data_state", ["authorized", "member_unavailable", "transient", "unselected"])
async def test_team_feishu_admits_a_turn_independently_of_datarc_permissions(tmp_path, monkeypatch, initialize_migrated_core_database, data_state):
    from bowhead_core.datarc_selection import DatarcConnectionBinding
    from bowhead_gateway.datarc_context import DatarcTurnContext
    from bowhead_gateway.feishu import bridge as bridge_module
    from bowhead_gateway.member_resolver import MemberNotFoundError

    fixture = await _build_bridge_fixture(tmp_path, monkeypatch, initialize_migrated_core_database, workspace_count=1)
    bridge = fixture.bridge
    bridge.team_id = fixture.user.team_id
    await fixture.feishu_store.upsert_binding(
        tenant_key="tenant_1", open_id="ou_user", union_id=None, email=None, bowhead_user_id=fixture.user.id, binding_method="verified"
    )
    binding = await fixture.feishu_store.get_binding(tenant_key="tenant_1", open_id="ou_user")
    assert binding is not None
    project = None if data_state == "unselected" else "my_current_datarc_project"
    client = object()
    roster = (
        {"id": "my_current_datarc_project", "name": "Current data workspace"},
        {"id": "other_datarc_project", "name": "Other data workspace"},
    )
    context = DatarcTurnContext(
        active_datarc_project=project,
        datarc_project_for_calls=project or "",
        active_datarc_workspace_name="Current data workspace" if project else "",
        accessible_datarc_workspaces=roster,
        datarc_client=client,
        connection_binding=DatarcConnectionBinding(fixture.user.team_id, "datarc_test_connection", "1", client),
    )
    resolutions = []
    lookups = []

    async def resolve_context(app, **kwargs):
        resolutions.append(kwargs)
        return context

    async def resolve_member(email, datarc_project, *, datarc):
        lookups.append((email, datarc_project, datarc))
        if data_state == "member_unavailable":
            raise MemberNotFoundError(email, datarc_project)
        if data_state == "transient":
            raise ConnectionError("Datarc is unavailable")
        return "member_current"

    monkeypatch.setattr(bridge_module, "resolve_datarc_turn_context", resolve_context)
    monkeypatch.setattr(bridge.app.state.member_resolver, "resolve", resolve_member)
    event = _message_event(content={"text": "上个月销售情况"})
    event["_binding_version"] = binding.created_at
    result = await bridge.handle_message_event(event)
    assert result["status"] == "started", result
    await asyncio.gather(*bridge._mirror_tasks)
    (req,) = fixture.orchestrator.requests
    assert resolutions == [
        {
            "team_id": fixture.user.team_id,
            "workspace_id": fixture.workspace_ids[0],
            "user_id": fixture.user.id,
            "session_id": result["session_id"],
        }
    ]
    assert lookups == ([(fixture.user.email, project, client)] if project else [])
    assert req.text == "上个月销售情况"
    assert req.access_context is not None
    assert req.active_datarc_project == (project if data_state == "authorized" else None)
    assert req.member_uid == ("member_current" if data_state == "authorized" else "")
    blocked = data_state in {"member_unavailable", "transient"}
    assert req.datarc_unavailable == blocked
    assert req.datarc_absence_reason == (data_state if blocked else "")
    assert req.datarc_client is (None if blocked else client)
    if blocked:
        assert req.datarc_binding is None and not req.accessible_datarc_workspaces
        assert req.datarc_source_evidence["state"] == "unavailable"
    else:
        assert req.accessible_datarc_workspaces == roster
        assert req.datarc_source_evidence["state"] == ("selected" if project else "unselected")

    store = fixture.orchestrator.session_store
    saved = await store.get_turn(result["turn_id"])
    assert saved is not None and saved.session_id == result["session_id"]
    assert saved.status == "completed" and saved.final_answer
    assert saved.final_answer in json.dumps(fixture.fake_client.patches, ensure_ascii=False)
    await fixture.orchestrator.event_registry.close(result["turn_id"])
