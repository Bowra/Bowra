"""Home timeline candidates and selection (tech design §4.2 and §4.3; PRD FR19–FR21).

A candidate is one suggestion built from the reader's own records. Ranking drops what the person already
finished or dismissed and what Home already shows under 待处理 or 进行中, and orders the rest by tier and time;
``writer.choose_with_text`` then keeps at most three items, one per type and one per object.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Literal

if TYPE_CHECKING:
    from collections.abc import Collection, Iterable, Mapping

    from bowhead_core.home_feed.store import TimelineItemState

ItemType = Literal[
    "scheduled_result",
    "shared_to_you",
    "agent_new_version",
    "space_files",
    "repeat_task",
    "continue_output",
]

# The key prefix names the type, so an action request needs no type of its own.
KEY_TYPES: dict[str, ItemType] = {
    "run": "scheduled_result",
    "share": "shared_to_you",
    "release": "agent_new_version",
    "upload": "space_files",
    "repeat": "repeat_task",
    "output": "continue_output",
}

# FR20: sent to you, then something you use changed, then your own habits.
_TIER: dict[ItemType, int] = {
    "scheduled_result": 0,
    "shared_to_you": 0,
    "agent_new_version": 1,
    "space_files": 1,
    "repeat_task": 2,
    "continue_output": 2,
}

_TRUTHY = {"1", "true", "yes", "on"}


def home_timeline_enabled() -> bool:
    """FEATURE_HOME_TIMELINE (default off; rollout register: Home timeline)."""
    return os.environ.get("FEATURE_HOME_TIMELINE", "0").strip().lower() in _TRUTHY


def run_key(run_id: str) -> str:
    return f"run:{run_id}"


def release_key(subagent_id: str, sequence: int) -> str:
    return f"release:{subagent_id}:{sequence}"


def share_key(kind: str, resource_id: str, notification_id: str) -> str:
    return f"share:{kind}:{resource_id}:{notification_id}"


def upload_key(workspace_id: str, uploader_id: str, local_date: str) -> str:
    return f"upload:{workspace_id}:{uploader_id}:{local_date}"


def repeat_key(kind: str, ref_id: str) -> str:
    return f"repeat:{kind}:{ref_id}"


def output_key(artifact_id: str) -> str:
    return f"output:{artifact_id}"


def item_type_for_key(key: str) -> ItemType | None:
    """The item type a key names, or ``None`` for a key no adapter builds."""
    prefix, separator, rest = key.partition(":")
    if not separator or not rest.strip():
        return None
    return KEY_TYPES.get(prefix)


@dataclass(frozen=True, slots=True)
class Candidate:
    key: str
    item_type: ItemType
    occurred_at: str
    fact_code: str
    params: dict[str, str | int]
    # What this item is about (a scheduled task, an Agent, a file, a session); one item per object.
    objects: frozenset[str]
    # Sessions and scheduled tasks it points at; a candidate whose work Home already shows is dropped.
    refs: frozenset[str] = frozenset()
    agent: tuple[str, str] | None = None
    attachments: tuple[Mapping[str, Any], ...] = ()
    feed_key: str | None = None
    dismiss_key: str | None = None
    # The page an opening item links to (a shared page or report).
    href: str | None = None
    # Records the model writer may read (S1b); never sent to the browser.
    context: Mapping[str, Any] = field(default_factory=dict)

    @property
    def fixed_label_available(self) -> bool:
        """FR21: only types 1 and 3 have fixed labels for when no model text exists."""
        return self.item_type in {"scheduled_result", "agent_new_version"}

    @property
    def opens(self) -> bool:
        """A shared page or report opens instead of filling the composer: its recipient cannot attach it."""
        return self.item_type == "shared_to_you"


def rank_candidates(
    candidates: Iterable[Candidate],
    *,
    excluded_refs: Collection[str],
    dismissed_keys: Collection[str],
    states: Mapping[str, TimelineItemState],
) -> list[Candidate]:
    """Drop finished, dismissed and already-shown work, then order by tier and newest first."""
    excluded = frozenset(excluded_refs)
    dismissed = frozenset(dismissed_keys)
    eligible: list[Candidate] = []
    for candidate in candidates:
        state = states.get(candidate.key)
        if state is not None and (state.done_at or state.dismissed_at):
            continue
        if candidate.key in dismissed or (candidate.dismiss_key and candidate.dismiss_key in dismissed):
            continue
        if candidate.refs & excluded:
            continue
        eligible.append(candidate)
    # When a repeated task and a recent output point at the same work, the repeated task wins.
    repeated = frozenset().union(*(item.objects for item in eligible if item.item_type == "repeat_task"))
    eligible = [item for item in eligible if item.item_type != "continue_output" or not item.objects & repeated]
    eligible.sort(key=lambda item: item.occurred_at, reverse=True)
    eligible.sort(key=lambda item: _TIER[item.item_type])
    return eligible
