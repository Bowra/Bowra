"""Source-policy admission, retained readers and preservation at the original writer."""

from __future__ import annotations

import json
import sqlite3
from unittest.mock import AsyncMock

import pytest
from bowhead_core.agent_eval_product import AgentEvalReleaseGate
from bowhead_core.agent_execution_binding import AgentExecutionBindingError, AgentExecutionBindingStore
from bowhead_core.agent_knowledge_policy import KnowledgeAccessError, require_supported_knowledge_access
from bowhead_core.agent_revision_store import AgentAudience, AgentRevisionStore
from bowhead_core.subagent import PROFILES, _materialize_system_profile_snapshot, _system_profile_snapshot, _team_revision_projection
from test_agent_execution_binding import _create_team_agent, _insert_release, _setup
from test_agent_revision_store import _Clock, _db, _definition, _listing, _seed, _seed_eval_workspace, _Validator

_SELECTED = {"schema_version": 1, "mode": "selected_files", "file_ids": ["kbf_private"]}


@pytest.mark.parametrize(
    "policy",
    [
        None,
        {},
        {**_SELECTED, "schema_version": 2},
        "invalid",
        {**_SELECTED, "file_ids": None},
        {**_SELECTED, "file_ids": ["kbf_a", "kbf_a"]},
        {**_SELECTED, "defaults": {"top_k": True}},
        {**_SELECTED, "unknown": True},
    ],
)
def test_invalid_policy_never_becomes_legacy(policy):
    with pytest.raises(KnowledgeAccessError):
        require_supported_knowledge_access({"knowledge_access": policy})


@pytest.mark.parametrize("policy", [_SELECTED, {**_SELECTED, "file_ids": []}, {"schema_version": 1, "mode": "context_readable"}])
@pytest.mark.asyncio
async def test_original_writer_saves_canonical_policy_and_prevents_omission(tmp_path, monkeypatch, policy):
    monkeypatch.setenv("FEATURE_KNOWLEDGE_SOURCE_BINDINGS", "1")
    db_path = _db(tmp_path)
    _seed(db_path)
    validator = AsyncMock(return_value=True)
    store = AgentRevisionStore(str(db_path), validator=_Validator(), clock=_Clock(), knowledge_source_validator=validator)
    arguments = {
        "team_id": "team_release",
        "agent_id": "osa_release",
        "actor_user_id": "user_owner",
        "listing": _listing(),
        "audience": AgentAudience("private"),
    }
    working = await store.save_working_copy(**arguments, definition={**_definition(), "knowledge_access": policy}, expected_row_version=None)
    with pytest.raises(KnowledgeAccessError, match="preservation_required"):
        await store.save_working_copy(**arguments, definition=_definition(), expected_row_version=working.row_version)
    with sqlite3.connect(db_path) as db:
        saved = json.loads(db.execute("SELECT definition_json FROM team_subagent_working_copy WHERE id=?", (working.id,)).fetchone()[0])
    assert saved["knowledge_access"] == policy
    if policy.get("file_ids"):
        validator.assert_awaited_once_with(("kbf_private",), "team_release", "user_owner")
    monkeypatch.setenv("FEATURE_KNOWLEDGE_SOURCE_BINDINGS", "0")
    assert require_supported_knowledge_access(saved).canonical_value() == policy
    with pytest.raises(KnowledgeAccessError, match="admission_closed"):
        await store.save_working_copy(**arguments, definition=saved, expected_row_version=working.row_version)


