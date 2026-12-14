"""Add Team-owned organizational units and ID-scoped local group matching."""

from alembic import context

revision = "0259_team_departments"
down_revision = "0258_trace_evidence"
branch_labels = depends_on = None

# The existing roster and epoch triggers read this view. A member with more
# than one matching affiliation must still produce just one membership.
DDL = (
    """CREATE TABLE team_departments(
        id TEXT PRIMARY KEY NOT NULL,
        team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        parent_id TEXT,
        name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 200),
        name_key TEXT NOT NULL,
        retired INTEGER NOT NULL DEFAULT 0 CHECK(retired IN (0,1)),
        revision INTEGER NOT NULL DEFAULT 1,
        UNIQUE(team_id,id),
        CHECK(parent_id IS NULL OR parent_id != id),
        FOREIGN KEY(team_id,parent_id) REFERENCES team_departments(team_id,id)
    )""",
    """CREATE UNIQUE INDEX idx_team_department_siblings
        ON team_departments(team_id,coalesce(parent_id,''),name_key) WHERE retired=0""",
    "CREATE INDEX idx_team_department_parent ON team_departments(team_id,parent_id)",
    "DROP VIEW local_directory_matches",
    """CREATE VIEW local_directory_matches AS
        SELECT m.team_id,m.user_id,g.id AS group_id
        FROM team_members m JOIN users u ON u.id=m.user_id AND u.status='active'
        JOIN groups g ON g.team_id=m.team_id AND g.membership_rule IS NOT NULL AND g.status='active'
        WHERE m.status='active' AND m.org_profile IS NOT NULL
          AND (json_extract(g.membership_rule,'$.department_key') IS NULL OR
               json_extract(m.org_profile,'$.department_key')=json_extract(g.membership_rule,'$.department_key'))
          AND (json_extract(g.membership_rule,'$.title_key') IS NULL OR
               json_extract(m.org_profile,'$.title_key')=json_extract(g.membership_rule,'$.title_key'))
          AND (json_extract(g.membership_rule,'$.department_id') IS NULL OR EXISTS (
              WITH RECURSIVE scope(id,parent_id) AS (
                SELECT d.id,d.parent_id FROM json_each(m.org_profile,'$.department_ids') a
                  JOIN team_departments d ON d.id=a.value AND d.team_id=m.team_id AND d.retired=0
                UNION
                SELECT d.id,d.parent_id FROM scope s JOIN team_departments d ON d.id=s.parent_id
                WHERE d.team_id=m.team_id AND d.retired=0 AND json_extract(g.membership_rule,'$.include_descendants')=1
              )
              SELECT 1 FROM scope WHERE id=json_extract(g.membership_rule,'$.department_id')
          ))""",
    # Touch only profiles in the moved branch. The 0241 triggers reconcile
    # each against both the previous roster and the new hierarchy atomically.
    """CREATE TRIGGER local_department_move AFTER UPDATE OF parent_id ON team_departments
        WHEN NEW.parent_id IS NOT OLD.parent_id BEGIN
        UPDATE team_members SET org_revision=org_revision+1
        WHERE team_id=NEW.team_id AND org_profile IS NOT NULL AND EXISTS (
          WITH RECURSIVE branch(id) AS (
            SELECT NEW.id UNION SELECT d.id FROM team_departments d JOIN branch b ON d.parent_id=b.id
              WHERE d.team_id=NEW.team_id AND d.retired=0
          )
          SELECT 1 FROM json_each(org_profile,'$.department_ids') a JOIN branch b ON a.value=b.id
        );
        END""",
    """CREATE TRIGGER local_department_retire AFTER UPDATE OF retired ON team_departments
        WHEN NEW.retired=1 AND OLD.retired=0 BEGIN
        UPDATE team_members SET org_revision=org_revision+1,
            org_profile=json_set(org_profile,'$.department_ids',(
                SELECT json_group_array(value) FROM json_each(org_profile,'$.department_ids') WHERE value!=NEW.id
            ))
        WHERE team_id=NEW.team_id AND org_profile IS NOT NULL
          AND EXISTS(SELECT 1 FROM json_each(org_profile,'$.department_ids') WHERE value=NEW.id);
        END""",
)


def upgrade() -> None:
    if context.config.attributes["bowhead_target"] != "core":
        return
    db = context.get_bind()
    db.exec_driver_sql("SAVEPOINT team_departments")
    try:
        for statement in DDL:
            db.exec_driver_sql(statement)
        db.exec_driver_sql("RELEASE team_departments")
    except BaseException:
        db.exec_driver_sql("ROLLBACK TO team_departments")
        db.exec_driver_sql("RELEASE team_departments")
        raise


def downgrade() -> None:
    raise NotImplementedError("Restore the paired database snapshot to roll back.")
