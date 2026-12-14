"""Team-owned organization profiles and explicit group membership conditions."""

from __future__ import annotations

import json
import os
import unicodedata
from dataclasses import dataclass, replace
from typing import TypedDict

import aiosqlite

from bowhead_core.sqlite_domain_runtime import connect
from bowhead_core.team_departments import departments_enabled, load_directory, version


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

    department_id: str | None = None
    include_descendants: bool = False

    def encode(self) -> str:
        if self.department_id:
            if self.department:
                raise ValueError("mixed_department")
            return json.dumps(
                {
                    **_fields("", self.title),
                    "department_id": self.department_id,
                    "include_descendants": self.include_descendants,
                    "revision": self.revision,
                }
            )
        if self.include_descendants:
            raise ValueError("department_missing")
        if not (self.department or self.title):
            raise ValueError("empty_rule")
        return json.dumps({**_fields(self.department, self.title), "revision": self.revision})

    @classmethod
    def decode(cls, raw: str) -> GroupRule:
        fields = json.loads(raw)
        return cls(fields["department"], fields["title"], fields["revision"], fields.get("department_id"), fields.get("include_descendants", False))


@dataclass(frozen=True)
class MemberProfile:
    department: str
    title: str
    manager_id: str | None
    manager_label: str | None
    revision: int
    department_ids: tuple[str, ...] = ()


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
    return MemberProfile(fields.get("department", ""), fields.get("title", ""), row[1], row[2], row[3], tuple(fields.get("department_ids", [])))


async def read_profile(path: str, team_id: str, user_id: str) -> MemberProfile:
    async with connect(path) as db:
        return await _profile(db, team_id, user_id)


class ProfileImpact(TypedDict):
    added: list[str]
    removed: list[str]
    retained_by_name: list[str]


async def preview_profile(
    path: str, team_id: str, user_id: str, *, department: str, title: str, department_ids: list[str], directory_revision: str, revision: int
) -> ProfileImpact:
    """Read the effect of a proposed transfer without modifying the roster or policy epochs."""
    async with connect(path) as db:
        await db.execute("BEGIN")
        current = await _profile(db, team_id, user_id)
        if current.revision != revision:
            raise ValueError("stale_revision")
        directory = await load_directory(db, team_id)
        directory.check(directory_revision)
        direct = set(department_ids)
        ancestors = direct.copy()
        if direct.difference(item.id for item in directory.items):
            raise ValueError("department_missing")
        for unit in reversed(directory.items):
            if unit.id in ancestors and unit.parent_id:
                ancestors.add(unit.parent_id)
        result = ProfileImpact(added=[], removed=[], retained_by_name=[])
        async with db.execute(
            """SELECT g.name,g.membership_rule,m.principal_id
               FROM groups g LEFT JOIN group_memberships m ON m.team_id=g.team_id AND m.group_id=g.id
                 AND m.principal_type='user' AND m.principal_id=? AND m.status='active'
               WHERE g.team_id=? AND g.status='active' AND g.membership_rule IS NOT NULL ORDER BY g.name,g.id""",
            (user_id, team_id),
        ) as cursor:
            async for name, raw, existing in cursor:
                rule = GroupRule.decode(raw)
                scope = ancestors if rule.include_descendants else direct
                matches = (
                    (not rule.department_id or rule.department_id in scope)
                    and (not rule.department or _key(rule.department) == _key(department))
                    and (not rule.title or _key(rule.title) == _key(title))
                )
                if matches and not existing:
                    result["added"].append(name)
                elif not matches and existing:
                    result["removed"].append(name)
                elif matches and rule.department:
                    result["retained_by_name"].append(name)
        return result


async def save_profile(
    path: str,
    team_id: str,
    user_id: str,
    *,
    department: str,
    title: str,
    manager_id: str | None,
    revision: int,
    department_ids: list[str] | None = None,
    directory_revision: str | None = None,
) -> MemberProfile:
    async with connect(path) as db:
        await db.execute("BEGIN IMMEDIATE")
        current = await _profile(db, team_id, user_id)
        ids = current.department_ids
        if department_ids is not None:
            directory = await load_directory(db, team_id)
            directory.check(directory_revision)
            ids = tuple(sorted(set(department_ids)))
            if set(ids).difference(item.id for item in directory.items):
                raise ValueError("department_missing")
        if (department, title, manager_id, ids) == (current.department, current.title, current.manager_id, current.department_ids):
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
            (json.dumps({**_fields(department, title), "department_ids": ids}), manager_id, team_id, user_id),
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
    token: str
    added: list[PreviewMember]
    removed: list[PreviewMember]
    added_count: int
    removed_count: int