@pytest.mark.asyncio
async def test_original_writer_checks_selected_knowledge_bases_with_one_generic_error(tmp_path, monkeypatch):
    from bowhead_core.agent_knowledge_policy import KnowledgeAccessError as Refusal

    monkeypatch.setenv("FEATURE_KNOWLEDGE_SOURCE_BINDINGS", "1")
    monkeypatch.setenv("FEATURE_KNOWLEDGE_BASES", "1")
    import importlib

    db_path = _db(tmp_path)
    _seed(db_path)
    knowledge_bases = importlib.import_module("bowhead_core.migrations.versions.0239_knowledge_bases")
    with sqlite3.connect(db_path) as db:
        # The legacy fixture predates knowledge bases; the writer admits the mode only from that revision on.
        db.execute("UPDATE alembic_version SET version_num=?", (knowledge_bases.revision,))
    selected = {"schema_version": 2, "mode": "selected_knowledge_bases", "knowledge_base_ids": ["kbase_" + "b" * 24, "kbase_" + "a" * 24]}
    validator = AsyncMock(return_value=None)
    store = AgentRevisionStore(str(db_path), validator=_Validator(), clock=_Clock(), knowledge_base_validator=validator)
    arguments = {
        "team_id": "team_release",
        "agent_id": "osa_release",
        "actor_user_id": "user_owner",
        "listing": _listing(),
        "audience": AgentAudience("private"),
    }
    working = await store.save_working_copy(**arguments, definition={**_definition(), "knowledge_access": selected}, expected_row_version=None)
    validator.assert_awaited_once_with(("kbase_" + "a" * 24, "kbase_" + "b" * 24), "team_release", "user_owner")
    with sqlite3.connect(db_path) as db:
        saved = json.loads(db.execute("SELECT definition_json FROM team_subagent_working_copy WHERE id=?", (working.id,)).fetchone()[0])
    assert saved["knowledge_access"]["knowledge_base_ids"] == sorted(selected["knowledge_base_ids"])
    # Unknown and unusable IDs read the same: the validator's one generic error, naming the field.
    # Only the added knowledge base is checked; the saved ones are not checked again.
    validator.side_effect = Refusal("agent_knowledge_base_unavailable")
    added = "kbase_" + "c" * 24
    with_added = {**saved, "knowledge_access": {**selected, "knowledge_base_ids": [*selected["knowledge_base_ids"], added]}}
    with pytest.raises(KnowledgeAccessError) as caught:
        await store.save_working_copy(**arguments, definition=with_added, expected_row_version=working.row_version)
    validator.assert_awaited_with((added,), "team_release", "user_owner")
    assert caught.value.code == "agent_knowledge_base_unavailable"
    assert caught.value.details["field"] == "knowledge_access.knowledge_base_ids"
    assert "kbase_" not in json.dumps(caught.value.details)
    # Switch off: the saved policy is refused before the validator runs, and never widened.
    validator.reset_mock()
    monkeypatch.setenv("FEATURE_KNOWLEDGE_BASES", "0")
    with pytest.raises(KnowledgeAccessError, match="agent_knowledge_bases_disabled"):
        await store.save_working_copy(**arguments, definition=saved, expected_row_version=working.row_version)
    validator.assert_not_awaited()
    # Without a validator nothing new can be checked, so nothing new is accepted.
    monkeypatch.setenv("FEATURE_KNOWLEDGE_BASES", "1")
    unchecked = AgentRevisionStore(str(db_path), validator=_Validator(), clock=_Clock())
    with pytest.raises(KnowledgeAccessError, match="agent_knowledge_base_unavailable"):
        await unchecked.save_working_copy(**arguments, definition=with_added, expected_row_version=working.row_version)


def _use_knowledge_base_revision(db_path, *, live_policy: dict | None = None) -> None:
    """Admit knowledge bases (revision 0239) and, optionally, give the seeded live release a source policy."""
    import importlib

    knowledge_bases = importlib.import_module("bowhead_core.migrations.versions.0239_knowledge_bases")
    with sqlite3.connect(db_path) as db:
        db.execute("UPDATE alembic_version SET version_num=?", (knowledge_bases.revision,))
        if live_policy is not None:
            # Revisions are immutable; the seed's live revision is rewritten with its guards lifted for the edit.
            guards = db.execute("SELECT name, sql FROM sqlite_master WHERE type='trigger' AND tbl_name='team_subagent_revision'").fetchall()
            for name, _ in guards:
                db.execute(f'DROP TRIGGER "{name}"')
            definition = json.loads(db.execute("SELECT definition_json FROM team_subagent_revision WHERE id='arv_initial'").fetchone()[0])
            db.execute(
                "UPDATE team_subagent_revision SET definition_json=? WHERE id='arv_initial'",
                (json.dumps({**definition, "knowledge_access": live_policy}, sort_keys=True, separators=(",", ":")),),
            )
            for _, sql in guards:
                db.execute(sql)


