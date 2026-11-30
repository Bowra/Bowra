"""The Team binding's workspace reader, and the evaluation Owner's, for per-call workspace reads.

Every entry point resolves the same Team binding, so the reader needs only the connection and
the caller's identity. It writes no preference and never changes a run's selection.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from bowhead_gateway.access_context import AccessContextError
from bowhead_gateway.agent_eval_datarc import OwnerWorkspaceReader
from bowhead_gateway.connector_context_service import DatarcWorkspaceRef
from bowhead_gateway.datarc_context import DatarcWorkspaceReader, resolve_team_datarc_binding
from bowhead_gateway.member_resolver import MemberNotFoundError

from bowhead_gateway import datarc_context

pytestmark = pytest.mark.anyio


class Users:
    def __init__(self, *, verified: bool = True) -> None:
        self.user = SimpleNamespace(id="usr_actor", email="actor@example.com", email_verified=verified, status="active")

    async def get_user(self, user_id, **_):
        return self.user if user_id == "usr_actor" else None


class Roster:
    def __init__(self, ids=("1", "2"), reason: str = "") -> None:
        self.ids, self.reason, self.calls = ids, reason, []

    async def accessible_workspaces_ex(self, client, user_id, *, refresh=False):
        self.calls.append((user_id, refresh))
        return tuple(DatarcWorkspaceRef(id=i, name=f"Source {i}", desc="") for i in self.ids), self.reason


class Members:
    def __init__(self, *, missing: bool = False) -> None:
        self.calls: list[tuple[str, str]] = []
        self.missing = missing

    async def resolve(self, email, workspace_id, *, datarc=None, refresh=False):
        self.calls.append((email, workspace_id))
        if self.missing:
            raise MemberNotFoundError(email, workspace_id)
        return f"member_{workspace_id}"


def _state(**overrides):
    return SimpleNamespace(
        user_store=overrides.get("users", Users()),
        access_control_store=None,
        tool_context_service=overrides.get("roster", Roster()),
        member_resolver=overrides.get("members", Members()),
    )


@pytest.fixture
def access_calls(monkeypatch):
    calls = []

    async def fake_access(**kwargs):
        calls.append(kwargs)
        if kwargs["workspace_id"] == "ws_denied":
            raise AccessContextError("workspace_access_denied")
        return SimpleNamespace()

    import bowhead_gateway.access_context as access_context

    monkeypatch.setattr(access_context, "build_access_context", fake_access)
    return calls


async def test_reader_authorizes_with_space_access_verified_email_and_roster(access_calls):
    state = _state()
    reader = DatarcWorkspaceReader(state=state, client=object(), team_id="team_one")
    assert await reader.authorize(user_id="usr_actor", space_id="ws_one", workspace_id="2") == "member_2"
    assert access_calls[0]["workspace_id"] == "ws_one" and access_calls[0]["expected_team_id"] == "team_one"
    assert state.member_resolver.calls == [("actor@example.com", "2")]
    assert await reader.roster("usr_actor") == ({"id": "1", "name": "Source 1"}, {"id": "2", "name": "Source 2"})


@pytest.mark.parametrize(
    ("overrides", "space", "workspace", "error"),
    [
        ({"users": Users(verified=False)}, "ws_one", "2", "datarc_identity_required"),
        ({}, "ws_one", "9", "datarc_workspace_unavailable"),
        ({}, "ws_denied", "2", "datarc_space_access_denied"),
        ({"roster": Roster(reason="zero_workspaces", ids=())}, "ws_one", "2", "datarc_workspace_unavailable"),
    ],
)
async def test_reader_refuses_without_identity_or_access(access_calls, overrides, space, workspace, error):
    state = _state(**overrides)
    reader = DatarcWorkspaceReader(state=state, client=object(), team_id="team_one")
    with pytest.raises(ValueError, match=error):
        await reader.authorize(user_id="usr_actor", space_id=space, workspace_id=workspace)
    assert state.member_resolver.calls == []


async def test_reader_maps_a_missing_member_to_identity_required(access_calls):
    reader = DatarcWorkspaceReader(state=_state(members=Members(missing=True)), client=object(), team_id="team_one")
    with pytest.raises(ValueError, match="datarc_identity_required"):
        await reader.authorize(user_id="usr_actor", space_id="ws_one", workspace_id="2")


@pytest.mark.parametrize("reason", ["transient", "connection_rejected"])
async def test_unreadable_roster_is_not_reported_as_no_access(access_calls, reason):
    reader = DatarcWorkspaceReader(state=_state(roster=Roster(reason=reason, ids=())), client=object(), team_id="team_one")
    with pytest.raises(RuntimeError):
        await reader.roster("usr_actor")
    with pytest.raises(RuntimeError):
        await reader.authorize(user_id="usr_actor", space_id="ws_one", workspace_id="2")


async def test_every_team_binding_carries_the_reader():
    """resolve_team_datarc_binding is the one producer every entry point uses."""

    conn = SimpleNamespace(id="dc_one", base_url="https://datarc.example")

    class Store:
        async def resolve_active_binding(self, team_id):
            return conn, "key", "rev_one"

    class Factory:
        def get_client(self, base_url, auth_key):
            return SimpleNamespace(base_url=base_url)

    app = SimpleNamespace(state=SimpleNamespace(datarc_connection_store=Store(), datarc_client_factory=Factory(), **vars(_state())))
    binding = await resolve_team_datarc_binding(app, "team_one")
    assert isinstance(binding.workspace_reader, DatarcWorkspaceReader)
    assert binding.workspace_reader.client is binding.client and binding.workspace_reader.team_id == "team_one"
    assert datarc_context.DatarcWorkspaceReader is DatarcWorkspaceReader


async def test_evaluation_owner_reader_authorizes_only_the_owner():
    state = _state()
    reader = OwnerWorkspaceReader(state=state, client=object(), owner_id="usr_owner", email="owner@example.com")
    assert await reader.authorize(user_id="usr_owner", space_id="", workspace_id="2") == "member_2"
    assert state.member_resolver.calls == [("owner@example.com", "2")]
    with pytest.raises(ValueError, match="datarc_identity_required"):
        await reader.authorize(user_id="usr_other", space_id="", workspace_id="2")
    with pytest.raises(ValueError, match="datarc_workspace_unavailable"):
        await reader.authorize(user_id="usr_owner", space_id="", workspace_id="9")
    assert state.tool_context_service.calls[0][0] == "usr_owner"
