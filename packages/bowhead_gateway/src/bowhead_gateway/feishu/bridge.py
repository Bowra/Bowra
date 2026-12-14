"""Bridge between Feishu IM callbacks and Bowhead chat turns."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import re
from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING, Any, Literal
from urllib.parse import quote, urlencode
from uuid import uuid4

import anyio
from bowhead_core.presentation_locale import resolve_presentation_locale
from bowhead_core.session_path import session_path
from bowhead_core.source_linkage_copy import (
    format_figure_review_caveat,
    format_report_lifecycle,
    format_source_linkage,
)
from bowhead_core.space_governance import SpaceOperation, resolve_default_space

from bowhead_bi_bridge import BIPermissionError
from bowhead_core import Orchestrator, TurnRequest, get_event_registry
from bowhead_gateway.access_context import AccessContextError, access_context_to_dict, build_access_context
from bowhead_gateway.datarc_context import DatarcTurnContext, recovered_datarc_source, resolve_datarc_turn_context
from bowhead_gateway.feishu import attachments, renderer
from bowhead_gateway.feishu.client import FeishuAPIError, FeishuClient
from bowhead_gateway.feishu.config import requires_verified_account_email
from bowhead_gateway.feishu.connections import RESULT_OPEN
from bowhead_gateway.im.blocks import Caveat, ReportLifecycleLine, SourceLinkageLine, SourcesBlock, format_source_lines, resolve_markers
from bowhead_gateway.im.clear_session import ClearCheckpoint, ClearTarget, clear_im_session
from bowhead_gateway.im.copy_locale import resolve_channel_copy_locale
from bowhead_gateway.im.error_messages import im_clarification_heading, im_error_message, im_interface_message, normalize_im_locale
from bowhead_gateway.im.result_title import generate_result_title
from bowhead_gateway.im.turn_render import NeutralTurnState, apply_event, refresh_kb_citation_labels, refresh_report_lifecycle, render_blocks
from bowhead_gateway.member_resolver import MemberNotFoundError
from bowhead_gateway.public_url import public_app_url, public_app_url_for_base

if TYPE_CHECKING:
    from bowhead_core.access_control import AccessContext

    from bowhead_gateway.feishu.config import FeishuAppConfigResolver
    from bowhead_gateway.feishu.security import FeishuSecurityConfig
    from bowhead_gateway.feishu.store import FeishuEventStore, FeishuTurnLink
    from bowhead_router import Router

logger = logging.getLogger(__name__)


# A continuation Turn that never starts leaves no producer on its bus; check its persisted state.
_UNSTARTED_TURN_CHECK_S = 5.0
_SETTLED_TURN_STATUSES = frozenset({"completed", "failed", "cancelled", "aborted"})
_PAUSED_TURN_STATUSES = frozenset({"clarification_pending", "awaiting_user", "approval_pending", "awaiting_approval"})
_SESSION_ID_PREFIX = "s_feishu_"
_AT_TAG_RE = re.compile(r"<at\b[^>]*>.*?</at>", re.IGNORECASE | re.DOTALL)


def _feishu_single_choices(card: Any) -> tuple[list[dict[str, str]], str | None]:
    from bowhead_core.clarification_store import resume_context_is_readable

    from bowhead_gateway.routes.clarifications import _to_dto
    from bowhead_gateway.turn_service import clarification_requires_legacy_resume_fence

    if card.kind not in {"token", "ambiguous_turn", "options", "tool_context_select"} or card.multi_select:
        return [], None
    if card.resume_context is not None and (
        not resume_context_is_readable(card.resume_context) or not clarification_requires_legacy_resume_fence(card)
    ):
        return [], None
    try:
        dto = _to_dto(card)
    except ValueError:
        return [], None
    if dto.questions:
        if len(dto.questions) != 1 or dto.questions[0].get("type") != "single_select":
            return [], None
        question = dto.questions[0]
        options = question.get("options")
        labels = question.get("option_labels", options)
        if not isinstance(options, list) or not isinstance(labels, list) or len(options) != len(labels):
            return [], None
        if not all(isinstance(item, str) and item.strip() for item in [*options, *labels]) or len(set(options)) != len(options):
            return [], None
        prompt = question.get("question")
        if not isinstance(prompt, str) or not prompt.strip():
            return [], None
        return [{"value": value, "label": label} for value, label in zip(options, labels, strict=True)], prompt
    if any(not item.value.strip() or not item.label.strip() for item in dto.candidates):
        return [], None
    if len({item.value for item in dto.candidates}) != len(dto.candidates):
        return [], None
    return [{"value": item.value, "label": item.label} for item in dto.candidates], None


@dataclass(frozen=True)
class FeishuInboundMessage:
    event_id: str
    event_type: str
    tenant_key: str
    message_id: str
    chat_id: str
    chat_type: str
    message_type: str
    text: str
    sender_open_id: str
    sender_union_id: str | None = None
    sender_user_id: str | None = None
    sender_email: str | None = None
    sender_name: str | None = None
    mentions_bot: bool = True


@dataclass(frozen=True)
class FeishuBoundUser:
    user_id: str
    team_id: str
    email: str | None
    display_name: str | None
    bowhead_workspace_id: str
    workspace_role: str
    member_uid: str = ""
    datarc: DatarcTurnContext = field(default_factory=DatarcTurnContext)
    space_name: str = ""


def card_operator_open_id(event: object) -> str:
    operator = event.get("operator") if isinstance(event, dict) else None
    if not isinstance(operator, dict):
        return ""
    operator_id = operator.get("operator_id")
    nested_open_id = operator_id.get("open_id") if isinstance(operator_id, dict) else None
    return str(nested_open_id or operator.get("open_id") or "")


def card_rendered_locale(body: dict[str, Any]) -> str:
    """The language the clicked card was rendered in, which its buttons carry; English for a card without one.

    Toasts that answer before or instead of ``handle_card_callback`` (often on the SDK thread) use the card's own
    snapshot rather than a saved preference (language policy, "IM card and routine delivery copy").
    """
    event = body.get("event") if isinstance(body.get("event"), dict) else body
    action = event.get("action") if isinstance(event.get("action"), dict) else {}
    value = action.get("value") if isinstance(action.get("value"), dict) else {}
    return normalize_im_locale(value.get("locale"))


def parse_message_event(body: dict[str, Any], *, bot_open_id: str = "") -> FeishuInboundMessage | None:
    """Parse Feishu `im.message.receive_v1` into Bowhead-friendly fields."""

    header = body.get("header") if isinstance(body.get("header"), dict) else {}
    event = body.get("event") if isinstance(body.get("event"), dict) else {}
    event_type = str(header.get("event_type") or body.get("type") or "")
    if event_type and event_type != "im.message.receive_v1":
        return None
    message = event.get("message") if isinstance(event.get("message"), dict) else {}
    sender = event.get("sender") if isinstance(event.get("sender"), dict) else {}
    sender_id = sender.get("sender_id") if isinstance(sender.get("sender_id"), dict) else {}
    sender_open_id = str(sender_id.get("open_id") or sender_id.get("user_id") or event.get("sender_open_id") or "")
    message_id = str(message.get("message_id") or "")
    chat_id = str(message.get("chat_id") or "")
    chat_type = str(message.get("chat_type") or "")
    if not (sender_open_id and message_id and chat_id):
        return None
    text = extract_text(message)
    return FeishuInboundMessage(
        event_id=str(header.get("event_id") or body.get("uuid") or ""),
        event_type=event_type or "im.message.receive_v1",
        tenant_key=str(header.get("tenant_key") or body.get("tenant_key") or ""),
        message_id=message_id,
        chat_id=chat_id,
        chat_type=chat_type,
        message_type=str(message.get("message_type") or ""),
        text=text,
        sender_open_id=sender_open_id,
        sender_union_id=sender_id.get("union_id"),
        sender_user_id=sender_id.get("user_id"),
        sender_email=_normalize_email(
            sender.get("email") or sender.get("tenant_key_email") or event.get("email"),
        ),
        sender_name=sender.get("sender_name") or sender.get("name"),
        mentions_bot=message_mentions_bot(message, bot_open_id=bot_open_id, chat_type=chat_type),
    )


def extract_text(message: dict[str, Any]) -> str:
    raw = message.get("content")
    content: Any = raw
    if isinstance(raw, str):
        try:
            content = json.loads(raw)
        except Exception:
            content = {"text": raw}
    text = ""
    if isinstance(content, dict):
        text = str(content.get("text") or "")
    elif content is not None:
        text = str(content)
    text = _AT_TAG_RE.sub("", text)
    for mention in message.get("mentions") or []:
        if not isinstance(mention, dict):
            continue
        key = str(mention.get("key") or "")
        if key:
            text = text.replace(key, "")
    return " ".join(text.split()).strip()


def message_mentions_bot(
    message: dict[str, Any],
    *,
    bot_open_id: str = "",
    chat_type: str = "",
) -> bool:
    if chat_type not in {"group", "chat"}:
        return True
    mentions = message.get("mentions") or []
    if not mentions:
        return False
    if not bot_open_id:
        return True
    for mention in mentions:
        if not isinstance(mention, dict):
            continue
        mention_id = mention.get("id") if isinstance(mention.get("id"), dict) else {}
        values = {
            str(mention.get("open_id") or ""),
            str(mention.get("user_id") or ""),
            str(mention_id.get("open_id") or ""),
            str(mention_id.get("user_id") or ""),
        }
        if bot_open_id in values:
            return True
    return False


class FeishuTurnBridge:
    """Owns Feishu identity, turn start, event mirroring, and card callbacks."""

    def __init__(
        self,
        *,
        app: Any,
        client: FeishuClient,
        store: FeishuEventStore,
        config: FeishuSecurityConfig,
        app_config_resolver: FeishuAppConfigResolver | None = None,
        team_id: str | None = None,
    ) -> None:
        self.app = app
        self.client = client
        self.store = store
        self.config = config
        self.app_config_resolver = app_config_resolver
        self.team_id = team_id
        self._mirror_tasks: set[asyncio.Task[None]] = set()

    async def handle_message_event(  # noqa: PLR0911
        self,
        body: dict[str, Any],
        *,
        clear_target: ClearTarget | None = None,
        checkpoint_clear: ClearCheckpoint | None = None,
    ) -> dict[str, Any]:
        inbound = parse_message_event(body, bot_open_id=self.config.bot_open_id)
        if inbound is None:
            return {"status": "ignored", "reason": "not_message_event"}
        if inbound.chat_type in {"group", "chat"} and not inbound.mentions_bot:
            return {"status": "ignored", "reason": "not_mentioned"}
        locale = await self._copy_locale(
            tenant_key=inbound.tenant_key,
            open_id=inbound.sender_open_id,
            message_text=inbound.text,
        )
        if inbound.chat_type in {"group", "chat"} and not self.config.group_public_answers_enabled:
            await self._send_onboarding(
                inbound,
                title=im_interface_message("group_disabled_title", locale),
                body=(im_interface_message("group_disabled", locale)),
            )
            return {"status": "denied", "reason": "group_public_answers_disabled"}
        if inbound.message_type != "text":
            await self._reply_card(
                inbound.message_id,
                renderer.error_card(
                    title=im_interface_message("unsupported_title", locale),
                    body=im_interface_message("unsupported", locale),
                ),
                tenant_key=inbound.tenant_key,
            )
            return {"status": "unsupported_message_type"}
        text = inbound.text.strip()
        if self.team_id and text.startswith("/bind "):
            if inbound.chat_type not in {"group", "chat"}:
                proof = text.removeprefix("/bind ").strip()
                found = await self.store.find_binding_proof(proof, tenant_key=inbound.tenant_key, open_id=inbound.sender_open_id)
                success = found is not None and await self.store.redeem_binding_proof(found[0], proof, self.team_id)
                await self._send_user_scoped_card(
                    inbound,
                    renderer.onboarding_card(
                        title="Feishu account linked" if success else "Binding could not be confirmed",
                        body="Send your question to start." if success else "Open a new binding request and send its code privately.",
                    ),
                )
            return {"status": "binding_confirmation"}

        if not text:
            await self._reply_card(
                inbound.message_id,
                renderer.error_card(title=im_interface_message("empty_title", locale), body=im_interface_message("empty_message", locale)),
                tenant_key=inbound.tenant_key,
            )
            return {"status": "empty_message"}
        if _is_workspace_switch_command(text):
            status = await self._handle_workspace_switch_request(inbound)
            return {"status": status}

        if text == "/clear":
            bound, resolution_status = await self._resolve_identity_and_workspace(inbound, clear_only=True)
            if bound is None:
                return {"status": resolution_status}
            return await self._clear_session(inbound, bound, locale, clear_target, checkpoint_clear)
        bound, resolution_status = await self._resolve_identity_and_workspace(inbound)
        if bound is None:
            return {"status": resolution_status}

        orchestrator: Orchestrator | None = getattr(self.app.state, "orchestrator", None)
        from bowhead_gateway.turn_service import current_im_session_id, is_session_deleted

        original_session_id = self._session_id(inbound, user_id=bound.user_id, workspace_id=bound.bowhead_workspace_id)
        session_id = await current_im_session_id(orchestrator, original_session_id, _SESSION_ID_PREFIX)
        # Resolve the turn language once, before any turn-scoped card: the same snapshot
        # reaches the TurnRequest (persisted at admission) and every card of this turn.
        language_context = await self._resolve_im_language_context(bound, text, session_id)
        locale = language_context.ui_language
        access_context = None
        if self.team_id:
            try:
                access_context = await build_access_context(
                    user_store=self.app.state.user_store,
                    access_store=getattr(self.app.state, "access_control_store", None),
                    user_id=bound.user_id,
                    workspace_id=bound.bowhead_workspace_id,
                    expected_team_id=self.team_id,
                    operation=SpaceOperation.EXECUTE,
                )
            except AccessContextError as exc:
                message = "service_unavailable" if exc.status_code >= 500 else "space_access_lost"
                await self._send_user_scoped_card(
                    inbound,
                    renderer.error_card(title=im_interface_message("start_failed_title", locale), body=im_interface_message(message, locale)),
                )
                return {"status": "denied", "code": exc.code}
        entitlement_error = await self._preflight_credits_and_entitlement(bound, locale=locale)
        if entitlement_error:
            await self._send_user_scoped_card(
                inbound,
                renderer.error_card(title=im_interface_message("start_failed_title", locale), body=entitlement_error),
            )
            return {"status": "denied"}

        if orchestrator is None:
            await self._reply_card(
                inbound.message_id,
                renderer.error_card(
                    title=im_interface_message("service_unavailable_title", locale), body=im_interface_message("service_unavailable", locale)
                ),
                tenant_key=inbound.tenant_key,
            )
            return {"status": "orchestrator_not_ready"}

        await orchestrator.session_store.ensure_session(
            session_id=session_id,
            workspace_id=bound.bowhead_workspace_id,
            user_id=bound.user_id,
            initial_title=im_interface_message("feishu_session_title", locale),
        )
        # Steer-mode intercept via the channel-neutral TurnService.
        # user_msg_id=inbound.message_id targets the shared 🤝 emoji acknowledgement.
        from bowhead_gateway.turn_service import steer_or_proceed

        _steer = await steer_or_proceed(
            orchestrator,
            session_id=session_id,
            text=text,
            user_msg_id=inbound.message_id,
        )
        if _steer.kind == "protocol_active":
            return {
                "status": "rejected",
                "code": ("session_turn_active" if _steer.active_protocol_version == 1 else "terminal_protocol_future_version"),
                "turn_id": _steer.active_turn_id,
            }
        if _steer.kind == "lookup_failed":
            return {
                "status": "rejected",
                "code": "terminal_dependency_recovering",
            }
        if _steer.kind == "buffered":
            # The continuation Turn that runs this message answers it in reply to this message.
            try:
                await self.store.set_steer_source_message_id(turn_id=str(_steer.active_turn_id), message_id=inbound.message_id)
            except Exception as exc:  # noqa: BLE001 - The continuation falls back to the original question.
                logger.warning("feishu.steer_source_record_failed turn=%s err=%s", _steer.active_turn_id, type(exc).__name__)
            # Feishu-specific UX: a FISTBUMP reaction on the user's own message (the emoji_ack
            # bus event for the card mirror is already emitted by steer_or_proceed).
            await self._best_effort_reaction(
                inbound.message_id,
                tenant_key=inbound.tenant_key,
            )
            return {"status": "buffered", "turn_id": _steer.active_turn_id}
        # _steer.kind == "proceed" → fall through to the fresh-turn flow below.

        datarc, member_uid = await self._resolve_team_message_datarc(bound, session_id) if self.team_id else (bound.datarc, bound.member_uid)
        workspace_role = access_context.workspace_role if access_context else bound.workspace_role
        turn_req = TurnRequest(
            session_id=session_id,
            workspace_id=bound.bowhead_workspace_id,
            active_datarc_project=datarc.active_datarc_project,
            active_datarc_workspace_name=datarc.active_datarc_workspace_name,
            accessible_datarc_workspaces=datarc.accessible_datarc_workspaces,
            datarc_absence_reason=datarc.datarc_absence_reason,
            datarc_binding=datarc.connection_binding,
            datarc_source_evidence=recovered_datarc_source(datarc, bound.user_id, bound.team_id, member_uid),
            datarc_client=datarc.datarc_client,
            datarc_unavailable=datarc.datarc_unavailable,
            vector_client=datarc.vector_client,
            user_id=bound.user_id,
            member_uid=member_uid,
            text=text,
            attachments=[],
            user_profile={"display_name": bound.display_name or inbound.sender_name or ""},
            language_context=language_context,
            access_context=access_context_to_dict(access_context),
            team_id=bound.team_id,
            kb_role="ws_admin" if workspace_role in {"admin", "owner", "ws_admin"} else "user",
        )
        # byo-no-clone: carry the team's BYO router on the request; keep orchestrator shared.
        try:
            _team_router = await self._resolve_team_router(bound.team_id)
        except RuntimeError as exc:
            if str(exc) != "team_model_runtime_unavailable":
                raise
            # credential-readiness batch 2 (tech-design §16 register): unconfigured team model ->
            # explicit channel message, no turn creation. Previously continued without team_router,
            # reaching RefusalAdapter in prod for a loud turn failure without channel attribution. Copy:
            # Finite IM error copy uses this turn's resolved interface language.
            from bowhead_gateway.im.error_messages import im_error_message

            await self._reply_card(
                inbound.message_id,
                renderer.error_card(
                    title=im_interface_message("start_failed_title", locale),
                    body=im_error_message("team_model_unconfigured", locale),
                ),
                tenant_key=inbound.tenant_key,
            )
            return {"status": "team_model_unconfigured"}
        turn_req = replace(turn_req, team_router=_team_router)
        from bowhead_gateway.turn_service import (
            _retire_admitted_legacy_bus,
            admit_legacy_chat_execution,
            spawn_turn,
        )

        if await is_session_deleted(orchestrator, session_id):
            await self._send_im_error_card(inbound, code="session_deleted", locale=locale)
            return {"status": "rejected", "code": "session_deleted"}

        legacy_bus = await admit_legacy_chat_execution(
            orchestrator,
            turn_req,
        )
        try:
            if self.team_id and body.get("_space_intro_pending") and (binding_version := body.get("_binding_version")):
                await self._send_space_intro(inbound, bound, locale, binding_version)
            initial_card = renderer.processing_card(locale=locale)
            card_entity_id = None
            if self.team_id:
                try:
                    candidate = await self.client.create_card_entity(
                        renderer.card_entity(initial_card, streaming=True), tenant_key=inbound.tenant_key
                    )
                    card_resp = await self._reply_card(
                        inbound.message_id,
                        {"type": "card", "data": {"card_id": candidate}},
                        uuid=f"feishu_stream_{turn_req.turn_id}",
                        tenant_key=inbound.tenant_key,
                    )
                    if _response_message_id(card_resp):
                        card_entity_id = candidate
                except Exception:
                    logger.info("feishu.card_entity_unavailable")
            if card_entity_id is None:
                card_resp = await self._reply_card(
                    inbound.message_id,
                    initial_card,
                    uuid=f"feishu_card_{turn_req.turn_id}",
                    tenant_key=inbound.tenant_key,
                )
            card_message_id = _response_message_id(card_resp)
            await self.store.upsert_turn_link(
                turn_id=turn_req.turn_id,
                session_id=session_id,
                tenant_key=inbound.tenant_key,
                chat_id=inbound.chat_id,
                sender_open_id=inbound.sender_open_id,
                source_message_id=inbound.message_id,
                card_message_id=card_message_id,
                meta={
                    "chat_type": inbound.chat_type,
                    "card_entity_id": card_entity_id,
                    "binding_version": body.get("_binding_version"),
                    "workspace_id": bound.bowhead_workspace_id,
                    "datarc_workspace_id": datarc.active_datarc_project or "",
                },
            )
            if card_message_id:
                await self.store.set_card_message_id(
                    turn_id=turn_req.turn_id,
                    card_message_id=card_message_id,
                )

            # The mirror must subscribe to the admitted bus before the worker.
            self._start_mirror(
                turn_id=turn_req.turn_id,
                tenant_key=inbound.tenant_key,
                card_message_id=card_message_id,
                source_message_id=inbound.message_id,
                sender_open_id=inbound.sender_open_id,
                locale=locale,
                answer_locale=language_context.output_language,
                router=turn_req.team_router,
            )
            await asyncio.sleep(0)

            user_store_for_deduct = getattr(self.app.state, "user_store", None) if bound.team_id else None
            await spawn_turn(
                orchestrator,
                turn_req,
                user_store=user_store_for_deduct,
                team_id=bound.team_id,
                entitlements=getattr(self.app.state, "entitlements", None),
                name_prefix="turn_run_feishu",
                admitted_legacy_bus=legacy_bus,
            )
        except BaseException:
            await _retire_admitted_legacy_bus(
                orchestrator.event_registry,
                turn_id=turn_req.turn_id,
                producer_bus=legacy_bus,
            )
            raise
        return {"status": "started", "turn_id": turn_req.turn_id, "session_id": session_id}

    async def handle_card_callback(self, body: dict[str, Any]) -> dict[str, Any]:
        event = body.get("event") if isinstance(body.get("event"), dict) else body
        action = event.get("action") if isinstance(event.get("action"), dict) else {}
        value = action.get("value") if isinstance(action.get("value"), dict) else {}
        open_id = card_operator_open_id(event)
        tenant_key = str(
            body.get("tenant_key")
            or (body.get("header") if isinstance(body.get("header"), dict) else {}).get("tenant_key")
            or event.get("tenant_key")
            or ""
        )
        tenant_key = tenant_key or str(value.get("tenant_key") or "")
        # Buttons carry the locale their card was rendered in (the triggering message's language).
        locale = await self._copy_locale(tenant_key=tenant_key, open_id=open_id, rendered_locale=value.get("locale"))
        allowed = str(value.get("allowed_open_id") or "")
        if allowed and allowed != open_id:
            return _toast(im_interface_message("owner_only", locale), level="warning")
        if self.team_id:
            user_store = getattr(self.app.state, "user_store", None)
            binding = await self.store.get_binding(tenant_key=tenant_key, open_id=open_id)
            if (
                not binding
                or value.get("binding_version") != binding.created_at
                or not user_store
                or not await user_store.user_has_active_team_membership(binding.bowhead_user_id, self.team_id)
            ):
                return _toast(im_interface_message("card_action_binding_required", locale), level="warning")
        action_name = str(value.get("bowhead_action") or "")
        if action_name == "workspace_select":
            if self.team_id and isinstance(action.get("option"), str):
                value = {**value, "workspace_id": action["option"]}
            return await self._handle_workspace_select(
                tenant_key=tenant_key,
                open_id=open_id,
                value=value,
                locale=locale,
            )
        if action_name == "clarification_resolve":
            if isinstance(action.get("option"), str):
                value = {**value, "chosen_value": action["option"]}
            return await self._handle_clarification_resolve(
                tenant_key=tenant_key,
                open_id=open_id,
                value=value,
                locale=locale,
            )
        if action_name in {"retry_step", "skip_step"}:
            return await self._handle_retry_skip(value=value, action_name=action_name, locale=locale)
        if action_name == "approval_open_web":
            return _toast(im_interface_message("approval_web", locale), level="warning")
        return _toast(im_interface_message("unknown_action", locale), level="warning")

    async def _user_spaces(self, user_store: Any, user_id: str) -> list[dict[str, Any]]:
        if self.team_id:
            return await user_store.list_workspaces_for_user(user_id, team_id=self.team_id)
        return await user_store.list_workspaces_for_user(user_id)

    async def _clear_session(
        self,
        inbound: FeishuInboundMessage,
        bound: FeishuBoundUser,
        locale: str,
        target: ClearTarget | None,
        checkpoint: ClearCheckpoint | None,
    ) -> dict[str, Any]:
        from bowhead_gateway.turn_service import current_im_session_id

        original = self._session_id(inbound, user_id=bound.user_id, workspace_id=bound.bowhead_workspace_id)
        reply = await clear_im_session(
            self.app,
            user_id=bound.user_id,
            team_id=bound.team_id,
            workspace_id=bound.bowhead_workspace_id,
            space_name=bound.space_name,
            message_id=inbound.message_id,
            locale=locale,
            resolve_session=lambda: current_im_session_id(self.app.state.orchestrator, original, _SESSION_ID_PREFIX, strict_read=True),
            target=target,
            checkpoint=checkpoint,
        )
        try:
            await self._send_user_text(inbound, reply, kind="clear")
        except Exception as exc:
            if checkpoint is not None:
                raise
            # The legacy adapter cannot safely replay a command after a delete.
            logger.warning("feishu.clear_reply_failed error_type=%s", type(exc).__name__)
        return {"status": "clear_handled"}

    async def _send_user_text(self, inbound: FeishuInboundMessage, text: str, *, kind: str) -> None:
        delivery = {
            "msg_type": "text",
            "content": {"text": text},
            "tenant_key": inbound.tenant_key,
            "uuid": f"{kind}_{hashlib.sha256(inbound.message_id.encode()).hexdigest()[:32]}",
        }
        if inbound.chat_type in {"group", "chat"}:
            await self.client.send_message(receive_id_type="open_id", receive_id=inbound.sender_open_id, **delivery)
        else:
            await self.client.reply_message(message_id=inbound.message_id, **delivery)

    async def _send_space_intro(self, inbound: FeishuInboundMessage, bound: FeishuBoundUser, locale: str, binding_version: str) -> None:
        try:
            if await self.store.take_space_intro(
                tenant_key=inbound.tenant_key, open_id=inbound.sender_open_id, user_id=bound.user_id, binding_version=binding_version
            ):
                await self._send_user_text(inbound, im_interface_message("first_space_intro", locale, space=bound.space_name), kind="space_intro")
        except Exception as exc:
            logger.warning("feishu.space_intro_unavailable error_type=%s", type(exc).__name__)

    async def _resolve_identity_and_workspace(
        self,
        inbound: FeishuInboundMessage,
        *,
        clear_only: bool = False,
    ) -> tuple[FeishuBoundUser | None, str]:
        user_store, user, email, status = await self._resolve_user_context(inbound)
        if user_store is None or user is None:
            return None, status
        locale = await self._user_copy_locale(user, inbound)
        workspaces = await self._user_spaces(user_store, user.id)
        if not workspaces:
            await self._send_onboarding(
                inbound,
                title=im_interface_message("no_spaces_title", locale),
                body=im_interface_message("no_spaces", locale),
            )
            return None, "needs_workspace"
        selected = await self._select_workspace_for_inbound(
            inbound=inbound,
            bowhead_user_id=user.id,
            workspaces=workspaces,
            preferred_space=(user.preferences or {}).get("last_workspace_id"),
        )
        if selected is None:
            await self._send_user_scoped_card(
                inbound,
                renderer.workspace_picker_card(
                    workspaces,
                    allowed_open_id=inbound.sender_open_id,
                    tenant_key=inbound.tenant_key,
                    chat_id=inbound.chat_id,
                    locale=locale,
                    native_selector=bool(self.team_id),
                ),
            )
            return None, "needs_workspace"
        bowhead_workspace_id = str(selected["workspace_id"])
        team_id = str(selected.get("team_id") or "")
        role = str(selected.get("role") or "member")
        if self.team_id or clear_only:
            return FeishuBoundUser(
                user_id=user.id,
                team_id=self.team_id or team_id,
                email=user.email if user.email_verified else None,
                display_name=getattr(user, "display_name", None),
                bowhead_workspace_id=bowhead_workspace_id,
                workspace_role=role,
                space_name=str(selected.get("name") or ""),
            ), "ok"
        datarc_workspace_id = str(selected.get("datarc_workspace_id") or "")
        if not team_id or not datarc_workspace_id or datarc_workspace_id.startswith("ws_"):
            await self._reply_card(
                inbound.message_id,
                renderer.error_card(
                    title=im_interface_message("datarc_missing_title", locale),
                    body=(im_interface_message("datarc_missing", locale)),
                ),
                tenant_key=inbound.tenant_key,
            )
            return None, "denied"
        try:
            datarc = await resolve_datarc_turn_context(
                self.app, team_id=team_id, workspace_id=bowhead_workspace_id, pinned_project=datarc_workspace_id
            )
            member_uid = await self._resolve_member_uid(
                identity=self._datarc_member_identity(user=user, email=email),
                datarc_workspace_id=datarc_workspace_id,
                datarc_client=datarc.datarc_client,
            )
        except Exception as exc:
            logger.warning(
                "feishu.member_uid_resolve_transient_failed user_id=%s ws=%s err=%s",
                getattr(user, "id", None),
                datarc_workspace_id,
                exc,
            )
            await self._reply_card(
                inbound.message_id,
                renderer.error_card(
                    title=im_interface_message("data_permissions_unavailable_title", locale),
                    body=im_interface_message("data_permissions_unavailable", locale),
                ),
                tenant_key=inbound.tenant_key,
            )
            return None, "failed"
        if not member_uid:
            await self._reply_card(
                inbound.message_id,
                renderer.error_card(
                    title=im_interface_message("data_permissions_missing_title", locale),
                    body=im_interface_message("data_permissions_missing", locale),
                ),
                tenant_key=inbound.tenant_key,
            )
            return None, "denied"
        return FeishuBoundUser(
            user_id=user.id,
            team_id=team_id,
            email=email or getattr(user, "email", None),
            display_name=getattr(user, "display_name", None),
            bowhead_workspace_id=bowhead_workspace_id,
            workspace_role=role,
            member_uid=member_uid,
            datarc=datarc,
        ), "ok"

    async def _resolve_user_context(
        self,
        inbound: FeishuInboundMessage,
    ) -> tuple[Any | None, Any | None, str | None, str]:
        # No Bowhead account is known yet: follow the message language, then English.
        locale = await resolve_channel_copy_locale(self.app, user_id=None, message_text=inbound.text)
        user_store = getattr(self.app.state, "user_store", None)
        if user_store is None:
            await self._send_onboarding(
                inbound,
                title=im_interface_message("users_unavailable_title", locale),
                body=im_interface_message("users_unavailable", locale),
            )
            return None, None, None, "needs_binding"
        binding = await self.store.get_binding(
            tenant_key=inbound.tenant_key,
            open_id=inbound.sender_open_id,
        )
        user = None
        email = inbound.sender_email if self.team_id is None else None
        if binding is not None:
            user = await user_store.get_user(binding.bowhead_user_id)
            if not self.team_id:
                email = binding.email or email
        if user is None and self.team_id is None:
            candidates = (
                (email,)
                if email
                else await self.lookup_directory_emails(
                    inbound.sender_open_id,
                    tenant_key=inbound.tenant_key,
                )
            )
            unavailable = None
            for candidate in candidates:
                account = await user_store.get_user_by_email(candidate)
                if account is None:
                    continue
                if _feishu_user_unavailable_reason(account, locale) is None:
                    user, email = account, candidate
                    break
                if unavailable is None:
                    unavailable = account, candidate
            else:
                if unavailable is not None:
                    user, email = unavailable
                else:
                    email = candidates[0] if candidates else None
        if user is None:
            await self.prompt_account_binding(inbound, email=email, locale=locale)
            return user_store, None, email, "needs_binding"
        if self.team_id and not await user_store.user_has_active_team_membership(user.id, self.team_id):
            await self._send_user_scoped_card(
                inbound,
                renderer.error_card(title="Team access required", body="Ask your Team administrator to restore your access."),
            )
            return user_store, None, email, "denied"
        locale = await self._user_copy_locale(user, inbound)
        unavailable_reason = _feishu_user_unavailable_reason(user, locale)
        if unavailable_reason:
            await self._send_onboarding(
                inbound,
                title=im_interface_message("account_unavailable_title", locale),
                body=unavailable_reason,
            )
            logger.info(
                "feishu.user_unavailable tenant=%s open_id=%s user_id=%s reason=%s",
                inbound.tenant_key,
                inbound.sender_open_id,
                getattr(user, "id", ""),
                unavailable_reason,
            )
            return user_store, None, email, "account_unavailable"
        if binding is None:
            await self.store.upsert_binding(
                tenant_key=inbound.tenant_key,
                open_id=inbound.sender_open_id,
                union_id=inbound.sender_union_id,
                email=email,
                bowhead_user_id=user.id,
                binding_method="email_match",
            )
        return user_store, user, email, "ok"

    async def prompt_account_binding(
        self, inbound: FeishuInboundMessage, *, email: str | None = None, directory_emails: tuple[str, ...] = (), locale: str | None = None
    ) -> None:
        locale = locale or await resolve_channel_copy_locale(self.app, user_id=None, message_text=inbound.text)
        binding_session = await self.store.create_binding_session(
            tenant_key=inbound.tenant_key,
            open_id=inbound.sender_open_id,
            union_id=inbound.sender_union_id,
            email=email if self.team_id is None else None,
            chat_id=inbound.chat_id,
            source_message_id=inbound.message_id,
        )
        try:
            bind_url = await self._binding_session_url(
                binding_session.id,
                tenant_key=inbound.tenant_key,
            )
        except Exception as exc:
            logger.warning(
                "feishu.binding_url_unavailable tenant=%s session=%s err=%s",
                inbound.tenant_key,
                binding_session.id,
                exc,
            )
            bind_url = None
        await self._send_user_scoped_card(
            inbound,
            renderer.binding_required_card(
                bind_url=bind_url,
                feishu_email=email,
                directory_emails=directory_emails,
                team_owned=self.team_id is not None,
                locale=locale,
            ),
        )

    async def _handle_workspace_switch_request(
        self,
        inbound: FeishuInboundMessage,
    ) -> str:
        user_store, user, _email, status = await self._resolve_user_context(inbound)
        if user_store is None or user is None:
            return status
        locale = await self._user_copy_locale(user, inbound)
        workspaces = await self._user_spaces(user_store, user.id)
        if not workspaces:
            await self._send_onboarding(
                inbound,
                title=im_interface_message("no_spaces_title", locale),
                body=im_interface_message("no_spaces", locale),
            )
            return "needs_workspace"
        await self._send_user_scoped_card(
            inbound,
            renderer.workspace_picker_card(
                workspaces,
                allowed_open_id=inbound.sender_open_id,
                tenant_key=inbound.tenant_key,
                chat_id=inbound.chat_id,
                locale=locale,
                native_selector=bool(self.team_id),
            ),
        )
        return "needs_workspace"

    async def _select_workspace_for_inbound(
        self,
        *,
        inbound: FeishuInboundMessage,
        bowhead_user_id: str,
        workspaces: list[dict[str, Any]],
        preferred_space: object,
    ) -> dict[str, Any] | None:
        if not self.team_id and len(workspaces) == 1:
            selected = workspaces[0]
            await self.store.upsert_workspace_binding(
                tenant_key=inbound.tenant_key,
                chat_id=inbound.chat_id,
                open_id=inbound.sender_open_id,
                bowhead_user_id=bowhead_user_id,
                workspace_id=str(selected["workspace_id"]),
            )
            return selected
        binding = await self.store.get_workspace_binding(
            tenant_key=inbound.tenant_key,
            chat_id=inbound.chat_id,
            open_id=inbound.sender_open_id,
        )
        by_id = {str(workspace["workspace_id"]): workspace for workspace in workspaces}
        selected_id = binding.workspace_id if binding and binding.bowhead_user_id == bowhead_user_id else None
        if self.team_id:
            selected_id = resolve_default_space(by_id, preferred_space, selected=selected_id)
        return by_id.get(selected_id) if selected_id is not None else None

    async def _handle_workspace_select(
        self,
        *,
        tenant_key: str,
        open_id: str,
        value: dict[str, Any],
        locale: object,
    ) -> dict[str, Any]:
        chat_id = str(value.get("chat_id") or "")
        workspace_id = str(value.get("workspace_id") or "")
        if not (tenant_key and open_id and chat_id and workspace_id):
            return _toast(im_interface_message("space_selection_missing", locale), level="warning")
        binding = await self.store.get_binding(tenant_key=tenant_key, open_id=open_id)
        if binding is None:
            return _toast(im_interface_message("binding_required", locale), level="warning")
        user_store = getattr(self.app.state, "user_store", None)
        if user_store is None:
            return _toast(im_interface_message("users_unavailable", locale), level="warning")
        workspaces = await self._user_spaces(user_store, binding.bowhead_user_id)
        selected = next(
            (workspace for workspace in workspaces if str(workspace.get("workspace_id") or "") == workspace_id),
            None,
        )
        if selected is None:
            return _toast(im_interface_message("space_access_lost", locale), level="warning")
        if not self.team_id:
            datarc_workspace_id = str(selected.get("datarc_workspace_id") or "")
            if not datarc_workspace_id or datarc_workspace_id.startswith("ws_"):
                return _toast(im_interface_message("space_no_datarc", locale), level="warning")
        await self.store.upsert_workspace_binding(
            tenant_key=tenant_key,
            chat_id=chat_id,
            open_id=open_id,
            bowhead_user_id=binding.bowhead_user_id,
            workspace_id=workspace_id,
        )
        try:
            await user_store.touch_workspace_member_active(workspace_id, binding.bowhead_user_id)
        except Exception as exc:
            logger.debug("feishu.workspace_touch_failed ws=%s err=%s", workspace_id, exc)
        return _toast(im_interface_message("space_selected", locale, space=selected["name"]), level="success")

    async def _resolve_team_message_datarc(self, bound: FeishuBoundUser, session_id: str) -> tuple[DatarcTurnContext, str]:
        """Use the caller's current Datarc selection without making BI a Turn prerequisite."""
        reason = "transient"
        try:
            datarc = await resolve_datarc_turn_context(
                self.app,
                team_id=bound.team_id,
                workspace_id=bound.bowhead_workspace_id,
                user_id=bound.user_id,
                session_id=session_id,
            )
            if datarc.datarc_unavailable:
                return DatarcTurnContext(datarc_unavailable=True, datarc_absence_reason=datarc.datarc_absence_reason or reason), ""
            if datarc.datarc_client is not None and not bound.email:
                return DatarcTurnContext(datarc_unavailable=True, datarc_absence_reason="no_identity"), ""
            if not datarc.datarc_project_for_calls:
                return datarc, ""
            resolver = getattr(self.app.state, "member_resolver", None)
            if resolver is not None and datarc.datarc_client is not None and bound.email:
                member = await resolver.resolve(bound.email, datarc.datarc_project_for_calls, datarc=datarc.datarc_client)
                if member:
                    return datarc, member
                reason = "member_unavailable"
        except MemberNotFoundError:
            reason = "member_unavailable"
        except BIPermissionError as exc:
            if exc.source == "http":
                reason = "connection_rejected"
        except Exception as exc:
            logger.warning("feishu.datarc_context_unavailable error_type=%s", type(exc).__name__)
        return DatarcTurnContext(datarc_unavailable=True, datarc_absence_reason=reason), ""

    async def _resolve_member_uid(
        self,
        *,
        identity: str,
        datarc_workspace_id: str,
        datarc_client: Any | None = None,
    ) -> str | None:
        resolver = getattr(self.app.state, "member_resolver", None)
        if datarc_client is None:
            return None
        if resolver is not None and identity:
            try:
                return await resolver.resolve(identity, datarc_workspace_id, datarc=datarc_client)
            except MemberNotFoundError:
                logger.warning(
                    "feishu.member_uid_not_found identity=%s ws=%s",
                    _redact_identity(identity),
                    datarc_workspace_id,
                )
                return None
            except Exception as exc:
                logger.warning(
                    "feishu.member_uid_resolve_failed identity=%s ws=%s err=%s",
                    _redact_identity(identity),
                    datarc_workspace_id,
                    exc,
                )
                raise
        return None

    def _datarc_member_identity(self, *, user: Any, email: str | None) -> str:
        """Datarc member lookup uses the bound user's verified email."""
        return str(email or getattr(user, "email", "") or getattr(user, "id", "") or "")

    async def _resolve_im_language_context(self, bound: Any, text: str, session_id: str) -> Any:
        """Resolve this turn's language through the shared channel resolver.

        Without saved account preferences or a team default/lock, the turn follows the
        message language, then the session's previous answer language, then English.
        """
        from bowhead_gateway.channel_language import resolve_channel_turn_language

        return await resolve_channel_turn_language(
            self.app,
            user_id=bound.user_id,
            workspace_id=bound.bowhead_workspace_id,
            team_id=bound.team_id,
            session_id=session_id,
            message_text=text or "",
        )

    async def _preflight_credits_and_entitlement(self, bound: FeishuBoundUser, *, locale: str) -> str | None:
        if not bound.team_id:
            return None
        from bowhead_gateway.credit_admission import check_credit_admission

        credit_denial = await check_credit_admission(
            getattr(self.app.state, "user_store", None),
            team_id=bound.team_id,
            user_id=bound.user_id,
            workspace_id=bound.bowhead_workspace_id,
            metrics_log=getattr(self.app.state, "metrics_log", None),
        )
        if credit_denial == "user_credit_exhausted":
            return im_error_message(credit_denial, locale)
        if credit_denial == "team_pool_exhausted":
            return im_error_message(credit_denial, locale)
        entitlements = getattr(self.app.state, "entitlements", None)
        if entitlements is not None:
            try:
                await entitlements.assert_can_run_turn(bound.team_id)
            except Exception as exc:
                logger.warning("feishu.entitlement_denied team=%s error_type=%s", bound.team_id, type(exc).__name__)
                return im_error_message("entitlement_denied", locale)
        return None

    async def _resolve_team_router(
        self,
        team_id: str | None,
        *,
        entrypoint: Literal["clarification", "tool_continuation"] = "tool_continuation",
    ) -> Any:
        """Resolve the team's Router for this physical turn, or fail closed.

        Returned router is carried on the TurnRequest (``team_router``), NOT via reconstructing
        the shared Orchestrator singleton — ``dataclasses.replace(orch, router=…)`` dropped orch's
        dynamically-attached sidecars (subagent_runner / plan_store / …), crashing every BYO-team
        turn's subagent_spawn. See turn_runner._effective_router.
        """
        if not team_id:
            return None
        from bowhead_gateway.turn_service import resolve_team_model_runtime

        resolved = await resolve_team_model_runtime(
            self.app.state,
            team_id,
            entrypoint=entrypoint,
        )
        if not resolved.available:
            raise RuntimeError("team_model_runtime_unavailable")
        return resolved.router

    def _start_mirror(
        self,
        *,
        turn_id: str,
        tenant_key: str,
        card_message_id: str | None,
        source_message_id: str,
        sender_open_id: str,
        locale: str | None = None,
        answer_locale: str | None = None,
        router: Router | None = None,
    ) -> None:
        task = asyncio.create_task(
            self._mirror_turn_events(
                turn_id=turn_id,
                tenant_key=tenant_key,
                card_message_id=card_message_id,
                source_message_id=source_message_id,
                sender_open_id=sender_open_id,
                locale=locale,
                answer_locale=answer_locale,
                router=router,
            ),
            name=f"feishu_mirror:{turn_id}",
        )
        self._mirror_tasks.add(task)
        task.add_done_callback(self._mirror_tasks.discard)

    def _start_follow_up_mirror(
        self,
        *,
        parent_turn_id: str,
        follow_up_turn_id: str,
        tenant_key: str,
        sender_open_id: str,
        locale: str,
        answer_locale: str,
        router: Router | None,
    ) -> None:
        task = asyncio.create_task(
            self._mirror_follow_up(
                parent_turn_id=parent_turn_id,
                follow_up_turn_id=follow_up_turn_id,
                tenant_key=tenant_key,
                sender_open_id=sender_open_id,
                locale=locale,
                answer_locale=answer_locale,
                router=router,
            ),
            name=f"feishu_mirror:{follow_up_turn_id}",
        )
        self._mirror_tasks.add(task)
        task.add_done_callback(self._mirror_tasks.discard)

    async def _mirror_follow_up(
        self,
        *,
        parent_turn_id: str,
        follow_up_turn_id: str,
        tenant_key: str,
        sender_open_id: str,
        locale: str,
        answer_locale: str,
        router: Router | None = None,
    ) -> None:
        """Mirror the continuation Turn that runs messages buffered during ``parent_turn_id``."""
        # Hold the bus before any Feishu call: its ring replays from the start even if the
        # continuation finishes and leaves the registry while the cards are being sent.
        bus = await get_event_registry().get_or_create(follow_up_turn_id, producer=False)
        parent = await self.store.get_turn_link(parent_turn_id)
        if parent is None:
            logger.warning("feishu.follow_up_parent_link_missing parent=%s turn=%s", parent_turn_id, follow_up_turn_id)
            return
        meta = dict(parent.meta)
        meta.pop("card_entity_id", None)
        meta.pop("result_title", None)
        meta.pop("result_files", None)
        source_message_id = str(meta.pop("steer_source_message_id", None) or parent.source_message_id)
        await self.store.upsert_turn_link(
            turn_id=follow_up_turn_id,
            session_id=parent.session_id,
            tenant_key=tenant_key,
            chat_id=parent.chat_id,
            sender_open_id=sender_open_id,
            source_message_id=source_message_id,
            meta=meta,
        )
        card_resp = await self._reply_card(
            source_message_id,
            renderer.processing_card(locale=locale),
            uuid=f"feishu_card_{follow_up_turn_id}",
            tenant_key=tenant_key,
        )
        card_message_id = _response_message_id(card_resp)
        if card_message_id:
            await self.store.set_card_message_id(turn_id=follow_up_turn_id, card_message_id=card_message_id)
        await self._mirror_turn_events(
            turn_id=follow_up_turn_id,
            tenant_key=tenant_key,
            card_message_id=card_message_id,
            source_message_id=source_message_id,
            sender_open_id=sender_open_id,
            locale=locale,
            answer_locale=answer_locale,
            router=router,
            bus=bus,
            release_unstarted=True,
        )

    async def _release_unstarted_turn(self, turn_id: str, bus: Any, progress: dict[str, Any]) -> None:
        """End the mirror of a continuation that settled without emitting, such as one stopped for credits."""
        session_store = getattr(getattr(self.app.state, "orchestrator", None), "session_store", None)
        while session_store is not None and not progress["events"]:
            await asyncio.sleep(_UNSTARTED_TURN_CHECK_S)
            if progress["events"]:
                return
            try:
                turn = await session_store.get_turn(turn_id)
            except Exception as exc:  # noqa: BLE001 - Check again on the next interval.
                logger.warning("feishu.unstarted_turn_check_failed turn=%s err=%s", turn_id, type(exc).__name__)
                continue
            # Events may have arrived while the Turn was read; then the live mirror owns the outcome.
            if not progress["events"] and turn is not None and str(turn.status) in _SETTLED_TURN_STATUSES:
                progress["settled"] = turn
                await get_event_registry().close(turn_id, expected=bus)
                return

    async def _report_turn_without_events(
        self,
        turn: Any,
        *,
        card_message_id: str | None,
        source_message_id: str,
        tenant_key: str,
        sender_open_id: str,
        locale: str | None,
        answer_locale: str | None,
        router: Router | None,
    ) -> None:
        """Answer from the persisted Turn when its live events never reached this mirror."""
        link = await self.store.get_turn_link(str(turn.id))
        if self.team_id:
            if link is None or not await self._mirror_binding_current(tenant_key, sender_open_id, link.meta.get("binding_version")):
                return
        answer = str(getattr(turn, "final_answer", "") or "")
        if str(turn.status) == "completed":
            title = await self._result_title(link, answer, answer_locale or locale or "en-US", router)
            if (
                self.team_id
                and link is not None
                and not await self._mirror_binding_current(tenant_key, sender_open_id, link.meta.get("binding_version"))
            ):
                return
            state = renderer.FeishuTurnCardState()
            final = await self._stored_final_payload(str(turn.id), getattr(turn, "execution_generation", 1))
            renderer.apply_event_to_state(state, "lead.final.payload", final)
            if state.report_changed:
                answer = with_report_pointer(answer, answer_locale)
            result_url = self._result_applink(str(turn.id), has_report=state.report_changed) if link is not None else None
            answer_message_id = await self._deliver_completed_answer(
                source_message_id,
                renderer.answer_card(
                    answer,
                    title=title,
                    artifacts=state.inline_artifacts,
                    locale=locale,
                    answer_locale=answer_locale,
                    result_url=result_url,
                    has_report=state.report_changed,
                ),
                turn_id=str(turn.id),
                tenant_key=tenant_key,
                card_message_id=card_message_id,
                entity_id=link.meta.get("card_entity_id") if link is not None else None,
                entity_sequence=1,
                plain_answer=answer if not (state.report_changed or state.inline_artifacts) else "",
                locale=locale,
                result_url=result_url,
            )
            if answer_message_id and link is not None:
                await self.store.set_answer_message_id(turn_id=link.turn_id, answer_message_id=answer_message_id)
            if link is not None:
                await attachments.deliver_result_files(self, link, state.inline_artifacts, locale=locale or "en-US")
            await self.store.mark_message_status(message_id=source_message_id, status="done")
            return
        card = renderer.error_card(
            title=im_interface_message("status_failed", locale),
            body=im_error_message(str(getattr(turn, "error_kind", "") or "lead_internal_error"), locale),
        )
        if card_message_id:
            await self._patch_card(card_message_id, card, tenant_key=tenant_key)
        else:
            await self._reply_card(source_message_id, card, tenant_key=tenant_key)
        await self.store.mark_message_status(message_id=source_message_id, status="failed")

    async def _deliver_completed_answer(
        self,
        source_message_id: str,
        card: dict[str, Any],
        *,
        turn_id: str,
        tenant_key: str,
        card_message_id: str | None,
        entity_id: str | None,
        entity_sequence: int,
        plain_answer: str,
        locale: str | None,
        result_url: str | None,
    ) -> str | None:
        text = resolve_markers(renderer.answer_text(plain_answer), locale=resolve_presentation_locale(locale))
        first_message_id = None
        if text and (len(text) > renderer.MAX_CARD_MARKDOWN_CHARS or renderer.card_request_bytes(card) > renderer.MAX_CARD_BODY_BYTES):
            # The card's Markdown limit also keeps escaped text replies well within the message limit.
            limit = renderer.MAX_CARD_MARKDOWN_CHARS
            for start in range(0, len(text), limit):
                resp = await self.client.reply_message(
                    message_id=source_message_id,
                    msg_type="text",
                    content={"text": text[start : start + limit]},
                    tenant_key=tenant_key,
                    uuid=f"feishu_text_{turn_id}_{start}",
                )
                first_message_id = first_message_id or _response_message_id(resp)
            if not first_message_id:
                return None
            card = renderer.answer_card("", locale=locale, result_url=result_url)
        if card_message_id:
            if entity_id:
                try:
                    await self.client.replace_card_entity(entity_id, renderer.card_entity(card), entity_sequence, tenant_key=tenant_key)
                    return first_message_id or card_message_id
                except Exception:
                    logger.info("feishu.card_entity_final_update_failed")
            elif await self._patch_card(card_message_id, card, tenant_key=tenant_key):
                return first_message_id or card_message_id
        if first_message_id and not result_url:
            return first_message_id
        resp = await self._reply_card(source_message_id, card, uuid=f"feishu_answer_{turn_id}", tenant_key=tenant_key)
        return first_message_id or _response_message_id(resp)

    async def _result_title(self, link: FeishuTurnLink | None, answer: str, answer_locale: str, router: Router | None) -> str:
        if link is None:
            return ""
        saved = link.meta.get("result_title")
        if isinstance(saved, str):
            return saved
        if router is None or not (answer := resolve_markers(answer, locale=answer_locale).strip()):
            return ""
        title = ""
        try:
            with anyio.fail_after(4):
                title = await generate_result_title(router, answer=answer, answer_locale=answer_locale, turn_id=link.turn_id, channel="feishu")
        except Exception as exc:
            logger.info("feishu.result_title_unavailable turn=%s error_type=%s", link.turn_id, type(exc).__name__)
        try:
            return await self.store.remember_result_title(turn_id=link.turn_id, title=title)
        except Exception as exc:
            logger.info("feishu.result_title_store_failed turn=%s error_type=%s", link.turn_id, type(exc).__name__)
            return ""

    async def _stored_final_payload(self, turn_id: str, generation: int) -> dict[str, Any]:
        """Read the final payload for the execution that settled."""
        store = getattr(self.app.state, "turn_log_store", None)
        if store is None:
            return {}
        try:
            rows = await store.list_events(turn_id, event_types=("lead.final.payload", "turn.resumed"))
        except Exception:
            logger.warning("feishu.final_payload_lookup_failed turn=%s", turn_id, exc_info=True)
            return {}
        active, final = 1, {}
        for row in rows:
            payload = getattr(row, "payload", None)
            if not isinstance(payload, dict):
                continue
            tagged = payload.get("generation", payload.get("execution_generation"))
            if row.event_type == "turn.resumed":
                active, final = tagged, {}
            elif (active if tagged is None else tagged) == generation:
                final = payload
        return final

    def _result_applink(self, turn_id: str, *, has_report: bool) -> str | None:
        result_base = getattr(self.app_config_resolver, "public_base", None) if self.team_id else None
        if not result_base or not result_base.startswith("https://"):
            return None
        target = public_app_url_for_base(result_base, f"{RESULT_OPEN}?{urlencode({'turn': turn_id, 'report': int(has_report)})}")
        return f"https://applink.feishu.cn/client/web_url/open?{urlencode({'mode': 'window', 'url': target}, quote_via=quote)}"

    async def _conversation_web_url(self, session_id: str, *, result_id: str | None = None, team_id: str | None = None) -> str | None:
        base = getattr(self.app_config_resolver, "public_base", None)
        entries = getattr(self.app.state, "public_entry_store", None)
        team_id = team_id or self.team_id
        if not base and team_id and entries is not None:
            try:
                entry = await entries.default_for_team(team_id)
                base = entry.base_url if entry else None
            except Exception:
                logger.info("feishu.prompt_public_entry_unavailable")
        path = session_path(session_id)
        if result_id:
            path += f"?result={quote(result_id, safe='')}&mode=preview"
        return public_app_url_for_base(base, path) if base else None

    async def _mirror_binding_current(self, tenant_key: str, sender_open_id: str, binding_version: str | None) -> bool:
        binding = await self.store.get_binding(tenant_key=tenant_key, open_id=sender_open_id)
        return bool(
            binding
            and binding.created_at == binding_version
            and await self.app.state.user_store.user_has_active_team_membership(binding.bowhead_user_id, self.team_id)
        )

    async def _clarification_prompt(self, payload, *, turn_id, link, tenant_key, sender_open_id, locale, web_url):
        from bowhead_gateway.turn_service import TerminalProtocolSurfaceUnavailable, require_terminal_surface_capability

        request_id = payload.get("clarification_id") or payload.get("request_id")
        store = getattr(self.app.state, "clarification_store", None)
        card = await store.get(request_id) if store is not None and isinstance(request_id, str) else None
        prompt: dict[str, Any] = {"request_id": request_id, "turn_id": turn_id}
        binding = await self.store.get_binding(tenant_key=tenant_key, open_id=sender_open_id) if card is not None else None
        if (
            binding
            and card.user_id == binding.bowhead_user_id
            and card.turn_id == turn_id
            and (not link or not card.session_id or card.session_id == link.session_id)
        ):
            if card.status != "pending":
                return None
            candidates, question = _feishu_single_choices(card)
            questions = payload.get("questions")
            if isinstance(questions, list) and (
                len(questions) > 1 or (questions and isinstance(questions[0], dict) and questions[0].get("type") != "single_select")
            ):
                candidates = []
            if candidates:
                try:
                    await require_terminal_surface_capability(self.app, card, user_id=card.user_id, surface="feishu")
                except TerminalProtocolSurfaceUnavailable:
                    pass
                else:
                    prompt["candidates"] = candidates
                    prompt["allow_custom_answer"] = card.kind != "tool_context_select"
            if not question and isinstance(questions, list) and len(questions) == 1 and isinstance(questions[0], dict):
                question = questions[0].get("question")
            if not isinstance(question, str) or not question.strip():
                question = payload.get("fallback_text") or im_clarification_heading(payload, locale)
            if isinstance(question, str):
                prompt["question"] = question.strip()
        return renderer.clarification_card(prompt, allowed_open_id=sender_open_id, locale=locale, native_selector=bool(self.team_id), web_url=web_url)

    async def _mirror_turn_events(
        self,
        *,
        turn_id: str,
        tenant_key: str,
        card_message_id: str | None,
        source_message_id: str,
        sender_open_id: str,
        locale: str | None = None,
        answer_locale: str | None = None,
        router: Router | None = None,
        bus: Any = None,
        release_unstarted: bool = False,
    ) -> None:
        # Turn cards use the turn's language snapshot; mirrors started without one fall back
        # to the shared resolver without a message. The answer card's title and empty-answer
        # fallback follow the answer language; everything else follows the interface language.
        if not locale:
            locale = await self._presentation_locale(tenant_key=tenant_key, open_id=sender_open_id)
        answer_locale = answer_locale or locale
        state = renderer.FeishuTurnCardState(locale=locale)
        # Accumulate the canvas section tree + citations the old renderer
        # drops, so the answer card can carry the trust line + sources (§4.1/§4.3).
        neutral = NeutralTurnState(turn_id=turn_id)
        if bus is None:
            bus = await get_event_registry().get_or_create(turn_id, producer=False)
        progress: dict[str, Any] = {"events": 0}
        watchdog = (
            asyncio.create_task(self._release_unstarted_turn(turn_id, bus, progress), name=f"feishu_unstarted_watch:{turn_id}")
            if release_unstarted
            else None
        )
        try:
            await self._mirror_bus_events(
                bus,
                progress,
                turn_id=turn_id,
                tenant_key=tenant_key,
                card_message_id=card_message_id,
                source_message_id=source_message_id,
                sender_open_id=sender_open_id,
                locale=locale,
                answer_locale=answer_locale,
                router=router,
                state=state,
                neutral=neutral,
            )
        finally:
            if watchdog is not None:
                watchdog.cancel()
        settled = progress.get("settled")
        if settled is not None and progress["events"] == 0:
            await self._report_turn_without_events(
                settled,
                card_message_id=card_message_id,
                source_message_id=source_message_id,
                tenant_key=tenant_key,
                sender_open_id=sender_open_id,
                locale=locale,
                answer_locale=answer_locale,
                router=router,
            )

    async def _mirror_bus_events(
        self,
        bus: Any,
        progress: dict[str, Any],
        *,
        turn_id: str,
        tenant_key: str,
        card_message_id: str | None,
        source_message_id: str,
        sender_open_id: str,
        locale: str,
        answer_locale: str,
        router: Router | None,
        state: renderer.FeishuTurnCardState,
        neutral: NeutralTurnState,
    ) -> None:
        answer_message_id: str | None = None
        last_patch_at = 0.0
        pending_patch = False
        entity_sequence = 0
        stream_failed = False
        entity_id = None
        binding_version = None
        shown_prompts: set[str] = set()
        paused = False
        resumed = False
        follow_up_turn_ids: dict[str, None] = {}
        link = await self.store.get_turn_link(turn_id)
        if link is not None:
            entity_id = link.meta.get("card_entity_id")
            binding_version = link.meta.get("binding_version")
        async for event in bus.subscribe():
            if self.team_id and not await self._mirror_binding_current(tenant_key, sender_open_id, binding_version):
                return
            progress["events"] += 1
            payload = event.payload if isinstance(event.payload, dict) else {}
            apply_event(neutral, event)  # fold canvas.section_*/citation/etc. into the neutral state
            if event.event_type == "turn.follow_up":
                # Messages buffered during this Turn run as a continuation Turn; answer them in Feishu too.
                follow_up_turn_id = str(payload.get("follow_up_turn_id") or "")
                if follow_up_turn_id and follow_up_turn_id != turn_id:
                    follow_up_turn_ids[follow_up_turn_id] = None
                continue
            if event.event_type == "canvas.opened" or event.event_type in {
                "done",
                "error",
                "turn_failed",
                "turn_aborted",
            }:
                await refresh_report_lifecycle(neutral, getattr(self.app.state, "canvas_store", None))
            approval = event.event_type in {"approval.required", "approval_required"}
            # Resume mirrors start with a fresh local counter. Persisted event sequence numbers
            # keep CardKit updates increasing across mirrors, with room for updates within an event.
            entity_sequence = max(entity_sequence, 8 * getattr(event, "seq", -1))
            if event.event_type == "clarification_required" or approval:
                prompt_id = str(payload.get("approval_id") or payload.get("clarification_id") or payload.get("request_id") or turn_id)
                prompt_key = f"feishu_{'approval' if approval else 'clarify'}_{prompt_id}"
                if prompt_key in shown_prompts:
                    continue
                web_url = await self._conversation_web_url(link.session_id) if link else None
                card = (
                    renderer.approval_web_card(locale=locale, web_url=web_url)
                    if approval
                    else await self._clarification_prompt(
                        payload, turn_id=turn_id, link=link, tenant_key=tenant_key, sender_open_id=sender_open_id, locale=locale, web_url=web_url
                    )
                )
                if card is None:
                    continue
                if link and link.meta.get("chat_type") in {"group", "chat"}:
                    await self._scope_card_actions(card, tenant_key)
                    try:
                        await self.client.send_ephemeral_card(chat_id=link.chat_id, open_id=sender_open_id, card=card, tenant_key=tenant_key)
                    except Exception:
                        await self.client.send_message(
                            receive_id_type="open_id", receive_id=sender_open_id, msg_type="interactive", content=card, tenant_key=tenant_key
                        )
                else:
                    updated = False
                    if entity_id:
                        await self._scope_card_actions(card, tenant_key)
                        entity_sequence += 2
                        try:
                            await self.client.replace_card_entity(entity_id, renderer.card_entity(card), entity_sequence - 1, tenant_key=tenant_key)
                            updated = True
                        except Exception:
                            logger.info("feishu.prompt_entity_update_failed")
                    elif card_message_id:
                        updated = await self._patch_card(card_message_id, card, tenant_key=tenant_key)
                    if not updated:
                        await self._reply_card(source_message_id, card, uuid=prompt_key, tenant_key=tenant_key)
                shown_prompts.add(prompt_key)
                paused = True
                pending_patch = False
                continue
            changed = renderer.apply_event_to_state(state, event.event_type, payload)
            if event.event_type == "turn.resumed":
                paused = False
                resumed = True
                if card_message_id and not payload.get("skipped"):
                    label = None
                    request_id = payload.get("request_id")
                    store = getattr(self.app.state, "clarification_store", None)
                    if link is not None and link.meta.get("chat_type") == "p2p" and store is not None and isinstance(request_id, str):
                        try:
                            card = await store.get(request_id)
                            if card is not None and card.status == "resolved" and card.turn_id == turn_id:
                                candidates, _ = _feishu_single_choices(card)
                                label = next((choice["label"] for choice in candidates if choice["value"] == card.chosen_value), None)
                        except Exception:
                            logger.info("feishu.clarification_receipt_label_unavailable")
                    receipt = renderer.clarification_receipt_card(label=label, locale=locale)
                    if entity_id:
                        entity_sequence += 2
                        try:
                            await self.client.replace_card_entity(
                                entity_id, renderer.card_entity(receipt), entity_sequence - 1, tenant_key=tenant_key
                            )
                        except Exception:
                            logger.info("feishu.clarification_receipt_update_failed")
                    else:
                        await self._patch_card(card_message_id, receipt, tenant_key=tenant_key)
            if changed:
                pending_patch = True
            # Lead can commit the visual payload after the text. Render once at settlement.
            if event.event_type == "done" and (state.answer_received or state.inline_artifacts) and payload.get("status", "completed") == "completed":
                answer = state.final_answer
                answer = answer_text_for_card(neutral, answer, answer_locale=answer_locale)
                _link = await self.store.get_turn_link(turn_id)
                title = await self._result_title(_link, state.final_answer, answer_locale, router)
                if self.team_id and not await self._mirror_binding_current(tenant_key, sender_open_id, binding_version):
                    return
                _chat_type = str((getattr(_link, "meta", None) or {}).get("chat_type") or "")
                await refresh_kb_citation_labels(neutral, self.app, private_chat=_chat_type == "p2p")
                source_linkage_line, lifecycle_line, caveat, sources_heading, sources_lines = _neutral_trust_parts(
                    neutral,
                    locale=locale,
                )
                result_url = self._result_applink(turn_id, has_report=state.report_changed) if _link is not None else None
                answer_card = renderer.answer_card(
                    answer,
                    title=title,
                    artifacts=state.inline_artifacts,
                    locale=locale,
                    answer_locale=answer_locale,
                    trust_line=source_linkage_line,
                    lifecycle_line=lifecycle_line,
                    caveat=caveat,
                    sources_heading=sources_heading,
                    sources_lines=sources_lines,
                    result_url=result_url,
                    has_report=state.report_changed,
                )
                entity_sequence += 2
                plain_answer = ""
                if not (state.report_changed or state.inline_artifacts or neutral.canvas_id):
                    plain_answer = answer
                    if sources_lines:
                        plain_answer = "\n\n".join((answer, "\n".join([sources_heading or im_interface_message("sources", locale), *sources_lines])))
                answer_message_id = await self._deliver_completed_answer(
                    source_message_id,
                    answer_card,
                    turn_id=turn_id,
                    tenant_key=tenant_key,
                    card_message_id=card_message_id,
                    entity_id=entity_id,
                    entity_sequence=entity_sequence - 1,
                    plain_answer=plain_answer,
                    locale=locale,
                    result_url=result_url,
                )
                if answer_message_id:
                    await self.store.set_answer_message_id(turn_id=turn_id, answer_message_id=answer_message_id)
                if _link is not None:
                    await attachments.deliver_result_files(self, _link, state.inline_artifacts, locale=locale)
                if answer_message_id:
                    pending_patch = False
            # Keep the selection receipt visible while folding resumed progress.
            # Awaiting a CardKit replacement here for each progress interval can
            # queue the already-committed answer behind dozens of stale updates.
            if pending_patch and card_message_id and not paused and not resumed and not state.answer_received:
                terminal = event.event_type in {
                    "final_answer",
                    "step_list_card_finalized",
                    "turn_failed",
                    "turn_aborted",
                    "error",
                    "done",
                }
                now = asyncio.get_event_loop().time()
                if terminal or now - last_patch_at >= 1.0:
                    if entity_id and not stream_failed and not answer_message_id:
                        entity_sequence += 1
                        try:
                            await self.client.stream_card_text(
                                entity_id,
                                renderer.answer_progress(state),
                                entity_sequence,
                                tenant_key=tenant_key,
                            )
                        except Exception:
                            stream_failed = True
                            logger.info("feishu.card_stream_update_failed")
                    if entity_id and stream_failed and not answer_message_id:
                        entity_sequence += 2
                        try:
                            await self.client.replace_card_entity(
                                entity_id, renderer.card_entity(renderer.turn_status_card(state)), entity_sequence - 1, tenant_key=tenant_key
                            )
                        except Exception:
                            logger.info("feishu.card_progress_update_failed")
                    elif not entity_id and not answer_message_id:
                        await self._patch_card(card_message_id, renderer.turn_status_card(state), tenant_key=tenant_key)
                    last_patch_at = now
                    pending_patch = False
            if event.event_type in {"done", "error", "turn_failed", "turn_aborted"}:
                pause_done = paused and event.event_type == "done" and payload.get("status") in _PAUSED_TURN_STATUSES
                if card_message_id and pending_patch and not pause_done and not entity_id and not answer_message_id:
                    await self._patch_card(
                        card_message_id,
                        renderer.turn_status_card(state),
                        tenant_key=tenant_key,
                    )
                if entity_id and not answer_message_id and not pause_done:
                    entity_sequence += 2
                    terminal_card = renderer.turn_status_card(state)
                    try:
                        await self.client.replace_card_entity(
                            entity_id,
                            renderer.card_entity(terminal_card),
                            entity_sequence - 1,
                            tenant_key=tenant_key,
                        )
                    except Exception:
                        await self._reply_card(
                            source_message_id,
                            terminal_card,
                            uuid=f"feishu_terminal_{turn_id}",
                            tenant_key=tenant_key,
                        )
                await self.store.mark_message_status(
                    message_id=source_message_id,
                    status="done" if event.event_type == "done" else "failed",
                )
                break
        # A continuation can settle quickly. Send the parent card before its follow-up.
        for follow_up_turn_id in follow_up_turn_ids:
            self._start_follow_up_mirror(
                parent_turn_id=turn_id,
                follow_up_turn_id=follow_up_turn_id,
                tenant_key=tenant_key,
                sender_open_id=sender_open_id,
                locale=locale,
                answer_locale=answer_locale,
                router=router,
            )

    async def _bound_user_scope(self, *, tenant_key: str, open_id: str) -> tuple[str | None, str | None]:
        """(user_id, team_id) of the Bowhead account bound to this Feishu identity, if any."""
        user_id: str | None = None
        team_id: str | None = None
        try:
            binding = await self.store.get_binding(tenant_key=tenant_key, open_id=open_id)
            user_id = binding.bowhead_user_id if binding is not None else None
            user_store = getattr(self.app.state, "user_store", None)
            if user_id and user_store is not None:
                team_id = getattr(await user_store.get_user(user_id), "team_id", None)
        except Exception:  # noqa: BLE001 - The lookups only select the copy language.
            logger.warning("feishu.copy_locale_lookup_failed tenant=%s", tenant_key)
        return user_id, team_id

    async def _copy_locale(
        self,
        *,
        tenant_key: str,
        open_id: str,
        message_text: str = "",
        rendered_locale: object = None,
    ) -> str:
        """Locale for out-of-turn copy via the shared channel resolver; a card's snapshot wins."""
        user_id, team_id = await self._bound_user_scope(tenant_key=tenant_key, open_id=open_id)
        return await resolve_channel_copy_locale(
            self.app,
            user_id=user_id,
            team_id=team_id,
            message_text=message_text,
            rendered_locale=rendered_locale,
        )

    async def _user_copy_locale(self, user: Any, inbound: FeishuInboundMessage) -> str:
        """Out-of-turn copy locale for a known Bowhead user and an incoming message."""
        return await resolve_channel_copy_locale(
            self.app,
            user_id=getattr(user, "id", None),
            message_text=inbound.text,
            team_id=getattr(user, "team_id", None),
        )

    async def _presentation_locale(self, *, tenant_key: str, open_id: str) -> str:
        """Fallback locale for a mirror started without a turn snapshot.

        Uses the shared channel resolver without a message: the saved interface preference,
        then English. The account ``users.locale`` column is not read.
        """
        return await self._copy_locale(tenant_key=tenant_key, open_id=open_id)

    async def _handle_clarification_resolve(
        self,
        *,
        tenant_key: str,
        open_id: str,
        value: dict[str, Any],
        locale: object,
    ) -> dict[str, Any]:
        request_id = str(value.get("request_id") or "")
        if not request_id:
            return _toast(im_interface_message("clarification_missing", locale), level="warning")
        binding = await self.store.get_binding(tenant_key=tenant_key, open_id=open_id)
        if binding is None:
            return _toast(im_interface_message("binding_required", locale), level="warning")
        clarify = getattr(self.app.state, "clarification_store", None)
        pre = await clarify.get(request_id) if clarify is not None else None
        single_choice = value.get("single_choice") is True
        if (self.team_id or single_choice) and (
            pre is None or pre.user_id != binding.bowhead_user_id or (single_choice and pre.turn_id != value.get("turn_id"))
        ):
            return _toast(im_interface_message("clarification_missing", locale), level="warning")
        access_context = None
        if pre is not None:
            if self.team_id:
                try:
                    access_context = await build_access_context(
                        user_store=self.app.state.user_store,
                        access_store=getattr(self.app.state, "access_control_store", None),
                        user_id=binding.bowhead_user_id,
                        workspace_id=pre.workspace_id,
                        expected_team_id=self.team_id,
                        operation=SpaceOperation.EXECUTE,
                    )
                except AccessContextError as exc:
                    message = "service_unavailable" if exc.status_code >= 500 else "space_access_lost"
                    return _toast(im_interface_message(message, locale), level="warning")
            from bowhead_gateway.turn_service import (
                TerminalProtocolSurfaceUnavailable,
                is_session_deleted,
                require_terminal_surface_capability,
            )

            resume_context = pre.resume_context if isinstance(pre.resume_context, dict) else {}
            session_id = pre.session_id or resume_context.get("session_id")
            if (
                pre.user_id == binding.bowhead_user_id
                and isinstance(session_id, str)
                and await is_session_deleted(getattr(self.app.state, "orchestrator", None), session_id)
            ):
                return _toast(im_error_message("session_deleted", locale), level="warning")

            try:
                await require_terminal_surface_capability(
                    self.app,
                    pre,
                    user_id=binding.bowhead_user_id,
                    surface="feishu",
                )
            except TerminalProtocolSurfaceUnavailable:
                return _toast(im_interface_message("continue_web", locale), level="warning")

            # Same position as Web /resolve: block credit before consuming the answer; leave the card pending,
            # so clicking the same card after recharge resumes. Keep the same-criterion gate in `_resume_clarification_turn` as fallback.
            from bowhead_gateway.turn_service import (
                clarification_requires_legacy_resume_fence,
            )

            if clarification_requires_legacy_resume_fence(pre):
                from bowhead_gateway.credit_admission import check_credit_admission

                credit_store = getattr(self.app.state, "user_store", None)
                credit_team_id = access_context.team_id if access_context is not None else resume_context.get("team_id")
                if not credit_team_id and credit_store is not None:
                    credit_user = await credit_store.get_user(binding.bowhead_user_id)
                    credit_team_id = getattr(credit_user, "team_id", None)
                credit_denial = await check_credit_admission(
                    credit_store,
                    team_id=credit_team_id,
                    user_id=binding.bowhead_user_id,
                    workspace_id=pre.workspace_id,
                    metrics_log=getattr(self.app.state, "metrics_log", None),
                    turn_id=pre.turn_id,
                )
                if credit_denial is not None:
                    return _toast(im_error_message(credit_denial, locale), level="warning")
        result = await self._resolve_clarification(
            request_id=request_id,
            user_id=binding.bowhead_user_id,
            chosen_value=value.get("chosen_value"),
            chosen_values=value.get("chosen_values"),
            single_choice=single_choice,
        )
        progress_message_id = None
        if result.get("action") == "turn_resume":
            error_code = await self._resume_clarification_turn(
                request_id,
                team_router=result.get("_team_router"),
                access_context=access_context,
            )
            if error_code is not None:
                message = im_error_message(error_code, locale)
                return _toast(im_interface_message("choice_resume_failed", locale, message=message), level="warning")
            if self.team_id and (link := await self.store.get_turn_link(result["turn_id"])):
                progress_message_id = link.card_message_id
        reply = _toast(im_interface_message("choice_submitted", locale), level="success")
        if progress_message_id:
            reply["progress_message_id"] = progress_message_id
        return reply

    async def _resolve_clarification(
        self,
        *,
        request_id: str,
        user_id: str,
        chosen_value: Any = None,
        chosen_values: Any = None,
        single_choice: bool = False,
    ) -> dict[str, Any]:
        clarify = getattr(self.app.state, "clarification_store", None)
        if clarify is None:
            raise RuntimeError("clarification_store not configured")
        pre = await clarify.get(request_id)
        if not pre:
            raise ValueError("clarification not found")
        if pre.user_id != user_id:
            raise PermissionError("clarification belongs to another user")
        if pre.status not in {"pending", "resolved"}:
            raise ValueError("clarification_not_resolvable")
        from bowhead_gateway.turn_service import (
            clarification_requires_legacy_resume_fence,
            wait_for_legacy_turn_resume_ready,
        )

        resume_context = pre.resume_context if isinstance(pre.resume_context, dict) else None
        is_resume = clarification_requires_legacy_resume_fence(pre)
        resume_team_router = None
        if is_resume:
            # Fail closed before ClarificationStore.resolve consumes the card.
            # The exact router is then passed through to the worker so a config
            # failure cannot surface only after the callback says success.
            resume_team_router = await self._resolve_team_router(
                resume_context.get("team_id") or self.team_id,
                entrypoint="clarification",
            )
            if pre.status == "pending":
                orchestrator = getattr(self.app.state, "orchestrator", None)
                session_store = getattr(orchestrator, "session_store", None)
                if not await wait_for_legacy_turn_resume_ready(
                    session_store,
                    pre.turn_id,
                    timeout_seconds=0.0,
                ):
                    raise RuntimeError("clarification_resume_not_ready")
        values: list[str] = []
        if isinstance(chosen_values, list):
            values = [str(v) for v in chosen_values if v]
        elif chosen_value:
            values = [str(chosen_value)]
        if not values:
            raise ValueError("empty clarification choice")
        primary = values[0]
        answers = None
        if single_choice:
            from bowhead_gateway.routes.clarifications import ClarificationAnswerDTO

            candidates, question = _feishu_single_choices(pre)
            matches = [i for i, item in enumerate(candidates) if item["value"] == primary]
            if len(values) != 1 or len(matches) != 1:
                raise ValueError("Invalid clarification choice")
            if question:
                answers = [ClarificationAnswerDTO(question=question, source="candidate", option_index=matches[0], answer=primary).model_dump()]
        if pre.kind == "tool_context_select" and primary != "__bowhead_clarification_skip__":
            if len(values) != 1:
                raise ValueError("clarification_context_selection_invalid")
            candidate = next((item for item in pre.candidates if primary in (item.value, item.label)), None)
            if candidate is None:
                raise ValueError("clarification_context_selection_invalid")
            primary = values[0] = candidate.value
            if pre.status == "pending" and (not pre.tool or pre.tool == "datarc"):
                from bowhead_gateway.datarc_switch import prepare_picker_selection

                try:
                    await prepare_picker_selection(self.app, pre, user_id=pre.user_id, identifier=primary, name=candidate.label)
                except ValueError as exc:
                    raise ValueError("clarification_context_selection_unavailable") from exc
        resolution_owner = f"feishu_{uuid4().hex}"
        req, transitioned = await clarify.resolve_once(
            request_id,
            primary,
            chosen_values=values,
            answers=answers,
            resolution_channel="feishu",
            resolution_work={"chosen_values": values},
            resolution_owner=resolution_owner,
        )
        if req is None:
            raise ValueError("clarification not found")
        values = list(req.chosen_values or ([req.chosen_value] if req.chosen_value else []))
        primary = req.chosen_value or (values[0] if values else "")
        if not transitioned:
            claim_work = getattr(clarify, "claim_resolution_work", None)
            if callable(claim_work):
                transitioned = (
                    await claim_work(
                        request_id=request_id,
                        channel="feishu",
                        resolution_owner=resolution_owner,
                    )
                    is not None
                )
        event_payload = {
            "request_id": request_id,
            "chosen_value": primary,
            "chosen_values": values,
            "kind": req.kind,
            "workspace_id": req.workspace_id,
        }
        if saved_answers := getattr(req, "answers", None):
            event_payload["answers"] = saved_answers
        if transitioned:
            event_payload = await clarify.record_resolution_outcome(
                request_id=request_id,
                turn_id=req.turn_id,
                payload=event_payload,
                resolution_owner=resolution_owner,
            )
        else:
            for _ in range(100):
                stored_outcome = await clarify.get_resolution_outcome(request_id)
                if stored_outcome is not None:
                    event_payload = stored_outcome
                    break
                await asyncio.sleep(0.02)
            else:
                raise RuntimeError("clarification_resolution_pending")
        # dingsiyan #11: same boundary as Web resolve_one; post-pause emits must be out-of-band
        # (closed-bus fallback + seq seeding), or persisted payload seq collides and Web replay deduplication drops events.
        # Batch A resume receipt: persist-before-delivery failure must propagate; card cannot return success
        # before a durable resolved event / resume handoff is established.
        try:
            from bowhead_gateway.turn_service import (
                emit_clarification_resolution_once,
            )

            await emit_clarification_resolution_once(
                self.app.state,
                turn_id=req.turn_id,
                request_id=request_id,
                payload=event_payload,
            )
        except Exception as e:
            logger.warning(
                "feishu.clarify_resolved_emit_failed req=%s err=%s",
                request_id,
                e,
            )
            raise
        action = "noop"
        if clarification_requires_legacy_resume_fence(req):
            action = "turn_resume"
        return {
            "action": action,
            "turn_id": req.turn_id,
            "_team_router": resume_team_router,
        }

    async def _resume_clarification_turn(
        self,
        request_id: str,
        *,
        team_router: Any = None,
        access_context: AccessContext | None = None,
    ) -> str | None:
        clarify = getattr(self.app.state, "clarification_store", None)
        orchestrator: Orchestrator | None = getattr(self.app.state, "orchestrator", None)
        if clarify is None or orchestrator is None:
            raise RuntimeError("clarification resume dependencies not configured")
        req = await clarify.get(request_id)
        if req is None or req.status != "resolved":
            return None
        from bowhead_gateway.datarc_context import clarification_runtime_context, resolve_datarc_recovery_context

        rc = clarification_runtime_context(req, db_path=getattr(clarify, "db_path", None))
        if not rc:
            return None
        team_id = rc.get("team_id") or ""
        if access_context is not None:
            if team_id and team_id != access_context.team_id:
                return "terminal_protocol_surface_unavailable"
            team_id = access_context.team_id
        source_evidence = rc.get("datarc_selection")
        pinned_project = rc.get("active_datarc_project") or rc.get("datarc_workspace_id")
        recovered_context = None
        recovered_member = ""
        if source_evidence is not None:
            recovered_context, recovered_member = await resolve_datarc_recovery_context(
                self.app,
                team_id=team_id,
                user_id=req.user_id,
                workspace_id=req.workspace_id,
                session_id=req.session_id,
                evidence=source_evidence,
                selected_project=req.chosen_value
                if req.kind == "tool_context_select" and req.chosen_value != "__bowhead_clarification_skip__"
                else None,
            )
        elif pinned_project:
            # Legacy cards can resume only with a freshly verified identity in their original workspace.
            user_store = self.app.state.user_store
            user = await user_store.get_user(req.user_id)
            if (
                not isinstance(pinned_project, str)
                or pinned_project.startswith("ws_")
                or not team_id
                or not user
                or not user.email_verified
                or not user.email
                or await user_store.get_workspace_team_id(req.workspace_id) != team_id
            ):
                return "terminal_protocol_surface_unavailable"
            recovered_context = await resolve_datarc_turn_context(
                self.app, team_id=team_id, workspace_id=req.workspace_id, pinned_project=pinned_project
            )
            if recovered_context.connection_binding is None:
                return "terminal_protocol_surface_unavailable"
            try:
                recovered_member = await self.app.state.member_resolver.resolve(
                    user.email, pinned_project, datarc=recovered_context.datarc_client, refresh=True
                )
            except MemberNotFoundError:
                return "terminal_protocol_surface_unavailable"
            except Exception as exc:
                logger.warning("feishu.clarification_datarc_reauthorization_failed request_id=%s error_type=%s", request_id, type(exc).__name__)
                return "clarification_resume_preflight_unavailable"
        datarc = recovered_context or await resolve_datarc_turn_context(self.app, team_id=team_id, workspace_id=req.workspace_id)
        from bowhead_gateway.turn_service import build_resume_turn_request

        if team_id and team_router is None:
            team_router = await self._resolve_team_router(
                team_id,
                entrypoint="clarification",
            )

        turn_req = build_resume_turn_request(
            req,
            source_db_path=getattr(clarify, "db_path", None),
            datarc_binding=datarc.connection_binding,
            datarc_client=datarc.datarc_client,
            datarc_unavailable=datarc.datarc_unavailable,
            vector_client=datarc.vector_client,
            team_router=team_router,
        )
        if turn_req is None:
            return None
        original_request = rc.get("user_text")
        if (
            not turn_req.resume_clarification_id
            and not turn_req.reference_clarification_id
            and req.kind in {"ambiguous_turn", "options"}
            and not req.token
            and isinstance(original_request, str)
            and original_request.strip()
        ):
            from bowhead_core.ordinary_lead_continuation import restart_answer_context

            from bowhead_gateway.routes.clarifications import _is_skip_value, _render_legacy_values_for_resume

            values = list(req.chosen_values or ([req.chosen_value] if req.chosen_value else []))
            if values and not _is_skip_value(req.chosen_value):
                turn_req.text = original_request
                turn_req.resume_answer_context = restart_answer_context(
                    req.request_id,
                    req.answers or [],
                    legacy_selected_values=[] if req.answers else _render_legacy_values_for_resume(values),
                )
        if access_context is not None:
            if (turn_req.user_id, turn_req.workspace_id) != (access_context.user_id, access_context.workspace_id):
                return "terminal_protocol_surface_unavailable"
            turn_req.team_id = team_id
            turn_req.access_context = access_context_to_dict(access_context)
        turn_req.member_uid = recovered_member
        if recovered_context is not None:
            from bowhead_core.datarc_switch_continuation import DatarcSwitchResolution

            turn_req.active_datarc_project = recovered_context.active_datarc_project
            turn_req.active_datarc_workspace_name = recovered_context.active_datarc_workspace_name
            turn_req.accessible_datarc_workspaces = recovered_context.accessible_datarc_workspaces
            turn_req.datarc_source_evidence = recovered_datarc_source(
                recovered_context,
                req.user_id,
                team_id,
                recovered_member,
            )
            if req.kind == "tool_context_select" and source_evidence is not None:
                from bowhead_core.datarc_helper_switch_continuation import DatarcHelperSwitchResolution

                outcome = await clarify.get_resolution_outcome(req.request_id)
                persistence = (outcome or {}).get("tool_context_persistence")
                turn_req.datarc_switch_resolution = DatarcSwitchResolution.from_card(
                    req, source=turn_req.datarc_source_evidence, persistence=persistence
                )
                turn_req.datarc_helper_switch_resolution = DatarcHelperSwitchResolution.from_card(
                    req, source=turn_req.datarc_source_evidence, persistence=persistence
                )
        # Resume via the channel-neutral TurnService shared with the web clarifications route.
        # The bus generation guard (close → get_or_create) lives inside
        # spawn_resume_turn; idempotency is checked first so a duplicate resume doesn't re-close
        # the live resume's bus.
        from bowhead_gateway.turn_service import (
            is_session_deleted,
            resume_already_in_flight,
            spawn_resume_turn,
        )

        if await is_session_deleted(orchestrator, turn_req.session_id):
            return "session_deleted"
        if resume_already_in_flight(turn_req.turn_id):
            return None

        # Resume is new model work, using new-message credit admission; render returned codes through im_error_message.
        from bowhead_gateway.credit_admission import check_credit_admission

        credit_denial = await check_credit_admission(
            getattr(self.app.state, "user_store", None),
            team_id=team_id or None,
            user_id=turn_req.user_id,
            workspace_id=turn_req.workspace_id,
            metrics_log=getattr(self.app.state, "metrics_log", None),
            turn_id=turn_req.turn_id,
        )
        if credit_denial is not None:
            return credit_denial

        # Restart the card mirror once the fresh bus exists (on_bus_ready), so it subscribes
        # before the resume worker emits.
        # dingsiyan #11: Feishu resume previously omitted initial_seq seeding (considering only that card mirroring
        # itself does not deduplicate by seq), but persisted payload seq restarted at 0 and collided with earlier turn rows.
        # Later **Web** F5/reconnect replay in the same session would incorrectly drop resume events through FE seq
        # deduplication (cross-channel boundary). Seed consistently through turn_seq_seed.
        from bowhead_gateway.turn_service import turn_seq_seed

        _resume_initial_seq = await turn_seq_seed(
            getattr(self.app.state, "turn_log_store", None),
            turn_req.turn_id,
        )
        link = await self.store.get_turn_link(turn_req.turn_id)

        def _restart_mirror() -> None:
            if link is not None:
                self._start_mirror(
                    turn_id=turn_req.turn_id,
                    tenant_key=link.tenant_key,
                    card_message_id=link.card_message_id,
                    source_message_id=link.source_message_id,
                    sender_open_id=link.sender_open_id,
                    locale=getattr(turn_req.language_context, "ui_language", None),
                    answer_locale=getattr(turn_req.language_context, "output_language", None),
                    router=turn_req.team_router,
                )

        user_store = getattr(self.app.state, "user_store", None)
        spawned = await spawn_resume_turn(
            orchestrator,
            turn_req,
            user_store=user_store if team_id else None,
            team_id=team_id or None,
            entitlements=getattr(self.app.state, "entitlements", None),
            on_bus_ready=_restart_mirror,
            initial_seq=_resume_initial_seq,
            # turn.resumed placeholder (Web FE tombstone + silent-window fill; mirror fold tolerates unknown events).
            resume_notice={
                "request_id": request_id,
                "chosen_values": list(req.chosen_values or ([req.chosen_value] if req.chosen_value else [])),
                **({"answers": req.answers} if getattr(req, "answers", None) else {}),
                "skipped": False,
            },
        )
        logger.info(
            "feishu.clarification_resume_spawned turn=%s execution_generation=%d",
            turn_req.turn_id,
            spawned.execution_generation,
        )
        return None

    async def _handle_retry_skip(self, *, value: dict[str, Any], action_name: str, locale: object) -> dict[str, Any]:
        turn_id = str(value.get("turn_id") or "")
        step_id = str(value.get("step_id") or "")
        if not (turn_id and step_id):
            return _toast(im_interface_message("step_missing", locale), level="warning")
        store = getattr(self.app.state, "turn_log_store", None)
        if store is None:
            return _toast(im_interface_message("step_service_unavailable", locale), level="warning")
        from starlette.requests import Request as StarletteRequest

        scope = {"type": "http", "app": self.app, "headers": [], "method": "POST", "path": "/"}
        req = StarletteRequest(scope)
        try:
            if action_name == "retry_step":
                from bowhead_gateway.routes.turns import (
                    StepRetryRequest,
                    retry_step,
                )

                await retry_step(
                    turn_id,
                    step_id,
                    req,
                    StepRetryRequest(reason="feishu_card"),
                    store,
                )
            else:
                from bowhead_gateway.routes.turns import StepSkipRequest, skip_step

                await skip_step(
                    turn_id,
                    step_id,
                    req,
                    StepSkipRequest(reason="feishu_card"),
                    store,
                )
        except Exception as exc:
            logger.warning("feishu.retry_skip_failed action=%s err=%s", action_name, exc)
            return _toast(im_interface_message("step_ack_failed", locale), level="warning")
        return _toast(im_interface_message("step_ack", locale), level="success")

    async def _send_onboarding(
        self,
        inbound: FeishuInboundMessage,
        *,
        title: str,
        body: str,
    ) -> None:
        await self._send_user_scoped_card(
            inbound,
            renderer.onboarding_card(title=title, body=body),
        )

    async def _send_im_error_card(
        self,
        inbound: FeishuInboundMessage,
        *,
        code: str,
        locale: object,
    ) -> None:
        from bowhead_gateway.im.error_messages import im_error_labels, im_error_message

        labels = im_error_labels(locale)
        await self._send_user_scoped_card(
            inbound,
            renderer.error_card(
                title=labels["error_title"],
                body=im_error_message(code, locale),
            ),
        )

    async def _scope_card_actions(self, card: dict[str, Any], tenant_key: str | None) -> None:
        if self.team_id is None or not tenant_key:
            return
        for element in card.get("elements", []):
            for action in element.get("actions", []):
                value = action.get("value", {})
                open_id = value.get("allowed_open_id")
                if open_id:
                    binding = await self.store.get_binding(tenant_key=tenant_key, open_id=open_id)
                    if binding is not None:
                        value["binding_version"] = binding.created_at

    async def _send_user_scoped_card(
        self,
        inbound: FeishuInboundMessage,
        card: dict[str, Any],
    ) -> None:
        await self._scope_card_actions(card, inbound.tenant_key)
        try:
            if inbound.chat_type in {"group", "chat"}:
                await self.client.send_ephemeral_card(
                    chat_id=inbound.chat_id,
                    open_id=inbound.sender_open_id,
                    card=card,
                    tenant_key=inbound.tenant_key,
                )
                return
        except Exception as exc:
            if self.team_id:
                await self.client.send_message(
                    receive_id_type="open_id",
                    receive_id=inbound.sender_open_id,
                    msg_type="interactive",
                    content=card,
                    tenant_key=inbound.tenant_key,
                )
                return
            logger.info("feishu.ephemeral_card_failed fallback_reply err=%s", exc)
        await self._reply_card(inbound.message_id, card, tenant_key=inbound.tenant_key)

    async def _reply_card(
        self,
        message_id: str,
        card: dict[str, Any],
        *,
        uuid: str | None = None,
        tenant_key: str | None = None,
    ) -> dict[str, Any]:
        await self._scope_card_actions(card, tenant_key)
        try:
            return await self.client.reply_message(
                message_id=message_id,
                msg_type="interactive",
                content=card,
                tenant_key=tenant_key,
                uuid=uuid,
            )
        except FeishuAPIError:
            raise
        except Exception as exc:
            logger.warning("feishu.reply_card_failed msg=%s err=%s", message_id, exc)
            return {}

    async def _patch_card(
        self,
        message_id: str,
        card: dict[str, Any],
        *,
        tenant_key: str | None = None,
    ) -> bool:
        await self._scope_card_actions(card, tenant_key)
        try:
            await self.client.patch_card(message_id=message_id, card=card, tenant_key=tenant_key)
        except Exception as exc:
            logger.warning("feishu.patch_card_failed msg=%s err=%s", message_id, exc)
            return False
        return True

    async def lookup_directory_emails(
        self,
        open_id: str,
        *,
        tenant_key: str | None = None,
    ) -> tuple[str, ...]:
        try:
            return await self.client.get_user_emails(open_id=open_id, tenant_key=tenant_key)
        except Exception as exc:
            logger.info("feishu.email_lookup_failed error_type=%s", type(exc).__name__)
            return ()

    async def _binding_session_url(self, session_id: str, *, tenant_key: str) -> str:
        path = f"/me/integrations/feishu/bind/?session={quote(session_id, safe='')}"
        public_entry_store = getattr(self.app.state, "public_entry_store", None)
        if public_entry_store is None:
            return public_app_url(path)

        if self.team_id:
            connection = self.app_config_resolver
            base = getattr(connection, "public_base", None)
            if not base:
                entry = await public_entry_store.default_for_team(self.team_id)
                base = entry.base_url if entry is not None else None
            if not base:
                raise RuntimeError("Feishu Team has no configured browser entry")
            return public_app_url_for_base(base, path)

        stored_config = await self.store.get_app_config(tenant_key=tenant_key)
        if stored_config is None and tenant_key:
            stored_config = await self.store.get_app_config(tenant_key="")
        if stored_config is not None:
            entry = await public_entry_store.default_for_team(stored_config.team_id)
            if entry is None:
                raise RuntimeError("Feishu team has no active default public entry")
            return public_app_url_for_base(entry.base_url, path)

        defaults = [entry for entry in await public_entry_store.list_active() if entry.is_default]
        if len(defaults) != 1:
            raise RuntimeError("Feishu tenant cannot be mapped to one public entry")
        return public_app_url_for_base(defaults[0].base_url, path)

    async def _best_effort_reaction(
        self,
        message_id: str,
        *,
        tenant_key: str | None = None,
    ) -> None:
        try:
            await self.client.add_reaction(
                message_id=message_id,
                emoji_type="FISTBUMP",
                tenant_key=tenant_key,
            )
        except Exception as exc:
            logger.debug("feishu.reaction_failed msg=%s err=%s", message_id, exc)

    @staticmethod
    def _session_id(inbound: FeishuInboundMessage, *, user_id: str, workspace_id: str) -> str:
        # Team channel events include the connection and App ID in the tenant key.
        scope = (inbound.tenant_key, inbound.chat_id, inbound.sender_open_id, user_id, workspace_id)
        digest = hashlib.sha256(json.dumps(scope, separators=(",", ":"), ensure_ascii=False).encode("utf-8")).hexdigest()
        return _SESSION_ID_PREFIX + digest


