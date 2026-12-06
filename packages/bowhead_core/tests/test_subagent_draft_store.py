from __future__ import annotations

import sqlite3
from dataclasses import replace
from datetime import UTC, datetime, timedelta

import pytest
from bowhead_core.subagent_draft_store import (
    REQUEST_LEASE_SECONDS,
    DraftClaimOutcome,
    SubagentDraftCreate,
    SubagentDraftIdempotencyConflictError,
    SubagentDraftSchemaUnsupportedError,
    SubagentDraftStore,
    SubagentDraftVersionConflictError,
)
from bowhead_core.team_subagent_store import (
    TeamSubagentNameConflictError,
    TeamSubagentStore,
)
from bowhead_core.user_store import TeamSubagent


class FakeClock:
    def __init__(self, value: datetime) -> None:
        self.value = value

    def now(self) -> datetime:
        return self.value


@pytest.mark.asyncio
async def test_a_new_definition_suggestion_replaces_the_drafts_earlier_pending_ones(migrated_legacy_core_db) -> None:
    clock = FakeClock(datetime(2026, 9, 27, 1, 0, tzinfo=UTC))
    store = SubagentDraftStore(str(migrated_legacy_core_db), hmac_key=b"m" * 32, clock=clock)

    async def manual(key: str) -> str:
        draft = await store.create_manual_draft(
            team_id="team_a", owner_user_id="user_a", workspace_id="ws_a", locale="zh-CN", purpose="", idempotency_key=f"manual-{key}"
        )
        return draft.id

    async def suggest(draft_id: str, key: str, kind: str, name: str):
        claim = await store.claim_request(
            team_id="team_a", owner_user_id="user_a", idempotency_key=f"suggestion-{key}", request={"draft_id": draft_id, "key": key}
        )
        assert claim.outcome is DraftClaimOutcome.ACQUIRED
        clock.value += timedelta(seconds=1)
        return await store.record_canvas_suggestion(
            draft_id,
            team_id="team_a",
            owner_user_id="user_a",
            workspace_id="ws_a",
            request_key_hash=claim.idempotency_key_hash,
            lease_token=claim.lease_token,
            base_version=1,
            kind=kind,
            payload={"definition": {"name": name}, "changed_fields": ["name"]},
        )

    draft_id, other_id = await manual("draft-one"), await manual("draft-two")
    first = await suggest(draft_id, "first", "definition", "store-daily-report")
    question = await suggest(draft_id, "question", "clarification", "")
    elsewhere = await suggest(other_id, "elsewhere", "definition", "other-agent")
    assert first.replaced_suggestion_ids == ()
    latest = await suggest(draft_id, "latest", "definition", "contract-review")
    assert latest.replaced_suggestion_ids == (first.id,)

    pending = await store.list_canvas_suggestions(draft_id, team_id="team_a", owner_user_id="user_a", workspace_id="ws_a")
    # One current set of suggested fields; the open question stays.
    assert {item.id for item in pending} == {latest.id, question.id}
    replaced = await store.get_canvas_suggestion(draft_id, first.id, team_id="team_a", owner_user_id="user_a", workspace_id="ws_a")
    assert replaced is not None and replaced.status == "dismissed"
    # Another draft's suggestions are untouched.
    assert [item.id for item in await store.list_canvas_suggestions(other_id, team_id="team_a", owner_user_id="user_a", workspace_id="ws_a")] == [
        elsewhere.id
    ]


