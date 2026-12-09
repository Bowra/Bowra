"""Track Space archive periods and queue permanent deletion.

Revision ID: 0251_space_deletion
Revises: 0250_process_files
"""

from alembic import context

revision = "0251_space_deletion"
down_revision = "0250_process_files"
branch_labels = None
depends_on = None


# These journal guards already admit exact-row account erasure. Allow the
# equivalent frozen Space rows while keeping ordinary deletes fenced.
_SPACE_ERASURE_GUARDS = frozenset(
    {
        "trg_artifact_purge_retained",
        "trg_chat_reference_evidence_no_active_delete",
        "trg_chat_reference_resolutions_no_active_delete",
        "trg_document_artifact_refs_delete",
        "trg_document_canvas_delete",
        "trg_document_card_delete",
        "trg_document_clarification_delete",
        "trg_document_command_receipts_delete",
        "trg_document_confirmations_delete",
        "trg_document_continuation_delete",
        "trg_document_dispatches_delete",
        "trg_document_draft_artifact_delete",
        "trg_document_draft_files_delete",
        "trg_document_executions_delete",
        "trg_document_input_copies_delete",
        "trg_document_input_sets_delete",
        "trg_document_internal_artifact_delete",
        "trg_document_job_events_delete",
        "trg_document_job_links_delete",
        "trg_document_jobs_delete",
        "trg_document_model_calls_delete",
        "trg_document_physical_receipt_links_delete",
        "trg_document_planning_attempts_delete",
        "trg_document_revision_inputs_delete",
        "trg_document_revision_source_delete",
        "trg_document_revisions_delete",
        "trg_document_turn_dispatches_delete",
        "trg_document_usage_delete",
        "trg_ordinary_question_delete",
        "trg_reference_bi_continuation_no_active_delete",
        "trg_reference_extension_check_no_delete",
        "trg_reference_mcp_call_no_delete",
        "trg_reference_model_context_no_active_delete",
        "trg_reference_model_invocation_no_active_delete",
        "trg_reference_plan_parent_delete",
        "trg_turn_delete_cancel_receipt_tombstone",
        "trg_agent_eval_run_execution_delete",
        "trg_agent_eval_scratch_delete",
        "trg_agent_eval_case_job_delete",
    }
)


def _admit_frozen_space_rows(db) -> None:
    triggers = db.exec_driver_sql("SELECT name,tbl_name,sql FROM sqlite_schema WHERE type='trigger'").fetchall()
    for name, table, sql in triggers:
        if name not in _SPACE_ERASURE_GUARDS:
            continue
        fields = db.exec_driver_sql(f'PRAGMA table_info("{table}")').fetchall()
        primary = [row[1] for row in sorted(fields, key=lambda row: row[5]) if row[5]]
        if not primary:
            raise RuntimeError("Space-erasure trigger target has no primary key")
        row_key = "json_array(" + ",".join(f'OLD."{column}"' for column in primary) + ")"
        head, split, tail = sql.partition("WHEN ")
        when, begin, body = tail.partition("BEGIN")
        if not split or not begin:
            raise RuntimeError("Space-erasure trigger definition is incompatible")
        db.exec_driver_sql(f'DROP TRIGGER "{name}"')
        db.exec_driver_sql(f"{head}WHEN ({when.strip()}) AND NOT bowhead_space_erasure_allowed_v1('{table}',{row_key}) BEGIN{body}")


