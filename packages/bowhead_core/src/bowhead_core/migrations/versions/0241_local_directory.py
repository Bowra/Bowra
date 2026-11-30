"""Maintain local Team organization profiles and rule-based group rosters."""

from alembic import context

revision = "0241_local_directory"
down_revision = "0240_matrix_cell_events"
branch_labels = depends_on = None

# Display values remain intact. Keys are Unicode-normalized by the writer.
MATCH = """SELECT m.team_id, m.user_id, g.id AS group_id
    FROM team_members m JOIN users u ON u.id=m.user_id AND u.status='active'
    JOIN groups g ON g.team_id=m.team_id AND g.membership_rule IS NOT NULL AND g.status='active'
    WHERE m.status='active' AND m.org_profile IS NOT NULL
      AND (json_extract(g.membership_rule,'$.department_key') IS NULL OR
           json_extract(m.org_profile,'$.department_key')=json_extract(g.membership_rule,'$.department_key'))
      AND (json_extract(g.membership_rule,'$.title_key') IS NULL OR
           json_extract(m.org_profile,'$.title_key')=json_extract(g.membership_rule,'$.title_key'))"""

NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')"


def reconcile(*, member: bool, ref: str = "NEW") -> str:
    """Apply only the symmetric difference inside the originating write transaction."""
    team = f"{ref}.team_id"
    scope = f"principal_id={ref}.user_id" if member else f"group_id={ref}.id"
    match_scope = f"user_id={ref}.user_id" if member else f"group_id={ref}.id"
    return f"""
      UPDATE group_memberships SET status='removed', removed_at={NOW}
      WHERE team_id={team} AND {scope} AND principal_type='user' AND status='active'
        AND group_id IN (SELECT id FROM groups WHERE team_id={team} AND membership_rule IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM local_directory_matches e WHERE e.team_id={team}
            AND e.group_id=group_memberships.group_id AND e.user_id=group_memberships.principal_id);
      INSERT INTO group_memberships(team_id,group_id,principal_type,principal_id,role,status,created_at)
        SELECT team_id,group_id,'user',user_id,'member','active',{NOW} FROM local_directory_matches
        WHERE team_id={team} AND {match_scope}
        ON CONFLICT(group_id,principal_type,principal_id) DO UPDATE SET
          status='active',role='member',removed_at=NULL,created_at=excluded.created_at WHERE status!='active';
    """


def epoch_trigger(event: str, condition: str) -> str:
    return f"""CREATE TRIGGER local_rule_epoch_{event.split()[0].lower()} AFTER {event} ON group_memberships
        WHEN ({condition}) AND EXISTS(SELECT 1 FROM groups WHERE id=NEW.group_id AND membership_rule IS NOT NULL)
        BEGIN
          INSERT INTO access_policy_state(team_id,epoch,updated_at) VALUES(NEW.team_id,1,{NOW})
            ON CONFLICT(team_id) DO UPDATE SET epoch=epoch+1,updated_at=excluded.updated_at;
          INSERT INTO terminal_authority_scope_epochs(scope_kind,team_id,scope_ref,epoch,row_version,updated_at)
            VALUES ('team_membership',NEW.team_id,NEW.team_id,1,1,{NOW}),('resource_grant',NEW.team_id,NEW.team_id,1,1,{NOW})
            ON CONFLICT(scope_kind,team_id,scope_ref) DO UPDATE SET epoch=epoch+1,row_version=row_version+1,updated_at=excluded.updated_at;
        END"""


CLEAR_MANAGER = """UPDATE team_members SET org_manager_id=NULL, org_revision=org_revision+1
                   WHERE team_id=OLD.team_id AND org_manager_id=OLD.user_id;"""

DDL = (
    "ALTER TABLE team_members ADD COLUMN org_profile TEXT",
    "ALTER TABLE team_members ADD COLUMN org_manager_id TEXT REFERENCES users(id) ON DELETE SET NULL",
    "ALTER TABLE team_members ADD COLUMN org_revision INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE groups ADD COLUMN membership_rule TEXT CHECK(membership_rule IS NULL OR (workspace_id='' AND directory_managed=0))",
    "CREATE INDEX idx_local_rule_team ON groups(team_id) WHERE membership_rule IS NOT NULL",
    "CREATE INDEX idx_org_manager ON team_members(team_id,org_manager_id) WHERE org_manager_id IS NOT NULL",
    f"CREATE VIEW local_directory_matches AS {MATCH}",
    f"""CREATE TRIGGER local_directory_profile AFTER UPDATE OF org_profile,status ON team_members
        WHEN NEW.org_profile IS NOT OLD.org_profile OR (NEW.status!=OLD.status AND NEW.org_profile IS NOT NULL)
        BEGIN {reconcile(member=True)} END""",
    f"""CREATE TRIGGER local_directory_departure AFTER UPDATE OF status ON team_members
        WHEN NEW.status='removed' AND OLD.status='active' BEGIN {CLEAR_MANAGER} END""",
    f"""CREATE TRIGGER local_directory_remove AFTER DELETE ON team_members BEGIN
        {reconcile(member=True, ref="OLD")} {CLEAR_MANAGER} END""",
    """CREATE TRIGGER local_directory_account AFTER UPDATE OF status ON users WHEN NEW.status!=OLD.status BEGIN
        UPDATE team_members SET org_revision=org_revision+1 WHERE user_id=NEW.id AND org_profile IS NOT NULL;
        UPDATE team_members SET org_manager_id=NULL,org_revision=org_revision+1 WHERE org_manager_id=NEW.id AND NEW.status!='active';
        END""",
    f"""CREATE TRIGGER local_directory_account_roster AFTER UPDATE OF org_revision ON team_members
        WHEN NEW.org_profile IS NOT NULL AND OLD.org_profile IS NEW.org_profile AND OLD.org_manager_id IS NEW.org_manager_id
        BEGIN {reconcile(member=True)} END""",
    f"""CREATE TRIGGER local_directory_group_insert AFTER INSERT ON groups WHEN NEW.membership_rule IS NOT NULL
        BEGIN {reconcile(member=False)} END""",
    f"""CREATE TRIGGER local_directory_group_update AFTER UPDATE OF membership_rule,status ON groups
        WHEN OLD.membership_rule IS NOT NEW.membership_rule OR (NEW.membership_rule IS NOT NULL AND OLD.status!=NEW.status)
        BEGIN {reconcile(member=False)} END""",
    epoch_trigger("INSERT", "NEW.status='active'"),
    epoch_trigger("UPDATE OF status", "OLD.status!=NEW.status"),
)


def upgrade() -> None:
    if context.config.attributes["bowhead_target"] != "core":
        return
    db = context.get_bind()
    db.exec_driver_sql("SAVEPOINT local_directory")
    try:
        for statement in DDL:
            db.exec_driver_sql(statement)
        db.exec_driver_sql("RELEASE local_directory")
    except BaseException:
        db.exec_driver_sql("ROLLBACK TO local_directory")
        db.exec_driver_sql("RELEASE local_directory")
        raise


def downgrade() -> None:
    raise NotImplementedError("Restore the paired database snapshot to roll back.")
