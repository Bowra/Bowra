"""Add opt-in WeCom browser login and expiring authorization attempts."""

from alembic import context

revision = "0246_wecom_login"
down_revision = "0245_feishu_binding_revocations"
branch_labels = depends_on = None

DDL = (
    "ALTER TABLE wecom_connections ADD COLUMN login_allowed INTEGER NOT NULL DEFAULT 0 CHECK(login_allowed IN (0, 1))",
    "ALTER TABLE wecom_connections ADD COLUMN login_revision INTEGER NOT NULL DEFAULT 0",
    """CREATE TABLE wecom_login_attempts (
        state_hash TEXT PRIMARY KEY,
        browser_hash TEXT NOT NULL UNIQUE,
        connection_id TEXT NOT NULL REFERENCES wecom_connections(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL,
        login_revision INTEGER NOT NULL,
        expires INTEGER NOT NULL,
        return_to TEXT NOT NULL,
        phase TEXT NOT NULL,
        consent_hash TEXT UNIQUE,
        member_id TEXT,
        user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
        result TEXT
    )""",
    "CREATE INDEX idx_wecom_login_attempts_expiry ON wecom_login_attempts(expires)",
    "CREATE INDEX idx_wecom_login_attempts_connection ON wecom_login_attempts(connection_id)",
    "CREATE INDEX idx_wecom_login_attempts_user ON wecom_login_attempts(user_id)",
)


def upgrade() -> None:
    if context.config.attributes["bowhead_target"] != "core":
        return
    db = context.get_bind()
    db.exec_driver_sql("SAVEPOINT wecom_login")
    try:
        for statement in DDL:
            db.exec_driver_sql(statement)
    except BaseException:
        db.exec_driver_sql("ROLLBACK TO wecom_login")
        raise
    finally:
        db.exec_driver_sql("RELEASE wecom_login")


def downgrade() -> None:
    raise NotImplementedError("Restore the paired database snapshot to roll back.")
