"""Charts take provenance and unit lookups from the workspace their rows were read from."""

from __future__ import annotations

import pytest
from test_canvas_chart_units import _META, _ctx_with_source, _FakeSource, _run

_B = {"tool": "datarc", "context_id": "318", "context_name": "电商销售场景"}


@pytest.mark.asyncio
async def test_chart_of_another_workspace_artifact_uses_that_workspace():
    source = _FakeSource(_META)
    ctx, canvas = _ctx_with_source(source)  # Workspace "1" is selected.
    ctx.datarc_artifact_sources = {"art_333333333333": dict(_B)}
    out = await _run(ctx)
    assert "error" not in out, out
    assert canvas.appended_payload["data_source"] == _B
    assert source.calls and all(ws == "318" for ws, _ in source.calls)


@pytest.mark.asyncio
async def test_chart_without_a_recorded_source_keeps_the_selected_workspace():
    source = _FakeSource(_META)
    ctx, canvas = _ctx_with_source(source)
    ctx.datarc_artifact_sources = {}
    out = await _run(ctx)
    assert "error" not in out, out
    assert canvas.appended_payload["data_source"]["context_id"] == "1"
    assert source.calls and all(ws == "1" for ws, _ in source.calls)


@pytest.mark.asyncio
async def test_unrecorded_chart_data_names_no_workspace_after_reading_another_one():
    source = _FakeSource(_META)
    ctx, canvas = _ctx_with_source(source)  # Workspace "1" is selected.
    # This Turn read workspace 318 into another file; the charted file has no recorded source.
    ctx.datarc_artifact_sources = {"art_999999999999": dict(_B)}
    out = await _run(ctx)
    assert "error" not in out, out
    assert "data_source" not in canvas.appended_payload


@pytest.mark.asyncio
async def test_chart_of_an_earlier_turn_result_uses_its_recorded_workspace():
    source = _FakeSource(_META)
    ctx, canvas = _ctx_with_source(source)  # Workspace "1" is selected.
    artifact = await ctx.artifact_store.get("art_333333333333")
    artifact.created_by_turn = "t_earlier"
    artifact.datarc_workspace_id, artifact.datarc_workspace_name = "318", "电商销售场景"
    ctx.datarc_artifact_sources = {}
    out = await _run(ctx)
    assert "error" not in out, out
    assert canvas.appended_payload["data_source"] == _B
    # Unit lookups stay limited to this Turn's untransformed results.
    assert source.calls == []


@pytest.mark.asyncio
async def test_pinned_run_chart_names_the_selected_workspace_from_the_run_memo():
    # 116 t_sched_be93fd12d2: a scheduled run starts with the selected ID but no name. bi_query filled the name
    # on its own copy of the context, and the chart of a derived file stored context_name "".
    from bowhead_core.datarc_selection import ensure_datarc_run

    source = _FakeSource(_META)
    ctx, canvas = _ctx_with_source(source)  # Workspace "1" is selected.
    ctx.active_datarc_project, ctx.active_datarc_workspace_name = "1", ""
    ctx.datarc_artifact_sources = {}
    ensure_datarc_run(ctx).selected_names["1"] = "商超零售场景"
    out = await _run(ctx)
    assert "error" not in out, out
    assert canvas.appended_payload["data_source"] == {"tool": "datarc", "context_id": "1", "context_name": "商超零售场景"}


@pytest.mark.asyncio
async def test_pinned_run_chart_without_a_readable_name_still_records_the_workspace():
    source = _FakeSource(_META)
    ctx, canvas = _ctx_with_source(source)
    ctx.active_datarc_project, ctx.active_datarc_workspace_name = "1", ""
    ctx.datarc_artifact_sources = {}
    out = await _run(ctx)
    assert "error" not in out, out
    assert canvas.appended_payload["data_source"] == {"tool": "datarc", "context_id": "1", "context_name": ""}
