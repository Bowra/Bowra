"""Repeated identical tool calls: notice at the 3rd and 5th, refuse from the 8th.

Designs: docs/sprints/agent-repeat-guard-2026-11-16/tech-design.md §3.2–§3.4, changed by
docs/sprints/sandbox-workdir-repeat-loops-2026-12-03/tech-design.md §3.7–§3.8.

Each distinct call of an agent run (same tool, exactly the same arguments) keeps its own count
across the run: an execution that returns the same result as that call's previous execution adds
one, whatever other calls ran in between. A different result starts the count again at one, and a
failure of that call resets it. Copies of the call in one model decision count once. Calls that
were refused before execution and calls to declared status-poll tools neither count nor reset
anything. ``subagent_return`` is never refused.

Input files are compared by content: an argument string equal to an artifact id whose SHA-256 the
run has seen in a result is replaced by that digest before hashing, so copying an unchanged file to
a new artifact does not make the call new.

Pure functions and a small state object; no I/O.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any

from bowhead_core.agent_run_limits import REPEAT_NOTICE_AT, REPEAT_REFUSE_FROM

#: Result fields that change on every run of the same call; removed before results are compared.
VOLATILE_RESULT_KEYS = frozenset(
    {
        "artifact_id",
        "execution",
        "duration_ms",
        "elapsed_ms",
        "call_id",
        "request_id",
        "created_at",
        "updated_at",
    }
)
#: Artifact ids also appear inside text (for example the sandbox's "Complete stdout: Data artifact art_…").
_ARTIFACT_ID_IN_TEXT = re.compile(r"\bart_[0-9a-f]{6,}\b")
#: The terminal contract keeps its own failure limit and is never refused here.
NEVER_REFUSED_TOOLS = frozenset({"subagent_return"})
#: A whole argument string that names an artifact, and a SHA-256 hex digest reported for one.
_ARTIFACT_ID = re.compile(r"art_[0-9a-f]{6,}")
_SHA256_HEX = re.compile(r"[0-9a-f]{64}")


def _canonical(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str)


def content_arguments(arguments: Any, contents: Mapping[str, str] | None) -> Any:
    """``arguments`` with every string equal to a known artifact id replaced by ``sha256:<digest>``."""
    if not contents:
        return arguments
    if isinstance(arguments, Mapping):
        return {key: content_arguments(value, contents) for key, value in arguments.items()}
    if isinstance(arguments, list | tuple):
        return [content_arguments(item, contents) for item in arguments]
    if isinstance(arguments, str) and arguments in contents:
        return f"sha256:{contents[arguments]}"
    return arguments


def artifact_contents(result: Any) -> dict[str, str]:
    """``{artifact_id: sha256}`` for every object in ``result`` that reports both fields."""
    found: dict[str, str] = {}
    stack = [result]
    while stack:
        value = stack.pop()
        if isinstance(value, Mapping):
            artifact_id, digest = value.get("artifact_id"), value.get("sha256")
            if isinstance(artifact_id, str) and isinstance(digest, str) and _ARTIFACT_ID.fullmatch(artifact_id) and _SHA256_HEX.fullmatch(digest):
                found.setdefault(artifact_id, digest)
            stack.extend(value.values())
        elif isinstance(value, list | tuple):
            stack.extend(value)
    return found


def call_key(tool_name: str, arguments: Mapping[str, Any] | None, contents: Mapping[str, str] | None = None) -> tuple[str, str]:
    """Same tool and exactly the same arguments, independent of key order and never truncated.

    Artifact ids in ``contents`` are compared by their content digest.
    """
    canonical = _canonical(content_arguments(dict(arguments or {}), contents))
    return tool_name, hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _project(value: Any) -> Any:
    if isinstance(value, Mapping):
        return {str(key): _project(item) for key, item in value.items() if str(key) not in VOLATILE_RESULT_KEYS}
    if isinstance(value, list | tuple):
        return [_project(item) for item in value]
    if isinstance(value, str):
        return _ARTIFACT_ID_IN_TEXT.sub("art_*", value)
    return value


def result_digest(result: Any, error: str | None = None) -> str:
    """Digest of a call's outcome without the values that change on every run."""
    return hashlib.sha256(_canonical({"error": error, "result": _project(result)}).encode("utf-8")).hexdigest()


def notice_text(tool_name: str, position: int | None) -> str | None:
    """The paragraph appended to the tool result at a notice position, else None."""
    if position is None or position not in REPEAT_NOTICE_AT:
        return None
    text = (
        f"[repeat notice] {tool_name} has now run {position} times in this run with exactly the same arguments and input "
        "file contents, and returned the same result each time. Running it again will not change anything. Use the result "
        "you already have, or change the arguments if you need something different."
    )
    if position == max(REPEAT_NOTICE_AT):
        text += f" From the {_ordinal(REPEAT_REFUSE_FROM)} time, the call is not run."
    return text


