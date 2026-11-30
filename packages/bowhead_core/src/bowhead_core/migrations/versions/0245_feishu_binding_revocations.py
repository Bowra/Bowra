"""Require explicit Feishu proof after a Team administrator unlinks an account."""

from alembic import context

revision = "0245_feishu_binding_revocations"
down_revision = "0244_feishu_connections"
branch_labels = depends_on = None

DDL = (
    """CREATE TABLE feishu_binding_revocations (
        tenant_key TEXT NOT NULL,
        open_id TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (tenant_key, open_id, user_id)
    )""",
    "CREATE INDEX idx_feishu_binding_revocations_user ON feishu_binding_revocations(user_id)",
)


def upgrade() -> None:
    if context.config.attributes["bowhead_target"] != "core":
        return
    db = context.get_bind()
    db.exec_driver_sql("SAVEPOINT feishu_binding_revocations")
    try:
        for statement in DDL:
            db.exec_driver_sql(statement)
    except BaseException:
        db.exec_driver_sql("ROLLBACK TO feishu_binding_revocations")
        raise
    finally:
        db.exec_driver_sql("RELEASE feishu_binding_revocations")


def downgrade() -> None:
    raise NotImplementedError("Restore the paired database snapshot to roll back.")
