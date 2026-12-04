"""Record the Datarc workspace a query result file was read from.

Revision ID: 0248_artifact_datarc_source
Revises: 0247_im_space_intro

docs/sprints/datarc-source-labels-2026-11-30/tech-design.md §3.1. Two nullable columns on
``artifacts``: ``datarc_workspace_id`` and ``datarc_workspace_name``, written by the insert of a
``bi_query`` result and NULL for every other file. They let every listing that shows a model a
result file name its Datarc workspace, in later Turns too. They are provenance, so they are
immutable once written. No index (nothing filters by them) and no backfill.
"""

from alembic import context

revision = "0248_artifact_datarc_source"
down_revision = "0247_im_space_intro"
branch_labels = None
depends_on = None

COLUMNS = (
    ("datarc_workspace_id", "TEXT"),
    ("datarc_workspace_name", "TEXT"),
)
SOURCE_IMMUTABLE = """CREATE TRIGGER trg_artifact_datarc_source_immutable BEFORE UPDATE OF datarc_workspace_id,datarc_workspace_name ON artifacts
WHEN OLD.datarc_workspace_id IS NOT NEW.datarc_workspace_id OR OLD.datarc_workspace_name IS NOT NEW.datarc_workspace_name
BEGIN SELECT RAISE(ABORT,'artifact_datarc_source_immutable'); END"""


def upgrade() -> None:
    if context.config.attributes["bowhead_target"] != "content":
        return
    db = context.get_bind()
    db.exec_driver_sql("SAVEPOINT artifact_datarc_source")
    try:
        for column, declaration in COLUMNS:
            db.exec_driver_sql(f"ALTER TABLE artifacts ADD COLUMN {column} {declaration}")
        db.exec_driver_sql(SOURCE_IMMUTABLE)
        db.exec_driver_sql("RELEASE artifact_datarc_source")
    except BaseException:
        db.exec_driver_sql("ROLLBACK TO artifact_datarc_source")
        db.exec_driver_sql("RELEASE artifact_datarc_source")
        raise


def downgrade() -> None:
    raise NotImplementedError("Restore the paired database snapshot to roll back.")
