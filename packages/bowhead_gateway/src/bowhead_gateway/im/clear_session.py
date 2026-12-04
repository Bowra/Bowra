"""Handle the IM clear command before any Turn is admitted."""

from __future__ import annotations

import hashlib
import logging
from collections.abc import Awaitable, Callable
from typing import Any, NotRequired, TypedDict

from bowhead_core.session_lifecycle import SessionLifecycleError
from bowhead_core.space_governance import SpaceOperation

from bowhead_gateway.access_context import AccessContextError, build_access_context
from bowhead_gateway.im.copy_locale import resolve_channel_copy_locale
from bowhead_gateway.im.error_messages import im_interface_message

logger = logging.getLogger(__name__)


class ClearTarget(TypedDict):
    workspace_id: str
    session_id: str | None
    result: NotRequired[str]


ClearCheckpoint = Callable[[ClearTarget], Awaitable[None]]


async def clear_im_session(  # noqa: PLR0911
    app: Any,
    *,
    user_id: str,
    team_id: str,
    workspace_id: str,
    space_name: str,
    message_id: str,
    locale: str,
    resolve_session: Callable[[], Awaitable[str]],
    target: ClearTarget | None = None,
    checkpoint: ClearCheckpoint | None = None,
) -> str:
    state = app.state
    digest = hashlib.sha256(message_id.encode()).hexdigest()
    reference = digest[:12]
    try:
        user_store = getattr(state, "user_store", None)
        if user_store is None:
            return im_interface_message("clear_unavailable", locale)
        await build_access_context(
            user_store=user_store,
            access_store=getattr(state, "access_control_store", None),
            user_id=user_id,
            workspace_id=workspace_id,
            expected_team_id=team_id,
            operation=SpaceOperation.WRITE,
        )
        if target is not None and target["workspace_id"] != workspace_id:
            return im_interface_message("clear_space_changed", locale, space=space_name)
        if target is not None and (result := target.get("result")) is not None:
            locale = await resolve_channel_copy_locale(
                app, user_id=user_id, team_id=team_id, workspace_id=workspace_id, session_id=target["session_id"]
            )
            return im_interface_message("clear_done" if result == "clear_empty" else result, locale, space=space_name)
        orchestrator = getattr(state, "orchestrator", None)
        lifecycle = getattr(state, "session_lifecycle_coordinator", None)
        if orchestrator is None or (lifecycle is None and getattr(state, "legacy_session_lifecycle_allowed", None) is not True):
            return im_interface_message("clear_unavailable", locale)

        store = orchestrator.session_store
        session_id = target["session_id"] if target is not None else await resolve_session()
        session = await store.get_session(session_id) if session_id else None
        if session is not None and (session.user_id != user_id or session.workspace_id != workspace_id):
            return im_interface_message("clear_denied", locale)
        if target is None:
            target = ClearTarget(workspace_id=workspace_id, session_id=session_id if session is not None else None)
        if checkpoint is not None:
            await checkpoint(target)
        locale = await resolve_channel_copy_locale(app, user_id=user_id, team_id=team_id, workspace_id=workspace_id, session_id=target["session_id"])
        session_id = target["session_id"]
        if session_id is None or session is None or session.deleted_at is not None:
            result = "clear_done"
        elif lifecycle is None:
            result = "clear_busy" if await store.delete_session(user_id=user_id, session_id=session_id) == "active" else "clear_done"
        else:
            result = "clear_done"
            try:
                await lifecycle.soft_delete(
                    session_id=session_id,
                    actor_audit_ref=user_id,
                    request_id=f"im-clear:{digest}:{session_id}",
                    expected_user_id=user_id,
                    require_idle=True,
                )
            except SessionLifecycleError as exc:
                if exc.code == "session_active_turn":
                    result = "clear_busy"
                elif exc.code != "session_not_found":
                    raise
        if checkpoint is not None:
            await checkpoint(ClearTarget(**target, result=result))
        return im_interface_message(result, locale, space=space_name)
    except AccessContextError as exc:
        if exc.status_code >= 500:
            return im_interface_message("clear_unavailable", locale)
        key = "clear_archived" if exc.code == "workspace_archived" else "clear_denied"
        return im_interface_message(key, locale)
    except SessionLifecycleError as exc:
        logger.warning("im.clear_session_failed reference=%s code=%s", reference, exc.code)
    except Exception as exc:
        logger.warning("im.clear_session_failed reference=%s error_type=%s", reference, type(exc).__name__)
    return im_interface_message("clear_failed", locale, reference=reference)
