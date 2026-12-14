"""动态 record readers: each kind's rows, who they leave out, and the window (tech design §3 and §5)."""

from __future__ import annotations

import shutil
import sqlite3
from collections.abc import Iterator
from contextlib import closing, contextmanager
from pathlib import Path

import pytest
from bowhead_core.home_feed import sources
from bowhead_core.sqlite_domain_runtime import connect_sync
from bowhead_core.sqlite_domains import domain_database_path

SINCE = "2026-11-12T00:00:00+00:00"
CUT = "2026-12-11T00:00:00+00:00"


@pytest.fixture(scope="module")
def migrated_template(tmp_path_factory) -> Path:
    from bowhead_cli.migrate import upgrade

    core = tmp_path_factory.mktemp("home-feed-sources") / "sqlite" / "bowhead.db"
    upgrade(f"sqlite:///{core}")
    return core.parent


@pytest.fixture
def core(tmp_path, migrated_template) -> Path:
    directory = tmp_path / "sqlite"
    shutil.copytree(migrated_template, directory, ignore=shutil.ignore_patterns("*.lock"))
    return directory / "bowhead.db"


@contextmanager
def _open(core: Path, domain: str = "core") -> Iterator[sqlite3.Connection]:
    with closing(connect_sync(domain_database_path(str(core), domain))) as db:
        yield db
        db.commit()


@contextmanager
def _seeded(core: Path, domain: str, *tables: str) -> Iterator[sqlite3.Connection]:
    """Insert rows whose write protocols demand a full setup; the tables' triggers are restored unchanged."""
    path = domain_database_path(str(core), domain)
    with closing(sqlite3.connect(path)) as raw:
        placeholders = ",".join("?" * len(tables))
        triggers = raw.execute(f"SELECT name, sql FROM sqlite_schema WHERE type='trigger' AND tbl_name IN ({placeholders})", tables).fetchall()
        for name, _sql in triggers:
            raw.execute(f'DROP TRIGGER "{name}"')
        try:
            yield raw
            raw.commit()
        finally:
            for _name, sql in triggers:
                raw.execute(sql)
            raw.commit()


def _run(db: sqlite3.Connection, run_id: str, job_id: str, at: str) -> None:
    db.execute(
        "INSERT INTO turns (id, session_id, seq, user_text, started_at, final_answer) VALUES (?, ?, 0, 'q', ?, 'Sales rose')",
        (f"t_{run_id}", f"s_{run_id}", at),
    )
    db.execute(
        "INSERT INTO scheduled_job_runs (id, job_id, started_at, finished_at, status, turn_id) VALUES (?, ?, ?, ?, 'success', ?)",
        (run_id, job_id, at, at, f"t_{run_id}"),
    )


async def test_scheduled_runs_list_every_run_of_the_readers_tasks_in_the_space(core: Path) -> None:
    with _open(core, "execution") as db:
        for job_id, user, workspace in (("job_a", "u1", "ws_1"), ("job_other", "u2", "ws_1"), ("job_away", "u1", "ws_2")):
            db.execute(
                "INSERT INTO scheduled_jobs (id, user_id, workspace_id, name, cron, query, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, '0 8 * * *', 'q', '2026-11-01T00:00:00+00:00', '2026-11-01T00:00:00+00:00')",
                (job_id, user, workspace, f"Job {job_id}"),
            )
        _run(db, "r_new", "job_a", "2026-12-12T08:00:00+00:00")
        _run(db, "r_mid", "job_a", "2026-12-10T08:00:00+00:00")
        _run(db, "r_old", "job_a", "2026-11-01T08:00:00+00:00")
        _run(db, "r_other", "job_other", "2026-12-10T08:00:00+00:00")
        _run(db, "r_away", "job_away", "2026-12-10T08:00:00+00:00")
    found = await sources.scheduled_runs(core, user_id="u1", workspace_ids=["ws_1"], since=SINCE, before=None, limit=10)
    assert [(run.run_id, run.final_answer) for run in found] == [("r_new", "Sales rose"), ("r_mid", "Sales rose")]
    older = await sources.scheduled_runs(core, user_id="u1", workspace_ids=["ws_1"], since=SINCE, before=CUT, limit=10)
    assert [run.run_id for run in older] == ["r_mid"]


