"""Built-in Plugin and Tool state endpoints (Capability Center tech design §8.5, IA P1 tech design §2.3)."""

from __future__ import annotations

import json
import time

import aiosqlite
import httpx2
import jwt
import pytest
from bowhead_core.agents._generated.tool_kinds import USER_VISIBLE_TOOLS
from bowhead_core.system_plugins import latest_builtin_plugin
from bowhead_core.team_settings_store import TeamSettingsStore
from bowhead_core.user_settings_store import UserSettingsStore
from bowhead_core.user_store import UserStore, _id, _now
from bowhead_gateway.main import create_app
from bowhead_gateway.settings import Settings

_SECRET = "test_builtin_resources_secret_32b"


def _client(app, user_id: str) -> httpx2.AsyncClient:
    token = jwt.encode({"sub": user_id, "team_id": "team_a", "iat": int(time.time()), "exp": int(time.time()) + 3600}, _SECRET, algorithm="HS256")
    return httpx2.AsyncClient(
        transport=httpx2.ASGITransport(app=app), base_url="http://gw", cookies={"bowhead_jwt": token}, headers={"Origin": "http://gw"}
    )


@pytest.fixture
async def context(tmp_path, monkeypatch, complete_community_http_installation, initialize_migrated_core_database):
    monkeypatch.setenv("BOWHEAD_JWT_SECRET", _SECRET)
    monkeypatch.setenv("FEATURE_MULTI_TEAM_AUTHZ", "1")
    monkeypatch.setenv("BOWHEAD_EMAIL_VERIFY_REQUIRED", "0")
    monkeypatch.delenv("BOWHEAD_PROD", raising=False)
    path = tmp_path / "bowhead.db"
    initialize_migrated_core_database(path.with_name("bowhead.db"))
    store = UserStore(str(path))
    await store.initialize()
    await complete_community_http_installation(store)
    now = _now()
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute("INSERT INTO teams(id,name,status,created_at) VALUES ('team_a','team_a','active',?)", (now,))
        for user_id, role in (("u_admin", "team_admin"), ("u_member", "member")):
            await db.execute(
                "INSERT INTO users(id,team_id,email,email_verified,password_hash,status,created_at) VALUES (?,'team_a',?,1,'','active',?)",
                (user_id, f"{user_id}@example.com", now),
            )
            await db.execute(
                "INSERT INTO team_members(id,user_id,team_id,role,status,created_at) VALUES (?,?,'team_a',?,'active',?)",
                (_id("om"), user_id, role, now),
            )
        await db.commit()
    app = create_app()
    app.state.settings = Settings()
    app.state.user_store = store
    await complete_community_http_installation(store, app=app)
    app.state.team_settings_store = TeamSettingsStore(str(path))
    app.state.user_settings_store = UserSettingsStore(str(path))
    await app.state.team_settings_store.init()
    await app.state.user_settings_store.init()
    async with _client(app, "u_admin") as admin, _client(app, "u_member") as member:
        yield admin, member, store


async def test_settings_plugin_team_disable_is_admin_only(context):
    admin, member, _store = context
    name = "settings-space-preferences"
    assert (await member.put(f"/api/v1/builtin-plugins/{name}/team-state", json={"disabled": True})).status_code == 403
    response = await admin.put(f"/api/v1/builtin-plugins/{name}/team-state", json={"disabled": True})
    assert response.status_code == 200, response.text
    plugins = {item["name"]: item for item in (await member.get("/api/v1/builtin-plugins")).json()["plugins"]}
    assert plugins[name]["team_disabled"] is True
    assert "team_plugins_my_disabled" not in (await member.get("/api/v1/builtin-plugins")).json()
    assert plugins["data-analysis"]["listing"]["en-US"]["name"] == "Data analysis"
    assert plugins["data-analysis"]["listing"]["es-ES"]["name"] == "Análisis de datos"
    assert plugins["settings-space-preferences"]["version"] == latest_builtin_plugin("settings-space-preferences").version
    assert plugins["designs"]["ready"] is True and plugins["designs"]["unavailable_tools"] == []
    assert (await admin.put("/api/v1/builtin-plugins/nope/team-state", json={"disabled": True})).status_code == 404
    # General built-in Plugins have no switch of their own: their Tools are switched on the Tools page.
    assert (await admin.put("/api/v1/builtin-plugins/web-research/team-state", json={"disabled": True})).status_code == 404
    # Settings Plugins are disabled like any other: the settings assistant refuses their forms.
    cleared = await admin.put("/api/v1/builtin-plugins/settings-space-preferences/team-state", json={"disabled": False})
    assert cleared.status_code == 200, cleared.text


