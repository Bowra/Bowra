"""Record which of a finished Turn's sandbox files are process files.

Revision ID: 0250_process_files
Revises: 0249_tool_switch_only

docs/sprints/sandbox-intermediate-files-2026-12-07/detailed-design.md §3.1. ``turn_file_settlements`` holds one
row per settled Turn: the rule version, its status, when its 24-hour clock started, and totals.
``process_files`` holds one row per process file (a superseded copy, an undelivered draft or a run's printed
output) with its due time and, after cleanup, ``cleaned_at``. Owner, session and filename are copied because
readers still name the file and check its owner after the artifact row is gone. Both are content tables; no
backfill (the process-file loop settles older Turns).
"""

from alembic import context

revision = "0250_process_files"
down_revision = "0249_tool_switch_only"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if context.config.attributes["bowhead_target"] != "content":
        return
    db = context.get_bind()
    db.exec_driver_sql("SAVEPOINT process_files")
    try:
        db.exec_driver_sql("""CREATE TABLE turn_file_settlements (
            turn_id TEXT PRIMARY KEY,
            rule_version INTEGER NOT NULL,
            turn_status TEXT NOT NULL,
            clock_started_at TEXT NOT NULL,
            settled_at TEXT NOT NULL,
            process_count INTEGER NOT NULL CHECK(process_count >= 0),
            process_bytes INTEGER NOT NULL CHECK(process_bytes >= 0)
        )""")
        db.exec_driver_sql("""CREATE TABLE process_files (
            artifact_id TEXT PRIMARY KEY,
            turn_id TEXT NOT NULL,
            session_id TEXT,
            owner_id TEXT,
            filename TEXT NOT NULL,
            size INTEGER NOT NULL DEFAULT 0 CHECK(size >= 0),
            reason TEXT NOT NULL CHECK(reason IN ('superseded', 'draft', 'run_output')),
            result_artifact_id TEXT,
            purge_after TEXT NOT NULL,
            cleaned_at TEXT,
            held_reason TEXT,
            checked_at TEXT
        )""")
        db.exec_driver_sql("CREATE INDEX idx_process_files_due ON process_files(purge_after) WHERE cleaned_at IS NULL")
        db.exec_driver_sql("CREATE INDEX idx_process_files_turn ON process_files(turn_id)")
        db.exec_driver_sql("CREATE INDEX idx_process_files_owner ON process_files(owner_id)")
    except BaseException:
        db.exec_driver_sql("ROLLBACK TO process_files")
        raise
    finally:
        db.exec_driver_sql("RELEASE process_files")


def downgrade() -> None:
    raise NotImplementedError("Restore the paired database snapshot to roll back.")