async def test_alerts_come_only_from_the_readers_own_tasks_in_the_space(core: Path) -> None:
    with _open(core, "execution") as db:
        for job_id, workspace in (("job_a", "ws_1"), ("job_away", "ws_2")):
            db.execute(
                "INSERT INTO scheduled_jobs (id, user_id, workspace_id, name, cron, query, created_at, updated_at) "
                "VALUES (?, 'u1', ?, 'Stock watch', '0 8 * * *', 'q', '2026-11-01T00:00:00+00:00', '2026-11-01T00:00:00+00:00')",
                (job_id, workspace),
            )
    with _open(core, "notifications") as db:
        for notification_id, job_id, recipient in (("n_1", "job_a", "u1"), ("n_away", "job_away", "u1"), ("n_other", "job_a", "u2")):
            db.execute(
                "INSERT INTO notification_items (id, team_id, category, type, priority, title, subject_type, subject_id, "
                "metadata_json, dedupe_key, state, created_at, updated_at) VALUES (?, 'team_1', 'routine', 'routine.alert', 'p1', 't', "
                "'scheduled_job', ?, '{\"sessionId\": \"s_run\"}', ?, 'open', '2026-12-11T08:00:00+00:00', '2026-12-11T08:00:00+00:00')",
                (notification_id, job_id, notification_id),
            )
            db.execute(
                "INSERT INTO notification_recipients (notification_id, user_id, role, delivered_at) VALUES (?, ?, 'owner', '2026-12-11T08:00:00+00:00')",
                (notification_id, recipient),
            )
    found = await sources.routine_alerts(core, user_id="u1", workspace_ids=["ws_1"], since=SINCE, before=None, limit=10)
    assert [(alert.notification_id, alert.job_name, alert.session_id) for alert in found] == [("n_1", "Stock watch", "s_run")]


def _release(core: Path, subagent_id: str, sequence: int, at: str, *, archived: bool = False) -> None:
    with _seeded(core, "core", "team_subagent", "team_subagent_release", "team_subagent_release_event") as db:
        db.execute(
            "INSERT OR IGNORE INTO team_subagent (id, team_id, name, display_name, created_at, updated_at, archived_at) "
            "VALUES (?, 'team_1', ?, ?, '2026-09-01T00:00:00+00:00', '2026-09-01T00:00:00+00:00', ?)",
            (subagent_id, subagent_id, f"Agent {subagent_id}", at if archived else None),
        )
        release_id = f"arl_{subagent_id}_{sequence}"
        db.execute(
            "INSERT INTO team_subagent_release (id, team_id, subagent_id, release_sequence, revision_id, audience_snapshot_json, "
            "audience_hash, capability_fingerprint, dependency_fingerprint, risk_json, safety_report_id, activated_by, activated_at) "
            "VALUES (?, 'team_1', ?, ?, 'rev', '{}', 'sha256:a', 'sha256:c', 'sha256:d', '{}', 'sr', 'u_publisher', ?)",
            (release_id, subagent_id, sequence, at),
        )
        db.execute(
            "INSERT INTO team_subagent_release_event (id, team_id, subagent_id, release_id, event_type, actor_user_id, payload_json, created_at) "
            "VALUES (?, 'team_1', ?, ?, 'release.activated', 'u_publisher', '{}', ?)",
            (f"are_{release_id}", subagent_id, release_id, at),
        )


async def test_team_releases_list_live_agents_newest_first(core: Path) -> None:
    _release(core, "osa_a", 1, "2026-12-01T08:00:00+00:00")
    _release(core, "osa_a", 2, "2026-12-10T08:00:00+00:00")
    _release(core, "osa_gone", 1, "2026-12-09T08:00:00+00:00", archived=True)
    found = await sources.team_releases(core, team_id="team_1", since=SINCE, before=None, limit=10)
    assert [(release.subagent_id, release.sequence, release.actor_user_id, release.agent_name) for release in found] == [
        ("osa_a", 2, "u_publisher", "Agent osa_a"),
        ("osa_a", 1, "u_publisher", "Agent osa_a"),
    ]


async def test_knowledge_bases_shared_to_the_space_exclude_its_own_and_the_readers(core: Path) -> None:
    rows = [
        ("kb_team", "Contracts", "team", "team_1", 0, "u2", None),
        ("kb_own_space", "Space notes", "space", "ws_1", 0, "u2", None),
        ("kb_mine", "My notes", "team", "team_1", 0, "u1", None),
        ("kb_deleted", "Old", "team", "team_1", 0, "u2", "2026-12-11T00:00:00+00:00"),
    ]
    with _open(core, "files") as db:
        for kb_id, name, home, home_id, default, added_by, deleted in rows:
            audience = "team" if home == "team" else "space"
            db.execute(
                "INSERT INTO kb_knowledge_bases (id, team_id, home, home_id, is_default, name, audience, audience_level, owner_user_id, "
                "created_at, updated_at, deleted_at) VALUES (?, 'team_1', ?, ?, ?, ?, ?, 'use', 'u2', '2026-11-01T00:00:00+00:00', "
                "'2026-11-01T00:00:00+00:00', ?)",
                (kb_id, home, home_id, default, name, audience, deleted),
            )
            db.execute(
                "INSERT INTO kb_knowledge_base_members (knowledge_base_id, principal_type, principal_id, level, added_by, created_at) "
                "VALUES (?, 'space', 'ws_1', 'use', ?, '2026-12-10T08:00:00+00:00')",
                (kb_id, added_by),
            )
    found = await sources.knowledge_base_shares(core, workspace_ids=["ws_1"], user_id="u1", since=SINCE, before=None, limit=10)
    assert [(share.knowledge_base_id, share.name, share.added_by) for share in found] == [("kb_team", "Contracts", "u2")]