@pytest.mark.asyncio
async def test_canvas_generation_receipt_keeps_human_edits_and_applies_selected_fields(migrated_legacy_core_db) -> None:
    clock = FakeClock(datetime(2026, 9, 27, 1, 0, tzinfo=UTC))
    store = SubagentDraftStore(str(migrated_legacy_core_db), hmac_key=b"m" * 32, clock=clock)
    draft = await store.create_manual_draft(
        team_id="team_a",
        owner_user_id="user_a",
        workspace_id="ws_a",
        locale="zh-CN",
        purpose="分析销售",
        idempotency_key="manual-for-ai-task",
    )
    claim = await store.claim_request(
        team_id="team_a",
        owner_user_id="user_a",
        idempotency_key="ai-suggestion-request",
        request={"draft_id": draft.id, "base_version": 1},
    )
    assert claim.outcome is DraftClaimOutcome.ACQUIRED
    saved = await store.save_manual_draft(
        draft.id,
        team_id="team_a",
        owner_user_id="user_a",
        workspace_id="ws_a",
        expected_version=1,
        purpose="分析销售",
        definition={"name": "my-name", "description": "人工内容"},
        text_only_confirmed=False,
    )
    assert saved is not None and saved.row_version == 2
    suggestion = await store.record_canvas_suggestion(
        draft.id,
        team_id="team_a",
        owner_user_id="user_a",
        workspace_id="ws_a",
        request_key_hash=claim.idempotency_key_hash,
        lease_token=claim.lease_token,
        base_version=1,
        kind="definition",
        payload={"definition": {"name": "ai-name", "description": "AI 内容"}},
    )
    assert (await store.get_draft(draft.id, team_id="team_a", owner_user_id="user_a")).row_version == 2
    assert (
        await store.claim_request(
            team_id="team_a",
            owner_user_id="user_a",
            idempotency_key="ai-suggestion-request",
            request={"draft_id": draft.id, "base_version": 1},
        )
    ).outcome is DraftClaimOutcome.REPLAY
    assert (
        await store.get_canvas_suggestion_for_request(
            team_id="team_a",
            owner_user_id="user_a",
            workspace_id="ws_b",
            request_key_hash=claim.idempotency_key_hash,
        )
        is None
    )
    assert (
        await store.list_canvas_suggestions(
            draft.id,
            team_id="team_a",
            owner_user_id="user_a",
            workspace_id="ws_a",
        )
    )[0].id == suggestion.id
    applied, replayed = await store.apply_canvas_suggestion(
        draft.id,
        suggestion.id,
        team_id="team_a",
        owner_user_id="user_a",
        workspace_id="ws_a",
        expected_version=2,
        purpose="分析销售",
        definition={"name": "my-name", "description": "AI 内容"},
        selected_fields=["description"],
        mutation_id="11111111-1111-4111-8111-111111111111",
    )
    assert not replayed and applied.row_version == 3
    # A creation draft always reads with its only audience, even when the writer left it out.
    assert applied.definition == {"name": "my-name", "description": "AI 内容", "visibility": "creator_only"}
    repeated, replayed = await store.apply_canvas_suggestion(
        draft.id,
        suggestion.id,
        team_id="team_a",
        owner_user_id="user_a",
        workspace_id="ws_a",
        expected_version=2,
        purpose="分析销售",
        definition={"name": "my-name", "description": "AI 内容"},
        selected_fields=["description"],
        mutation_id="11111111-1111-4111-8111-111111111111",
    )
    assert replayed and repeated.id == draft.id
    assert (
        await store.list_canvas_suggestions(
            draft.id,
            team_id="team_a",
            owner_user_id="user_a",
            workspace_id="ws_a",
        )
        == []
    )
    second_claim = await store.claim_request(
        team_id="team_a",
        owner_user_id="user_a",
        idempotency_key="second-suggestion",
        request={"draft_id": draft.id, "base_version": 3},
    )
    second = await store.record_canvas_suggestion(
        draft.id,
        team_id="team_a",
        owner_user_id="user_a",
        workspace_id="ws_a",
        request_key_hash=second_claim.idempotency_key_hash,
        lease_token=second_claim.lease_token,
        base_version=3,
        kind="clarification",
        payload={"question": "Which report?"},
    )
    assert not await store.dismiss_canvas_suggestion(
        draft.id,
        second.id,
        team_id="team_a",
        owner_user_id="user_b",
        workspace_id="ws_a",
    )
    assert await store.dismiss_canvas_suggestion(
        draft.id,
        second.id,
        team_id="team_a",
        owner_user_id="user_a",
        workspace_id="ws_a",
    )
    assert (
        await store.list_canvas_suggestions(
            draft.id,
            team_id="team_a",
            owner_user_id="user_a",
            workspace_id="ws_a",
        )
        == []
    )
    assert (await store.get_draft(draft.id, team_id="team_a", owner_user_id="user_a")).row_version == 3


