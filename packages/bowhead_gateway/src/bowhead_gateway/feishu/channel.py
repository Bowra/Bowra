"""Manage Team Feishu receivers and dispatch their persisted messages."""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

from bowhead_gateway.access_context import AccessContextError
from bowhead_gateway.feishu.bridge import FeishuTurnBridge, card_operator_open_id, parse_message_event
from bowhead_gateway.feishu.client import FeishuClient
from bowhead_gateway.feishu.config import FeishuAppConfig
from bowhead_gateway.feishu.connections import FeishuConnection, FeishuConnections
from bowhead_gateway.feishu.long_connection import FeishuConnectionRuntime, FeishuLongConnectionWorker
from bowhead_gateway.feishu.renderer import onboarding_card, space_selected_card
from bowhead_gateway.feishu.security import FeishuSecurityConfig
from bowhead_gateway.im.clear_session import ClearTarget

logger = logging.getLogger(__name__)


class FeishuChannel:
    def __init__(self, app: Any, db_path: str, base_url: str) -> None:
        self.app = app
        self.connections = FeishuConnections(db_path)
        self.base_url = base_url
        self.runtime = FeishuConnectionRuntime()
        self._bridges: dict[str, FeishuTurnBridge] = {}
        self._reconcile_lock = asyncio.Lock()
        self.receipts: dict[str, tuple[int, set[str]]] = {}

    async def reconcile(self, connection_id: str, *, retry_failed: bool = True) -> None:
        async with self._reconcile_lock:
            connection = await self.connections.get(connection_id=connection_id)
            if connection is None:
                await self.runtime.reconcile(
                    connection_id,
                    lambda: FeishuAppConfig(enabled=False),
                    lambda _: None,
                )
                self.receipts.pop(connection_id, None)
                return
            await self.runtime.reconcile(
                connection.id,
                lambda: connection.config,
                lambda config: self._worker(connection, config),
                retry_failed=retry_failed,
            )

    def _worker(self, connection: FeishuConnection, config: FeishuAppConfig) -> FeishuLongConnectionWorker:
        async def dispatch(body: dict[str, Any]) -> dict[str, Any]:
            current = await self.connections.get(connection_id=connection.id)
            if not current or current.config != config:
                raise ConnectionError("Feishu connection configuration has changed")
            return await self.receive(current, body)

        return FeishuLongConnectionWorker(
            bridge=self.bridge(connection),
            store=self.app.state.feishu_event_store,
            app_config_resolver=connection,
            base_url=self.base_url,
            connection_config=config,
            dispatch=dispatch,
        )

    def bridge(self, connection: FeishuConnection) -> FeishuTurnBridge:
        key = f"{connection.id}:{connection.config.app_id}:{connection.revision}"
        bridge = self._bridges.get(key)
        if bridge is None:
            bridge = FeishuTurnBridge(
                app=self.app,
                client=FeishuClient(connection, base_url=self.base_url),
                store=self.app.state.feishu_event_store,
                config=security_config(connection.config),
                app_config_resolver=connection,
                team_id=connection.team_id,
            )
            self._bridges[key] = bridge
        return bridge

    def note_receipt(self, connection: FeishuConnection, kind: str) -> None:
        revision, proofs = self.receipts.get(connection.id, (connection.revision, set()))
        if revision != connection.revision:
            proofs = set()
        proofs.add(kind)
        self.receipts[connection.id] = connection.revision, proofs

    def has_receipt(self, connection: FeishuConnection, kind: str) -> bool:
        revision, proofs = self.receipts.get(connection.id, (0, set()))
        return revision == connection.revision and kind in proofs

    async def receive(self, connection: FeishuConnection, body: dict[str, Any]) -> dict[str, Any]:
        header = body.get("header")
        if not isinstance(header, dict) or header.get("app_id") != connection.config.app_id:
            raise ValueError("Feishu event does not belong to this application")
        tenant = header.get("tenant_key")
        if not isinstance(tenant, str) or not tenant:
            raise ValueError("Feishu event is missing its tenant")
        body = {**body, "header": {**header, "tenant_key": f"{connection.id}:{connection.config.app_id}:{tenant}"}}
        body.pop("tenant_key", None)
        body.pop("_try_email_binding", None)
        body.pop("_binding_version", None)
        body.pop("_clear_target", None)
        body.pop("_space_intro_pending", None)
        if header.get("event_type") == "card.action.trigger":
            self.note_receipt(connection, "card")
            if not connection.config.enabled:
                return {"toast": {"type": "info", "content": "The connection is currently disabled."}}
            binding = await self.app.state.feishu_event_store.get_binding(
                tenant_key=body["header"]["tenant_key"],
                open_id=card_operator_open_id(body.get("event")),
            )
            if not binding:
                return {"toast": {"type": "warning", "content": "Link your Feishu account to this Team before using this card."}}
            key = header.get("event_id")
            if not isinstance(key, str) or not key:
                raise ValueError("Feishu card callback is missing its event ID")
            await self.connections.enqueue(connection, f"card:{key}", body, user_id=binding.bowhead_user_id, delay=1)
            return {"toast": {"type": "info", "content": "Request received."}}
        inbound = parse_message_event(body, bot_open_id=connection.config.bot_open_id)
        if inbound is not None:
            self.note_receipt(connection, "message")
            key = inbound.message_id or inbound.event_id
            if key and connection.config.enabled:
                binding = await self.app.state.feishu_event_store.get_binding(
                    tenant_key=inbound.tenant_key,
                    open_id=inbound.sender_open_id,
                )
                if binding is not None:
                    body["_binding_version"] = binding.created_at
                elif not inbound.text.startswith("/bind "):
                    eligible_group = (
                        inbound.chat_type in {"group", "chat"} and inbound.mentions_bot and connection.config.group_public_answers_enabled
                    )
                    if inbound.message_type == "text" and inbound.text.strip() and (inbound.chat_type == "p2p" or eligible_group):
                        body["_try_email_binding"] = True
                    else:
                        event = body["event"]
                        body["event"] = {**event, "message": {**event["message"], "content": json.dumps({"text": "Feishu"})}}
                await self.connections.enqueue(connection, key, body, user_id=binding.bowhead_user_id if binding else None)
        return {}

    async def run(self) -> None:
        next_sweep = 0.0
        next_reconcile = 0.0
        while True:
            try:
                now = asyncio.get_running_loop().time()
                if now >= next_reconcile:
                    next_reconcile = now + 10
                    connection_ids = set(self.runtime.workers)
                    async for connection in self.connections.enabled():
                        if connection.config.event_ingress == "long_connection":
                            connection_ids.add(connection.id)
                    for connection_id in connection_ids:
                        await self.reconcile(connection_id, retry_failed=False)
                if now >= next_sweep:
                    await self.connections.sweep_events()
                    next_sweep = now + 3600
                if event := await self.connections.next_event():
                    await self._deliver(*event)
                    continue
            except Exception:
                logger.exception("feishu.inbox_processing_failed")
            await asyncio.sleep(0.25)

    async def _deliver(self, connection_id: str, key: str, app_id: str, body: dict[str, Any], attempts: int) -> None:
        connection = await self.connections.get(connection_id=connection_id)
        retry = False
        if connection and connection.config.enabled and connection.config.app_id == app_id:
            try:
                bridge = self.bridge(connection)
                if body["header"].get("event_type") == "card.action.trigger":
                    await self._deliver_card(bridge, body)
                else:
                    await self._deliver_message(connection, key, bridge, body, attempts)
            except Exception:
                logger.exception("feishu.inbox_event_failed")
                retry = True
        await self.connections.finish_event(connection_id, key, retry=retry and attempts < 5)

    async def _deliver_card(self, bridge: FeishuTurnBridge, body: dict[str, Any]) -> None:
        result = await bridge.handle_card_callback(body)
        toast = result.get("toast", {})
        event = body["event"]
        token = event.get("token")
        operator_id = card_operator_open_id(event)
        context = event.get("context") if isinstance(event.get("context"), dict) else {}
        if result.get("progress_message_id") and result["progress_message_id"] == context.get("open_message_id"):
            # The resumed mirror owns the same card and may have already delivered the answer.
            return
        if token and operator_id and toast.get("content"):
            action = event.get("action", {}).get("value", {})
            if isinstance(action, dict) and action.get("single_choice") is True and toast.get("type") == "warning":
                await bridge.client.send_message(
                    receive_id_type="open_id",
                    receive_id=operator_id,
                    msg_type="text",
                    content={"text": toast["content"]},
                    tenant_key=body["header"]["tenant_key"],
                )
                return
            card = (
                space_selected_card(toast["content"])
                if isinstance(action, dict) and action.get("bowhead_action") == "workspace_select" and toast.get("type") == "success"
                else onboarding_card(title=toast["content"], body="")
            )
            await bridge.client.update_callback_card(
                token=token,
                open_id=operator_id,
                card=card,
                tenant_key=body["header"]["tenant_key"],
            )

    async def _deliver_message(self, connection: FeishuConnection, key: str, bridge: FeishuTurnBridge, body: dict[str, Any], attempts: int) -> None:
        inbound = parse_message_event(body, bot_open_id=bridge.config.bot_open_id)
        if inbound is None:
            return
        binding = await self.app.state.feishu_event_store.get_binding(
            tenant_key=inbound.tenant_key,
            open_id=inbound.sender_open_id,
        )
        if body.get("_binding_version") != (binding.created_at if binding else None):
            return
        if await self.app.state.feishu_event_store.has_source_turn(inbound.tenant_key, inbound.message_id):
            return
        if binding is None and body.get("_try_email_binding") is True:
            emails = await bridge.lookup_directory_emails(inbound.sender_open_id, tenant_key=inbound.tenant_key)
            version, checked = await self.connections.bind_email_and_adopt_message(
                connection, key, body, tenant_key=inbound.tenant_key, open_id=inbound.sender_open_id, emails=emails
            )
            if version is None:
                if await self.app.state.feishu_event_store.get_binding(tenant_key=inbound.tenant_key, open_id=inbound.sender_open_id) is None:
                    await bridge.prompt_account_binding(inbound, directory_emails=checked)
                return
            body["_binding_version"] = version
            current = await self.app.state.feishu_event_store.get_binding(tenant_key=inbound.tenant_key, open_id=inbound.sender_open_id)
            if current is None or current.created_at != version:
                return
            binding = current
        body["_space_intro_pending"] = bool(binding and binding.space_intro_pending)
        if inbound.message_type == "text" and inbound.text.strip() == "/clear":

            async def checkpoint(target: ClearTarget) -> None:
                current = await self.app.state.feishu_event_store.get_binding(tenant_key=inbound.tenant_key, open_id=inbound.sender_open_id)
                if current is None or current.created_at != body.get("_binding_version"):
                    raise AccessContextError("team_access_denied", 403)
                await self.connections.checkpoint_message(connection.id, key, attempts, {**body, "_clear_target": target})

            result = await bridge.handle_message_event(body, clear_target=body.get("_clear_target"), checkpoint_clear=checkpoint)
        else:
            result = await bridge.handle_message_event(body)
        if result.get("status") == "failed":
            raise RuntimeError("Feishu message processing failed")

    async def close(self) -> None:
        await self.runtime.close()
        await asyncio.gather(*(bridge.client.aclose() for bridge in self._bridges.values()))


def security_config(config: FeishuAppConfig) -> FeishuSecurityConfig:
    return FeishuSecurityConfig(
        verification_token=config.verification_token,
        encrypt_key=config.encrypt_key,
        bot_open_id=config.bot_open_id,
        group_public_answers_enabled=config.group_public_answers_enabled,
    )
