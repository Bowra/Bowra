"""bi_query model view: what every batch item repeats is said once; `inv.result` keeps every field.

The recorded batch is a 116 result from 2026-12-07 (two queries over the same workspace, both previewed).
"""

from __future__ import annotations

import copy
import json

import pytest
from bowhead_core.model_view import project_tool_result
from bowhead_core.tool_result_budget import PREVIEW_NOTE, has_preview_note, without_data_file_hint, without_preview_note

from bowhead_core import model_view

_RECORDED_116_BATCH = json.loads(
    r"""{"ok": true, "results": [{"ok": true, "artifact_id": "art_703c13e5bc61e7e9b790c70eb403b134", "_ref_artifact_id": "art_703c13e5bc61e7e9b790c70eb403b134", "query_text": "2026-11-30至2026-12-06 各门店 会员客流", "error_kind": null, "error_message": null, "sample_rows": [{"门店": "金融街", "会员客流": 532}, {"门店": "国贸三期", "会员客流": 440}, {"门店": "白石桥", "会员客流": 429}, {"门店": "福侨芳草地", "会员客流": 420}, {"门店": "三里屯", "会员客流": 402}, {"门店": "双井", "会员客流": 358}, {"门店": "外交公寓", "会员客流": 325}, {"门店": "慈云寺", "会员客流": 292}, {"门店": "财富中心", "会员客流": 281}, {"门店": "西单文化广场", "会员客流": 263}], "total_rows": 40, "_preflight_warnings": [], "row_count": 40, "rows_shown": 10, "_rows_truncated": true, "query_explain": {"models": ["门店品牌品类表"], "measures": ["会员客流"], "dimensions": ["门店"], "date_filters": ["「日期」的「2026-11-30至2026-12-06」（2026-11-30 至 2026-12-06）"]}, "columns": ["门店", "会员客流"], "_parse": {"tokens": [{"word": "2026-11-30至2026-12-06", "kind": "time_range"}, {"word": " ", "kind": "unknown"}, {"word": "各", "kind": "unknown"}, {"word": "门店", "kind": "dimension", "field": "门店"}, {"word": " ", "kind": "unknown"}, {"word": "会员客流", "kind": "measure", "field": "会员客流"}], "unknown_words": [], "half_match_values": []}, "_preflight_hint": "Only a preview of the returned rows is shown. `rows_shown` is the displayed count; `row_count` counts all returned rows, not source-wide completeness. Use the artifact to read the remaining returned rows when available.", "chart_catalog": {"version": 1, "content_digest": "c2561588d4ed19db6498a9ed2def7fe8a06c681e7cf4b3af49cdad1dddfebe4b", "artifact_rows": 40, "candidates": [{"id": "row.1488037a4856", "kind": "row", "dimension_keys": ["门店"], "observation_keys": ["门店"], "measure_keys": ["会员客流"]}, {"id": "entity.07935bfdc221", "kind": "entity", "dimension_keys": ["门店"], "observation_keys": ["门店"], "measure_keys": ["会员客流"]}], "omitted": 0, "scope": "Prepared artifact observations; business population completeness and additivity are unknown."}, "data_source": {"tool": "datarc", "context_id": "1", "context_name": "商超零售场景"}}, {"ok": true, "artifact_id": "art_08c0fc948fa905e9b743c577cf08b288", "_ref_artifact_id": "art_08c0fc948fa905e9b743c577cf08b288", "query_text": "2026-11-30至2026-12-06 各品牌 会员客流", "error_kind": null, "error_message": null, "sample_rows": [{"品牌": "欧珀莱", "会员客流": 141}, {"品牌": "玉兰油", "会员客流": 136}, {"品牌": "欧莱雅", "会员客流": 119}, {"品牌": "巴迪思", "会员客流": 100}, {"品牌": "三枪", "会员客流": 85}, {"品牌": "黄色小鸭", "会员客流": 83}, {"品牌": "美宝莲", "会员客流": 81}, {"品牌": "哥弟", "会员客流": 74}, {"品牌": "竹风", "会员客流": 71}, {"品牌": "铅笔俱乐部", "会员客流": 64}], "total_rows": 1050, "_preflight_warnings": [], "row_count": 1050, "rows_shown": 10, "_rows_truncated": true, "query_explain": {"models": ["门店品牌品类表"], "measures": ["会员客流"], "dimensions": ["品牌"], "date_filters": ["「日期」的「2026-11-30至2026-12-06」（2026-11-30 至 2026-12-06）"]}, "columns": ["品牌", "会员客流"], "_parse": {"tokens": [{"word": "2026-11-30至2026-12-06", "kind": "time_range"}, {"word": " ", "kind": "unknown"}, {"word": "各", "kind": "unknown"}, {"word": "品牌", "kind": "dimension", "field": "品牌"}, {"word": " ", "kind": "unknown"}, {"word": "会员客流", "kind": "measure", "field": "会员客流"}], "unknown_words": [], "half_match_values": []}, "_preflight_hint": "Only a preview of the returned rows is shown. `rows_shown` is the displayed count; `row_count` counts all returned rows, not source-wide completeness. Use the artifact to read the remaining returned rows when available.", "chart_catalog": {"version": 1, "content_digest": "8fffa7546037656da5fe3aa9db6bc732ff91250728cca2855f56703f5fde2ce9", "artifact_rows": 1050, "candidates": [{"id": "row.c9a7edc4b87c", "kind": "row", "dimension_keys": ["品牌"], "observation_keys": ["品牌"], "measure_keys": ["会员客流"]}, {"id": "entity.87c90516853c", "kind": "entity", "dimension_keys": ["品牌"], "observation_keys": ["品牌"], "measure_keys": ["会员客流"]}], "omitted": 0, "scope": "Prepared artifact observations; business population completeness and additivity are unknown."}, "data_source": {"tool": "datarc", "context_id": "1", "context_name": "商超零售场景"}}]}"""
)

