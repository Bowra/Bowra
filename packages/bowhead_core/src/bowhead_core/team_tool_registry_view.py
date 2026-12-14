"""cca block ④e — team tool → ToolSpec wrapping (tech-design §3.2/§3.5/§8).

Bridges the in-process MCP engine (openapi_tool_source) into the per-turn tool
view: each team operation becomes a Bowhead ``ToolSpec`` whose handler dispatches
through the turn's ``ClientSession`` and maps the MCP ``CallToolResult`` to
Bowhead-native ``{ok, error_kind, error|data}`` (§8 — single mapping point, does
NOT touch ``_extract_result_ok``). The returned spec list IS this team's tool set
(the subagent whitelist augmentation in ④ uses it directly; ``overlay_names``).

The LOAD POINT (turn_runner) calls ``native_registry.clone_with_overlay(
build_team_specs(...))`` once per turn and stashes the view on ``ctx.tool_view``.
"""

from __future__ import annotations

import hashlib
import json
import logging
import math
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from typing import TYPE_CHECKING, Any, Final, Protocol

import httpx2
from bowhead_router.types import ToolSchema

from bowhead_core.agents.prompts.peer_block import sanitize_external_tool_description
from bowhead_core.oauth_token_broker import OAuthGrantRejected, OAuthRefreshUnavailable
from bowhead_core.openapi_tool_source import TeamToolEntry
from bowhead_core.scrub import scrub as _scrub
from bowhead_core.team_tool_confirmation import (
    MAX_ARGUMENT_BYTES,
    TeamMcpCategory,
    default_team_tool_confirmations,
    resolve_team_mcp_category,
    team_tool_confirmation_enabled,
    team_tool_schema_digest,
)
from bowhead_core.tool_confirmation_events import confirmation_callbacks
from bowhead_core.tool_registry import TeamToolExecutionBinding, ToolExecutionContext, ToolSpec
from bowhead_core.types import ToolAnnotations

if TYPE_CHECKING:
    from collections.abc import Iterator, Sequence

logger = logging.getLogger(__name__)


class ToolCallClient(Protocol):
    async def call_tool(self, name: str, arguments: dict[str, Any]) -> Any: ...


def _args_digest(args: dict[str, Any] | None) -> str | None:
    """Non-reversible digest of the args for the audit log (NEVER store raw args — they
    may carry sensitive values; the table holds args_digest only, §9.6)."""
    if not args:
        return None
    try:
        blob = json.dumps(args, sort_keys=True, default=str, ensure_ascii=False)
    except Exception:
        blob = str(args)
    return hashlib.sha256(blob.encode("utf-8", "replace")).hexdigest()[:16]


def _content_text(content: Sequence[Any] | None) -> str:
    """Join the text of an MCP result's content blocks (TextContent.text)."""
    parts: list[str] = []
    for block in content or []:
        t = getattr(block, "text", None)
        if isinstance(t, str):
            parts.append(t)
    return "\n".join(parts)


def _upstream_auth_error(source_id: str) -> str:
    """credential-readiness R7 (PRD 6.0.3 ②) — the LLM-facing TEAM attribution for a
    credential 4xx. Entirely fixed text: the trusted producer's message (④c fixed
    template) carries no extra information, and a remote MCP server's message is
    untrusted — interpolating either could only inject content into a system-voiced
    instruction (review P3), so neither is included."""
    return (
        f"the upstream rejected this call's credential (HTTP 401/403 — missing, "
        f"expired, or revoked). This tool belongs to TEAM tool source '{source_id}', "
        f"whose credential is managed by team admins in Settings · Tools. This is a "
        f"team-level configuration issue — do NOT suggest the user reconfigure a "
        f"personal account, and do NOT retry (the same credential will fail again). "
        f"Tell the user to ask a team admin to update this tool source's credential."
    )


