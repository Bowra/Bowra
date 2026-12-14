"""Home timeline candidates: when each type appears and leaves, and how selection orders them (tech design §4.2–§4.3)."""

from __future__ import annotations

import shutil
import sqlite3
from collections.abc import Iterator
from contextlib import closing, contextmanager
from pathlib import Path
from types import SimpleNamespace

import pytest
from bowhead_core.home_feed import records
from bowhead_core.home_feed.timeline import Candidate, item_type_for_key, rank_candidates
from bowhead_core.home_feed.writer import choose_with_text
from bowhead_core.sqlite_domain_runtime import connect_sync
from bowhead_core.sqlite_domains import domain_database_path

SINCE_3D = "2026-12-09T08:00:00+00:00"
SINCE_14D = "2026-11-28T08:00:00+00:00"
SINCE_90D = "2026-09-13T08:00:00+00:00"


@pytest.fixture(scope="module")
def migrated_template(tmp_path_factory) -> Path:
    from bowhead_cli.migrate import upgrade

    core = tmp_path_factory.mktemp("home-timeline-candidates") / "sqlite" / "bowhead.db"
    upgrade(f"sqlite:///{core}")
    return core.parent


@pytest.fixture
def core(tmp_path, migrated_template) -> Path:
    directory = tmp_path / "sqlite"
    shutil.copytree(migrated_template, directory, ignore=shutil.ignore_patterns("*.lock"))
    return directory / "bowhead.db"


@contextmanager
def _open(core: Path, domain: str = "core") -> Iterator[sqlite3.Connection]:
    """A business connection with the domain guards installed, committed on success."""
    with closing(connect_sync(domain_database_path(str(core), domain))) as db:
        yield db
        db.commit()


def _execution(core: Path):
    return _open(core, "execution")


@contextmanager
def _seeded(core: Path, domain: str, *tables: str) -> Iterator[sqlite3.Connection]:
    """Insert rows the release and binding protocols would otherwise demand a full Agent setup for.

    The tables' triggers are lifted for the inserts and restored unchanged, so the schema digest still holds.
    """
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


def _job(db: sqlite3.Connection, job_id: str, *, user: str = "u1", workspace: str = "ws_1") -> None:
    db.execute(
        "INSERT INTO scheduled_jobs (id, user_id, workspace_id, name, cron, query, created_at, updated_at) "
        "VALUES (?, ?, ?, ?, '0 8 * * *', 'weekly report', '2026-11-01T00:00:00+00:00', '2026-11-01T00:00:00+00:00')",
        (job_id, user, workspace, f"Job {job_id}"),
    )


def _turn(db: sqlite3.Connection, turn_id: str, session_id: str, at: str, *, answer: str | None = None) -> None:
    db.execute(
        "INSERT INTO turns (id, session_id, seq, user_text, started_at, final_answer) VALUES (?, ?, "
        "(SELECT COUNT(*) FROM turns WHERE session_id = ?), 'q', ?, ?)",
        (turn_id, session_id, session_id, at, answer),
    )


def _run(db: sqlite3.Connection, run_id: str, job_id: str, finished_at: str, *, status: str = "success") -> None:
    turn_id = f"t_{run_id}"
    _turn(db, turn_id, f"s_{job_id}", finished_at, answer=f"Answer of {run_id}")
    db.execute(
        "INSERT INTO scheduled_job_runs (id, job_id, started_at, finished_at, status, turn_id) VALUES (?, ?, ?, ?, ?, ?)",
        (run_id, job_id, finished_at, finished_at, status, turn_id),
    )


def _send(
    db: sqlite3.Connection,
    turn_id: str,
    session_id: str,
    at: str,
    *,
    user: str = "u1",
    refs: str = "[]",
    text: str = "q",
    skills: str | None = None,
) -> None:
    _turn(db, turn_id, session_id, at)
    db.execute(
        "INSERT INTO chat_turn_user_sources (turn_id, session_id, user_id, workspace_id, user_text, "
        "attachment_ids_json, attachment_refs_json, created_at, selected_skills_json) VALUES (?, ?, ?, 'ws_1', ?, '[]', ?, ?, ?)",
        (turn_id, session_id, user, text, refs, at, skills),
    )


