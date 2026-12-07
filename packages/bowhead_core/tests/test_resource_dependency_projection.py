from __future__ import annotations

import hashlib
import json
import sqlite3
from pathlib import Path
from types import SimpleNamespace

import aiosqlite
import pytest
from bowhead_core._db import open_shared_ctx
from bowhead_core.agent_dependency_compiler import ExactSkillGrant
from bowhead_core.resource_dependency_projection import (
    ResourceDependencyBackfillService,
    ResourceDependencyEdge,
    ResourceDependencyProjection,
    edges_from_compilation,
    refresh_working_copy_projection_conn,
    replace_subject_projection_conn,
    stable_edges_from_definition,
)
from bowhead_core.resource_usage_projection import (
    ResourceUsageProjectionService,
    ResourceUsageSelector,
)
from bowhead_core.user_store import TeamSubagent, UserStore
from core_legacy_database import upgrade


def _migrated_db(tmp_path: Path) -> Path:
    requested_path = tmp_path / "requested.db"
    assert upgrade(f"sqlite+aiosqlite:///{(requested_path).with_name('bowhead.db')}", target="core") == ("core",)
    return tmp_path / "bowhead.db"


def _seed_working_copy(db_path: Path) -> None:
    timestamp = "2026-09-05T00:00:00+00:00"
    with sqlite3.connect(db_path) as db:
        db.execute("PRAGMA foreign_keys=ON")
        db.execute(
            "INSERT INTO teams(id,name,status,created_at) VALUES ('team_1','Team','active',?)",
            (timestamp,),
        )
        db.execute(
            """
            INSERT INTO team_subagent(
              id,team_id,name,created_at,updated_at,definition_mode
            ) VALUES ('osa_1','team_1','agent-one',?,?,'revisioned')
            """,
            (timestamp, timestamp),
        )
        db.execute(
            """
            INSERT INTO team_subagent_working_copy(
              id,team_id,subagent_id,definition_json,listing_json,audience_json,
              validation_json,updated_by,created_at,updated_at
            ) VALUES (
              'awc_1','team_1','osa_1','{}','{}','{"mode":"private"}',
              '{"status":"not_validated"}','usr_1',?,?
            )
            """,
            (timestamp, timestamp),
        )
        db.commit()


def test_0039_creates_projection_schema_and_scope_guards(tmp_path: Path) -> None:
    db_path = _migrated_db(tmp_path)
    _seed_working_copy(db_path)
    fingerprint = f"sha256:{'1' * 64}"
    with sqlite3.connect(db_path) as db:
        objects = {
            (str(row[0]), str(row[1]))
            for row in db.execute(
                """
                SELECT type,name FROM sqlite_schema
                WHERE name LIKE '%resource_dependency%'
                """
            )
        }
        assert ("table", "resource_dependency_subject_projection") in objects
        assert ("table", "resource_dependency_edge") in objects
        assert ("index", "idx_resource_dependency_reverse") in objects
        assert ("index", "idx_resource_dependency_parent") in objects
        with pytest.raises(sqlite3.IntegrityError, match="scope mismatch"):
            db.execute(
                """
                INSERT INTO resource_dependency_subject_projection(
                  team_id,subject_kind,subject_ref,agent_id,subject_fingerprint,
                  status,reason_code,compiler_version,projected_at
                ) VALUES (
                  'team_1','agent_working_copy','awc_1','osa_wrong',?,
                  'complete',NULL,'v1','2026-09-05T00:00:00+00:00'
                )
                """,
                (fingerprint,),
            )


@pytest.mark.asyncio
async def test_working_projection_replaces_as_one_group(tmp_path: Path) -> None:
    db_path = _migrated_db(tmp_path)
    _seed_working_copy(db_path)
    first_fingerprint = f"sha256:{'1' * 64}"
    second_fingerprint = f"sha256:{'2' * 64}"
    first = ResourceDependencyProjection(
        team_id="team_1",
        subject_kind="agent_working_copy",
        subject_ref="awc_1",
        agent_id="osa_1",
        subject_fingerprint=first_fingerprint,
        status="complete",
        reason_code=None,
    )
    first_edge = ResourceDependencyEdge(
        team_id="team_1",
        subject_kind="agent_working_copy",
        subject_ref="awc_1",
        agent_id="osa_1",
        resource_kind="skill",
        resource_ref="builtin:builtin:pdf",
        resource_parent_ref=None,
        resource_revision=f"sha256:{'3' * 64}",
        dependency_role="required",
        evidence_level="exact",
        subject_fingerprint=first_fingerprint,
    )
    second = ResourceDependencyProjection(
        team_id="team_1",
        subject_kind="agent_working_copy",
        subject_ref="awc_1",
        agent_id="osa_1",
        subject_fingerprint=second_fingerprint,
        status="complete",
        reason_code=None,
    )
    async with open_shared_ctx(str(db_path)) as db:
        await db.execute("BEGIN IMMEDIATE")
        await replace_subject_projection_conn(db, projection=first, edges=(first_edge,))
        await replace_subject_projection_conn(db, projection=second, edges=())
        await db.commit()
    with sqlite3.connect(db_path) as db:
        assert db.execute("SELECT COUNT(*) FROM resource_dependency_edge").fetchone() == (0,)
        assert db.execute("SELECT subject_fingerprint FROM resource_dependency_subject_projection").fetchone() == (second_fingerprint,)


def test_compilation_uses_resolved_source_id_without_reverse_parsing() -> None:
    grant = ExactSkillGrant(
        kind="builtin",
        id="builtin:pdf",
        name="pdf",
        permissions=("invoke", "read"),
        revision=f"sha256:{'4' * 64}",
        distribution="reference",
    )
    compilation = SimpleNamespace(
        compiler_version="agent-dependency-v1",
        skills=(SimpleNamespace(grant=grant, available=True),),
        tools=(
            SimpleNamespace(
                stable_ref="opaque-operation-ref",
                source_kind="team_mcp",
                source_id="ots_source",
                revision="rev-7",
                available=True,
                connection_ref="team_tool_source:ots_source",
            ),
        ),
    )
    projection, edges = edges_from_compilation(
        team_id="team_1",
        subject_kind="agent_revision",
        subject_ref="arv_1",
        agent_id="osa_1",
        subject_fingerprint=f"sha256:{'5' * 64}",
        compilation=compilation,  # type: ignore[arg-type]
    )
    operation = next(edge for edge in edges if edge.resource_kind == "tool_operation")
    assert projection.status == "complete"
    assert operation.resource_ref == "opaque-operation-ref"
    assert operation.resource_parent_ref == "ots_source"


