"""Team-owned organization profiles and explicit group membership conditions."""

from __future__ import annotations

import json
import os
import unicodedata
from dataclasses import dataclass
from typing import TypedDict

import aiosqlite

from bowhead_core.sqlite_domain_runtime import connect


def local_directory_enabled() -> bool:
    return os.environ.get("FEATURE_LOCAL_DIRECTORY", "").strip() == "1"


def _key(value: str) -> str | None:
    return unicodedata.normalize("NFKC", value).casefold() or None


def _fields(department: str, title: str) -> dict[str, str | None]:
    return {"department": department, "title": title, "department_key": _key(department), "title_key": _key(title)}


@dataclass(frozen=True)
class GroupRule:
    department: str
    title: str
    revision: int

    def encode(self) -> str:
        if not (self.department or self.title):
            raise ValueError("empty_rule")
        return json.dumps({**_fields(self.department, self.title), "revision": self.revision})

    @classmethod
    def decode(cls, raw: str) -> GroupRule:
        fields = json.loads(raw)
        return cls(fields["department"], fields["title"], fields["revision"])


@dataclass(frozen=True)
class MemberProfile:
    department: str
    title: str
    manager_id: str | None
    manager_label: str | None
    revision: int


async def _profile(db: aiosqlite.Connection, team_id: str, user_id: str) -> MemberProfile:
    async with db.execute(
        """SELECT m.org_profile, m.org_manager_id, COALESCE(NULLIF(manager.display_name,''), manager.email), m.org_revision
           FROM team_members m JOIN users u ON u.id=m.user_id AND u.status='active'
           LEFT JOIN users manager ON manager.id=m.org_manager_id
           WHERE m.team_id=? AND m.user_id=? AND m.status='active'""",
        (team_id, user_id),
    ) as cur:
        row = await cur.fetchone()
    if row is None:
        raise KeyError("member_not_found")
    fields = json.loads(row[0] or "{}")
    return MemberProfile(fields.get("department", ""), fields.get("title", ""), row[1], row[2], row[3])


async def read_profile(path: str, team_id: str, user_id: str) -> MemberProfile:
    async with connect(path) as db:
        return await _profile(db, team_id, user_id)


async def save_profile(path: str, team_id: str, user_id: str, *, department: str, title: str, manager_id: str | None, revision: int) -> MemberProfile:
    async with connect(path) as db:
        await db.execute("BEGIN IMMEDIATE")
        current = await _profile(db, team_id, user_id)
        if (department, title, manager_id) == (current.department, current.title, current.manager_id):
            return current
        if current.revision != revision:
            raise ValueError("stale_revision")
        if manager_id:
            try:
                await _profile(db, team_id, manager_id)
            except KeyError:
                raise ValueError("manager_not_in_team") from None
            # UNION bounds traversal even if an imported legacy reporting chain contains a cycle.
            async with db.execute(
                """WITH RECURSIVE chain(id) AS (
                    SELECT ? UNION SELECT m.org_manager_id FROM team_members m JOIN chain ON m.user_id=chain.id
                    WHERE m.team_id=? AND m.status='active' AND m.org_manager_id IS NOT NULL
                ) SELECT 1 FROM chain WHERE id=?""",
                (manager_id, team_id, user_id),
            ) as cur:
                if await cur.fetchone():
                    raise ValueError("manager_cycle")
        await db.execute(
            "UPDATE team_members SET org_profile=?,org_manager_id=?,org_revision=org_revision+1 WHERE team_id=? AND user_id=?",
            (json.dumps(_fields(department, title)), manager_id, team_id, user_id),
        )
        result = await _profile(db, team_id, user_id)
        await db.commit()
        return result


class PreviewMember(TypedDict):
    user_id: str
    display_name: str | None
    email: str


class RulePreview(TypedDict):
    total: int
    items: list[PreviewMember]


async def preview_rule(path: str, team_id: str, rule: GroupRule) -> RulePreview:
    parameters = {"team": team_id, "rule": rule.encode()}
    async with connect(path) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute(
            """SELECT u.id AS user_id,u.display_name,u.email,COUNT(*) OVER() AS total
               FROM team_members m JOIN users u ON u.id=m.user_id AND u.status='active'
               WHERE m.team_id=:team AND m.status='active' AND m.org_profile IS NOT NULL
                 AND (json_extract(:rule,'$.department_key') IS NULL OR
                      json_extract(m.org_profile,'$.department_key')=json_extract(:rule,'$.department_key'))
                 AND (json_extract(:rule,'$.title_key') IS NULL OR
                      json_extract(m.org_profile,'$.title_key')=json_extract(:rule,'$.title_key'))
               ORDER BY u.email,u.id LIMIT 50""",
            parameters,
        ) as cur:
            rows = await cur.fetchall()
    return {
        "total": rows[0]["total"] if rows else 0,
        "items": [{"user_id": row["user_id"], "display_name": row["display_name"], "email": row["email"]} for row in rows],
    }


async def update_rule(path: str, team_id: str, group_id: str, rule: GroupRule) -> GroupRule:
    async with connect(path) as db:
        await db.execute("BEGIN IMMEDIATE")
        async with db.execute("SELECT membership_rule FROM groups WHERE team_id=? AND id=? AND status='active'", (team_id, group_id)) as cur:
            row = await cur.fetchone()
        if row is None:
            raise KeyError("group_not_found")
        if not row[0]:
            raise ValueError("not_rule_group")
        current = GroupRule.decode(row[0])
        if (current.department, current.title) == (rule.department, rule.title):
            return current
        if current.revision != rule.revision:
            raise ValueError("stale_revision")
        current = GroupRule(rule.department, rule.title, current.revision + 1)
        await db.execute(
            "UPDATE groups SET membership_rule=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE team_id=? AND id=?",
            (current.encode(), team_id, group_id),
        )
        await db.commit()
        return current
