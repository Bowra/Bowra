"""datarc 限流（「查询过于频繁」）必须退避重试，而不是把这条查询丢掉.

2026-08-18 某私有化客户实测：一天 104 条 bi_query 子查询里 45 条失败（43.3%），**全部**
是同一句「查询过于频繁，请稍后再试」。规律：一次批量无论发 2/3/5/8/10 条，**永远只有 2
条成功**——该 datarc 实例并发上限就是 2，而我们默认 6 条并行发。此前无重试无退避，被拒的
查询直接丢掉，agent 拿不到数据还照常往下走，用户看到的就是「BI 老报 error」。

判据成对写：限流要重试并最终成功；**非**限流的 datarc 错误一次都不许重试（重试只是把同
一个错再撞一遍）。只测「重试了」不测「不该重试的没重试」，等于没测。
"""

from __future__ import annotations

import pytest
from bowhead_bi_bridge.types import CutResult, DownloadDataResult, MeasureMeta
from bowhead_core.tool_registry import ToolExecutionContext, build_default_registry

from bowhead_core import tool_registry as tr


class _StubDatarc:
    """按 query 计次的 datarc 替身——注错就注在真实缝 `download_data` 上。"""

    def __init__(self, behaviour) -> None:
        self._behaviour = behaviour
        self.calls: list[str] = []

    async def download_data(self, *_a, **kw):
        q = str(kw.get("text") or (_a[1] if len(_a) > 1 else ""))
        self.calls.append(q)
        return self._behaviour(q, self.calls.count(q))

    async def cut_question(self, *_a, **_kw):
        return CutResult()


class _StubDatarcWithMeasures(_StubDatarc):
    """Also serves the workspace schema the failure note reads."""

    def __init__(self, behaviour, measures: list[MeasureMeta]) -> None:
        super().__init__(behaviour)
        self._measures = measures

    async def list_measures(self, *_a, **_kw):
        return list(self._measures)

    async def list_dimensions(self, *_a, **_kw):
        return []


def _ctx(dc, turn_id: str) -> ToolExecutionContext:
    return ToolExecutionContext(
        workspace_id="1",
        member_uid="m",
        user_id="u",
        # The turn-level query cache reuses results by (turn_id, query); change turn_id between cases,
        # otherwise the next case reads the previous cache and never calls download_data.
        turn_id=turn_id,
        datarc=dc,
        active_datarc_project="1",
    )


@pytest.fixture(autouse=True)
def _fast_backoff(monkeypatch):
    """退避基数压到近 0，测试不真睡。"""
    monkeypatch.setenv("BOWHEAD_BI_THROTTLE_BACKOFF_S", "0.05")
    monkeypatch.setenv("BOWHEAD_BI_THROTTLE_RETRIES", "3")


_QUERIES = ["2026年各省份销售金额", "2026年各省份销售数量"]


async def _run(behaviour, turn_id: str):
    dc = _StubDatarc(behaviour)
    spec = build_default_registry().get("bi_query")
    out = await spec.handler({"queries": list(_QUERIES)}, _ctx(dc, turn_id))
    return out, dc.calls


# ─── Rate limiting: must retry until successful ──────────────────────────────


async def test_throttled_query_is_retried_until_it_succeeds(monkeypatch) -> None:
    def behaviour(q: str, nth: int):
        if nth <= 2:
            raise RuntimeError("查询过于频繁，请稍后再试")
        # Use the actual contract type instead of a handmade stand-in: bespoke fixtures cover only the happy path; missing fields
        # turn a successful-retry test into a failed-retry test.
        return DownloadDataResult(
            columns=["中文省份", "销售金额"],
            rows=[{"中文省份": "广东省", "销售金额": 1.0}],
            total_rows=1,
            query_text=q,
        )

    out, calls = await _run(behaviour, "t_case1")
    results = out["results"]
    assert [r["ok"] for r in results] == [True, True], [r.get("error_message") for r in results]
    # Each query is attempted 3 times (2 rate limits + 1 success).
    assert len(calls) == 6


async def test_gives_up_after_bounded_attempts_and_labels_rate_limited(monkeypatch) -> None:
    """一直被限流 → 不能无限重试；且 error_kind 要能与普通 datarc 错误区分。"""

    def behaviour(q: str, nth: int):
        raise RuntimeError("查询过于频繁，请稍后再试")

    out, calls = await _run(behaviour, "t_case2")
    results = out["results"]
    assert [r["ok"] for r in results] == [False, False]
    assert {r["error_kind"] for r in results} == {"datarc_rate_limited"}
    # retries=3 → at most 4 attempts per query
    assert len(calls) == 8