def test_backfill_refuses_to_guess_team_tool_source() -> None:
    projection, edges = stable_edges_from_definition(
        team_id="team_1",
        subject_kind="agent_revision",
        subject_ref="arv_1",
        agent_id="osa_1",
        subject_fingerprint=f"sha256:{'6' * 64}",
        definition={"tool_refs": ["teammcp.looks.structured-but-is-opaque"]},
    )
    assert projection.status == "partial"
    assert all(edge.resource_parent_ref is None for edge in edges)
    assert all(edge.resource_kind != "connection" for edge in edges)


@pytest.mark.asyncio
async def test_backfill_maps_tool_source_only_from_authoritative_registry(
    tmp_path: Path,
) -> None:
    db_path = _migrated_db(tmp_path)
    _seed_working_copy(db_path)
    spec = {
        "openapi": "3.0.0",
        "info": {"title": "Metrics", "version": "1"},
        "paths": {
            "/metrics": {
                "get": {
                    "operationId": "query_metrics",
                    "responses": {"200": {"description": "ok"}},
                }
            }
        },
    }
    with sqlite3.connect(db_path) as db:
        db.execute(
            """
            INSERT INTO team_tool_source(
              id,team_id,name,kind,openapi_spec_json,base_url,created_at,updated_at
            ) VALUES (
              'ots_metrics','team_1','Metrics','openapi',?,'https://example.com',?,?
            )
            """,
            (
                json.dumps(spec),
                "2026-09-05T00:00:00+00:00",
                "2026-09-05T00:00:00+00:00",
            ),
        )
        db.execute(
            """
            UPDATE team_subagent_working_copy
            SET definition_json=?
            WHERE id='awc_1'
            """,
            (json.dumps({"tool_refs": ["teammcp.ots_metrics.query_metrics"]}),),
        )
        db.commit()

    result = await ResourceDependencyBackfillService(str(db_path)).run_page(
        apply=True,
    )

    assert result.projected_count == 1
    with sqlite3.connect(db_path) as db:
        operation = db.execute(
            """
            SELECT resource_parent_ref,evidence_level
            FROM resource_dependency_edge
            WHERE resource_kind='tool_operation'
            """
        ).fetchone()
        connection = db.execute(
            """
            SELECT resource_ref
            FROM resource_dependency_edge
            WHERE resource_kind='connection'
            """
        ).fetchone()
    assert operation == ("ots_metrics", "stable_only")
    assert connection == ("team_tool_source:ots_metrics",)


@pytest.mark.asyncio
async def test_usage_projection_derives_current_state_and_actor_visibility(
    tmp_path: Path,
) -> None:
    db_path = _migrated_db(tmp_path)
    users = UserStore(db_path)
    await users.initialize()
    team = await users.create_team(name="Usage", max_seats=2)
    owner = await users.create_user(team_id=team.id, email="usage@example.com")
    await users.create_team_subagent(
        TeamSubagent(
            id="osa_usage",
            team_id=team.id,
            name="usage-agent",
            display_name="Usage Agent",
            visibility="team_wide",
            created_by=owner.id,
            created_at="2026-09-05T00:00:00+00:00",
            updated_at="2026-09-05T00:00:00+00:00",
        )
    )
    definition = {"skill_grants": [], "tool_refs": []}
    definition_json = json.dumps(definition, sort_keys=True, separators=(",", ":"))
    definition_hash = f"sha256:{hashlib.sha256(definition_json.encode()).hexdigest()}"
    async with open_shared_ctx(str(db_path)) as db:
        await db.execute("BEGIN IMMEDIATE")
        await db.execute(
            """
            INSERT INTO team_subagent_revision(
              id,team_id,subagent_id,sequence,revision_kind,definition_json,listing_json,
              definition_hash,dependency_fingerprint,capability_fingerprint,
              risk_compiler_version,risk_json,created_by,created_at
            ) VALUES (
              'arv_usage',?, 'osa_usage',1,'authored',?,'{}',?,
              'sha256:dep','sha256:cap','risk-v1','{}',?,'2026-09-05T00:00:00+00:00'
            )
            """,
            (team.id, definition_json, definition_hash, owner.id),
        )
        await db.execute(
            """
            INSERT INTO agent_safety_report(
              id,team_id,agent_id,subject_kind,subject_ref,content_hash,
              dependency_fingerprint,compiler_version,semantic_scanner_version,status,
              deterministic_json,semantic_json,safe_summary_json,created_by,created_at
            ) VALUES (
              'asr_usage',?,'osa_usage','revision','arv_usage',?,
              'sha256:dep','safety-v1','none','pass','{}','{}','{}',?,
              '2026-09-05T00:00:00+00:00'
            )
            """,
            (team.id, definition_hash, owner.id),
        )
        await db.execute(
            """
            INSERT INTO team_subagent_release(
              id,team_id,subagent_id,release_sequence,revision_id,
              audience_snapshot_json,audience_hash,capability_fingerprint,
              dependency_fingerprint,risk_json,safety_report_id,activated_by,activated_at
            ) VALUES (
              'arl_usage',?,'osa_usage',1,'arv_usage','{}','sha256:aud',
              'sha256:cap','sha256:dep','{}','asr_usage',?,
              '2026-09-05T00:00:00+00:00'
            )
            """,
            (team.id, owner.id),
        )
        await db.execute(
            """
            UPDATE team_subagent
            SET live_revision_id='arv_usage',live_release_id='arl_usage',
                release_sequence=1,definition_mode='revisioned'
            WHERE id='osa_usage'
            """
        )
        projection = ResourceDependencyProjection(
            team_id=team.id,
            subject_kind="agent_revision",
            subject_ref="arv_usage",
            agent_id="osa_usage",
            subject_fingerprint=definition_hash,
            status="complete",
            reason_code=None,
        )
        edge = ResourceDependencyEdge(
            team_id=team.id,
            subject_kind="agent_revision",
            subject_ref="arv_usage",
            agent_id="osa_usage",
            resource_kind="skill",
            resource_ref="builtin:builtin:pdf",
            resource_parent_ref=None,
            resource_revision=f"sha256:{'7' * 64}",
            dependency_role="required",
            evidence_level="exact",
            subject_fingerprint=definition_hash,
        )
        await replace_subject_projection_conn(db, projection=projection, edges=(edge,))
        await db.commit()

    view = await ResourceUsageProjectionService(str(db_path)).usage(
        team_id=team.id,
        actor_user_id=owner.id,
        selector=ResourceUsageSelector(
            key="pdf",
            kind="skill",
            resource_id="pdf",
            display_name="PDF",
            resource_ref="builtin:builtin:pdf",
        ),
    )

    assert view.summary.current_agent_count == 1
    assert view.summary.completeness == "complete"
    assert view.groups["current"][0].display_name == "Usage Agent"
    assert view.groups["current"][0].readiness == "ready"


