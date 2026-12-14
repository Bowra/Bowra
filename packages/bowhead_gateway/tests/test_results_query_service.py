from __future__ import annotations

import base64
from pathlib import Path

import aiosqlite
import pytest
from bowhead_core.artifact_store import ArtifactStore, LocalBackend
from bowhead_core.results_report_relations import project_report_relations
from bowhead_core.turn_log_store import TurnLogStore
from bowhead_gateway.results_contracts import ResultsFiltersV1, ResultsQueryRequestV1
from bowhead_gateway.results_cursor import ResultsCursorCodec
from bowhead_gateway.results_query_service import (
    ResultsQueryError,
    query_owner_results,
    query_report_results,
)
from cryptography.fernet import Fernet

from bowhead_core import CanvasStore, SessionStore


@pytest.mark.asyncio
async def test_presenting_an_old_file_requires_snapshot_refresh_without_new_bytes(tmp_path):
    sessions, canvases, artifacts, session, _, _ = await _stores(tmp_path)
    await sessions.ensure_session(session_id="session_previous", workspace_id=session.workspace_id, user_id=session.user_id)
    original = await artifacts.put_bytes(
        content=b"original",
        filename="retained.tex",
        mime="text/plain",
        source="python_sandbox",
        created_by=session.user_id,
        session_id="session_previous",
        kind="deliverable",
    )
    async with aiosqlite.connect(artifacts.db_path) as db:
        await db.execute("UPDATE artifacts SET created_at='2020-01-01' WHERE id=?", (original.id,))
        await db.execute(
            "INSERT INTO turns(id,session_id,seq,user_text,started_at) VALUES('turn_reuse',?,1,'Reuse the file','2026-10-28')", (session.id,)
        )
        await db.commit()
    kwargs = {
        "session": session,
        "team_id": "team_results",
        "scale_nav": True,
        "session_store": sessions,
        "canvas_store": canvases,
        "artifact_store": artifacts,
        "cursor_codec": _codec(),
    }
    first = await query_owner_results(**kwargs, request_body=ResultsQueryRequestV1(surface="explorer"))
    metadata = {
        "artifact_presentation": {"contract": "artifact-presentation.v1", "origin": "explicit_tool", "items": [{"artifact_id": original.id}]},
        "artifact_presentation_receipt": {
            "call_key": "b" * 64,
            "turn_id": "turn_reuse",
            "session_id": session.id,
            "user_id": session.user_id,
            "workspace_id": session.workspace_id,
        },
    }
    await TurnLogStore(artifacts.db_path).record(turn_id="turn_reuse", event_type="tool_result", payload={"result_meta": metadata})
    changes = await query_owner_results(**kwargs, request_body=ResultsQueryRequestV1(surface="changes", snapshot_token=first.snapshot_token))
    assert changes.new_results.projection_changed is True
    assert changes.new_results.count == 0
    with pytest.raises(ResultsQueryError, match="results_snapshot_stale"):
        await query_owner_results(**kwargs, request_body=ResultsQueryRequestV1(surface="explorer", snapshot_token=first.snapshot_token))
    refreshed = await query_owner_results(**kwargs, request_body=ResultsQueryRequestV1(surface="explorer"))
    assert [item.key for item in refreshed.items].count(f"artifact:{original.id}") == 1
    metadata["artifact_presentation"]["contract"] = "artifact-presentation.v99"
    metadata["artifact_presentation_receipt"]["call_key"] = "c" * 64
    await TurnLogStore(artifacts.db_path).record(turn_id="turn_reuse", event_type="tool_result", payload={"result_meta": metadata})
    with pytest.raises(ResultsQueryError, match="results_artifact_contract_unsupported"):
        await query_owner_results(**kwargs, request_body=ResultsQueryRequestV1(surface="explorer"))