def _sign_in_ended_error(source_id: str) -> str:
    """LLM-facing text when the provider refused to renew a TEAM OAuth source's sign-in. Fixed text, for
    the same reason as ``_upstream_auth_error``: provider messages are untrusted."""
    return (
        f"This call was not sent: the team's sign-in to TEAM tool source '{source_id}' has ended — the "
        f"service no longer accepts it (expired, revoked, or never completed). Only a team admin can fix "
        f"this by re-authorizing the source in Team settings · Tool Sources. Do NOT retry and do NOT suggest "
        f"the user reconfigure a personal account. Tell the user to ask a team admin to re-authorize it."
    )


def _sign_in_renewal_result(source_id: str, failure: OAuthRefreshUnavailable) -> dict[str, Any]:
    """The renewal of a still-valid TEAM OAuth sign-in failed for a transient reason; nothing was sent."""
    if failure.reason == "rate_limited":
        wait = (
            f"The service asked callers to wait {failure.retry_after_seconds} seconds."
            if failure.retry_after_seconds is not None
            else "The service did not say how long to wait."
        )
        result: dict[str, Any] = {
            "ok": False,
            "error_kind": "rate_limited",
            "error": (
                f"This call was not sent: renewing the team's sign-in to TEAM tool source '{source_id}' was refused "
                f"because the service is limiting requests (HTTP 429). {wait}"
            ),
        }
        if failure.retry_after_seconds is not None:
            result["retry_after_seconds"] = failure.retry_after_seconds
        return result
    return {
        "ok": False,
        "error_kind": "auth_refresh_unavailable",
        "error": (
            f"This call was not sent: renewing the team's sign-in to TEAM tool source '{source_id}' failed because "
            f"the service's sign-in server did not answer. The sign-in itself is still valid. Try again later."
        ),
    }


def _oauth_grant_failure(exc: BaseException) -> OAuthGrantRejected | OAuthRefreshUnavailable | None:
    """The sign-in failure ``exc`` is or wraps, if the call failed before it was sent."""
    return next((e for e in _wrapped_exceptions(exc) if isinstance(e, (OAuthGrantRejected, OAuthRefreshUnavailable))), None)


def _wrapped_exceptions(exc: BaseException, _depth: int = 0) -> Iterator[BaseException]:
    """Yield ``exc`` and every exception it wraps, depth-capped.

    A remote MCP call raises inside the SDK's anyio task group, so the real failure may be
    nested in an ``ExceptionGroup`` and/or chained via ``__cause__`` / ``__context__``."""
    if _depth > 6:
        return
    yield exc
    if isinstance(exc, BaseExceptionGroup):
        for sub in exc.exceptions:
            yield from _wrapped_exceptions(sub, _depth + 1)
        return
    cause = exc.__cause__ or exc.__context__
    if cause is not None and cause is not exc:
        yield from _wrapped_exceptions(cause, _depth + 1)


def _upstream_status_error(exc: BaseException) -> httpx2.HTTPStatusError | None:
    """The first HTTP status error ``exc`` is or wraps, if any."""
    return next((e for e in _wrapped_exceptions(exc) if isinstance(e, httpx2.HTTPStatusError)), None)


def _status_code(error: httpx2.HTTPStatusError | None) -> int | None:
    if error is None:
        return None
    try:
        return int(error.response.status_code)
    except Exception:  # noqa: BLE001 — malformed error object: not classifiable
        return None


def is_upstream_auth_error(exc: BaseException) -> bool:
    """True when ``exc`` is (or wraps) an httpx2 HTTP 401/403 status error.

    A remote MCP team source (WP2/WP2b, incl. expired OAuth bearer) surfaces its
    401 as an ``httpx2.HTTPStatusError`` raised inside the SDK's anyio task group."""
    return any(_status_code(e) in (401, 403) for e in _wrapped_exceptions(exc) if isinstance(e, httpx2.HTTPStatusError))


def _is_timeout_error(exc: BaseException) -> bool:
    """True when ``exc`` is (or wraps) a call timeout.

    mcp-connect-repair F1-a: a slow remote MCP tool now surfaces as ``TimeoutError`` (the caller's
    ``asyncio.wait_for``) or ``httpx2.TimeoutException`` (the transport backstop) — and, like the 401
    path above, the SDK's anyio task group may nest it in an ``ExceptionGroup`` and/or chain it.
    Without this branch it lands in the generic ``protocol`` bucket, whose message
    ("ExceptionGroup") tells the model and the user nothing actionable."""
    return any(isinstance(e, TimeoutError | httpx2.TimeoutException) for e in _wrapped_exceptions(exc))


