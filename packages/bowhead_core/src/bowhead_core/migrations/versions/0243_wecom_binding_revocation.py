"""Fence WeCom credentials and work when an administrator removes a binding."""

from alembic import context

revision = "0243_wecom_binding_revocation"
down_revision = "0242_member_storage"
branch_labels = depends_on = None

DDL = (
    """CREATE TABLE wecom_binding_revocations (
        connection_id TEXT NOT NULL REFERENCES wecom_connections(id) ON DELETE CASCADE,
        member_id TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        revoked_at INTEGER NOT NULL,
        PRIMARY KEY (connection_id, member_id)
    )""",
    "ALTER TABLE wecom_oauth_states ADD COLUMN started_at INTEGER NOT NULL DEFAULT 0",
)


def upgrade() -> None:
    if context.config.attributes["bowhead_target"] != "core":
        return
    db = context.get_bind()
    db.exec_driver_sql("SAVEPOINT wecom_revocation")
    try:
        for statement in DDL:
            db.exec_driver_sql(statement)
    except BaseException:
        db.exec_driver_sql("ROLLBACK TO wecom_revocation")
        raise
    finally:
        db.exec_driver_sql("RELEASE wecom_revocation")


def downgrade() -> None:
    raise NotImplementedError("Restore the paired database snapshot to roll back.")