_SOURCE = {"tool": "datarc", "context_id": "1", "context_name": "商超零售场景"}
_SCOPE = "Prepared artifact observations; business population completeness and additivity are unknown."


def _item(n: int, **extra: object) -> dict:
    item = {
        "ok": True,
        "artifact_id": f"art_{n}",
        "_ref_artifact_id": f"art_{n}",
        "query_text": f"q{n}",
        "error_kind": None,
        "error_message": None,
        "sample_rows": [{"门店": "A", "营业额": n}],
        "total_rows": 1,
        "_preflight_warnings": [],
        "row_count": 1,
        "rows_shown": 1,
        "chart_catalog": {"version": 1, "content_digest": "d" * 64, "artifact_rows": 1, "candidates": [], "omitted": 0, "scope": _SCOPE},
        "data_source": dict(_SOURCE),
    }
    item.update(extra)
    return item


def _size(value: object) -> int:
    return len(json.dumps(value, ensure_ascii=False))


@pytest.mark.unit
def test_recorded_batch_states_shared_fields_once_and_keeps_the_original() -> None:
    original = copy.deepcopy(_RECORDED_116_BATCH)
    view = project_tool_result("bi_query", _RECORDED_116_BATCH)

    assert original == _RECORDED_116_BATCH, "the projection must not change inv.result"
    assert view["data_source"] == _SOURCE
    assert view["batch_notes"] == [f"Results with `_rows_truncated: true`: {PREVIEW_NOTE}", f"Scope of every chart_catalog below: {_SCOPE}"]
    for item, raw in zip(view["results"], original["results"], strict=True):
        for gone in ("data_source", "artifact_id", "total_rows", "error_kind", "error_message", "_preflight_warnings", "_preflight_hint"):
            assert gone not in item, gone
        assert item["_ref_artifact_id"] == raw["artifact_id"]
        assert (item["row_count"], item["rows_shown"], item["_rows_truncated"]) == (raw["row_count"], raw["rows_shown"], True)
        assert item["chart_catalog"] == {key: raw["chart_catalog"][key] for key in ("artifact_rows", "candidates", "omitted")}
        assert item["sample_rows"] == raw["sample_rows"]
    before = _size(model_view._strip(model_view._executed_query_first(original), model_view._BACKEND_ONLY_KEYS["bi_query"]))
    assert (before - _size(view)) / before >= 0.2  # measured 25.5% on this recording


