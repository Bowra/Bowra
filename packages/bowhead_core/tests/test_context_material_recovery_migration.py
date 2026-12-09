"""Payload-only domain upgrades preserve existing rows and schema."""

from importlib import import_module
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from bowhead_core.sqlite_domain_upgrade import run_domain_upgrade
from bowhead_core.sqlite_domains import DOMAIN_TARGET_FILES
from bowhead_core.sqlite_upgrade import database_head
from test_sqlite_domain_upgrade import _advance
from test_sqlite_domain_upgrade import directory as directory
from test_sqlite_mutation_migration import evidence

from bowhead_core import migrations

PAYLOAD_REVISIONS = (
    ".0225_context_material_recovery",
    ".0227_observed_continuation_inputs",
)
pytestmark = pytest.mark.integration


def advance_to(directory, revision):
    def append(name, path):
        config = Config()
        config.set_main_option("script_location", str(Path(migrations.__file__).parent))
        config.set_main_option("sqlalchemy.url", f"sqlite:///{path}")
        config.attributes["bowhead_target"] = name
        config.attributes["bowhead_domain_coordinator"] = True
        command.upgrade(config, revision)

    run_domain_upgrade(directory, _advance, target_head=revision, upgrade_append=append)


def test_payload_upgrades_preserve_every_domain_and_are_idempotent(directory):
    for name in PAYLOAD_REVISIONS:
        migration = import_module(name, "bowhead_core.migrations.versions")
        advance_to(directory, migration.down_revision)
        before = evidence(directory)
        for _ in range(2):
            advance_to(directory, migration.revision)
            assert evidence(directory) == before, migration.revision
            assert all(database_head(directory / name) == migration.revision for name in DOMAIN_TARGET_FILES.values()), migration.revision
