"""Listings that show a model a Datarc result file name the workspace it was read from.

docs/sprints/datarc-source-labels-2026-11-30/tech-design.md §3.3. On 116 a helper whose own
queries failed loaded a sibling helper's files from another workspace, because the session's
data refs listed only the query text. A replay showed the `workspace` attribute alone stops it.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime

import pytest
from bowhead_core._ref_allowlist import RefAllowlist
from bowhead_core.agents.lead_orchestrator import render_pinned_datasets_block
from bowhead_core.result_lookup import _row


@dataclass
class _Art:
    id: str
    filename: str = "data.csv"
    source: str = "bi_fetch_rows"
    created_at: str = "2026-11-30T00:00:00+00:00"
    origin_query: str | None = "2026年10月 营业额 每月"
    size: int = 120
    datarc_workspace_id: str | None = None
    datarc_workspace_name: str | None = None
    kind: str = "tool_data"
    status: str = "ready"
    inject: str = "list"
    mime: str = "text/csv"
    version_no: int | None = None
    producer_kind: str | None = None


class _Canvas:
    async def list_section_ids_by_kind(self, _canvas_id, *, kind):
        return set()


class _Artifacts:
    def __init__(self, arts):
        self.arts = arts

    async def list_for_session(self, **_kwargs):
        return self.arts

    async def get(self, artifact_id, **_kwargs):
        return next((art for art in self.arts if art.id == artifact_id), None)


SESSION = [
    _Art("art_mall", datarc_workspace_id="1", datarc_workspace_name="商超零售场景"),
    _Art("art_shop", origin_query="2026年10月 支付金额", datarc_workspace_id="318"),
    _Art("art_quote", datarc_workspace_id="9", datarc_workspace_name='A"B <x>'),
    _Art("art_old"),
    _Art("art_upload", filename="budget.xlsx", source="upload", origin_query=None),
]


async def _refs() -> str:
    refs = RefAllowlist()
    await refs.refresh_from_stores(
        canvas_store=_Canvas(), artifact_store=_Artifacts(SESSION), session_id="s", user_id="u", canvas_id=None, tool_invocations=[]
    )
    return refs.to_prompt_xml()


def _line(xml: str, sid: int) -> str:
    return next(line for line in xml.splitlines() if f'<data kind="data" id="{sid}" ' in line)


@pytest.mark.asyncio
async def test_data_refs_name_the_workspace_right_after_the_id() -> None:
    xml = await _refs()
    assert _line(xml, 1).startswith('  <data kind="data" id="1" workspace="商超零售场景" origin="2026年10月 营业额 每月"')
    # Without a recorded name the ID stands in; the Tool's `workspace` argument accepts either.
    assert 'workspace="318"' in _line(xml, 2)


@pytest.mark.asyncio
async def test_a_workspace_name_cannot_break_the_listing() -> None:
    line = _line(await _refs(), 3)
    assert line.count('"') % 2 == 0 and line.count("<data ") == 1
    assert "workspace=\"A'B" in line


@pytest.mark.asyncio
async def test_files_without_a_recorded_workspace_render_as_before() -> None:
    xml = await _refs()
    assert "workspace=" not in _line(xml, 4)
    assert "workspace=" not in _line(xml, 5)


def test_lead_pinned_list_names_the_workspace() -> None:
    pinned = [
        {"artifact_id": "art_shop", "mime": "text/csv", "size": 9, "origin_query": "2026年10月 支付金额", "datarc_workspace": "电商销售场景"},
        # A snapshot retained from before the release has no key.
        {"artifact_id": "art_old", "mime": "text/csv", "size": 9, "origin_query": "2026年10月 营业额"},
    ]
    lines = render_pinned_datasets_block(pinned, 2).splitlines()
    assert "→ artifact_id=art_shop · origin=2026年10月 支付金额 · workspace=电商销售场景" in lines[3]
    assert lines[4].endswith("→ artifact_id=art_old · origin=2026年10月 营业额")


@pytest.mark.asyncio
async def test_the_pinned_snapshot_carries_the_workspace() -> None:
    from bowhead_core.turn_runner import build_pinned_snapshot

    snapshot = await build_pinned_snapshot(_Artifacts(SESSION), ["art_mall", "art_shop", "art_old"])
    assert [item["datarc_workspace"] for item in snapshot] == ["商超零售场景", "318", None]


def test_find_results_rows_name_the_workspace() -> None:
    now = datetime(2026, 12, 1, tzinfo=UTC)
    assert _row(SESSION[0], None, now)["workspace"] == "商超零售场景"
    assert "workspace" not in _row(SESSION[3], None, now)