def refusal_text(tool_name: str, position: int, executed: int) -> str:
    """The tool message for a call refused before execution (``position`` counts refused requests too)."""
    del position  # logged by the caller; the model is told what ran
    return (
        f"not_run: {tool_name} already ran {executed} times in this run with exactly the same arguments and input file "
        "contents and returned the same result each time. It was not run again. Use that result, change the arguments, "
        "or finish with what you have."
    )


def _ordinal(number: int) -> str:
    suffix = "th" if 10 <= number % 100 <= 20 else {1: "st", 2: "nd", 3: "rd"}.get(number % 10, "th")
    return f"{number}{suffix}"


@dataclass
class _CallRecord:
    """One distinct call of the run: its last result and how often it returned that result."""

    result: str
    #: Executed calls, one per decision, that returned ``result`` since it last changed.
    count: int
    last_decision: int | None
    #: Decisions whose copy of this call was refused after the count reached the refusal point.
    refused: int = 0
    last_refused_decision: int | None = None


@dataclass
class RepeatChain:
    """The repeat state of one agent run: one record per distinct call, plus known file contents."""

    calls: dict[tuple[str, str], _CallRecord] = field(default_factory=dict)
    #: ``{artifact_id: sha256}`` learned from the run's results, for comparing input files by content.
    contents: dict[str, str] = field(default_factory=dict)

    def learn_contents(self, result: Any) -> None:
        """Remember the content digests a result reports; an artifact keeps its first digest."""
        for artifact_id, digest in artifact_contents(result).items():
            self.contents.setdefault(artifact_id, digest)

    def key(self, tool_name: str, arguments: Mapping[str, Any] | None) -> tuple[str, str]:
        return call_key(tool_name, arguments, self.contents)

    def observe(
        self,
        tool_name: str,
        arguments: Mapping[str, Any] | None,
        *,
        result: str,
        failed: bool,
        decision: int,
        status_poll: bool = False,
    ) -> int | None:
        """Record one executed call; return how often it has now returned this result in the run.

        Returns None for a status poll, a failed call (which resets that call's count) and a further
        copy of the same call in a decision that already counted it.
        """
        if status_poll:
            return None
        key = self.key(tool_name, arguments)
        if failed:
            self.calls.pop(key, None)
            return None
        record = self.calls.get(key)
        if record is not None and record.result == result:
            if decision == record.last_decision:
                return None
            record.count += 1
            record.last_decision = decision
            return record.count
        self.calls[key] = _CallRecord(result=result, count=1, last_decision=decision)
        return 1

    def executed(self, tool_name: str, arguments: Mapping[str, Any] | None) -> int:
        """How often this call has returned its current result in the run."""
        record = self.calls.get(self.key(tool_name, arguments))
        return record.count if record is not None else 0

    def refusal_position(self, tool_name: str, arguments: Mapping[str, Any] | None, *, status_poll: bool = False) -> int | None:
        """The call's position when it must be refused before execution, else None."""
        if status_poll or tool_name in NEVER_REFUSED_TOOLS:
            return None
        record = self.calls.get(self.key(tool_name, arguments))
        if record is None or record.count < REPEAT_REFUSE_FROM - 1:
            return None
        return record.count + record.refused + 1

    def note_refused(self, tool_name: str, arguments: Mapping[str, Any] | None, decision: int) -> None:
        """Count one refused decision for this call; further copies in the same decision do not count again."""
        record = self.calls.get(self.key(tool_name, arguments))
        if record is not None and decision != record.last_refused_decision:
            record.refused += 1
            record.last_refused_decision = decision

    @classmethod
    def from_invocations(
        cls,
        invocations: Iterable[Any],
        *,
        is_failure: Callable[[Any], bool],
        is_status_poll: Callable[[str], bool],
    ) -> RepeatChain:
        """Rebuild the state from a resumed run's retained invocations, one decision each."""
        chain = cls()
        for index, inv in enumerate(list(invocations)):
            name = str(getattr(inv, "tool_name", "") or "")
            result = getattr(inv, "result", None)
            chain.learn_contents(result)
            chain.observe(
                name,
                getattr(inv, "arguments", None) or {},
                result=result_digest(result, getattr(inv, "error", None)),
                failed=is_failure(inv),
                decision=-1_000_000 + index,
                status_poll=is_status_poll(name),
            )
        return chain


__all__ = [
    "NEVER_REFUSED_TOOLS",
    "VOLATILE_RESULT_KEYS",
    "RepeatChain",
    "artifact_contents",
    "call_key",
    "content_arguments",
    "notice_text",
    "refusal_text",
    "result_digest",
]