@pytest.mark.asyncio
async def test_a_saved_knowledge_base_the_owner_lost_never_blocks_unrelated_saves_or_preparation(tmp_path, monkeypatch):
    """Only additions are checked: a stale saved knowledge base stays (runs drop it), while adding one is still refused."""
    from bowhead_core.agent_knowledge_policy import KnowledgeAccessError as Refusal

    monkeypatch.setenv("FEATURE_KNOWLEDGE_SOURCE_BINDINGS", "1")
    monkeypatch.setenv("FEATURE_KNOWLEDGE_BASES", "1")
    db_path = _db(tmp_path)
    _seed(db_path)
    _seed_eval_workspace(db_path)
    stale, added = "kbase_" + "a" * 24, "kbase_" + "c" * 24
    live_policy = {"schema_version": 2, "mode": "selected_knowledge_bases", "knowledge_base_ids": [stale]}
    _use_knowledge_base_revision(db_path, live_policy=live_policy)
    # The owner can use none of them any more: every check is refused.
    validator = AsyncMock(side_effect=Refusal("agent_knowledge_base_unavailable"))
    store = AgentRevisionStore(
        str(db_path), validator=_Validator(), eval_gate=AgentEvalReleaseGate(), clock=_Clock(), knowledge_base_validator=validator
    )
    arguments = {"team_id": "team_release", "agent_id": "osa_release", "actor_user_id": "user_owner", "audience": AgentAudience("private")}
    # The first draft is compared with the live release, later ones with the saved draft.
    working = await store.save_working_copy(
        **arguments, definition={**_definition("First edit."), "knowledge_access": live_policy}, listing=_listing(), expected_row_version=None
    )
    working = await store.save_working_copy(
        **arguments,
        definition={**_definition("Second edit."), "knowledge_access": live_policy},
        listing=_listing("Renamed Agent"),
        expected_row_version=working.row_version,
    )
    validator.assert_not_awaited()
    with pytest.raises(KnowledgeAccessError) as caught:
        await store.save_working_copy(
            **arguments,
            definition={**_definition("Second edit."), "knowledge_access": {**live_policy, "knowledge_base_ids": [stale, added]}},
            listing=_listing("Renamed Agent"),
            expected_row_version=working.row_version,
        )
    assert caught.value.code == "agent_knowledge_base_unavailable"
    assert caught.value.details["field"] == "knowledge_access.knowledge_base_ids"
    validator.assert_awaited_once_with((added,), "team_release", "user_owner")
    validator.reset_mock()
    # Preparing a release compares with the live release, which already has the stale knowledge base.
    prepared = await store.prepare_working_copy(
        team_id="team_release",
        agent_id="osa_release",
        actor_user_id="user_owner",
        expected_working_copy_id=working.id,
        expected_working_copy_version=working.row_version,
        expected_eval_policy_revision_id=None,
        workspace_id="ws_eval",
        idempotency_key="stale-knowledge-base",
        release_note="Rename only",
    )
    assert prepared.state == "prepared"
    validator.assert_not_awaited()
    with sqlite3.connect(db_path) as db:
        saved = json.loads(db.execute("SELECT definition_json FROM team_subagent_working_copy WHERE id=?", (working.id,)).fetchone()[0])
    assert saved["knowledge_access"]["knowledge_base_ids"] == [stale]


