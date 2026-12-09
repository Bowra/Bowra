"""Start the archive clock for historical Spaces with no recorded time."""

from alembic import context

revision = "0253_archive_clock_backfill"
down_revision = "0252_space_deletion_rejection"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if context.config.attributes["bowhead_target"] == "core":
        context.get_bind().exec_driver_sql("""
            INSERT INTO space_archive_clock (workspace_id, archived_at)
            SELECT w.id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            FROM workspaces w
            WHERE w.status='archived'
              AND NOT EXISTS (SELECT 1 FROM space_archive_clock a WHERE a.workspace_id=w.id)
        """)


def downgrade() -> None:
    raise NotImplementedError("Restore the paired database snapshot to roll back.")
