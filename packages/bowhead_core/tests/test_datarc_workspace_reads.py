"""Per-call `workspace` on the native Datarc read Tools (datarc_workspace_reads).

A call that names another accessible workspace reads it with that workspace's member and
leaves the run's selection, revision, switch counter and Chat preference unchanged. The
reader comes from the Team binding, so every entry point shape behaves the same.
"""

from __future__ import annotations

import asyncio
from dataclasses import replace
from uuid import uuid4

import pytest
from bowhead_bi_bridge.types import CutResult, CutToken, DownloadDataResult, MeasureMeta
from bowhead_core.artifact_store import ArtifactStore, LocalBackend
from bowhead_core.datarc_schema_cache import DatarcSchemaCache
from bowhead_core.datarc_selection import (
    DatarcConnectionBinding,
    DatarcPersistenceReceipt,
    current_datarc_selection,
    ensure_datarc_run,
    switch_datarc_selection,
)
from bowhead_core.datarc_workspace_reads import with_datarc_workspace
from bowhead_core.tool_registry import ToolExecutionContext, build_default_registry

QUERY = "2025-09 revenue by month"
ROSTER = (
    {"id": "1", "name": "Source A"},
    {"id": "2", "name": "Source B"},
    {"id": "3", "name": "Source B2"},
    {"id": "4", "name": "Retail East"},
)


class Data:
    def __init__(self, gate: asyncio.Event | None = None):
        self.downloads: list[tuple[str, str]] = []
        self.schema_reads: list[str] = []
        self.gate = gate

    async def download_data(self, *, datarc_workspace_id, member_uid, text):
        self.downloads.append((datarc_workspace_id, member_uid))
        if self.gate is not None:
            await self.gate.wait()
        return DownloadDataResult(columns=["source", "revenue"], rows=[{"source": datarc_workspace_id, "revenue": 123}], total_rows=1)

    async def cut_question(self, **kwargs):
        return CutResult(tokens=[CutToken(word="revenue", prop="m1", unit_idx=0)])

    async def list_measures(self, ws, *args, **kwargs):
        self.schema_reads.append(ws)
        return [MeasureMeta(id=int(ws), names=[f"revenue_of_{ws}"])]

    async def list_dimensions(self, *args, **kwargs):
        return []

    def measure_metadata(self, *args, **kwargs):
        return {}


class Switcher:
    """The web Chat selection service; per-call reads must never use it."""

    def __init__(self):
        self.prepared: list[str] = []
        self.saved: list[tuple[str, bool]] = []

    async def prepare_selection(self, identifier, name, *, current):
        self.prepared.append(identifier)
        return replace(current, datarc_workspace_id=identifier, name=name, member_uid="member_" + identifier)

    async def save_preference(self, selection, *, remember):
        self.saved.append((selection.datarc_workspace_id, remember))
        return DatarcPersistenceReceipt("saved", "default" if remember else "session")


class Reader:
    """The Team connection's workspace reader (gateway DatarcWorkspaceReader)."""

    def __init__(self, *, error: Exception | None = None, roster=ROSTER, roster_error: Exception | None = None, member: str | None = None):
        self.authorized: list[tuple[str, str, str]] = []
        self.roster_reads: list[str] = []
        self.error = error
        self.roster_error = roster_error
        self.member = member
        self._roster = roster

    async def roster(self, user_id):
        self.roster_reads.append(user_id)
        if self.roster_error is not None:
            raise self.roster_error
        return self._roster

    async def authorize(self, *, user_id, space_id, workspace_id):
        self.authorized.append((user_id, space_id, workspace_id))
        if self.error is not None:
            raise self.error
        return "member_" + workspace_id if self.member is None else self.member


def context(*, data=None, switcher=..., roster=ROSTER, reader=..., binding=True, selected=("1", "Source A", "member_1")):
    data = data or Data()
    reader = Reader() if reader is ... else reader
    workspace_id, name, member = selected
    return ToolExecutionContext(
        team_id="team_one",
        workspace_id="ws_one",
        user_id="usr_actor",
        session_id="s_one",
        turn_id="t_" + uuid4().hex,
        datarc=data,
        active_datarc_project=workspace_id,
        active_datarc_workspace_name=name,
        member_uid=member,
        accessible_datarc_workspaces=roster,
        datarc_context_switcher=Switcher() if switcher is ... else switcher,
        datarc_binding=DatarcConnectionBinding("team_one", "dc_one", "revision_one", data, workspace_reader=reader) if binding else None,
        role="analyst",
    )


