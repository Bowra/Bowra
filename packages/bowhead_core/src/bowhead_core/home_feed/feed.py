"""动态 (Feed): card kinds, filters, the paging cursor and the merge of adapter results (tech design §3 and §5).

Each adapter reads one kind of existing record for one reader and returns ``FeedEvent`` values, one per card,
already checked for that reader. Space files are grouped inside their adapter (one card per uploader and local
day), so a group is a single event and never splits across pages. The page merges every selected adapter's
events newest first and cuts after ``limit``; the cursor is the ``(occurred_at, key)`` of the last card taken.
"""

from __future__ import annotations

import base64
import binascii
import json
import os
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Literal

if TYPE_CHECKING:
    from collections.abc import Iterable, Mapping

FeedKind = Literal[
    "scheduled_run",
    "scheduled_alert",
    "shared_to_you",
    "agent_new_version",
    "space_files",
    "kb_shared_to_space",
    "team_agent_or_skill",
    "team_tool",
    "member_joined",
]
FeedFilter = Literal["all", "mine", "capabilities", "files", "people"]
WhyCode = Literal["your_task", "shared_with_you", "used_agent", "in_space", "shared_to_space", "team_available", "in_team"]

# FR24/FR26: each chip shows the kinds of one group of the card table.
_GROUPS: dict[FeedFilter, tuple[FeedKind, ...]] = {
    "mine": ("scheduled_run", "scheduled_alert", "shared_to_you", "agent_new_version"),
    "capabilities": ("team_agent_or_skill", "team_tool"),
    "files": ("space_files", "kb_shared_to_space"),
    "people": ("member_joined",),
}
FILTER_KINDS: dict[FeedFilter, tuple[FeedKind, ...]] = {"all": tuple(kind for kinds in _GROUPS.values() for kind in kinds), **_GROUPS}
KIND_FILTER: dict[FeedKind, FeedFilter] = {kind: name for name, kinds in _GROUPS.items() for kind in kinds}

# FR28: cards whose button fills Home but whose key no timeline type builds. Their click and the message sent from
# them are recorded like a timeline item's, under the card's kind, so the card can say 已接着做. The other fill
# cards share their key with a timeline type (run, release, upload).
_FOLLOW_KEY_KINDS: dict[str, FeedKind] = {"agent": "team_agent_or_skill", "kbshare": "kb_shared_to_space"}


def follow_kind_for_key(key: str) -> FeedKind | None:
    """The kind of a fill card whose key only 动态 builds, or ``None``."""
    prefix, separator, rest = key.partition(":")
    if not separator or not rest.strip():
        return None
    return _FOLLOW_KEY_KINDS.get(prefix)


_TRUTHY = {"1", "true", "yes", "on"}

Cursor = tuple[str, str]


def home_feed_enabled() -> bool:
    """FEATURE_HOME_FEED (default off; rollout register: Home and Feed)."""
    return os.environ.get("FEATURE_HOME_FEED", "0").strip().lower() in _TRUTHY


# The pin (PRD FR1–FR4): which page a browser tab opens first, stored per account in user_settings.
LANDING_PAGE_KEY = "home_landing_page"
LANDING_PAGES = frozenset({"home", "feed"})
# The once-per-account card that explains the pin; "dismissed" after 知道了.
LANDING_INTRO_KEY = "home_landing_intro"
LANDING_INTRO_VALUES = frozenset({"dismissed"})


def normalize_time(value: str) -> str | None:
    """One ISO-8601 UTC form for every source table, so string order is time order across kinds."""
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (AttributeError, ValueError):
        return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=UTC)
    return moment.astimezone(UTC).isoformat()


@dataclass(frozen=True, slots=True)
class FeedAction:
    """A card's one button. ``prefill`` fills the Home composer; ``open`` opens a page; ``agent`` starts using an Agent."""

    kind: Literal["prefill", "open", "agent"]
    href: str | None = None
    agent_id: str | None = None
    agent_label: str | None = None


@dataclass(frozen=True, slots=True)
class FeedEvent:
    key: str
    kind: FeedKind
    occurred_at: str
    actor_user_id: str | None
    object_kind: str
    object_id: str
    label: str
    why: WhyCode
    params: Mapping[str, str | int] = field(default_factory=dict)
    # File names of a grouped card, for its sentence and its prefilled message.
    names: tuple[str, ...] = ()
    count: int = 1
    action: FeedAction | None = None

    @property
    def position(self) -> Cursor:
        return (self.occurred_at, self.key)


def encode_cursor(position: Cursor) -> str:
    raw = json.dumps({"t": position[0], "k": position[1]}, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def decode_cursor(value: str) -> Cursor:
    """The position a ``next_before`` names; ``ValueError`` when it is not one this module wrote."""
    try:
        padded = value + "=" * (-len(value) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded.encode()))
    except (binascii.Error, ValueError, UnicodeDecodeError) as exc:
        raise ValueError("feed cursor is not valid") from exc
    if not isinstance(data, dict) or not isinstance(data.get("t"), str) or not isinstance(data.get("k"), str):
        raise ValueError("feed cursor is not valid")
    moment = normalize_time(data["t"])
    if moment is None or not data["k"]:
        raise ValueError("feed cursor is not valid")
    return (moment, data["k"])


def newest_first(events: Iterable[FeedEvent]) -> list[FeedEvent]:
    """Newest first, one card per key (an adapter may repeat a key it reads twice)."""
    unique: dict[str, FeedEvent] = {}
    for event in events:
        unique.setdefault(event.key, event)
    return sorted(unique.values(), key=lambda event: event.position, reverse=True)


def page(events: Iterable[FeedEvent], *, before: Cursor | None, limit: int) -> tuple[list[FeedEvent], bool]:
    """The ``limit`` newest cards older than ``before``, and whether older ones remain."""
    ordered = [event for event in newest_first(events) if before is None or event.position < before]
    return ordered[:limit], len(ordered) > limit


def through(events: Iterable[FeedEvent], key: str) -> list[FeedEvent] | None:
    """Every card from the newest through the one with ``key``; ``None`` when that card is not among them."""
    ordered = newest_first(events)
    for index, event in enumerate(ordered):
        if event.key == key:
            return ordered[: index + 1]
    return None