@pytest.mark.asyncio
async def test_manual_draft_is_space_bound_resumable_and_cas_saved(migrated_legacy_core_db) -> None:
    clock = FakeClock(datetime(2026, 9, 27, 1, 0, tzinfo=UTC))
    store = SubagentDraftStore(str(migrated_legacy_core_db), hmac_key=b"m" * 32, clock=clock)
    draft = await store.create_manual_draft(
        team_id="team_a",
        owner_user_id="user_a",
        workspace_id="ws_a",
        locale="zh-CN",
        purpose="只总结文本",
        idempotency_key="manual-first-task",
    )
    assert draft.status == "editing"
    assert draft.workspace_id == "ws_a"
    assert draft.definition is None
    assert (
        await store.create_manual_draft(
            team_id="team_a",
            owner_user_id="user_a",
            workspace_id="ws_a",
            locale="zh-CN",
            purpose="只总结文本",
            idempotency_key="manual-first-task",
        )
    ).id == draft.id
    with pytest.raises(SubagentDraftIdempotencyConflictError):
        await store.create_manual_draft(
            team_id="team_a",
            owner_user_id="user_a",
            workspace_id="ws_b",
            locale="zh-CN",
            purpose="只总结文本",
            idempotency_key="manual-first-task",
        )
    definition = {"name": "", "description": "只总结文本", "tool_refs": []}
    saved = await store.save_manual_draft(
        draft.id,
        team_id="team_a",
        owner_user_id="user_a",
        workspace_id="ws_a",
        expected_version=1,
        purpose="只总结文本",
        definition=definition,
        text_only_confirmed=True,
    )
    assert saved is not None and saved.row_version == 2
    assert saved.definition == {**definition, "visibility": "creator_only"}
    assert saved.status == "editing" and saved.validation_status == "unknown"
    assert saved.warnings == [{"code": "subagent_text_only_confirmation"}]
    assert (
        await store.create_manual_draft(
            team_id="team_a",
            owner_user_id="user_a",
            workspace_id="ws_a",
            locale="zh-CN",
            purpose="只总结文本",
            idempotency_key="manual-first-task",
        )
    ).id == draft.id
    assert (
        await store.save_manual_draft(
            draft.id,
            team_id="team_a",
            owner_user_id="user_a",
            workspace_id="ws_b",
            expected_version=2,
            purpose="",
            definition={},
            text_only_confirmed=False,
        )
        is None
    )
    with pytest.raises(SubagentDraftVersionConflictError):
        await store.save_manual_draft(
            draft.id,
            team_id="team_a",
            owner_user_id="user_a",
            workspace_id="ws_a",
            expected_version=1,
            purpose="",
            definition={},
            text_only_confirmed=False,
        )
    assert [item.id for item in await store.list_active_drafts(team_id="team_a", owner_user_id="user_a")] == [draft.id]
    assert [
        item.id
        for item in await store.list_active_drafts(
            team_id="team_a",
            owner_user_id="user_a",
            source_mode="manual",
            workspace_id="ws_a",
        )
    ] == [draft.id]
    assert (
        await store.list_active_drafts(
            team_id="team_a",
            owner_user_id="user_a",
            source_mode="manual",
            workspace_id="ws_b",
        )
        == []
    )
    clock.value += timedelta(hours=25)
    assert await store.list_active_drafts(team_id="team_a", owner_user_id="user_a") == []


def _iso(value: datetime) -> str:
    return value.isoformat()


async def _open_manual_draft(store: SubagentDraftStore, key: str):
    return await store.create_manual_draft(
        team_id="team_a", owner_user_id="user_a", workspace_id="ws_a", locale="zh-CN", purpose="分析销售", idempotency_key=key
    )


async def _save(store: SubagentDraftStore, draft_id: str, version: int, description: str):
    return await store.save_manual_draft(
        draft_id,
        team_id="team_a",
        owner_user_id="user_a",
        workspace_id="ws_a",
        expected_version=version,
        purpose="分析销售",
        definition={"name": "sales-agent", "description": description},
        text_only_confirmed=False,
    )