async def _preview(db: aiosqlite.Connection, team_id: str, rule: GroupRule, group_id: str | None) -> RulePreview:
    encoded = rule.encode()
    scope = None
    tree = ""
    if rule.department_id:
        directory = await load_directory(db, team_id)
        scope = json.dumps(sorted(directory.scope(rule.department_id, rule.include_descendants)))
        tree = directory.revision
    previous = None
    if group_id is not None:
        async with db.execute("SELECT membership_rule FROM groups WHERE team_id=? AND id=? AND status='active'", (team_id, group_id)) as cursor:
            row = await cursor.fetchone()
        if not row or not row[0]:
            raise KeyError("group_not_found")
        previous = row[0]
    # Keep the response bounded. The digest covers even the members beyond the first page.
    async with db.execute(
        """WITH matches AS (
          SELECT m.user_id FROM team_members m
           WHERE m.team_id=:team AND m.status='active' AND m.org_profile IS NOT NULL
             AND (json_extract(:rule,'$.department_key') IS NULL OR
                  json_extract(m.org_profile,'$.department_key')=json_extract(:rule,'$.department_key'))
             AND (json_extract(:rule,'$.title_key') IS NULL OR
                  json_extract(m.org_profile,'$.title_key')=json_extract(:rule,'$.title_key'))
             AND (:scope IS NULL OR EXISTS (SELECT 1 FROM json_each(m.org_profile,'$.department_ids') a
                                             WHERE a.value IN (SELECT value FROM json_each(:scope))))
        ), current_members AS (
          SELECT principal_id FROM group_memberships
           WHERE team_id=:team AND group_id=:group AND principal_type='user' AND status='active'
        )
        SELECT u.id,u.display_name,u.email,m.user_id IS NOT NULL,old.principal_id IS NOT NULL
        FROM (SELECT user_id FROM matches UNION SELECT principal_id FROM current_members) ids
        JOIN users u ON u.id=ids.user_id AND u.status='active'
        LEFT JOIN matches m ON m.user_id=u.id LEFT JOIN current_members old ON old.principal_id=u.id
        ORDER BY u.email,u.id""",
        {"team": team_id, "group": group_id, "rule": encoded, "scope": scope},
    ) as cursor:
        rows = await cursor.fetchall()

    def sample(rows: list) -> list[PreviewMember]:
        return [PreviewMember(user_id=r[0], display_name=r[1], email=r[2]) for r in rows[:50]]

    members = [r for r in rows if r[3]]
    added = [r for r in members if group_id and not r[4]]
    removed = [r for r in rows if not r[3]]
    token = version([team_id, tree, group_id, previous, encoded, [(r[0], r[3], r[4]) for r in rows]])
    return RulePreview(
        total=len(members),
        items=sample(members),
        token=token,
        added=sample(added),
        removed=sample(removed),
        added_count=len(added),
        removed_count=len(removed),
    )


async def preview_rule(path: str, team_id: str, rule: GroupRule, group_id: str | None = None) -> RulePreview:
    async with connect(path) as db:
        await db.execute("BEGIN")
        return await _preview(db, team_id, rule, group_id)


async def check_preview(db: aiosqlite.Connection, team_id: str, rule: GroupRule, token: str | None, group_id: str | None = None) -> None:
    expected = await _preview(db, team_id, replace(rule, revision=1), group_id)
    if expected["token"] != token:
        raise ValueError("preview_stale")


async def update_rule(path: str, team_id: str, group_id: str, rule: GroupRule, preview_token: str | None = None) -> GroupRule:
    async with connect(path) as db:
        await db.execute("BEGIN IMMEDIATE")
        async with db.execute("SELECT membership_rule FROM groups WHERE team_id=? AND id=? AND status='active'", (team_id, group_id)) as cur:
            row = await cur.fetchone()
        if row is None:
            raise KeyError("group_not_found")
        if not row[0]:
            raise ValueError("not_rule_group")
        current = GroupRule.decode(row[0])
        if current.department_id and not departments_enabled():
            raise KeyError("departments_disabled")
        if replace(rule, revision=current.revision) == current:
            return current
        if current.revision != rule.revision:
            raise ValueError("stale_revision")
        if current.department_id or rule.department_id or preview_token is not None:
            await check_preview(db, team_id, rule, preview_token, group_id)
        updated = replace(rule, revision=current.revision + 1)
        await db.execute(
            "UPDATE groups SET membership_rule=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE team_id=? AND id=?",
            (updated.encode(), team_id, group_id),
        )
        await db.commit()
        return updated
