"""Add Team-owned Feishu application connections."""

from alembic import context

revision = "0244_feishu_connections"
down_revision = "0243_wecom_binding_revocation"
branch_labels = depends_on = None

DDL = (
    """CREATE TABLE feishu_connections (
        id TEXT PRIMARY KEY,
        team_id TEXT NOT NULL UNIQUE REFERENCES teams(id) ON DELETE CASCADE,
        app_id TEXT NOT NULL UNIQUE,
        enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
        event_ingress TEXT NOT NULL CHECK (event_ingress IN ('webhook', 'long_connection')),
        credentials TEXT NOT NULL,
        bot_open_id TEXT NOT NULL DEFAULT '',
        group_public_answers_enabled INTEGER NOT NULL DEFAULT 0,
        revision INTEGER NOT NULL DEFAULT 1,
        event_verified INTEGER NOT NULL DEFAULT 0,
        card_verified INTEGER NOT NULL DEFAULT 0,
        api_verified INTEGER NOT NULL DEFAULT 0,
        public_base TEXT
    )""",
    """CREATE TABLE feishu_inbox (
        connection_id TEXT NOT NULL REFERENCES feishu_connections(id) ON DELETE CASCADE,
        event_key TEXT NOT NULL,
        app_id TEXT NOT NULL,
        payload TEXT,
        user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
        attempts INTEGER NOT NULL DEFAULT 0,
        due_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (connection_id, event_key)
    )""",
    # The channel used to bootstrap this legacy table when Gateway first started.
    """CREATE TABLE IF NOT EXISTS feishu_binding_sessions (
        id TEXT PRIMARY KEY,
        tenant_key TEXT NOT NULL,
        open_id TEXT NOT NULL,
        union_id TEXT,
        email TEXT,
        chat_id TEXT NOT NULL,
        source_message_id TEXT NOT NULL,
        state TEXT NOT NULL,
        bound_user_id TEXT,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT
    )""",
    """CREATE INDEX IF NOT EXISTS idx_feishu_binding_sessions_identity
       ON feishu_binding_sessions(tenant_key, open_id, created_at DESC)""",
    """CREATE INDEX IF NOT EXISTS idx_feishu_binding_sessions_state_expiry
       ON feishu_binding_sessions(state, expires_at)""",
    """CREATE INDEX IF NOT EXISTS idx_feishu_binding_sessions_updated_at
       ON feishu_binding_sessions(updated_at)""",
    "ALTER TABLE feishu_binding_sessions ADD COLUMN proof_digest TEXT",
    "ALTER TABLE feishu_binding_sessions ADD COLUMN redirect_uri TEXT",
    "CREATE INDEX idx_feishu_inbox_due ON feishu_inbox(due_at) WHERE payload IS NOT NULL",
)


def upgrade() -> None:
    if context.config.attributes["bowhead_target"] != "core":
        return
    db = context.get_bind()
    db.exec_driver_sql("SAVEPOINT feishu_connections")
    try:
        for statement in DDL:
            db.exec_driver_sql(statement)
    except BaseException:
        db.exec_driver_sql("ROLLBACK TO feishu_connections")
        raise
    finally:
        db.exec_driver_sql("RELEASE feishu_connections")


def downgrade() -> None:
    raise NotImplementedError("Restore the paired database snapshot to roll back.")