@pytest.mark.asyncio
async def test_each_manual_save_restarts_the_draft_window_scrub_and_purge(migrated_legacy_core_db) -> None:
    """Decision 3 of IA P3: 24 h to edit, the 7-day scrub and the 30-day purge all count from the last save."""
    opened_at = datetime(2026, 12, 4, 1, 0, tzinfo=UTC)
    clock = FakeClock(opened_at)
    store = SubagentDraftStore(str(migrated_legacy_core_db), hmac_key=b"m" * 32, clock=clock)
    draft = await _open_manual_draft(store, "manual-sliding-window")
    assert draft.expires_at == _iso(opened_at + timedelta(hours=24))

    clock.value = opened_at + timedelta(hours=20)
    saved = await _save(store, draft.id, 1, "第一次保存")
    assert saved is not None
    assert saved.expires_at == _iso(clock.value + timedelta(hours=24))
    assert saved.content_scrub_at == _iso(clock.value + timedelta(days=7))
    assert saved.purge_at == _iso(clock.value + timedelta(days=30))

    # Past the first 24 h the draft is still open, because it was saved since.
    clock.value = opened_at + timedelta(hours=40)
    assert [item.id for item in await store.list_active_drafts(team_id="team_a", owner_user_id="user_a")] == [draft.id]
    again = await _save(store, draft.id, 2, "第二次保存")
    assert again is not None and again.expires_at == _iso(clock.value + timedelta(hours=24))


@pytest.mark.asyncio
async def test_accepting_a_suggestion_restarts_the_draft_window(migrated_legacy_core_db) -> None:
    opened_at = datetime(2026, 12, 4, 1, 0, tzinfo=UTC)
    clock = FakeClock(opened_at)
    store = SubagentDraftStore(str(migrated_legacy_core_db), hmac_key=b"m" * 32, clock=clock)
    draft = await _open_manual_draft(store, "manual-suggestion-window")
    claim = await store.claim_request(team_id="team_a", owner_user_id="user_a", idempotency_key="suggestion-window", request={"draft_id": draft.id})
    suggestion = await store.record_canvas_suggestion(
        draft.id,
        team_id="team_a",
        owner_user_id="user_a",
        workspace_id="ws_a",
        request_key_hash=claim.idempotency_key_hash,
        lease_token=claim.lease_token,
        base_version=1,
        kind="definition",
        payload={"definition": {"name": "sales-agent", "description": "AI 内容"}},
    )
    clock.value = opened_at + timedelta(hours=10)
    applied, replayed = await store.apply_canvas_suggestion(
        draft.id,
        suggestion.id,
        team_id="team_a",
        owner_user_id="user_a",
        workspace_id="ws_a",
        expected_version=1,
        definition={"name": "sales-agent", "description": "AI 内容"},
        purpose="分析销售",
        selected_fields=["description"],
        mutation_id="22222222-2222-4222-8222-222222222222",
    )
    assert not replayed
    assert applied.expires_at == _iso(clock.value + timedelta(hours=24))
    assert applied.content_scrub_at == _iso(clock.value + timedelta(days=7))
    assert applied.purge_at == _iso(clock.value + timedelta(days=30))


