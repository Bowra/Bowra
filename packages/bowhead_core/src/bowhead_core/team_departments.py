"""Team-local organizational units. Names and display paths never identify a grant."""

from __future__ import annotations

import hashlib
import json
import os
import unicodedata
from dataclasses import dataclass
from uuid import uuid4

import aiosqlite

from bowhead_core.sqlite_domain_runtime import connect


def departments_enabled() -> bool:
    return all(os.environ.get(key, "").strip() == "1" for key in ("FEATURE_LOCAL_DIRECTORY", "FEATURE_LOCAL_DEPARTMENTS"))


def version(data: object) -> str:
    """Opaque optimistic concurrency check. Authorization is checked separately."""
    return hashlib.sha256(json.dumps(data, separators=(",", ":")).encode()).hexdigest()


@dataclass(frozen=True)
class Department:
    id: str
    name: str
    parent_id: str | None
    path: str
    depth: int
    member_count: int


@dataclass(frozen=True)
class Directory:
    items: list[Department]
    revision: str

    def scope(self, department_id: str, descendants: bool) -> set[str]:
        found: set[str] = set()
        for item in self.items:
            if item.id == department_id or (descendants and item.parent_id in found):
                found.add(item.id)
        if not found:
            raise ValueError("department_missing")
        return found

    def check(self, expected: str | None) -> None:
        if expected != self.revision:
            raise ValueError("department_stale")


async def load_directory(db: aiosqlite.Connection, team_id: str, *, counts: bool = False) -> Directory:
    async with db.execute(
        "SELECT id,name,parent_id,revision FROM team_departments WHERE team_id=? AND retired=0 ORDER BY name_key,id",
        (team_id,),
    ) as cursor:
        rows = await cursor.fetchall()
    members: dict[str, int] = {}
    if counts and rows:
        async with db.execute(
            """SELECT a.value,COUNT(*) FROM team_members m JOIN users u ON u.id=m.user_id,
               json_each(m.org_profile,'$.department_ids') a
               WHERE m.team_id=? AND m.status='active' AND u.status='active' GROUP BY a.value""",
            (team_id,),
        ) as cursor:
            members = {row[0]: row[1] for row in await cursor.fetchall()}
    children: dict[str | None, list[tuple[str, str]]] = {}
    for unit, name, parent, _ in rows:
        children.setdefault(parent, []).append((unit, name))
    items: list[Department] = []
    pending = [(unit, name, None, "", 0) for unit, name in reversed(children.get(None, []))]
    while pending:
        unit, name, parent, prefix, depth = pending.pop()
        path = f"{prefix} / {name}" if prefix else name
        items.append(Department(unit, name, parent, path, depth, members.get(unit, 0)))
        for child, label in reversed(children.get(unit, [])):
            pending.append((child, label, unit, path, depth + 1))
    if len(items) != len(rows):
        raise ValueError("department_cycle")
    return Directory(items, version([team_id, [(row[0], row[3]) for row in rows]]))


async def list_departments(path: str, team_id: str) -> Directory:
    async with connect(path) as db:
        await db.execute("BEGIN")
        return await load_directory(db, team_id, counts=True)


async def save_department(
    path: str, team_id: str, *, department_id: str | None, name: str, parent_id: str | None, retire: bool, revision: str
) -> str:
    name = name.strip()
    key = unicodedata.normalize("NFKC", name).casefold()
    if not retire and not key.strip():
        raise ValueError("department_name")
    async with connect(path) as db:
        await db.execute("BEGIN IMMEDIATE")
        directory = await load_directory(db, team_id)
        directory.check(revision)
        active = {d.id: d for d in directory.items}
        if department_id is not None and department_id not in active:
            raise KeyError("department_missing")
        if retire:
            if not department_id:
                raise ValueError("department_missing")
            if any(d.parent_id == department_id for d in directory.items):
                raise ValueError("department_children")
            await db.execute("UPDATE team_departments SET retired=1, revision=revision+1 WHERE team_id=? AND id=?", (team_id, department_id))
        else:
            if parent_id is not None and parent_id not in active:
                raise ValueError("department_missing")
            if department_id and parent_id in directory.scope(department_id, True):
                raise ValueError("department_cycle")
            async with db.execute(
                "SELECT id FROM team_departments WHERE team_id=? AND parent_id IS ? AND name_key=? AND retired=0",
                (team_id, parent_id, key),
            ) as cursor:
                sibling = await cursor.fetchone()
            if sibling and sibling[0] != department_id:
                raise ValueError("department_duplicate")
            if department_id is None:
                department_id = "dept_" + uuid4().hex[:12]
                await db.execute(
                    "INSERT INTO team_departments(id,team_id,parent_id,name,name_key) VALUES(?,?,?,?,?)",
                    (department_id, team_id, parent_id, name, key),
                )
            elif (name, parent_id) != (active[department_id].name, active[department_id].parent_id):
                await db.execute(
                    "UPDATE team_departments SET parent_id=?,name=?,name_key=?,revision=revision+1 WHERE team_id=? AND id=?",
                    (parent_id, name, key, team_id, department_id),
                )
        await db.commit()
        return department_id
