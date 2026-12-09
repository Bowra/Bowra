"""Preserve and reopen original encrypted cards across the material-identity upgrade."""

from importlib import import_module

import pytest
from test_chat_reference_storage import _historical_fixture, _upgrade
from test_document_store import ctx as ctx
from test_document_store import migrated_db as migrated_db
from test_ordinary_lead_continuation import prepare
from test_reference_model_context_migration import snapshot

MIGRATION = import_module("bowhead_core.migrations.versions.0154_ordinary_material_identity")
pytestmark = pytest.mark.integration


@pytest.mark.parametrize("contract", ["ordinary-lead-loop.v1", "ordinary-lead-loop.v2"])
async def test_upgrade_preserves_original_encrypted_card_and_reader(ctx, tmp_path, monkeypatch, contract):
    from bowhead_core._db import open_shared_ctx
    from bowhead_core.ordinary_lead_continuation import read_ordinary_card_in_tx, reopen_ordinary_checkpoint

    _, card, _, checkpoint = await prepare(ctx, monkeypatch, contract=contract)
    path = tmp_path / "old-material.db"
    _historical_fixture(ctx.path, path, MIGRATION.down_revision)
    before = snapshot(path)
    _upgrade(path, MIGRATION.revision)
    assert snapshot(path) == before
    async with open_shared_ctx(path) as db:
        await db.execute("BEGIN")
        restored = await read_ordinary_card_in_tx(db, card_id=card.request_id)
    assert restored.card.resume_context == card.resume_context
    assert reopen_ordinary_checkpoint(restored).encode() == checkpoint.encode()