async def test_team_skills_and_tools_are_live_team_wide_and_by_someone_else(core: Path) -> None:
    skills = [
        ("sk_new", "approved", "enabled", "team_wide", "u2"),
        ("sk_mine", "approved", "enabled", "team_wide", "u1"),
        ("sk_private", "approved", "enabled", "creator_only", "u2"),
        ("sk_off", "approved", "disabled", "team_wide", "u2"),
        ("sk_pending", "pending", "enabled", "team_wide", "u2"),
    ]
    with _seeded(core, "core", "team_skill", "team_tool_source", "team_builtin_tool") as db:
        for skill_id, approval, state, visibility, author in skills:
            db.execute(
                "INSERT INTO team_skill (id, team_id, name, display_name, visibility, created_by, status, approval, approved_at, "
                "created_at, updated_at) VALUES (?, 'team_1', ?, ?, ?, ?, ?, ?, '2026-12-10T08:00:00+00:00', "
                "'2026-12-01T00:00:00+00:00', '2026-12-01T00:00:00+00:00')",
                (skill_id, skill_id, f"Skill {skill_id}", visibility, author, state, approval),
            )
        for source_id, state, visibility, author in (
            ("ts_new", "enabled", "team_wide", "u2"),
            ("ts_private", "enabled", "creator_only", "u2"),
            ("ts_off", "disabled", "team_wide", "u2"),
        ):
            db.execute(
                "INSERT INTO team_tool_source (id, team_id, name, base_url, visibility, created_by, status, created_at, updated_at) "
                "VALUES (?, 'team_1', ?, 'https://api.example.com', ?, ?, ?, '2026-12-09T08:00:00+00:00', '2026-12-09T08:00:00+00:00')",
                (source_id, f"Tool {source_id}", visibility, author, state),
            )
        db.execute(
            "INSERT INTO team_builtin_tool (id, team_id, provider, display_name, status, auth_ref, created_by, created_at, updated_at) "
            "VALUES ('tb_search', 'team_1', 'tavily', 'Web search', 'enabled', 'ref', 'u2', '2026-12-11T08:00:00+00:00', '2026-12-11T08:00:00+00:00')"
        )
    found_skills = await sources.team_skill_approvals(core, team_id="team_1", user_id="u1", since=SINCE, before=None, limit=10)
    assert [(skill.skill_id, skill.label) for skill in found_skills] == [("sk_new", "Skill sk_new")]
    found_tools = await sources.team_tools(core, team_id="team_1", user_id="u1", since=SINCE, before=None, limit=10)
    assert [(tool.kind, tool.tool_id) for tool in found_tools] == [("builtin_tool", "tb_search"), ("tool_source", "ts_new")]


async def test_joins_list_other_active_members_and_membership_is_checked(core: Path) -> None:
    with _seeded(core, "core", "workspace_members") as db:
        for user_id, state, at in (
            ("u2", "active", "2026-12-10T08:00:00+00:00"),
            ("u3", "removed", "2026-12-10T09:00:00+00:00"),
            ("u1", "active", "2026-12-10T10:00:00+00:00"),
        ):
            db.execute(
                "INSERT INTO workspace_members (workspace_id, user_id, role, joined_at, status) VALUES ('ws_1', ?, 'member', ?, ?)",
                (user_id, at, state),
            )
    found = await sources.space_joins(core, workspace_ids=["ws_1"], user_id="u1", since=SINCE, before=None, limit=10)
    assert [join.user_id for join in found] == ["u2"]
    assert await sources.is_active_member(core, workspace_id="ws_1", user_id="u2")
    assert not await sources.is_active_member(core, workspace_id="ws_1", user_id="u3")