def upgrade() -> None:
    target = context.config.attributes["bowhead_target"]
    if target not in {"core", "execution", "content"}:
        return
    db = context.get_bind()
    db.exec_driver_sql("SAVEPOINT space_deletion")
    try:
        _admit_frozen_space_rows(db)
        if target == "content":
            db.exec_driver_sql("""CREATE TRIGGER trg_space_deletion_artifact_update
                BEFORE UPDATE OF id,path,workspace_id,deleted_at ON artifacts
                WHEN bowhead_space_artifact_fenced_v1(OLD.id)
                BEGIN SELECT RAISE(ABORT,'artifact Space is being deleted'); END""")
            for action in ("INSERT", "UPDATE OF artifact_id"):
                db.exec_driver_sql(f"""CREATE TRIGGER trg_space_deletion_snapshot_artifact_{action.split()[0].lower()}
                    BEFORE {action} ON canvas_export_snapshot_assets
                    WHEN bowhead_space_artifact_fenced_v1(NEW.artifact_id)
                    BEGIN SELECT RAISE(ABORT,'artifact Space is being deleted'); END""")
        if target != "core":
            return
        db.exec_driver_sql("""CREATE TABLE space_archive_clock (
            workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
            archived_at TEXT NOT NULL CHECK(julianday(archived_at) IS NOT NULL)
        )""")
        db.exec_driver_sql("""CREATE TABLE space_deletion_jobs (
            workspace_id TEXT PRIMARY KEY,
            team_id TEXT NOT NULL,
            requested_by TEXT NOT NULL,
            requested_at TEXT NOT NULL,
            state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','running','completed')),
            next_attempt_at TEXT,
            plan_sealed INTEGER NOT NULL DEFAULT 0,
            completed_at TEXT
        )""")
        db.exec_driver_sql("""CREATE TABLE space_deletion_rows (
            workspace_id TEXT NOT NULL REFERENCES space_deletion_jobs(workspace_id),
            table_name TEXT NOT NULL,
            row_key TEXT NOT NULL,
            PRIMARY KEY(workspace_id,table_name,row_key)
        )""")
        db.exec_driver_sql("CREATE INDEX idx_space_deletion_rows_resource ON space_deletion_rows(table_name,row_key)")
        db.exec_driver_sql("""CREATE TABLE space_deletion_objects (
            workspace_id TEXT NOT NULL REFERENCES space_deletion_jobs(workspace_id),
            kind TEXT NOT NULL CHECK(kind IN ('kb_file','artifact_path')),
            object_key TEXT NOT NULL,
            PRIMARY KEY(workspace_id,kind,object_key)
        )""")
        db.exec_driver_sql("""CREATE TRIGGER trg_space_deletion_blocks_restore
            BEFORE UPDATE OF status ON workspaces
            WHEN NEW.status='active' AND OLD.status='archived'
                AND EXISTS (SELECT 1 FROM space_deletion_jobs j WHERE j.workspace_id=OLD.id AND j.state!='completed')
            BEGIN SELECT RAISE(ABORT,'space deletion is pending'); END""")
        # A matching transition revision proves that the audit event describes the current archive.
        db.exec_driver_sql("""INSERT INTO space_archive_clock(workspace_id, archived_at)
            SELECT w.id, MAX(a.ts)
            FROM workspaces w
            JOIN admin_audit_log a ON a.team_id=w.team_id AND a.target_kind='workspace'
                AND a.target_id=w.id AND a.action='workspace_archived'
            WHERE w.status='archived' AND julianday(a.ts) IS NOT NULL
                AND CASE WHEN json_valid(a.payload_json) THEN json_extract(a.payload_json, '$.previous_revision') END = w.revision-1
            GROUP BY w.id""")
        db.exec_driver_sql("""CREATE TRIGGER trg_space_archive_clock_start
            AFTER UPDATE OF status ON workspaces
            WHEN NEW.status='archived' AND OLD.status!='archived'
            BEGIN
                INSERT INTO space_archive_clock(workspace_id, archived_at)
                VALUES(NEW.id, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
                ON CONFLICT(workspace_id) DO UPDATE SET archived_at=excluded.archived_at;
            END""")
        db.exec_driver_sql("""CREATE TRIGGER trg_space_archive_clock_reset
            AFTER UPDATE OF status ON workspaces
            WHEN NEW.status!='archived' AND OLD.status='archived'
            BEGIN
                DELETE FROM space_archive_clock WHERE workspace_id=NEW.id;
            END""")
    except BaseException:
        db.exec_driver_sql("ROLLBACK TO space_deletion")
        raise
    finally:
        db.exec_driver_sql("RELEASE space_deletion")


def downgrade() -> None:
    raise NotImplementedError("Restore the paired database snapshot to roll back.")