def answer_text_for_card(neutral: NeutralTurnState, answer: str, *, answer_locale: str | None = None) -> str:
    """报告轮：卡片的来源列表来自报告自己的 sources 章（另一套编号），对话摘要里的 [cite:N]
    与之对不上 ⇒ 摘要去掉角标，出处以报告为准。对话轮原样（来源列表与角标同一套编号）。

    A report Turn's web answer no longer ends with the pointer sentence: the web shows a report card instead (chat
    running state R2.2). Feishu has no report card, so its answer keeps the localized pointer.
    """
    if not neutral.section_list():
        return answer
    from bowhead_core.citation_marks import CITE_MARKER_RE

    return with_report_pointer(CITE_MARKER_RE.sub("", answer), answer_locale)


def with_report_pointer(answer: str, answer_locale: str | None) -> str:
    """Append the localized "the full report is on the canvas" sentence once (IM channels have no report card)."""
    from bowhead_core.report_chrome_text import chrome_text, supported_chrome_langs

    if not answer.strip():
        return answer
    # Planning Mode answers and Turns from before the report card already end with the sentence, in any language.
    if any(chrome_text("canvas_pointer", lang) in answer for lang in supported_chrome_langs()):
        return answer
    return answer.rstrip() + "\n\n" + chrome_text("canvas_pointer", str(answer_locale or "en-US"))


