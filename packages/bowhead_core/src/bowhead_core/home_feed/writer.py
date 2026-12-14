"""Model text for Home timeline items (tech design §4.3, §9.5).

For each item about to be shown the model writes a short button label and the message the button fills, from
that item's own records. The system writes the fact sentence; the model never does. Output is checked for
shape only (valid JSON, label width, prompt length, no tool calls); its wording is never judged by patterns.
Text is cached per item, locale and input digest, so an item is written once unless its input changes.
"""

from __future__ import annotations

import hashlib
import json
import unicodedata
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from time import monotonic
from typing import TYPE_CHECKING, Any, cast

import anyio

from bowhead_core.home_feed.store import StoredText, TextStatus

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable, Iterable, Mapping

    from bowhead_core.home_feed.timeline import Candidate

    # ``(candidate, model input, timeout) -> (status, label, prompt, model_ref)``
    WriteCall = Callable[[Candidate, dict[str, Any], float], Awaitable[tuple[str, str | None, str | None, str | None]]]

WRITER_VERSION = 2
MAX_LABEL_COLUMNS = 28
MAX_PROMPT_CHARS = 600
MAX_RELEASE_NOTE_CHARS = 500
MAX_REQUEST_CHARS = 300
CALL_TIMEOUT_SECONDS = 6.0
REQUEST_BUDGET_SECONDS = 8.0
ROUND_SIZE = 3
MAX_ROUNDS = 2
FAILED_RETRY_AFTER = timedelta(minutes=15)

SYSTEM_PROMPT = (
    "You write one next step for a person's home page in a work assistant. You receive facts from their own "
    "records about one item and, when present, their earlier requests. Return JSON with `label`, `prompt` and "
    "`decline`. `prompt` is a message the person could send as is; the system attaches the files listed under "
    "`attachments` and, for an Agent item, puts the Agent reference before the message. Files named only in "
    "`facts` are not attached; name them in the message when the step needs them. `label` is a short button text "
    "naming that step. A shared page or report opens instead of filling a message, so for it only `decline` is "
    "used. Write both in the locale given. Use only the facts given; do not add numbers, names or dates. Set "
    "`decline` to true, with empty `label` and `prompt`, when these facts suggest no useful next step. For a "
    "repeated task, also decline when the earlier requests are not the same task, or when one of the listed "
    "scheduled tasks already does it."
)


@dataclass(frozen=True, slots=True)
class ChosenItem:
    candidate: Candidate
    # Model text, or ``None`` when the item shows its fixed label (FR21).
    text: StoredText | None


@dataclass(frozen=True, slots=True)
class WriteOutcome:
    items: list[ChosenItem]
    # Texts written during this request, to be stored.
    written: dict[str, StoredText]
    calls: int
    failures: int


def display_width(text: str) -> int:
    """Display columns: wide and full-width characters count 2."""
    return sum(2 if unicodedata.east_asian_width(char) in {"W", "F"} else 1 for char in text)


def _cut(value: object, limit: int) -> str:
    return str(value or "")[:limit]


def build_input(candidate: Candidate, locale: str) -> dict[str, Any]:
    """The user message for one item: its facts, files, and related requests from the reader's records."""
    context = candidate.context
    facts: dict[str, Any] = dict(candidate.params)
    facts.update(context.get("facts") or {})
    if "release_note" in facts:
        facts["release_note"] = _cut(facts["release_note"], MAX_RELEASE_NOTE_CHARS)
    return {
        "type": candidate.item_type,
        "locale": locale,
        "facts": facts,
        "attachments": [{"filename": str(item.get("filename") or "")} for item in candidate.attachments],
        "earlier_requests": [_cut(text, MAX_REQUEST_CHARS) for text in context.get("earlier_requests") or ()][:3],
        "recent_session_titles": [str(title) for title in context.get("recent_session_titles") or ()][:5],
        "scheduled_tasks": list(context.get("scheduled_tasks") or ()),
    }


def candidate_digest(payload: Mapping[str, Any]) -> str:
    canonical = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    return hashlib.sha256(f"{WRITER_VERSION}:{canonical}".encode()).hexdigest()


def validate_output(content: str, *, tool_calls: bool, needs_text: bool = True) -> tuple[str, str | None, str | None]:
    """``(status, label, prompt)`` from a model reply; any shape problem is ``failed``.

    An item that opens a page (``needs_text`` false) uses only the decision, so its text is not checked.
    """
    if tool_calls:
        return "failed", None, None
    raw = content.strip()
    if raw.startswith("```"):
        raw = raw.strip("`").removeprefix("json").strip()
    try:
        value = json.loads(raw)
    except (TypeError, ValueError):
        return "failed", None, None
    if not isinstance(value, dict) or not isinstance(value.get("decline"), bool):
        return "failed", None, None
    if value["decline"]:
        return "declined", None, None
    if not needs_text:
        return "written", None, None
    label, prompt = value.get("label"), value.get("prompt")
    if not isinstance(label, str) or not isinstance(prompt, str):
        return "failed", None, None
    label, prompt = label.strip(), prompt.strip()
    if not label or display_width(label) > MAX_LABEL_COLUMNS or not prompt or len(prompt) > MAX_PROMPT_CHARS:
        return "failed", None, None
    return "written", label, prompt


