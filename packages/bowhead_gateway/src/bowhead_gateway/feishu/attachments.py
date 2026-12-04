"""Deliver the files explicitly published in a completed Feishu Turn."""

from __future__ import annotations

import hashlib
import logging
from typing import TYPE_CHECKING, Any

from bowhead_core.documents.file_access import published_file_identity
from bowhead_core.documents.request import DocumentRequestError, DocumentScope
from bowhead_core.space_governance import SpaceOperation

from bowhead_gateway.access_context import AccessContextError, build_access_context
from bowhead_gateway.feishu import renderer
from bowhead_gateway.feishu.connections import FeishuConnection

if TYPE_CHECKING:
    from bowhead_core.artifact_store import Artifact

    from bowhead_gateway.feishu.bridge import FeishuTurnBridge
    from bowhead_gateway.feishu.store import FeishuTurnLink

logger = logging.getLogger(__name__)
FILE_LIMIT = 30 * 1024 * 1024


def _result_ids(items: list[dict[str, Any]]) -> tuple[str, ...]:
    return tuple(
        dict.fromkeys(
            item["id"]
            for item in items
            if isinstance(item, dict) and item.get("kind") in {"file", "image"} and isinstance(item.get("id"), str) and item["id"]
        )
    )


async def _authorized(bridge: FeishuTurnBridge, link: FeishuTurnLink, scope: DocumentScope) -> bool:
    state = bridge.app.state
    chat_type = link.meta.get("chat_type")
    if chat_type != "p2p" and (chat_type not in {"group", "chat"} or not bridge.config.group_public_answers_enabled):
        return False
    resolver = bridge.app_config_resolver
    if isinstance(resolver, FeishuConnection):
        channel = getattr(state, "feishu_channel", None)
        current = await channel.connections.get(connection_id=resolver.id) if channel else None
        if current is None or current.revision != resolver.revision or not current.config.enabled:
            return False
    binding = await bridge.store.get_binding(tenant_key=link.tenant_key, open_id=link.sender_open_id)
    if binding is None or binding.bowhead_user_id != scope.user_id:
        return False
    if bridge.team_id and binding.created_at != link.meta.get("binding_version"):
        return False
    session = await state.orchestrator.session_store.get_session(link.session_id)
    if session is None or session.deleted_at is not None or (session.user_id, session.workspace_id) != (scope.user_id, scope.workspace_id):
        return False
    try:
        await build_access_context(
            user_store=state.user_store,
            access_store=getattr(state, "access_control_store", None),
            user_id=scope.user_id,
            workspace_id=scope.workspace_id,
            expected_team_id=scope.team_id,
            operation=SpaceOperation.READ_HISTORY,
        )
    except AccessContextError:
        return False
    return True


async def _readable(bridge: FeishuTurnBridge, link: FeishuTurnLink, scope: DocumentScope, artifact_id: str) -> Artifact | None:
    artifact = await bridge.app.state.artifact_store.get_result_artifact_for_scope(
        artifact_id=artifact_id, session_id=link.session_id, user_id=scope.user_id
    )
    if artifact is None or artifact.created_by != scope.user_id or artifact.workspace_id not in {None, scope.workspace_id}:
        return None
    return artifact if artifact.kind != "user_upload" else None


async def _document_target(bridge: FeishuTurnBridge, artifact: Artifact, scope: DocumentScope) -> tuple[Any, str, str]:
    delivery = bridge.app.state.document_service.delivery
    target = await published_file_identity(delivery.path, artifact_id=artifact.id, user_id=scope.user_id)
    if target is None:
        raise DocumentRequestError("document_not_found")
    await delivery.get(scope=scope, job_id=target[0])
    return delivery, *target