async def test_scheduled_result_appears_and_leaves_after_a_follow_up(core: Path) -> None:
    with _execution(core) as db:
        _job(db, "job_a")
        _run(db, "run_old", "job_a", "2026-12-10T08:00:00+00:00")
        _run(db, "run_new", "job_a", "2026-12-11T08:00:00+00:00")
        _job(db, "job_b")
        _run(db, "run_b", "job_b", "2026-12-11T09:00:00+00:00")
        _job(db, "job_failed")
        _run(db, "run_failed", "job_failed", "2026-12-11T10:00:00+00:00", status="failed")
        _job(db, "job_stale")
        _run(db, "run_stale", "job_stale", "2026-12-08T08:00:00+00:00")
        _job(db, "job_other_space", workspace="ws_2")
        _run(db, "run_other_space", "job_other_space", "2026-12-11T08:00:00+00:00")
        _job(db, "job_colleague", user="u2")
        _run(db, "run_colleague", "job_colleague", "2026-12-11T08:00:00+00:00")
        # A follow-up before the run finished does not count; one after it does.
        _send(db, "t_before", "s_job_b", "2026-12-11T08:30:00+00:00")
    found = await records.scheduled_results(core, user_id="u1", workspace_ids=["ws_1"], since=SINCE_3D)
    # The newer run of a job replaces the older one.
    assert {(item.run_id, item.session_id) for item in found} == {("run_new", "s_job_a"), ("run_b", "s_job_b")}
    assert next(item for item in found if item.run_id == "run_new").final_answer == "Answer of run_new"

    with _execution(core) as db:
        _send(db, "t_after", "s_job_b", "2026-12-11T09:30:00+00:00")
        _send(db, "t_colleague", "s_job_a", "2026-12-11T09:30:00+00:00", user="u2")
    found = await records.scheduled_results(core, user_id="u1", workspace_ids=["ws_1"], since=SINCE_3D)
    assert [item.run_id for item in found] == ["run_new"]


def _release(core: Path, subagent_id: str, sequence: int, at: str, *, team: str = "team_1") -> None:
    with _seeded(core, "core", "team_subagent", "team_subagent_release", "team_subagent_release_event") as db:
        db.execute(
            "INSERT OR IGNORE INTO team_subagent (id, team_id, name, display_name, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, '2026-09-01T00:00:00+00:00', '2026-09-01T00:00:00+00:00')",
            (subagent_id, team, f"agent-{subagent_id}", f"Agent {subagent_id}"),
        )
        release_id = f"arl_{subagent_id}_{sequence}"
        db.execute(
            "INSERT INTO team_subagent_release (id, team_id, subagent_id, release_sequence, revision_id, "
            "audience_snapshot_json, audience_hash, capability_fingerprint, dependency_fingerprint, risk_json, "
            "safety_report_id, activated_by, activated_at, release_note) "
            "VALUES (?, ?, ?, ?, 'rev', '{}', 'sha256:a', 'sha256:c', 'sha256:d', '{}', 'sr', 'u_publisher', ?, "
            "'Faster contract checks')",
            (release_id, team, subagent_id, sequence, at),
        )
        db.execute(
            "INSERT INTO team_subagent_release_event (id, team_id, subagent_id, release_id, event_type, "
            "actor_user_id, payload_json, created_at) VALUES (?, ?, ?, ?, 'release.activated', 'u_publisher', '{}', ?)",
            (f"are_{release_id}", team, subagent_id, release_id, at),
        )


def _use(core: Path, turn_id: str, agent_id: str, at: str, *, user: str = "u1", refs: str = "[]") -> None:
    with _execution(core) as db:
        _send(db, turn_id, f"s_{turn_id}", at, user=user, refs=refs)
    with _seeded(core, "execution", "turn_agent_binding") as db:
        db.execute(
            "INSERT INTO turn_agent_binding (turn_id, team_id, user_id, requested_agent_id, agent_source_kind, "
            "revision_ref, binding_source, capability_fingerprint, policy_fingerprint, created_at) "
            "VALUES (?, 'team_1', ?, ?, 'team', 'arv_1', 'mention', 'sha256:c', 'sha256:p', ?)",
            (turn_id, user, agent_id, at),
        )