@pytest.mark.asyncio
async def test_an_expired_draft_still_refuses_a_save_and_a_suggestion(migrated_legacy_core_db) -> None:
    opened_at = datetime(2026, 12, 4, 1, 0, tzinfo=UTC)
    clock = FakeClock(opened_at)
    store = SubagentDraftStore(str(migrated_legacy_core_db), hmac_key=b"m" * 32, clock=clock)
    draft = await _open_manual_draft(store, "manual-expired-window")
    claim = await store.claim_request(team_id="team_a", owner_user_id="user_a", idempotency_key="suggestion-expired", request={"draft_id": draft.id})
    suggestion = await store.record_canvas_suggestion(
        draft.id,
        team_id="team_a",
        owner_user_id="user_a",
        workspace_id="ws_a",
        request_key_hash=claim.idempotency_key_hash,
        lease_token=claim.lease_token,
        base_version=1,
        kind="definition",
        payload={"definition": {"name": "sales-agent"}},
    )
    clock.value = opened_at + timedelta(hours=24, seconds=1)
    with pytest.raises(SubagentDraftVersionConflictError):
        await _save(store, draft.id, 1, "太晚了")
    with pytest.raises(ValueError):
        await store.apply_canvas_suggestion(
            draft.id,
            suggestion.id,
            team_id="team_a",
            owner_user_id="user_a",
            workspace_id="ws_a",
            expected_version=1,
            definition={"name": "sales-agent"},
            purpose="分析销售",
            selected_fields=["name"],
            mutation_id="33333333-3333-4333-8333-333333333333",
        )
    unchanged = await store.get_draft(draft.id, team_id="team_a", owner_user_id="user_a")
    assert unchanged is not None and unchanged.row_version == 1 and unchanged.expires_at == draft.expires_at


@pytest.mark.asyncio
async def test_scrub_and_purge_count_from_the_last_save(migrated_legacy_core_db) -> None:
    opened_at = datetime(2026, 12, 4, 1, 0, tzinfo=UTC)
    clock = FakeClock(opened_at)
    store = SubagentDraftStore(str(migrated_legacy_core_db), hmac_key=b"m" * 32, clock=clock)
    draft = await _open_manual_draft(store, "manual-retention-window")
    saved_at = opened_at + timedelta(hours=20)
    clock.value = saved_at
    assert await _save(store, draft.id, 1, "保存的内容") is not None

    clock.value = opened_at + timedelta(days=7, seconds=1)
    assert (await store.run_maintenance(limit=10)).scrubbed == 0
    kept = await store.get_draft(draft.id, team_id="team_a", owner_user_id="user_a")
    assert kept is not None and kept.definition is not None

    clock.value = saved_at + timedelta(days=7, seconds=1)
    assert (await store.run_maintenance(limit=10)).scrubbed == 1
    scrubbed = await store.get_draft(draft.id, team_id="team_a", owner_user_id="user_a")
    assert scrubbed is not None and scrubbed.definition is None and scrubbed.purpose_text is None

    clock.value = opened_at + timedelta(days=30, seconds=1)
    assert (await store.run_maintenance(limit=10)).purged == 0
    clock.value = saved_at + timedelta(days=30, seconds=1)
    assert (await store.run_maintenance(limit=10)).purged == 1
    assert await store.get_draft(draft.id, team_id="team_a", owner_user_id="user_a") is None


@pytest.mark.asyncio
async def test_request_claim_is_hashed_leased_and_replayable(migrated_legacy_core_db) -> None:
    clock = FakeClock(datetime(2026, 7, 31, 0, 0, tzinfo=UTC))
    store = SubagentDraftStore(
        str(migrated_legacy_core_db),
        hmac_key=b"x" * 32,
        clock=clock,
    )
    await store.initialize()

    first = await store.claim_request(
        team_id="team_a",
        owner_user_id="user_a",
        idempotency_key="plain-key-never-store",
        request={"purpose": "分析销售", "locale": "zh-CN"},
    )
    assert first.outcome == DraftClaimOutcome.ACQUIRED

    waiting = await store.claim_request(
        team_id="team_a",
        owner_user_id="user_a",
        idempotency_key="plain-key-never-store",
        request={"purpose": "分析销售", "locale": "zh-CN"},
    )
    assert waiting.outcome == DraftClaimOutcome.IN_PROGRESS

    conflict = await store.claim_request(
        team_id="team_a",
        owner_user_id="user_a",
        idempotency_key="plain-key-never-store",
        request={"purpose": "不同用途", "locale": "zh-CN"},
    )
    assert conflict.outcome == DraftClaimOutcome.CONFLICT

    clock.value += timedelta(seconds=REQUEST_LEASE_SECONDS - 1)
    still_leased = await store.claim_request(
        team_id="team_a",
        owner_user_id="user_a",
        idempotency_key="plain-key-never-store",
        request={"purpose": "分析销售", "locale": "zh-CN"},
    )
    assert still_leased.outcome == DraftClaimOutcome.IN_PROGRESS

    clock.value += timedelta(seconds=2)
    takeover = await store.claim_request(
        team_id="team_a",
        owner_user_id="user_a",
        idempotency_key="plain-key-never-store",
        request={"purpose": "分析销售", "locale": "zh-CN"},
    )
    assert takeover.outcome == DraftClaimOutcome.ACQUIRED
    assert takeover.taken_over is True

    assert await store.complete_request(
        team_id="team_a",
        owner_user_id="user_a",
        idempotency_key_hash=first.idempotency_key_hash,
        lease_token=takeover.lease_token,
        outcome_code="purpose_insufficient",
        result_draft_id=None,
    )
    replay = await store.claim_request(
        team_id="team_a",
        owner_user_id="user_a",
        idempotency_key="plain-key-never-store",
        request={"purpose": "分析销售", "locale": "zh-CN"},
    )
    assert replay.outcome == DraftClaimOutcome.REPLAY
    assert replay.outcome_code == "purpose_insufficient"

    with sqlite3.connect(store.db_path) as connection:
        row = connection.execute(
            """
            SELECT idempotency_key_hash, request_fingerprint
            FROM team_subagent_draft_request
            """,
        ).fetchone()
        assert row is not None
        assert "plain-key-never-store" not in row
        assert all(len(value) == 64 for value in row)