@pytest.fixture(scope="module")
def reg():
    return build_default_registry()


async def _with_store(ctx, tmp_path):
    ctx.artifact_store = ArtifactStore(str(tmp_path / "artifacts.db"), LocalBackend(tmp_path / "blobs"))
    await ctx.artifact_store.initialize()
    return ctx


async def test_query_reads_other_workspace_with_its_member_and_keeps_the_selection(reg, tmp_path):
    ctx = await _with_store(context(), tmp_path)
    state = ensure_datarc_run(ctx)
    revision = state.current.revision
    result = await reg.get("bi_query").handler({"queries": [QUERY], "workspace": "Source B"}, ctx)
    # The member UID selects the data: B must be read with B's member, never A's.
    assert ctx.datarc.downloads == [("2", "member_2")]
    assert result["data_source"] == {"tool": "datarc", "context_id": "2", "context_name": "Source B"}
    assert current_datarc_selection(ctx).datarc_workspace_id == "1" and state.current.revision == revision
    assert ctx.active_datarc_project == "1" and ctx.member_uid == "member_1"
    assert ctx.datarc_context_switcher.prepared == [] and ctx.datarc_context_switcher.saved == []
    again = await reg.get("bi_query").handler({"queries": [QUERY + " Top 3"]}, ctx)
    assert again["data_source"]["context_id"] == "1"
    assert ctx.datarc.downloads[-1] == ("1", "member_1")


async def test_authorization_is_memoized_per_run(reg, tmp_path):
    ctx = await _with_store(context(), tmp_path)
    for text in (QUERY, QUERY + " Top 5"):
        await reg.get("bi_query").handler({"queries": [text], "workspace": "2"}, ctx)
    assert ctx.datarc_binding.workspace_reader.authorized == [("usr_actor", "ws_one", "2")]
    assert ctx.datarc.downloads == [("2", "member_2"), ("2", "member_2")]
    assert list(ensure_datarc_run(ctx).read_scopes) == [("2", "revision_one", "usr_actor")]


async def test_parallel_reads_of_two_workspaces_do_not_bleed(reg, tmp_path):
    ctx = await _with_store(context(), tmp_path)
    ensure_datarc_run(ctx)
    handler = reg.get("bi_query").handler
    a, b = await asyncio.gather(handler({"queries": [QUERY]}, ctx), handler({"queries": [QUERY], "workspace": "Source B"}, ctx))
    assert a["data_source"]["context_id"] == "1" and b["data_source"]["context_id"] == "2"
    assert sorted(ctx.datarc.downloads) == [("1", "member_1"), ("2", "member_2")]
    assert a["artifact_id"] != b["artifact_id"]
    # The exact-repeat cache is per source: repeating B returns B's artifact.
    b2 = await handler({"queries": [QUERY], "workspace": "Source B"}, ctx)
    assert b2["artifact_id"] == b["artifact_id"] and len(ctx.datarc.downloads) == 2


async def test_schema_reads_are_scoped_per_workspace(reg, tmp_path):
    ctx = await _with_store(context(), tmp_path)
    ctx.schema_cache = DatarcSchemaCache()
    ensure_datarc_run(ctx)
    handler = reg.get("bi_schema").handler
    a = await handler({}, ctx)
    b = await handler({"workspace": "Source B"}, ctx)
    assert [m["names"][0] for m in a["measures"]] == ["revenue_of_1"]
    assert [m["names"][0] for m in b["measures"]] == ["revenue_of_2"]
    assert b["data_source"] == {"tool": "datarc", "context_id": "2", "context_name": "Source B"}
    assert ctx.datarc.schema_reads == ["1", "2"]


@pytest.mark.parametrize(
    ("workspace", "kind", "candidates"),
    [
        ("Unknown", "workspace_not_found", []),
        ("Sourse B", "workspace_not_found", ["Source B", "Source B2", "Source A"]),
        ("Source", "workspace_selection_ambiguous", ["Source A", "Source B", "Source B2"]),
        ("East", "workspace_selection_ambiguous", ["Retail East"]),  # A substring never selects.
        ({"id": "2"}, "workspace_invalid", []),
        (True, "workspace_invalid", []),
        (["Source B", "Source A"], "workspace_invalid", []),
        ("x" * 161, "workspace_invalid", []),
    ],
)
async def test_unresolvable_workspace_is_refused_before_any_read(reg, workspace, kind, candidates):
    ctx = context()
    result = await reg.get("bi_query").handler({"queries": [QUERY], "workspace": workspace}, ctx)
    assert result["ok"] is False and result["error_kind"] == kind and result["field"] == "workspace"
    assert [item["name"] for item in result["candidates"]] == candidates
    assert "Nothing was read" in result["error_message"]
    assert ctx.datarc.downloads == [] and ctx.datarc_binding.workspace_reader.authorized == []