async def _versions(core: Path, user: str = "u1") -> list[records.AgentRelease]:
    return await records.agent_new_versions(core, team_id="team_1", user_id=user, used_since=SINCE_90D, released_since=SINCE_14D)


async def test_new_agent_version_appears_for_people_who_used_it_and_leaves_after_use(core: Path) -> None:
    refs = '[{"fileId": "art_contract", "filename": "contract.pdf", "size": 10, "mime": "application/pdf"}]'
    _use(core, "t_use_1", "osa_contract", "2026-11-20T08:00:00+00:00")
    _use(core, "t_use_2", "osa_contract", "2026-11-26T08:00:00+00:00", refs=refs)
    _release(core, "osa_contract", 1, "2026-09-01T08:00:00+00:00")
    _release(core, "osa_contract", 2, "2026-12-05T08:00:00+00:00")
    # A first release is not a new version; an old release is outside the 14 days; an unused Agent is not shown.
    _use(core, "t_use_first", "osa_first", "2026-11-20T08:00:00+00:00")
    _release(core, "osa_first", 1, "2026-12-05T08:00:00+00:00")
    _use(core, "t_use_old", "osa_old", "2026-10-20T08:00:00+00:00")
    _release(core, "osa_old", 2, "2026-11-01T08:00:00+00:00")
    _release(core, "osa_unused", 2, "2026-12-05T08:00:00+00:00")

    [found] = await _versions(core)
    assert (found.subagent_id, found.sequence, found.uses) == ("osa_contract", 2, 2)
    assert (found.agent_name, found.publisher_user_id, found.release_note) == (
        "Agent osa_contract",
        "u_publisher",
        "Faster contract checks",
    )
    assert found.last_used_at == "2026-11-26T08:00:00+00:00"
    assert found.last_turn_id == "t_use_2"
    assert await records.turn_attachment_refs(core, user_id="u1", turn_id="t_use_2") == [
        {"fileId": "art_contract", "filename": "contract.pdf", "size": 10, "mime": "application/pdf"}
    ]
    assert await _versions(core, user="u2") == []

    _use(core, "t_use_after", "osa_contract", "2026-12-06T08:00:00+00:00")
    assert await _versions(core) == []


async def test_done_needs_the_readers_own_send(core: Path) -> None:
    with _execution(core) as db:
        _send(db, "t_mine", "s_1", "2026-12-12T08:00:00+00:00")
        _send(db, "t_theirs", "s_2", "2026-12-12T08:00:00+00:00", user="u2")
        _turn(db, "t_scheduled", "s_3", "2026-12-12T08:00:00+00:00")
    assert await records.human_send_turn(core, user_id="u1", turn_id="t_mine") == ("s_1", "2026-12-12T08:00:00+00:00")
    assert await records.human_send_turn(core, user_id="u1", turn_id="t_theirs") is None
    assert await records.human_send_turn(core, user_id="u1", turn_id="t_scheduled") is None


def _candidate(key: str, item_type: str, at: str, *objects: str, refs: tuple[str, ...] = ()) -> Candidate:
    return Candidate(
        key=key,
        item_type=item_type,  # type: ignore[arg-type]
        occurred_at=at,
        fact_code=item_type,
        params={},
        objects=frozenset(objects),
        refs=frozenset(refs),
    )


