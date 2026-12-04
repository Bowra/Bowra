"""Record whether a new messaging binding still needs its first Space tip."""

from alembic import context

revision = "0247_im_space_intro"
down_revision = "0246_wecom_login"
branch_labels = depends_on = None

FEISHU_DDL = (
    """CREATE TABLE IF NOT EXISTS feishu_user_bindings (
        tenant_key TEXT NOT NULL,
        open_id TEXT NOT NULL,
        union_id TEXT,
        email TEXT,
        bowhead_user_id TEXT NOT NULL,
        binding_method TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (tenant_key, open_id)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_feishu_bindings_user ON feishu_user_bindings(bowhead_user_id)",
    "ALTER TABLE feishu_user_bindings ADD COLUMN space_intro_pending INTEGER NOT NULL DEFAULT 0 CHECK(space_intro_pending IN (0, 1))",
)
WECOM_DDL = "ALTER TABLE wecom_bindings ADD COLUMN space_intro_pending INTEGER NOT NULL DEFAULT 0 CHECK(space_intro_pending IN (0, 1))"


def upgrade() -> None:
    if context.config.attributes["bowhead_target"] != "core":
        return
    db = context.get_bind()
    db.exec_driver_sql("SAVEPOINT im_space_intro")
    try:
        for statement in (*FEISHU_DDL, WECOM_DDL):
            db.exec_driver_sql(statement)
    except BaseException:
        db.exec_driver_sql("ROLLBACK TO im_space_intro")
        raise
    finally:
        db.exec_driver_sql("RELEASE im_space_intro")


def downgrade() -> None:
    raise NotImplementedError("Restore the paired database snapshot to roll back.")