async def test_a_builtin_group_switch_sets_every_tool_of_the_plugin(context):
    admin, member, store = context
    group = "/api/v1/builtin-plugins/web-research/tool-states"
    assert (await member.put(group, json={"enabled": False})).status_code == 403
    turned_off = await admin.put(group, json={"enabled": False})
    assert turned_off.status_code == 200, turned_off.text
    web = set(latest_builtin_plugin("web-research").tools)
    assert set(turned_off.json()["tools"]) == web
    tools = {item["name"]: item for item in (await member.get("/api/v1/builtin-tools")).json()["tools"]}
    assert {name for name in web if name in tools and not tools[name]["enabled"]} == {name for name in web if name in tools}
    assert tools["bi_query"]["enabled"] is True
    plugins = {item["name"]: item for item in (await member.get("/api/v1/builtin-plugins")).json()["plugins"]}
    assert plugins["web-research"]["tools_disabled_by_team"] is True and plugins["web-research"]["team_disabled"] is False
    assert (await admin.put(group, json={"enabled": True})).status_code == 200
    tools = {item["name"]: item for item in (await member.get("/api/v1/builtin-tools")).json()["tools"]}
    assert all(tools[name]["enabled"] for name in web if name in tools)
    # Turning a group with an external-write Tool back on asks for the same acknowledgement as the Tool.
    assert (await admin.put("/api/v1/builtin-plugins/email/tool-states", json={"enabled": False})).status_code == 200
    assert (await admin.put("/api/v1/builtin-plugins/email/tool-states", json={"enabled": True})).status_code == 422
    accepted = await admin.put("/api/v1/builtin-plugins/email/tool-states", json={"enabled": True, "acknowledge_risk": True})
    assert accepted.status_code == 200, accepted.text
    for name in ("settings-space-preferences", "nope"):
        assert (await admin.put(f"/api/v1/builtin-plugins/{name}/tool-states", json={"enabled": False})).status_code == 404
    async with (
        aiosqlite.connect(store.db_path) as db,
        db.execute(
            "SELECT COUNT(*) FROM admin_audit_log WHERE target_id='builtin_tool_states' AND payload_json LIKE '%builtin_plugin:web-research%'"
        ) as cursor,
    ):
        assert (await cursor.fetchone())[0] == 2


async def test_high_risk_tool_needs_acknowledgement_to_turn_on(context):
    admin, member, _store = context
    tools = {item["name"]: item for item in (await member.get("/api/v1/builtin-tools")).json()["tools"]}
    # Tools this deployment does not offer (the Google writes while FEATURE_GOOGLE_WORKSPACE is off, the Tavily web
    # Tools while FEATURE_TAVILY_TOOLS is off) are not listed.
    google = {"google_doc_write", "google_sheet_write", "google_slides_write"}
    assert set(tools) == USER_VISIBLE_TOOLS - google - {"web_extract", "web_map", "web_crawl", "web_deep_research"}
    # Only built-in helpers use these; the Tools page labels them and no editor offers them.
    assert (tools["get_current_user"]["agent_selectable"], tools["skill_save_generated"]["agent_selectable"]) == (False, False)
    assert tools["web_search"]["agent_selectable"] is True
    # The Plugins page says the Google delivery Plugin is not provided here, instead of a bare "not ready".
    plugins = {item["name"]: item for item in (await member.get("/api/v1/builtin-plugins")).json()["plugins"]}
    assert (plugins["google-delivery"]["not_in_deployment"], plugins["google-delivery"]["ready"]) == (True, False)
    assert plugins["email"]["not_in_deployment"] is False
    # High-risk Tools stay enabled by default until per-call confirmation ships (option A).
    assert {key: tools["send_email"][key] for key in ("name", "risk", "enabled")} == {"name": "send_email", "risk": "external_write", "enabled": True}
    # The team has no mail service yet, so the page can say what send_email needs.
    assert tools["send_email"]["readiness"] == {"state": "needs_team_setup", "reason": "email_service_not_configured"}
    assert tools["web_search"]["enabled"] is True
    turned_off = await admin.put("/api/v1/builtin-tools/send_email/team-state", json={"enabled": False})
    assert turned_off.status_code == 200, turned_off.text
    refused = await admin.put("/api/v1/builtin-tools/send_email/team-state", json={"enabled": True})
    assert refused.status_code == 422
    accepted = await admin.put("/api/v1/builtin-tools/send_email/team-state", json={"enabled": True, "acknowledge_risk": True})
    assert accepted.status_code == 200, accepted.text
    # "Always confirm" was removed: the field is refused, and a stored value is ignored.
    stale = await admin.put("/api/v1/builtin-tools/send_email/team-state", json={"enabled": True, "always_confirm": True, "acknowledge_risk": True})
    assert stale.status_code == 422
    tools = {item["name"]: item for item in (await member.get("/api/v1/builtin-tools")).json()["tools"]}
    assert {key: tools["send_email"][key] for key in ("name", "risk", "enabled")} == {"name": "send_email", "risk": "external_write", "enabled": True}
    assert (await member.put("/api/v1/builtin-tools/web_search/team-state", json={"enabled": False})).status_code == 403
    # A Plugin whose only Tool the team turns off says so on the Plugins page.
    assert (await admin.put("/api/v1/builtin-tools/image_generate/team-state", json={"enabled": False})).status_code == 200
    plugins = {item["name"]: item for item in (await member.get("/api/v1/builtin-plugins")).json()["plugins"]}
    assert plugins["image-generation"]["tools_disabled_by_team"] is True
    assert plugins["web-research"]["tools_disabled_by_team"] is False
    assert (await admin.put("/api/v1/builtin-tools/skill_read/team-state", json={"enabled": False})).status_code == 404