@pytest.mark.asyncio
async def test_a_saved_file_the_owner_lost_never_blocks_unrelated_saves(tmp_path, monkeypatch):
    monkeypatch.setenv("FEATURE_KNOWLEDGE_SOURCE_BINDINGS", "1")
    db_path = _db(tmp_path)
    _seed(db_path)
    _use_knowledge_base_revision(db_path, live_policy=_SELECTED)
    validator = AsyncMock(return_value=False)
    store = AgentRevisionStore(str(db_path), validator=_Validator(), clock=_Clock(), knowledge_source_validator=validator)
    arguments = {"team_id": "team_release", "agent_id": "osa_release", "actor_user_id": "user_owner", "audience": AgentAudience("private")}
    working = await store.save_working_copy(
        **arguments, definition={**_definition("Unrelated edit."), "knowledge_access": _SELECTED}, listing=_listing(), expected_row_version=None
    )
    validator.assert_not_awaited()
    with pytest.raises(KnowledgeAccessError) as caught:
        await store.save_working_copy(
            **arguments,
            definition={**_definition("Unrelated edit."), "knowledge_access": {**_SELECTED, "file_ids": ["kbf_added", "kbf_private"]}},
            listing=_listing(),
            expected_row_version=working.row_version,
        )
    assert caught.value.code == "agent_knowledge_source_unavailable"
    assert caught.value.details["field"] == "knowledge_access.file_ids"
    validator.assert_awaited_once_with(("kbf_added",), "team_release", "user_owner")


@pytest.mark.parametrize(
    ("previous", "policy", "files", "bases"),
    [
        # No baseline, or one without a policy: everything is checked, and a newly chosen mode with nothing selected still is.
        (None, {"schema_version": 1, "mode": "selected_files", "file_ids": ["kbf_a"]}, ("kbf_a",), None),
        ({}, {"schema_version": 2, "mode": "selected_knowledge_bases", "knowledge_base_ids": []}, (), ()),
        # Leaving selected files for knowledge bases checks every knowledge base.
        (
            _SELECTED,
            {"schema_version": 2, "mode": "selected_knowledge_bases", "knowledge_base_ids": ["kbase_" + "a" * 24]},
            (),
            ("kbase_" + "a" * 24,),
        ),
        # Kept or removed selections need no check.
        (
            {"schema_version": 2, "mode": "selected_knowledge_bases", "knowledge_base_ids": ["kbase_" + "a" * 24, "kbase_" + "b" * 24]},
            {"schema_version": 2, "mode": "selected_knowledge_bases", "knowledge_base_ids": ["kbase_" + "b" * 24]},
            (),
            None,
        ),
        ({**_SELECTED, "file_ids": ["kbf_a", "kbf_b"]}, {**_SELECTED, "file_ids": ["kbf_c", "kbf_a"]}, ("kbf_c",), None),
        # An unreadable baseline protects nothing.
        ({"schema_version": 9}, _SELECTED, ("kbf_private",), None),
    ],
)
def test_only_selections_the_saved_baseline_lacks_are_checked(previous, policy, files, bases):
    from bowhead_core.agent_knowledge_policy import knowledge_selection_checks

    baseline = None if previous is None else {"knowledge_access": previous} if previous else {}
    checks = knowledge_selection_checks(baseline, require_supported_knowledge_access({"knowledge_access": policy}))
    assert (checks.file_ids, checks.knowledge_base_ids) == (files, bases)