async def test_selection_ranks_by_tier_then_time_and_shows_newest_first() -> None:
    run_a = _candidate("run:a", "scheduled_result", "2026-12-10", "job:a", refs=("job:a", "session:s_a"))
    run_b = _candidate("run:b", "scheduled_result", "2026-12-11", "job:b")
    release = _candidate("release:osa_1:2", "agent_new_version", "2026-12-12", "agent:osa_1")
    repeat = _candidate("repeat:agent:osa_2", "repeat_task", "2026-12-12", "agent:osa_2", "session:s_x")
    output = _candidate("output:s_x", "continue_output", "2026-12-12", "session:s_x")
    shared = _candidate("share:artifact:art_1:n_1", "shared_to_you", "2026-12-09", "file:art_1")

    ranked = rank_candidates([run_a, run_b, release, repeat, output, shared], excluded_refs=(), dismissed_keys=(), states={})
    # Sent to you first, then changes, then habits; a repeated task beats an output about the same work.
    assert [item.key for item in ranked] == ["run:b", "run:a", "share:artifact:art_1:n_1", "release:osa_1:2", "repeat:agent:osa_2"]
    # Without model text only the fixed-label types show, one per type, newest first.
    outcome = await choose_with_text(ranked, locale="en-US", cached={}, write=None)
    assert [(item.candidate.key, item.text) for item in outcome.items] == [("release:osa_1:2", None), ("run:b", None)]
    assert outcome.calls == 0


def test_selection_drops_finished_dismissed_and_already_shown_work() -> None:
    run_a = _candidate("run:a", "scheduled_result", "2026-12-10", "job:a", refs=("job:a",))
    run_b = _candidate("run:b", "scheduled_result", "2026-12-11", "job:b", refs=("session:s_b",))
    release = _candidate("release:osa_1:2", "agent_new_version", "2026-12-12", "agent:osa_1")
    done = SimpleNamespace(done_at="2026-12-12", dismissed_at=None)
    ranked = rank_candidates(
        [run_a, run_b, release],
        excluded_refs={"session:s_b"},
        dismissed_keys={"release:osa_1:2"},
        states={"run:a": done},  # type: ignore[dict-item]
    )
    assert ranked == []


def test_action_keys_name_their_type() -> None:
    assert item_type_for_key("run:sjr_1") == "scheduled_result"
    assert item_type_for_key("release:osa_1:2") == "agent_new_version"
    assert item_type_for_key("repeat:skill:x") == "repeat_task"
    assert item_type_for_key("run:") is None
    assert item_type_for_key("bogus:1") is None
    assert item_type_for_key("run") is None


SINCE_7D = "2026-12-05T08:00:00+00:00"


def _session(db: sqlite3.Connection, session_id: str, title: str, *, user: str = "u1", workspace: str = "ws_1", deleted: bool = False) -> None:
    db.execute(
        "INSERT INTO sessions (id, workspace_id, user_id, title, started_at, last_active_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (
            session_id,
            workspace,
            user,
            title,
            "2026-11-01T00:00:00+00:00",
            "2026-12-01T00:00:00+00:00",
            "2026-12-02T00:00:00+00:00" if deleted else None,
        ),
    )


def _share(db: sqlite3.Connection, notification_id: str, kind: str, resource_id: str, at: str, *, recipient: str = "u1") -> None:
    db.execute(
        "INSERT INTO notification_items (id, team_id, category, type, priority, title, subject_type, subject_id, actor_user_id, "
        "action_url, metadata_json, dedupe_key, state, created_at, updated_at) "
        "VALUES (?, 'team_1', 'share', 'content_shared', 'p2', 't', ?, ?, 'u_sharer', '/x', ?, ?, 'open', ?, ?)",
        (notification_id, kind, resource_id, f'{{"resourceLabel": "Label {resource_id}"}}', notification_id, at, at),
    )
    db.execute(
        "INSERT INTO notification_recipients (notification_id, user_id, role, delivered_at) VALUES (?, ?, 'recipient', ?)",
        (notification_id, recipient, at),
    )


