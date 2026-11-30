"""Sandbox runtime policy with a server-owned Team snapshot."""

from __future__ import annotations

import os
from contextvars import ContextVar
from dataclasses import dataclass

MIN_SANDBOX_OUTPUT_BYTES = 1024 * 1024
DEFAULT_SANDBOX_OUTPUT_BYTES = 100 * 1024 * 1024
MAX_SANDBOX_OUTPUT_BYTES = 2 * 1024**3
SANDBOX_STREAM_THRESHOLD_BYTES = 60 * 1024 * 1024


@dataclass(frozen=True)
class SandboxExecutionPolicy:
    default_timeout_s: int
    max_timeout_s: int
    max_output_bytes: int = DEFAULT_SANDBOX_OUTPUT_BYTES


sandbox_execution_policy: ContextVar[SandboxExecutionPolicy | None] = ContextVar("sandbox_execution_policy", default=None)


def _seconds(name: str, default: int) -> int:
    try:
        value = int(os.environ.get(name, str(default)))
    except ValueError:
        return default
    return value if value > 0 else default


def deployment_sandbox_max_timeout_s() -> int:
    return max(5, _seconds("BOWHEAD_SANDBOX_MAX_TIMEOUT", 600))


def sandbox_max_timeout_s() -> int:
    policy = sandbox_execution_policy.get()
    return min(policy.max_timeout_s, deployment_sandbox_max_timeout_s()) if policy else deployment_sandbox_max_timeout_s()


def sandbox_default_timeout_s() -> int:
    policy = sandbox_execution_policy.get()
    if policy:
        return min(sandbox_max_timeout_s(), policy.default_timeout_s)
    return deployment_sandbox_default_timeout_s()


def sandbox_output_max_bytes() -> int:
    policy = sandbox_execution_policy.get()
    return policy.max_output_bytes if policy else DEFAULT_SANDBOX_OUTPUT_BYTES


def deployment_sandbox_default_timeout_s() -> int:
    return min(deployment_sandbox_max_timeout_s(), max(5, _seconds("BOWHEAD_SANDBOX_DEFAULT_TIMEOUT_S", 120)))


def skill_wall_timeout_s() -> int:
    return max(30, _seconds("BOWHEAD_SKILL_WALL_TIMEOUT_S", deployment_sandbox_max_timeout_s() + 60))
