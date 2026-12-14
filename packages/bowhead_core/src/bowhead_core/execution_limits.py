"""Team sandbox and HTML limits, independent of agent loop feature switches."""

from __future__ import annotations

import json
import logging
import os
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import asdict, dataclass, field
from typing import Any

from bowhead_skill.execution_policy import (
    DEFAULT_SANDBOX_OUTPUT_BYTES,
    MAX_SANDBOX_OUTPUT_BYTES,
    MIN_SANDBOX_OUTPUT_BYTES,
    SandboxExecutionPolicy,
    deployment_sandbox_default_timeout_s,
    deployment_sandbox_max_timeout_s,
    sandbox_execution_policy,
    skill_wall_timeout_s,
)

from bowhead_core.html_preview_policy import MAX_HTML_PREVIEW_BYTES, deployment_html_preview_bytes, html_preview_policy

logger = logging.getLogger(__name__)
SETTINGS_KEY = "execution_limits"
MIN_MEMBER_STORAGE_GIB = 1
MAX_MEMBER_STORAGE_GIB = 1024**2
MEMBER_STORAGE_FIELDS = {"pro": "member_storage_pro_gib", "ultra": "member_storage_ultra_gib"}


def _storage_gib(value: Any) -> int | None:
    return value if type(value) is int and MIN_MEMBER_STORAGE_GIB <= value <= MAX_MEMBER_STORAGE_GIB else None


def deployment_member_storage_gib(tier: str) -> int:
    default = 50 if tier == "ultra" else 10
    try:
        return _storage_gib(int(os.environ.get(f"BOWHEAD_MEMBER_STORAGE_{tier.upper()}_GIB", str(default)))) or default
    except ValueError:
        return default


@dataclass(frozen=True)
class ExecutionLimits:
    sandbox_default_timeout_s: int = field(
        metadata={"unit": "seconds", "description": "Default sandbox execution duration in seconds; cannot exceed the Team maximum."}
    )
    sandbox_max_timeout_s: int = field(
        metadata={"unit": "seconds", "description": "Maximum sandbox execution duration in seconds, bounded by the deployment ceiling."}
    )
    html_max_bytes: int = field(
        metadata={
            "unit": "bytes",
            "description": "Maximum bytes in a delivered HTML artifact, shared by server delivery and browser preview. Includes embedded images and data; larger or structurally complex reports use more browser memory and processing time.",
        }
    )
    sandbox_output_max_bytes: int = field(
        default=DEFAULT_SANDBOX_OUTPUT_BYTES,
        metadata={
            "unit": "bytes",
            "description": "Maximum bytes per generated sandbox file. Applies to every format. A format-specific storage or preview limit may be lower.",
        },
    )
    member_storage_pro_gib: int | None = field(
        default=None,
        metadata={
            "unit": "gibibytes",
            "description": "Total retained file storage per Pro member across this Team in GiB. Includes uploads, generated files, retained versions and Trash. Null inherits the deployment default.",
        },
    )
    member_storage_ultra_gib: int | None = field(
        default=None,
        metadata={
            "unit": "gibibytes",
            "description": "Total retained file storage per Ultra member across this Team in GiB. Includes uploads, generated files, retained versions and Trash. Null inherits the deployment default.",
        },
    )

    def member_storage_gib(self, tier: str) -> int:
        override = self.member_storage_ultra_gib if tier == "ultra" else self.member_storage_pro_gib
        return override if override is not None else deployment_member_storage_gib(tier)

    def to_json(self) -> str:
        return json.dumps(asdict(self), sort_keys=True, separators=(",", ":"))


def sandbox_ceiling_s() -> int:
    """Leave transport/cleanup time inside an explicitly shorter host deadline."""
    return max(5, min(deployment_sandbox_max_timeout_s(), skill_wall_timeout_s() - 60))


def defaults() -> ExecutionLimits:
    maximum = sandbox_ceiling_s()
    return ExecutionLimits(min(maximum, deployment_sandbox_default_timeout_s()), maximum, deployment_html_preview_bytes())