def _neutral_trust_parts(
    neutral: NeutralTurnState,
    *,
    locale: object = None,
) -> tuple[str | None, str | None, str | None, str | None, list[str] | None]:
    """Extract the Feishu answer-card trust strings from the accumulated neutral state.

    Reuses the fully-tested ``render_blocks`` fold (trust computation + caveat aggregation + sources)
    and formats only the source-linkage/lifecycle/Caveat/Sources blocks for the Feishu card; section text blocks
    are ignored (the Feishu card keeps the chat answer + chart chip; the full report lives on canvas).
    Returns five empty slots for a chat turn (no sections / silent) so the card stays clean.
    """
    selected_locale = resolve_presentation_locale(locale)
    source_linkage_line: str | None = None
    lifecycle_line: str | None = None
    caveat: str | None = None
    sources_heading: str | None = None
    sources_lines: list[str] | None = None
    for block in render_blocks(neutral, locale=selected_locale):
        if isinstance(block, SourceLinkageLine):
            source_linkage_line = format_source_linkage(block.presentation, block.locale)
        elif isinstance(block, ReportLifecycleLine):
            lifecycle_line = format_report_lifecycle(block.effective_status, block.locale)
        elif isinstance(block, Caveat):
            caveat = format_figure_review_caveat(block.items, block.locale)
        elif isinstance(block, SourcesBlock):
            sources_heading, sources_lines = format_source_lines(block.entries, block.locale)
    return source_linkage_line, lifecycle_line, caveat, sources_heading, sources_lines


