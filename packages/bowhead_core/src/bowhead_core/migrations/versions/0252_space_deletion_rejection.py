"""Persist terminal eligibility failures for Space deletion jobs."""

from alembic import context

revision = "0252_space_deletion_rejection"
down_revision = "0251_space_deletion"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if context.config.attributes["bowhead_target"] != "core":
        return
    db = context.get_bind()
    db.exec_driver_sql("SAVEPOINT space_deletion_rejection")
    try:
        db.exec_driver_sql("ALTER TABLE space_deletion_jobs ADD COLUMN failure_json TEXT CHECK(json_valid(failure_json) OR failure_json IS NULL)")
        db.exec_driver_sql("DROP TRIGGER trg_space_deletion_blocks_restore")
        db.exec_driver_sql("""CREATE TRIGGER trg_space_deletion_blocks_restore
            BEFORE UPDATE OF status ON workspaces
            WHEN NEW.status='active' AND OLD.status='archived' AND EXISTS (
                SELECT 1 FROM space_deletion_jobs j WHERE j.workspace_id=OLD.id AND j.state!='completed'
                AND (j.failure_json IS NULL OR j.plan_sealed=1)
            )
            BEGIN SELECT RAISE(ABORT,'space deletion is pending'); END""")
    except BaseException:
        db.exec_driver_sql("ROLLBACK TO space_deletion_rejection")
        raise
    finally:
        db.exec_driver_sql("RELEASE space_deletion_rejection")


def downgrade() -> None:
    raise NotImplementedError("Restore the paired database snapshot to roll back.")