async def test_shares_to_the_reader_list_pages_and_reports_newest_first(core: Path) -> None:
    with _open(core, "notifications") as db:
        _share(db, "n_page", "artifact", "art_root", "2026-12-10T08:00:00+00:00")
        _share(db, "n_report", "report", "s_report", "2026-12-11T08:00:00+00:00")
        _share(db, "n_agent", "team_subagent", "osa_1", "2026-12-11T09:00:00+00:00")
        _share(db, "n_old", "artifact", "art_old", "2026-12-01T08:00:00+00:00")
        _share(db, "n_other", "artifact", "art_other", "2026-12-11T08:00:00+00:00", recipient="u2")
    found = await records.shared_to_you(core, user_id="u1", since=SINCE_7D)
    assert [(item.notification_id, item.kind, item.resource_id, item.label) for item in found] == [
        ("n_report", "report", "s_report", "Label s_report"),
        ("n_page", "artifact", "art_root", "Label art_root"),
    ]


async def test_space_uploads_are_other_peoples_live_space_files(core: Path) -> None:
    rows = [
        ("f_1", "art_1", "a.pdf", "space", "ws_1", "u2", "2026-12-10T08:00:00+00:00", None),
        ("f_2", "art_2", "b.pdf", "space", "ws_1", "u2", "2026-12-10T09:00:00+00:00", None),
        ("f_mine", "art_3", "c.pdf", "space", "ws_1", "u1", "2026-12-10T09:00:00+00:00", None),
        ("f_deleted", "art_4", "d.pdf", "space", "ws_1", "u2", "2026-12-10T09:00:00+00:00", "2026-12-11T00:00:00+00:00"),
        ("f_personal", "art_5", "e.pdf", "personal", "ws_1", "u2", "2026-12-10T09:00:00+00:00", None),
        ("f_other_space", "art_6", "f.pdf", "space", "ws_2", "u2", "2026-12-10T09:00:00+00:00", None),
        ("f_old", "art_7", "g.pdf", "space", "ws_1", "u2", "2026-12-01T09:00:00+00:00", None),
    ]
    with _open(core, "files") as db:
        for file_id, artifact_id, name, scope, workspace, uploader, at, deleted in rows:
            db.execute(
                "INSERT INTO kb_files (file_id, artifact_id, filename, mime_type, size_bytes, scope, scope_id, workspace_id, team_id, "
                "uploaded_by, uploaded_at, soft_deleted_at) VALUES (?, ?, ?, 'application/pdf', 1, ?, ?, ?, 'team_1', ?, ?, ?)",
                (file_id, artifact_id, name, scope, workspace, workspace, uploader, at, deleted),
            )
    found = await records.space_uploads(core, workspace_ids=["ws_1"], user_id="u1", since=SINCE_7D)
    assert [item.file_id for item in found] == ["f_2", "f_1"]


async def test_repeated_uses_need_three_human_sends_over_three_weeks(core: Path) -> None:
    skill = '[{"id":"sk_1","kind":"skill","source_kind":"user","version":"sha256:' + "a" * 64 + '"}]'
    for turn_id, at in [("t_a1", "2026-10-01T08:00:00+00:00"), ("t_a2", "2026-10-20T08:00:00+00:00"), ("t_a3", "2026-11-01T08:00:00+00:00")]:
        _use(core, turn_id, "osa_a", at)
    # Three sends within two weeks are not a habit yet.
    for turn_id, at in [("t_b1", "2026-11-20T08:00:00+00:00"), ("t_b2", "2026-11-25T08:00:00+00:00"), ("t_b3", "2026-11-30T08:00:00+00:00")]:
        _use(core, turn_id, "analyst", at)
    with _execution(core) as db:
        for turn_id, at in [("t_k1", "2026-10-02T08:00:00+00:00"), ("t_k2", "2026-10-30T08:00:00+00:00"), ("t_k3", "2026-11-28T08:00:00+00:00")]:
            _send(db, turn_id, "s_k", at, text=f"refresh {turn_id}", skills=skill)
    found = {(use.kind, use.ref_id): use for use in await records.repeated_uses(core, user_id="u1", since=SINCE_90D)}
    assert set(found) == {("agent", "osa_a"), ("skill", "sk_1")}
    agent = found[("agent", "osa_a")]
    assert (agent.count, agent.first_at, agent.last_at, agent.latest_session_id) == (
        3,
        "2026-10-01T08:00:00+00:00",
        "2026-11-01T08:00:00+00:00",
        "s_t_a3",
    )
    assert agent.session_ids == {"s_t_a1", "s_t_a2", "s_t_a3"}
    assert found[("skill", "sk_1")].requests == ("refresh t_k3", "refresh t_k2", "refresh t_k1")