@pytest.mark.asyncio
async def test_draft_save_checks_selected_knowledge_bases_before_taking_the_writer_lock(tmp_path, monkeypatch):
    """The validator reads other stores, so a draft save runs it before BEGIN IMMEDIATE (and only once)."""
    import importlib

    monkeypatch.setenv("FEATURE_KNOWLEDGE_SOURCE_BINDINGS", "1")
    monkeypatch.setenv("FEATURE_KNOWLEDGE_BASES", "1")
    db_path = _db(tmp_path)
    _seed(db_path)
    knowledge_bases = importlib.import_module("bowhead_core.migrations.versions.0239_knowledge_bases")
    with sqlite3.connect(db_path) as db:
        db.execute("UPDATE alembic_version SET version_num=?", (knowledge_bases.revision,))
    lock_free: list[bool] = []
    store: AgentRevisionStore

    async def validator(_ids, _team_id, _actor_user_id) -> None:
        # Another writer can take the lock right now only if the save does not hold it.
        probe = sqlite3.connect(store.db_path, timeout=0)
        try:
            probe.execute("BEGIN IMMEDIATE")
            probe.execute("ROLLBACK")
            lock_free.append(True)
        except sqlite3.OperationalError:
            lock_free.append(False)
        finally:
            probe.close()

    store = AgentRevisionStore(str(db_path), validator=_Validator(), clock=_Clock(), knowledge_base_validator=validator)
    selected = {"schema_version": 2, "mode": "selected_knowledge_bases", "knowledge_base_ids": ["kbase_" + "a" * 24]}
    await store.save_working_copy(
        team_id="team_release",
        agent_id="osa_release",
        actor_user_id="user_owner",
        listing=_listing(),
        audience=AgentAudience("private"),
        definition={**_definition(), "knowledge_access": selected},
        expected_row_version=None,
    )
    assert lock_free == [True]


@pytest.mark.asyncio
async def test_preparation_rechecks_current_file_access_before_freezing(tmp_path, monkeypatch):
    monkeypatch.setenv("FEATURE_KNOWLEDGE_SOURCE_BINDINGS", "1")
    db_path = _db(tmp_path)
    _seed(db_path)
    _seed_eval_workspace(db_path)
    validator = AsyncMock(return_value=True)
    store = AgentRevisionStore(str(db_path), validator=_Validator(), clock=_Clock(), knowledge_source_validator=validator)
    working = await store.save_working_copy(
        team_id="team_release",
        agent_id="osa_release",
        actor_user_id="user_owner",
        definition={**_definition(), "knowledge_access": _SELECTED},
        listing=_listing(),
        audience=AgentAudience("private"),
        expected_row_version=None,
    )
    validator.return_value = False
    with pytest.raises(KnowledgeAccessError, match="source_unavailable"):
        await store.prepare_working_copy(
            team_id="team_release",
            agent_id="osa_release",
            actor_user_id="user_owner",
            expected_working_copy_id=working.id,
            expected_working_copy_version=working.row_version,
            expected_eval_policy_revision_id=None,
            workspace_id="ws_eval",
            idempotency_key="restricted-draft",
            release_note="Restrict knowledge sources",
        )
    with sqlite3.connect(db_path) as db:
        assert db.execute("SELECT COUNT(*) FROM team_subagent_release_candidate").fetchone()[0] == 0


@pytest.mark.asyncio
async def test_exact_admission_gate_closes_without_erasing_retained_binding(tmp_path, monkeypatch):
    fixture = await _setup(tmp_path)
    await _create_team_agent(fixture)
    await _insert_release(fixture, sequence=2, prompt="Read selected knowledge.", definition_overrides={"knowledge_access": _SELECTED})
    store = AgentExecutionBindingStore(fixture.db_path)
    args = {
        "team_id": fixture.team_id,
        "user_id": fixture.member_id,
        "turn_id": fixture.turn_id,
        "profile_name": "exact-agent",
        "dispatch_key": "restricted",
    }
    monkeypatch.setenv("FEATURE_KNOWLEDGE_SOURCE_BINDINGS", "0")
    with pytest.raises(AgentExecutionBindingError, match="admission_closed"):
        await store.admit_team_execution(**args)
    monkeypatch.setenv("FEATURE_KNOWLEDGE_SOURCE_BINDINGS", "1")
    binding = await store.admit_team_execution(**args)
    monkeypatch.setenv("FEATURE_KNOWLEDGE_SOURCE_BINDINGS", "0")
    resumed = await store.admit_team_execution(**args)
    assert resumed.execution_id == binding.execution_id
    assert resumed.definition["knowledge_access"] == _SELECTED