class ExecutionLimitsInvalid(ValueError):
    def __init__(self, field: str, minimum: int, maximum: int) -> None:
        self.field, self.minimum, self.maximum = field, minimum, maximum
        super().__init__(f"{field} must be an integer between {minimum} and {maximum}")


def validate(payload: dict[str, Any]) -> ExecutionLimits:
    def integer(field: str, minimum: int, maximum: int) -> int:
        value = payload.get(field)
        if isinstance(value, bool) or not isinstance(value, int) or not minimum <= value <= maximum:
            raise ExecutionLimitsInvalid(field, minimum, maximum)
        return value

    maximum = integer("sandbox_max_timeout_s", 5, sandbox_ceiling_s())
    storage = {
        key: None if payload.get(key) is None else integer(key, MIN_MEMBER_STORAGE_GIB, MAX_MEMBER_STORAGE_GIB)
        for key in MEMBER_STORAGE_FIELDS.values()
    }
    return ExecutionLimits(
        sandbox_default_timeout_s=integer("sandbox_default_timeout_s", 5, maximum),
        sandbox_max_timeout_s=maximum,
        html_max_bytes=integer("html_max_bytes", 1, MAX_HTML_PREVIEW_BYTES),
        sandbox_output_max_bytes=(
            integer("sandbox_output_max_bytes", MIN_SANDBOX_OUTPUT_BYTES, MAX_SANDBOX_OUTPUT_BYTES)
            if "sandbox_output_max_bytes" in payload
            else DEFAULT_SANDBOX_OUTPUT_BYTES
        ),
        **storage,
    )


def parse_stored(raw: str | None) -> ExecutionLimits:
    fallback = defaults()
    if raw is None:
        return fallback
    try:
        payload = json.loads(raw)
        if payload is None:
            return fallback
        # A reduced deployment ceiling clamps an existing Team value immediately.
        for limit_name in ("sandbox_default_timeout_s", "sandbox_max_timeout_s", "html_max_bytes"):
            if isinstance(payload[limit_name], bool) or not isinstance(payload[limit_name], int) or payload[limit_name] < 1:
                raise ValueError("Invalid stored execution limit")
        maximum = min(sandbox_ceiling_s(), max(5, payload["sandbox_max_timeout_s"]))
        stored_output_limit = payload.get("sandbox_output_max_bytes")
        output_limit = (
            min(stored_output_limit, MAX_SANDBOX_OUTPUT_BYTES)
            if type(stored_output_limit) is int and stored_output_limit >= MIN_SANDBOX_OUTPUT_BYTES
            else fallback.sandbox_output_max_bytes
        )
        return ExecutionLimits(
            min(maximum, max(5, payload["sandbox_default_timeout_s"])),
            maximum,
            min(payload["html_max_bytes"], MAX_HTML_PREVIEW_BYTES),
            output_limit,
            member_storage_pro_gib=_storage_gib(payload.get("member_storage_pro_gib")),
            member_storage_ultra_gib=_storage_gib(payload.get("member_storage_ultra_gib")),
        )
    except (ValueError, TypeError, KeyError):
        logger.warning("execution_limits.stored_value_invalid")
        return fallback


async def load_team_limits(store: Any, team_id: str | None) -> ExecutionLimits:
    if store is None or not team_id:
        return defaults()
    # A failed policy read must not silently replace a saved Team ceiling.
    return parse_stored(await store.get(team_id, SETTINGS_KEY))


@contextmanager
def execution_limits_scope(limits: ExecutionLimits | None) -> Iterator[None]:
    if limits is None:
        yield
        return
    sandbox_token = sandbox_execution_policy.set(
        SandboxExecutionPolicy(limits.sandbox_default_timeout_s, limits.sandbox_max_timeout_s, limits.sandbox_output_max_bytes)
    )
    html_token = html_preview_policy.set(limits.html_max_bytes)
    try:
        yield
    finally:
        html_preview_policy.reset(html_token)
        sandbox_execution_policy.reset(sandbox_token)
