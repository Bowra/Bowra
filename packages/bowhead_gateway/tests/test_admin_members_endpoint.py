"""Sprint β G5 — admin members + promote/demote endpoint tests."""

from __future__ import annotations

import asyncio
import json
import sqlite3
from types import SimpleNamespace

import aiosqlite
import pytest
from bowhead_core.access_control import AccessControlStore
from bowhead_core.public_entries import PublicEntry, PublicEntryStore
from bowhead_core.space_governance import SpaceGovernanceError
from bowhead_core.team_subagent_store import TeamSubagentStore
from bowhead_core.user_store import (
    MemberDeactivationResult,
    TeamOwnerTransferError,
    UserStore,
    _now,
    hash_password,
)
from bowhead_gateway.public_entry_context import (
    PublicEntryContextMiddleware,
    public_access_context_for_entry,
    reset_public_access_context,
    set_public_access_context,
)
from fastapi import FastAPI
from fastapi.testclient import TestClient


@pytest.fixture(scope="session")
def member_schema(tmp_path_factory, initialize_migrated_core_database):

    path = tmp_path_factory.mktemp("member-account-schema") / "bowhead.db"
    initialize_migrated_core_database(path.with_name("bowhead.db"))
    return path


@pytest.fixture
async def store(tmp_path, member_schema):

    path = tmp_path / "g5.db"
    with sqlite3.connect(member_schema) as source, sqlite3.connect(path) as target:
        source.backup(target)
    s = UserStore(path)
    await s.initialize()
    await TeamSubagentStore(s.db_path).initialize()
    await AccessControlStore(s.db_path).initialize()
    return s


async def _seed_team(s, team_id="team_g5"):
    async with aiosqlite.connect(s.db_path) as db:
        await db.execute(
            "INSERT INTO teams(id, name, max_seats, default_user_tier, "
            "team_credit_balance, team_credit_quota, tier_credits_json, status, created_at) "
            "VALUES (?, 'Team', 10, 'ultra', 0, 0, "
            "'{\"pro\":5000,\"ultra\":30000}', 'active', ?)",
            (team_id, _now()),
        )
        await db.commit()


async def _seed_user(s, user_id, email, *, team_id="team_g5", is_creator=False):
    async with aiosqlite.connect(s.db_path) as db:
        await db.execute(
            "INSERT INTO users(id, team_id, email, email_verified, password_hash, "
            "tier, credit_balance, credit_quota, status, created_at) "
            "VALUES (?, ?, ?, 1, ?, 'ultra', 0, 0, 'active', ?)",
            (user_id, team_id, email, hash_password("pwd123"), _now()),
        )
        # After multi-team migration, authorization requires active team_members rows (same as production backfill).
        await db.execute(
            "INSERT INTO team_members(id, user_id, team_id, role, status, created_at) VALUES (?, ?, ?, 'member', 'active', ?)",
            (f"om_{user_id}", user_id, team_id, _now()),
        )
        if is_creator:
            await db.execute(
                "UPDATE teams SET created_by_user_id = ? WHERE id = ?",
                (user_id, team_id),
            )
        await db.commit()


async def _seed_workspace(s, workspace_id="ws_people", *, team_id="team_g5", name="People Space"):
    async with aiosqlite.connect(s.db_path) as db:
        await db.execute(
            "INSERT INTO workspaces(id, team_id, name, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)",
            (workspace_id, team_id, name, _now(), _now()),
        )
        await db.commit()


async def _seed_public_entry(s, *, team_id: str = "team_g5") -> PublicEntry:
    registry = PublicEntryStore(s.db_path)
    await registry.initialize()
    return await registry.create_bootstrap_active(
        team_id=team_id,
        base_url=f"https://{team_id.replace('_', '-')}.example.test",
        actor_id="u_creator",
    )


async def _seed_team_invite(
    s,
    invite_id: str,
    *,
    email: str = "pending@t.com",
) -> str:
    entry = await _seed_public_entry(s)
    recorded_id = await s.record_team_invite(
        team_id="team_g5",
        team_role="member",
        invited_email=email,
        raw_token=f"token-{invite_id}",
        expires_at="2999-01-01T00:00:00+00:00",
        invited_by="u_creator",
        invite_id=invite_id,
    )
    async with aiosqlite.connect(s.db_path) as db:
        await db.execute(
            "UPDATE team_invite_tokens SET public_entry_id=? WHERE id=?",
            (entry.id, recorded_id),
        )
        await db.commit()
    return recorded_id


def _jwt(user_id, secret, pwd_v=0):
    import time

    import jwt as _jwt

    return _jwt.encode(
        {"sub": user_id, "iat": int(time.time()), "exp": int(time.time()) + 3600, "pwd_v": pwd_v},
        secret,
        algorithm="HS256",
    )


SECRET = "test-secret-long-enough-for-hs256-32-bytes"


@pytest.fixture
def app(store, monkeypatch):
    monkeypatch.setenv("BOWHEAD_JWT_SECRET", SECRET)
    monkeypatch.setenv("BOWHEAD_AUTH_MODE", "prod")
    monkeypatch.setenv("BOWHEAD_DEV_USER_FALLBACK", "0")
    monkeypatch.delenv("BOWHEAD_SMTP_HOST", raising=False)
    from bowhead_gateway.routes import admin_members as admin_members_routes
    from bowhead_gateway.routes import auth as auth_routes
    from bowhead_gateway.routes import invite_activation as invite_activation_routes

    auth_routes._RATE_BUCKET.clear()
    a = FastAPI()
    a.state.user_store = store
    a.state.account_deletion_service = object()
    a.state.account_deletion_task = SimpleNamespace(done=lambda: False)

    class _S:
        dev_default_user = "dev_user"
        auth_mode = "prod"

    a.state.settings = _S()
    a.include_router(auth_routes.router, prefix="/api/v1/auth")
    a.include_router(invite_activation_routes.router, prefix="/api/v1/auth")
    a.include_router(admin_members_routes.router)
    return a


@pytest.fixture
def client(app):
    return TestClient(app)


# ─── Direct creation tests ────────────────────────────────