_MAX_RETRY_AFTER_SECONDS: Final = 24 * 60 * 60


def _retry_after_seconds(error: httpx2.HTTPStatusError) -> int | None:
    """Seconds from the response's ``Retry-After`` (delay-seconds or HTTP-date), or None."""
    try:
        raw = (error.response.headers.get("retry-after") or "").strip()
    except Exception:  # noqa: BLE001 — malformed error object: no hint
        return None
    if not raw:
        return None
    if raw.isdigit():
        seconds = int(raw)
    else:
        try:
            when = parsedate_to_datetime(raw)
        except (TypeError, ValueError):
            return None
        if when.tzinfo is None:
            when = when.replace(tzinfo=UTC)
        seconds = math.ceil((when - datetime.now(UTC)).total_seconds())
    return min(max(seconds, 0), _MAX_RETRY_AFTER_SECONDS)


def _rate_limited_result(source_id: str, retry_after: int | None) -> dict[str, Any]:
    wait = (
        f"The service asked callers to wait {retry_after} seconds before calling again."
        if retry_after is not None
        else "The service did not say how long to wait."
    )
    result: dict[str, Any] = {
        "ok": False,
        "error_kind": "rate_limited",
        "error": (
            f"The tool service of TEAM tool source '{source_id}' refused this call because it is limiting "
            f"how often it can be called (HTTP 429). The limit is the service's own and applies to every "
            f"tool of this source; calls made before it resets are refused the same way. {wait}"
        ),
    }
    if retry_after is not None:
        result["retry_after_seconds"] = retry_after
    return result


def _upstream_status_result(source_id: str, status: int) -> dict[str, Any]:
    if status >= 500:
        detail = "a server-side error; whether this call took effect is unknown"
    else:
        detail = "the service refused the request"
    return {
        "ok": False,
        "error_kind": "upstream_5xx" if status >= 500 else "upstream_4xx",
        "error": f"The tool service of TEAM tool source '{source_id}' answered HTTP {status} ({detail}).",
    }


@dataclass(frozen=True)
class _CallConfirmation:
    """What the requester reviews before a non-read team MCP call runs."""

    tool_name: str
    description: str
    schema_digest: str
    source_fallback: str
    category: TeamMcpCategory


# Model-facing outcomes. The call did not run in any of these cases.
_CONFIRMATION_OUTCOMES: dict[str, str] = {
    "rejected": "The user declined this call, so it did not run. Do not retry it; continue without this action or ask the user how to proceed.",
    "expired": (
        "The user did not confirm this call within the time limit, so it did not run. Do not retry it automatically; "
        "tell the user that this action needs their confirmation."
    ),
    "unavailable": (
        "This call needs the requesting user's confirmation, which could not be requested now (no interactive user, "
        "arguments too large to review, or too many pending confirmations). It did not run. Do not retry it automatically; tell the user."
    ),
}


def _confirmation_outcome(decision: str) -> dict[str, Any]:
    outcome = decision if decision in _CONFIRMATION_OUTCOMES else "unavailable"
    return {"ok": False, "error_kind": f"team_tool_confirmation_{outcome}", "error": _CONFIRMATION_OUTCOMES[outcome]}


