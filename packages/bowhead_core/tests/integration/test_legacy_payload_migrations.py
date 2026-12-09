"""Payload-only revisions advance every historical ledger without rewriting storage."""

import sqlite3
from contextlib import closing
from importlib import import_module

import pytest
from core_legacy_database import TARGET_FILES
from test_chat_reference_storage import _upgrade
from test_reference_model_context_migration import snapshot
from test_skill_invocation_migration import schema

pytestmark = pytest.mark.integration
REVISIONS = (
    ".0154_ordinary_material_identity",
    ".0163_ordinary_uncertain_dialogue",
    ".0164_ordinary_attachment_reads",
    ".0168_ordinary_session_context",
    ".0170_ordinary_parallel_helpers",
    ".0171_chart_analytical",
    ".0177_chart_numeric_display",
    ".0197_knowledge_read_state",
    ".0199_knowledge_source_bindings",
    ".0200_agent_runtime_budget",
    ".0203_chart_date_display",
    ".0215_chart_explicit",
    ".0216_document_task_sources",
)


@pytest.mark.parametrize("target", list(TARGET_FILES))
def test_payload_revisions_preserve_storage(tmp_path, target):
    path = tmp_path / TARGET_FILES[target]
    for name in REVISIONS:
        migration = import_module(name, "bowhead_core.migrations.versions")
        _upgrade(path, migration.down_revision, target)
        before, previous_schema = snapshot(path), schema(path)
        # Reuse the real upgrade path through the intervening revisions for this target.
        for _ in range(2):
            _upgrade(path, migration.revision, target)
            assert snapshot(path) == before, migration.revision
            assert schema(path) == previous_schema, migration.revision
            with closing(sqlite3.connect(path)) as db:
                assert db.execute("SELECT version_num FROM alembic_version").fetchone() == (migration.revision,), migration.revision
                assert db.execute("PRAGMA foreign_key_check").fetchall() == [], migration.revision