@pytest.mark.asyncio
async def test_presented_files_are_looked_up_by_id(tmp_path: Path) -> None:
    """Deployments have no table statistics, so the plan follows the schema: each receipt item must fetch its
    file by id, not walk every file of the Space (about 1 s per Results query on 116)."""
    _, _, artifacts, session, _, _ = await _stores(tmp_path)
    async with aiosqlite.connect(artifacts.db_path) as db:
        cursor = await db.execute(
            "EXPLAIN QUERY PLAN " + ArtifactStore._results_membership_cte() + "SELECT * FROM session_artifact_ids", [session.id] * 5 + [0]
        )
        plan = [row[-1] for row in await cursor.fetchall()]
    assert [step for step in plan if step.startswith(("SEARCH presented", "SCAN presented"))] == [
        "SEARCH presented USING INDEX sqlite_autoindex_artifacts_1 (id=?)"
    ]


async def _stores(tmp_path: Path):  # type: ignore[no-untyped-def]
    db_path = str(tmp_path / "bowhead.db")
    session_store = SessionStore(db_path)
    canvas_store = CanvasStore(db_path)
    artifact_store = ArtifactStore(
        db_path=db_path,
        backend=LocalBackend(root_dir=tmp_path / "files"),
    )
    await session_store.initialize()
    await TurnLogStore(db_path=db_path).initialize()
    await canvas_store.initialize()
    await artifact_store.initialize()
    session = await session_store.ensure_session(
        session_id="session_results",
        workspace_id="workspace_results",
        user_id="user_results",
    )
    canvas = await canvas_store.ensure_canvas(
        session_id=session.id,
        workspace_id=session.workspace_id,
        user_id=session.user_id,
        title="季度经营报告",
    )
    await canvas_store.append_section(
        canvas_id=canvas.id,
        kind="h1",
        payload={"text": "季度经营报告"},
    )
    await canvas_store.append_section(
        canvas_id=canvas.id,
        kind="code_block",
        payload={"lang": "python", "code": "print('ok')"},
    )
    await artifact_store.put_bytes(
        content=b"deck",
        filename="交付报告.pptx",
        mime="application/vnd.openxmlformats-officedocument.presentationml.presentation",
        source="generated",
        created_by=session.user_id,
        session_id=session.id,
        kind="deliverable",
    )
    data = await artifact_store.put_bytes(
        content=b"a,b\n1,2\n",
        filename="季度数据.csv",
        mime="text/csv",
        source="bi_fetch_rows",
        created_by=session.user_id,
        session_id=session.id,
        kind="tool_data",
    )
    upload = await artifact_store.put_bytes(
        content=b"input",
        filename="输入材料.txt",
        mime="text/plain",
        source="upload",
        created_by=session.user_id,
        session_id=session.id,
        kind="user_upload",
    )
    return session_store, canvas_store, artifact_store, session, data, upload


def _codec() -> ResultsCursorCodec:
    return ResultsCursorCodec(base64.urlsafe_b64decode(Fernet.generate_key()))


async def _query(tmp_path: Path, body: ResultsQueryRequestV1):  # type: ignore[no-untyped-def]
    session_store, canvas_store, artifact_store, session, data, upload = await _stores(tmp_path)
    response = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=body,
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=_codec(),
    )
    return response, (session_store, canvas_store, artifact_store, session, data, upload)


@pytest.mark.unit
@pytest.mark.asyncio
async def test_owner_query_is_complete_and_uses_unified_cursor(tmp_path: Path) -> None:
    session_store, canvas_store, artifact_store, session, _, _ = await _stores(tmp_path)
    codec = _codec()
    first = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(surface="explorer", page_size=2),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=codec,
    )
    second = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(
            surface="explorer",
            page_size=2,
            snapshot_token=first.snapshot_token,
            cursor=first.next_cursor,
        ),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=codec,
    )
    assert second.previous_cursor is not None
    previous = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(
            surface="explorer",
            page_size=2,
            snapshot_token=first.snapshot_token,
            cursor=second.previous_cursor,
        ),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=codec,
    )

    assert first.authorized_total == 5
    assert first.matched_total == 5
    assert first.group_counts.model_dump() == {
        "deliverables": 2,
        "evidence": 3,
        "data": 1,
        "code": 1,
        "input": 1,
    }
    assert [item.object_type for item in first.items] == ["report", "artifact"]
    assert [item.position for item in first.items] == [1, 2]
    assert first.next_cursor is not None
    assert [item.position for item in second.items] == [3, 4]
    assert [item.key for item in previous.items] == [item.key for item in first.items]
    assert len({item.key for item in [*first.items, *second.items]}) == 4


