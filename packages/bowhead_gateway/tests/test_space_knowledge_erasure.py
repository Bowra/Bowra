"""Permanent Space deletion across Core, Execution, Content, and knowledge targets."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import aiosqlite
import anyio
import pytest
from bowhead_cli.migrate import upgrade
from bowhead_core.access_control import AccessControlStore
from bowhead_core.agents._lead_context import reset_current_peer_name, set_current_peer_name
from bowhead_core.artifact_store import ArtifactStore, LocalBackend
from bowhead_core.chat_turn_source import ChatTurnUserSource
from bowhead_core.config_draft_store import ConfigDraftStore
from bowhead_core.configuration_agent import prepare_configuration_agent
from bowhead_core.kb.doc_type_store import ExtractField, KbDocTypeStore
from bowhead_core.kb.files_store import KbFilesStore
from bowhead_core.kb.matrix_store import KbMatrixStore
from bowhead_core.kb.team_template_store import KbTeamTemplateStore
from bowhead_core.session_store import SessionStore
from bowhead_core.space_deletion import SpaceDeletionWorker
from bowhead_core.sqlite_domain_runtime import connect
from bowhead_core.sqlite_domains import domain_database_path
from bowhead_core.tool_registry import ToolRegistry
from bowhead_core.user_store import UserStore
from bowhead_gateway.configuration_membership import register_tools
from bowhead_gateway.routes import admin_spaces, config_proposals
from bowhead_gateway.space_erasure_service import SpaceErasureService
from bowhead_gateway.space_knowledge_erasure import space_knowledge_files
from cryptography.fernet import Fernet
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from bowhead_core import config_draft_store


async def test_space_erasure_keeps_same_name_space_and_shared_sources(tmp_path, monkeypatch):
    monkeypatch.setenv("BOWHEAD_FERNET_KEY", Fernet.generate_key().decode())
    core = tmp_path / "bowhead.db"
    await anyio.to_thread.run_sync(upgrade, f"sqlite:///{core}")
    files = KbFilesStore(tmp_path / "kb_files.db")
    matrices = KbMatrixStore(tmp_path / "kb_matrix.db")
    users = UserStore(core)
    team = await users.create_team(name="Space deletion integration", max_seats=10)
    owner = await users.create_user(team_id=team.id, email="space-cleanup@example.test", password="Unused-password!")
    await users.set_team_creator(team.id, owner.id)
    removed = await users.create_governed_workspace(team_id=team.id, actor_user_id=owner.id, name="Same name")
    kept_space = await users.create_governed_workspace(team_id=team.id, actor_user_id=owner.id, name="Same name")
    removed_id, kept_id = removed["workspace_id"], kept_space["workspace_id"]
    access = AccessControlStore(core)
    for scope in (f"workspace:{removed_id}", f"space:{removed_id}", f"workspace:{kept_id}", f"team:{team.id}"):
        await access.create_or_update_resource_grant(
            team_id=team.id,
            resource_kind="kb_scope",
            resource_id=scope,
            principal_type="user",
            principal_id=owner.id,
            permission="read",
        )
    doc_types = KbDocTypeStore(tmp_path / "kb_doc_types.db")
    templates = KbTeamTemplateStore(tmp_path / "kb_team_templates.db")
    field = ExtractField(name="Title")
    published = []
    for space_id, name in ((removed_id, "Published"), (removed_id, "Revoked"), (kept_id, "Published")):
        source_id = await doc_types.create(workspace_id=space_id, name=name, created_by=owner.id, fields=[field], graduated_mode="template")
        entry, _ = await templates.publish(
            team_id=team.id,
            source_doc_type_id=source_id,
            source_workspace_id=space_id,
            name=name,
            description="",
            schema_json=json.dumps({"fields": [{"name": field.name, "type": field.type}]}),
            field_count=1,
            published_by=owner.id,
        )
        published.append(entry)
    removed_template, revoked_template, kept_template = published
    assert await templates.revoke(revoked_template.entry_id, team_id=team.id)
    copied_id = await doc_types.create(
        workspace_id=kept_id,
        name="Independent copy",
        created_by=owner.id,
        fields=[field],
        graduated_mode="template",
        copied_from_team_template_id=removed_template.entry_id,
    )
    sessions = SessionStore(core)
    await sessions.ensure_session(session_id="s_removed", workspace_id=removed_id, user_id=owner.id)
    await sessions.ensure_session(session_id="s_kept", workspace_id=kept_id, user_id=owner.id)
    await sessions.record_turn(
        turn_id="t_removed",
        session_id="s_removed",
        user_text="Remove this",
        user_source=ChatTurnUserSource(
            turn_id="t_removed",
            session_id="s_removed",
            user_id=owner.id,
            workspace_id=removed_id,
            user_text="Remove this",
            attachment_ids=(),
            attachment_refs=(),
            parts=None,
        ),
    )
    await sessions.record_turn(turn_id="t_kept", session_id="s_kept", user_text="Keep this")
    execution = domain_database_path(core, "execution")
    async with connect(execution) as db:
        await db.execute(
            "INSERT INTO document_jobs(id,team_id,workspace_id,requested_by,session_id,origin_turn_id,action,idempotency_key,"
            "request_json,request_hash,user_source_sha256,created_at,updated_at) "
            "VALUES ('doc_remove',?,?,?,'s_removed','t_removed','generate','request','{}',?,?,?,?)",
            (team.id, removed_id, owner.id, "a" * 64, "b" * 64, "2026-01-01", "2026-01-01"),
        )
        await db.commit()
        with pytest.raises(aiosqlite.IntegrityError, match="document journal is retained"):
            await db.execute("DELETE FROM document_jobs WHERE id='doc_remove'")
    backend = LocalBackend(tmp_path / "objects")
    artifacts = ArtifactStore(core, backend)
    shared = await artifacts.put_bytes(content=b"shared", filename="shared.txt", mime="text/plain", created_by=owner.id, session_id="s_removed")
    exclusive = await artifacts.put_bytes(content=b"erase", filename="erase.txt", mime="text/plain", created_by=owner.id, session_id="s_removed")
    args = {
        "artifact_id": shared.id,
        "filename": "shared.txt",
        "mime_type": "text/plain",
        "size_bytes": 6,
        "workspace_id": removed_id,
        "team_id": team.id,
        "uploaded_by": owner.id,
    }
    file_id = await files.create(**args, scope="space", scope_id=removed_id)
    shared_id = await files.create(**args, scope="team", scope_id=team.id)
    personal_id = await files.create(**args, scope="personal", scope_id=owner.id)
    for knowledge_file in (file_id, shared_id, personal_id):
        await access.create_or_update_resource_grant(
            team_id=team.id,
            resource_kind="kb_file",
            resource_id=knowledge_file,
            principal_type="user",
            principal_id=owner.id,
            permission="read",
        )
    common = {"name": "Same name", "team_id": team.id, "created_by": owner.id, "columns": []}
    await matrices.create_matrix(**common, workspace_id=removed_id, files=[{"file_id": file_id}])
    kept = await matrices.create_matrix(**common, workspace_id=kept_id, files=[{"file_id": file_id}, {"file_id": shared_id}])

    assert await space_knowledge_files(tmp_path, removed_id, team.id) == {file_id}
    await users.archive_governed_workspace(team_id=team.id, actor_user_id=owner.id, workspace_id=removed_id, expected_revision=removed["revision"])
    async with connect(core) as db:
        await db.execute(
            "UPDATE space_archive_clock SET archived_at=? WHERE workspace_id=?", ((datetime.now(UTC) - timedelta(days=31)).isoformat(), removed_id)
        )
        await db.commit()
    app = FastAPI()
    app.state.user_store = users
    app.state.artifact_store = artifacts
    vectors = {file_id, personal_id, shared_id}

    def delete_vectors(*, where):
        vectors.discard(where["file_id"])

    def get_vectors(*, where, limit):
        return {"ids": [where["file_id"]] if where["file_id"] in vectors else []}

    app.state.kb_store = SimpleNamespace(
        _client=SimpleNamespace(
            list_collections=lambda: ["kb_vectors"],
            get_collection=lambda name: SimpleNamespace(delete=delete_vectors, get=get_vectors),
        )
    )
    app.include_router(admin_spaces.router)
    app.include_router(config_proposals.router)
    app.state.config_draft_store = ConfigDraftStore(core)
    app.state.space_deletion_admission_enabled = True
    worker = SpaceDeletionWorker(users, SpaceErasureService(app))
    app.state.space_deletion_worker = worker
    member = await users.create_user(team_id=team.id, email="space-cleanup-member@example.test", password="Unused-password!")
    app.dependency_overrides[admin_spaces._current_user] = lambda: member
    endpoint = f"/api/v1/admin/spaces/{removed_id}/permanent-delete"
    erase = backend.erase
    failures = 0

    async def interrupt_once(path):
        nonlocal failures
        if path == exclusive.path and not failures:
            failures += 1
            raise OSError("Simulated unavailable object storage")
        await erase(path)

    monkeypatch.setattr(backend, "erase", interrupt_once)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        denied = await client.post(endpoint)
        assert denied.status_code == 403, denied.text
        app.dependency_overrides[admin_spaces._current_user] = lambda: owner
        listing = await client.get("/api/v1/admin/spaces", params={"status": "all"})
        by_id = {item["workspace_id"]: item for item in listing.json()["items"]}
        assert by_id[removed_id]["can_permanently_delete"] is True
        assert "can_permanently_delete" not in by_id[kept_id]

        async def emit(event):
            return True

        registry = ToolRegistry()
        register_tools(registry, app)
        actor, _ = await prepare_configuration_agent(
            SimpleNamespace(
                role="lead",
                user_id=owner.id,
                team_id=team.id,
                workspace_id=kept_id,
                session_id="s_kept",
                turn_id="t_kept",
                parent_bus=SimpleNamespace(emit=emit),
            )
        )
        peer = set_current_peer_name("configuration-agent")
        try:
            list_tool = registry.get("space_list")
            assert [row["workspace_id"] for row in (await list_tool.handler({}, actor))["items"]] == [kept_id]
            archived = (await list_tool.handler({"status": "archived"}, actor))["items"]
            assert [row["workspace_id"] for row in archived] == [removed_id]
            assert archived[0]["can_permanently_delete"] and archived[0]["deletion_eligible_at"]
            tool = registry.get("space_delete")
            rejected = await tool.handler({"space_id": kept_id}, actor)
            assert rejected["ok"] and rejected["status"] == "not_eligible"
            assert rejected["reason_code"] == "workspace_not_archived"
            preview = await tool.handler({"space_id": removed_id}, actor)
        finally:
            reset_current_peer_name(peer)
        assert preview["status"] == "awaiting_confirmation", preview
        async with connect(core) as db, db.execute("SELECT count(*) FROM space_deletion_jobs") as cursor:
            assert (await cursor.fetchone())[0] == 0
        proposal_url = f"/api/v1/config-proposals/{preview['proposal_id']}"
        envelope = config_draft_store._envelope

        def lose_confirmation(kind, value):
            if "result" in value:
                raise RuntimeError("Interrupted before saving confirmation")
            return envelope(kind, value)

        with monkeypatch.context() as interruption:
            interruption.setattr(config_draft_store, "_envelope", lose_confirmation)
            with pytest.raises(RuntimeError, match="Interrupted before saving confirmation"):
                await client.post(proposal_url + "/apply")
        assert (await client.get(proposal_url)).json()["status"] == "proposed"
        async with connect(core) as db, db.execute("SELECT count(*) FROM space_deletion_jobs") as cursor:
            assert (await cursor.fetchone())[0] == 0

        legacy = await app.state.config_draft_store.transition(
            preview["proposal_id"],
            team_id=team.id,
            owner_user_id=owner.id,
            to_status="applying",
            from_statuses=("proposed",),
        )
        assert legacy.outcome == "ok"
        assert (await client.post(endpoint)).json() == {"status": "pending"}
        unverified = (await client.get(proposal_url)).json()
        assert unverified["status"] == "proposed"
        assert unverified["membership_result"]["rows"][0]["status"] == "space_deletion_confirmation_unverified"
        applied = await client.post(proposal_url + "/apply")
        assert applied.status_code == 200, applied.text
        assert applied.json()["membership_result"]["rows"][0]["status"] == "space_deletion_queued"
        peer = set_current_peer_name("configuration-agent")
        try:
            queued = await tool.handler({"space_id": removed_id}, actor)
            assert queued == {"ok": True, "space_id": removed_id, "status": "space_deletion_queued"}
        finally:
            reset_current_peer_name(peer)
        async with connect(core) as db:
            await db.execute("UPDATE space_archive_clock SET archived_at=? WHERE workspace_id=?", (datetime.now(UTC).isoformat(), removed_id))
            await db.commit()
        rejected = await client.post(endpoint)
        assert rejected.status_code == 409
        assert rejected.json()["detail"]["code"] == "workspace_archive_retention"
        await worker.run_once()
        receipt = (await client.get(proposal_url)).json()["membership_result"]["rows"][0]
        assert (receipt["status"], receipt["code"]) == ("failed", "workspace_archive_retention")
        assert receipt["eligible_at"]
        peer = set_current_peer_name("configuration-agent")
        try:
            ineligible = await tool.handler({"space_id": removed_id}, actor)
            assert ineligible["ok"] and ineligible["status"] == "not_eligible"
            assert ineligible["reason_code"] == "workspace_archive_retention" and ineligible["eligible_at"] == receipt["eligible_at"]
            assert "proposal_id" not in ineligible
        finally:
            reset_current_peer_name(peer)
        archived_page = (await client.get("/api/v1/admin/spaces", params={"status": "archived"})).json()
        assert archived_page["items"][0]["deletion_failure"]["code"] == "workspace_archive_retention"
        assert not archived_page["items"][0].get("can_permanently_delete")
        assert await sessions.get_turn("t_removed") is not None
        assert await artifacts.get(exclusive.id) is not None
        assert vectors == {file_id, personal_id, shared_id}
        assert await templates.get(removed_template.entry_id, team_id=team.id) == removed_template
        async with connect(core) as db:
            await db.execute(
                "UPDATE space_archive_clock SET archived_at=? WHERE workspace_id=?",
                ((datetime.now(UTC) - timedelta(days=31)).isoformat(), removed_id),
            )
            await db.commit()
        for _ in range(2):
            accepted = await client.post(endpoint)
            assert accepted.status_code == 202, accepted.text
            assert accepted.json() == {"status": "pending"}
        files_db = tmp_path / "kb_files.db"
        parked = files_db.rename(tmp_path / "kb_files_paused.db")
        try:
            await worker.run_once()
            blocked = (await client.get(proposal_url)).json()["membership_result"]["rows"][0]
            assert blocked["status"] == "space_deletion_needs_admin"
            assert blocked["retry_code"] == "workspace_deletion_knowledge_database_missing"
            assert blocked["next_attempt_at"]
            archived_page = (await client.get("/api/v1/admin/spaces", params={"status": "archived"})).json()
            assert archived_page["items"][0]["deletion_retry"]["code"] == blocked["retry_code"]
            assert vectors == {file_id, personal_id, shared_id}
        finally:
            parked.rename(files_db)
        assert (await client.post(endpoint)).json() == {"status": "pending"}
        await worker.run_once()
        assert failures == 1
        retrying = (await client.get(proposal_url)).json()["membership_result"]["rows"][0]
        assert retrying["status"] == "space_deletion_retrying"
        assert retrying["retry_code"] == "workspace_deletion_file_storage_retry"
        assert retrying["next_attempt_at"]
        await artifacts.hard_delete_old_soft_deleted(days=0)
        assert (tmp_path / "objects" / exclusive.path).exists()
        assert await users.get_workspace(removed_id) is not None
        await users.change_openapi_space_membership(team_id=team.id, workspace_id=removed_id, user_id=member.id, role="viewer")
        assert await users.has_member_record(removed_id, member.id)
        assert (await client.post(endpoint)).json() == {"status": "pending"}
        await SpaceDeletionWorker(users, SpaceErasureService(app)).run_once()
        assert (await client.post(endpoint)).json() == {"status": "completed"}
        assert (await client.get(proposal_url)).json()["membership_result"]["rows"][0]["status"] == "space_deleted"
        replay = (await client.post(proposal_url + "/apply")).json()
        assert replay["replayed"] is True
        assert replay["membership_result"]["rows"][0]["status"] == "space_deleted"
    assert await users.get_workspace(removed_id) is None
    assert await users.get_workspace(kept_id) is not None
    async with connect(core) as db:
        async with db.execute("SELECT resource_id FROM resource_grants WHERE resource_kind='kb_scope'") as cursor:
            assert {row[0] for row in await cursor.fetchall()} == {f"workspace:{kept_id}", f"team:{team.id}"}
        async with db.execute("SELECT resource_id FROM resource_grants WHERE resource_kind='kb_file'") as cursor:
            assert {row[0] for row in await cursor.fetchall()} == {shared_id, personal_id}
        async with db.execute("SELECT workspace_id FROM workspace_members WHERE user_id=?", (owner.id,)) as cursor:
            assert await cursor.fetchall() == [(kept_id,)]
        async with db.execute("SELECT 1 FROM workspace_members WHERE workspace_id=?", (removed_id,)) as cursor:
            assert await cursor.fetchone() is None
    assert await templates.get(removed_template.entry_id, team_id=team.id) is None
    assert await templates.get(revoked_template.entry_id, team_id=team.id) is None
    assert await doc_types.get(removed_template.source_doc_type_id) is None
    assert await templates.list_live(team.id) == [kept_template]
    copied = await doc_types.get(copied_id)
    assert copied is not None and copied.workspace_id == kept_id and copied.fields == [field]
    assert await sessions.get_turn("t_removed") is None
    assert await sessions.get_turn("t_kept") is not None
    async with connect(execution) as db, db.execute("SELECT id FROM document_jobs WHERE id='doc_remove'") as cursor:
        assert await cursor.fetchone() is None
    assert vectors == {personal_id, shared_id}
    assert await artifacts.get(exclusive.id) is None
    assert await artifacts.get(shared.id) is not None
    assert not (tmp_path / "objects" / exclusive.path).exists()
    assert (tmp_path / "objects" / shared.path).exists()
    async with connect(tmp_path / "kb_files.db") as db:
        async with db.execute("SELECT file_id,artifact_id FROM kb_files ORDER BY scope") as cursor:
            assert await cursor.fetchall() == [(personal_id, shared.id), (shared_id, shared.id)]
        async with db.execute("SELECT home FROM kb_knowledge_bases ORDER BY home") as cursor:
            assert await cursor.fetchall() == [("personal",), ("team",)]
    async with connect(tmp_path / "kb_matrix.db") as db, db.execute("SELECT matrix_id,files_json FROM kb_matrices") as cursor:
        rows = await cursor.fetchall()
    assert len(rows) == 1
    assert rows[0][0] == kept.matrix_id
    assert [item["file_id"] for item in json.loads(rows[0][1])] == [shared_id]