async def _confirm_call(
    ctx: ToolExecutionContext,
    *,
    team_id: str,
    advertised_name: str,
    args: dict[str, Any] | None,
    confirmation: _CallConfirmation,
) -> tuple[dict[str, Any] | None, dict[str, Any]]:
    """Ask the requester; return ``(denial or None, the exact arguments to dispatch)``.

    The arguments are frozen before review, so the call that runs is the call that was shown.
    """
    try:
        blob = json.dumps(args or {}, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    except (TypeError, ValueError):
        return _confirmation_outcome("unavailable"), dict(args or {})
    if len(blob.encode()) > MAX_ARGUMENT_BYTES:
        return _confirmation_outcome("unavailable"), dict(args or {})
    snapshot = json.loads(blob)
    labels = getattr(ctx, "team_tool_source_labels", None) or {}
    owner_user_id = getattr(ctx, "user_id", "") or ""
    source_name = str(labels.get(advertised_name) or confirmation.source_fallback)
    on_pending, on_resolved = confirmation_callbacks(
        ctx,
        kind="team_mcp",
        requester_user_id=owner_user_id,
        title=confirmation.tool_name,
        source_label=source_name,
        choices=["reject", "approve", "approve_session"],
        category=confirmation.category,
    )
    decision = await default_team_tool_confirmations().request(
        owner_user_id=owner_user_id,
        turn_id=getattr(ctx, "turn_id", "") or "",
        session_id=getattr(ctx, "session_id", "") or "",
        team_id=team_id,
        source_name=source_name,
        tool_ref=advertised_name,
        tool_name=confirmation.tool_name,
        description=confirmation.description,
        schema_digest=confirmation.schema_digest,
        arguments=snapshot,
        category=confirmation.category,
        on_pending=on_pending,
        on_resolved=on_resolved,
    )
    if decision != "approved":
        return _confirmation_outcome(decision), snapshot
    return None, snapshot


def describe_remote_failure(e: BaseException, source_id: str) -> dict[str, Any]:
    """Map a remote MCP call's exception to ``{ok: False, error_kind, error}``.

    credential-readiness R7 review P2: a REMOTE MCP team source (WP2, incl. OAuth) surfaces its
    401/403 as a transport exception — the in-process engine's upstream_auth envelope never fires
    for it. Classify here so both team-source shapes get the same admin attribution.
    """
    status_error = _upstream_status_error(e)
    status = _status_code(status_error)
    grant_failure = _oauth_grant_failure(e)
    if isinstance(grant_failure, OAuthGrantRejected) and grant_failure.reason == "notion_connection_changed":
        return {
            "ok": False,
            "error_kind": "notion_connection_changed",
            "error": "Ask a team administrator to review this Plugin's Notion connection and select its tools again.",
        }
    if isinstance(grant_failure, OAuthGrantRejected):
        # The broker refused before connecting: the provider will not renew the sign-in.
        return {"ok": False, "error_kind": "upstream_auth", "error": _sign_in_ended_error(source_id)}
    if isinstance(grant_failure, OAuthRefreshUnavailable):
        return _sign_in_renewal_result(source_id, grant_failure)
    if is_upstream_auth_error(e):
        return {"ok": False, "error_kind": "upstream_auth", "error": _upstream_auth_error(source_id)}
    if status == 429 and status_error is not None:
        # The service's own rate limit: name it and pass its Retry-After, so the model stops
        # calling this source instead of reading a bare "ExceptionGroup" and trying other tools.
        return _rate_limited_result(source_id, _retry_after_seconds(status_error))
    if status is not None and status >= 400:
        return _upstream_status_result(source_id, status)
    if _is_timeout_error(e):
        # F1-a: name the actual failure. The tool is reachable and authorized; it just took
        # too long. Retrying the same call verbatim will normally time out again.
        return {
            "ok": False,
            "error_kind": "timeout",
            "error": (
                "The tool did not respond in time. It is reachable — this call was too slow. Narrow the request or use a different tool; do not retry it unchanged."
            ),
        }
    return {"ok": False, "error_kind": "protocol", "error": _scrub(type(e).__name__)}


def _remote_failure(e: BaseException, *, team_id: str, source_id: str, tool: str) -> dict[str, Any]:
    res = describe_remote_failure(e, source_id)
    innermost = [type(x).__name__ for x in _wrapped_exceptions(e)][-1]
    logger.warning(
        "team_tool.remote_call_failed team=%s source=%s tool=%s error_kind=%s http_status=%s exception=%s",
        team_id,
        source_id,
        tool,
        res["error_kind"],
        _status_code(_upstream_status_error(e)),
        innermost,
    )
    return res


def _make_team_handler(
    team_id: str,
    source_id: str,
    full_name: str,
    operation_id: str,
    advertised_name: str,
    client: ToolCallClient,
    audit_store: Any | None,
    confirmation: _CallConfirmation | None = None,
    notion_knowledge_binding: str | None = None,
) -> Any:
    """Closure dispatching one team tool through the turn's ClientSession + mapping the
    result to Bowhead-native form. Captures the owning team_id for the §3.5 dispatch-time
    team-bind and the audit store (§9.6 exec log). Shared Turn limits are enforced
    by the Agent Tool execution boundary. With ``confirmation``, the requester approves
    each call after authorization and before dispatch."""

    async def handler(args: dict[str, Any], ctx: ToolExecutionContext) -> dict[str, Any]:
        # §3.5: the per-turn view already isolates by team; re-assert the calling ctx
        # belongs to the owning team (fail-closed on falsy / mismatched team_id).
        if not getattr(ctx, "team_id", "") or ctx.team_id != team_id:
            return {"ok": False, "error_kind": "team_denied", "error": "tool not available for this team"}
        t0 = time.perf_counter()
        from bowhead_core.resource_execution_gate import check_team_tool_execution

        res = await check_team_tool_execution(
            ctx,
            team_id=team_id,
            source_id=source_id,
            operation_id=operation_id,
            advertised_name=advertised_name,
            notion_knowledge_binding=notion_knowledge_binding,
        )
        if res is None and confirmation is not None:
            res, args = await _confirm_call(ctx, team_id=team_id, advertised_name=advertised_name, args=args, confirmation=confirmation)
        if res is None and notion_knowledge_binding:
            from bowhead_core.notion_knowledge import notion_knowledge_arguments

            try:
                args = notion_knowledge_arguments(operation_id, args)
            except ValueError as exc:
                res = {"ok": False, "error_kind": "invalid_arguments", "error": str(exc)}
        try:
            result = await client.call_tool(full_name, args or {}) if res is None else None
        except Exception as e:
            res = _remote_failure(e, team_id=team_id, source_id=source_id, tool=full_name)
        else:
            if res is not None:
                result = None
            elif result is None:  # pragma: no cover - defensive protocol guard
                res = {"ok": False, "error_kind": "protocol", "error": "empty tool result"}
            elif result.is_error:
                # ④b surfaces unknown-tool / invalid-args / executor-raise as isError.
                res = {"ok": False, "error_kind": "tool_error", "error": _scrub(_content_text(result.content))}
            else:
                # success. Our in-process OpenAPI engine (④c http_call) emits the NATIVE
                # {ok, error_kind?, data?} envelope as structuredContent → recognise it by the
                # "ok" key and pass it through (so the upstream's own JSON body can't be mistaken
                # for the engine envelope, cca review #5). A REMOTE MCP server (WP2), by contrast,
                # emits its OWN arbitrary structuredContent (no "ok") — wrap that as data so the
                # tool still reads as a success (else res.get("ok") is falsy and the exec-audit
                # below would mislabel a successful remote call as "error"). Live-verified against
                # a real FastMCP server that returns {"result": ...}.
                structured = getattr(result, "structured_content", None)
                if isinstance(structured, dict) and "ok" in structured:
                    res = structured
                    # credential-readiness R7 (PRD 6.0.3 ②): a credential 4xx from a TEAM
                    # tool source is fixable only by a team admin — say so to the LLM here,
                    # at the single mapping point, where the source identity is known.
                    # The error text is REPLACED
                    # with fixed copy, never appended to: a spoofable envelope's own text
                    # must not ride inside a system-voiced instruction (review P3).
                    if res.get("error_kind") == "upstream_auth":
                        res = {**res, "error": _upstream_auth_error(source_id)}
                elif isinstance(structured, dict):
                    res = {"ok": True, "data": structured}
                else:
                    # The service's own text; RemoteMcpToolClient already removed the credentials it sent.
                    res = {"ok": True, "data": _content_text(result.content)}
        if notion_knowledge_binding and operation_id == "notion-search" and res.get("ok"):
            from bowhead_core.notion_knowledge import notion_knowledge_search_result

            res = notion_knowledge_search_result(res)
        # §9.6 exec audit (execute-then-meter; NO decrypted secret, NO raw args — digest only).
        if audit_store is not None:
            try:
                await audit_store.log_tool_call(
                    team_id=team_id,
                    tool_name=full_name,
                    status="ok" if res.get("ok") else "error",
                    user_id=getattr(ctx, "user_id", "") or None,
                    source_id=source_id,
                    args_digest=_args_digest(args),
                    error_kind=res.get("error_kind"),
                    duration_ms=int((time.perf_counter() - t0) * 1000),
                )
            except Exception as _audit_exc:
                logger.warning("cca.team_tool_audit_failed team=%s tool=%s err=%s", team_id, full_name, type(_audit_exc).__name__)
        return res

    return handler


def _n8n_arguments_problem(schema: dict[str, Any], args: dict[str, Any] | None) -> dict[str, Any] | None:
    """Refuse arguments that do not match the approved input schema, before anything is sent."""
    from jsonschema import Draft202012Validator

    try:
        error = next(iter(Draft202012Validator(schema).iter_errors(args or {})), None)
    except Exception:  # noqa: BLE001 — a schema the validator cannot use refuses the call
        return {"ok": False, "error_kind": "input_invalid", "error": "Nothing ran: this workflow's input schema could not be applied."}
    if error is None:
        return None
    where = ".".join(str(part) for part in error.absolute_path) or "the input"
    return {
        "ok": False,
        "error_kind": "input_invalid",
        "error": f"Nothing ran: {where} does not match the workflow's input schema ({_scrub(str(error.message))[:300]}). Fix the arguments and call again.",
    }


def _make_n8n_handler(
    team_id: str,
    entry: TeamToolEntry,
    client: ToolCallClient,
    audit_store: Any | None,
    confirmation: _CallConfirmation | None,
) -> Any:
    """Run one approved n8n workflow (``n8n_workflow_run``) after the same checks as other team tools."""
    approval = entry.n8n_workflow
    source_id = entry.source_id

    async def handler(args: dict[str, Any], ctx: ToolExecutionContext) -> dict[str, Any]:
        if not getattr(ctx, "team_id", "") or ctx.team_id != team_id:
            return {"ok": False, "error_kind": "team_denied", "error": "tool not available for this team"}
        t0 = time.perf_counter()
        from bowhead_core.resource_execution_gate import check_team_tool_execution

        res = await check_team_tool_execution(
            ctx,
            team_id=team_id,
            source_id=source_id,
            operation_id=entry.dispatch_name,
            advertised_name=entry.advertised_name,
            n8n_workflow_digest=approval.digest,
        )
        if res is None:
            res = _n8n_arguments_problem(approval.input_schema, args)
        if res is None and confirmation is not None:
            res, args = await _confirm_call(ctx, team_id=team_id, advertised_name=entry.advertised_name, args=args, confirmation=confirmation)
        open_session = getattr(client, "session", None)
        base_url = getattr(client, "base_url", None)
        if res is None and (open_session is None or not base_url):
            res = {"ok": False, "error_kind": "protocol", "error": "Nothing ran: this n8n source has no remote connection in this run."}
        if res is None:
            from bowhead_core.n8n_workflow_run import INTERACTIVE_DEADLINE_SECONDS, SCHEDULED_DEADLINE_SECONDS, run_n8n_workflow

            labels = getattr(ctx, "team_tool_source_labels", None) or {}

            def describe(exc: BaseException) -> dict[str, Any]:
                return _remote_failure(exc, team_id=team_id, source_id=source_id, tool=entry.dispatch_name)

            res = await run_n8n_workflow(
                open_session,
                approval,
                dict(args or {}),
                source_id=source_id,
                source_label=str(labels.get(entry.advertised_name) or source_id),
                base_url=str(base_url),
                deadline_seconds=SCHEDULED_DEADLINE_SECONDS if getattr(ctx, "scheduled_run", None) is not None else INTERACTIVE_DEADLINE_SECONDS,
                describe_failure=describe,
            )
        if audit_store is not None:
            try:
                await audit_store.log_tool_call(
                    team_id=team_id,
                    tool_name=entry.dispatch_name,
                    status="ok" if res.get("ok") else "error",
                    user_id=getattr(ctx, "user_id", "") or None,
                    source_id=source_id,
                    args_digest=_args_digest(args),
                    error_kind=res.get("error_kind"),
                    duration_ms=int((time.perf_counter() - t0) * 1000),
                )
            except Exception as _audit_exc:
                logger.warning("cca.team_tool_audit_failed team=%s tool=%s err=%s", team_id, entry.dispatch_name, type(_audit_exc).__name__)
        if res.get("execution_id"):
            logger.info(
                "team_tool.n8n_run team=%s source=%s workflow=%s execution=%s status=%s error_kind=%s",
                team_id,
                source_id,
                approval.workflow_id,
                res.get("execution_id"),
                res.get("status"),
                res.get("error_kind"),
            )
        return res

    return handler


def team_entry_needs_approval(entry: TeamToolEntry, *, confirm_mcp: bool) -> bool:
    """Whether the ToolSpec built for ``entry`` waits for the administrator approval queue (``needs_approval``).

    With call confirmation on, MCP Tools and n8n workflows confirm with the requester instead, so only OpenAPI
    writes keep it. Advertising drops such a Tool while the approval path cannot execute it
    (``approval_gate.approval_executable``); the Tools page reads this to say which Tools built-in helpers get.
    """
    if entry.n8n_workflow is not None:
        return not confirm_mcp and entry.n8n_workflow.category != "read"
    if confirm_mcp and entry.kind == "mcp":
        return False
    return entry.destructive


def _n8n_spec(team_id: str, entry: TeamToolEntry, client: ToolCallClient, audit_store: Any | None, confirm_mcp: bool) -> ToolSpec:
    """A derived n8n workflow tool. Its category is the administrator's approval, not n8n's annotations."""
    approval = entry.n8n_workflow
    category: TeamMcpCategory = approval.category
    confirmation: _CallConfirmation | None = None
    needs_approval = team_entry_needs_approval(entry, confirm_mcp=confirm_mcp)
    if confirm_mcp and category != "read":
        confirmation = _CallConfirmation(
            tool_name=sanitize_external_tool_description(approval.name)[:120],
            description=sanitize_external_tool_description(approval.description)[:1000],
            schema_digest=approval.digest,
            source_fallback=entry.source_id,
            category=category,
        )
    return ToolSpec(
        schema=ToolSchema(
            name=entry.advertised_name,
            description=sanitize_external_tool_description(entry.description),
            input_schema=entry.input_schema,
        ),
        handler=_make_n8n_handler(team_id, entry, client, audit_store, confirmation),
        needs_approval=needs_approval,
        risk_level="medium" if needs_approval or confirmation is not None else "low",
        allowed_for_roles=frozenset({"analyst"}),
        source="external",
        annotations=ToolAnnotations(open_world=True, destructive=category == "destructive", read_only=category == "read"),
        team_tool_binding=TeamToolExecutionBinding(
            team_id=team_id,
            source_id=entry.source_id,
            operation_id=entry.dispatch_name,
            advertised_name=entry.advertised_name,
        ),
    )


def build_team_specs(
    team_id: str,
    entries: list[TeamToolEntry],
    client: ToolCallClient,
    *,
    audit_store: Any | None = None,
) -> list[ToolSpec]:
    """Wrap each team operation as a ToolSpec dispatching through ``client`` (§3.2).

    Returns this team's explicit tool list — register it into a per-turn view via
    ``ToolRegistry.clone_with_overlay`` (the view stamps these names as
    ``overlay_names`` for the whitelist augmentation). ``needs_approval`` is derived
    verb-aware (writes flagged for a future Approval Loop, §10 — execution-time
    write-confirm is out of this sprint; P1 datarc slice is read/GET only).

    Tool calls count once in the shared Turn budget before this handler runs.
    An optional audit store records each remote call without secrets or raw arguments.

    With ``FEATURE_TEAM_TOOL_CONFIRMATION``, a remote MCP tool takes its category from
    ``resolve_team_mcp_category`` (annotations, refined by an administrator confirmation): read tools run directly, every other category waits for the
    requester's confirmation in the handler instead of the administrator approval queue,
    so ``needs_approval`` is False and Lead advertising and Agent authoring agree.
    """
    confirm_mcp = team_tool_confirmation_enabled()
    specs: list[ToolSpec] = []
    for entry in entries:
        if entry.n8n_workflow is not None:
            specs.append(_n8n_spec(team_id, entry, client, audit_store, confirm_mcp))
            continue
        needs_approval = team_entry_needs_approval(entry, confirm_mcp=confirm_mcp)
        destructive = entry.destructive
        read_only = not entry.destructive
        confirmation: _CallConfirmation | None = None
        if confirm_mcp and entry.kind == "mcp":
            category, _ = resolve_team_mcp_category(
                read_only=entry.read_only_hint, destructive=entry.destructive_hint, admin_category=entry.admin_category
            )
            destructive = category == "destructive"
            read_only = category == "read"
            if category != "read":
                confirmation = _CallConfirmation(
                    tool_name=sanitize_external_tool_description(entry.dispatch_name)[:120],
                    description=sanitize_external_tool_description(entry.description)[:1000],
                    schema_digest=team_tool_schema_digest(
                        name=entry.dispatch_name,
                        description=entry.description,
                        input_schema=entry.input_schema,
                        annotations={"readOnlyHint": entry.read_only_hint, "destructiveHint": entry.destructive_hint},
                    ),
                    source_fallback=entry.source_id,
                    category=category,
                )
        # advertised_name is the stable teammcp.<src>.<op> identity (LLM schema + whitelist +
        # grants); dispatch_name is what the ClientSession is called with (== advertised for an
        # OpenAPI in-process server; the remote raw tool name for an MCP source, WP2).
        specs.append(
            ToolSpec(
                schema=ToolSchema(
                    name=entry.advertised_name,
                    # 2026-07-22: all three sources (OpenAPI summary/user overrides/remote MCP) are untrusted and
                    # persisted without sanitization. This is their sole convergence point before LLM exposure; sanitizing here covers all
                    # (including existing dirty data; Lead <team_tools> reads this field too, so it is sanitized as well).
                    description=sanitize_external_tool_description(entry.description),
                    input_schema=entry.input_schema,
                ),
                handler=_make_team_handler(
                    team_id,
                    entry.source_id,
                    entry.dispatch_name,
                    entry.op.operation_id if entry.op is not None else entry.dispatch_name,
                    entry.advertised_name,
                    client,
                    audit_store,
                    confirmation,
                    entry.notion_knowledge_binding,
                ),
                needs_approval=needs_approval,
                risk_level="medium" if needs_approval or confirmation is not None else "low",
                # tools sprint WP2c — role binding correctness. The REAL "which agent may use this
                # team tool" axis is now the per-subagent bundle (overlay ∩ bundle), NOT this role
                # stamp: the Lead is excluded because its team_tool_bundle is () → the whitelist filter
                # drops every teammcp.* from its schema (agent_runner_adapter WP2c), so the stamp no
                # longer carries the Lead-exclusion meaning it used to (spike-role-binding.md).
                # {analyst} is kept purely as a defense-in-depth execute() belt: every spawned peer
                # runs as role='analyst' (F6 role-swap), so it's "spawned-peer-only, never the Lead
                # directly" — it does NOT assert a data-analysis domain. (Replacing this belt with a
                # bundle-membership check needs bundle-in-ctx threading — deliberate follow-up, L2.)
                allowed_for_roles=frozenset({"analyst"}),
                # P2d (tool-domain): team tools self-declare — external (open world, not the
                # connected workspace dataset) so a topical follow-up continues using them rather
                # than defaulting to bi_query. destructive mirrors is_write (= needs_approval).
                # Carried on the spec → stamped onto the invocation (vs the lookup_domain floor).
                source="external",
                annotations=ToolAnnotations(
                    open_world=True,
                    destructive=destructive,
                    read_only=read_only,
                ),
                team_tool_binding=TeamToolExecutionBinding(
                    team_id=team_id,
                    source_id=entry.source_id,
                    operation_id=entry.op.operation_id if entry.op is not None else entry.dispatch_name,
                    advertised_name=entry.advertised_name,
                ),
            )
        )
    return specs