def _artifact(db: sqlite3.Connection, artifact_id: str, turn_id: str, at: str, *, kind: str = "deliverable", user: str = "u1") -> None:
    db.execute(
        "INSERT INTO artifacts (id, filename, mime, size, source, path, created_by, created_at, kind, status, created_by_turn) "
        "VALUES (?, ?, 'application/pdf', 1, 'sandbox', ?, ?, ?, ?, 'ready', ?)",
        (artifact_id, f"{artifact_id}.pdf", f"/tmp/{artifact_id}", user, at, kind, turn_id),
    )


async def test_recent_outputs_keep_the_newest_delivered_file_per_conversation(core: Path) -> None:
    with _execution(core) as db:
        _session(db, "s_deck", "QBR deck")
        _turn(db, "t_deck1", "s_deck", "2026-12-05T08:00:00+00:00")
        _turn(db, "t_deck2", "s_deck", "2026-12-06T08:00:00+00:00")
        _session(db, "s_followed", "Followed")
        _turn(db, "t_followed", "s_followed", "2026-12-06T08:00:00+00:00")
        _send(db, "t_followed_send", "s_followed", "2026-12-07T08:00:00+00:00")
        _session(db, "s_deleted", "Deleted", deleted=True)
        _turn(db, "t_deleted", "s_deleted", "2026-12-06T08:00:00+00:00")
        _session(db, "s_job", "Scheduled")
        _job(db, "job_x")
        _run(db, "run_x", "job_x", "2026-12-06T08:00:00+00:00")
        _session(db, "s_draft", "Drafts")
        _turn(db, "t_draft", "s_draft", "2026-12-06T08:00:00+00:00")
    with _open(core, "content") as db:
        _artifact(db, "art_deck1", "t_deck1", "2026-12-05T08:00:00.123456+00:00")
        _artifact(db, "art_deck2", "t_deck2", "2026-12-06T08:00:00.123456+00:00")
        _artifact(db, "art_followed", "t_followed", "2026-12-06T08:00:00+00:00")
        _artifact(db, "art_deleted_session", "t_deleted", "2026-12-06T08:00:00+00:00")
        _artifact(db, "art_job", "t_run_x", "2026-12-06T08:00:00+00:00")
        _artifact(db, "art_upload", "t_draft", "2026-12-06T08:00:00+00:00", kind="user_upload")
        _artifact(db, "art_process", "t_draft", "2026-12-06T09:00:00+00:00")
        db.execute(
            "INSERT INTO process_files (artifact_id, turn_id, filename, reason, purge_after) "
            "VALUES ('art_process', 't_draft', 'art_process.pdf', 'superseded', '2026-12-20T00:00:00+00:00')"
        )
    found = await records.recent_outputs(core, user_id="u1", workspace_ids=["ws_1"], since=SINCE_14D)
    assert [(item.artifact_id, item.session_id) for item in found] == [("art_deck2", "s_deck")]


def test_a_repeated_task_wins_over_an_output_of_the_same_work() -> None:
    repeat = Candidate("repeat:agent:osa_a", "repeat_task", "2026-12-01", "repeat_task", {}, frozenset({"agent:osa_a", "session:s_1"}))
    output = Candidate("output:art_1", "continue_output", "2026-12-10", "continue_output", {}, frozenset({"session:s_1"}))
    other = Candidate("output:art_2", "continue_output", "2026-12-09", "continue_output", {}, frozenset({"session:s_2"}))
    ranked = rank_candidates([output, other, repeat], excluded_refs=(), dismissed_keys=(), states={})
    # The output of the repeated work is dropped; within a tier the newer item comes first.
    assert [item.key for item in ranked] == ["output:art_2", "repeat:agent:osa_a"]