@pytest.mark.asyncio
async def test_ready_draft_is_owner_scoped_and_versioned(migrated_legacy_core_db) -> None:
    clock = FakeClock(datetime(2026, 7, 31, 1, 0, tzinfo=UTC))
    store = SubagentDraftStore(
        str(migrated_legacy_core_db),
        hmac_key=b"y" * 32,
        clock=clock,
    )
    await store.initialize()
    draft = await store.create_draft(
        SubagentDraftCreate(
            id="sad_123456789abc",
            team_id="team_a",
            owner_user_id="user_a",
            source_mode="intent",
            source_turn_id=None,
            status="ready",
            validation_status="valid",
            locale="zh-CN",
            purpose_text="每周分析门店销售异常",
            goal_summary="识别销售异常",
            definition={
                "name": "sales-watch",
                "display_name": "销售异常分析",
                "description": "分析销售异常",
                "system_prompt": "基于证据分析。",
                "tool_refs": ["bi_query"],
                "max_iterations": 10,
                "skills": [],
                "model": "analyst",
                "output_schema": None,
                "visibility": "creator_only",
            },
            recommendations=[],
            assumptions=[],
            warnings=[],
            clarification=None,
            validation_issues=[],
            catalog_fingerprint="sha256:catalog",
            definition_fingerprint="sha256:definition",
            idempotency_key_hash="a" * 64,
            mutation_id="00000000-0000-4000-8000-000000000000",
        ),
    )
    assert draft.row_version == 1
    assert draft.definition is not None
    assert (
        await store.get_draft(
            draft.id,
            team_id="team_a",
            owner_user_id="user_b",
        )
        is None
    )
    assert (
        await store.get_draft(
            draft.id,
            team_id="team_b",
            owner_user_id="user_a",
        )
        is None
    )

    with sqlite3.connect(store.db_path) as connection:
        now = clock.now().isoformat()
        connection.execute(
            """
            INSERT INTO team_subagent_draft_request(
              team_id, owner_user_id, idempotency_key_hash,
              request_fingerprint, state, result_draft_id,
              outcome_code, lease_expires_at, expires_at,
              created_at, updated_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                "team_a",
                "user_a",
                "a" * 64,
                "f" * 64,
                "completed",
                draft.id,
                "draft_ready",
                now,
                now,
                now,
                now,
            ),
        )
        connection.commit()

    discarded = await store.discard_draft(
        draft.id,
        team_id="team_a",
        owner_user_id="user_a",
        expected_version=1,
        request_outcome_code="delivery_failed",
    )
    assert discarded is not None
    assert discarded.status == "discarded"
    assert discarded.row_version == 2
    assert discarded.purpose_text is None
    assert discarded.definition is None
    with sqlite3.connect(store.db_path) as connection:
        request = connection.execute(
            """
            SELECT state, result_draft_id, outcome_code
            FROM team_subagent_draft_request
            WHERE team_id=? AND owner_user_id=?
              AND idempotency_key_hash=?
            """,
            ("team_a", "user_a", "a" * 64),
        ).fetchone()
    assert request == ("failed", None, "delivery_failed")


@pytest.mark.asyncio
async def test_unknown_definition_envelope_fails_closed(migrated_legacy_core_db) -> None:
    store = SubagentDraftStore(
        str(migrated_legacy_core_db),
        hmac_key=b"z" * 32,
    )
    await store.initialize()
    create = SubagentDraftCreate(
        id="sad_abcdef123456",
        team_id="team_a",
        owner_user_id="user_a",
        source_mode="intent",
        source_turn_id=None,
        status="ready",
        validation_status="valid",
        locale="en-US",
        purpose_text="Analyze weekly sales",
        goal_summary="Analyze sales",
        definition={"name": "sales-agent"},
        recommendations=[],
        assumptions=[],
        warnings=[],
        clarification=None,
        validation_issues=[],
        catalog_fingerprint="sha256:catalog",
        definition_fingerprint="sha256:definition",
        idempotency_key_hash="b" * 64,
        mutation_id="00000000-0000-4000-8000-000000000001",
    )
    draft = await store.create_draft(create)
    with sqlite3.connect(store.db_path) as connection:
        connection.execute(
            """
            UPDATE team_subagent_draft
            SET definition_json='{"schema_version":99,"kind":"subagent_draft_definition","value":{}}'
            WHERE id=?
            """,
            (draft.id,),
        )
        connection.commit()

    with pytest.raises(SubagentDraftSchemaUnsupportedError):
        await store.get_draft(
            draft.id,
            team_id="team_a",
            owner_user_id="user_a",
        )


@pytest.mark.asyncio
async def test_maintenance_expires_scrubs_and_purges_in_bounded_batches(
    migrated_legacy_core_db,
) -> None:
    clock = FakeClock(datetime(2026, 7, 31, 2, 0, tzinfo=UTC))
    store = SubagentDraftStore(
        str(migrated_legacy_core_db),
        hmac_key=b"m" * 32,
        clock=clock,
    )
    await store.initialize()
    base = SubagentDraftCreate(
        id="sad_maintenance01",
        team_id="team_a",
        owner_user_id="user_a",
        source_mode="intent",
        source_turn_id=None,
        status="blocked",
        validation_status="invalid",
        locale="zh-CN",
        purpose_text="分析销售",
        goal_summary="分析销售",
        definition={"name": "sales-agent"},
        recommendations=[],
        assumptions=[],
        warnings=[],
        clarification=None,
        validation_issues=[{"code": "blocked"}],
        catalog_fingerprint="sha256:catalog",
        definition_fingerprint=None,
        idempotency_key_hash="c" * 64,
        mutation_id="00000000-0000-4000-8000-000000000002",
    )
    await store.create_draft(base)

    clock.value += timedelta(days=1, seconds=1)
    result = await store.run_maintenance(limit=10)
    assert result.expired == 1

    clock.value += timedelta(days=6)
    result = await store.run_maintenance(limit=10)
    assert result.scrubbed == 1
    expired = await store.get_draft(
        base.id,
        team_id="team_a",
        owner_user_id="user_a",
    )
    assert expired is not None
    assert expired.purpose_text is None

    clock.value += timedelta(days=23)
    result = await store.run_maintenance(limit=10)
    assert result.purged == 1
    assert (
        await store.get_draft(
            base.id,
            team_id="team_a",
            owner_user_id="user_a",
        )
        is None
    )


@pytest.mark.asyncio
async def test_final_create_and_draft_consume_are_one_transaction(migrated_legacy_core_db) -> None:
    clock = FakeClock(datetime(2026, 7, 31, 3, 0, tzinfo=UTC))
    db_path = str(migrated_legacy_core_db)
    with sqlite3.connect(db_path) as connection:
        connection.execute(
            "INSERT INTO teams(id,name,status,created_at) VALUES (?,?,?,?)",
            ("team_a", "A", "active", clock.now().isoformat()),
        )
        connection.execute(
            """
            INSERT INTO users(id,team_id,email,status,created_at)
            VALUES (?,?,?,?,?)
            """,
            (
                "user_a",
                "team_a",
                "a@example.com",
                "active",
                clock.now().isoformat(),
            ),
        )
        connection.execute(
            """
            INSERT INTO team_members(
                id,user_id,team_id,role,status,created_at
            ) VALUES (?,?,?,?,?,?)
            """,
            (
                "tm_a",
                "user_a",
                "team_a",
                "member",
                "active",
                clock.now().isoformat(),
            ),
        )
        connection.commit()

    draft_store = SubagentDraftStore(
        db_path,
        hmac_key=b"q" * 32,
        clock=clock,
    )
    team_store = TeamSubagentStore(db_path, clock=clock)
    await draft_store.initialize()
    await team_store.initialize()
    first_create = SubagentDraftCreate(
        id="sad_atomiccreate1",
        team_id="team_a",
        owner_user_id="user_a",
        source_mode="intent",
        source_turn_id=None,
        status="ready",
        validation_status="valid",
        locale="zh-CN",
        purpose_text="分析销售",
        goal_summary="分析销售",
        definition={"name": "atomic-agent"},
        recommendations=[],
        assumptions=[],
        warnings=[],
        clarification=None,
        validation_issues=[],
        catalog_fingerprint="sha256:catalog",
        definition_fingerprint="sha256:def-1",
        idempotency_key_hash="d" * 64,
        mutation_id="00000000-0000-4000-8000-000000000003",
    )
    draft = await draft_store.create_draft(first_create)
    now_s = clock.now().isoformat()
    definition = TeamSubagent(
        id="osa_atomiccreate1",
        team_id="team_a",
        name="atomic-agent",
        display_name="Atomic Agent",
        description="Analyze sales",
        system_prompt="Use evidence.",
        tool_refs=["bi_query"],
        max_iterations=10,
        skills=[],
        model="analyst",
        output_schema=None,
        visibility="creator_only",
        created_by="user_a",
        status="enabled",
        created_at=now_s,
        updated_at=now_s,
    )
    await team_store.create_team_subagent(
        definition,
        actor_user_id="user_a",
        audit_action="subagent.create_from_draft",
        require_active_owner=True,
        origin_mode="intent_draft",
        source_draft_id=draft.id,
        source_draft_expected_version=draft.row_version,
        source_definition_fingerprint=draft.definition_fingerprint,
    )

    consumed = await draft_store.get_draft(
        draft.id,
        team_id="team_a",
        owner_user_id="user_a",
    )
    assert consumed is not None
    assert consumed.status == "consumed"
    assert consumed.consumed_definition_id == definition.id
    assert consumed.definition is None
    with sqlite3.connect(db_path) as connection:
        assert connection.execute(
            """
            SELECT origin_mode, source_draft_id, visibility, status
            FROM team_subagent WHERE id=?
            """,
            (definition.id,),
        ).fetchone() == (
            "intent_draft",
            draft.id,
            "creator_only",
            "enabled",
        )

    second = await draft_store.create_draft(
        replace(
            first_create,
            id="sad_atomiccreate2",
            definition_fingerprint="sha256:def-2",
            idempotency_key_hash="e" * 64,
            mutation_id="00000000-0000-4000-8000-000000000004",
        ),
    )
    conflicting = replace(definition, id="osa_atomiccreate2")
    with pytest.raises(TeamSubagentNameConflictError):
        await team_store.create_team_subagent(
            conflicting,
            actor_user_id="user_a",
            audit_action="subagent.create_from_draft",
            require_active_owner=True,
            origin_mode="intent_draft",
            source_draft_id=second.id,
            source_draft_expected_version=second.row_version,
            source_definition_fingerprint=second.definition_fingerprint,
        )
    still_ready = await draft_store.get_draft(
        second.id,
        team_id="team_a",
        owner_user_id="user_a",
    )
    assert still_ready is not None
    assert still_ready.status == "ready"