async def _team_with_one_agent(tmp_path: Path, *, definition_mode: str, status: str = "enabled"):
    """A team owning exactly one Agent, in the requested release/enable state. No projections."""
    db_path = _migrated_db(tmp_path)
    users = UserStore(db_path)
    await users.initialize()
    team = await users.create_team(name="Legacy", max_seats=2)
    owner = await users.create_user(team_id=team.id, email="legacy@example.com")
    await users.create_team_subagent(
        TeamSubagent(
            id="osa_legacy",
            team_id=team.id,
            name="legacy-agent",
            display_name="Legacy Agent",
            visibility="team_wide",
            created_by=owner.id,
            created_at="2026-09-06T00:00:00+00:00",
            updated_at="2026-09-06T00:00:00+00:00",
        )
    )
    async with open_shared_ctx(str(db_path)) as db:
        await db.execute("BEGIN IMMEDIATE")
        await db.execute(
            "UPDATE team_subagent SET definition_mode=?,status=? WHERE id='osa_legacy'",
            (definition_mode, status),
        )
        await db.commit()
    return db_path, team, owner


async def _tool_source_usage(db_path: Path, team, owner):
    """Usage for a tool source nothing references — the shape every 116 card is in today."""
    return await ResourceUsageProjectionService(str(db_path)).usage(
        team_id=team.id,
        actor_user_id=owner.id,
        selector=ResourceUsageSelector(
            key="ots_x",
            kind="tool_source",
            resource_id="ots_x",
            display_name="A tool source",
            resource_ref="team_tool_source:ots_x",
        ),
    )


@pytest.mark.asyncio
async def test_unprojectable_team_agents_block_the_unused_claim(tmp_path: Path) -> None:
    """Zero matches must not read as "not used by any Agent" while Agents exist that this
    pipeline cannot examine.

    A pre-cutover team keeps its real Agents in ``team_subagent`` as ``legacy_mutable``; the
    projection's subject universe is working-copies / revisions / system revisions, so their tool
    usage is never compiled. 116 measured: 6 such Agents, 0 dependency edges to any team tool
    source. Reporting ``complete`` there would state something nobody checked."""
    db_path, team, owner = await _team_with_one_agent(tmp_path, definition_mode="legacy_mutable")

    view = await _tool_source_usage(db_path, team, owner)

    assert view.summary.current_agent_count == 0
    assert view.summary.completeness == "partial"
    assert "team_agents_not_projectable" in view.summary.reason_codes


@pytest.mark.asyncio
async def test_usage_projection_normalizes_a_caller_owned_connection(tmp_path: Path) -> None:
    """Impact-preview callers pass a plain aiosqlite connection.

    The projection must not depend on the caller remembering ``Row`` mode: with a real
    team member the access resolver reads named columns, which used to crash only on
    populated deployments while empty fixtures passed.
    """
    db_path, team, owner = await _team_with_one_agent(
        tmp_path,
        definition_mode="legacy_mutable",
    )
    selector = ResourceUsageSelector(
        key="pdf",
        kind="skill",
        resource_id="pdf",
        display_name="PDF",
        resource_ref="builtin:builtin:pdf",
    )

    async with aiosqlite.connect(db_path) as db:
        assert db.row_factory is None
        views = await ResourceUsageProjectionService(str(db_path)).usage_many_in_connection(
            db,
            team_id=team.id,
            actor_user_id=owner.id,
            selectors=(selector,),
            governance_action_allowed=True,
            include_groups=True,
        )

    assert views["pdf"].summary.completeness == "partial"


@pytest.mark.asyncio
async def test_revisioned_team_agents_do_not_block_it(tmp_path: Path) -> None:
    """Positive control — otherwise the guard above is just "always partial" and proves nothing.

    Once cutover marks the Agent ``revisioned`` its revisions enter the subject universe, so the
    reason clears itself with no follow-up cleanup."""
    db_path, team, owner = await _team_with_one_agent(tmp_path, definition_mode="revisioned")

    view = await _tool_source_usage(db_path, team, owner)

    assert "team_agents_not_projectable" not in view.summary.reason_codes


@pytest.mark.asyncio
async def test_disabled_legacy_agents_do_not_block_it(tmp_path: Path) -> None:
    """Scoped to ENABLED Agents: a disabled one cannot be using anything, so it is not a gap."""
    db_path, team, owner = await _team_with_one_agent(tmp_path, definition_mode="legacy_mutable", status="disabled")

    view = await _tool_source_usage(db_path, team, owner)

    assert "team_agents_not_projectable" not in view.summary.reason_codes