# ─── Negative control: never retry non-rate-limit errors ─────────────────────


async def test_non_throttle_datarc_error_is_not_retried(monkeypatch) -> None:
    """★ 没有这条，上面的「重试了」可能只是「什么错都重试」。"""

    def behaviour(q: str, nth: int):
        raise RuntimeError("维度不存在: 特殊采购")

    out, calls = await _run(behaviour, "t_case3")
    results = out["results"]
    assert [r["ok"] for r in results] == [False, False]
    assert {r["error_kind"] for r in results} == {"datarc_error"}
    assert len(calls) == 2  # One attempt per query
    # This stub serves no schema, so the measure read fails and the message is Datarc's alone.
    assert {r["error_message"] for r in results} == {"维度不存在: 特殊采购"}


_MEASURES = [
    MeasureMeta(id=1, names=["销售金额"], time_series=True),
    MeasureMeta(id=2, names=["有效门店数", "门店数"], time_series=False),
    MeasureMeta(id=3, names=["利润率"]),
]


async def _run_with_measures(behaviour, turn_id: str):
    dc = _StubDatarcWithMeasures(behaviour, _MEASURES)
    out = await build_default_registry().get("bi_query").handler({"queries": list(_QUERIES)}, _ctx(dc, turn_id))
    return out["results"]


async def test_failed_query_names_measures_without_a_time_series() -> None:
    """116: 有效门店数 with 同比 failed the whole query; the failure states which measures cannot take a period."""

    def behaviour(q: str, nth: int):
        raise RuntimeError("查询失败")

    results = await _run_with_measures(behaviour, "t_case_untimed")
    assert {r["error_kind"] for r in results} == {"datarc_error"}
    for r in results:
        assert r["error_message"].startswith("查询失败")
        assert "without a time series: 有效门店数." in r["error_message"]
        assert "销售金额" not in r["error_message"] and "利润率" not in r["error_message"]


@pytest.mark.parametrize("throttled", [False, True])
async def test_a_failed_single_query_names_measures_without_a_time_series(throttled: bool) -> None:
    """116 1.8.48: a single merged string failed with only Datarc's own text; one query raises through the executor."""
    from bowhead_bi_bridge import BIQueryFailedError

    message = "查询过于频繁，请稍后再试" if throttled else "用户问题无法搜索出有效结果"

    def behaviour(q: str, nth: int):
        raise BIQueryFailedError(message, errcode=3, errmsg=message, throttled=throttled)

    dc = _StubDatarcWithMeasures(behaviour, _MEASURES)
    with pytest.raises(BIQueryFailedError) as raised:
        await (
            build_default_registry()
            .get("bi_query")
            .handler({"queries": ["2026年11月 各品牌 有效门店数 营业额 同比"]}, _ctx(dc, f"t_case_untimed_single_{throttled}"))
        )
    # The error keeps its type and fields, so the executor classifies the failure as before.
    assert raised.value.errcode == 3 and str(raised.value).startswith(message)
    assert ("without a time series: 有效门店数." in str(raised.value)) is not throttled


async def test_throttled_failure_and_timed_workspaces_get_no_time_series_sentence() -> None:
    def throttled(q: str, nth: int):
        raise RuntimeError("查询过于频繁，请稍后再试")

    results = await _run_with_measures(throttled, "t_case_untimed_throttled")
    assert all("time series" not in r["error_message"] for r in results)

    def failing(q: str, nth: int):
        raise RuntimeError("查询失败")

    dc = _StubDatarcWithMeasures(failing, [MeasureMeta(id=1, names=["销售金额"], time_series=True)])
    out = await build_default_registry().get("bi_query").handler({"queries": list(_QUERIES)}, _ctx(dc, "t_case_all_timed"))
    assert all(r["error_message"] == "查询失败" for r in out["results"])


async def test_retries_can_be_disabled(monkeypatch) -> None:
    monkeypatch.setenv("BOWHEAD_BI_THROTTLE_RETRIES", "0")

    def behaviour(q: str, nth: int):
        raise RuntimeError("查询过于频繁，请稍后再试")

    out, calls = await _run(behaviour, "t_case4")
    assert len(calls) == 2
    assert {r["error_kind"] for r in out["results"]} == {"datarc_rate_limited"}


# ─── The criterion itself ───────────────────────────────────────────────────


def test_throttle_marker_matching() -> None:
    assert tr._is_datarc_throttled("查询过于频繁，请稍后再试")
    assert tr._is_datarc_throttled("Too Many Requests")
    assert not tr._is_datarc_throttled("维度不存在")
    assert not tr._is_datarc_throttled("")
