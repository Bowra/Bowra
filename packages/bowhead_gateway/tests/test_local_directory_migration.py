"""Upgrade existing manual and directory groups without changing their grants."""

from contextlib import closing
from importlib import import_module

from alembic.script import ScriptDirectory
from bowhead_cli.migrate import upgrade
from bowhead_core.sqlite_domain_runtime import connect_sync
from bowhead_core.sqlite_domains import DOMAIN_TARGET_FILES

migration = import_module("bowhead_core.migrations.versions.0241_local_directory")


def test_local_directory_preserves_existing_rosters(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'bowhead.db'}"
    monkeypatch.setattr(ScriptDirectory, "get_heads", lambda _: [migration.down_revision])
    upgrade(url)
    core = tmp_path / DOMAIN_TARGET_FILES["core"]
    with closing(connect_sync(core)) as db:
        for managed in (0, 1):
            group = f"grp_{managed}"
            db.execute(
                "INSERT INTO groups(id,team_id,name,created_at,updated_at,directory_managed) VALUES(?,'team',?,'t','t',?)", (group, group, managed)
            )
            db.execute(
                "INSERT INTO group_memberships(team_id,group_id,principal_type,principal_id,role,status,created_at) VALUES('team',?,'user','reader','member','active','t')",
                (group,),
            )
            db.execute(
                "INSERT INTO resource_grants(id,team_id,resource_kind,resource_id,principal_type,principal_id,permission,created_at,updated_at) VALUES(?,'team','report','report','group',?,'read','t','t')",
                (f"grant_{managed}", group),
            )
        db.commit()
    monkeypatch.setattr(ScriptDirectory, "get_heads", lambda _: [migration.revision])
    upgrade(url)
    upgrade(url)
    departments = import_module("bowhead_core.migrations.versions.0259_team_departments")
    monkeypatch.setattr(ScriptDirectory, "get_heads", lambda _: [departments.revision])
    upgrade(url)
    upgrade(url)
    for domain, filename in DOMAIN_TARGET_FILES.items():
        with closing(connect_sync(tmp_path / filename)) as db:
            assert bool(db.execute("SELECT 1 FROM sqlite_master WHERE name='team_departments'").fetchone()) == (domain == "core")
            assert bool(db.execute("SELECT 1 FROM sqlite_master WHERE name='local_directory_matches'").fetchone()) == (domain == "core")
    with closing(connect_sync(core)) as db:
        assert db.execute("SELECT id,membership_rule,directory_managed FROM groups ORDER BY id").fetchall() == [
            ("grp_0", None, 0),
            ("grp_1", None, 1),
        ]
        assert db.execute("SELECT group_id,principal_id,status FROM group_memberships ORDER BY group_id").fetchall() == [
            ("grp_0", "reader", "active"),
            ("grp_1", "reader", "active"),
        ]
        assert db.execute("SELECT principal_id,permission FROM resource_grants ORDER BY id").fetchall() == [("grp_0", "read"), ("grp_1", "read")]
        assert not db.execute("SELECT * FROM local_directory_matches").fetchall()
