"""Plugin section of the Agent authoring catalog (capability-center tech design §6)."""

from __future__ import annotations

from bowhead_core.authoring_plugin_catalog import builtin_plugin_entries, team_plugin_entries


def _builtin(**kwargs):
    defaults = {"unconfigured": frozenset()}
    return {item["name"]: item for item in builtin_plugin_entries(**{**defaults, **kwargs})}


def test_builtin_plugin_spanish_copy_is_complete_without_mutating_revisions():
    from bowhead_core.system_plugins import builtin_plugin_listing, builtin_plugins

    plugins = [plugin for plugin in builtin_plugins() if plugin.family == "general"]
    for plugin in plugins:
        original = plugin.model_dump()
        listing = builtin_plugin_listing(plugin)
        assert set(listing["es-ES"]) == {"name", "description", "use_when", "example"}
        assert all(listing["es-ES"].values())
        assert plugin.model_dump() == original
    assert _builtin()["data-analysis"]["listing"]["es-ES"]["name"] == "Análisis de datos"


def test_builtin_plugins_report_why_they_cannot_be_selected():
    entries = _builtin()
    assert entries["designs"]["selectable"] is True and entries["knowledge-base"]["selectable"] is True
    assert "my_disabled" not in entries["designs"]
    assert entries["email"]["selectable"] is True and entries["google-delivery"]["selectable"] is True
    assert entries["settings-space-metadata"]["locked_reason"] == "settings_assistant_only"
    assert entries["web-research"]["selectable"] is True


def test_readiness_needs_at_least_one_available_tool():
    entries = _builtin(unconfigured=frozenset({"image_generate", "web_search", "web_crawl"}))
    assert entries["image-generation"]["ready"] is False
    assert entries["image-generation"]["locked_reason"] == "not_ready"
    # Web research still works with the remaining Tools, so it stays ready and lists what is missing.
    assert entries["web-research"]["ready"] is True
    assert entries["web-research"]["unavailable_tools"] == ["web_crawl", "web_search"]


def test_team_plugins_follow_their_status():
    plugins = [
        {"id": "tcap_a", "name": "A", "description": "", "status": "active", "revision": 3, "tool_refs": ["web_map"], "skill_grants": [{}]},
        {"id": "tcap_b", "name": "B", "description": "", "status": "disabled", "revision": 1, "tool_refs": ["web_map"], "skill_grants": []},
    ]
    entries = {item["id"]: item for item in team_plugin_entries(plugins, unconfigured=frozenset())}
    assert entries["tcap_a"]["version"] == 3 and entries["tcap_a"]["skill_count"] == 1
    assert entries["tcap_a"]["locked_reason"] is None and "my_disabled" not in entries["tcap_a"]
    assert entries["tcap_b"]["locked_reason"] == "disabled_by_team"


def test_a_plugin_whose_tools_this_deployment_lacks_is_marked_not_in_deployment():
    """Nobody can set it up here, so pickers hide it; a Plugin with some Tools left still offers them."""
    absent = frozenset({"google_doc_write", "google_sheet_write", "google_slides_write"})
    entries = _builtin(unconfigured=absent, absent=absent)
    assert (entries["google-delivery"]["locked_reason"], entries["google-delivery"]["selectable"]) == ("not_in_deployment", False)
    assert entries["email"]["locked_reason"] is None


def test_a_plugin_lists_only_the_tools_this_deployment_runs():
    """Pickers show what a Plugin brings from this list, so a Tool the deployment leaves out is not in it."""
    from bowhead_core.web_tavily_tools import TAVILY_TOOL_NAMES

    absent = frozenset(TAVILY_TOOL_NAMES)
    web = _builtin(unconfigured=frozenset(), absent=absent)["web-research"]
    assert web["tools"] and not set(web["tools"]) & absent
    assert web["locked_reason"] is None
    # Readiness and the team switches are read on the Tools that remain.
    assert _builtin(absent=absent, team_off=frozenset(web["tools"]))["web-research"]["locked_reason"] == "tools_disabled_by_team"
    team = {
        item["id"]: item
        for item in team_plugin_entries(
            [
                {"id": "tcap_mixed", "status": "active", "tool_refs": ["web_map", "web_search"], "skill_grants": []},
                {"id": "tcap_gone", "status": "active", "tool_refs": ["web_map"], "skill_grants": []},
                {"id": "tcap_skill", "status": "active", "tool_refs": ["web_map"], "skill_grants": [{"skill_ref": {"id": "s"}}]},
            ],
            unconfigured=frozenset(),
            absent=frozenset({"web_map"}),
        )
    }
    assert (team["tcap_mixed"]["tools"], team["tcap_mixed"]["locked_reason"]) == (["web_search"], None)
    assert (team["tcap_gone"]["tools"], team["tcap_gone"]["locked_reason"]) == ([], "not_in_deployment")
    # Its Skills still give a run something.
    assert team["tcap_skill"]["locked_reason"] is None


def test_a_plugin_whose_tools_the_team_turned_off_is_locked_for_that_reason():
    """Selecting it would add nothing a run can use; like a disabled Plugin, only administrators see it."""
    entries = _builtin(team_off=frozenset({"image_generate", "template_document_submit"}))
    assert (entries["image-generation"]["locked_reason"], entries["image-generation"]["selectable"]) == ("tools_disabled_by_team", False)
    assert entries["image-generation"]["team_disabled"] is True
    # A built-in Plugin that brings Skills contributes nothing either once its Tools are all off.
    assert entries["document-authoring"]["locked_reason"] == "tools_disabled_by_team"
    # Some Tools still on: the Plugin stays selectable.
    assert _builtin(team_off=frozenset({"web_search"}))["web-research"]["locked_reason"] is None
    team = {
        item["id"]: item
        for item in team_plugin_entries(
            [
                {"id": "tcap_off", "status": "active", "tool_refs": ["web_search"], "skill_grants": []},
                {"id": "tcap_skill", "status": "active", "tool_refs": ["web_search"], "skill_grants": [{"skill_ref": {"id": "s"}}]},
            ],
            unconfigured=frozenset(),
            team_off=frozenset({"web_search"}),
        )
    }
    assert team["tcap_off"]["locked_reason"] == "tools_disabled_by_team"
    # A Plugin that still brings a Skill is not empty.
    assert team["tcap_skill"]["locked_reason"] is None