@pytest.mark.parametrize(("workspace", "expected"), [("Retail", "4"), ("source b", "2"), (["Source B"], "2"), (2, "2")])
async def test_equivalent_forms_resolve_inside_the_roster(reg, tmp_path, workspace, expected):
    ctx = await _with_store(context(), tmp_path)
    result = await reg.get("bi_query").handler({"queries": [QUERY], "workspace": workspace}, ctx)
    assert result["data_source"]["context_id"] == expected


@pytest.mark.parametrize(
    "extra", [{}, {"workspace": None}, {"workspace": ""}, {"workspace": "  "}, {"workspace": []}, {"workspace": "Source A"}, {"workspace": "1"}]
)
async def test_omitted_or_selected_workspace_is_todays_path(reg, tmp_path, extra):
    ctx = await _with_store(context(), tmp_path)
    result = await reg.get("bi_query").handler({"queries": [QUERY], **extra}, ctx)
    assert result["data_source"]["context_id"] == "1"
    assert ctx.datarc.downloads == [("1", "member_1")]
    assert ctx.datarc_binding.workspace_reader.authorized == [] and ctx.datarc_binding.workspace_reader.roster_reads == []


# Entry-point shapes: only the Team binding is needed.
async def test_pinned_run_without_roster_or_switcher_reads_other_workspace(reg, tmp_path):
    """Scheduled / Slack / approvals: a pinned workspace, no roster snapshot, no selection service."""
    ctx = await _with_store(context(switcher=None, roster=()), tmp_path)
    result = await reg.get("bi_query").handler({"queries": [QUERY], "workspace": "Source B"}, ctx)
    assert result["data_source"] == {"tool": "datarc", "context_id": "2", "context_name": "Source B"}
    assert ctx.datarc.downloads == [("2", "member_2")]
    assert ctx.datarc_binding.workspace_reader.roster_reads == ["usr_actor"]
    assert current_datarc_selection(ctx).datarc_workspace_id == "1"
    schema = await reg.get("bi_schema").handler({"workspace": "Source B"}, ctx)
    assert schema["data_source"]["context_id"] == "2"


async def test_im_run_with_roster_but_no_switcher_uses_the_snapshot(reg, tmp_path):
    """Feishu: a roster snapshot and no selection service."""
    ctx = await _with_store(context(switcher=None), tmp_path)
    result = await reg.get("bi_query").handler({"queries": [QUERY], "workspace": "Source B"}, ctx)
    assert result["data_source"]["context_id"] == "2"
    assert ctx.datarc_binding.workspace_reader.roster_reads == []


async def test_run_without_a_reader_refuses_another_workspace(reg, tmp_path):
    ctx = await _with_store(context(switcher=None, binding=False), tmp_path)
    refused = await reg.get("bi_query").handler({"queries": [QUERY], "workspace": "Source B"}, ctx)
    assert refused["error_kind"] == "workspace_reader_unavailable" and refused["field"] == "workspace"
    assert ctx.datarc.downloads == []
    same = await reg.get("bi_query").handler({"queries": [QUERY], "workspace": "Source A"}, ctx)
    assert same["data_source"]["context_id"] == "1"


@pytest.mark.parametrize(
    ("reader", "kind"),
    [
        (Reader(roster=()), "workspace_not_found"),
        (Reader(roster_error=RuntimeError("datarc_workspace_roster_unavailable")), "workspace_roster_unavailable"),
        (Reader(error=ValueError("datarc_workspace_unavailable")), "datarc_workspace_unavailable"),
        (Reader(error=ValueError("datarc_identity_required")), "datarc_identity_required"),
        (Reader(error=ValueError("datarc_space_access_denied")), "datarc_space_access_denied"),
        (Reader(error=ConnectionError("datarc down")), "workspace_authorization_failed"),
        # An empty member turns Datarc's term permission filter off: never read with one.
        (Reader(member=""), "datarc_identity_required"),
    ],
)
async def test_access_failures_read_nothing(reg, reader, kind):
    ctx = context(roster=(), reader=reader)
    result = await reg.get("bi_query").handler({"queries": [QUERY], "workspace": "Source B"}, ctx)
    assert result["error_kind"] == kind and result["field"] == "workspace"
    assert ctx.datarc.downloads == []
    assert ensure_datarc_run(ctx).read_scopes == {}