@pytest.mark.unit
@pytest.mark.asyncio
async def test_owner_query_does_not_invent_report_from_code_only_canvas(tmp_path: Path) -> None:
    session_store, canvas_store, artifact_store, session, _, _ = await _stores(tmp_path)
    async with aiosqlite.connect(session_store.db_path) as db:
        await db.execute(
            "UPDATE canvas_sections SET hidden_for_chat_mode=1 WHERE kind='h1'",
        )
        await db.commit()
    response = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(surface="explorer"),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=_codec(),
    )

    assert "report" not in {item.object_type for item in response.items}
    assert "code" in {item.object_type for item in response.items}
    assert response.authorized_total == 4


@pytest.mark.unit
@pytest.mark.asyncio
async def test_owner_query_keeps_report_for_data_table_only_canvas(
    tmp_path: Path,
) -> None:
    session_store, canvas_store, artifact_store, session, data, _ = await _stores(tmp_path)
    async with aiosqlite.connect(session_store.db_path) as db:
        await db.execute(
            "UPDATE canvas_sections SET hidden_for_chat_mode=1",
        )
        await db.commit()
    canvas = await canvas_store.get_canvas_by_session(session.id)
    assert canvas is not None
    await canvas_store.append_section(
        canvas_id=canvas.id,
        kind="data_table",
        payload={"meta": {"artifact_id": data.id}},
    )

    response = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(surface="explorer"),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=_codec(),
    )

    assert response.items[0].object_type == "report"
    assert response.authorized_total == 4
    assert response.items[0].title == "季度经营报告" and response.items[0].title_is_default is False

    # English run audit: a report with neither heading nor title was named 「报告」 for every reader; the page words
    # the flag instead.
    await canvas_store.set_title(canvas.id, "")
    untitled = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(surface="explorer"),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=_codec(),
    )
    assert untitled.items[0].title == "Report" and untitled.items[0].title_is_default is True


@pytest.mark.unit
@pytest.mark.asyncio
async def test_owner_query_search_filters_and_locates_deep_item(tmp_path: Path) -> None:
    session_store, canvas_store, artifact_store, session, _, upload = await _stores(tmp_path)
    codec = _codec()
    search = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(
            surface="explorer",
            query="数据",
            filters=ResultsFiltersV1(primary="evidence", secondary="data"),
        ),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=codec,
    )
    located = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(
            surface="locate",
            anchor_key=f"artifact:{upload.id}",
            page_size=3,
        ),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=codec,
    )

    assert [item.title for item in search.items] == ["季度数据.csv"]
    assert search.group_counts.model_dump() == {
        "deliverables": 0,
        "evidence": 1,
        "data": 1,
        "code": 0,
        "input": 0,
    }
    assert f"artifact:{upload.id}" in {item.key for item in located.items}
    assert located.page_start > 0