@pytest.mark.asyncio
async def test_owner_invites_local_member_with_password_setup_link(
    client,
    store,
    monkeypatch,
):
    monkeypatch.setenv("FEATURE_INVITE_ONLY_ACTIVATION", "0")
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    jwt = _jwt("u_creator", SECRET)

    response = client.post(
        "/api/v1/admin/members",
        json={"email": "new@t.com", "display_name": "New Member"},
        cookies={"bowhead_jwt": jwt},
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["email"] == "new@t.com"
    assert body["display_name"] == "New Member"
    assert body["method"] == "created"
    assert body["recovery_path"].startswith("/reset-password?flow=admin&token=")
    assert body["recovery_expires_at"] is not None
    assert response.headers["cache-control"] == "no-store"

    user = await store.get_user_by_email("new@t.com")
    assert user is not None
    assert user.password_hash is None
    token = body["recovery_path"].split("token=", 1)[1]
    recovery = await store.get_credential_recovery_token(token)
    assert recovery is not None and recovery["purpose"] == "password_reset"

    listed = client.get(
        "/api/v1/admin/members",
        cookies={"bowhead_jwt": jwt},
    )
    assert listed.status_code == 200
    assert all("initial_password" not in item for item in listed.json()["items"])


@pytest.mark.asyncio
async def test_local_member_invite_does_not_recreate_existing_member(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_member", "member@t.com")

    response = client.post(
        "/api/v1/admin/members",
        json={"email": "member@t.com", "display_name": "Ignored"},
        cookies={"bowhead_jwt": _jwt("u_creator", SECRET)},
    )

    assert response.status_code == 201, response.text
    assert response.json()["method"] == "already_member"
    assert response.json()["recovery_path"] is None
    assert await store.count_active_seats("team_g5") == 2


@pytest.mark.asyncio
async def test_local_member_invite_replaces_deleted_identity(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_dirty", "dirty@t.com")
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute("UPDATE users SET status='deleted' WHERE id='u_dirty'")
        await db.execute("UPDATE team_members SET status='removed' WHERE user_id='u_dirty'")
        await db.commit()

    response = client.post(
        "/api/v1/admin/members",
        json={"email": "dirty@t.com", "display_name": "Replacement"},
        cookies={"bowhead_jwt": _jwt("u_creator", SECRET)},
    )

    assert response.status_code == 201, response.text
    assert response.json()["method"] == "created"
    assert response.json()["id"] != "u_dirty"
    assert response.json()["display_name"] == "Replacement"
    original = await store.get_user("u_dirty")
    assert original is not None
    assert original.status == "deleted"
    assert original.email == "u_dirty@deleted.invalid"
    token = response.json()["recovery_path"].split("token=", 1)[1]
    recovery = await store.get_credential_recovery_token(token)
    assert recovery is not None and recovery["purpose"] == "password_reset"


@pytest.mark.asyncio
async def test_local_member_creation_requires_non_blank_display_name(
    client,
    store,
    monkeypatch,
):
    monkeypatch.setenv("FEATURE_INVITE_ONLY_ACTIVATION", "0")
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    jwt = _jwt("u_creator", SECRET)

    response = client.post(
        "/api/v1/admin/members",
        json={"email": "new@t.com", "display_name": "   "},
        cookies={"bowhead_jwt": jwt},
    )

    assert response.status_code == 422
    assert response.json()["detail"][0]["msg"] == "Value error, display name is required"
    assert await store.get_user_by_email("new@t.com") is None


@pytest.mark.asyncio
async def test_direct_creation_returns_stable_mode_errors(
    client,
    app,
    store,
    monkeypatch,
):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    jwt = _jwt("u_creator", SECRET)

    app.state.deployment_mode = "saas"
    cloud_mode = client.post(
        "/api/v1/admin/members",
        json={"email": "new@t.com", "display_name": "New Member"},
        cookies={"bowhead_jwt": jwt},
    )
    assert cloud_mode.status_code == 409
    assert cloud_mode.json()["detail"] == {"code": "local_only"}


@pytest.mark.asyncio
async def test_direct_creation_denies_corrupt_identity_before_handler(
    client,
    store,
    monkeypatch,
):
    monkeypatch.setenv("FEATURE_INVITE_ONLY_ACTIVATION", "0")
    await _seed_team(store)
    await _seed_user(store, "u_admin", "admin@t.com")
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute(
            "UPDATE team_members SET role='team_admin' WHERE user_id='u_admin'",
        )
        await db.execute("DELETE FROM teams WHERE id='team_g5'")
        await db.commit()

    response = client.post(
        "/api/v1/admin/members",
        json={"email": "new@t.com", "display_name": "New Member"},
        cookies={"bowhead_jwt": _jwt("u_admin", SECRET)},
    )

    assert response.status_code == 403
    assert response.json()["detail"] == {
        "code": "insufficient_role",
        "required": ["owner", "team_admin"],
        "your_role": "member",
    }
    assert await store.get_user_by_email("new@t.com") is None


@pytest.mark.asyncio
async def test_direct_creation_converts_unknown_integrity_conflict(
    client,
    store,
    monkeypatch,
):
    monkeypatch.setenv("FEATURE_INVITE_ONLY_ACTIVATION", "0")
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)

    async def fail_create_user(**_kwargs):
        raise aiosqlite.IntegrityError("internal constraint detail")

    monkeypatch.setattr(store, "create_user", fail_create_user)
    response = client.post(
        "/api/v1/admin/members",
        json={"email": "new@t.com", "display_name": "New Member"},
        cookies={"bowhead_jwt": _jwt("u_creator", SECRET)},
    )

    assert response.status_code == 409
    assert response.json()["detail"] == {"code": "member_create_conflict"}
    assert "internal constraint detail" not in response.text


# ─── Owner transfer tests ─────────────────────────────────


@pytest.mark.asyncio
async def test_owner_transfers_ownership_to_active_team_member(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_target", "target@t.com")
    jwt = _jwt("u_creator", SECRET)

    response = client.post(
        "/api/v1/admin/members/owner-transfer",
        json={"target_user_id": "u_target"},
        cookies={"bowhead_jwt": jwt},
    )

    assert response.status_code == 200
    assert response.json() == {"ok": True, "owner_user_id": "u_target"}
    assert await store.get_team_role("u_target", "team_g5") == "owner"
    assert await store.get_team_role("u_creator", "team_g5") == "team_admin"


@pytest.mark.asyncio
async def test_owner_transfer_rejects_current_owner(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    jwt = _jwt("u_creator", SECRET)

    response = client.post(
        "/api/v1/admin/members/owner-transfer",
        json={"target_user_id": "u_creator"},
        cookies={"bowhead_jwt": jwt},
    )

    assert response.status_code == 422
    assert response.json()["detail"] == {"code": "owner_transfer_same_user"}


@pytest.mark.asyncio
@pytest.mark.parametrize("target_state", ["missing", "inactive", "other_team"])
async def test_owner_transfer_rejects_non_active_team_target(
    client,
    store,
    target_state,
):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    if target_state == "inactive":
        await _seed_user(store, "u_target", "target@t.com")
        async with aiosqlite.connect(store.db_path) as db:
            await db.execute("UPDATE users SET status='inactive' WHERE id='u_target'")
            await db.commit()
    elif target_state == "other_team":
        await _seed_team(store, team_id="team_other")
        await _seed_user(
            store,
            "u_target",
            "target@t.com",
            team_id="team_other",
        )
    jwt = _jwt("u_creator", SECRET)

    response = client.post(
        "/api/v1/admin/members/owner-transfer",
        json={"target_user_id": "u_target"},
        cookies={"bowhead_jwt": jwt},
    )

    assert response.status_code == 422
    assert response.json()["detail"] == {
        "code": "owner_transfer_target_not_active",
    }
    assert "target is not an active team member" not in response.text


@pytest.mark.asyncio
async def test_owner_transfer_returns_stable_conflict_code(
    client,
    store,
    monkeypatch,
):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_target", "target@t.com")
    jwt = _jwt("u_creator", SECRET)

    async def conflict(*args, **kwargs):
        raise TeamOwnerTransferError("owner_transfer_conflict")

    monkeypatch.setattr(store, "transfer_team_owner", conflict)
    response = client.post(
        "/api/v1/admin/members/owner-transfer",
        json={"target_user_id": "u_target"},
        cookies={"bowhead_jwt": jwt},
    )

    assert response.status_code == 409
    assert response.json()["detail"] == {"code": "owner_transfer_conflict"}
    assert "owner transfer conflict" not in response.text


# ─── Promote tests ────────────────────────────────────────


@pytest.mark.asyncio
async def test_owner_promotes_member_to_team_admin(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_member", "m@t.com")
    jwt = _jwt("u_creator", SECRET)
    r = client.post(
        "/api/v1/admin/members/u_member/role",
        json={"new_role": "team_admin", "reason": "需要他管理"},
        cookies={"bowhead_jwt": jwt},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["method"] == "changed"
    assert body["new_role"] == "team_admin"
    # Verify in DB
    assert await store.get_team_role("u_member", "team_g5") == "team_admin"


@pytest.mark.asyncio
async def test_member_cannot_promote_others(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_member", "m@t.com")
    await _seed_user(store, "u_target", "t@t.com")
    jwt = _jwt("u_member", SECRET)
    r = client.post(
        "/api/v1/admin/members/u_target/role",
        json={"new_role": "team_admin"},
        cookies={"bowhead_jwt": jwt},
    )
    assert r.status_code == 403
    assert r.json()["detail"]["code"] == "insufficient_role"


@pytest.mark.asyncio
async def test_audit_admin_cannot_promote(client, store):
    """audit_admin role read-only on member mgmt."""
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_auditor", "b@t.com")
    await store.promote_team_role(
        user_id="u_auditor",
        team_id="team_g5",
        new_role="audit_admin",
        promoted_by="u_creator",
    )
    jwt = _jwt("u_auditor", SECRET)
    r = client.post(
        "/api/v1/admin/members/u_creator/role",
        json={"new_role": "member"},
        cookies={"bowhead_jwt": jwt},
    )
    assert r.status_code == 403


@pytest.mark.asyncio
async def test_team_admin_cannot_change_team_roles(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_other_admin", "a@t.com")
    await store.promote_team_role(
        user_id="u_other_admin",
        team_id="team_g5",
        new_role="team_admin",
        promoted_by="u_creator",
    )
    # A team_admin can manage members but cannot grant or revoke tenant-wide roles.
    jwt = _jwt("u_other_admin", SECRET)
    r = client.post(
        "/api/v1/admin/members/u_creator/role",
        json={"new_role": "member"},
        cookies={"bowhead_jwt": jwt},
    )
    assert r.status_code == 403


@pytest.mark.asyncio
async def test_owner_cannot_change_owner_role(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    jwt = _jwt("u_creator", SECRET)
    r = client.post(
        "/api/v1/admin/members/u_creator/role",
        json={"new_role": "member"},
        cookies={"bowhead_jwt": jwt},
    )
    assert r.status_code == 422
    assert r.json()["detail"] == {"code": "owner_immutable"}


@pytest.mark.asyncio
async def test_cross_team_promote_blocked(client, store):
    """Cannot promote user from another team."""
    await _seed_team(store, team_id="team_A")
    await _seed_team(store, team_id="team_B")
    await _seed_user(store, "u_A_creator", "ca@t.com", team_id="team_A", is_creator=True)
    await _seed_user(store, "u_B_user", "ub@t.com", team_id="team_B")
    jwt = _jwt("u_A_creator", SECRET)
    r = client.post(
        "/api/v1/admin/members/u_B_user/role",
        json={"new_role": "team_admin"},
        cookies={"bowhead_jwt": jwt},
    )
    assert r.status_code == 403
    assert r.json()["detail"]["code"] == "cross_team_target_not_allowed"


@pytest.mark.asyncio
async def test_team_admin_cannot_self_demote(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_admin", "a@t.com")
    await store.promote_team_role(
        user_id="u_admin",
        team_id="team_g5",
        new_role="team_admin",
        promoted_by="u_creator",
    )
    # A team_admin cannot alter any team membership role, including their own.
    jwt = _jwt("u_admin", SECRET)
    r = client.post(
        "/api/v1/admin/members/u_admin/role",
        json={"new_role": "member"},
        cookies={"bowhead_jwt": jwt},
    )
    assert r.status_code == 403


@pytest.mark.asyncio
@pytest.mark.parametrize("new_role", ["audit_admin"])
async def test_team_admin_cannot_change_self_to_non_editor(client, store, new_role):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_admin", "a@t.com")
    await store.promote_team_role(
        user_id="u_admin",
        team_id="team_g5",
        new_role="team_admin",
        promoted_by="u_creator",
    )
    jwt = _jwt("u_admin", SECRET)
    r = client.post(
        "/api/v1/admin/members/u_admin/role",
        json={"new_role": new_role},
        cookies={"bowhead_jwt": jwt},
    )
    assert r.status_code == 403
    assert await store.get_team_role("u_admin", "team_g5") == "team_admin"


@pytest.mark.asyncio
async def test_team_admin_cannot_self_demote_with_peer_admin(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_admin1", "a1@t.com")
    await _seed_user(store, "u_admin2", "a2@t.com")
    await store.promote_team_role(
        user_id="u_admin1",
        team_id="team_g5",
        new_role="team_admin",
        promoted_by="u_creator",
    )
    await store.promote_team_role(
        user_id="u_admin2",
        team_id="team_g5",
        new_role="team_admin",
        promoted_by="u_creator",
    )
    # A peer admin does not grant role-changing authority.
    jwt = _jwt("u_admin1", SECRET)
    r = client.post(
        "/api/v1/admin/members/u_admin1/role",
        json={"new_role": "member"},
        cookies={"bowhead_jwt": jwt},
    )
    assert r.status_code == 403
    assert await store.get_team_role("u_admin1", "team_g5") == "team_admin"


@pytest.mark.asyncio
@pytest.mark.parametrize("new_role", ["audit_admin"])
async def test_team_admin_cannot_change_self_with_peer_admin(client, store, new_role):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_admin1", "a1@t.com")
    await _seed_user(store, "u_admin2", "a2@t.com")
    await store.promote_team_role(
        user_id="u_admin1",
        team_id="team_g5",
        new_role="team_admin",
        promoted_by="u_creator",
    )
    await store.promote_team_role(
        user_id="u_admin2",
        team_id="team_g5",
        new_role="team_admin",
        promoted_by="u_creator",
    )
    jwt = _jwt("u_admin1", SECRET)
    r = client.post(
        "/api/v1/admin/members/u_admin1/role",
        json={"new_role": new_role},
        cookies={"bowhead_jwt": jwt},
    )
    assert r.status_code == 403
    assert await store.get_team_role("u_admin1", "team_g5") == "team_admin"


@pytest.mark.asyncio
async def test_promote_writes_audit_row(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_t", "target@t.com")
    jwt = _jwt("u_creator", SECRET)
    client.post(
        "/api/v1/admin/members/u_t/role",
        json={"new_role": "audit_admin", "reason": "财务"},
        cookies={"bowhead_jwt": jwt},
    )
    async with (
        aiosqlite.connect(store.db_path) as db,
        db.execute("SELECT action, payload_json FROM admin_audit_log WHERE action='role_change' ORDER BY ts DESC LIMIT 1") as cur,
    ):
        row = await cur.fetchone()
    assert row is not None
    import json

    pl = json.loads(row[1])
    assert pl["new_role"] == "audit_admin"
    assert pl["reason"] == "财务"
    assert pl["target_email_mask"] == "t***@t.com"


@pytest.mark.asyncio
async def test_promote_noop_same_role(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_t", "t@t.com")
    await store.promote_team_role(
        user_id="u_t",
        team_id="team_g5",
        new_role="team_admin",
        promoted_by="u_creator",
    )
    jwt = _jwt("u_creator", SECRET)
    r = client.post(
        "/api/v1/admin/members/u_t/role",
        json={"new_role": "team_admin"},
        cookies={"bowhead_jwt": jwt},
    )
    assert r.status_code == 200
    assert r.json()["method"] == "noop"


@pytest.mark.asyncio
async def test_target_user_not_found_404(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    jwt = _jwt("u_creator", SECRET)
    r = client.post(
        "/api/v1/admin/members/u_does_not_exist/role",
        json={"new_role": "team_admin"},
        cookies={"bowhead_jwt": jwt},
    )
    assert r.status_code == 404
    assert r.json()["detail"] == {"code": "target_user_not_found"}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "payload",
    [
        {"new_role": "owner"},
        {"new_role": "member", "reason": "x" * 501},
    ],
)
async def test_change_role_rejects_invalid_fields_without_mutation(
    client,
    store,
    payload,
):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_target", "target@t.com")
    jwt = _jwt("u_creator", SECRET)

    response = client.post(
        "/api/v1/admin/members/u_target/role",
        json=payload,
        cookies={"bowhead_jwt": jwt},
    )

    assert response.status_code == 422
    assert isinstance(response.json()["detail"], list)
    assert await store.get_team_role("u_target", "team_g5") == "member"


# ─── List members tests ────────────────────────────────────


@pytest.mark.asyncio
async def test_list_members_owner_view(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_admin", "a@t.com")
    await _seed_user(store, "u_member", "m@t.com")
    await store.promote_team_role(
        user_id="u_admin",
        team_id="team_g5",
        new_role="team_admin",
        promoted_by="u_creator",
    )
    jwt = _jwt("u_creator", SECRET)
    r = client.get("/api/v1/admin/members", cookies={"bowhead_jwt": jwt})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["owner_id"] == "u_creator"
    assert body["your_role"] == "owner"
    assert len(body["items"]) == 3
    roles = {it["user_id"]: it["team_role"] for it in body["items"]}
    assert roles["u_creator"] == "owner"
    assert roles["u_admin"] == "team_admin"
    assert roles["u_member"] == "member"


@pytest.mark.asyncio
async def test_list_members_search_role_and_pagination(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_user(store, "u_alice", "alice@t.com")
    await _seed_user(store, "u_bob", "bob@t.com")
    await store.promote_team_role(user_id="u_alice", team_id="team_g5", new_role="team_admin", promoted_by="u_creator")
    jwt = _jwt("u_creator", SECRET)
    first = client.get(
        "/api/v1/admin/members",
        params={"page": 1, "size": 1},
        cookies={"bowhead_jwt": jwt},
    )
    second = client.get(
        "/api/v1/admin/members",
        params={"page": 2, "size": 1},
        cookies={"bowhead_jwt": jwt},
    )
    assert first.status_code == second.status_code == 200
    assert first.json()["total"] == second.json()["total"] == 3
    assert first.json()["non_owner_team_admin_count"] == 1
    assert first.json()["items"][0]["user_id"] != second.json()["items"][0]["user_id"]
    searched = client.get(
        "/api/v1/admin/members",
        params={"page": 1, "size": 25, "q": "ALICE", "role": "team_admin"},
        cookies={"bowhead_jwt": jwt},
    )
    assert searched.status_code == 200
    assert searched.json()["total"] == 1
    assert searched.json()["items"][0]["email"] == "alice@t.com"
    literal_wildcard = client.get(
        "/api/v1/admin/members",
        params={"page": 1, "q": "%"},
        cookies={"bowhead_jwt": jwt},
    )
    assert literal_wildcard.json()["total"] == 0


@pytest.mark.asyncio
async def test_list_members_counts_active_spaces_of_this_team_only(client, store):
    await _seed_team(store)
    await _seed_team(store, "team_other")
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_user(store, "u_alice", "alice@t.com")
    await _seed_user(store, "u_bob", "bob@t.com")
    await _seed_workspace(store, "ws_a", name="A")
    await _seed_workspace(store, "ws_b", name="B")
    await _seed_workspace(store, "ws_archived", name="Archived")
    await _seed_workspace(store, "ws_foreign", team_id="team_other", name="Foreign")
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute("UPDATE workspaces SET status='archived' WHERE id='ws_archived'")
        # Alice also belongs to another Team, whose Spaces this Team's list does not count.
        await db.execute(
            "INSERT INTO team_members(id, user_id, team_id, role, status, created_at) "
            "VALUES ('om_alice_other', 'u_alice', 'team_other', 'member', 'active', ?)",
            (_now(),),
        )
        await db.executemany(
            "INSERT INTO workspace_members(workspace_id,user_id,role,status,joined_at) VALUES (?,?,?,?,?)",
            [
                ("ws_a", "u_alice", "admin", "active", _now()),
                ("ws_b", "u_alice", "viewer", "active", _now()),
                ("ws_archived", "u_alice", "admin", "active", _now()),
                ("ws_foreign", "u_alice", "admin", "active", _now()),
                ("ws_a", "u_bob", "member", "removed", _now()),
            ],
        )
        await db.commit()
    r = client.get("/api/v1/admin/members", params={"page": 1, "size": 25}, cookies={"bowhead_jwt": _jwt("u_creator", SECRET)})
    assert r.status_code == 200, r.text
    counts = {it["user_id"]: (it["space_count"], it["admin_space_count"]) for it in r.json()["items"]}
    assert counts == {"u_creator": (0, 0), "u_alice": (2, 1), "u_bob": (0, 0)}
    searched = client.get("/api/v1/admin/members", params={"page": 1, "q": "alice"}, cookies={"bowhead_jwt": _jwt("u_creator", SECRET)})
    assert [(it["user_id"], it["space_count"]) for it in searched.json()["items"]] == [("u_alice", 2)]


@pytest.mark.asyncio
async def test_invites_search_and_pagination(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_team_invite(store, "oinv_alice", email="alice@t.com")
    await _seed_team_invite(store, "oinv_bob", email="bob@t.com")
    jwt = _jwt("u_creator", SECRET)
    page = client.get(
        "/api/v1/admin/members/invites",
        params={"page": 1, "size": 1},
        cookies={"bowhead_jwt": jwt},
    )
    assert page.status_code == 200
    assert page.json()["total"] == 2
    assert len(page.json()["invites"]) == 1
    searched = client.get(
        "/api/v1/admin/members/invites",
        params={"page": 1, "q": "BOB"},
        cookies={"bowhead_jwt": jwt},
    )
    assert searched.status_code == 200
    assert searched.json()["total"] == 1
    assert searched.json()["invites"][0]["invited_email"] == "bob@t.com"


@pytest.mark.asyncio
async def test_list_members_member_403(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_m", "m@t.com")
    jwt = _jwt("u_m", SECRET)
    r = client.get("/api/v1/admin/members", cookies={"bowhead_jwt": jwt})
    assert r.status_code == 403


@pytest.mark.asyncio
async def test_list_members_audit_admin_sees_all_with_role(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_audit", "au@t.com")
    await store.promote_team_role(
        user_id="u_audit",
        team_id="team_g5",
        new_role="audit_admin",
        promoted_by="u_creator",
    )
    jwt = _jwt("u_audit", SECRET)
    r = client.get("/api/v1/admin/members", cookies={"bowhead_jwt": jwt})
    assert r.status_code == 200
    body = r.json()
    assert body["your_role"] == "audit_admin"


@pytest.mark.asyncio
async def test_team_invite_registers_member_without_workspace_grant(
    client,
    store,
    monkeypatch,
):
    monkeypatch.setenv("FEATURE_INVITE_ONLY_ACTIVATION", "1")
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_workspace(store, "ws_people")
    await store.add_member(workspace_id="ws_people", user_id="u_creator", role="admin")
    entry = await _seed_public_entry(store)

    jwt = _jwt("u_creator", SECRET)
    context_token = set_public_access_context(
        public_access_context_for_entry(entry),
    )
    try:
        invite = client.post(
            "/api/v1/admin/members/invite",
            json={"email": "newperson@example.com"},
            cookies={"bowhead_jwt": jwt},
        )
    finally:
        reset_public_access_context(context_token)
    assert invite.status_code == 200, invite.text
    invite_url = invite.json()["invite_url"]
    assert invite_url.startswith(entry.base_url)
    token = invite_url.split("token=", 1)[1]

    headers = {
        "Origin": entry.base_url,
        "Content-Type": "application/json",
    }
    context_token = set_public_access_context(
        public_access_context_for_entry(entry),
    )
    try:
        with TestClient(client.app, base_url=entry.base_url) as browser:
            exchanged = browser.post(
                "/api/v1/auth/invites/intent",
                json={"token": token},
                headers=headers,
            )
            assert browser.cookies.get("bowhead_invite_intent")
            activated = browser.post(
                "/api/v1/auth/invites/activate",
                json={
                    "password": "StrongPass123!",
                    "display_name": "New Person",
                },
                headers=headers,
            )
    finally:
        reset_public_access_context(context_token)
    assert exchanged.status_code == 200, exchanged.text
    assert activated.status_code == 200, activated.text
    user = await store.get_user_by_email("newperson@example.com")
    assert user is not None
    assert user.team_id == "team_g5"
    assert await store.get_member_role("ws_people", user.id) is None
    assert await store.list_team_invites("team_g5") == []


@pytest.mark.asyncio
async def test_team_invite_without_public_entry_leaves_no_pending_invite(
    client,
    store,
    monkeypatch,
):
    monkeypatch.setenv("FEATURE_INVITE_ONLY_ACTIVATION", "1")
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)

    response = client.post(
        "/api/v1/admin/members/invite",
        json={"email": "newperson@example.com"},
        cookies={"bowhead_jwt": _jwt("u_creator", SECRET)},
    )

    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "public_entry_required"
    assert await store.list_team_invites("team_g5") == []


@pytest.mark.asyncio
async def test_expired_team_invites_do_not_block_new_invite(
    client,
    store,
    monkeypatch,
):
    monkeypatch.setenv("FEATURE_INVITE_ONLY_ACTIVATION", "1")
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await store.record_team_invite(
        team_id="team_g5",
        team_role="member",
        invited_email="expired@example.com",
        raw_token="expired-token",
        expires_at="2000-01-01T00:00:00+00:00",
        invited_by="u_creator",
    )
    assert await store.list_team_invites("team_g5") == []
    entry = await _seed_public_entry(store)

    jwt = _jwt("u_creator", SECRET)
    context_token = set_public_access_context(
        public_access_context_for_entry(entry),
    )
    try:
        invite = client.post(
            "/api/v1/admin/members/invite",
            json={"email": "expired@example.com"},
            cookies={"bowhead_jwt": jwt},
        )
    finally:
        reset_public_access_context(context_token)
    assert invite.status_code == 200, invite.text
    assert invite.json()["method"] == "email_invite"


@pytest.mark.asyncio
async def test_team_invite_returns_stable_policy_and_capacity_errors(
    client,
    store,
    monkeypatch,
):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    jwt = _jwt("u_creator", SECRET)

    monkeypatch.setenv("BOWHEAD_DEPLOYMENT_MODE", "local")
    monkeypatch.setenv("FEATURE_INVITE_ONLY_ACTIVATION", "0")
    feature_disabled = client.post(
        "/api/v1/admin/members/invite",
        json={"email": "new@t.com"},
        cookies={"bowhead_jwt": jwt},
    )
    assert feature_disabled.status_code == 409
    assert feature_disabled.json()["detail"] == {
        "code": "feature_disabled_use_direct_create",
    }

    monkeypatch.setenv("FEATURE_INVITE_ONLY_ACTIVATION", "1")
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute("UPDATE teams SET max_seats=1 WHERE id='team_g5'")
        await db.commit()
    seat_full = client.post(
        "/api/v1/admin/members/invite",
        json={"email": "new@t.com"},
        cookies={"bowhead_jwt": jwt},
    )
    assert seat_full.status_code == 409
    assert seat_full.json()["detail"] == {"code": "seat_full"}


@pytest.mark.asyncio
async def test_team_invite_hides_cross_team_recipient(
    client,
    store,
    monkeypatch,
):
    monkeypatch.setenv("FEATURE_INVITE_ONLY_ACTIVATION", "1")
    monkeypatch.setenv("FEATURE_MULTI_TEAM_AUTHZ", "0")
    await _seed_team(store)
    await _seed_team(store, "team_other")
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(
        store,
        "u_other",
        "other@t.com",
        team_id="team_other",
    )

    response = client.post(
        "/api/v1/admin/members/invite",
        json={"email": "other@t.com"},
        cookies={"bowhead_jwt": _jwt("u_creator", SECRET)},
    )

    assert response.status_code == 404
    assert response.json()["detail"] == {"code": "user_not_found"}
    assert "team_other" not in response.text


@pytest.mark.asyncio
async def test_team_invite_resend_and_revoke_return_not_found(
    client,
    store,
):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    cookies = {"bowhead_jwt": _jwt("u_creator", SECRET)}

    resend = client.post(
        "/api/v1/admin/members/invites/oinv_missing/resend",
        cookies=cookies,
    )
    revoke = client.delete(
        "/api/v1/admin/members/invites/oinv_missing",
        cookies=cookies,
    )

    assert resend.status_code == 404
    assert resend.json()["detail"] == {"code": "invite_not_found"}
    assert revoke.status_code == 404
    assert revoke.json()["detail"] == {"code": "invite_not_found"}


@pytest.mark.parametrize(
    ("status", "code"),
    [
        ("revoked", "invite_status_revoked"),
        ("consumed", "invite_status_consumed"),
        ("satisfied", "invite_status_satisfied"),
        ("expired", "invite_status_expired"),
        ("unexpected", "invite_not_reissuable"),
    ],
)
@pytest.mark.asyncio
async def test_team_invite_resend_returns_stable_terminal_status_code(
    client,
    store,
    status,
    code,
):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    invite_id = await _seed_team_invite(store, f"oinv_{status}")
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute(
            "UPDATE team_invite_tokens SET status=? WHERE id=?",
            (status, invite_id),
        )
        await db.commit()

    response = client.post(
        f"/api/v1/admin/members/invites/{invite_id}/resend",
        cookies={"bowhead_jwt": _jwt("u_creator", SECRET)},
    )

    assert response.status_code == 409
    assert response.json()["detail"] == {"code": code}


@pytest.mark.asyncio
async def test_team_invite_resend_returns_stable_race_error(
    client,
    store,
    monkeypatch,
):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    invite_id = await _seed_team_invite(store, "oinv_race")

    async def fail_reissue(*_args, **_kwargs):
        return False

    monkeypatch.setattr(store, "reissue_team_invite_token", fail_reissue)
    response = client.post(
        f"/api/v1/admin/members/invites/{invite_id}/resend",
        cookies={"bowhead_jwt": _jwt("u_creator", SECRET)},
    )

    assert response.status_code == 409
    assert response.json()["detail"] == {"code": "invite_not_reissuable"}


@pytest.mark.asyncio
async def test_team_invite_resend_returns_stable_cooldown_error(
    client,
    store,
):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    invite_id = await _seed_team_invite(store, "oinv_cooldown")
    cookies = {"bowhead_jwt": _jwt("u_creator", SECRET)}

    first = client.post(
        f"/api/v1/admin/members/invites/{invite_id}/resend",
        cookies=cookies,
    )
    second = client.post(
        f"/api/v1/admin/members/invites/{invite_id}/resend",
        cookies=cookies,
    )

    assert first.status_code == 200
    assert second.status_code == 429
    assert second.json()["detail"] == {"code": "resend_cooldown_1min"}


@pytest.mark.asyncio
async def test_team_invite_resend_backfills_verified_public_entry(
    client,
    store,
):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    invite_id = await _seed_team_invite(store, "oinv_legacy_entry")
    entry = await _seed_public_entry(store)
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute(
            "UPDATE team_invite_tokens SET public_entry_id=NULL WHERE id=?",
            (invite_id,),
        )
        await db.commit()

    context_token = set_public_access_context(
        public_access_context_for_entry(entry),
    )
    try:
        response = client.post(
            f"/api/v1/admin/members/invites/{invite_id}/resend",
            cookies={"bowhead_jwt": _jwt("u_creator", SECRET)},
        )
    finally:
        reset_public_access_context(context_token)

    assert response.status_code == 200, response.text
    persisted = await store.get_team_invite_by_id(invite_id)
    assert persisted is not None
    assert persisted["public_entry_id"] == entry.id
    assert response.json()["invite_url"].startswith(entry.base_url)


@pytest.mark.asyncio
async def test_workspace_grants_drawer_api_upserts_and_revokes(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_member", "m@t.com")
    await _seed_workspace(store, "ws_people")
    await store.add_member(workspace_id="ws_people", user_id="u_creator", role="admin")
    jwt = _jwt("u_creator", SECRET)

    before = client.get(
        "/api/v1/admin/members/u_member/workspace-grants",
        cookies={"bowhead_jwt": jwt},
    )
    assert before.status_code == 200
    assert before.json()["items"][0]["role"] is None
    # Each Space carries its number of active administrators, so the only one can be told apart.
    assert before.json()["items"][0]["admin_count"] == 1

    upsert = client.put(
        "/api/v1/admin/members/u_member/workspace-grants",
        json={"workspace_id": "ws_people", "role": "viewer"},
        cookies={"bowhead_jwt": jwt},
    )
    assert upsert.status_code == 200, upsert.text
    assert await store.get_member_role("ws_people", "u_member") == "viewer"
    after = client.get("/api/v1/admin/members/u_member/workspace-grants", cookies={"bowhead_jwt": jwt})
    assert [(it["role"], it["admin_count"]) for it in after.json()["items"]] == [("viewer", 1)]

    revoke = client.delete(
        "/api/v1/admin/members/u_member/workspace-grants/ws_people",
        cookies={"bowhead_jwt": jwt},
    )
    assert revoke.status_code == 200, revoke.text
    assert await store.get_member_role("ws_people", "u_member") is None


@pytest.mark.asyncio
async def test_archived_workspace_grant_is_readable_but_not_mutable(
    client,
    store,
):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_member", "m@t.com")
    await _seed_workspace(store, "ws_people")
    await store.add_member(
        workspace_id="ws_people",
        user_id="u_member",
        role="viewer",
    )
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute(
            "UPDATE workspaces SET status='archived' WHERE id='ws_people'",
        )
        await db.commit()
    cookies = {"bowhead_jwt": _jwt("u_creator", SECRET)}

    listed = client.get(
        "/api/v1/admin/members/u_member/workspace-grants",
        cookies=cookies,
    )
    upserted = client.put(
        "/api/v1/admin/members/u_member/workspace-grants",
        json={"workspace_id": "ws_people", "role": "member"},
        cookies=cookies,
    )
    revoked = client.delete(
        "/api/v1/admin/members/u_member/workspace-grants/ws_people",
        cookies=cookies,
    )

    assert listed.status_code == 200, listed.text
    archived = next(item for item in listed.json()["items"] if item["workspace_id"] == "ws_people")
    assert archived["status"] == "archived"
    assert archived["role"] == "viewer"
    assert upserted.status_code == 409
    assert upserted.json()["detail"]["code"] == "workspace_archived"
    assert revoked.status_code == 409
    assert revoked.json()["detail"]["code"] == "workspace_archived"
    assert await store.get_member_role("ws_people", "u_member") == "viewer"


@pytest.mark.asyncio
async def test_workspace_grants_upsert_blocks_demoting_sole_workspace_admin(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_member", "m@t.com")
    await _seed_workspace(store, "ws_people")
    await store.add_member(workspace_id="ws_people", user_id="u_member", role="admin")
    jwt = _jwt("u_creator", SECRET)

    demote = client.put(
        "/api/v1/admin/members/u_member/workspace-grants",
        json={"workspace_id": "ws_people", "role": "viewer"},
        cookies={"bowhead_jwt": jwt},
    )
    assert demote.status_code == 422, demote.text
    assert demote.json()["detail"]["code"] == "last_workspace_admin"
    assert await store.get_member_role("ws_people", "u_member") == "admin"


@pytest.mark.asyncio
async def test_workspace_grants_upsert_allows_demoting_workspace_admin_with_peer(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_member", "m@t.com")
    await _seed_workspace(store, "ws_people")
    await store.add_member(workspace_id="ws_people", user_id="u_creator", role="admin")
    await store.add_member(workspace_id="ws_people", user_id="u_member", role="admin")
    jwt = _jwt("u_creator", SECRET)

    demote = client.put(
        "/api/v1/admin/members/u_member/workspace-grants",
        json={"workspace_id": "ws_people", "role": "viewer"},
        cookies={"bowhead_jwt": jwt},
    )
    assert demote.status_code == 200, demote.text
    assert await store.get_member_role("ws_people", "u_member") == "viewer"


@pytest.mark.asyncio
@pytest.mark.parametrize("method", ["PUT", "DELETE"])
@pytest.mark.parametrize("workspace_state", ["missing", "archived", "other_team"])
async def test_workspace_grant_mutations_reject_unavailable_space(
    client,
    store,
    method,
    workspace_state,
):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_member", "m@t.com")
    workspace_id = "ws_unavailable"
    if workspace_state == "archived":
        await _seed_workspace(store, workspace_id)
        async with aiosqlite.connect(store.db_path) as db:
            await db.execute(
                "UPDATE workspaces SET status='archived' WHERE id=?",
                (workspace_id,),
            )
            await db.commit()
    elif workspace_state == "other_team":
        await _seed_team(store, team_id="team_other")
        await _seed_workspace(store, workspace_id, team_id="team_other")
    jwt = _jwt("u_creator", SECRET)
    kwargs = {"json": {"workspace_id": workspace_id, "role": "viewer"}} if method == "PUT" else {}

    response = client.request(
        method,
        ("/api/v1/admin/members/u_member/workspace-grants" if method == "PUT" else f"/api/v1/admin/members/u_member/workspace-grants/{workspace_id}"),
        cookies={"bowhead_jwt": jwt},
        **kwargs,
    )

    expected_status = 409 if workspace_state == "archived" else 404
    expected_code = "workspace_archived" if workspace_state == "archived" else "workspace_not_found"
    assert response.status_code == expected_status
    assert response.json()["detail"] == {"code": expected_code}


@pytest.mark.asyncio
async def test_workspace_grant_upsert_returns_stable_team_mismatch(
    client,
    store,
    monkeypatch,
):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_member", "m@t.com")
    await _seed_workspace(store, "ws_people")
    jwt = _jwt("u_creator", SECRET)

    async def fail_grant(*args, **kwargs):
        raise SpaceGovernanceError("inactive_member")

    monkeypatch.setattr(store, "change_managed_space_membership", fail_grant)
    response = client.put(
        "/api/v1/admin/members/u_member/workspace-grants",
        json={"workspace_id": "ws_people", "role": "viewer"},
        cookies={"bowhead_jwt": jwt},
    )

    assert response.status_code == 409
    assert response.json()["detail"] == {"code": "workspace_team_mismatch"}
    assert "workspace_members requires active team membership" not in response.text


@pytest.mark.asyncio
async def test_workspace_grant_revoke_returns_not_found_for_missing_or_removed_grant(
    client,
    store,
):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_member", "m@t.com")
    await _seed_workspace(store, "ws_people")
    jwt = _jwt("u_creator", SECRET)
    path = "/api/v1/admin/members/u_member/workspace-grants/ws_people"

    missing = client.delete(path, cookies={"bowhead_jwt": jwt})
    assert missing.status_code == 404
    assert missing.json()["detail"] == {"code": "grant_not_found"}

    await store.add_member(
        workspace_id="ws_people",
        user_id="u_member",
        role="viewer",
    )
    first = client.delete(path, cookies={"bowhead_jwt": jwt})
    repeated = client.delete(path, cookies={"bowhead_jwt": jwt})

    assert first.status_code == 200
    assert repeated.status_code == 404
    assert repeated.json()["detail"] == {"code": "grant_not_found"}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "payload",
    [
        {"workspace_id": "", "role": "viewer"},
        {"workspace_id": "ws_people", "role": "owner"},
    ],
)
async def test_workspace_grant_upsert_rejects_invalid_fields_without_mutation(
    client,
    store,
    payload,
):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_member", "m@t.com")
    await _seed_workspace(store, "ws_people")
    jwt = _jwt("u_creator", SECRET)

    response = client.put(
        "/api/v1/admin/members/u_member/workspace-grants",
        json=payload,
        cookies={"bowhead_jwt": jwt},
    )

    assert response.status_code == 422
    assert isinstance(response.json()["detail"], list)
    assert await store.get_member_role("ws_people", "u_member") is None


@pytest.mark.asyncio
@pytest.mark.parametrize("worker_state", ["unstarted", "stopped"])
async def test_local_deactivate_requires_running_account_cleanup(client, app, store, worker_state):
    if worker_state == "unstarted":
        app.state.account_deletion_service = None
        app.state.account_deletion_task = None
    else:
        app.state.account_deletion_task = SimpleNamespace(done=lambda: True)

    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_member", "m@t.com")
    await _seed_workspace(store, "ws_people")
    await store.add_member(workspace_id="ws_people", user_id="u_member", role="viewer")

    response = client.post("/api/v1/admin/team/members/u_member/deactivate", cookies={"bowhead_jwt": _jwt("u_creator", SECRET)})

    assert response.status_code == 503, response.text
    assert response.json()["detail"]["code"] == "account_deletion_not_ready"
    assert "instance administrator" in response.json()["detail"]["message"]
    member = await store.get_user_by_email("m@t.com")
    assert member is not None and member.status == "active"
    assert await store.get_team_role("u_member", "team_g5") == "member"
    assert await store.get_member_role("ws_people", "u_member") == "viewer"
    async with (
        aiosqlite.connect(store.db_path) as db,
        db.execute("SELECT 1 FROM account_deletions WHERE user_id='u_member'") as cursor,
    ):
        assert await cursor.fetchone() is None


@pytest.mark.asyncio
async def test_deactivate_member_removes_from_people_list(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_member", "m@t.com")
    await store.create_credential_recovery_token(
        raw_token="recovery-token-for-deleted-member",
        user_id="u_member",
        team_id="team_g5",
        created_by_user_id="u_creator",
        expires_at="2999-01-01T00:00:00+00:00",
    )
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute(
            "INSERT INTO user_federated_identities(provider,subject,user_id,email_at_link,created_at) "
            "VALUES ('provider','subject','u_member','m@t.com',?)",
            (_now(),),
        )
        await db.commit()
    jwt = _jwt("u_creator", SECRET)

    r = client.post(
        "/api/v1/admin/team/members/u_member/deactivate",
        cookies={"bowhead_jwt": jwt},
    )
    assert r.status_code == 200, r.text
    assert r.json()["identity_deleted"] is True
    deleted = await store.get_user("u_member")
    assert deleted is not None
    assert deleted.status == "deleted"
    assert deleted.email == "u_member@deleted.invalid"
    recovery = await store.get_credential_recovery_token("recovery-token-for-deleted-member")
    assert recovery is not None and recovery["status"] == "revoked"
    async with (
        aiosqlite.connect(store.db_path) as db,
        db.execute(
            "SELECT 1 FROM user_federated_identities WHERE user_id='u_member'",
        ) as cur,
    ):
        assert await cur.fetchone() is None
    body = client.get("/api/v1/admin/members", cookies={"bowhead_jwt": jwt}).json()
    assert {item["user_id"] for item in body["items"]} == {"u_creator"}

    replacement = client.post(
        "/api/v1/admin/members",
        json={"email": "m@t.com", "display_name": "Replacement"},
        cookies={"bowhead_jwt": jwt},
    )
    assert replacement.status_code == 201, replacement.text
    assert replacement.json()["method"] == "created"
    assert replacement.json()["id"] != "u_member"
    assert replacement.json()["display_name"] == "Replacement"
    replacement_token = replacement.json()["recovery_path"].split("token=", 1)[1]
    replacement_recovery = await store.get_credential_recovery_token(replacement_token)
    assert replacement_recovery is not None
    assert replacement_recovery["user_id"] == replacement.json()["id"]
    assert replacement_recovery["purpose"] == "password_reset"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("store_error", "expected_status", "expected_code"),
    [
        ("target_not_found", 404, "target_user_not_found"),
        ("already_inactive", 409, "already_inactive"),
        ("future_internal_state", 400, "deactivate_failed"),
    ],
)
async def test_deactivate_member_normalizes_concurrent_store_failures(
    client,
    store,
    monkeypatch,
    store_error,
    expected_status,
    expected_code,
):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_member", "m@t.com")
    jwt = _jwt("u_creator", SECRET)

    async def fail_deactivate(**kwargs):
        return MemberDeactivationResult(False, store_error)

    monkeypatch.setattr(
        store,
        "admin_soft_delete_member_detailed",
        fail_deactivate,
    )
    response = client.post(
        "/api/v1/admin/team/members/u_member/deactivate",
        cookies={"bowhead_jwt": jwt},
    )

    assert response.status_code == expected_status
    assert response.json()["detail"] == {"code": expected_code}
    if store_error == "future_internal_state":
        assert store_error not in response.text


@pytest.mark.asyncio
async def test_deactivate_member_returns_safe_subagent_lifecycle_blocker(
    client,
    store,
    monkeypatch,
    caplog,
):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_member", "m@t.com")
    jwt = _jwt("u_creator", SECRET)

    async def block_for_subagents(**kwargs):
        return MemberDeactivationResult(
            False,
            "subagent_lifecycle_action_required",
            {
                "enabled_shared": 2,
                "unsafe_agent_name": "must-not-leak",
            },
        )

    monkeypatch.setattr(
        store,
        "admin_soft_delete_member_detailed",
        block_for_subagents,
    )
    with caplog.at_level(
        "WARNING",
        logger="bowhead_gateway.routes.admin_members",
    ):
        response = client.post(
            "/api/v1/admin/team/members/u_member/deactivate",
            cookies={"bowhead_jwt": jwt},
        )

    assert response.status_code == 409
    assert response.json()["detail"] == {
        "code": "subagent_lifecycle_action_required",
        "enabled_shared": 2,
    }
    assert "must-not-leak" not in response.text
    assert "subagent_member_deactivation_blocked" in caplog.text


@pytest.mark.asyncio
async def test_deactivate_member_blocked_when_sole_workspace_admin(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_member", "m@t.com")
    await _seed_workspace(store, "ws_people")
    await store.add_member(workspace_id="ws_people", user_id="u_member", role="admin")
    jwt = _jwt("u_creator", SECRET)

    r = client.post(
        "/api/v1/admin/team/members/u_member/deactivate",
        cookies={"bowhead_jwt": jwt},
    )
    assert r.status_code == 422, r.text
    assert r.json()["detail"]["code"] == "last_workspace_admin"
    assert await store.get_member_role("ws_people", "u_member") == "admin"


@pytest.mark.asyncio
async def test_deactivate_member_removes_workspace_grants_when_safe(client, store):
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_user(store, "u_member", "m@t.com")
    await _seed_workspace(store, "ws_people")
    await store.add_member(workspace_id="ws_people", user_id="u_creator", role="admin")
    await store.add_member(workspace_id="ws_people", user_id="u_member", role="viewer")
    jwt = _jwt("u_creator", SECRET)

    r = client.post(
        "/api/v1/admin/team/members/u_member/deactivate",
        cookies={"bowhead_jwt": jwt},
    )
    assert r.status_code == 200, r.text
    assert await store.get_member_role("ws_people", "u_member") is None


@pytest.mark.asyncio
async def test_team_invite_explicit_space_assignment_and_revision_edit(
    client,
    store,
    monkeypatch,
):
    monkeypatch.setenv("FEATURE_INVITE_ONLY_ACTIVATION", "1")
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    await _seed_workspace(store, "ws_people")
    entry = await _seed_public_entry(store)
    cookies = {"bowhead_jwt": _jwt("u_creator", SECRET)}

    context_token = set_public_access_context(
        public_access_context_for_entry(entry),
    )
    try:
        created = client.post(
            "/api/v1/admin/members/invite",
            json={
                "email": "assigned@example.com",
                "assignment_mode": "spaces",
                "initial_workspace_grants": [
                    {"workspace_id": "ws_people", "role": "viewer"},
                ],
            },
            cookies=cookies,
        )
    finally:
        reset_public_access_context(context_token)

    assert created.status_code == 200, created.text
    body = created.json()
    assert body["method"] == "created"
    assert body["assignment_mode"] == "spaces"
    assert body["assignment_revision"] == 1
    assert body["initial_workspace_grants"][0]["workspace_id"] == "ws_people"

    edited = client.patch(
        f"/api/v1/admin/members/invites/{body['invite_id']}/assignment",
        json={
            "assignment_mode": "team_only",
            "initial_workspace_grants": [],
            "expected_assignment_revision": 1,
        },
        cookies=cookies,
    )
    stale = client.patch(
        f"/api/v1/admin/members/invites/{body['invite_id']}/assignment",
        json={
            "assignment_mode": "team_only",
            "initial_workspace_grants": [],
            "expected_assignment_revision": 1,
        },
        cookies=cookies,
    )

    assert edited.status_code == 200, edited.text
    assert edited.json()["invite"]["assignment_mode"] == "team_only"
    assert edited.json()["invite"]["assignment_revision"] == 2
    assert stale.status_code == 409
    assert stale.json()["detail"] == {
        "code": "stale_invite_assignment",
        "details": {"current_assignment_revision": 2},
    }


@pytest.mark.asyncio
@pytest.mark.parametrize("case", ["archived", "other_team"])
async def test_team_invite_rejects_initial_grant_to_archived_or_foreign_space(
    client,
    store,
    monkeypatch,
    case,
):
    # After c7a14d057 removed email invitations from space pages, invitations with initial spaces use team invitations only;
    # archived/foreign-team spaces cannot be initial grants (invalid_initial_workspace_grant), and no invitation persists.
    monkeypatch.setenv("FEATURE_INVITE_ONLY_ACTIVATION", "1")
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    if case == "other_team":
        await _seed_team(store, team_id="team_other")
        await _seed_workspace(store, "ws_target", team_id="team_other")
    else:
        await _seed_workspace(store, "ws_target")
        async with aiosqlite.connect(store.db_path) as db:
            await db.execute("UPDATE workspaces SET status='archived' WHERE id='ws_target'")
            await db.commit()
    entry = await _seed_public_entry(store)

    context_token = set_public_access_context(
        public_access_context_for_entry(entry),
    )
    try:
        response = client.post(
            "/api/v1/admin/members/invite",
            json={
                "email": "newcomer@example.com",
                "assignment_mode": "spaces",
                "initial_workspace_grants": [{"workspace_id": "ws_target", "role": "member"}],
            },
            cookies={"bowhead_jwt": _jwt("u_creator", SECRET)},
        )
    finally:
        reset_public_access_context(context_token)

    assert response.status_code == 422, response.text
    assert response.json()["detail"]["code"] == "invalid_initial_workspace_grant"
    async with aiosqlite.connect(store.db_path) as db, db.execute("SELECT COUNT(*) FROM team_invite_tokens") as cur:
        assert (await cur.fetchone())[0] == 0


@pytest.mark.parametrize("stored_seats", [0, 1, 10**6])
async def test_community_invites_ignore_legacy_seat_column(client, app, store, monkeypatch, stored_seats):
    from bowhead_core.entitlements import CommunityResolver

    monkeypatch.setenv("FEATURE_INVITE_ONLY_ACTIVATION", "1")
    await _seed_team(store)
    await _seed_user(store, "u_creator", "c@t.com", is_creator=True)
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute("UPDATE teams SET max_seats=?", (stored_seats,))
        await db.commit()
    app.state.edition = "community"
    app.state.entitlements = CommunityResolver(mode="local", user_store=store)
    store.set_seat_guard(app.state.entitlements)
    entry = await _seed_public_entry(store)
    context = set_public_access_context(public_access_context_for_entry(entry))
    try:
        response = client.post(
            "/api/v1/admin/members/invite",
            json={"email": "community-member@example.com"},
            cookies={"bowhead_jwt": _jwt("u_creator", SECRET)},
        )
    finally:
        reset_public_access_context(context)
    assert response.status_code == 200, response.text
    assert response.json()["invite_url"].startswith(entry.base_url)


@pytest.mark.asyncio
async def test_team_member_import_previews_applies_and_preserves_roles(client, store) -> None:
    client.app.state.deployment_mode = "saas"
    await _seed_team(store)
    await _seed_team(store, "team_other")
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_workspace(store)
    await _seed_workspace(store, "ws_support", name="Support")
    await _seed_workspace(store, "ws_full_name", name="People Space; Support")
    await _seed_workspace(store, "ws_other", team_id="team_other", name="Missing")
    await store.add_member(workspace_id="ws_people", user_id="u_creator", role="admin")
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute("UPDATE users SET display_name=? WHERE id=?", ("Original name", "u_creator"))
        await db.commit()
    headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}
    source = (
        "空间,邮箱,昵称\n"
        "People Space；Missing; Support,NEW@t.com,New Member\n"
        "people space,new@t.com,New Member\n"
        "People Space; Support,literal@t.com,\n"
        "People Space,owner@t.com,Overwrite Attempt\n"
        ",team-only@t.com,\n"
        "People Space,invalid,\n"
    ).encode("utf-8-sig")

    def submit(phase: str, plan=None):
        params = {"team_id": "team_g5", "file_format": "csv"}
        if plan:
            params.update(space_checks=plan["space_checks"], creation_nonce=plan["creation_nonce"])
        return client.post(f"/api/v1/admin/members/import/{phase}", params=params, headers=headers, content=source)

    preview = submit("preview")
    assert preview.status_code == 200, preview.text
    plan = preview.json()
    assert plan["planned_spaces"] == ["Missing"]
    assert plan["counts"] == {"created": 3, "existing": 1, "joined": 0, "invited": 0, "spaces": 4, "skipped_spaces": 0, "errors": 1}
    assert preview.json()["rows"][0]["spaces"] == [
        {"name": "People Space", "status": "space_added"},
        {"name": "Missing", "status": "space_planned"},
        {"name": "Support", "status": "space_added"},
    ]
    assert await store.get_user_by_email("new@t.com") is None

    result = submit("apply", plan)
    assert result.status_code == 200, result.text
    assert result.json()["rows"][0]["spaces"][1] == {"name": "Missing", "status": "space_added"}
    assert result.json()["rows"][1]["space_status"] == "space_duplicate"
    assert result.json()["rows"][2]["spaces"] == [{"name": "People Space; Support", "status": "space_added"}]
    assert result.json()["rows"][3]["space_status"] == "space_existing"
    user = await store.get_user_by_email("new@t.com")
    assert user and user.display_name == "New Member" and not user.password_hash and not user.email_verified
    assert await store.get_team_role(user.id, "team_g5") == "member"
    assert await store.count_active_seats("team_g5") == 4
    assert await store.get_member_role("ws_people", user.id) == "viewer"
    assert await store.get_member_role("ws_support", user.id) == "viewer"
    assert await store.get_member_role("ws_other", user.id) is None
    literal_user = await store.get_user_by_email("literal@t.com")
    assert literal_user is not None
    assert await store.get_member_role("ws_full_name", literal_user.id) == "viewer"
    assert await store.get_member_role("ws_support", literal_user.id) is None
    assert await store.get_member_role("ws_people", "u_creator") == "admin"
    owner = await store.get_user("u_creator")
    assert owner and owner.display_name == "Original name"

    retry = submit("apply", plan)
    assert retry.status_code == 200, retry.text
    assert retry.json()["counts"]["created"] == retry.json()["counts"]["spaces"] == 0
    assert await store.count_active_seats("team_g5") == 4


@pytest.mark.asyncio
@pytest.mark.parametrize("conflict", [False, True])
async def test_team_member_import_plans_one_space_for_an_archived_name(client, store, conflict) -> None:
    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_workspace(store)
    await _seed_workspace(store, "ws_archived", name="Sales")
    assert await store.set_workspace_status(workspace_id="ws_archived", team_id="team_g5", status="archived")
    headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}
    params = {"team_id": "team_g5", "file_format": "csv"}
    source = b"Email,Space\nfirst@t.com,Sales\nsecond@t.com,sales\nowner@t.com,ws_archived\n"

    def submit(phase, extra=None):
        return client.post(f"/api/v1/admin/members/import/{phase}", params={**params, **(extra or {})}, headers=headers, content=source).json()

    plan = submit("preview")
    assert plan["planned_spaces"] == ["Sales"]
    assert [row["space_status"] for row in plan["rows"]] == ["space_planned", "space_planned", "space_archived"]
    assert await store.list_active_workspace_ids("team_g5") == ["ws_people"]
    assert not await store.get_user_by_email("first@t.com")
    if conflict:
        await _seed_workspace(store, "ws_concurrent", name="Sales")
    approval = {key: plan[key] for key in ("space_checks", "creation_nonce")}
    result = submit("apply", approval)
    spaces = await store.list_team_workspace_grants_for_user(team_id="team_g5", user_id="u_creator")
    (target,) = [space for space in spaces if space["name"] == "Sales"]
    assert (await store.get_workspace("ws_archived"))["status"] == "archived"
    if conflict:
        assert [row["member_status"] for row in result["rows"][:2]] == ["import_spaces_changed"] * 2
        assert not await store.get_user_by_email("first@t.com")
        assert target["workspace_id"] == "ws_concurrent"
    else:
        assert target["role"] == "admin"
        for email in ("first@t.com", "second@t.com"):
            person = await store.get_user_by_email(email)
            assert await store.get_member_role(target["workspace_id"], person.id) == "viewer"
        assert submit("apply", approval)["counts"]["spaces"] == 0
        assert await store.list_active_workspace_ids("team_g5") == sorted(["ws_people", target["workspace_id"]])


@pytest.mark.asyncio
async def test_team_member_import_requires_an_id_for_multiple_active_name_matches(client, store) -> None:
    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_workspace(store, "ws_first", name="Sales")
    await _seed_workspace(store, "ws_second", name="Sales")
    headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}
    params = {"team_id": "team_g5", "file_format": "csv"}

    def preview(target):
        data = f"Email,Space\nnew@t.com,{target}\n".encode()
        response = client.post("/api/v1/admin/members/import/preview", params=params, headers=headers, content=data)
        assert response.status_code == 200, response.text
        return data, response.json()

    assert preview("Sales")[1]["rows"][0]["space_status"] == "space_ambiguous"
    data, selected = preview("ws_second")
    assert selected["rows"][0]["space_status"] == "space_added"
    response = client.post(
        "/api/v1/admin/members/import/apply",
        params={**params, "space_checks": selected["space_checks"]},
        headers=headers,
        content=data,
    )
    assert response.status_code == 200, response.text
    user = await store.get_user_by_email("new@t.com")
    assert user is not None
    assert await store.get_member_role("ws_first", user.id) is None
    assert await store.get_member_role("ws_second", user.id) == "viewer"


@pytest.mark.asyncio
async def test_team_member_import_cannot_switch_space_targets_after_preview(client, store) -> None:
    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_workspace(store, "ws_marketing", name="Marketing")
    await _seed_workspace(store, "ws_support", name="Support")
    await _seed_workspace(store, "ws_literal", name="Marketing; Support")
    headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}
    source = b"Email,Space\nnew@t.com,Marketing; Support\n"

    def submit(phase: str, checks: list[str] | None = None):
        params: dict[str, str | list[str]] = {"team_id": "team_g5", "file_format": "csv"}
        if checks is not None:
            params["space_checks"] = checks
        return client.post(f"/api/v1/admin/members/import/{phase}", params=params, headers=headers, content=source)

    preview = submit("preview").json()
    assert preview["rows"][0]["spaces"] == [{"name": "Marketing; Support", "status": "space_added"}]
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute("UPDATE workspaces SET name='Renamed', name_key='renamed' WHERE id='ws_literal'")
        await db.commit()
    stale = submit("apply", preview["space_checks"])
    assert stale.status_code == 200, stale.text
    assert stale.json()["rows"][0]["member_status"] == "import_spaces_changed"
    assert await store.get_user_by_email("new@t.com") is None

    updated = submit("preview").json()
    assert [space["name"] for space in updated["rows"][0]["spaces"]] == ["Marketing", "Support"]
    result = submit("apply", updated["space_checks"])
    assert result.status_code == 200, result.text
    assert result.json()["counts"]["spaces"] == 2


@pytest.mark.asyncio
@pytest.mark.parametrize("space_role", ["admin", "member", "viewer"])
async def test_team_member_import_grants_the_chosen_space_role(client, store, space_role) -> None:
    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_workspace(store)
    headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}
    source = b"Email,Space\nnew@t.com,People Space\n"

    def submit(phase: str, checks: list[str] | None = None):
        params: dict[str, str | list[str]] = {"team_id": "team_g5", "file_format": "csv", "space_role": space_role}
        if checks is not None:
            params["space_checks"] = checks
        return client.post(f"/api/v1/admin/members/import/{phase}", params=params, headers=headers, content=source)

    preview = submit("preview").json()
    result = submit("apply", preview["space_checks"])
    assert result.status_code == 200, result.text
    assert result.json()["rows"][0]["spaces"] == [{"name": "People Space", "status": "space_added"}]
    user = await store.get_user_by_email("new@t.com")
    assert user is not None
    assert await store.get_member_role("ws_people", user.id) == space_role


@pytest.mark.asyncio
async def test_team_member_import_refuses_an_unknown_or_changed_space_role(client, store) -> None:
    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_workspace(store)
    headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}
    source = b"Email,Space\nnew@t.com,People Space\n"

    def submit(phase: str, space_role: str | None, checks: list[str] | None = None):
        params: dict[str, str | list[str]] = {"team_id": "team_g5", "file_format": "csv"}
        if space_role is not None:
            params["space_role"] = space_role
        if checks is not None:
            params["space_checks"] = checks
        return client.post(f"/api/v1/admin/members/import/{phase}", params=params, headers=headers, content=source)

    unknown = submit("preview", "editor")
    assert unknown.status_code == 422
    assert unknown.json()["detail"]["code"] == "invalid_space_role"

    # The preview reviewed Member; an apply that sends another role changes nothing.
    preview = submit("preview", "member").json()
    changed = submit("apply", "admin", preview["space_checks"])
    assert changed.status_code == 200, changed.text
    assert changed.json()["rows"][0]["member_status"] == "import_spaces_changed"
    assert await store.get_user_by_email("new@t.com") is None

    # Omitted or empty keeps the original read-only grant.
    preview = submit("preview", "").json()
    applied = submit("apply", None, preview["space_checks"])
    assert applied.json()["rows"][0]["member_status"] == "created"
    user = await store.get_user_by_email("new@t.com")
    assert user is not None
    assert await store.get_member_role("ws_people", user.id) == "viewer"


@pytest.mark.asyncio
async def test_team_member_import_invites_with_the_chosen_space_role(client, store, monkeypatch) -> None:
    monkeypatch.setenv("FEATURE_MULTI_TEAM_AUTHZ", "1")
    client.app.state.deployment_mode = "saas"
    await _seed_team(store)
    await _seed_team(store, "team_other")
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_user(store, "u_external", "external@t.com", team_id="team_other")
    await _seed_public_entry(store)
    await _seed_workspace(store)
    headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}

    def submit(phase: str, checks: list[str] | None = None):
        params: dict[str, str | list[str]] = {"team_id": "team_g5", "file_format": "csv", "space_role": "member"}
        if checks is not None:
            params["space_checks"] = checks
        return client.post(
            f"/api/v1/admin/members/import/{phase}", params=params, headers=headers, content=b"Email,Space\nexternal@t.com,People Space\n"
        )

    preview = submit("preview").json()
    result = submit("apply", preview["space_checks"])
    assert result.status_code == 200, result.text
    assert result.json()["rows"][0]["member_status"] == "invited"
    invites = await store.list_team_invites("team_g5")
    grants = await store.list_team_invite_workspace_grants(invites[0]["id"])
    assert [(grant["workspace_id"], grant["role"]) for grant in grants] == [("ws_people", "member")]


async def test_member_import_counts_pending_invite_spaces_before_creating_more(client, store, tmp_path, monkeypatch):
    from bowhead_core.artifact_store import ArtifactStore, LocalBackend
    from bowhead_core.config_draft_store import ConfigDraftStore
    from bowhead_core.space_governance import MAX_INITIAL_INVITE_SPACES
    from bowhead_gateway.configuration_membership import ImportInput, _import_plan, _preview_import
    from bowhead_gateway.routes import config_proposals
    from bowhead_gateway.teams.member_import import read_import_rows

    monkeypatch.setenv("FEATURE_MULTI_TEAM_AUTHZ", "1")
    client.app.state.deployment_mode = "saas"
    await _seed_team(store)
    await _seed_team(store, "team_other")
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_user(store, "u_external", "external@t.com", team_id="team_other")
    await _seed_public_entry(store)
    old_ids = [f"ws_invite_{index}" for index in range(MAX_INITIAL_INVITE_SPACES)]
    for space_id in old_ids:
        await _seed_workspace(store, space_id, name=space_id)

    async def add_pending_grants(space_ids):
        await store.create_or_merge_team_invite(
            team_id="team_g5",
            invited_email="external@t.com",
            raw_token="test-space-limit-token",
            expires_at="2099-01-01T00:00:00+00:00",
            assignment_mode="spaces",
            initial_workspace_grants=[{"workspace_id": space_id, "role": "viewer"} for space_id in space_ids],
            invited_by="u_creator",
            preserve_existing_grants=True,
        )

    def submit(phase, data, plan=None):
        params = {"team_id": "team_g5", "file_format": "csv"}
        if plan:
            params.update(space_checks=plan["space_checks"], creation_nonce=plan["creation_nonce"])
        return client.post(
            f"/api/v1/admin/members/import/{phase}",
            params=params,
            headers={"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"},
            content=data,
        ).json()

    await add_pending_grants(old_ids[:-1])
    data = b"Email,Space\nexternal@t.com,New Space\n"
    plan = submit("preview", data)
    assert plan["planned_spaces"] == ["New Space"]
    overflowing = data + b"external@t.com,Another Space\n"
    preview = submit("preview", overflowing)
    assert preview["planned_spaces"] == []
    assert preview["rows"][0]["member_status"] == "too_many_initial_workspace_grants"
    operations, issues, _ = await _import_plan(
        store,
        "team_g5",
        old_ids[0],
        "team",
        read_import_rows(overflowing, "csv"),
        ImportInput(mode="add"),
        local=False,
        creation_plan={},
    )
    assert operations == []
    assert [issue["code"] for issue in issues] == ["too_many_initial_workspace_grants"]

    artifacts = ArtifactStore(str(store.db_path), LocalBackend(tmp_path / "capacity-artifacts"))
    await artifacts.initialize()
    client.app.state.config_draft_store = ConfigDraftStore(store.db_path)
    client.app.include_router(config_proposals.router)

    async def emit(_event):
        return True

    ctx = SimpleNamespace(
        user_id="u_creator",
        team_id="team_g5",
        workspace_id=old_ids[0],
        session_id="s_test",
        turn_id="t_test",
        artifact_store=artifacts,
        parent_bus=SimpleNamespace(emit=emit),
    )
    chat_plan = await _preview_import(
        client.app, ctx, "team", SimpleNamespace(id="art_invite"), read_import_rows(data, "csv"), ImportInput(mode="add")
    )
    assert chat_plan["planned_space_count"] == 1

    await add_pending_grants(old_ids[-1:])
    result = submit("apply", data, plan)
    assert result["rows"][0]["member_status"] == "too_many_initial_workspace_grants"
    proposal_url = f"/api/v1/config-proposals/{chat_plan['proposal_id']}"
    headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}
    assert client.post(proposal_url + "/apply", headers=headers).status_code == 200
    result_rows = client.get(proposal_url, headers=headers).json()["membership_result"]["rows"]
    assert {row["code"] for row in result_rows} == {"too_many_initial_workspace_grants", "membership_dependency_failed"}
    assert await store.list_active_workspace_ids("team_g5") == sorted(old_ids)


@pytest.mark.asyncio
async def test_team_member_import_respects_team_role_and_seat_ceiling(client, store, monkeypatch) -> None:
    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_user(store, "u_normal", "normal@t.com")
    await _seed_workspace(store)
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute("UPDATE teams SET max_seats=3 WHERE id='team_g5'")
        await db.commit()

    def apply(user_id: str, team_id: str = "team_g5"):
        return client.post(
            f"/api/v1/admin/members/import/apply?team_id={team_id}&file_format=csv",
            headers={"Authorization": f"Bearer {_jwt(user_id, SECRET)}"},
            content=b"Email,Space\nfirst@t.com,\nsecond@t.com,\nnormal@t.com,People Space\n",
        )

    assert apply("u_normal").status_code == 403
    assert apply("u_creator", "team_other").status_code == 409
    path = "/api/v1/admin/members/import/template?file_format=csv&locale=fr-FR"
    owner_headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}
    assert client.get(f"{path}&team_id=team_g5", headers={"Authorization": f"Bearer {_jwt('u_normal', SECRET)}"}).status_code == 403
    assert client.get(f"{path}&team_id=team_other", headers=owner_headers).json()["detail"]["code"] == "team_changed"
    template = client.get(f"{path}&team_id=team_g5", headers=owner_headers)
    assert template.status_code == 200
    assert template.headers["content-disposition"] == 'attachment; filename="team-members.csv"'
    assert template.content.decode("utf-8-sig") == "Adresse e-mail,Nom affiché,Espace\r\n"

    def unavailable(file_format: str, locale: str) -> bytes:
        raise OSError("test workbook initialization failure")

    monkeypatch.setattr("bowhead_gateway.routes.admin_members.build_import_template", unavailable)
    failure = client.get(f"{path}&team_id=team_g5", headers=owner_headers)
    assert failure.status_code == 503
    assert failure.json()["detail"]["code"] == "template_unavailable"
    result = apply("u_creator")
    assert result.status_code == 200, result.text
    assert [row["member_status"] for row in result.json()["rows"]] == ["created", "seat_full", "existing"]
    assert await store.count_active_seats("team_g5") == 3
    assert await store.get_member_role("ws_people", "u_normal") == "viewer"


@pytest.mark.asyncio
async def test_team_member_import_keeps_pending_saas_invitation_grants(client, store, monkeypatch) -> None:
    monkeypatch.setenv("FEATURE_MULTI_TEAM_AUTHZ", "1")
    client.app.state.deployment_mode = "saas"
    await _seed_team(store)
    await _seed_team(store, "team_other")
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_user(store, "u_external", "external@t.com", team_id="team_other")
    await _seed_public_entry(store)
    await _seed_workspace(store)
    await _seed_workspace(store, "ws_support", name="Support")
    await _seed_workspace(store, "ws_extra", name="Extra")
    pending_ids = [f"ws_pending_{index}" for index in range(18)]
    async with aiosqlite.connect(store.db_path) as db:
        now = _now()
        await db.executemany(
            "INSERT INTO workspaces(id,team_id,name,status,created_at,updated_at) VALUES (?,'team_g5',?,'active',?,?)",
            [(workspace_id, f"Pending {index}", now, now) for index, workspace_id in enumerate(pending_ids)],
        )
        await db.commit()
    headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}
    initial = client.post(
        "/api/v1/admin/members/invite",
        headers=headers,
        json={
            "email": "external@t.com",
            "assignment_mode": "spaces",
            "initial_workspace_grants": [
                {"workspace_id": "ws_people", "role": "member"},
                *({"workspace_id": workspace_id, "role": "viewer"} for workspace_id in pending_ids),
            ],
        },
    )
    assert initial.status_code == 200, initial.text

    def submit(phase: str, spaces: str):
        return client.post(
            f"/api/v1/admin/members/import/{phase}?team_id=team_g5&file_format=csv",
            headers=headers,
            content=f"Email,Space\nexternal@t.com,{spaces}\n".encode(),
        )

    preview = submit("preview", "People Space; Support")
    assert preview.json()["rows"][0]["member_status"] == "invited"
    invite_id = initial.json()["invite_id"]
    assert len(await store.list_team_invite_workspace_grants(invite_id)) == 19

    result = submit("apply", "People Space; Support")
    assert result.status_code == 200, result.text
    assert result.json()["rows"][0]["member_status"] == "invited"
    assert await store.get_team_role("u_external", "team_g5") is None
    grants = await store.list_team_invite_workspace_grants(invite_id)
    assert {(grant["workspace_id"], grant["role"]) for grant in grants} == {
        ("ws_people", "member"),
        ("ws_support", "viewer"),
        *((workspace_id, "viewer") for workspace_id in pending_ids),
    }
    for phase in ("preview", "apply"):
        overflow = submit(phase, "People Space; Extra")
        assert overflow.status_code == 200, overflow.text
        assert overflow.json()["rows"][0]["member_status"] == "too_many_initial_workspace_grants"
    assert await store.list_team_invite_workspace_grants(invite_id) == grants


@pytest.mark.asyncio
async def test_team_member_imported_account_can_set_its_first_password(client, store, monkeypatch) -> None:
    from urllib.parse import parse_qs, urlsplit

    from bowhead_core import email_config
    from bowhead_gateway import identity_email

    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    result = client.post(
        "/api/v1/admin/members/import/apply?team_id=team_g5&file_format=csv",
        headers={"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"},
        content=b"Email\nnew@t.com\n",
    )
    assert result.status_code == 200 and result.json()["counts"]["created"] == 1

    async def smtp_config(*_args):
        return object()

    async def render(*_args, action_path, **_kwargs):
        return SimpleNamespace(subject="Reset", text_body=action_path, html_body="")

    tokens = []

    async def deliver(to, _subject, text_body, **_kwargs):
        assert to == "new@t.com"
        tokens.extend(parse_qs(urlsplit(text_body).query)["token"])
        return True, None

    monkeypatch.setattr(email_config, "resolve_smtp_config", smtp_config)
    monkeypatch.setattr(identity_email, "render_identity_email", render)
    monkeypatch.setattr(email_config, "deliver_email", deliver)
    forgot = client.post("/api/v1/auth/forgot-password", json={"email": "new@t.com"})
    assert forgot.status_code == 200, forgot.text
    reset = client.post("/api/v1/auth/reset-password", json={"token": tokens[0], "new_password": "StrongPassword#2026"})
    assert reset.status_code == 200, reset.text
    user = await store.get_user_by_email("new@t.com")
    assert user and user.email_verified and user.password_hash
    login = client.post("/api/v1/auth/login", json={"email": "new@t.com", "password": "StrongPassword#2026"})
    assert login.status_code == 200, login.text


@pytest.mark.asyncio
async def test_concurrent_team_member_imports_consume_one_seat_and_grant_once(store) -> None:
    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_workspace(store)
    start = asyncio.Event()

    async def apply():
        await start.wait()
        return await store.import_team_member(
            team_id="team_g5",
            actor_id="u_creator",
            email="new@t.com",
            nickname=None,
            space_keys={"people space"},
            tier="ultra",
            max_seats=2,
            local=False,
            preview=False,
            nickname_error=None,
        )

    async with asyncio.TaskGroup() as group:
        first = group.create_task(apply())
        second = group.create_task(apply())
        start.set()
    results = [first.result(), second.result()]
    assert {result[0] for result in results} == {"created", "existing"}
    assert results[0][1] == results[1][1]
    assert {result[2]["people space"][0] for result in results} == {"space_added", "space_existing"}
    assert await store.count_active_seats("team_g5") == 2


@pytest.mark.asyncio
async def test_team_member_imported_account_can_sign_in_with_sso(client, store, monkeypatch) -> None:
    from urllib.parse import parse_qs, urlsplit

    import httpx2
    import respx
    from bowhead_gateway.routes import oauth

    monkeypatch.setenv("BOWHEAD_EMAIL_VERIFY_REQUIRED", "1")
    monkeypatch.setenv("BOWHEAD_OAUTH_FEISHU_APP_ID", "test-client")
    monkeypatch.setenv("BOWHEAD_OAUTH_FEISHU_APP_SECRET", "test-secret")
    client.app.state.deployment_mode = "saas"
    client.app.add_middleware(PublicEntryContextMiddleware)
    client.app.include_router(oauth.router, prefix="/api/v1/auth/oauth")
    await _seed_team(store)
    entry = await _seed_public_entry(store)
    client.app.state.public_entry_store = PublicEntryStore(store.db_path)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    result = client.post(
        "/api/v1/admin/members/import/apply?team_id=team_g5&file_format=csv",
        headers={"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"},
        content=b"Email\nnew@t.com\n",
    )
    assert result.status_code == 200 and result.json()["counts"]["created"] == 1

    start = client.get(f"{entry.base_url}/api/v1/auth/oauth/feishu/login")
    assert start.status_code == 200, start.text
    state = parse_qs(urlsplit(start.json()["redirect_url"]).query)["state"][0]
    provider = oauth._PROVIDERS["feishu"]
    with respx.mock:
        respx.post(provider["token_url"]).mock(return_value=httpx2.Response(200, json={"access_token": "provider-token"}))
        respx.get(provider["userinfo_url"]).mock(return_value=httpx2.Response(200, json={"email": "new@t.com", "open_id": "provider-user"}))
        callback = client.get(
            f"{entry.base_url}/api/v1/auth/oauth/feishu/callback", params={"code": "provider-code", "state": state}, follow_redirects=False
        )
    assert callback.status_code == 303
    user = await store.get_user_by_email("new@t.com")
    assert user and user.email_verified and user.password_hash is None
    linked = await store.get_user_by_federated_identity("feishu", "provider-user")
    assert linked and linked.id == user.id
    me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {callback.cookies['bowhead_jwt']}"})
    assert me.status_code == 200, me.text
    assert me.json()["id"] == user.id and me.json()["team_id"] == "team_g5"


async def test_team_member_import_commits_next_space_after_single_grant_failure(client, store, monkeypatch):
    client.app.state.deployment_mode = "saas"
    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_workspace(store)
    await _seed_workspace(store, "ws_support", name="Support")
    real_grant = store.add_import_space_grant
    called = []

    async def fail_first(*args):
        called.append(args[3])
        if len(called) == 1:
            raise SpaceGovernanceError("space_write_failed")
        return await real_grant(*args)

    monkeypatch.setattr(store, "add_import_space_grant", fail_first)
    response = client.post(
        "/api/v1/admin/members/import/apply?team_id=team_g5&file_format=csv",
        headers={"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"},
        content=b"Email,Space\nnew@t.com,People Space; Support\n",
    )
    assert response.status_code == 200, response.text
    assert response.json()["counts"]["created"] == 1
    assert response.json()["counts"]["skipped_spaces"] == 1
    assert {space["status"] for space in response.json()["rows"][0]["spaces"]} == {"space_write_failed", "space_added"}
    target = await store.get_user_by_email("new@t.com")
    assert await store.get_member_role(called[0], target.id) is None
    assert await store.get_member_role(called[1], target.id) == "viewer"


@pytest.mark.parametrize(
    "mode, expected_actions",
    [
        ("add", ["space_member_add"]),
        ("sync", ["space_member_add", "space_member_remove", "space_member_remove"]),
        ("replace", ["space_member_add", "space_member_remove"]),
        ("replace_new", ["space_create", "space_member_add", "space_member_remove"]),
    ],
)
async def test_configuration_membership_applies_reviewed_diff_and_replays_receipt(client, store, tmp_path, mode, expected_actions):
    from bowhead_core.artifact_store import ArtifactStore, LocalBackend
    from bowhead_core.config_draft_store import ConfigDraftStore
    from bowhead_gateway.configuration_membership import ImportInput, _preview_import
    from bowhead_gateway.routes import config_proposals
    from bowhead_gateway.teams.member_import import read_import_rows

    client.app.state.deployment_mode = "saas"
    client.app.state.config_draft_store = ConfigDraftStore(store.db_path)
    client.app.include_router(config_proposals.router)
    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_user(store, "u_member", "member@t.com")
    for key in "abcd":
        await _seed_workspace(store, "ws_" + key, name=key.upper())
    for key, role in (("b", "member"), ("c", "admin"), ("d", "viewer")):
        await store.add_member(workspace_id="ws_" + key, user_id="u_member", role=role)
    data = b"Directory export\nFull name,Work email,Assigned spaces,Unrelated\nMember,member@t.com,A; B,x\nNew,new@t.com,D,x\n"
    if mode == "replace_new":
        data = data.replace(b",A; B,", b",Future; B,")
    rows = read_import_rows(
        data,
        "csv",
        columns={"email": 2, "nickname": 1, "space": 3},
        header_line=2,
    )
    assert rows[0].line == 3
    artifacts = ArtifactStore(str(store.db_path), LocalBackend(tmp_path / "membership-review"))
    await artifacts.initialize()
    events = []

    async def emit(event):
        events.append(event)
        return True

    ctx = SimpleNamespace(
        user_id="u_creator",
        team_id="team_g5",
        workspace_id="ws_b",
        session_id="s_membership",
        turn_id="t_membership",
        artifact_store=artifacts,
        parent_bus=SimpleNamespace(emit=emit),
    )
    preview = await _preview_import(
        client.app,
        ctx,
        "team",
        SimpleNamespace(id="art_test"),
        rows,
        ImportInput(mode="add" if mode.startswith("replace") else mode),
        {"replace": ("D", "A"), "replace_new": ("D", None)}.get(mode),
    )
    assert preview["status"] == "awaiting_confirmation", preview
    assert preview["mode"] == ("replace" if mode.startswith("replace") else mode)
    assert preview["planned_space_count"] == (1 if mode == "replace_new" else 0)
    assert not preview["issues"]
    account_actions = [] if mode.startswith("replace") else ["team_member_add", "space_member_add"]
    [event] = events
    assert [row["field"] for row in event.payload["rows"]] == ["membership_" + action for action in (*expected_actions, *account_actions)]
    assert await store.get_member_role("ws_a", "u_member") is None
    headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}
    url = f"/api/v1/config-proposals/{preview['proposal_id']}"
    applied = client.post(url + "/apply", headers=headers)
    assert applied.status_code == 200, applied.text
    saved = client.get(url, headers=headers).json()
    assert saved["status"] == "applied", saved
    result = saved["membership_result"]
    assert result == client.post(url + "/apply", headers=headers).json()["membership_result"]
    assigned_id = "ws_a"
    if mode == "replace_new":
        spaces = await store.list_team_workspace_grants_for_user(team_id="team_g5", user_id="u_member")
        (target,) = [space for space in spaces if space["name"] == "Future"]
        assigned_id = target["workspace_id"]
    assert await store.get_member_role(assigned_id, "u_member") == "viewer"
    assert await store.get_member_role("ws_b", "u_member") == "member"
    assert await store.get_member_role("ws_c", "u_member") == "admin"
    assert await store.get_member_role("ws_d", "u_member") == ("viewer" if mode == "add" else None)
    added = await store.get_user_by_email("new@t.com")
    if mode.startswith("replace"):
        assert added is None
    else:
        assert added and await store.get_member_role("ws_d", added.id) == "viewer"
    if mode == "sync":
        assert any(row.get("code") == "last_workspace_admin" for row in result["rows"])


async def test_membership_tools_filter_scope_and_apply_rechecks_revoked_access(client, store, tmp_path):
    from io import BytesIO

    import openpyxl
    from bowhead_core.agents._lead_context import reset_current_peer_name, set_current_peer_name
    from bowhead_core.artifact_store import ArtifactStore, LocalBackend
    from bowhead_core.chat_turn_source import ChatTurnUserSource
    from bowhead_core.config_draft_store import ConfigDraftStore
    from bowhead_core.configuration_agent import prepare_configuration_agent
    from bowhead_core.session_store import SessionStore
    from bowhead_core.tool_registry import ToolRegistry
    from bowhead_gateway.configuration_membership import register_tools
    from bowhead_gateway.routes import config_proposals

    client.app.state.deployment_mode = "saas"
    client.app.state.config_draft_store = ConfigDraftStore(store.db_path)
    client.app.include_router(config_proposals.router)
    await _seed_team(store)
    await _seed_workspace(store)
    await _seed_user(store, "u_admin", "space-admin@t.com")
    await _seed_user(store, "u_member", "member@t.com")
    await store.add_member(workspace_id="ws_people", user_id="u_admin", role="admin")
    workbook = openpyxl.Workbook()
    workbook.active.append(["Company email", "First Space", "Second Space"])
    workbook.active.append(["member@t.com", "People Space", None])
    stream = BytesIO()
    workbook.save(stream)
    workbook.close()
    artifacts = ArtifactStore(str(store.db_path), LocalBackend(tmp_path / "attachments"))
    await artifacts.initialize()
    sessions = SessionStore(store.db_path)
    await sessions.initialize()
    await sessions.ensure_session(session_id="s_test", workspace_id="ws_people", user_id="u_admin")
    artifact = await artifacts.put_bytes(
        content=stream.getvalue(),
        filename="directory.xlsx",
        mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        created_by="u_admin",
        workspace_id="ws_people",
    )
    source = ChatTurnUserSource(
        turn_id="t_test",
        session_id="s_test",
        workspace_id="ws_people",
        user_id="u_admin",
        user_text="Should I add only or synchronize?",
        attachment_ids=(artifact.id,),
        attachment_refs=(),
        parts=None,
    )
    await sessions.record_turn(turn_id=source.turn_id, session_id=source.session_id, user_text=source.user_text, user_source=source)
    events = []

    async def emit(event):
        events.append(event)
        return True

    common = {
        "role": "lead",
        "team_id": "team_g5",
        "workspace_id": "ws_people",
        "session_id": "s_test",
        "turn_id": "t_test",
        "parent_bus": SimpleNamespace(emit=emit),
    }
    common.update(session_store=sessions, artifact_store=artifacts)
    registry = ToolRegistry()
    register_tools(registry, client.app)
    spec = registry.get("space_member_add")
    peer = set_current_peer_name("configuration-agent")
    try:
        member, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_member", **common))
        assert not (await spec.runtime_access(member)).allowed
        admin, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_admin", **common))
        assert set((await spec.runtime_access(admin)).allowed) == {
            "space_member_add",
            "space_member_remove",
            "space_member_list",
            "membership_batch",
            "membership_import_preview",
        }
        assert (await registry.get("team_member_remove").handler({"email": "member@t.com"}, admin))["error"] == "membership_access_denied"
        preview = registry.get("membership_import_preview")
        assert (await preview.handler({"artifact_id": "art_unrelated", "mode": "add"}, admin))["error"] == "membership_attachment_unavailable"
        question = await preview.handler({"mode": "add"}, admin)
        assert question["_clarification_pending"] is True
        assert question.modes == {"Add only": "add"}
        assert question.preview_args["artifact_id"] == artifact.id
        assert not events
        await sessions.complete_turn(
            turn_id=source.turn_id, intent=None, final_answer="Add only or synchronize?", tokens_input=0, tokens_output=0, cost_usd=0.0
        )
        await sessions.finalize_turn(session_id=source.session_id, current_turn_id=source.turn_id, next_turn_id=None)
        await sessions.record_turn(turn_id="t_sync", session_id=source.session_id, user_text="请用配置智能体按表同步空间归属。")
        sync, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_admin", **{**common, "turn_id": "t_sync"}))
        mismatch = await preview.handler({"mode": "add"}, sync)
        assert mismatch["error"] == "membership_import_mode_mismatch"
        assert mismatch["required_mode"] == "sync"
        assert not events
        assert (await preview.handler({"mode": "sync"}, sync))["error"] == "membership_access_denied"
        await sessions.complete_turn(
            turn_id="t_sync", intent=None, final_answer="Ask a Team administrator.", tokens_input=0, tokens_output=0, cost_usd=0.0
        )
        await sessions.finalize_turn(session_id=source.session_id, current_turn_id="t_sync", next_turn_id=None)
        await sessions.record_turn(turn_id="t_followup", session_id=source.session_id, user_text="Add only")
        followup, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_admin", **{**common, "turn_id": "t_followup"}))
        prepared = await preview.handler({"mode": "add", "columns": {"email": 1}, "space_columns": [2, 3]}, followup)
        assert prepared["status"] == "awaiting_confirmation", prepared
        assert prepared["mode"] == "add"
        assert len(events) == 1
        assert await store.get_member_role("ws_people", "u_member") is None
        await store.update_member_role("ws_people", "u_admin", "member")
        result = client.post(
            f"/api/v1/config-proposals/{prepared['proposal_id']}/apply", headers={"Authorization": f"Bearer {_jwt('u_admin', SECRET)}"}
        )
        assert result.status_code == 403, result.text
        assert await store.get_member_role("ws_people", "u_member") is None
    finally:
        reset_current_peer_name(peer)


@pytest.mark.parametrize(
    ("message", "expected"),
    [
        ("请按照这个文件进行同步，找不到的空间不用处理。", "sync"),
        ("现在请按照已上传的这个 Excel 文件进行同步。", "sync"),
        ("请根据这份刚上传的 Excel 表格同步。", "sync"),
        ("请依据已经上传的该 CSV 文件来同步。", "sync"),
        ("Synchronize using this file.", "sync"),
        ("不要按照这个文件进行同步。", None),
        ("不要按照已上传的这个 Excel 文件进行同步，只添加。", None),
        ("可以根据这个已上传的 Excel 文件来同步吗", None),
        ("按照已上传的这个 Excel 文件进行同步，还是只添加？", None),
    ],
)
def test_membership_import_mode_distinguishes_sync_from_its_qualifiers(message, expected):
    from bowhead_gateway.configuration_membership import _confirmed_import_mode

    assert _confirmed_import_mode([message]) == expected


@pytest.mark.parametrize(
    ("messages", "expected"),
    [
        (["只替换旧空间「Company」为「经销商流向」，其他归属保留。"], ("replace", ("Company", "经销商流向"))),
        (["只替换旧空间 Company 为 经销商流向"], ("replace", ("Company", "经销商流向"))),
        (['Only replace the old space "Company" with "Distributor Flow".'], ("replace", ("Company", "Distributor Flow"))),
        (["只替换旧空间「Company」"], ("replace", ("Company", None))),
        (["请用这个表分配用户，之前有一些在 Company 的人要改到新空间。"], (None, None)),
        (["只替换旧空间「Company」可以吗？", "请按表同步"], (None, None)),
        (["仅添加", "只替换旧空间「Company」"], ("add", None)),
    ],
)
def test_membership_import_limits_explicit_replacement_to_the_named_space(messages, expected):
    from bowhead_gateway.configuration_membership import _import_intent

    assert _import_intent(messages) == expected


@pytest.mark.parametrize("ambiguous", [False, True])
async def test_membership_preview_detects_the_user_sync_request_and_workbook_layout(client, store, tmp_path, monkeypatch, ambiguous):
    import json
    from io import BytesIO

    import openpyxl
    from bowhead_core.agents._lead_context import reset_current_peer_name, set_current_peer_name
    from bowhead_core.artifact_store import ArtifactStore, LocalBackend
    from bowhead_core.chat_turn_source import ChatTurnUserSource
    from bowhead_core.config_draft_store import ConfigDraftStore
    from bowhead_core.configuration_agent import TOOL_SUBMIT, prepare_configuration_agent, register_configuration_agent_tools
    from bowhead_core.session_store import SessionStore
    from bowhead_core.tool_registry import ToolRegistry
    from bowhead_gateway.configuration_membership import register_tools
    from bowhead_gateway.routes import config_proposals

    monkeypatch.setattr("bowhead_gateway.configuration_membership.MAX_ROWS", 1)
    await _seed_team(store)
    await _seed_workspace(store)
    await _seed_workspace(store, "ws_old_cm", name="CM")
    assert await store.set_workspace_status(workspace_id="ws_old_cm", team_id="team_g5", status="archived")
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    client.app.state.config_draft_store = ConfigDraftStore(store.db_path)
    client.app.include_router(config_proposals.router)
    artifacts = ArtifactStore(str(store.db_path), LocalBackend(tmp_path / "attachments"))
    sessions = SessionStore(store.db_path)
    await artifacts.initialize()
    await sessions.initialize()
    await sessions.ensure_session(session_id="s_import", workspace_id="ws_people", user_id="u_creator")

    workbook = openpyxl.Workbook()
    workbook.active.title = "System Export"
    workbook.active.append(["用户名称", "登录名", "空间配置", "邮箱", *([] if ambiguous else ["初始密码", "手机号"])])
    workbook.active.append(["Other person", "other", "Other Space", "other@example.com"])
    workbook.create_sheet("Summary").append(["空间", "合计"])
    workbook.create_sheet("Blank Template").append(["邮箱", "空间"])
    roster = workbook.create_sheet("Import Roster")
    roster.append(["Member roster"])
    roster.append(["用户名称", "登录名", "空间配置", "邮箱"])
    roster.append(["First", "first", "CM", "first@example.com"])
    roster.append(["Second", "second", "cm", "second@example.com"])
    roster.append(["Invalid", "invalid", "CM", "invalid"])
    stream = BytesIO()
    workbook.save(stream)
    workbook.close()
    artifact = await artifacts.put_bytes(
        content=stream.getvalue(),
        filename="directory.xlsx",
        mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        created_by="u_creator",
        workspace_id="ws_people",
    )
    source = ChatTurnUserSource(
        turn_id="t_import",
        session_id="s_import",
        workspace_id="ws_people",
        user_id="u_creator",
        user_text="现在请按照已上传的这个 Excel 文件进行同步。",
        attachment_ids=(artifact.id,),
        attachment_refs=(),
        parts=None,
    )
    await sessions.record_turn(turn_id=source.turn_id, session_id=source.session_id, user_text=source.user_text, user_source=source)
    events = []

    async def emit(event):
        events.append(event)
        return True

    common = {
        "role": "lead",
        "team_id": "team_g5",
        "workspace_id": "ws_people",
        "session_id": "s_import",
        "user_id": "u_creator",
        "parent_bus": SimpleNamespace(emit=emit),
        "language_context": SimpleNamespace(output_language="zh-CN"),
        "session_store": sessions,
        "artifact_store": artifacts,
    }
    registry = ToolRegistry()
    register_tools(registry, client.app)
    register_configuration_agent_tools(registry)
    tool = registry.get("membership_import_preview")
    peer = set_current_peer_name("configuration-agent")
    try:
        ctx, _ = await prepare_configuration_agent(SimpleNamespace(**common, turn_id=source.turn_id))
        result = await tool.handler({}, ctx)
        if ambiguous:
            assert result["error"] == "membership_import_sheet_ambiguous"
            assert result["worksheets"] == ["System Export", "Import Roster"]
            guessed = await tool.handler({"sheet": "System Export", "columns": {"email": 4, "space": 3}}, ctx)
            assert guessed["error"] == "membership_import_sheet_ambiguous"
            assert not events
            await sessions.complete_turn(
                turn_id=source.turn_id, intent=None, final_answer="Which worksheet?", tokens_input=0, tokens_output=0, cost_usd=0.0
            )
            await sessions.finalize_turn(session_id=source.session_id, current_turn_id=source.turn_id, next_turn_id=None)
            await sessions.record_turn(turn_id="t_choice", session_id=source.session_id, user_text="用 Import Roster 这张表。")
            ctx, _ = await prepare_configuration_agent(SimpleNamespace(**common, turn_id="t_choice"))
            result = await tool.handler({"sheet": "Import Roster"}, ctx)
        assert result["status"] == "awaiting_confirmation", result
        assert result["mode"] == "sync"
        assert result["source_sheet"] == "Import Roster"
        assert result["source_columns"] == {"nickname": [1], "space": [3], "email": [4]}
        assert result["source_records"] == 3
        assert result["missing_spaces"] == []
        assert result["planned_space_count"] == 1
        assert result["issue_count"] == 1
        assert [(i["line"], i["code"]) for i in result["issues"] if i["code"] == "invalid_email"] == [(5, "invalid_email")]
        assert len(events) == 1
        assert json.loads(events[0].payload["notes"]["membership_review"])["planned_spaces"] == ["CM"]
        assert not await store.get_user_by_email("first@example.com")
        reply = await registry.get(TOOL_SUBMIT).handler({"message": "同步待确认，请点击应用。"}, ctx)
        assert "确认后将创建 1 个空间" in reply["message"]
        assert reply["__terminal"] is True
        if ambiguous:
            await _seed_workspace(store, "ws_concurrent_cm", name="CM")
        headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}
        url = f"/api/v1/config-proposals/{result['proposal_id']}"
        assert client.post(url + "/apply", headers=headers).status_code == 200
        receipt = client.get(url, headers=headers).json()["membership_result"]
        spaces = await store.list_team_workspace_grants_for_user(team_id="team_g5", user_id="u_creator")
        (target,) = [space for space in spaces if space["name"] == "CM"]
        assert target["workspace_id"] != "ws_old_cm"
        assert (await store.get_workspace("ws_old_cm"))["status"] == "archived"
        if ambiguous:
            assert receipt["rows"][0]["code"] == "import_spaces_changed"
            assert not await store.get_user_by_email("first@example.com")
        else:
            assert receipt["rows"][0]["status"] == "space_created"
            for email in ("first@example.com", "second@example.com"):
                user = await store.get_user_by_email(email)
                assert await store.get_member_role(target["workspace_id"], user.id) == "viewer"
        assert client.post(url + "/apply", headers=headers).json()["replayed"] is True
    finally:
        reset_current_peer_name(peer)


@pytest.mark.parametrize(("archive_fails", "explicit_undo"), [(False, True), (True, True), (False, False)])
async def test_configuration_rolls_back_only_the_applied_file_after_archiving(client, store, tmp_path, archive_fails, explicit_undo, monkeypatch):
    from bowhead_core.agents._lead_context import reset_current_peer_name, set_current_peer_name
    from bowhead_core.artifact_store import ArtifactStore, LocalBackend
    from bowhead_core.chat_turn_source import ChatTurnUserSource
    from bowhead_core.config_draft_store import ConfigDraftStore
    from bowhead_core.configuration_agent import prepare_configuration_agent
    from bowhead_core.session_store import SessionStore
    from bowhead_core.space_governance import SpaceGovernanceError
    from bowhead_core.tool_registry import ToolRegistry
    from bowhead_gateway.configuration_membership import register_tools
    from bowhead_gateway.routes import admin_spaces, config_proposals
    from bowhead_gateway.turn_service import membership_import_resume_for_clarification

    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_user(store, "u_existing", "existing@t.com")
    await _seed_workspace(store)
    await _seed_workspace(store, "ws_old_sales", name="Sales")
    assert await store.set_workspace_status(workspace_id="ws_old_sales", team_id="team_g5", status="archived")
    assert await store.add_member(workspace_id="ws_people", user_id="u_existing", role="viewer") is None
    drafts = client.app.state.config_draft_store = ConfigDraftStore(store.db_path)
    client.app.include_router(config_proposals.router)

    artifacts = ArtifactStore(str(store.db_path), LocalBackend(tmp_path / "attachments"))
    sessions = SessionStore(store.db_path)
    await artifacts.initialize()
    await sessions.initialize()
    await sessions.ensure_session(session_id="s_cleanup", workspace_id="ws_people", user_id="u_creator")
    source = await artifacts.put_bytes(
        content=b"Email,Space\nfirst@t.com,Sales\nsecond@t.com,Sales\nexisting@t.com,Sales\ninvalid,Sales\n",
        filename="roster.csv",
        mime="text/csv",
        created_by="u_creator",
        workspace_id="ws_people",
    )
    events = []

    async def emit(event):
        events.append(event)
        return True

    async def turn(turn_id, message, attachments=()):
        await sessions.record_turn(
            turn_id=turn_id,
            session_id="s_cleanup",
            user_text=message,
            user_source=ChatTurnUserSource(
                turn_id=turn_id,
                session_id="s_cleanup",
                workspace_id="ws_people",
                user_id="u_creator",
                user_text=message,
                attachment_ids=attachments,
                attachment_refs=(),
                parts=None,
            ),
        )
        return (
            await prepare_configuration_agent(
                SimpleNamespace(
                    role="lead",
                    team_id="team_g5",
                    workspace_id="ws_people",
                    session_id="s_cleanup",
                    user_id="u_creator",
                    parent_bus=SimpleNamespace(emit=emit),
                    language_context=SimpleNamespace(output_language="en-US"),
                    session_store=sessions,
                    artifact_store=artifacts,
                    turn_id=turn_id,
                    user_text=message,
                )
            )
        )[0]

    async def finish(turn_id):
        await sessions.complete_turn(turn_id=turn_id, intent=None, final_answer="See the card.", tokens_input=0, tokens_output=0, cost_usd=0.0)
        await sessions.finalize_turn(session_id="s_cleanup", current_turn_id=turn_id, next_turn_id=None)

    registry = ToolRegistry()
    register_tools(registry, client.app)
    handler = registry.get("membership_import_preview").handler
    headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}

    def apply(proposal_id):
        url = f"/api/v1/config-proposals/{proposal_id}"
        response = client.post(url + "/apply", headers=headers)
        assert response.status_code == 200, response.text
        return client.get(url, headers=headers).json()["membership_result"]

    def choose(ctx, question, value):
        ctx.membership_import_resume = membership_import_resume_for_clarification(
            SimpleNamespace(
                resume_context={"membership_import_question": {"preview_args": question.preview_args, "modes": question.modes}},
                answers=[],
                chosen_value=value,
            )
        )

    peer = set_current_peer_name("configuration-agent")
    try:
        imported = await handler({}, await turn("t_file", "仅添加这份文件里的成员及空间", (source.id,)))
        assert imported["planned_space_count"] == 1, imported
        assert apply(imported["proposal_id"])["counts"]["team_enrollments"] == 2
        await finish("t_file")
        status = await handler({}, await turn("t_status", "现在这个文件的成员和空间都导入成功了么"))
        assert status["proposal_id"] == imported["proposal_id"] and status["status"] == "applied"
        assert len(events) == 1
        await finish("t_status")

        reversal_choice = "Undo the import and archive the Spaces it created"
        if not explicit_undo:
            original = await drafts.get_draft(imported["proposal_id"], team_id="team_g5", owner_user_id="u_creator")
            duplicate = await drafts.create_lite_proposal(
                draft_id="ccd_other_import",
                team_id="team_g5",
                owner_user_id="u_creator",
                form_id=original.form_id,
                workspace_id=None,
                turn_id="t_file",
                session_id="s_cleanup",
                rows=original.payload["rows"],
                notes=original.payload["notes"],
                workspace_name=None,
            )
            assert (
                await drafts.transition(
                    duplicate.id,
                    team_id="team_g5",
                    owner_user_id="u_creator",
                    to_status="applied",
                    from_statuses=("proposed",),
                    result_patch=original.payload["result"],
                )
            ).outcome == "ok"
            ambiguous = await turn("t_ambiguous", "删除这个文件涉及的空间及用户")
            question = await handler({}, ambiguous)
            choose(ambiguous, question, reversal_choice)
            needs_receipt = await handler({}, ambiguous)
            assert needs_receipt["error"] == "membership_import_receipt_ambiguous"
            assert {item["proposal_id"] for item in needs_receipt["choices"]} == {imported["proposal_id"], duplicate.id}
            assert len(events) == 1
            await finish("t_ambiguous")
            newer_file = await artifacts.put_bytes(
                content=b"Email,Space\nunrelated@t.com,Other\n",
                filename="other.csv",
                mime="text/csv",
                created_by="u_creator",
                workspace_id="ws_people",
            )
            await turn("t_newer", "Attach another spreadsheet", (newer_file.id,))
            await finish("t_newer")
        message = "很好，是我文件传错了。请归档这些空间，再把这些人全部移除。"
        if not explicit_undo:
            message = f"删除导入 {imported['proposal_id']} 的文件涉及的空间及用户"
        ctx = await turn("t_removal", message)
        question = await handler({}, ctx)
        expected_modes = {"Remove from the Team": "remove_team", "Remove Space memberships": "remove_spaces"}
        if not explicit_undo:
            expected_modes[reversal_choice] = "undo_archive"
        assert question.modes == expected_modes
        choose(ctx, question, "Remove from the Team" if explicit_undo else reversal_choice)
        review = await handler({}, ctx)
        assert review["counts"] == {"team_removals": 2, "space_archives": 1, "space_removals": 1}, review
        assert review["issue_count"] == 1
        draft = await drafts.get_draft(review["proposal_id"], team_id="team_g5", owner_user_id="u_creator")
        first, *members = [row["membership_operation"] for row in draft.payload["rows"]]
        assert first["action"] == "space_archive" and first["space_id"] != "ws_old_sales"
        assert all(op["dependencies"] == [0] for op in members)
        assert (await store.get_workspace(first["space_id"]))["status"] == "active"
        if archive_fails:

            async def fail_archive(*args, **kwargs):
                raise SpaceGovernanceError("stale_workspace_update")

            monkeypatch.setattr(admin_spaces, "archive_space_with_jobs", fail_archive)
        result = apply(review["proposal_id"])
        assert result["counts"]["team_removals"] == (0 if archive_fails else 2)
        assert result["counts"]["space_removals"] == (0 if archive_fails else 1)
        assert result["counts"]["space_archives"] == (0 if archive_fails else 1)
        assert await store.get_member_role("ws_people", "u_existing") == "viewer"
        assert await store.user_has_active_team_membership("u_existing", "team_g5")
        assert (await store.get_workspace(first["space_id"]))["status"] == ("active" if archive_fails else "archived")
        if archive_fails:
            assert sum(row.get("code") == "membership_dependency_failed" for row in result["rows"]) == 3
    finally:
        reset_current_peer_name(peer)


@pytest.mark.parametrize("outcome", ["applied", "archive_failed", "ambiguous"])
async def test_configuration_archives_roster_spaces_before_removing_team_members(client, store, tmp_path, monkeypatch, outcome):
    await _verify_roster_cleanup(
        client,
        store,
        tmp_path,
        monkeypatch,
        attachment=("roster.csv", "text/csv", b"Email,Space\nfirst@t.com,ALL\nsecond@t.com,OBU+RBU\ninvalid,ALL\n"),
        emails=("first@t.com", "second@t.com"),
        space_names=("ALL", "OBU+RBU"),
        issue_lines=(4,),
        outcome=outcome,
    )


async def _verify_roster_cleanup(client, store, tmp_path, monkeypatch, *, attachment, emails, space_names, issue_lines, outcome):
    from bowhead_core.agents._lead_context import reset_current_peer_name, set_current_peer_name
    from bowhead_core.artifact_store import ArtifactStore, LocalBackend
    from bowhead_core.chat_turn_source import ChatTurnUserSource
    from bowhead_core.config_draft_store import ConfigDraftStore
    from bowhead_core.configuration_agent import _membership_import_requested, prepare_configuration_agent
    from bowhead_core.session_store import SessionStore
    from bowhead_core.space_governance import SpaceGovernanceError
    from bowhead_core.tool_registry import ToolRegistry
    from bowhead_gateway.configuration_membership import register_tools
    from bowhead_gateway.routes import admin_members, admin_spaces, config_proposals

    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_workspace(store)
    # Provision only the account and membership fields used by this scenario.
    async with aiosqlite.connect(store.db_path) as conn:
        now = _now()
        users = [(f"u_roster_{index}", email) for index, email in enumerate(emails)]
        await conn.executemany(
            "INSERT INTO users(id, team_id, email, tier, credit_balance, credit_quota, status, created_at)"
            " VALUES (?, 'team_g5', ?, 'ultra', 0, 0, 'active', ?)",
            [(user_id, email, now) for user_id, email in users],
        )
        await conn.executemany(
            "INSERT INTO team_members(id, user_id, team_id, role, status, created_at) VALUES (?, ?, 'team_g5', 'member', 'active', ?)",
            [(f"om_{user_id}", user_id, now) for user_id, _ in users],
        )
        await conn.commit()
    active_ids = {f"ws_roster_{index}": name for index, name in enumerate(space_names)}
    await _seed_workspace(store, "ws_archived_namesake", name=space_names[0])
    assert await store.set_workspace_status(workspace_id="ws_archived_namesake", team_id="team_g5", status="archived")
    for space_id, name in active_ids.items():
        await _seed_workspace(store, space_id, name=name)
    if outcome == "ambiguous":
        await _seed_workspace(store, "ws_active_namesake", name=space_names[0])

    client.app.state.config_draft_store = ConfigDraftStore(store.db_path)
    client.app.include_router(config_proposals.router)
    artifacts = ArtifactStore(str(store.db_path), LocalBackend(tmp_path / "attachments"))
    sessions = SessionStore(store.db_path)
    await artifacts.initialize()
    await sessions.initialize()
    filename, mime, content = attachment
    source = await artifacts.put_bytes(content=content, filename=filename, mime=mime, created_by="u_creator", workspace_id="ws_people")
    await sessions.ensure_session(session_id="s_cleanup", workspace_id="ws_people", user_id="u_creator")
    message = "删除这些用户及空间"
    await sessions.record_turn(
        turn_id="t_cleanup",
        session_id="s_cleanup",
        user_text=message,
        user_source=ChatTurnUserSource(
            turn_id="t_cleanup",
            session_id="s_cleanup",
            workspace_id="ws_people",
            user_id="u_creator",
            user_text=message,
            attachment_ids=(source.id,),
            attachment_refs=(),
            parts=None,
        ),
    )
    events = []

    async def emit(event):
        events.append(event)
        return True

    lead = SimpleNamespace(
        role="lead",
        team_id="team_g5",
        workspace_id="ws_people",
        session_id="s_cleanup",
        user_id="u_creator",
        parent_bus=SimpleNamespace(emit=emit),
        language_context=SimpleNamespace(output_language="zh-CN"),
        session_store=sessions,
        artifact_store=artifacts,
        turn_id="t_cleanup",
        user_text=message,
    )
    assert await _membership_import_requested(lead, cleanup_only=True)
    ctx, _ = await prepare_configuration_agent(lead)
    registry = ToolRegistry()
    register_tools(registry, client.app)
    preview = registry.get("membership_import_preview").handler
    peer = set_current_peer_name("configuration-agent")
    try:
        review, repeated_review = await asyncio.gather(preview({}, ctx), preview({}, ctx))
        if outcome == "ambiguous":
            assert review["error"] == "membership_cleanup_spaces_unresolved"
            assert review["issues"][0]["code"] == "space_ambiguous"
            assert not events
            return
        assert review["status"] == "awaiting_confirmation", review
        assert review["counts"] == {"team_removals": len(emails), "space_archives": len(space_names), "space_removals": 0}
        assert repeated_review == review
    finally:
        reset_current_peer_name(peer)

    (card,) = events
    assert card.payload["proposal_id"] == review["proposal_id"]
    payload = json.loads(card.payload["notes"]["membership_review"])
    assert set(payload["archive_spaces"]) == {f"{name} · {space_id}" for space_id, name in active_ids.items()}
    assert [(row["line"], row["code"]) for row in payload["issues"]] == [(line, "invalid_email") for line in issue_lines]
    listed_emails = {row["label"].partition(" · #")[0] for row in card.payload["rows"] if row["field"] == "membership_team_member_remove"}
    assert len(listed_emails) == len(emails)
    assert listed_emails == set(emails), "The confirmation card must list exactly the spreadsheet members."
    assert [(await store.get_workspace(space_id))["status"] for space_id in active_ids] == ["active"] * len(space_names)
    assert len(await store.team_member_ids_by_email("team_g5")) == len(emails) + 1
    if outcome == "preview_only":
        return
    remove = admin_members.remove_managed_team_member
    before_remove = []

    async def verify_order(*args, **kwargs):
        statuses = [(await store.get_workspace(space_id))["status"] for space_id in active_ids]
        before_remove.append(statuses)
        return await remove(*args, **kwargs)

    monkeypatch.setattr(admin_members, "remove_managed_team_member", verify_order)
    if outcome == "archive_failed":
        archive = admin_spaces.archive_space_with_jobs

        async def reject_first_archive(*args, **kwargs):
            if kwargs["workspace_id"] == next(iter(active_ids)):
                raise SpaceGovernanceError("stale_workspace_update")
            return await archive(*args, **kwargs)

        monkeypatch.setattr(admin_spaces, "archive_space_with_jobs", reject_first_archive)
    headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}
    url = f"/api/v1/config-proposals/{review['proposal_id']}"
    response = client.post(url + "/apply", headers=headers)
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "applying"
    receipt = client.get(url, headers=headers).json()["membership_result"]
    applied = outcome == "applied"
    assert before_remove == ([["archived"] * len(space_names)] * len(emails) if applied else [])
    assert receipt["counts"]["team_removals"] == (len(emails) if applied else 0)
    assert receipt["counts"]["space_archives"] == (len(space_names) if applied else len(space_names) - 1)
    assert receipt["counts"]["skipped"] == len(issue_lines) + (0 if applied else len(emails))
    assert sum(row.get("code") == "membership_dependency_failed" for row in receipt["rows"]) == (0 if applied else len(emails))
    assert len(await store.team_member_ids_by_email("team_g5")) == (1 if applied else len(emails) + 1)
    assert client.post(url + "/apply", headers=headers).json()["replayed"] is True


@pytest.mark.parametrize("apply_before_reply", [True, False])
async def test_configuration_space_creation_uses_original_creator_and_current_confirmation(client, store, monkeypatch, apply_before_reply):
    from bowhead_core.agents._lead_context import reset_current_peer_name, set_current_peer_name
    from bowhead_core.config_draft_store import ConfigDraftStore
    from bowhead_core.configuration_agent import (
        TOOL_SUBMIT,
        configuration_agent_result,
        prepare_configuration_agent,
        register_configuration_agent_tools,
    )
    from bowhead_core.tool_registry import ToolRegistry
    from bowhead_gateway.configuration_membership import register_tools
    from bowhead_gateway.routes import config_proposals

    from bowhead_core import config_copilot_chat_tools

    client.app.state.config_draft_store = ConfigDraftStore(store.db_path)
    monkeypatch.setattr(config_copilot_chat_tools, "_proposal_writer_provider", lambda: client.app.state.config_draft_store)
    client.app.include_router(config_proposals.router)
    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_user(store, "u_admin", "space-admin@t.com")
    await _seed_workspace(store)
    await store.add_member(workspace_id="ws_people", user_id="u_admin", role="admin")
    events = []

    async def emit(event):
        events.append(event)
        return True

    common = {
        "role": "lead",
        "team_id": "team_g5",
        "workspace_id": "ws_people",
        "session_id": "s_test",
        "turn_id": "t_test",
        "parent_bus": SimpleNamespace(emit=emit),
        "language_context": SimpleNamespace(output_language="zh-CN"),
    }
    registry = ToolRegistry()
    register_tools(registry, client.app)
    register_configuration_agent_tools(registry)
    create = registry.get("space_create")
    submit = registry.get(TOOL_SUBMIT)
    peer = set_current_peer_name("configuration-agent")
    try:
        space_admin, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_admin", **common))
        assert "space_create" not in (await create.runtime_access(space_admin)).allowed
        assert (await create.handler({"name": "New Space"}, space_admin))["error"] == "membership_access_denied"
        owner, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_creator", **common))
        assert "space_create" in (await create.runtime_access(owner)).allowed
        assert (await create.handler({"name": " "}, owner))["error"] == "invalid_space_name"
        review = await create.handler({"name": " New Space "}, owner)
        assert review["status"] == "awaiting_confirmation"
        assert events[0].payload["rows"] == [
            {"field": "membership_space_create", "label": "New Space", "from": None, "to": "space_creator_admin", "from_unset": True}
        ]
        assert {s["name"] for s in await store.list_team_workspace_grants_for_user(team_id="team_g5", user_id="u_creator")} == {"People Space"}
        headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}
        url = f"/api/v1/config-proposals/{review['proposal_id']}/apply"
        stale_message = {"message": "空间待确认，请点击应用。"}
        if not apply_before_reply:
            reply = await submit.handler(stale_message, owner)
            assert reply["message"] == "请查看空间创建卡片上的最新结果。"
        saved = client.post(url, headers=headers)
        assert saved.status_code == 200, saved.text
        assert saved.json()["membership_result"]["rows"] == [{"label": "New Space", "status": "space_created"}]
        if apply_before_reply:
            reply = await submit.handler(stale_message, owner)
            assert reply["message"] == "空间已创建，详情见卡片。"
        assert reply.get("__terminal") is True
        assert configuration_agent_result(owner)["message"] == reply["message"]
        assert owner._m137_returned_payload["exec_summary"] == reply["message"]
        assert client.post(url, headers=headers).json()["replayed"] is True
        spaces = await store.list_team_workspace_grants_for_user(team_id="team_g5", user_id="u_creator")
        new_space = next(space for space in spaces if space["name"] == "New Space")
        assert (new_space["role"], new_space["admin_count"]) == ("admin", 1)
        assert await store.get_member_role(new_space["workspace_id"], "u_admin") is None
    finally:
        reset_current_peer_name(peer)


async def test_configuration_space_list_filters_creation_days_and_pages_within_the_team(client, store):
    from bowhead_core.agents._lead_context import reset_current_peer_name, set_current_peer_name
    from bowhead_core.configuration_agent import prepare_configuration_agent
    from bowhead_core.tool_registry import ToolRegistry
    from bowhead_gateway.configuration_membership import register_tools

    await _seed_team(store)
    await _seed_team(store, "team_other")
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_user(store, "u_space_admin", "space-admin@t.com")
    timestamps = [
        ("ws_before", "A Before", "2026-09-01T15:59:59+00:00", "active", "team_g5"),
        ("ws_first", "B First", "2026-09-01T16:00:00+00:00", "active", "team_g5"),
        ("ws_last", "C Last", "2026-09-03T15:59:59+00:00", "archived", "team_g5"),
        ("ws_after", "D After", "2026-09-03T16:00:00+00:00", "active", "team_g5"),
        ("ws_other", "E Other Team", "2026-09-02T00:00:00+00:00", "active", "team_other"),
    ]
    async with aiosqlite.connect(store.db_path) as db:
        await db.executemany(
            "INSERT INTO workspaces(id, name, created_at, status, team_id, updated_at) VALUES (?, ?, ?, ?, ?, '2026-12-07T00:00:00+00:00')",
            timestamps,
        )
        await db.commit()
    await store.add_member(workspace_id="ws_first", user_id="u_space_admin", role="admin")
    common = {"role": "lead", "team_id": "team_g5", "workspace_id": "ws_first", "session_id": "s_test", "turn_id": "t_test"}
    registry = ToolRegistry()
    register_tools(registry, client.app)
    tool = registry.get("space_list")
    peer = set_current_peer_name("configuration-agent")
    try:
        space_admin, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_space_admin", **common))
        assert "space_list" not in (await tool.runtime_access(space_admin)).allowed
        assert (await tool.handler({}, space_admin))["error"] == "membership_access_denied"
        owner, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_creator", **common))
        filters = {"created_from": "2026-09-02", "created_to": "2026-09-03", "timezone": "Asia/Shanghai", "page_size": 1}
        default = await tool.handler(filters, owner)
        assert [row["workspace_id"] for row in default["items"]] == ["ws_first"]
        assert default["next_cursor"] is None
        filters["status"] = "all"
        first = await tool.handler(filters, owner)
        assert first["timezone"] == "Asia/Shanghai"
        assert first["items"] == [{"workspace_id": "ws_first", "name": "B First", "created_at": timestamps[1][2], "status": "active"}]
        assert first["next_cursor"]
        later = await tool.handler({**filters, "cursor": first["next_cursor"]}, owner)
        assert [row["workspace_id"] for row in later["items"]] == ["ws_last"]
        assert later["next_cursor"] is None
        assert (await tool.handler({**filters, "created_to": "2026-09-02", "cursor": first["next_cursor"]}, owner))[
            "error"
        ] == "cursor_filter_mismatch"
        assert (await tool.handler({**filters, "timezone": "Not/A_Zone"}, owner))["error"] == "invalid_space_timezone"
        assert (await tool.handler({**filters, "created_to": "2026-09-01"}, owner))["error"] == "invalid_space_date_range"
        archived = await tool.handler({**filters, "status": "archived"}, owner)
        assert [row["workspace_id"] for row in archived["items"]] == ["ws_last"]
    finally:
        reset_current_peer_name(peer)


async def test_configuration_space_archive_is_confirmed_once_and_reports_each_result(client, store):
    from bowhead_core.agents._lead_context import reset_current_peer_name, set_current_peer_name
    from bowhead_core.config_draft_store import ConfigDraftStore
    from bowhead_core.configuration_agent import TOOL_SUBMIT, prepare_configuration_agent, register_configuration_agent_tools
    from bowhead_core.tool_registry import ToolRegistry
    from bowhead_gateway.configuration_membership import register_tools
    from bowhead_gateway.routes import config_proposals

    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_user(store, "u_space_admin", "space-admin@t.com")
    for key, name in (("a", "Keep marker (勿删)"), ("b", "Revised"), ("c", "Next Space"), ("d", "Already archived")):
        await _seed_workspace(store, f"ws_{key}", name=name)
    await store.add_member(workspace_id="ws_b", user_id="u_space_admin", role="admin")
    await store.archive_governed_workspace(team_id="team_g5", actor_user_id="u_creator", workspace_id="ws_d", expected_revision=1)
    client.app.state.config_draft_store = ConfigDraftStore(store.db_path)
    client.app.include_router(config_proposals.router)
    events, paused = [], []

    async def emit(event):
        events.append(event)
        return True

    async def pause(workspace_id, *, reason):
        paused.append((workspace_id, reason))
        return 1

    client.app.state.scheduled_store = SimpleNamespace(pause_active_for_workspace=pause)
    registry = ToolRegistry()
    register_tools(registry, client.app)
    register_configuration_agent_tools(registry)
    tool = registry.get("space_archive")
    common = {
        "role": "lead",
        "team_id": "team_g5",
        "workspace_id": "ws_b",
        "session_id": "s_test",
        "turn_id": "t_test",
        "parent_bus": SimpleNamespace(emit=emit),
        "language_context": SimpleNamespace(output_language="en-US"),
    }
    peer = set_current_peer_name("configuration-agent")
    try:
        space_admin, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_space_admin", **common))
        assert "space_archive" not in (await tool.runtime_access(space_admin)).allowed
        assert (await tool.handler({"space_ids": "ws_b"}, space_admin))["error"] == "membership_access_denied"
        owner, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_creator", **common))
        preview = await tool.handler({"space_ids": ["ws_a", "ws_b", "ws_c", "ws_d", "ws_missing", "ws_a"]}, owner)
        assert preview["status"] == "awaiting_confirmation"
        assert len(events) == 1
        assert [row["label"] for row in events[0].payload["rows"]] == ["Keep marker (勿删) · ws_a", "Revised · ws_b", "Next Space · ws_c"]
        assert {issue["code"] for issue in preview["issues"]} == {"space_already_archived", "workspace_not_found"}
        assert set(await store.list_active_workspace_ids("team_g5")) == {"ws_a", "ws_b", "ws_c"}
        assert not paused

        async with aiosqlite.connect(store.db_path) as db:
            await db.execute("UPDATE workspaces SET revision=revision+1 WHERE id='ws_b'")
            await db.commit()
        headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}
        url = f"/api/v1/config-proposals/{preview['proposal_id']}"
        accepted = client.post(url + "/apply", headers=headers)
        assert accepted.status_code == 200, accepted.text
        assert accepted.json()["status"] == "applying"
        receipt = client.get(url, headers=headers).json()
        assert receipt["status"] == "applied"
        assert [(row["status"], row.get("code")) for row in receipt["membership_result"]["rows"]] == [
            ("space_archived_success", None),
            ("failed", "stale_workspace_update"),
            ("space_archived_success", None),
            ("skipped", "space_already_archived"),
            ("skipped", "workspace_not_found"),
        ]
        assert paused == [("ws_a", "workspace_archived"), ("ws_c", "workspace_archived")]
        assert client.post(url + "/apply", headers=headers).json()["replayed"] is True
        assert len(paused) == 2
        assert await store.list_active_workspace_ids("team_g5") == ["ws_b"]

        last = await tool.handler({"space_ids": "ws_b"}, owner)
        last_url = f"/api/v1/config-proposals/{last['proposal_id']}"
        assert client.post(last_url + "/apply", headers=headers).status_code == 200
        assert client.get(last_url, headers=headers).json()["membership_result"]["rows"][0]["code"] == "last_active_space"
        assert await store.list_active_workspace_ids("team_g5") == ["ws_b"]
        already_archived, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_creator", **common))
        no_changes = await tool.handler({"space_ids": "ws_a"}, already_archived)
        assert no_changes["status"] == "no_changes"
        assert no_changes["issues"] == [{"space": "Keep marker (勿删) · ws_a", "code": "space_already_archived"}]
        assert events[-1].payload["rows"] == []
        reply = await registry.get(TOOL_SUBMIT).handler({"message": "Waiting for archive confirmation."}, already_archived)
        assert reply["message"] == "The requested Spaces are already archived. Their data is kept and they can be restored."
        reply = await registry.get(TOOL_SUBMIT).handler({"message": "The Spaces were deleted."}, owner)
        assert "Its data is kept and the Space can be restored." in reply["message"]
    finally:
        reset_current_peer_name(peer)


async def test_configuration_batch_space_creation_confirms_once_and_reports_independent_results(client, store):
    from bowhead_core.agents._lead_context import reset_current_peer_name, set_current_peer_name
    from bowhead_core.config_draft_store import ConfigDraftStore
    from bowhead_core.configuration_agent import prepare_configuration_agent
    from bowhead_core.tool_registry import ToolRegistry
    from bowhead_gateway.configuration_membership import register_tools
    from bowhead_gateway.routes import config_proposals

    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_workspace(store)
    await _seed_workspace(store, "ws_old", name="Old Space")
    await store.archive_governed_workspace(team_id="team_g5", actor_user_id="u_creator", workspace_id="ws_old", expected_revision=1)
    client.app.state.config_draft_store = ConfigDraftStore(store.db_path)
    client.app.include_router(config_proposals.router)
    events = []

    async def emit(event):
        events.append(event)
        return True

    registry = ToolRegistry()
    register_tools(registry, client.app)
    create = registry.get("space_create")
    ctx, _ = await prepare_configuration_agent(
        SimpleNamespace(
            role="lead",
            user_id="u_creator",
            team_id="team_g5",
            workspace_id="ws_people",
            session_id="s_test",
            turn_id="t_test",
            parent_bus=SimpleNamespace(emit=emit),
        )
    )
    peer = set_current_peer_name("configuration-agent")
    try:
        assert (await create.handler({"name": "A", "names": ["B"]}, ctx))["error"] == "invalid_space_name"
        review = await create.handler({"names": ["First", "Middle", "Last", " first ", "Old Space", "People Space", " "]}, ctx)
        assert len(events) == 1
        names = ["First", "Middle", "Last", "first", "Old Space", "People Space"]
        assert [row["label"] for row in events[0].payload["rows"]] == names
        assert [issue["code"] for issue in review["issues"]] == ["invalid_space_name"]
        assert await store.list_active_workspace_ids("team_g5") == ["ws_people"]

        await store.create_governed_workspace(team_id="team_g5", actor_user_id="u_creator", name="Middle")
        headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}
        url = f"/api/v1/config-proposals/{review['proposal_id']}"
        assert client.post(url + "/apply", headers=headers).json()["status"] == "applying"
        receipt = client.get(url, headers=headers).json()
        assert receipt["status"] == "applied"
        assert [(row["label"], row["status"]) for row in receipt["membership_result"]["rows"]] == [
            *((name, "space_created") for name in names),
            ("#7", "skipped"),
        ]
        spaces = await store.list_team_workspace_grants_for_user(team_id="team_g5", user_id="u_creator")
        assert {s["name"] for s in spaces if s["role"] == "admin"} >= set(names)
        assert client.post(url + "/apply", headers=headers).json()["replayed"] is True
    finally:
        reset_current_peer_name(peer)


async def test_configuration_member_lists_filter_page_and_enforce_boundaries(client, store):
    from copy import copy

    from bowhead_core.agents._lead_context import reset_current_peer_name, set_current_peer_name
    from bowhead_core.configuration_agent import prepare_configuration_agent
    from bowhead_core.configuration_settings_target import AdmittedWorkspaceSettingsTarget, WorkspaceSettingsSendTarget
    from bowhead_core.entitlements import EntitlementDenied
    from bowhead_core.published_diagnostics import publish_tool_failure
    from bowhead_core.tool_outcome import classify_tool_outcome
    from bowhead_core.tool_registry import ToolRegistry
    from bowhead_gateway.configuration_membership import register_tools

    await _seed_team(store)
    await _seed_team(store, "team_other")
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_user(store, "u_space_admin", "admin@t.com")
    await _seed_user(store, "u_audit", "audit@t.com")
    await _seed_user(store, "u_inactive", "inactive@t.com")
    await _seed_user(store, "u_foreign", "foreign@t.com", team_id="team_other")
    await _seed_workspace(store)
    await _seed_workspace(store, "ws_other")
    await _seed_workspace(store, "ws_foreign", team_id="team_other")
    await store.add_member(workspace_id="ws_people", user_id="u_space_admin", role="admin")
    await store.add_member(workspace_id="ws_people", user_id="u_audit", role="viewer")
    await store.add_member(workspace_id="ws_other", user_id="u_space_admin", role="admin")
    async with aiosqlite.connect(store.db_path) as db:
        await db.execute("UPDATE team_members SET role='audit_admin' WHERE user_id='u_audit'")
        await db.execute("UPDATE users SET status='inactive' WHERE id='u_inactive'")
        await db.execute("UPDATE users SET display_name='刘管理员' WHERE id='u_space_admin'")
        await db.execute("UPDATE workspaces SET datarc_workspace_id='42' WHERE id='ws_other'")
        await db.commit()

    registry = ToolRegistry()
    register_tools(registry, client.app)
    team_list, space_list = registry.get("team_member_list"), registry.get("space_member_list")
    common = {"role": "lead", "team_id": "team_g5", "workspace_id": "ws_people", "session_id": "s_test", "turn_id": "t_test"}
    peer = set_current_peer_name("configuration-agent")
    try:
        owner, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_creator", **common))
        admin, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_space_admin", **common))
        audit, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_audit", **common))
        assert "team_member_list" in (await team_list.runtime_access(owner)).allowed
        assert "team_member_list" not in (await team_list.runtime_access(admin)).allowed
        assert "space_member_list" in (await space_list.runtime_access(admin)).allowed
        assert "space_member_list" not in (await space_list.runtime_access(audit)).allowed
        assert (await team_list.handler({}, admin))["reason_code"] == "membership_team_role_required"
        assert (await space_list.handler({"space_id": "ws_other"}, admin))["reason_code"] == "membership_other_space"
        form_run, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_creator", **common), form_id="space_instructions")
        assert "team_member_list" in (await team_list.runtime_access(form_run)).allowed
        assert (await team_list.handler({}, form_run))["ok"]

        async def recheck():
            pass

        selected = AdmittedWorkspaceSettingsTarget(
            WorkspaceSettingsSendTarget(
                form_id="workspace_i18n",
                user_id="u_creator",
                team_id=common["team_id"],
                workspace_id=common["workspace_id"],
                edit_generation=0,
                saved_ready=True,
                pending_writes=0,
                unconfirmed_fields=[],
            ),
            recheck,
        )
        selected_run, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_creator", configuration_settings_target=selected, **common))
        admission = await team_list.runtime_access(selected_run)
        assert not admission.allowed
        assert admission.refusal["reason_code"] == (await team_list.handler({}, selected_run))["reason_code"] == "membership_settings_scope"
        resumed = copy(owner)
        resumed.turn_id = "t_another"
        assert (await team_list.handler({}, resumed))["reason_code"] == "membership_binding_mismatch"
        assert (await space_list.handler({"space_id": "ws_foreign"}, owner))["error"] == "space_not_found"
        assert (await space_list.handler({"space_id": "42"}, owner))["error"] == "space_not_found"
        assert (await space_list.handler({"space_id": "ws_other"}, owner))["items"][0]["user_id"] == "u_space_admin"
        first = await team_list.handler({"limit": 2}, owner)
        second = await team_list.handler({"limit": 2, "offset": first["next_offset"]}, owner)
        assert first["total"] == second["total"] == 3
        assert first["next_offset"] == 2
        assert second["next_offset"] is None
        assert [(item["user_id"], item["role"]) for item in first["items"] + second["items"]] == [
            ("u_audit", "audit_admin"),
            ("u_creator", "owner"),
            ("u_space_admin", "member"),
        ]
        matching = await team_list.handler({"filter": {"query": "刘管", "role": "member"}}, owner)
        assert [item["user_id"] for item in matching["items"]] == ["u_space_admin"]
        space = await space_list.handler({"filter": {"query": " AUDIT@", "role": "viewer"}, "offset": None}, admin)
        assert [item["user_id"] for item in space["items"]] == ["u_audit"]
        rejected = await space_list.handler({"limit": 101}, owner)
        assert rejected["fields"] == ["limit"]
        assert (
            publish_tool_failure(classify_tool_outcome(rejected)).safe_detail == "field=limit; argument_issue=out_of_range; received=101; maximum=100"
        )
        private = await team_list.handler({"filter": {"query": ["PRIVATE_EMAIL@example.com"]}}, owner)
        assert publish_tool_failure(classify_tool_outcome(private)).safe_detail == "field=filter.query; argument_issue=expected_string"
        preview = registry.get("membership_import_preview")
        bad_mode = await preview.handler({"mode": "snyc"}, owner)
        assert publish_tool_failure(classify_tool_outcome(bad_mode)).safe_detail == (
            'field=mode; argument_issue=invalid_choice; received="snyc"; choices=auto, inspect, add, sync'
        )
        reference = await preview.handler({"artifact_id": "1"}, owner)
        assert (
            publish_tool_failure(classify_tool_outcome(reference)).safe_detail
            == 'field=artifact_id; reason=membership_attachment_reference_invalid; received="1"'
        )
        invalid_json = await preview.handler({"_args_parse_error": "unclosed JSON", "_raw_args_preview": "PRIVATE_TOKEN"}, owner)
        assert publish_tool_failure(classify_tool_outcome(invalid_json)).safe_detail == "reason=malformed_json"
        assert (await team_list.handler({"offset": 99}, owner))["items"] == []

        async def deny_entitlement(_team_id):
            raise EntitlementDenied("over_grace", 403, "PRIVATE_LICENSE_DETAIL")

        client.app.state.entitlements = SimpleNamespace(assert_can_run_turn=deny_entitlement)
        denied = await team_list.handler({}, owner)
        assert (await team_list.runtime_access(owner)).refusal["reason_code"] == denied["reason_code"] == "membership_license_expired"
        assert "PRIVATE_LICENSE_DETAIL" not in str(denied)
    finally:
        reset_current_peer_name(peer)


async def test_configuration_adds_entire_team_with_one_review_and_individual_outcomes(client, store, monkeypatch):
    from bowhead_core.agents._lead_context import reset_current_peer_name, set_current_peer_name
    from bowhead_core.config_draft_store import ConfigDraftStore
    from bowhead_core.configuration_agent import TOOL_SUBMIT, prepare_configuration_agent, register_configuration_agent_tools
    from bowhead_core.tool_registry import ToolRegistry
    from bowhead_gateway.configuration_membership import register_tools
    from bowhead_gateway.routes import config_proposals

    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_user(store, "u_space_admin", "admin@t.com")
    await _seed_workspace(store)
    await store.add_member(workspace_id="ws_people", user_id="u_creator", role="viewer")
    await store.add_member(workspace_id="ws_people", user_id="u_space_admin", role="admin")
    member_ids = [f"u_person_{index:03d}" for index in range(102)]
    now, password = _now(), hash_password("pwd123")
    async with aiosqlite.connect(store.db_path) as db:
        await db.executemany(
            "INSERT INTO users(id, team_id, email, password_hash, tier, credit_balance, credit_quota, status, created_at) "
            "VALUES (?, 'team_g5', ?, ?, 'ultra', 0, 0, 'active', ?)",
            [(user_id, f"{user_id}@t.com", password, now) for user_id in member_ids],
        )
        await db.executemany(
            "INSERT INTO team_members(id, user_id, team_id, role, status, created_at) VALUES (?, ?, 'team_g5', 'member', 'active', ?)",
            [(f"om_{user_id}", user_id, now) for user_id in member_ids],
        )
        await db.commit()
    client.app.state.config_draft_store = ConfigDraftStore(store.db_path)
    client.app.include_router(config_proposals.router)
    events = []

    async def emit(event):
        events.append(event)
        return True

    common = {
        "role": "lead",
        "team_id": "team_g5",
        "workspace_id": "ws_people",
        "session_id": "s_test",
        "turn_id": "t_test",
        "parent_bus": SimpleNamespace(emit=emit),
        "language_context": SimpleNamespace(output_language="en-US"),
    }
    registry = ToolRegistry()
    register_tools(registry, client.app)
    register_configuration_agent_tools(registry)
    tool = registry.get("membership_batch")
    peer = set_current_peer_name("configuration-agent")
    try:
        owner, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_creator", **common))
        admin, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_space_admin", **common))
        request = {"add_all_to_space": {"space_id": "ws_people"}}
        assert (await tool.handler(request, admin))["error"] == "membership_access_denied"
        assert (await tool.handler({**request, "actions": []}, owner))["error"] == "invalid_membership_actions"
        stale = await tool.handler({"add_all_to_space": {**request["add_all_to_space"], "expected_member_ids": member_ids[:100]}}, owner)
        assert stale["error"] == "membership_selection_changed"
        assert stale["missing_count"] == 102
        assert not events

        preview = await tool.handler(request, owner)
        assert preview["status"] == "awaiting_confirmation"
        assert (preview["added"], preview["retained"], preview["role"]) == (102, 2, "member")
        assert preview["batches"] == [{"number": 1, "members": 100}, {"number": 2, "members": 2}]
        assert len(events) == 1
        assert events[0].payload["notes"].get("space_member_add_review")
        assert [row["batch"] for row in events[0].payload["rows"]] == [1] * 100 + [2, 2]
        assert await store.get_member_role("ws_people", member_ids[0]) is None

        async with aiosqlite.connect(store.db_path) as db:
            await db.execute("UPDATE users SET status='inactive' WHERE id=?", (member_ids[0],))
            await db.execute("UPDATE users SET email='renamed@t.com' WHERE id=?", (member_ids[2],))
            await db.commit()
        await store.add_member(workspace_id="ws_people", user_id=member_ids[1], role="viewer")
        await _seed_user(store, "u_joined_later", "later@t.com")

        checkpoints = []
        change_member = store.change_managed_space_membership

        async def record_progress(team_id, actor_id, user_id, *args, **kwargs):
            if user_id == member_ids[100]:
                draft = await client.app.state.config_draft_store.get_draft(preview["proposal_id"], team_id=team_id, owner_user_id=actor_id)
                checkpoints.append((draft.status, draft.payload["result"]))
            return await change_member(team_id, actor_id, user_id, *args, **kwargs)

        monkeypatch.setattr(store, "change_managed_space_membership", record_progress)
        headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}
        url = f"/api/v1/config-proposals/{preview['proposal_id']}"
        accepted = client.post(url + "/apply", headers=headers)
        assert accepted.status_code == 200, accepted.text
        assert accepted.json()["status"] == "applying"
        receipt = client.get(url, headers=headers).json()
        assert receipt["status"] == "applied"
        result = receipt["membership_result"]
        assert result["completed_batches"] == [1, 2]
        assert len(result["rows"]) == 102
        assert checkpoints == [("applying", {"completed_batches": [1], "rows": result["rows"][:100]})]
        assert result["rows"][0]["code"] == "inactive_member"
        assert "active Team membership" in result["rows"][0]["message"]
        assert result["rows"][1]["status"] == "space_existing"
        changed_account = result["rows"][2]
        assert changed_account["status"] == "failed"
        assert changed_account["code"] == "import_member_changed"
        assert changed_account["message"] == "The account changed since review. Check the email and preview this person again."
        assert all(row["status"] == "space_added" for row in result["rows"][3:])
        assert (await tool.handler({"proposal_id": preview["proposal_id"]}, owner))["result"] == result
        assert client.post(url + "/apply", headers=headers).json()["replayed"] is True
        assert await store.get_member_role("ws_people", "u_creator") == "viewer"
        assert await store.get_member_role("ws_people", member_ids[1]) == "viewer"
        assert await store.get_member_role("ws_people", member_ids[2]) is None
        assert await store.get_member_role("ws_people", member_ids[-1]) == "member"
        assert await store.get_member_role("ws_people", "u_joined_later") is None
        closeout = await registry.get(TOOL_SUBMIT).handler({"message": "Waiting for membership confirmation."}, owner)
        assert closeout["message"] == "See the membership card for the current results."
        await store.add_member(workspace_id="ws_people", user_id=member_ids[2], role="member")
        await store.add_member(workspace_id="ws_people", user_id="u_joined_later", role="member")
        next_turn, _ = await prepare_configuration_agent(SimpleNamespace(user_id="u_creator", **{**common, "turn_id": "t_next"}))
        assert (await tool.handler(request, next_turn))["status"] == "no_changes"
        closeout = await registry.get(TOOL_SUBMIT).handler({"message": "Review the preview."}, next_turn)
        assert closeout["message"] == "All active Team members are already in the Space."
        assert len(events) == 1
    finally:
        reset_current_peer_name(peer)


async def test_concurrent_managed_space_removals_keep_one_admin(store):
    await _seed_team(store)
    await _seed_workspace(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    for user_id in ("u_admin1", "u_admin2"):
        await _seed_user(store, user_id, user_id + "@t.com")
        await store.add_member(workspace_id="ws_people", user_id=user_id, role="admin")

    async def remove(user_id):
        try:
            return await store.change_managed_space_membership(
                "team_g5",
                "u_creator",
                user_id,
                "ws_people",
                action="remove",
                team_management=True,
            )
        except SpaceGovernanceError as exc:
            return exc.code

    assert sorted(await asyncio.gather(remove("u_admin1"), remove("u_admin2"))) == ["last_workspace_admin", "space_removed"]
    assert await store.count_active_workspace_admins("ws_people") == 1


async def test_configuration_import_uses_the_explicit_id_in_a_same_name_review(store):
    from bowhead_gateway.configuration_membership import ImportInput, _card_row, _import_plan
    from bowhead_gateway.teams.member_import import read_import_rows

    await _seed_team(store)
    await _seed_workspace(store, "ws_first", name="Sales")
    await _seed_workspace(store, "ws_second", name="Sales")

    creation_plan = {}

    async def plan(target):
        rows = read_import_rows(f"Email,Space\nnew@t.com,{target}\n".encode(), "csv")
        return await _import_plan(store, "team_g5", "ws_first", "team", rows, ImportInput(mode="sync"), creation_plan=creation_plan)

    operations, issues, _ = await plan("Sales")
    assert not operations
    assert [issue["code"] for issue in issues] == ["space_ambiguous"]
    operations, issues, _ = await plan("WS_SECOND")
    assert not issues
    assert [row["action"] for row in operations] == ["team_member_add", "space_member_add"]
    assert operations[1]["space_id"] == "ws_second"
    assert "Sales (ws_second)" in _card_row(operations[1])["label"]

    assert await store.set_workspace_status(workspace_id="ws_second", team_id="team_g5", status="archived")
    for reference, code in (("WS_SECOND", "space_archived"), ("ＷＳ_ＭＩＳＳＩＮＧ", "space_missing")):
        operations, issues, _ = await plan(reference)
        assert not operations
        assert [issue["code"] for issue in issues] == [code]
    assert creation_plan == {}


async def test_membership_import_previews_only_available_seats_across_batches(client, store, tmp_path, monkeypatch):
    from unittest.mock import AsyncMock

    from bowhead_core.artifact_store import ArtifactStore, LocalBackend
    from bowhead_core.config_draft_store import ConfigDraftStore
    from bowhead_gateway.routes import config_proposals
    from bowhead_gateway.teams.member_import import read_import_rows

    from bowhead_gateway import configuration_membership as membership

    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_user(store, "u_existing", "existing@t.com")
    await _seed_workspace(store)
    client.app.state.entitlements = SimpleNamespace(
        get=AsyncMock(return_value=SimpleNamespace(max_seats=3)),
        assert_can_run_turn=AsyncMock(),
    )
    client.app.state.config_draft_store = ConfigDraftStore(store.db_path)
    client.app.include_router(config_proposals.router)
    monkeypatch.setattr(membership, "MAX_ROWS", 1)

    data = b"Email,Nickname,Space\nfirst@t.com,First,People Space\nblocked@t.com,Blocked,People Space\nexisting@t.com,Existing,People Space\n"
    artifacts = ArtifactStore(str(store.db_path), LocalBackend(tmp_path / "membership-seats"))
    await artifacts.initialize()
    source = await artifacts.put_bytes(content=data, filename="roster.csv", mime="text/csv", created_by="u_creator", workspace_id="ws_people")
    events = []

    async def emit(event):
        events.append(event)
        return True

    ctx = SimpleNamespace(
        user_id="u_creator",
        team_id="team_g5",
        workspace_id="ws_people",
        session_id="s_test",
        turn_id="t_test",
        artifact_store=artifacts,
        parent_bus=SimpleNamespace(emit=emit),
    )
    rows = read_import_rows(data, "csv")
    preview = await membership._preview_import(client.app, ctx, "team", source, rows, membership.ImportInput(mode="sync"))
    assert preview["seats"] == {"available": 1, "blocked": 1}
    assert preview["counts"] == {"team_enrollments": 1, "space_grants": 2, "space_removals": 0, "space_retained": 0}
    assert [batch["team_enrollments"] for batch in preview["batches"]] == [1, 0, 0]
    assert preview["issues"] == [{"lines": [3], "email": "blocked@t.com", "code": "seat_full", "batch": 2}]
    assert [row["batch"] for row in events[0].payload["rows"]] == [1, 1, 3]
    assert await store.get_user_by_email("first@t.com") is None

    headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}
    url = f"/api/v1/config-proposals/{preview['proposal_id']}"
    assert client.post(url + "/apply", headers=headers).json()["status"] == "applying"
    result = client.get(url, headers=headers).json()["membership_result"]
    assert result["counts"] == {"team_enrollments": 1, "invitations_pending": 0, "space_grants": 2, "space_removals": 0}
    assert result["completed_batches"] == [1, 2, 3]
    assert result["rows"][-1]["status"] == "skipped"
    assert result["rows"][-1]["code"] == "seat_full"
    assert await store.get_user_by_email("blocked@t.com") is None
    assert await store.get_member_role("ws_people", "u_existing") == "viewer"
    second = await membership._preview_import(client.app, ctx, "team", source, rows, membership.ImportInput(mode="sync"))
    assert second["status"] == "no_changes"
    assert second["seats"] == {"available": 0, "blocked": 1}
    assert second["counts"]["space_retained"] == 2
    assert not events[-1].payload["rows"]


async def test_membership_import_splits_by_person_and_keeps_partial_batch_receipts(client, store, tmp_path):
    import json
    from io import BytesIO

    import openpyxl
    from bowhead_core.artifact_store import ArtifactStore, LocalBackend
    from bowhead_core.config_draft_store import ConfigDraftStore
    from bowhead_gateway.configuration_membership import ImportInput, _preview_import
    from bowhead_gateway.routes import config_proposals
    from bowhead_gateway.teams.member_import import MemberImportError, read_import_rows

    client.app.state.deployment_mode = "saas"
    drafts = client.app.state.config_draft_store = ConfigDraftStore(store.db_path)
    client.app.include_router(config_proposals.router)
    await _seed_team(store)
    await _seed_user(store, "u_creator", "owner@t.com", is_creator=True)
    await _seed_user(store, "u_first", "first@t.com")
    await _seed_user(store, "u_second", "second@t.com")
    for space in "abcd":
        await _seed_workspace(store, f"ws_{space}", name=space.upper())
    await store.add_member(workspace_id="ws_b", user_id="u_first", role="member")
    await store.add_member(workspace_id="ws_c", user_id="u_first", role="admin")

    book = openpyxl.Workbook()
    book.active.title = "Directory"
    book.active.append(("Account", "Assigned", "Display name", "Unused"))
    book.active.append(("first@t.com", "A; D", "First", None))
    for index in range(99):
        book.active.append((f"missing-{index}@t.com", "ws_missing", None, None))
    book.active.append(("second@t.com", "A", "Second", None))
    book.active.append(("FIRST@t.com", "B", "First", None))
    book.active.append(("invalid", "A", None, None))
    buffer = BytesIO()
    book.save(buffer)
    book.close()
    data = buffer.getvalue()
    columns = {"email": 1, "space": 2, "nickname": 3}
    with pytest.raises(MemberImportError, match="^row_limit$"):
        read_import_rows(data, "xlsx", columns=columns)
    inspection = read_import_rows(data, "xlsx", inspect=True)
    assert inspection == {
        "columns": ["Account", "Assigned", "Display name", "Unused", *([""] * 28)],
        "source_records": 103,
        "batch_size": 100,
        "source_sheet": "Directory",
    }
    rows = read_import_rows(data, "xlsx", columns=columns, max_rows=1000)

    artifacts = ArtifactStore(str(store.db_path), LocalBackend(tmp_path / "membership-batches"))
    await artifacts.initialize()
    source = await artifacts.put_bytes(
        content=data,
        filename="directory.xlsx",
        mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        created_by="u_creator",
        workspace_id="ws_a",
    )
    events = []

    async def emit(event):
        events.append(event)
        return True

    ctx = SimpleNamespace(
        user_id="u_creator",
        team_id="team_g5",
        workspace_id="ws_a",
        session_id="s_batches",
        turn_id="t_batches",
        artifact_store=artifacts,
        parent_bus=SimpleNamespace(emit=emit),
    )
    original_transition = drafts.transition
    checkpoints = []

    async def transition(*args, **kwargs):
        result = await original_transition(*args, **kwargs)
        if kwargs.get("update_current_result"):
            checkpoints.append(result.draft.payload["result"])
        return result

    drafts.transition = transition
    preview = await _preview_import(client.app, ctx, "team", source, rows, ImportInput(mode="sync", columns=columns))
    assert preview["source_records"] == 103
    assert [batch["members"] for batch in preview["batches"]] == [100, 1]
    assert preview["issue_count"] == 100
    assert len(events) == 1
    payload = events[0].payload
    event_review = json.loads(payload["notes"]["membership_review"])
    assert event_review["mode"] == "sync"
    assert event_review["source_sheet"] == "Directory"
    assert [row["batch"] for row in payload["rows"]] == [1, 1, 1, 2]
    assert "#2, #103" in payload["rows"][0]["label"]
    assert "membership_operation" not in payload["rows"][0]

    first_file = await artifacts.get(preview["batches"][0]["artifact_id"], check_created_by="u_creator")
    assert first_file.row_count == 100 and first_file.derived_from == source.id
    assert await artifacts.get(first_file.id, check_created_by="u_first") is None
    first_bytes = await artifacts.backend.read_bounded(first_file.path, limit=first_file.size)
    generated = openpyxl.load_workbook(BytesIO(first_bytes), read_only=True)
    try:
        assert list(generated["Members"].values)[:2] == [("Email", "Nickname", "Space"), ("first@t.com", "First", "A; D; B")]
        assert list(generated["Source rows"].values)[1] == (2, "Directory", "2, 103")
    finally:
        generated.close()
    assert await store.get_member_role("ws_a", "u_first") is None
    assert await store.get_member_role("ws_a", "u_second") is None

    headers = {"Authorization": f"Bearer {_jwt('u_creator', SECRET)}"}
    url = f"/api/v1/config-proposals/{preview['proposal_id']}"
    draft = await drafts.get_draft(preview["proposal_id"], team_id="team_g5", owner_user_id="u_creator")
    legacy_notes = {**draft.payload["notes"], "membership_review": json.dumps({key: value for key, value in event_review.items() if key != "mode"})}
    await drafts.create_lite_proposal(
        draft_id="ccd_unconfirmed_mode",
        team_id=draft.team_id,
        owner_user_id=draft.owner_user_id,
        form_id=draft.form_id,
        workspace_id=draft.workspace_id,
        turn_id=draft.turn_id,
        session_id=draft.session_id,
        rows=draft.payload["rows"],
        notes=legacy_notes,
        workspace_name=None,
    )
    legacy = client.post("/api/v1/config-proposals/ccd_unconfirmed_mode/apply", headers=headers)
    assert legacy.status_code == 409
    assert legacy.json()["detail"]["error"]["code"] == "membership_import_mode_confirmation_required"
    await store.archive_governed_workspace(team_id="team_g5", actor_user_id="u_creator", workspace_id="ws_d", expected_revision=1)
    claimed = client.post(url + "/apply", headers=headers)
    assert claimed.status_code == 200, claimed.text
    assert claimed.json()["status"] == "applying"
    final = client.get(url, headers=headers).json()
    assert final["status"] == "applied"
    assert [c["completed_batches"] for c in checkpoints] == [[1], [1, 2]]
    assert final["membership_result"] == checkpoints[-1]
    first_batch = {row["code"]: row for row in final["membership_result"]["rows"] if row.get("batch") == 1 and row.get("code")}
    assert first_batch["space_archived"]["status"] == "failed"
    assert "Restore the Space or choose an active Space" in first_batch["space_archived"]["message"]
    assert first_batch["membership_dependency_failed"]["status"] == "skipped"
    assert any(row["batch"] == 2 and row["status"] == "space_added" for row in final["membership_result"]["rows"])
    assert await store.get_member_role("ws_a", "u_first") == "viewer"
    assert await store.get_member_role("ws_c", "u_first") == "admin"
    assert await store.get_member_role("ws_a", "u_second") == "viewer"
    assert client.post(url + "/apply", headers=headers).json()["replayed"]