def _response_message_id(resp: dict[str, Any]) -> str | None:
    data = resp.get("message") if isinstance(resp.get("message"), dict) else resp
    value = data.get("message_id") if isinstance(data, dict) else None
    return str(value) if value else None


def _toast(content: str, *, level: str = "info") -> dict[str, Any]:
    return {"toast": {"type": level, "content": content}}


def _is_workspace_switch_command(text: str) -> bool:
    normalized = " ".join(text.strip().lower().split())
    return normalized in {
        "/space",
        "switch workspace",
        "切换 workspace",
        "切换workspace",
        "切换工作区",
        "选择 workspace",
        "选择workspace",
        "选择工作区",
    }


def _feishu_user_unavailable_reason(user: Any, locale: str) -> str | None:
    if getattr(user, "status", "active") != "active":
        return im_interface_message("account_unavailable", locale)
    if requires_verified_account_email() and not bool(getattr(user, "email_verified", False)):
        return im_interface_message("email_unverified", locale)
    return None


def _normalize_email(value: Any) -> str | None:
    if not value:
        return None
    email = str(value).strip().lower()
    return email or None


def _redact_identity(value: str) -> str:
    if not value:
        return ""
    if "@" in value:
        head, _, domain = value.partition("@")
        return f"{head[:2]}***@{domain}"
    return f"{value[:8]}..."