async def test_impact_preview_is_admin_only_and_runs_on_the_real_schema(context):
    admin, member, _store = context
    assert (await member.get("/api/v1/resources/impact", params={"kind": "builtin_tool", "id": "send_email"})).status_code == 403
    response = await admin.get("/api/v1/resources/impact", params={"kind": "builtin_tool", "id": "send_email"})
    assert response.status_code == 200, response.text
    assert response.json() == {
        "kind": "builtin_tool",
        "id": "send_email",
        "system_agents": [{"name": "lead"}],
        "team_agents": [],
        "disabled_team_agents": [],
        "scheduled_tasks": [],
    }
    assert (await admin.get("/api/v1/resources/impact", params={"kind": "builtin_plugin", "id": "nope"})).status_code == 404
    assert (await admin.get("/api/v1/resources/impact", params={"kind": "skill", "id": "x"})).status_code == 422


async def test_usage_detail_is_admin_only_and_runs_on_the_real_schema(context):
    admin, member, _store = context
    params = {"kind": "builtin_tool", "id": "send_email"}
    assert (await member.get("/api/v1/resources/usage", params=params)).status_code == 403
    response = await admin.get("/api/v1/resources/usage", params=params)
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-store"
    body = response.json()
    assert [(row["id"], row["kind"], row["href"], row["owner_name"], row["runs_30d"]) for row in body["agents"]] == [
        ("system:lead", "system", "/agents/manage/builtin/lead/", None, 0)
    ]
    assert body["schedules"] == []
    assert body["totals"] == {"team_agents": 0, "system_agents": 1, "scheduled_tasks": 0, "runs_30d": 0, "last_run_at": None}
    plugin = (await admin.get("/api/v1/resources/usage", params={"kind": "builtin_plugin", "id": "web-research"})).json()
    assert all(row["via"] == {"kind": "builtin"} for row in plugin["agents"])
    assert (await admin.get("/api/v1/resources/usage", params={"kind": "team_plugin", "id": "tcap_missing"})).status_code == 404
    assert (await admin.get("/api/v1/resources/usage", params={"kind": "skill", "id": "x"})).status_code == 422


async def test_builtin_plugins_name_their_skill_grants(context):
    admin, _member, _store = context
    plugins = {item["name"]: item for item in (await admin.get("/api/v1/builtin-plugins")).json()["plugins"]}
    assert sorted(plugins["document-authoring"]["skill_ids"]) == ["builtin:docx-authoring", "builtin:pptx-authoring"]
    assert plugins["web-research"]["skill_ids"] == []


async def test_usage_summary_is_admin_only_and_matches_the_impact_preview(context):
    admin, member, _store = context
    assert (await member.get("/api/v1/resources/usage-summary")).status_code == 403
    response = await admin.get("/api/v1/resources/usage-summary")
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-store"
    summary = response.json()
    assert set(summary) == {"builtin_tools", "builtin_plugins", "team_plugins", "external_tools", "connections"}
    assert summary["builtin_tools"]["send_email"] == {"team_agents": 0, "disabled_team_agents": 0, "system_agents": 1, "scheduled_tasks": 0}
    assert "web-research" in summary["builtin_plugins"]