@pytest.mark.unit
@pytest.mark.asyncio
async def test_owner_locate_from_any_file_version_echoes_its_file_entry(tmp_path: Path) -> None:
    """A revised file's chat cards each name one version; a locate from any of them
    resolves to the file's entry, which shows the latest version, and echoes its key."""
    from importlib import import_module

    session_store, canvas_store, artifact_store, session, _, _ = await _stores(tmp_path)
    contract = import_module("bowhead_core.migrations.versions.0228_artifact_versions")
    async with aiosqlite.connect(artifact_store.db_path) as db:
        for column, declaration in contract.COLUMNS:
            await db.execute(f"ALTER TABLE artifacts ADD COLUMN {column} {declaration}")
        for statement in (contract.LINEAGE_INDEX, contract.VERSION_OF_UNIQUE, contract.VERSION_IMMUTABLE):
            await db.execute(statement)
        # Owned by migration 0046 outside this fixture's stores.
        await db.execute("CREATE TABLE IF NOT EXISTS artifact_purge_claims (artifact_id TEXT PRIMARY KEY)")
        await db.execute(
            "INSERT INTO turns(id,session_id,seq,user_text,started_at) VALUES('turn_report',?,1,'Make the HTML report','2026-11-13')",
            (session.id,),
        )
        await db.commit()
    artifact_store._version_cols_present = None
    versions = []
    for body in (b"<html>v1</html>", b"<html>v2</html>", b"<html>v3</html>"):
        versions.append(
            await artifact_store.put_bytes(
                content=body,
                filename="经营分析报告.html",
                mime="text/html",
                source="python_sandbox",
                created_by=session.user_id,
                created_by_turn="turn_report",
                session_id=session.id,
                workspace_id=session.workspace_id,
                kind="deliverable",
                version_of_target=versions[-1].id if versions else None,
            )
        )
    file_key = f"artifact:{versions[0].id}"
    kwargs = {
        "session": session,
        "team_id": "team_results",
        "scale_nav": True,
        "session_store": session_store,
        "canvas_store": canvas_store,
        "artifact_store": artifact_store,
        "cursor_codec": _codec(),
    }

    for version in versions:
        version_key = f"artifact:{version.id}"
        located = await query_owner_results(
            **kwargs,
            request_body=ResultsQueryRequestV1(surface="locate", anchor_key=version_key, current_key=version_key),
        )
        entry = next(item for item in located.items if item.key == file_key)
        assert entry.route.artifact_id == versions[-1].id
        assert entry.lineage is not None and (entry.lineage.number, entry.lineage.count) == (3, 3)
        assert located.resolved_current_key == file_key

    unrequested = await query_owner_results(
        **kwargs,
        request_body=ResultsQueryRequestV1(surface="locate", anchor_key=f"artifact:{versions[1].id}"),
    )
    assert unrequested.resolved_current_key is None, "Only a requested current key is resolved"


@pytest.mark.unit
@pytest.mark.asyncio
async def test_owner_query_supports_report_relation_filter_and_rejects_stale_projection(
    tmp_path: Path,
) -> None:
    session_store, canvas_store, artifact_store, session, _, _ = await _stores(tmp_path)
    codec = _codec()
    report_lens = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(
            surface="explorer",
            filters=ResultsFiltersV1(lens="current_report"),
        ),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=codec,
    )
    first = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(surface="explorer"),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=codec,
    )
    canvas = await canvas_store.get_canvas_by_session(session.id)
    assert canvas is not None
    await canvas_store.append_section(
        canvas_id=canvas.id,
        kind="markdown",
        payload={"text": "new relation revision"},
    )
    with pytest.raises(ResultsQueryError) as stale_error:
        await query_owner_results(
            session=session,
            team_id="team_results",
            request_body=ResultsQueryRequestV1(
                surface="explorer",
                snapshot_token=first.snapshot_token,
            ),
            scale_nav=True,
            session_store=session_store,
            canvas_store=canvas_store,
            artifact_store=artifact_store,
            cursor_codec=codec,
        )

    assert report_lens.items == []
    assert report_lens.group_counts.model_dump() == {
        "deliverables": 0,
        "evidence": 0,
        "data": 0,
        "code": 0,
        "input": 0,
    }
    assert report_lens.projection_status.report_relations == "ready"
    assert stale_error.value.code == "results_snapshot_stale"


@pytest.mark.unit
@pytest.mark.asyncio
async def test_owner_changes_reuses_snapshot_binding_and_counts_only_new_artifacts(tmp_path: Path) -> None:
    session_store, canvas_store, artifact_store, session, _, _ = await _stores(tmp_path)
    codec = _codec()
    first = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(surface="explorer"),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=codec,
    )
    await artifact_store.put_bytes(
        content=b"new",
        filename="new.csv",
        mime="text/csv",
        source="bi_fetch_rows",
        created_by=session.user_id,
        session_id=session.id,
        kind="tool_data",
    )
    changes = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(
            surface="changes",
            snapshot_token=first.snapshot_token,
        ),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=codec,
    )

    assert changes.items == []
    assert changes.new_results.count == 1
    assert changes.new_results.projection_changed is False


