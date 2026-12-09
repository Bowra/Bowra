"""Clean up knowledge-scope grants left by older Space deletion plans."""

from alembic import context

revision = "0255_space_kb_grant_cleanup"
down_revision = "0254_space_deletion_retry"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if context.config.attributes["bowhead_target"] != "core":
        return
    db = context.get_bind()
    db.exec_driver_sql("PRAGMA main.secure_delete=ON")
    db.exec_driver_sql("""
        DELETE FROM resource_grants
        WHERE id IN (
            SELECT g.id
            FROM space_deletion_jobs j
            JOIN resource_grants g ON g.team_id=j.team_id AND g.resource_kind='kb_scope'
                AND g.resource_id IN ('workspace:' || j.workspace_id, 'space:' || j.workspace_id)
            WHERE (j.state='completed' OR j.plan_sealed=1)
                AND NOT EXISTS (SELECT 1 FROM workspaces w WHERE w.id=j.workspace_id)
        )
    """)
    db.exec_driver_sql("""
        INSERT OR IGNORE INTO space_deletion_rows (workspace_id, table_name, row_key)
        SELECT j.workspace_id, 'resource_grants', json_array(g.id)
        FROM space_deletion_jobs j
        JOIN workspaces w ON w.id=j.workspace_id AND w.team_id=j.team_id AND w.status='archived'
        JOIN resource_grants g ON g.team_id=j.team_id AND g.resource_kind='kb_scope'
            AND g.resource_id IN ('workspace:' || j.workspace_id, 'space:' || j.workspace_id)
        WHERE j.plan_sealed=1 AND j.state!='completed'
    """)


def downgrade() -> None:
    raise NotImplementedError("Restore the paired database snapshot to roll back.")