@pytest.mark.unit
def test_differing_workspaces_and_scopes_stay_with_their_items() -> None:
    other = {**_SOURCE, "context_id": "2", "context_name": "其他"}
    second = _item(2, data_source=other)
    second["chart_catalog"]["scope"] = "Another scope."
    view = project_tool_result("bi_query", {"ok": True, "results": [_item(1), second]})
    assert "data_source" not in view and "batch_notes" not in view
    assert [item["data_source"] for item in view["results"]] == [_SOURCE, other]
    assert [item["chart_catalog"]["scope"] for item in view["results"]] == [_SCOPE, "Another scope."]


@pytest.mark.unit
def test_preview_sentence_leaves_only_the_items_own_notes() -> None:
    own = "⚠ datarc 按请求里的条数限制截断了结果"
    joined = _item(1, _preflight_hint=f"{own}; {PREVIEW_NOTE}", _rows_truncated=True)
    split_by_trimmer = _item(2, _preflight_hint="\n".join([PREVIEW_NOTE.replace("; ", "\n"), "只给你看了 10 行"]), _rows_truncated=True)
    untouched = _item(3, _preflight_hint=own)
    view = project_tool_result("bi_query", {"ok": True, "results": [joined, split_by_trimmer, untouched]})
    assert view["batch_notes"][0] == f"Results with `_rows_truncated: true`: {PREVIEW_NOTE}"
    assert [item["_preflight_hint"] for item in view["results"]] == [own, "只给你看了 10 行", own]


@pytest.mark.unit
def test_failed_item_keeps_its_error_and_does_not_block_the_shared_workspace() -> None:
    failed = {
        "ok": False,
        "artifact_id": None,
        "_ref_artifact_id": None,
        "query_text": "q3",
        "error_kind": "datarc_error",
        "error_message": "查询失败",
        "sample_rows": [],
        "_preflight_warnings": [],
    }
    view = project_tool_result("bi_query", {"ok": True, "completion": "partial", "results": [_item(1), _item(2), failed]})
    assert view["data_source"] == _SOURCE and view["completion"] == "partial"
    assert view["results"][2] == {
        "ok": False,
        "artifact_id": None,
        "_ref_artifact_id": None,
        "query_text": "q3",
        "error_kind": "datarc_error",
        "error_message": "查询失败",
        "sample_rows": [],
    }


@pytest.mark.unit
def test_single_query_shape_drops_only_its_own_repeats() -> None:
    single = _item(1, _rows_truncated=False, total_rows=5, _preflight_hint=PREVIEW_NOTE)
    view = project_tool_result("bi_query", single)
    assert "batch_notes" not in view
    assert view["data_source"] == _SOURCE and view["_preflight_hint"] == PREVIEW_NOTE
    assert view["total_rows"] == 5, "total_rows differs from row_count, so it stays"
    assert "artifact_id" not in view and "_rows_truncated" not in view
    assert "content_digest" not in view["chart_catalog"] and view["chart_catalog"]["scope"] == _SCOPE


@pytest.mark.unit
def test_projection_switch_off_leaves_the_result_unchanged(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BOWHEAD_MODEL_VIEW_PROJECTION", "0")
    assert project_tool_result("bi_query", _RECORDED_116_BATCH) == _RECORDED_116_BATCH


@pytest.mark.unit
def test_preview_note_helpers_cover_both_forms() -> None:
    split_form = PREVIEW_NOTE.replace("; ", "\n")
    assert has_preview_note(f"x; {PREVIEW_NOTE}") and has_preview_note(f"x\n{split_form}") and not has_preview_note("x")
    assert without_preview_note(f"{PREVIEW_NOTE}; x") == "x"
    assert without_preview_note(f"x\n{split_form}\ny") == "x\ny"
    # The data-file rewrite shares the helper, so a trimmed hint loses its file pointer too.
    assert without_data_file_hint(f"x\n{split_form}", truncated=False, shown=1, full=1) == "x"