async def deliver_result_files(
    bridge: FeishuTurnBridge,
    link: FeishuTurnLink,
    items: list[dict[str, Any]],
    *,
    locale: str,
) -> None:
    state = bridge.app.state
    if not _result_ids(items) or getattr(state, "artifact_store", None) is None:
        return
    try:
        sessions = state.orchestrator.session_store
        session = await sessions.get_session(link.session_id)
        turn = await sessions.get_turn(link.turn_id)
        if session is None or session.deleted_at is not None or turn is None or turn.session_id != link.session_id or turn.status != "completed":
            return
        team_id = bridge.team_id or await state.user_store.get_workspace_team_id(session.workspace_id)
        generation = getattr(turn, "execution_generation", 1)
        final = await bridge._stored_final_payload(link.turn_id, generation)
    except Exception as exc:
        logger.warning("feishu.file_delivery_context_failed turn=%s error_type=%s", link.turn_id, type(exc).__name__)
        return
    if not team_id:
        return
    published = final.get("inline_artifacts")
    if not isinstance(published, list):
        return
    scope = DocumentScope(team_id=team_id, workspace_id=session.workspace_id, user_id=session.user_id)
    for artifact_id in _result_ids(published):
        delivery_id = hashlib.sha256(f"{link.turn_id}:{generation}:{artifact_id}".encode()).hexdigest()[:32]
        if delivery_id in (link.meta.get("result_files") or {}):
            continue
        try:
            outcome = await _deliver_file(bridge, link, scope, artifact_id, delivery_id, locale)
            if outcome:
                await bridge.store.remember_result_file(turn_id=link.turn_id, delivery_id=delivery_id, outcome=outcome)
        except Exception as exc:
            logger.warning("feishu.file_delivery_failed turn=%s error_type=%s", link.turn_id, type(exc).__name__)


async def _deliver_file(
    bridge: FeishuTurnBridge,
    link: FeishuTurnLink,
    scope: DocumentScope,
    artifact_id: str,
    delivery_id: str,
    locale: str,
) -> str | None:
    if not await _authorized(bridge, link, scope):
        return None
    artifact = await _readable(bridge, link, scope, artifact_id)
    if artifact is None:
        return None

    reply = {"message_id": link.source_message_id, "tenant_key": link.tenant_key}
    try:
        document = await _document_target(bridge, artifact, scope) if artifact.producer_kind == "template_document_v1" else None
    except DocumentRequestError:
        return None

    if 0 < artifact.size <= FILE_LIMIT:
        try:
            if document:
                delivery, job_id, name = document
                content, _ = await delivery.read_file(scope=scope, job_id=job_id, name=name, preview=False)
            else:
                content = await bridge.app.state.artifact_store.backend.read_bounded(artifact.path, limit=FILE_LIMIT)
            if len(content) != artifact.size:
                raise ValueError("Feishu attachment size no longer matches the published file")
            if not await _authorized(bridge, link, scope) or await _readable(bridge, link, scope, artifact_id) is None:
                return None
            key = await bridge.client.upload_file(filename=artifact.filename, content=content, mime=artifact.mime, tenant_key=link.tenant_key)
            if not await _authorized(bridge, link, scope) or await _readable(bridge, link, scope, artifact_id) is None:
                return None
            if document:
                await _document_target(bridge, artifact, scope)
            await bridge.client.reply_message(**reply, msg_type="file", content={"file_key": key}, uuid=f"feishu_file_{delivery_id}")
            return "sent"
        except Exception as exc:
            logger.info("feishu.file_native_unavailable turn=%s error_type=%s", link.turn_id, type(exc).__name__)

    if not await _authorized(bridge, link, scope) or await _readable(bridge, link, scope, artifact_id) is None:
        return None
    if document:
        try:
            await _document_target(bridge, artifact, scope)
        except DocumentRequestError:
            return None
    url = await bridge._conversation_web_url(link.session_id, result_id=artifact_id, team_id=scope.team_id)
    if not await _authorized(bridge, link, scope):
        return None
    card = renderer.file_fallback_card(artifact.filename, locale=locale, web_url=url, too_large=artifact.size > FILE_LIMIT)
    await bridge.client.reply_message(**reply, msg_type="interactive", content=card, uuid=f"feishu_file_web_{delivery_id}")
    return "fallback"
