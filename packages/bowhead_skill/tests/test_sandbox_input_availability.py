"""A sandbox input naming a file the run cannot fetch is refused before the run.

116 (1.8.27, 2026-12-04): Lead copied an id from `find_results` with one character wrong. The runner's
fetch got a 404 and explained it as "the artifact exists; BOWHEAD_GATEWAY_URL lacks the base path", so
the answer told the user the file could not be opened.
"""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from bowhead_skill.sandbox_call_shape import INPUT_REFERENCE_RULE
from bowhead_skill.tools import _unavailable_inputs


class _Store:
    def __init__(self, owned: dict[str, str], *, boom: bool = False) -> None:
        self._owned = owned
        self._boom = boom
        self.calls: list[tuple[str, dict[str, Any]]] = []

    async def get(self, aid: str, **kw: Any) -> Any:
        self.calls.append((aid, kw))
        if self._boom:
            raise RuntimeError("store down")
        name = self._owned.get(aid)
        return SimpleNamespace(id=aid, filename=name) if name else None


def _ctx(store: _Store, *, minted: bool = True) -> SimpleNamespace:
    ctx = SimpleNamespace(artifact_store=store, user_id="u", session_id="s1", workspace_id="w1")
    if minted:
        ctx._mint_artifact_token = lambda: "token"
    return ctx


@pytest.mark.anyio
async def test_an_id_the_caller_cannot_fetch_is_named_with_its_input() -> None:
    store = _Store({"art_5bd45dfc3d40": "monthly_revenue.csv"})
    data = {"inputs": {"ok": {"artifact_id": "art_5bd45dfc3d40"}, "typo": {"artifact_id": "art_5bd45dfd3d40"}}}
    assert await _unavailable_inputs(data, _ctx(store)) == [
        {"input": "typo", "artifact_id": "art_5bd45dfd3d40", "reason": "not_found_or_not_readable"}
    ]
    # The same owner rule as the runner's fetch: the caller's own, never an owner-less file.
    assert all(kw == {"check_created_by": "u", "reject_null_owner": True} for _aid, kw in store.calls)


@pytest.mark.anyio
async def test_a_failed_lookup_or_an_unscoped_run_does_not_block() -> None:
    data = {"inputs": {"rows": {"artifact_id": "art_missing"}}}
    assert await _unavailable_inputs(data, _ctx(_Store({}, boom=True))) == []
    # Without a minted token the runner does not fetch as the caller.
    assert await _unavailable_inputs(data, _ctx(_Store({}), minted=False)) == []


@pytest.mark.anyio
async def test_python_exec_refuses_the_call_before_the_sandbox_runs(tmp_path: Path) -> None:
    from test_sandbox_workdir_contract import _FakeResult, _FixedRuntime, _flat_tool, _mk_skill

    from bowhead_skill import SkillCatalog

    _mk_skill(tmp_path, "python_sandbox", script="runner.py")
    catalog = SkillCatalog(roots=[tmp_path])
    catalog.refresh()
    runtime = _FixedRuntime(_FakeResult(result_json={"outputs": []}))
    out = await _flat_tool(catalog, runtime).handler(
        {"code": "print(1)", "intent": "read", "inputs": {"rows": {"artifact_id": "art_5bd45dfd3d40"}}},
        _ctx(_Store({})),
    )
    assert out["error_kind"] == "invalid_args"
    assert out["error"].startswith("inputs.rows: no file with id 'art_5bd45dfd3d40' is available to this run. ")
    # The refusal states the reference rule and where usable ids come from, so the next call can name a file.
    assert INPUT_REFERENCE_RULE in out["error"] and "_ref_artifact_id" in out["error"]
    assert out["unavailable_inputs"] == [{"input": "rows", "artifact_id": "art_5bd45dfd3d40", "reason": "not_found_or_not_readable"}]
    assert runtime.calls == []


async def _flat_call(tmp_path: Path, inputs: dict[str, Any], store: _Store) -> tuple[dict[str, Any], Any]:
    from test_sandbox_workdir_contract import _FakeResult, _FixedRuntime, _flat_tool, _mk_skill

    from bowhead_skill import SkillCatalog

    _mk_skill(tmp_path, "python_sandbox", script="runner.py")
    catalog = SkillCatalog(roots=[tmp_path])
    catalog.refresh()
    runtime = _FixedRuntime(_FakeResult(result_json={"outputs": []}))
    out = await _flat_tool(catalog, runtime).handler({"code": "print(1)", "intent": "read", "inputs": inputs}, _ctx(store))
    return out, runtime


@pytest.mark.anyio
async def test_a_knowledge_base_file_id_is_refused_with_its_reason(tmp_path: Path) -> None:
    out, runtime = await _flat_call(tmp_path, {"kb": {"artifact_id": "kbf_0123456789ab"}}, _Store({}))
    assert out["unavailable_inputs"][0]["reason"] == "knowledge_base_file"
    assert "inputs.kb: 'kbf_0123456789ab' is a knowledge-base file id" in out["error"]
    assert runtime.calls == []


@pytest.mark.anyio
async def test_an_art_number_read_as_a_list_entry_is_reported_and_not_passed_on(tmp_path: Path) -> None:
    """The normalizer read `art_17` as entry 17 and marked it; the result says so and the runner never sees the marker."""
    store = _Store({"art_5bd45dfc3d40": "monthly_revenue.csv"})
    out, runtime = await _flat_call(tmp_path, {"rows": {"artifact_id": "art_5bd45dfc3d40", "_read_as": "art_17"}}, store)
    assert out["inputs_read_as_list_entries"] == [
        {"input": "rows", "written": "art_17", "read_as_entry": "17", "artifact_id": "art_5bd45dfc3d40", "filename": "monthly_revenue.csv"}
    ]
    assert "_read_as" not in runtime.calls[0]["inputs"]["rows"]
