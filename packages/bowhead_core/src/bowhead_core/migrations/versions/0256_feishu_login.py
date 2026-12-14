"""Add the Team Feishu sign-in switch and its authorization revision."""

from alembic import context

revision = "0256_feishu_login"
down_revision = "0255_space_kb_grant_cleanup"
branch_labels = depends_on = None

DDL = (
    "ALTER TABLE feishu_connections ADD COLUMN login_allowed INTEGER NOT NULL DEFAULT 0 CHECK(login_allowed IN (0, 1))",
    "ALTER TABLE feishu_connections ADD COLUMN login_revision INTEGER NOT NULL DEFAULT 0",
)


def upgrade() -> None:
    if context.config.attributes["bowhead_target"] != "core":
        return
    db = context.get_bind()
    with db.begin_nested():
        for statement in DDL:
            db.exec_driver_sql(statement)


def downgrade() -> None:
    raise NotImplementedError("Restore the paired database snapshot to roll back.")