@pytest.mark.unit
@pytest.mark.asyncio
async def test_snapshot_allows_deletion_but_stales_on_restore_of_preexisting_trash(
    tmp_path: Path,
) -> None:
    session_store, canvas_store, artifact_store, session, data, upload = await _stores(tmp_path)
    codec = _codec()
    assert await artifact_store.soft_delete(data.id, user_id=session.user_id)
    first = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(surface="explorer"),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=codec,
    )
    assert await artifact_store.soft_delete(upload.id, user_id=session.user_id)
    after_delete = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(
            surface="explorer",
            snapshot_token=first.snapshot_token,
        ),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=codec,
    )

    assert after_delete.authorized_total == first.authorized_total - 1
    assert await artifact_store.restore(data.id, user_id=session.user_id)
    with pytest.raises(ResultsQueryError) as stale_error:
        await query_owner_results(
            session=session,
            team_id="team_results",
            request_body=ResultsQueryRequestV1(
                surface="explorer",
                snapshot_token=first.snapshot_token,
            ),
            scale_nav=True,
            session_store=session_store,
            canvas_store=canvas_store,
            artifact_store=artifact_store,
            cursor_codec=codec,
        )

    assert stale_error.value.code == "results_snapshot_stale"


@pytest.mark.unit
@pytest.mark.asyncio
async def test_owner_quick_reauthorizes_current_and_recent_keys(tmp_path: Path) -> None:
    session_store, canvas_store, artifact_store, session, data, upload = await _stores(tmp_path)
    response = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(
            surface="quick",
            current_key=f"artifact:{upload.id}",
            recent_keys=[f"artifact:{data.id}", "artifact:not_authorized"],
        ),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=_codec(),
    )

    assert [item.object_type for item in response.items[:3]] == [
        "report",
        "artifact",
        "artifact",
    ]
    assert response.items[1].key == f"artifact:{upload.id}"
    assert response.items[2].key == f"artifact:{data.id}"
    assert "artifact:not_authorized" not in {item.key for item in response.items}
    assert response.next_cursor is None


@pytest.mark.unit
@pytest.mark.asyncio
async def test_owner_quick_fetches_deep_direct_relation_and_search_tiebreaker(
    tmp_path: Path,
) -> None:
    (
        session_store,
        canvas_store,
        artifact_store,
        session,
        report_data,
        _,
    ) = await _stores(tmp_path)
    canvas = await canvas_store.get_canvas_by_session(session.id)
    assert canvas is not None
    await canvas_store.append_section(
        canvas_id=canvas.id,
        kind="chart",
        payload={"spec": {"data_artifact_id": report_data.id}},
    )
    for index in range(16):
        await artifact_store.put_bytes(
            content=b"deliverable",
            filename=f"delivery-{index:02}.pdf",
            mime="application/pdf",
            source="generated",
            created_by=session.user_id,
            session_id=session.id,
            kind="deliverable",
        )
    ordinary_data = []
    for index in range(16):
        ordinary_data.append(
            await artifact_store.put_bytes(
                content=b"data",
                filename=f"ordinary-{index:02}.csv",
                mime="text/csv",
                source="bi_fetch_rows",
                created_by=session.user_id,
                session_id=session.id,
                kind="tool_data",
            ),
        )

    quick = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(surface="quick"),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=_codec(),
    )
    searched = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(
            surface="quick",
            query="数据",
            current_key=f"artifact:{ordinary_data[0].id}",
        ),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=_codec(),
    )
    relation_search = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(
            surface="explorer",
            query="图表数据",
        ),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=_codec(),
    )

    assert quick.items[0].object_type == "report"
    assert quick.items[1].key == f"artifact:{report_data.id}"
    assert quick.items[1].relation_roles == ["report_chart_data"]
    assert searched.items[0].key == f"artifact:{report_data.id}"
    assert searched.items[1].key == f"artifact:{ordinary_data[0].id}"
    assert [item.key for item in relation_search.items] == [
        f"artifact:{report_data.id}",
    ]
    assert quick.page_start == searched.page_start == 0


@pytest.mark.unit
@pytest.mark.asyncio
async def test_owner_read_only_projection_removes_write_capabilities(tmp_path: Path) -> None:
    session_store, canvas_store, artifact_store, session, _, _ = await _stores(tmp_path)
    response = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(surface="explorer"),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=_codec(),
        writable=False,
    )

    report = next(item for item in response.items if item.object_type == "report")
    artifacts = [item for item in response.items if item.object_type == "artifact"]
    code = next(item for item in response.items if item.object_type == "code")
    assert "read_report" in report.capabilities
    assert "edit_report" not in report.capabilities
    assert "export_report" not in report.capabilities
    assert all("reference_in_chat" not in item.capabilities for item in artifacts)
    assert "reference_in_chat" not in code.capabilities


