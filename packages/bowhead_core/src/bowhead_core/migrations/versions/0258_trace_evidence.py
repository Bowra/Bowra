"""Private immutable diagnostic facts with the lifetime of their physical request."""

from alembic import context

revision = "0258_trace_evidence"
down_revision = "0257_home_timeline"
branch_labels = None
depends_on = None

KEYS = {
    "trace_model_decisions": ("trace_call_id TEXT NOT NULL", "turn_id,trace_call_id"),
    "trace_tool_actions": ("action_id TEXT NOT NULL", "turn_id,action_id"),
    "trace_observations": (
        "field TEXT NOT NULL CHECK(field IN ('input','messages')), item_ordinal INTEGER NOT NULL, block_ordinal INTEGER NOT NULL, action_id TEXT",
        "record_id,field,item_ordinal,block_ordinal",
    ),
}


def upgrade() -> None:
    if context.config.attributes["bowhead_target"] != "observability":
        return
    db = context.get_bind()
    db.exec_driver_sql("SAVEPOINT trace_evidence")
    try:
        for table, (columns, key) in KEYS.items():
            db.exec_driver_sql(f"""CREATE TABLE {table}(
                turn_id TEXT NOT NULL, record_id TEXT NOT NULL,
                {columns},
                schema_version INTEGER NOT NULL CHECK(schema_version=1),
                state TEXT NOT NULL,
                digest TEXT NOT NULL CHECK(length(digest)=64),
                ciphertext TEXT NOT NULL,
                created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
                PRIMARY KEY({key})
            )""")
            if table == "trace_observations":
                db.exec_driver_sql(f"CREATE INDEX idx_{table}_turn ON {table}(turn_id,action_id)")
            else:
                db.exec_driver_sql(f"CREATE INDEX idx_{table}_record ON {table}(record_id)")
            db.exec_driver_sql(f"CREATE INDEX idx_{table}_expiry ON {table}(expires_at)")
            db.exec_driver_sql(f"""CREATE TRIGGER trg_{table}_scope BEFORE INSERT ON {table}
                WHEN NOT EXISTS (SELECT 1 FROM llm_request_records r
                    WHERE r.id=NEW.record_id AND r.turn_id=NEW.turn_id AND r.expires_at=NEW.expires_at)
                  OR bowhead_domain_request_record_scope_v1(NEW.record_id)<>1
                BEGIN SELECT RAISE(ABORT,'trace request unavailable'); END""")
            db.exec_driver_sql(f"""CREATE TRIGGER trg_{table}_delete AFTER DELETE ON llm_request_records
                BEGIN DELETE FROM {table} WHERE record_id=OLD.id; END""")
    except BaseException:
        db.exec_driver_sql("ROLLBACK TO trace_evidence")
        raise
    finally:
        db.exec_driver_sql("RELEASE trace_evidence")


def downgrade() -> None:
    raise NotImplementedError("Restore the paired database snapshot to roll back.")