async def call_model(
    router: Any,
    payload: Mapping[str, Any],
    *,
    timeout: float,
    needs_text: bool = True,
) -> tuple[str, str | None, str | None, str | None]:
    """One model call: ``(status, label, prompt, model_ref)``. A timeout or error is ``failed``."""
    from bowhead_router.types import LLMRequest, Message

    request = LLMRequest(
        model="",
        system=SYSTEM_PROMPT,
        messages=[Message(role="user", content=json.dumps(payload, ensure_ascii=False, separators=(",", ":")))],
        tools=[],
        temperature=0.2,
        max_output_tokens=300,
        response_format={"type": "json_object"},
    )
    try:
        with anyio.fail_after(timeout):
            response = await router.invoke("home_proposal", request)
    except Exception:
        return "failed", None, None, None
    status, label, prompt = validate_output(response.content or "", tool_calls=bool(response.tool_calls), needs_text=needs_text)
    model_ref = "/".join(part for part in (response.provider, response.model) if part) or None
    return status, label, prompt, model_ref


def _cached(text: StoredText | None, digest: str, now: datetime) -> StoredText | None:
    """Cached text still valid for this input; a failure is retried after 15 minutes."""
    if text is None or text.candidate_digest != digest:
        return None
    if text.status == "failed":
        try:
            written_at = datetime.fromisoformat(text.created_at)
        except ValueError:
            return None
        if written_at <= now - FAILED_RETRY_AFTER:
            return None
    return text


async def _write_one(
    write: WriteCall,
    candidate: Candidate,
    payload: dict[str, Any],
    timeout: float,
    results: dict[str, tuple[str, str | None, str | None, str | None]],
) -> None:
    try:
        results[candidate.key] = await write(candidate, payload, timeout)
    except Exception:
        results[candidate.key] = ("failed", None, None, None)


async def choose_with_text(
    ranked: Iterable[Candidate],
    *,
    locale: str,
    cached: Mapping[str, StoredText],
    write: WriteCall | None,
    now: datetime | None = None,
    limit: int = 3,
    budget_seconds: float = REQUEST_BUDGET_SECONDS,
) -> WriteOutcome:
    """Walk the ranked list, reusing cached text and writing the rest in rounds, until ``limit`` items are chosen.

    Items with fixed labels show them when no model text exists (no binding, a failure, the budget spent); other
    items without text are skipped for this request. An item the model declines is skipped. Calls in one round run
    in parallel; an item waiting for text holds its type and object, so a lower item of the same kind is not written
    unless the first is declined.
    """
    moment = now or datetime.now(UTC)
    order = list(ranked)
    inputs = {candidate.key: build_input(candidate, locale) for candidate in order}
    digests = {key: candidate_digest(payload) for key, payload in inputs.items()}
    resolved: dict[str, StoredText] = {}
    for candidate in order:
        valid = _cached(cached.get(candidate.key), digests[candidate.key], moment)
        if valid is not None:
            resolved[candidate.key] = valid
    written: dict[str, StoredText] = {}
    deadline = monotonic() + budget_seconds
    rounds = calls = failures = 0
    while True:
        can_write = write is not None and rounds < MAX_ROUNDS and deadline - monotonic() > 0.5
        chosen: list[ChosenItem] = []
        pending: list[Candidate] = []
        types: set[str] = set()
        objects: set[str] = set()
        for candidate in order:
            if len(chosen) + len(pending) >= limit:
                break
            if candidate.item_type in types or candidate.objects & objects:
                continue
            text = resolved.get(candidate.key)
            if text is None and can_write:
                pending.append(candidate)
                types.add(candidate.item_type)
                objects.update(candidate.objects)
                if len(pending) == ROUND_SIZE:
                    break
                continue
            if text is not None and text.status == "written":
                item = ChosenItem(candidate, text)
            elif candidate.fixed_label_available and (text is None or text.status == "failed"):
                item = ChosenItem(candidate, None)
            else:
                continue
            chosen.append(item)
            types.add(candidate.item_type)
            objects.update(candidate.objects)
        if not pending:
            return WriteOutcome(
                items=sorted(chosen, key=lambda item: item.candidate.occurred_at, reverse=True),
                written=written,
                calls=calls,
                failures=failures,
            )
        rounds += 1
        timeout = max(0.1, min(CALL_TIMEOUT_SECONDS, deadline - monotonic()))
        results: dict[str, tuple[str, str | None, str | None, str | None]] = {}
        assert write is not None
        async with anyio.create_task_group() as group:
            for candidate in pending:
                group.start_soon(_write_one, write, candidate, inputs[candidate.key], timeout, results)
        stamp = datetime.now(UTC).isoformat(timespec="seconds")
        for candidate in pending:
            status, label, prompt, model_ref = results[candidate.key]
            calls += 1
            failures += status == "failed"
            text = StoredText(digests[candidate.key], cast("TextStatus", status), label, prompt, model_ref, stamp)
            resolved[candidate.key] = text
            written[candidate.key] = text