@pytest.mark.unit
@pytest.mark.asyncio
async def test_owner_quick_and_locate_never_resolve_pending_artifact(tmp_path: Path) -> None:
    session_store, canvas_store, artifact_store, session, data, _ = await _stores(
        tmp_path,
    )
    async with aiosqlite.connect(session_store.db_path) as db:
        await db.execute(
            "UPDATE artifacts SET status='pending_upload' WHERE id=?",
            (data.id,),
        )
        await db.commit()

    quick = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(
            surface="quick",
            current_key=f"artifact:{data.id}",
        ),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=_codec(),
    )
    with pytest.raises(ResultsQueryError) as locate_error:
        await query_owner_results(
            session=session,
            team_id="team_results",
            request_body=ResultsQueryRequestV1(
                surface="locate",
                anchor_key=f"artifact:{data.id}",
            ),
            scale_nav=True,
            session_store=session_store,
            canvas_store=canvas_store,
            artifact_store=artifact_store,
            cursor_codec=_codec(),
        )

    assert f"artifact:{data.id}" not in {item.key for item in quick.items}
    assert locate_error.value.code == "results_anchor_not_in_view"


@pytest.mark.unit
@pytest.mark.asyncio
async def test_code_running_uses_latest_code_event_of_active_turn(tmp_path: Path) -> None:
    session_store, canvas_store, artifact_store, session, _, _ = await _stores(tmp_path)
    turn_log_store = TurnLogStore(db_path=session_store.db_path)
    turn = await session_store.record_turn(
        turn_id="turn_running_code",
        session_id=session.id,
        user_text="run code",
    )
    await turn_log_store.record(
        turn_id=turn.id,
        event_type="tool_call",
        payload={"tool_name": "python_sandbox", "call_id": "call_1"},
    )
    running = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(surface="explorer"),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=_codec(),
    )
    assert next(item for item in running.items if item.object_type == "code").status == "running"

    await turn_log_store.record(
        turn_id=turn.id,
        event_type="tool_result",
        payload={"tool_name": "python_sandbox", "call_id": "call_1", "ok": True},
    )
    settled = await query_owner_results(
        session=session,
        team_id="team_results",
        request_body=ResultsQueryRequestV1(surface="explorer"),
        scale_nav=True,
        session_store=session_store,
        canvas_store=canvas_store,
        artifact_store=artifact_store,
        cursor_codec=_codec(),
    )
    assert next(item for item in settled.items if item.object_type == "code").status == "ready"