async def test_switch_after_reads_keeps_breaker_and_switch_semantics(reg, tmp_path):
    ctx = await _with_store(context(), tmp_path)
    for text in (QUERY, QUERY + " Top 2", QUERY + " Top 3"):
        await reg.execute("bi_query", {"queries": [text], "workspace": "Source B"}, ctx)
    assert ctx._switch_streak_box["n"] == 0
    switched = await reg.execute("tool_switch_context", {"name": "Source B"}, ctx)
    assert switched.result["ok"] is True and current_datarc_selection(ctx).datarc_workspace_id == "2"
    # After the switch, a per-call read of A uses A and leaves B selected.
    inv = await reg.execute("bi_query", {"queries": [QUERY], "workspace": "Source A"}, ctx)
    assert inv.result["data_source"]["context_id"] == "1"
    assert current_datarc_selection(ctx).datarc_workspace_id == "2"
    assert ctx.datarc_context_switcher.saved == [("2", False)]


async def test_inflight_read_keeps_its_workspace_across_a_concurrent_switch(reg, tmp_path):
    gate = asyncio.Event()
    ctx = await _with_store(context(data=Data(gate=gate)), tmp_path)
    ensure_datarc_run(ctx)
    task = asyncio.create_task(reg.get("bi_query").handler({"queries": [QUERY], "workspace": "Source B"}, ctx))
    while not ctx.datarc.downloads:
        await asyncio.sleep(0)
    assert (await switch_datarc_selection(ctx, "3", "Source B2", remember=False))["ok"] is True
    gate.set()
    assert (await task)["data_source"]["context_id"] == "2"


async def test_query_artifacts_record_the_workspace_they_were_read_from(reg, tmp_path):
    ctx = await _with_store(context(), tmp_path)
    b = await reg.get("bi_query").handler({"queries": [QUERY], "workspace": "Source B"}, ctx)
    a = await reg.get("bi_query").handler({"queries": [QUERY + " Top 3"]}, ctx)
    assert ctx.datarc_artifact_sources[b["artifact_id"]]["context_id"] == "2"
    assert ctx.datarc_artifact_sources[a["artifact_id"]]["context_id"] == "1"


async def test_wrapper_projects_the_pair_for_any_datarc_read_tool():
    seen = []

    async def probe(args, call_ctx):
        seen.append((args, call_ctx.active_datarc_project, call_ctx.member_uid))
        return {"ok": True}

    ctx = context(switcher=None, roster=())
    wrapped = with_datarc_workspace(probe)
    await wrapped({"tokens": ["x"], "workspace": "Source B"}, ctx)
    await wrapped({"tokens": ["y"]}, ctx)
    refused = await wrapped({"tokens": ["z"], "workspace": "Nope"}, ctx)
    assert seen == [({"tokens": ["x"]}, "2", "member_2"), ({"tokens": ["y"]}, "1", "member_1")]
    assert refused["error_kind"] == "workspace_not_found"


async def test_concept_resolve_takes_the_workspace_argument():
    from bowhead_core.agents.bi_concept_resolve import register_bi_concept_resolve_tool

    registry = build_default_registry()
    register_bi_concept_resolve_tool(registry)
    spec = registry.get("bi_concept_resolve")
    assert spec.schema.input_schema["properties"]["workspace"]["maxLength"] == 160
    refused = await spec.handler({"tokens": ["x"], "workspace": "Nope"}, context())
    assert refused["error_kind"] == "workspace_not_found"


async def test_named_workspace_skips_the_picker_when_nothing_is_selected(reg, tmp_path):
    ctx = await _with_store(context(selected=(None, "", "")), tmp_path)
    picker = await reg.execute("bi_query", {"queries": [QUERY]}, ctx)
    assert picker.result["clarification"]["kind"] == "tool_context_select"
    named = await reg.execute("bi_query", {"queries": [QUERY], "workspace": "Source B"}, ctx)
    assert named.result["data_source"]["context_id"] == "2"
    assert ctx.datarc.downloads == [("2", "member_2")]
    assert current_datarc_selection(ctx).datarc_workspace_id is None


async def test_list_workspaces_in_a_pinned_run_reads_the_connection_roster(reg):
    ctx = context(switcher=None, roster=())
    inv = await reg.execute("tool_list_workspaces", {"tool": "datarc"}, ctx)
    assert inv.result["ok"] is True and inv.result["total"] == 4
    assert inv.result["current"] == "Source A"