async def test_a_deleted_share_is_told_apart_from_a_revoked_one(core: Path) -> None:
    with _open(core, "execution") as db:
        db.execute(
            "INSERT INTO sessions (id, workspace_id, user_id, title, started_at, last_active_at, deleted_at) VALUES "
            "('s_live', 'ws_1', 'u2', 'r', '2026-12-01T00:00:00+00:00', '2026-12-01T00:00:00+00:00', NULL), "
            "('s_gone', 'ws_1', 'u2', 'r', '2026-12-01T00:00:00+00:00', '2026-12-01T00:00:00+00:00', '2026-12-02T00:00:00+00:00')"
        )
    assert not await sources.shared_resource_deleted(core, kind="report", resource_id="s_live")
    assert await sources.shared_resource_deleted(core, kind="report", resource_id="s_gone")
    assert await sources.shared_resource_deleted(core, kind="artifact", resource_id="art_missing")


async def test_author_activity_counts_only_for_an_agent_owner(core: Path) -> None:
    assert await sources.author_activity(core, team_id="team_1", user_id="u1", since=SINCE) is None
    with _seeded(core, "core", "team_subagent", "agent_eval_run", "agent_change_proposal") as db:
        db.execute(
            "INSERT INTO team_subagent (id, team_id, name, owner_user_id, live_release_id, created_at, updated_at) "
            "VALUES ('osa_mine', 'team_1', 'mine', 'u1', 'arl_1', '2026-09-01T00:00:00+00:00', '2026-09-01T00:00:00+00:00')"
        )
        for run_id, state, finished in (
            ("aer_1", "passed", "2026-12-10T08:00:00+00:00"),
            ("aer_old", "passed", "2026-10-01T08:00:00+00:00"),
            ("aer_open", "queued", None),
        ):
            db.execute(
                "INSERT INTO agent_eval_run (id, team_id, agent_id, agent_source_kind, revision_ref, capability_fingerprint, "
                "dependency_fingerprint, model_config_hash, subject_fingerprint, suite_revision_id, case_set_hash, scorer_bundle_ref, "
                "trigger_kind, status, idempotency_key, created_by, created_at, started_at, finished_at, summary_json) "
                "VALUES (?, 'team_1', 'osa_mine', 'team', 'arv_1', 'sha256:c', 'sha256:d', 'sha256:m', 'sha256:s', 'sr', "
                "'sha256:h', 'b', 'manual', ?, ?, 'u1', '2026-10-01T00:00:00+00:00', ?, ?, ?)",
                (run_id, state, run_id, finished, finished, "{}" if finished else None),
            )
        for proposal_id, source, state in (("acp_1", "coach", "open"), ("acp_done", "coach", "accepted"), ("acp_feedback", "feedback", "open")):
            db.execute(
                "INSERT INTO agent_change_proposal (id, team_id, agent_id, source_type, source_ref, base_document_json, base_document_hash, "
                "patch_json, patch_hash, atomic_groups_json, suggested_cases_json, rationale, provenance_json, status, created_by_kind, "
                "created_by_id, created_at) VALUES (?, 'team_1', 'osa_mine', ?, ?, '{}', 'sha256:b', '[]', 'sha256:p', '[]', '[]', 'why', '{}', ?, "
                "'system', 'coach', '2026-12-10T08:00:00+00:00')",
                (proposal_id, source, proposal_id, state),
            )
    with _open(core, "execution") as db:
        for turn_id, user in (("t_other", "u2"), ("t_self", "u1")):
            db.execute(
                "INSERT INTO turns (id, session_id, seq, user_text, started_at) VALUES (?, ?, 0, 'q', '2026-12-10T08:00:00+00:00')",
                (turn_id, f"s_{turn_id}"),
            )
            db.execute(
                "INSERT INTO chat_turn_user_sources (turn_id, session_id, user_id, workspace_id, user_text, attachment_ids_json, "
                "attachment_refs_json, created_at) VALUES (?, ?, ?, 'ws_1', 'q', '[]', '[]', '2026-12-10T08:00:00+00:00')",
                (turn_id, f"s_{turn_id}", user),
            )
    with _seeded(core, "execution", "turn_agent_binding") as db:
        for turn_id, user in (("t_other", "u2"), ("t_self", "u1")):
            db.execute(
                "INSERT INTO turn_agent_binding (turn_id, team_id, user_id, requested_agent_id, agent_source_kind, revision_ref, "
                "binding_source, capability_fingerprint, policy_fingerprint, created_at) VALUES (?, 'team_1', ?, 'osa_mine', 'team', "
                "'arv_1', 'mention', 'sha256:c', 'sha256:p', '2026-12-10T08:00:00+00:00')",
                (turn_id, user),
            )
    activity = await sources.author_activity(core, team_id="team_1", user_id="u1", since=SINCE)
    assert activity == sources.AuthorActivity(agents=1, uses=1, eval_runs=1, coach_proposals=1)