@pytest.mark.unit
@pytest.mark.asyncio
async def test_report_query_is_closure_first_and_projects_direct_roles(
    tmp_path: Path,
) -> None:
    session_store, canvas_store, artifact_store, session, data, upload = await _stores(
        tmp_path,
    )
    canvas = await canvas_store.get_canvas_by_session(session.id)
    assert canvas is not None
    await canvas_store.append_section(
        canvas_id=canvas.id,
        kind="chart",
        payload={"spec": {"data_artifact_id": data.id}},
    )
    state = await canvas_store.read_canvas_projection_state(canvas.id)
    assert state is not None
    canvas, sections = state
    relations = project_report_relations(sections)
    codec = _codec()

    response = await query_report_results(
        canvas=canvas,
        canvas_store=canvas_store,
        sections=sections,
        relations=relations,
        viewer_id="shared_viewer",
        team_id="team_results",
        request_body=ResultsQueryRequestV1(surface="explorer"),
        scale_nav=True,
        artifact_store=artifact_store,
        cursor_codec=codec,
    )
    report_lens = await query_report_results(
        canvas=canvas,
        canvas_store=canvas_store,
        sections=sections,
        relations=relations,
        viewer_id="shared_viewer",
        team_id="team_results",
        request_body=ResultsQueryRequestV1(
            surface="explorer",
            filters=ResultsFiltersV1(lens="current_report"),
        ),
        scale_nav=True,
        artifact_store=artifact_store,
        cursor_codec=codec,
    )
    outside_search = await query_report_results(
        canvas=canvas,
        canvas_store=canvas_store,
        sections=sections,
        relations=relations,
        viewer_id="shared_viewer",
        team_id="team_results",
        request_body=ResultsQueryRequestV1(
            surface="explorer",
            query=upload.filename,
        ),
        scale_nav=True,
        artifact_store=artifact_store,
        cursor_codec=codec,
    )
    relation_search = await query_report_results(
        canvas=canvas,
        canvas_store=canvas_store,
        sections=sections,
        relations=relations,
        viewer_id="shared_viewer",
        team_id="team_results",
        request_body=ResultsQueryRequestV1(
            surface="explorer",
            query="图表数据",
        ),
        scale_nav=True,
        artifact_store=artifact_store,
        cursor_codec=codec,
    )

    assert response.authorized_total == 2
    assert {item.object_type for item in response.items} == {"report", "artifact"}
    artifact = next(item for item in response.items if item.object_type == "artifact")
    assert artifact.key == f"artifact:{data.id}"
    assert artifact.relation_roles == ["report_chart_data"]
    assert artifact.artifact_metadata is not None
    assert artifact.artifact_metadata.mime == data.mime
    assert artifact.artifact_metadata.size == data.size
    assert artifact.artifact_metadata.origin == "query"
    assert {
        "derived_from",
        "manifest_artifact_id",
        "created_by_turn",
        "path",
    }.isdisjoint(artifact.artifact_metadata.model_dump())
    assert "reference_in_chat" not in artifact.capabilities
    assert "manage_in_files" not in artifact.capabilities
    assert [item.key for item in report_lens.items] == [f"artifact:{data.id}"]
    assert outside_search.items == []
    assert outside_search.matched_total == 0
    assert [item.key for item in relation_search.items] == [
        f"artifact:{data.id}",
    ]


@pytest.mark.unit
@pytest.mark.asyncio
async def test_owner_query_lists_only_the_files_one_turn_saved(tmp_path: Path) -> None:
    """Chat running state R2.3: the work-file line opens Results filtered to its Turn. The report and code are not a
    Turn's files, other Turns' files stay out, and a file revised in that Turn shows its version from that Turn
    (this fixture's layout stores the new version as its own file; the store applies the filter per version)."""
    session_store, canvas_store, artifact_store, session, _, _ = await _stores(tmp_path)
    page_v1 = await artifact_store.put_bytes(
        content=b"<p>v1</p>",
        filename="门店看板.html",
        mime="text/html",
        source="generated",
        created_by=session.user_id,
        session_id=session.id,
        kind="deliverable",
        created_by_turn="turn_earlier",
    )
    page_v2 = await artifact_store.put_bytes(
        content=b"<p>v2</p>",
        filename="门店看板.html",
        mime="text/html",
        source="generated",
        created_by=session.user_id,
        session_id=session.id,
        kind="deliverable",
        created_by_turn="turn_now",
        version_of_target=page_v1.id,
    )
    work = await artifact_store.put_bytes(
        content=b"a,b\n",
        filename="门店明细.csv",
        mime="text/csv",
        source="sandbox",
        created_by=session.user_id,
        session_id=session.id,
        kind="sandbox_output",
        created_by_turn="turn_now",
    )
    kwargs = {
        "session": session,
        "team_id": "team_results",
        "scale_nav": True,
        "session_store": session_store,
        "canvas_store": canvas_store,
        "artifact_store": artifact_store,
        "cursor_codec": _codec(),
    }
    filtered = await query_owner_results(
        **kwargs,
        request_body=ResultsQueryRequestV1(surface="explorer", filters=ResultsFiltersV1(turn_id="turn_now")),
    )
    assert {item.route.artifact_id for item in filtered.items} == {page_v2.id, work.id}
    assert page_v1.id not in {item.route.artifact_id for item in filtered.items}
    assert all(item.object_type == "artifact" for item in filtered.items)
    assert filtered.matched_total == 2
    everything = await query_owner_results(**kwargs, request_body=ResultsQueryRequestV1(surface="explorer"))
    assert {"report", "artifact"} <= {item.object_type for item in everything.items}
    assert len(everything.items) > len(filtered.items)