async def test_usage_reads_on_the_read_only_pool(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """116 (1.7.63): this pure read held execution's shared authority lease 1.6-2.9 s per call on a
    write-capable connection, and Session deletes waited it out. The read-only pool takes no lease."""
    from bowhead_core import resource_usage_projection

    db_path, team, owner = await _team_with_one_agent(tmp_path, definition_mode="legacy_mutable")
    borrowed: list[str] = []
    pooled = resource_usage_projection.open_pooled_read_ctx

    def recording(path):  # type: ignore[no-untyped-def]
        borrowed.append(str(path))
        return pooled(path)

    monkeypatch.setattr(resource_usage_projection, "open_pooled_read_ctx", recording)
    view = await _tool_source_usage(db_path, team, owner)
    assert view.summary.completeness in {"complete", "partial"}
    assert len(borrowed) == 1


def test_imported_baselines_project_their_legacy_tool_columns() -> None:
    """Imported release baselines keep ``tool_refs_json``; reading only ``tool_refs`` projected them as using nothing."""
    common = {"team_id": "team_1", "subject_kind": "agent_revision", "subject_ref": "arv_1", "agent_id": "osa_1", "subject_fingerprint": "sha256:x"}
    projection, edges = stable_edges_from_definition(
        **common, definition={"tool_refs_json": json.dumps(["bi_query", "web_search"]), "skills_json": "[]"}
    )
    assert sorted(edge.resource_ref for edge in edges if edge.resource_kind == "tool_operation") == ["bi_query", "web_search"]
    # The Tool revision a baseline ran with is unknown (stable_only evidence), but which Tools it uses is not:
    # that alone never makes the projection partial.
    assert (projection.status, projection.reason_code) == ("complete", None)
    assert {edge.evidence_level for edge in edges} == {"stable_only"}
    malformed, _ = stable_edges_from_definition(**common, definition={"tool_refs_json": "not json"})
    assert "tool_dependency_shape_unrecoverable" in str(malformed.reason_code)


@pytest.mark.asyncio
async def test_a_saved_working_copy_is_projected_and_a_deleted_one_is_not(tmp_path: Path) -> None:
    db_path = _migrated_db(tmp_path)
    _seed_working_copy(db_path)

    async def projection_rows() -> list[tuple]:
        async with (
            open_shared_ctx(str(db_path)) as db,
            db.execute(
                "SELECT status FROM resource_dependency_subject_projection WHERE subject_kind='agent_working_copy' AND subject_ref='awc_1'"
            ) as cursor,
        ):
            return list(await cursor.fetchall())

    async with open_shared_ctx(str(db_path)) as db:
        await db.execute("BEGIN IMMEDIATE")
        await db.execute("UPDATE team_subagent_working_copy SET definition_json=? WHERE id='awc_1'", (json.dumps({"tool_refs": ["bi_query"]}),))
        await refresh_working_copy_projection_conn(db, team_id="team_1", working_copy_id="awc_1")
        await db.commit()
    assert [tuple(row) for row in await projection_rows()] == [("complete",)]
    # The start-up repair sees it as current: nothing missing or stale.
    assert (await ResourceDependencyBackfillService(str(db_path)).verify())["missing_or_stale"] == 0

    async with open_shared_ctx(str(db_path)) as db:
        await db.execute("BEGIN IMMEDIATE")
        await db.execute("DELETE FROM team_subagent_working_copy WHERE id='awc_1'")
        await refresh_working_copy_projection_conn(db, team_id="team_1", working_copy_id="awc_1")
        await db.commit()
    assert await projection_rows() == []


@pytest.mark.asyncio
async def test_only_current_revisions_decide_whether_usage_is_complete(tmp_path: Path) -> None:
    """An unprojected old revision no longer marks every resource of the team as "may be incomplete"."""
    db_path, team, owner = await _team_with_one_agent(tmp_path, definition_mode="revisioned")
    async with open_shared_ctx(str(db_path)) as db:
        await db.execute("BEGIN IMMEDIATE")
        await db.execute(
            """
            INSERT INTO team_subagent_revision(
              id,team_id,subagent_id,sequence,revision_kind,definition_json,listing_json,
              definition_hash,dependency_fingerprint,capability_fingerprint,
              risk_compiler_version,risk_json,created_by,created_at
            ) VALUES ('arv_old',?,'osa_legacy',1,'authored','{}','{}','sha256:old','sha256:dep','sha256:cap','risk-v1','{}',?,
                      '2026-09-05T00:00:00+00:00')
            """,
            (team.id, owner.id),
        )
        await db.commit()

    history_only = await _tool_source_usage(db_path, team, owner)
    assert "resource_dependency_projection_incomplete" not in history_only.summary.reason_codes

    async with open_shared_ctx(str(db_path)) as db:
        await db.execute("BEGIN IMMEDIATE")
        await db.execute("UPDATE team_subagent SET live_revision_id='arv_old' WHERE id='osa_legacy'")
        await db.commit()
    live = await _tool_source_usage(db_path, team, owner)
    assert "resource_dependency_projection_incomplete" in live.summary.reason_codes
    await ResourceDependencyBackfillService(str(db_path)).run_page(apply=True)
    repaired = await _tool_source_usage(db_path, team, owner)
    assert repaired.summary.completeness == "complete"


_METRICS_SPEC = {
    "openapi": "3.0.0",
    "info": {"title": "Metrics", "version": "1"},
    "paths": {
        "/metrics": {"get": {"operationId": "query_metrics", "responses": {"200": {"description": "ok"}}}},
        "/events": {"get": {"operationId": "list_events", "responses": {"200": {"description": "ok"}}}},
    },
}


async def _team_with_draft(tmp_path: Path) -> tuple[Path, str, str]:
    """A team with one Tool source and an Agent whose draft starts empty."""
    db_path = _migrated_db(tmp_path)
    users = UserStore(db_path)
    await users.initialize()
    team = await users.create_team(name="Plugins", max_seats=2)
    owner = await users.create_user(team_id=team.id, email="plugins@example.com")
    timestamp = "2026-11-28T00:00:00+00:00"
    with sqlite3.connect(db_path) as db:
        db.execute(
            "INSERT INTO team_tool_source(id,team_id,name,kind,openapi_spec_json,base_url,created_at,updated_at) "
            "VALUES ('ots_metrics',?,'Metrics','openapi',?,'https://example.com',?,?)",
            (team.id, json.dumps(_METRICS_SPEC), timestamp, timestamp),
        )
        db.execute(
            "INSERT INTO team_subagent(id,team_id,name,created_at,updated_at,definition_mode) VALUES ('osa_1',?,'agent-one',?,?,'revisioned')",
            (team.id, timestamp, timestamp),
        )
        db.execute(
            "INSERT INTO team_subagent_working_copy(id,team_id,subagent_id,definition_json,listing_json,audience_json,"
            "validation_json,updated_by,created_at,updated_at) VALUES ('awc_1',?,'osa_1','{}','{}','{\"mode\":\"private\"}',"
            '\'{"status":"not_validated"}\',?,?,?)',
            (team.id, owner.id, timestamp, timestamp),
        )
        db.commit()
    return db_path, team.id, owner.id


async def _set_draft(db_path: Path, team_id: str, definition: dict) -> None:
    async with open_shared_ctx(str(db_path)) as db:
        await db.execute("BEGIN IMMEDIATE")
        await db.execute("UPDATE team_subagent_working_copy SET definition_json=? WHERE id='awc_1'", (json.dumps(definition),))
        await refresh_working_copy_projection_conn(db, team_id=team_id, working_copy_id="awc_1")
        await db.commit()


def _draft_edges(db_path: Path) -> dict[str, str | None]:
    with sqlite3.connect(db_path) as db:
        rows = db.execute(
            "SELECT resource_ref,resource_parent_ref FROM resource_dependency_edge "
            "WHERE subject_kind='agent_working_copy' AND subject_ref='awc_1' AND resource_kind='tool_operation'"
        ).fetchall()
    return dict(rows)


@pytest.mark.asyncio
async def test_a_draft_records_the_tools_its_plugins_bring(tmp_path: Path) -> None:
    """Disabling a Tool source must list a draft that uses it only through a Team or built-in Plugin."""
    from bowhead_core.system_plugins import latest_builtin_plugin
    from bowhead_core.team_plugin_store import TeamPluginStore

    db_path, team_id, owner_id = await _team_with_draft(tmp_path)
    plugins = TeamPluginStore(str(db_path))
    plugin = await plugins.create(
        team_id=team_id,
        actor_user_id=owner_id,
        name="Metrics",
        description="Metrics tools",
        tool_refs=["teammcp.ots_metrics.query_metrics"],
        skill_grants=[],
    )
    builtin = latest_builtin_plugin("image-generation")
    assert builtin is not None
    await _set_draft(db_path, team_id, {"tool_refs": [], "capability_ids": [plugin["id"]], "builtin_plugin_ids": ["builtin:image-generation"]})
    edges = _draft_edges(db_path)
    assert edges["teammcp.ots_metrics.query_metrics"] == "ots_metrics"
    assert set(builtin.tools) <= set(edges)
    with sqlite3.connect(db_path) as db:
        assert db.execute("SELECT status FROM resource_dependency_subject_projection WHERE subject_ref='awc_1'").fetchone() == ("complete",)

    # Drafts follow a Plugin's latest revision: editing the Plugin re-projects the drafts that select it.
    await plugins.update(
        team_id=team_id,
        plugin_id=plugin["id"],
        actor_user_id=owner_id,
        expected_row_version=plugin["row_version"],
        name="Metrics",
        description="Metrics tools",
        tool_refs=["teammcp.ots_metrics.list_events"],
        skill_grants=[],
    )
    edges = _draft_edges(db_path)
    assert "teammcp.ots_metrics.list_events" in edges and "teammcp.ots_metrics.query_metrics" not in edges


@pytest.mark.asyncio
async def test_backfill_moves_past_an_unreadable_draft_and_relabels_old_drafts(tmp_path: Path) -> None:
    db_path, team_id, _owner_id = await _team_with_draft(tmp_path)
    timestamp = "2026-11-28T00:00:00+00:00"
    with sqlite3.connect(db_path) as db:
        db.execute("UPDATE team_subagent_working_copy SET definition_json='not json' WHERE id='awc_1'")
        db.execute(
            "INSERT INTO team_subagent(id,team_id,name,created_at,updated_at,definition_mode) VALUES ('osa_2',?,'agent-two',?,?,'revisioned')",
            (team_id, timestamp, timestamp),
        )
        db.execute(
            "INSERT INTO team_subagent_working_copy(id,team_id,subagent_id,definition_json,listing_json,audience_json,"
            "validation_json,updated_by,created_at,updated_at) VALUES ('awc_2',?,'osa_2',?,'{}','{\"mode\":\"private\"}',"
            "'{\"status\":\"not_validated\"}','usr_1',?,?)",
            (team_id, json.dumps({"tool_refs": ["bi_query"]}), timestamp, timestamp),
        )
        db.commit()
    service = ResourceDependencyBackfillService(str(db_path))

    first = await service.run_page(apply=True)
    assert (first.projected_count, first.failed_count) == (2, 0)
    with sqlite3.connect(db_path) as db:
        rows = dict(db.execute("SELECT subject_ref,status||':'||COALESCE(reason_code,'') FROM resource_dependency_subject_projection").fetchall())
    # The unreadable draft is recorded once as partial; the draft after it is still projected, with current revisions.
    assert rows == {"awc_1": "partial:resource_definition_malformed", "awc_2": "complete:"}
    assert (await service.verify())["missing_or_stale"] == 0
    assert (await service.run_page(apply=True)).projected_count == 0

    # A draft an earlier repair labelled with a historical Tool revision is projected again with current ones.
    with sqlite3.connect(db_path) as db:
        db.execute(
            "UPDATE resource_dependency_subject_projection SET status='partial',reason_code='tool_revision_unrecoverable' WHERE subject_ref='awc_2'"
        )
        db.commit()
    assert (await service.run_page(apply=True)).projected_count == 1
    with sqlite3.connect(db_path) as db:
        assert db.execute("SELECT status FROM resource_dependency_subject_projection WHERE subject_ref='awc_2'").fetchone() == ("complete",)


@pytest.mark.asyncio
async def test_tool_source_specs_are_parsed_once_per_registry_state(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """The working-copy refresh runs under the writer lock; it must not parse every spec on every save."""
    import bowhead_core.resource_dependency_projection as projection_module

    db_path, team_id, _owner_id = await _team_with_draft(tmp_path)
    parsed: list[set[str]] = []
    original = projection_module._parse_team_tool_source_maps

    async def counting(db, *, team_ids):
        parsed.append(set(team_ids))
        return await original(db, team_ids=team_ids)

    monkeypatch.setattr(projection_module, "_parse_team_tool_source_maps", counting)
    await projection_module.warm_team_tool_source_maps(str(db_path), team_id)
    await _set_draft(db_path, team_id, {"tool_refs": ["teammcp.ots_metrics.query_metrics"]})
    await _set_draft(db_path, team_id, {"tool_refs": ["teammcp.ots_metrics.list_events"]})
    assert parsed == [{team_id}]
    assert _draft_edges(db_path) == {"teammcp.ots_metrics.list_events": "ots_metrics"}

    with sqlite3.connect(db_path) as db:
        db.execute("UPDATE team_tool_source SET updated_at='2026-11-29T00:00:00+00:00' WHERE id='ots_metrics'")
        db.commit()
    await _set_draft(db_path, team_id, {"tool_refs": ["teammcp.ots_metrics.query_metrics"]})
    assert len(parsed) == 2


async def _add_revision(db_path: Path, team_id: str, owner_id: str, agent_id: str, revision_id: str, sequence: int, tools: list[str]) -> None:
    with sqlite3.connect(db_path) as db:
        db.execute(
            """
            INSERT INTO team_subagent_revision(
              id,team_id,subagent_id,sequence,revision_kind,definition_json,listing_json,
              definition_hash,dependency_fingerprint,capability_fingerprint,
              risk_compiler_version,risk_json,created_by,created_at
            ) VALUES (?,?,?,?,'authored',?,'{}',?,'sha256:dep','sha256:cap','risk-v1','{}',?,'2026-09-05T00:00:00+00:00')
            """,
            (revision_id, team_id, agent_id, sequence, json.dumps({"tool_refs": tools}), f"sha256:{revision_id}", owner_id),
        )
        db.commit()


@pytest.mark.asyncio
async def test_usage_lists_each_agent_once_and_history_only_for_agents_no_longer_using_it(tmp_path: Path) -> None:
    db_path, team, owner = await _team_with_one_agent(tmp_path, definition_mode="revisioned")
    users = UserStore(db_path)
    await users.create_team_subagent(
        TeamSubagent(
            id="osa_old",
            team_id=team.id,
            name="old-agent",
            display_name="Old Agent",
            visibility="team_wide",
            created_by=owner.id,
            created_at="2026-09-06T00:00:00+00:00",
            updated_at="2026-09-06T00:00:00+00:00",
        )
    )
    with sqlite3.connect(db_path) as db:
        db.execute(
            "INSERT INTO team_tool_source(id,team_id,name,kind,openapi_spec_json,base_url,created_at,updated_at) "
            "VALUES ('ots_metrics',?,'Metrics','openapi',?,'https://example.com','2026-09-05T00:00:00+00:00','2026-09-05T00:00:00+00:00')",
            (team.id, json.dumps(_METRICS_SPEC)),
        )
        db.commit()
    tool = "teammcp.ots_metrics.query_metrics"
    # Legacy Agent: two old revisions and the live one use the source. Old Agent: two old revisions did, the live one does not.
    for agent_id, revisions in {
        "osa_legacy": [("arv_l1", [tool]), ("arv_l2", [tool]), ("arv_l3", [tool])],
        "osa_old": [("arv_o1", [tool]), ("arv_o2", [tool]), ("arv_o3", [])],
    }.items():
        for sequence, (revision_id, tools) in enumerate(revisions, start=1):
            await _add_revision(db_path, team.id, owner.id, agent_id, revision_id, sequence, tools)
    with sqlite3.connect(db_path) as db:
        db.execute("UPDATE team_subagent SET definition_mode='revisioned',live_revision_id='arv_l3' WHERE id='osa_legacy'")
        db.execute("UPDATE team_subagent SET definition_mode='revisioned',live_revision_id='arv_o3' WHERE id='osa_old'")
        # An earlier repair marked this live revision partial only for its unknown Tool revision.
        db.commit()
    service = ResourceDependencyBackfillService(str(db_path))
    await service.run_page(apply=True)
    with sqlite3.connect(db_path) as db:
        db.execute(
            "UPDATE resource_dependency_subject_projection SET status='partial',reason_code='tool_revision_unrecoverable' WHERE subject_ref='arv_l3'"
        )
        db.commit()
    selector = ResourceUsageSelector(
        key="ots_metrics",
        kind="tool_source",
        resource_id="ots_metrics",
        display_name="Metrics",
        resource_ref="team_tool_source:ots_metrics",
        parent_ref="ots_metrics",
    )
    usage = ResourceUsageProjectionService(str(db_path))
    before = await usage.usage(team_id=team.id, actor_user_id=owner.id, selector=selector)
    assert before.summary.completeness == "partial"

    # The start-up repair relabels it in place: same definition and edges, the unknown revision no longer counts.
    assert (await service.run_page(apply=True)).projected_count == 1
    after = await usage.usage(team_id=team.id, actor_user_id=owner.id, selector=selector)
    assert after.summary.completeness == "complete"
    assert [item.agent_id for item in after.groups["current"]] == ["osa_legacy"]
    # History only: one row for the Agent whose live version dropped the source, none for the one still using it.
    assert [item.agent_id for item in after.groups["history"]] == ["osa_old"]
    assert (after.summary.current_agent_count, after.summary.historical_agent_count) == (1, 1)


@pytest.mark.asyncio
async def test_a_system_agent_counts_as_current_only_through_its_latest_revision(tmp_path: Path) -> None:
    db_path, team, owner = await _team_with_one_agent(tmp_path, definition_mode="revisioned")
    other = await UserStore(db_path).create_team(name="Other", max_seats=2)
    skill_ref = "team:tsk_report"
    # (team, Agent, revision, created at, uses the Skill)
    revisions = [
        (team.id, "system:analyst", "arv_a1", "2026-09-01T00:00:00+00:00", True),
        # Two revisions made at the same moment: the larger id is the latest.
        (team.id, "system:analyst", "arv_a2", "2026-09-02T00:00:00+00:00", False),
        (team.id, "system:analyst", "arv_a3", "2026-09-02T00:00:00+00:00", True),
        (team.id, "system:writer", "arv_w1", "2026-09-01T00:00:00+00:00", True),
        (team.id, "system:writer", "arv_w2", "2026-09-02T00:00:00+00:00", False),
        # Another team's newer revision of the same system Agent does not decide this team's latest.
        (other.id, "system:analyst", "arv_x1", "2026-09-03T00:00:00+00:00", False),
    ]
    with sqlite3.connect(db_path) as db:
        _make_team_admin(db, owner.id, team.id)
        for team_id, agent_id, revision_id, created_at, uses_skill in revisions:
            _insert_system_subject(db, team_id, agent_id, revision_id, created_at, edges=[("skill", skill_ref, None)] if uses_skill else [])
        db.commit()

    view = await ResourceUsageProjectionService(str(db_path)).usage(
        team_id=team.id,
        actor_user_id=owner.id,
        selector=ResourceUsageSelector(key="tsk_report", kind="skill", resource_id="tsk_report", display_name="Report", resource_ref=skill_ref),
        governance_action_allowed=True,
    )

    assert [item.agent_id for item in view.groups["current"]] == ["system:analyst"]
    assert [item.agent_id for item in view.groups["history"]] == ["system:writer"]


@pytest.mark.asyncio
async def test_each_resource_read_together_gets_only_its_own_agents_and_the_viewers_own_tasks(tmp_path: Path) -> None:
    db_path, team, owner = await _team_with_one_agent(tmp_path, definition_mode="revisioned")
    member = await UserStore(db_path).create_user(team_id=team.id, email="member@example.com")
    operation = "teammcp.ots_metrics.query_metrics"
    with sqlite3.connect(db_path) as db:
        _make_team_admin(db, owner.id, team.id)
        db.execute(
            "INSERT OR IGNORE INTO team_members(id,user_id,team_id,role,status,created_at) VALUES ('tm_member',?,?,'member','active',?)",
            (member.id, team.id, "2026-09-01T00:00:00+00:00"),
        )
        _insert_system_subject(
            db,
            team.id,
            "system:analyst",
            "arv_a1",
            "2026-09-01T00:00:00+00:00",
            edges=[("skill", "team:tsk_report", None), ("tool_operation", operation, "ots_metrics")],
        )
        _insert_system_subject(db, team.id, "system:writer", "arv_w1", "2026-09-01T00:00:00+00:00", edges=[("skill", "team:tsk_memo", None)])
        # (session owner, turn, revision run, status): the viewer's tasks count, another member's do not.
        for user_id, turn_id, revision_id, status in [
            (owner.id, "turn_running", "arv_a1", "running"),
            (owner.id, "turn_done", "arv_a1", "completed"),
            (member.id, "turn_theirs", "arv_a1", "running"),
            (owner.id, "turn_writer", "arv_w1", "admitted"),
        ]:
            _insert_system_task(db, team.id, user_id, turn_id, revision_id, status)
        db.commit()

    def selector(key: str, kind: str, resource_ref: str | None = None, parent_ref: str | None = None) -> ResourceUsageSelector:
        return ResourceUsageSelector(key=key, kind=kind, resource_id=key, display_name=key, resource_ref=resource_ref, parent_ref=parent_ref)

    views = await ResourceUsageProjectionService(str(db_path)).usage_many(
        team_id=team.id,
        actor_user_id=owner.id,
        selectors=(
            selector("report", "skill", "team:tsk_report"),
            selector("memo", "skill", "team:tsk_memo"),
            selector("unused", "skill", "team:tsk_unused"),
            selector("metrics", "tool_source", parent_ref="ots_metrics"),
            selector("query", "tool_operation", operation, "ots_metrics"),
            selector("query_elsewhere", "tool_operation", operation, "ots_other"),
        ),
        governance_action_allowed=True,
        include_groups=True,
    )

    def seen(key: str) -> dict[str, list[str]]:
        return {name: [item.id for item in items] for name, items in views[key].groups.items() if items}

    analyst_tasks = {"current": ["system:analyst"], "running": ["turn_running"], "history": ["turn_done"]}
    assert seen("report") == analyst_tasks
    assert seen("metrics") == analyst_tasks
    assert seen("query") == analyst_tasks
    assert seen("memo") == {"current": ["system:writer"], "running": ["turn_writer"]}
    assert seen("unused") == {}
    assert seen("query_elsewhere") == {}
    assert views["report"].summary.running_task_count == 1


@pytest.mark.asyncio
async def test_a_task_runs_only_while_its_turn_can_continue(tmp_path: Path) -> None:
    db_path, team, owner = await _team_with_one_agent(tmp_path, definition_mode="revisioned")
    with sqlite3.connect(db_path) as db:
        _make_team_admin(db, owner.id, team.id)
        _insert_system_subject(db, team.id, "system:analyst", "arv_a1", "2026-09-01T00:00:00+00:00", edges=[("skill", "team:tsk_report", None)])
        # (turn, execution status, Turn status, question card): a paused Turn keeps its executions open, and so do
        # Turns that ended without closing them.
        for turn_id, status, turn_status, card_status in [
            ("turn_running", "running", "running", None),
            ("turn_waiting", "running", "clarification_pending", "pending"),
            ("turn_card_expired", "running", "clarification_pending", "expired"),
            ("turn_card_dismissed", "running", "clarification_pending", "dismissed"),
            # A plan card is approved in a new Turn, so the proposing Turn never continues.
            ("turn_plan_proposed", "admitted", "clarification_pending", None),
            ("turn_failed", "running", "failed", None),
            ("turn_completed", "admitted", "completed", None),
        ]:
            _insert_system_task(db, team.id, owner.id, turn_id, "arv_a1", status, turn_status=turn_status, card_status=card_status)
        db.commit()

    view = await ResourceUsageProjectionService(str(db_path)).usage(
        team_id=team.id,
        actor_user_id=owner.id,
        selector=ResourceUsageSelector(
            key="tsk_report", kind="skill", resource_id="tsk_report", display_name="Report", resource_ref="team:tsk_report"
        ),
        governance_action_allowed=True,
    )

    assert [item.id for item in view.groups["running"]] == ["turn_running", "turn_waiting"]
    assert [item.id for item in view.groups["history"]] == [
        "turn_card_expired",
        "turn_card_dismissed",
        "turn_plan_proposed",
        "turn_failed",
        "turn_completed",
    ]
    # A history row still names the status its execution was left in.
    assert view.groups["history"][-1].status == "admitted"
    assert view.summary.running_task_count == 2


def _make_team_admin(db: sqlite3.Connection, user_id: str, team_id: str) -> None:
    """A team admin reading as governor sees the team's system Agents."""
    db.execute(
        "INSERT OR REPLACE INTO team_members(id,user_id,team_id,role,status,created_at) VALUES ('tm_admin',?,?,'team_admin','active',?)",
        (user_id, team_id, "2026-09-01T00:00:00+00:00"),
    )


def _insert_system_subject(
    db: sqlite3.Connection,
    team_id: str,
    agent_id: str,
    revision_id: str,
    created_at: str,
    *,
    edges: list[tuple[str, str, str | None]],
) -> None:
    """A system Agent revision, its complete projection and its edges as (resource kind, resource ref, parent ref)."""
    fingerprint = f"sha256:{revision_id}"
    db.execute(
        "INSERT INTO system_agent_effective_revision(id,team_id,agent_id,manifest_fingerprint,definition_json,definition_hash,created_at) "
        "VALUES (?,?,?,'sha256:manifest','{}',?,?)",
        (revision_id, team_id, agent_id, fingerprint, created_at),
    )
    db.execute(
        "INSERT INTO resource_dependency_subject_projection(team_id,subject_kind,subject_ref,agent_id,subject_fingerprint,status,compiler_version,projected_at) "
        "VALUES (?,'system_agent_revision',?,?,?,'complete','test',?)",
        (team_id, revision_id, agent_id, fingerprint, created_at),
    )
    for resource_kind, resource_ref, parent_ref in edges:
        db.execute(
            "INSERT INTO resource_dependency_edge(edge_key,team_id,subject_kind,subject_ref,agent_id,resource_kind,resource_ref,"
            "resource_parent_ref,dependency_role,evidence_level,subject_fingerprint,created_at) "
            "VALUES (?,?,'system_agent_revision',?,?,?,?,?,'required','exact',?,?)",
            (
                f"sha256:{revision_id}-{resource_ref}",
                team_id,
                revision_id,
                agent_id,
                resource_kind,
                resource_ref,
                parent_ref,
                fingerprint,
                created_at,
            ),
        )


def _insert_system_task(
    db: sqlite3.Connection,
    team_id: str,
    user_id: str,
    turn_id: str,
    revision_id: str,
    status: str,
    *,
    turn_status: str = "running",
    card_status: str | None = None,
) -> None:
    """One Turn in its own session of `user_id` (an active member) that ran the system Agent revision, ending in `status`.

    The Turn then moves to `turn_status`; `card_status` adds the question card a paused Turn waits on.
    """
    at = "2026-09-02T00:00:00+00:00"
    agent_id = db.execute("SELECT agent_id FROM system_agent_effective_revision WHERE id=?", (revision_id,)).fetchone()[0]
    db.execute(
        "INSERT OR IGNORE INTO workspaces(id,team_id,name,status,created_at,updated_at) VALUES ('ws_usage',?,'Usage','active',?,?)",
        (team_id, at, at),
    )
    db.execute(
        "INSERT INTO sessions(id,workspace_id,user_id,started_at,last_active_at) VALUES (?,'ws_usage',?,?,?)",
        (f"ses_{turn_id}", user_id, at, at),
    )
    db.execute("INSERT INTO turns(id,session_id,seq,user_text,started_at) VALUES (?,?,1,'ask',?)", (turn_id, f"ses_{turn_id}", at))
    # Executions are admitted only for a running Turn; a finished one ends after it started.
    db.execute(
        "INSERT INTO turn_agent_execution(id,team_id,turn_id,agent_id,agent_source_kind,revision_ref,dispatch_source,dispatch_key,"
        "runtime_profile_name,capability_fingerprint,policy_fingerprint,status,created_at,started_at) "
        "VALUES (?,?,?,?,'system',?,'lead','dispatch','analyst','sha256:capability','sha256:policy',?,?,?)",
        (
            f"aex_{turn_id}",
            team_id,
            turn_id,
            agent_id,
            revision_id,
            "admitted" if status == "admitted" else "running",
            at,
            None if status == "admitted" else at,
        ),
    )
    if status not in {"admitted", "running"}:
        db.execute("UPDATE turn_agent_execution SET status=?,ended_at=? WHERE id=?", (status, at, f"aex_{turn_id}"))
    if turn_status != "running":
        db.execute("UPDATE turns SET status=?,ended_at=? WHERE id=?", (turn_status, at, turn_id))
    if card_status is not None:
        db.execute(
            "INSERT INTO clarification_requests(request_id,turn_id,user_id,workspace_id,session_id,token,candidates_json,status,created_at) "
            "VALUES (?,?,?,'ws_usage',?,'token','[]',?,?)",
            (f"clr_{turn_id}", turn_id, user_id, f"ses_{turn_id}", card_status, at),
        )