async def _seed_agent(store, agent_id: str, owner: str, status: str, definition: dict) -> None:
    now = _now()
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute(
            """INSERT INTO team_subagent(id,team_id,name,display_name,description,system_prompt,tool_refs_json,
               skills_json,visibility,created_by,owner_user_id,status,created_at,updated_at)
               VALUES (?,'team_a',?,?,'','','[]','[]','private',?,?,?,?,?)""",
            (agent_id, agent_id, agent_id.title(), owner, owner, status, now, now),
        )
        await db.execute(
            """INSERT INTO team_subagent_revision(id,team_id,subagent_id,sequence,revision_kind,definition_json,listing_json,
               definition_hash,dependency_fingerprint,capability_fingerprint,risk_compiler_version,risk_json,created_by,created_at)
               VALUES (?,'team_a',?,1,'imported_baseline',?,'{}',?,?,?,'seed','{"level":"low"}',?,?)""",
            (f"arv_{agent_id}", agent_id, json.dumps(definition), *[f"sha256:{digit * 64}" for digit in "abc"], owner, now),
        )
        await db.execute("UPDATE team_subagent SET live_revision_id=? WHERE id=?", (f"arv_{agent_id}", agent_id))
        await db.commit()


async def test_usage_lists_disabled_agents_apart_and_links_only_what_the_viewer_may_open(context):
    admin, _member, store = context
    await _seed_agent(store, "osa_mine", "u_admin", "enabled", {"tool_refs": ["web_search"]})
    # A member's private Agent, turned off and stored in the imported-baseline shape: counted, but not linked.
    await _seed_agent(store, "osa_theirs", "u_member", "disabled", {"tool_refs_json": json.dumps(["web_search"])})

    impact = (await admin.get("/api/v1/resources/impact", params={"kind": "builtin_tool", "id": "web_search"})).json()
    assert [(item["id"], item["href"], item["via"]) for item in impact["team_agents"]] == [
        ("osa_mine", "/agents/detail/?id=osa_mine", [{"kind": "selected"}])
    ]
    assert [(item["id"], item["href"]) for item in impact["disabled_team_agents"]] == [("osa_theirs", None)]
    summary = (await admin.get("/api/v1/resources/usage-summary")).json()
    assert (summary["builtin_tools"]["web_search"]["team_agents"], summary["builtin_tools"]["web_search"]["disabled_team_agents"]) == (1, 1)
    unknown = await admin.get("/api/v1/resources/impact", params={"kind": "external_tool", "id": "teammcp.gone.op"})
    assert unknown.status_code == 404


async def test_last_change_names_who_switched_a_tool_and_when(context):
    """S4: the drawer's 开关记录 reads the newest audited change of one Tool, from a single or a group switch."""
    admin, member, store = context
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute("UPDATE users SET display_name='Ada' WHERE id='u_admin'")
        await db.commit()
    url = "/api/v1/builtin-tools/{}/last-change"
    assert (await member.get(url.format("web_search"))).status_code == 403
    assert (await admin.get(url.format("skill_read"))).status_code == 404
    assert (await admin.get(url.format("web_search"))).json() == {"change": None}

    assert (await admin.put("/api/v1/builtin-tools/web_search/team-state", json={"enabled": False})).status_code == 200
    change = (await admin.get(url.format("web_search"))).json()["change"]
    assert (change["enabled"], change["actor_name"]) == (False, "Ada") and change["at"]
    # Turning the whole group on records web_search's change; web_fetch was already on, so it has none.
    assert (await admin.put("/api/v1/builtin-plugins/web-research/tool-states", json={"enabled": True})).status_code == 200
    # A later change of another Tool does not hide it.
    assert (await admin.put("/api/v1/builtin-tools/image_generate/team-state", json={"enabled": False})).status_code == 200
    assert (await admin.get(url.format("web_search"))).json()["change"]["enabled"] is True
    assert (await admin.get(url.format("web_fetch"))).json() == {"change": None}
    # A member without a display name is named like everywhere else in the team: by the start of the email.
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute("UPDATE users SET display_name=NULL WHERE id='u_admin'")
        await db.commit()
    assert (await admin.get(url.format("web_search"))).json()["change"]["actor_name"] == "u_admin"
    # send_email waits for the requester on every send; the Tools page says so.
    tools = {item["name"]: item for item in (await member.get("/api/v1/builtin-tools")).json()["tools"]}
    assert (tools["send_email"]["requester_confirms"], tools["web_search"]["requester_confirms"]) == (True, False)
