"""Reserve capacity for artifact writes before publishing their metadata."""

from alembic import context

revision = "0242_member_storage"
down_revision = "0241_local_directory"
branch_labels = depends_on = None


def upgrade() -> None:
    if context.config.attributes["bowhead_target"] != "content":
        return
    db = context.get_bind()
    db.exec_driver_sql("SAVEPOINT member_storage")
    try:
        db.exec_driver_sql("""CREATE TABLE member_storage_reservations (
            artifact_id TEXT PRIMARY KEY,
            team_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            size INTEGER NOT NULL CHECK(size >= 0),
            expires_at INTEGER NOT NULL
        )""")
        db.exec_driver_sql("CREATE INDEX idx_member_storage_scope ON member_storage_reservations(team_id, user_id)")
        db.exec_driver_sql("CREATE INDEX idx_member_storage_expiry ON member_storage_reservations(expires_at)")
    except BaseException:
        db.exec_driver_sql("ROLLBACK TO member_storage")
        raise
    finally:
        db.exec_driver_sql("RELEASE member_storage")


def downgrade() -> None:
    raise NotImplementedError("Restore the paired database snapshot to roll back.")
