"""Persist recoverable Space cleanup failures independently of terminal rejection."""

from alembic import context

revision = "0254_space_deletion_retry"
down_revision = "0253_archive_clock_backfill"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if context.config.attributes["bowhead_target"] == "core":
        context.get_bind().exec_driver_sql("ALTER TABLE space_deletion_jobs ADD COLUMN retry_code TEXT")


def downgrade() -> None:
    raise NotImplementedError("Restore the paired database snapshot to roll back.")
