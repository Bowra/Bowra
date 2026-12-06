"""Per-call `workspace` reads in Agent evaluation: the Owner's other workspace, through the budgeted proxies."""

from __future__ import annotations

from typing import Any

import pytest
from bowhead_bi_bridge.types import DownloadDataResult
from bowhead_core.agent_eval_datarc import ResolvedDatarcIdentity, semantics_digest
from test_agent_eval_datarc_live import OWNER_MEMBER, QUERY_TEXT, WORKSPACE, FakeDatarc, Resolver, _call, _router, _run_scope

pytestmark = pytest.mark.anyio

ONLINE = "22"
ONLINE_MEMBER = "member-owner-online"
EXPLAIN = {"measures": ["营业额"], "dimensions": ["品牌"]}


class WorkspaceDatarc(FakeDatarc):
    def __init__(self) -> None:
        super().__init__()
        self.reads: list[tuple[str, str]] = []

    async def download_data(self, datarc_workspace_id: str, member_uid: str, text: str, **kwargs: Any) -> DownloadDataResult:
        self.reads.append((datarc_workspace_id, member_uid))
        return await super().download_data(datarc_workspace_id, member_uid, text, **kwargs)


class OwnerReader:
    def __init__(self) -> None:
        self.authorized: list[tuple[str, str]] = []

    async def roster(self, user_id: str) -> tuple[dict[str, str], ...]:
        return ({"id": WORKSPACE, "name": "Retail"}, {"id": ONLINE, "name": "Online"})

    async def authorize(self, *, user_id: str, space_id: str, workspace_id: str) -> str:
        self.authorized.append((user_id, workspace_id))
        return ONLINE_MEMBER


def _identity(client: Any, reader: Any) -> ResolvedDatarcIdentity:
    return ResolvedDatarcIdentity(
        client=client, vector_client=None, member_uid=OWNER_MEMBER, workspace_id=WORKSPACE, workspace_name="Retail", workspace_reader=reader
    )


async def test_evaluation_reads_the_owners_other_workspace_within_budget() -> None:
    client, reader = WorkspaceDatarc(), OwnerReader()
    key = b"k" * 32
    route = _run_scope(Resolver(_identity(client, reader)), key=key).open_attempt(reference="aej_1", remaining_ms=lambda: 600_000)
    router, trace = _router(route)

    online = await _call(router, "bi_query", {"queries": [QUERY_TEXT], "workspace": "Online"})
    retail = await _call(router, "bi_query", {"queries": [QUERY_TEXT + " Top 3"]})

    assert online.error is None and online.result["data_source"]["context_id"] == ONLINE
    assert retail.result["data_source"]["context_id"] == WORKSPACE
    # Each workspace with its own member; the Owner was authorized for the other one.
    assert client.reads == [(ONLINE, ONLINE_MEMBER), (WORKSPACE, OWNER_MEMBER)]
    assert reader.authorized == [("u_owner", ONLINE)]
    # Both reads went through the proxy and count against the attempt's query budget.
    assert route._query_operations == 2
    # The evidence digest names the workspace each query ran in.
    queries = [entry for entry in route._ledger if entry.op == "query"]
    assert queries[0].semantics_digest == semantics_digest(key, workspace_id=ONLINE, explain_json=EXPLAIN, query_key=queries[0].query_key or "")
    assert queries[1].semantics_digest == semantics_digest(key, workspace_id=WORKSPACE, explain_json=EXPLAIN, query_key=queries[1].query_key or "")
    assert all(call["denial_code"] is None for call in trace.tool_calls)


async def test_evaluation_without_an_owner_reader_refuses_another_workspace() -> None:
    client = WorkspaceDatarc()
    route = _run_scope(Resolver(_identity(client, None))).open_attempt(reference="aej_1", remaining_ms=lambda: 600_000)
    router, _trace = _router(route)
    refused = await _call(router, "bi_query", {"queries": [QUERY_TEXT], "workspace": "Online"})
    assert refused.result["error_kind"] == "workspace_reader_unavailable"
    assert client.reads == []