@pytest.mark.asyncio
async def test_new_runs_of_a_knowledge_base_agent_are_refused_with_the_switch_off(tmp_path, monkeypatch):
    fixture = await _setup(tmp_path)
    await _create_team_agent(fixture)
    policy = {"schema_version": 2, "mode": "selected_knowledge_bases", "knowledge_base_ids": ["kbase_" + "a" * 24]}
    await _insert_release(fixture, sequence=2, prompt="Read selected knowledge bases.", definition_overrides={"knowledge_access": policy})
    store = AgentExecutionBindingStore(fixture.db_path)
    args = {
        "team_id": fixture.team_id,
        "user_id": fixture.member_id,
        "turn_id": fixture.turn_id,
        "profile_name": "exact-agent",
        "dispatch_key": "bases",
    }
    monkeypatch.setenv("FEATURE_KNOWLEDGE_SOURCE_BINDINGS", "1")
    monkeypatch.setenv("FEATURE_KNOWLEDGE_BASES", "0")
    with pytest.raises(KnowledgeAccessError) as caught:
        await store.admit_team_execution(**args)
    assert caught.value.code == "agent_knowledge_bases_disabled" and caught.value.details["field"] == "knowledge_access.mode"


@pytest.mark.parametrize("source_kind", ["system", "team"])
def test_profile_materialization_retains_policy(source_kind):
    if source_kind == "system":
        definition = {**_system_profile_snapshot(PROFILES["compute"]), "knowledge_access": _SELECTED}
        policy = _materialize_system_profile_snapshot(definition, expected_name="compute").knowledge_access
    else:
        policy = _team_revision_projection({**_definition(), "knowledge_access": _SELECTED}, _listing(), expected_name="release-agent")[
            "knowledge_access"
        ]
    assert policy.canonical_value() == _SELECTED


def test_review_distinguishes_source_broadening_from_retrieval_defaults():
    from bowhead_core.agent_knowledge_policy import knowledge_access_expanded

    original = {"knowledge_access": _SELECTED}
    assert knowledge_access_expanded(original, {"knowledge_access": {"schema_version": 1, "mode": "context_readable"}})
    assert not knowledge_access_expanded(original, {"knowledge_access": {**_SELECTED, "file_ids": []}})
    assert not knowledge_access_expanded(original, {"knowledge_access": {**_SELECTED, "defaults": {"top_k": 2}}})


@pytest.mark.parametrize("resolved_policy", [None, {"schema_version": 1, "mode": "context_readable"}])
def test_plugin_resolution_cannot_drop_or_broaden_authored_source_policy(resolved_policy):
    from bowhead_core.agent_execution_binding import _binding_from_rows

    resolved = _definition()
    if resolved_policy is not None:
        resolved["knowledge_access"] = resolved_policy
    execution = {"agent_source_kind": "team", "resolved_definition_json": json.dumps(resolved)}
    snapshot = {"definition_json": json.dumps({**_definition(), "knowledge_access": _SELECTED})}
    with pytest.raises(AgentExecutionBindingError, match="resolution_changed"):
        _binding_from_rows(execution, snapshot)


@pytest.mark.parametrize("value,expected", [(None, True), ("0", False), ("1", True)])
def test_knowledge_admission_defaults_on_and_supports_explicit_shutdown(monkeypatch, value, expected):
    from bowhead_core.agent_knowledge_policy import source_bindings_enabled
    from bowhead_core.kb_search_budget import knowledge_direct_use_enabled

    for flag in ("FEATURE_KNOWLEDGE_PLUGIN_DIRECT_USE", "FEATURE_KNOWLEDGE_SOURCE_BINDINGS"):
        if value is None:
            monkeypatch.delenv(flag, raising=False)
        else:
            monkeypatch.setenv(flag, value)
    assert source_bindings_enabled() is expected
    assert knowledge_direct_use_enabled() is expected
