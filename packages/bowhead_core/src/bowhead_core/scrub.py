"""Credential scrubbing — neutral low-level helper (cca PRD §6.2 / ④f).

A best-effort denylist that strips credential-shaped substrings from any string
that may reach the LLM / logs / ctx. It lives in its OWN dependency-free module so
the cred-leak chokepoints can share ONE implementation without import cycles:
``openapi_tool_source`` (engine error text), ``team_tool_registry_view``
(isError bridge), and ``tool_registry.execute()`` (the funnel where EVERY tool's
raised-exception text becomes ``invocation.error`` — native / MCP / team-created).

Scope (cca engine security disposition): this is the BEST-EFFORT layer. A regex
denylist of credential SHAPES is irreducibly incomplete — the STRUCTURAL guarantees
(error paths echo only bounded safe fields; injected auth headers are scrubbed) are
what's gate-able. Scrub is the belt-and-suspenders net on top.

``scrub`` is for error and diagnostic text. Its keyword rules remove the word after "token",
"password", "Basic" and similar words, so ordinary prose loses words ("a Basic AI step",
"a token per request"). Tool results, tool metadata and model-written text therefore do not go
through it: what a service returns has only the credentials Bowhead sent removed, by exact value
(``sent_credentials`` + ``redact_values``).
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from typing import Any

_SCRUB_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"(?i)bearer\s+\S+"), "Bearer [redacted]"),  # \S+ catches base64url JWTs (+/=)
    # Basic auth: the keyword pattern below stops at the space before the b64, so the
    # base64 user:pass would leak (re-review #1) — redact "Basic <b64>" as a whole.
    (re.compile(r"(?i)basic\s+[A-Za-z0-9+/=_-]+"), "Basic [redacted]"),
    # sk-… incl. dashed modern formats (sk-proj-…, sk-ant-api03-…); ._- in the class so
    # the run doesn't stop at the first dash and leak the rest (re-review #sk-dashed).
    (re.compile(r"sk-[A-Za-z0-9][A-Za-z0-9._-]{6,}"), "[redacted-key]"),
    # `auth[_-]?key` added (ws-datarc-decouple R7.5): the datarc connection secret is named
    # `auth_key`; without it `{'auth_key': '<secret>'}` dict-reprs / `auth_key=<secret>` query
    # strings leaked (the `api[_-]?key` branch doesn't match "auth_key"). Value-independent —
    # the datarc key is opaque (no prefix), so we key off the field name, not a key shape.
    (
        re.compile(
            r"(?i)(authorization|auth[_-]?key|api[_-]?key|access[_-]?token|token|secret|password)"
            r"([\"'\s:=]+)[^\s\"',&]+"
        ),
        r"\1\2[redacted]",
    ),
    (re.compile(r"://[^/@\s]+@"), "://[redacted]@"),  # userinfo in URLs
]


def scrub(s: str) -> str:
    """Strip credential-shaped substrings from any string that may reach the LLM /
    logs / ctx (PRD §6.2). The executor never echoes upstream URL / body / headers,
    but error templates + exception text pass through here; ④f re-applies this at
    the ``tool_registry.execute()`` chokepoint for raised paths (belt-and-suspenders)."""
    for pat, repl in _SCRUB_PATTERNS:
        s = pat.sub(repl, s)
    return s


# Request headers that carry no credential, so their values are never treated as one.
_NON_CREDENTIAL_HEADERS = frozenset({"accept", "accept-encoding", "content-type", "user-agent", "host", "mcp-protocol-version"})


def sent_credentials(headers: Mapping[str, str]) -> list[str]:
    """The credential values a request carried: each header value, and the token after a scheme or
    prefix (``Bearer <token>``, ``ApiKey <key>`` give both forms). Longest first, so a whole header
    value is replaced before its token."""
    values: set[str] = set()
    for name, value in headers.items():
        if not isinstance(value, str) or name.lower() in _NON_CREDENTIAL_HEADERS:
            continue
        value = value.strip()
        if not value:
            continue
        values.add(value)
        _, _, token = value.partition(" ")
        if token.strip():
            values.add(token.strip())
    return sorted(values, key=lambda secret: (-len(secret), secret))


def redact_values(value: Any, secrets: Iterable[str]) -> Any:
    """Replace every exact occurrence of each secret in the strings of ``value`` (a string, or
    lists and dicts of them, keys included) with ``[redacted]``. Everything else is kept as is."""
    secrets = [secret for secret in secrets if secret]
    if not secrets:
        return value

    def walk(node: Any) -> Any:
        if isinstance(node, str):
            for secret in secrets:
                if secret in node:
                    node = node.replace(secret, "[redacted]")
            return node
        if isinstance(node, list):
            return [walk(item) for item in node]
        if isinstance(node, tuple):
            return tuple(walk(item) for item in node)
        if isinstance(node, dict):
            return {walk(key): walk(item) for key, item in node.items()}
        return node

    return walk(value)