@pytest.mark.unit
def test_a_request_without_a_turn_filter_keeps_its_cursor_binding() -> None:
    from bowhead_core.results_read_model import results_query_filter_hash

    filters = ResultsFiltersV1()
    before = {"lens": "all", "primary": "all", "secondary": "all", "technical_only": False}
    assert results_query_filter_hash(query="", filters=filters.model_dump(mode="json", exclude_none=True)) == results_query_filter_hash(
        query="", filters=before
    )


@pytest.mark.unit
@pytest.mark.asyncio
async def test_identically_named_files_carry_a_stable_duplicate_ordinal_per_group(tmp_path: Path) -> None:
    """Results critique C1c: three "deck_spec.json · JSON · 6 KB" rows could not be told apart."""
    session_store, canvas_store, artifact_store, session, data, _ = await _stores(tmp_path)
    copies = [
        await artifact_store.put_bytes(
            content=f'{{"copy": {index}}}'.encode(),
            filename="deck_spec.json",
            mime="application/json",
            source="python_sandbox",
            created_by=session.user_id,
            session_id=session.id,
            kind="tool_data",
        )
        for index in range(3)
    ]
    deliverable = await artifact_store.put_bytes(
        content=b"{}",
        filename="deck_spec.json",
        mime="application/json",
        source="generated",
        created_by=session.user_id,
        session_id=session.id,
        kind="deliverable",
    )
    async with aiosqlite.connect(artifact_store.db_path) as db:
        # The newest copy is listed first; the ordinal follows first appearance, so it does not move as files arrive.
        for index, artifact in enumerate(copies):
            await db.execute("UPDATE artifacts SET created_at=? WHERE id=?", (f"2026-11-0{index + 1}T00:00:00Z", artifact.id))
        await db.commit()
    kwargs = {
        "session": session,
        "team_id": "team_results",
        "scale_nav": True,
        "session_store": session_store,
        "canvas_store": canvas_store,
        "artifact_store": artifact_store,
        "cursor_codec": _codec(),
    }
    pages = [await query_owner_results(**kwargs, request_body=ResultsQueryRequestV1(surface="explorer", page_size=2))]
    while pages[-1].next_cursor is not None:
        pages.append(
            await query_owner_results(
                **kwargs,
                request_body=ResultsQueryRequestV1(
                    surface="explorer",
                    page_size=2,
                    snapshot_token=pages[0].snapshot_token,
                    cursor=pages[-1].next_cursor,
                ),
            )
        )
    assert len(pages) > 1
    listed = {item.key: item.display_context for page in pages for item in page.items}

    assert [(listed[f"artifact:{copy.id}"].duplicate_ordinal, listed[f"artifact:{copy.id}"].duplicate_count) for copy in copies] == [
        (1, 3),
        (2, 3),
        (3, 3),
    ]
    # The deliverable of the same name is alone in its group, and a unique title carries no numbers.
    for key in (f"artifact:{deliverable.id}", f"artifact:{data.id}"):
        assert (listed[key].duplicate_ordinal, listed[key].duplicate_count) == (None, None)

    located = await query_owner_results(
        **kwargs,
        request_body=ResultsQueryRequestV1(surface="locate", anchor_key=f"artifact:{copies[1].id}", page_size=2),
    )
    anchor = next(item for item in located.items if item.key == f"artifact:{copies[1].id}")
    assert (anchor.display_context.duplicate_ordinal, anchor.display_context.duplicate_count) == (2, 3)
    # No execution relation is recorded, so none is claimed.
    assert anchor.execution is None
    assert anchor.display_context.execution_label is None

    searched = await query_owner_results(
        **kwargs,
        request_body=ResultsQueryRequestV1(surface="explorer", query="deck_spec", filters=ResultsFiltersV1(primary="evidence")),
    )
    assert sorted((item.display_context.duplicate_ordinal, item.display_context.duplicate_count) for item in searched.items) == [
        (1, 3),
        (2, 3),
        (3, 3),
    ]