def test_step_label_leads_with_the_named_workspace():
    from bowhead_core.subagent import _prettify_input_preview

    assert _prettify_input_preview("bi_schema", {"workspace": "电商销售场景"}) == "电商销售场景"
    assert _prettify_input_preview("bi_schema", {}) == ""
    assert _prettify_input_preview("bi_query", {"queries": ["上月营业额"], "workspace": "电商销售场景"}) == "电商销售场景 · 上月营业额"
    long = _prettify_input_preview("bi_query", {"queries": ["营" * 130, "b", "c"], "workspace": "电商销售场景"})
    assert long.startswith("电商销售场景 · 营") and long.endswith("… +2 more") and len(long) <= 120
    assert _prettify_input_preview("bi_query", {"queries": ["上月营业额"]}) == "上月营业额"


async def _with_source_columns(ctx, tmp_path):
    """The content target after migration 0248: result files record their Datarc workspace."""
    from importlib import import_module

    import aiosqlite

    migration = import_module("bowhead_core.migrations.versions.0248_artifact_datarc_source")
    ctx = await _with_store(ctx, tmp_path)
    async with aiosqlite.connect(ctx.artifact_store.db_path) as db:
        for column, declaration in migration.COLUMNS:
            await db.execute(f"ALTER TABLE artifacts ADD COLUMN {column} {declaration}")
        await db.commit()
    return ctx


async def test_query_result_files_record_the_workspace_they_were_read_from(reg, tmp_path):
    ctx = await _with_source_columns(context(), tmp_path)
    b = await reg.get("bi_query").handler({"queries": [QUERY], "workspace": "Source B"}, ctx)
    a = await reg.get("bi_query").handler({"queries": [QUERY + " Top 3"]}, ctx)
    recorded = {aid: await ctx.artifact_store.get(aid) for aid in (a["artifact_id"], b["artifact_id"])}
    assert (recorded[b["artifact_id"]].datarc_workspace_id, recorded[b["artifact_id"]].datarc_workspace_name) == ("2", "Source B")
    assert (recorded[a["artifact_id"]].datarc_workspace_id, recorded[a["artifact_id"]].datarc_workspace_name) == ("1", "Source A")


async def test_a_pinned_run_names_its_selected_workspace_from_the_roster(reg, tmp_path):
    reader = Reader()
    # Scheduled runs, approvals, Slack and workflow solidify pass the selected ID without its name or a roster.
    ctx = await _with_source_columns(context(switcher=None, roster=(), reader=reader, selected=("1", "", "member_1")), tmp_path)
    first = await reg.get("bi_query").handler({"queries": [QUERY]}, ctx)
    second = await reg.get("bi_query").handler({"queries": [QUERY + " Top 3"]}, ctx)
    assert first["data_source"] == second["data_source"] == {"tool": "datarc", "context_id": "1", "context_name": "Source A"}
    assert reader.roster_reads == ["usr_actor"]
    assert reader.authorized == [] and ctx.datarc.downloads == [("1", "member_1"), ("1", "member_1")]
    assert (await ctx.artifact_store.get(first["artifact_id"])).datarc_workspace_name == "Source A"
    # A display name only: the selection, its revision and its snapshot are unchanged.
    state = ensure_datarc_run(ctx)
    assert state.current.selection.name == "" and state.current.revision == 0


async def test_a_pinned_run_naming_its_own_workspace_by_id_gets_the_name(reg):
    ctx = context(switcher=None, roster=(), selected=("1", "", "member_1"))
    result = await reg.get("bi_schema").handler({"workspace": "1"}, ctx)
    assert result["data_source"]["context_name"] == "Source A"


async def test_an_unreadable_roster_leaves_the_name_empty_and_is_read_once(reg):
    reader = Reader(roster_error=RuntimeError("datarc down"))
    ctx = context(switcher=None, roster=(), reader=reader, selected=("1", "", "member_1"))
    for _ in range(2):
        result = await reg.get("bi_schema").handler({}, ctx)
        assert result["data_source"] == {"tool": "datarc", "context_id": "1", "context_name": ""}
    assert reader.roster_reads == ["usr_actor"]


async def test_a_run_that_knows_the_name_reads_no_roster(reg):
    reader = Reader()
    ctx = context(switcher=None, roster=(), reader=reader)
    result = await reg.get("bi_schema").handler({}, ctx)
    assert result["data_source"]["context_name"] == "Source A"
    assert reader.roster_reads == []
