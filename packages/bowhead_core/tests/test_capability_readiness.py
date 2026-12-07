"""Readiness of built-in Tools: one resolver for the Tools page, the Plugins page and the Agent editor."""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from bowhead_core.agents._generated.tool_names import WECOM_NOTIFY
from bowhead_core.capability_resolver import (
    resolve_capability_readiness,
    resolve_unconfigured_capability_tools,
    team_unavailable_tools,
)

from bowhead_core import builtin_tool_grants, capability_resolver


class _Registry:
    def __init__(self, missing: set[str]) -> None:
        self.missing = missing

    def has(self, name: str) -> bool:
        return name not in self.missing


class _Store:
    db_path = "core.db"

    async def get_team_builtin_tool(self, _team_id: str, _provider: str):
        return SimpleNamespace(id="ibt_google", status="enabled")

    async def get_team_email_config_decrypted(self, _team_id: str):
        return None  # no team mail service


class _NoGrants:
    def __init__(self, _db_path: str) -> None:
        pass

    async def get(self, _tool_id: str, _user_id: str):
        return None


def _runtime() -> SimpleNamespace:
    async def no_search(_team_id):
        return None

    async def media_lookup_fails(_team_id):
        raise RuntimeError("settings unreadable")

    async def tavily(_team_id):
        return object()

    return SimpleNamespace(
        team_search_resolver=no_search,
        team_media_resolver=media_lookup_fails,
        team_tavily_resolver=tavily,
        tool_registry=_Registry({"web_crawl"}),
        user_store=_Store(),
    )


@pytest.fixture(autouse=True)
def _deployment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("FEATURE_GOOGLE_WORKSPACE", "1")
    monkeypatch.setenv("FEATURE_TAVILY_TOOLS", "1")
    monkeypatch.setattr(capability_resolver, "ToolRegistry", _Registry)
    monkeypatch.setattr(builtin_tool_grants, "BuiltinToolGrantStore", _NoGrants)


async def test_readiness_names_why_each_tool_cannot_run() -> None:
    readiness = await resolve_capability_readiness(_runtime(), "team_a", user_id="user_a")
    state = {name: (item.state, item.reason) for name, item in readiness.items()}
    assert state["web_search"] == ("needs_team_setup", "search_not_configured")
    assert state["send_email"] == ("needs_team_setup", "email_service_not_configured")
    assert state[WECOM_NOTIFY] == ("needs_team_setup", "wecom_not_ready")
    assert state["web_crawl"] == ("not_in_deployment", "tool_not_registered")
    assert state["web_extract"] == ("ready", None)
    # A failed lookup is not reported as ready.
    assert state["image_generate"] == ("unknown", "readiness_lookup_failed")
    # The team connection is on, but this person has not signed in to Google.
    assert state["google_doc_write"] == ("needs_my_setup", "google_not_connected")
    assert state["bi_query"] == ("ready", None)
    assert {"web_search", "send_email", "web_crawl", WECOM_NOTIFY} <= team_unavailable_tools(readiness)
    assert not {"image_generate", "google_doc_write", "bi_query"} & team_unavailable_tools(readiness)


async def test_tools_a_deployment_switch_leaves_out_are_not_in_deployment(monkeypatch: pytest.MonkeyPatch) -> None:
    """The switches each Tool's registration reads; the editors hide the same set (deployment_switched_off_tools)."""
    monkeypatch.setenv("FEATURE_TAVILY_TOOLS", "0")
    monkeypatch.setenv("BOWHEAD_WEB_FETCH", "0")
    monkeypatch.setenv("FEATURE_KNOWLEDGE_MANAGEMENT_PLUGIN", "0")
    readiness = await resolve_capability_readiness(_runtime(), "team_a")
    for name in ("web_extract", "web_map", "web_crawl", "web_deep_research", "web_fetch", "kb_add_file"):
        if name in readiness:
            assert (readiness[name].state, readiness[name].reason) == ("not_in_deployment", "feature_off"), name
    assert {"web_extract", "web_fetch"} <= capability_resolver.deployment_switched_off_tools()


async def test_readiness_without_a_person_checks_team_and_deployment_only() -> None:
    readiness = await resolve_capability_readiness(_runtime(), "team_a")
    assert readiness["google_doc_write"].state == "ready"


async def test_the_model_keeps_todays_tool_set() -> None:
    """Readiness adds reasons; the set hidden from the model is unchanged (no email, failed lookups stay offered)."""
    hidden = await resolve_unconfigured_capability_tools(_runtime(), "team_a")
    assert "web_search" in hidden and WECOM_NOTIFY in hidden
    assert "send_email" not in hidden and "image_generate" not in hidden
