"""Freeze exact ownership keys before a Space deletion crosses storage domains."""

from __future__ import annotations

import json
from collections import defaultdict

import aiosqlite

from bowhead_core.account_erasure import _PARENTS, _POLICY, _q, key_sql, reviewed_schema
from bowhead_core.space_governance import SpaceGovernanceError
from bowhead_core.sqlite_domains import TABLE_DOMAINS

# Financial witnesses and Team-level Agent release history have their own retention.
_RETAINED = frozenset(
    {
        "admin_audit_log",
        "credit_ledger",
        "credit_model_usage",
        "llm_usage_daily",
        "teams",
        "users",
        "team_members",
        "agent_eval_plan",
        "agent_version_automation_grant",
    }
)
_SCOPES = {
    "workspaces": "id=?",
    "memory_entries": "subject_type='workspace' AND subject_id=?",
    "memory_notes": "subject_type='workspace' AND subject_id=?",
    "resource_grants": """(
        (resource_kind='workspace' AND resource_id=?)
        OR (principal_type='workspace' AND principal_id=?)
        OR (resource_kind='kb_scope' AND team_id=(SELECT team_id FROM workspaces WHERE id=?)
            AND resource_id IN ('workspace:' || ?, 'space:' || ?))
    )""",
}
# Edges absent from ordinary FKs after the domain split.
_EXTRA_PARENTS = {
    "old_session_id": ("sessions", "id"),
    "origin_session_id": ("sessions", "id"),
    "actual_session_id": ("sessions", "id"),
    "group_id": ("groups", "id"),
    "notification_id": ("notification_items", "id"),
    "record_id": ("llm_request_records", "id"),
    "snapshot_id": ("canvas_export_snapshots", "id"),
}


_RESOURCE_KINDS = {"artifacts": "artifact", "canvases": "canvas", "sessions": "report"}
_EXPLICIT_LINKS = {
    "resource_grants": ("resource_id", "resource_kind", _RESOURCE_KINDS),
    "catalog_localized_listing": ("resource_id", "resource_kind", _RESOURCE_KINDS),
    "access_requests": ("resource_id", "kind", _RESOURCE_KINDS),
    "notification_items": ("subject_id", "subject_type", {**_RESOURCE_KINDS, "sessions": "session", "turns": "turn", "workspaces": "workspace"}),
    "user_result_pins": ("target_id", "target_kind", {"artifacts": "file", "sessions": "report"}),
    "terminal_auth_scope_epochs": ("scope_ref", "scope_kind", {"sessions": "session_visibility"}),
}


async def freeze_space_rows(
    db: aiosqlite.Connection,
    workspace_id: str,
    *,
    retained_artifacts: set[str],
) -> dict[str, list[str]]:
    """Record roots and containment only. Source references alone leave copies independent."""
    primary = {table: keys for table, keys in (await reviewed_schema(db)).items() if table not in _RETAINED}
    artifact_filter = (
        "{alias}scope!='team' AND {alias}id NOT IN (SELECT value FROM json_each(?)) "
        "AND {alias}id NOT IN (SELECT artifact_id FROM team_brand_asset_metadata)"
    )
    artifact_keys = json.dumps(sorted(retained_artifacts))
    columns = {table: set(_POLICY["tables"][table]["columns"]) for table in primary}
    edges: dict[str, list[tuple[str, list[tuple[str, str]]]]] = {}

    for table, keys in primary.items():
        names = columns[table]
        predicate = _SCOPES.get(table, '"workspace_id"=?' if "workspace_id" in names else "")
        if predicate:
            values = (workspace_id,) * predicate.count("?")
            if table == "artifacts":
                predicate += " AND " + artifact_filter.format(alias="")
                values += (artifact_keys,)
            await db.execute(
                f"INSERT OR IGNORE INTO space_deletion_rows SELECT ?,?,{key_sql(keys)} FROM {_q(table)} WHERE {predicate}",
                (workspace_id, table, *values),
            )

        containment: list[tuple[str, list[tuple[str, str]]]] = []
        async with db.execute(f"PRAGMA foreign_key_list({_q(table)})") as cursor:
            groups: dict[int, list] = defaultdict(list)
            for row in await cursor.fetchall():
                groups[row[0]].append(row)
        for rows in groups.values():
            parent = rows[0][2]
            if parent in primary and rows[0][6] == "CASCADE" and all(row[4] for row in rows):
                containment.append((parent, [(row[3], row[4]) for row in rows]))
        for column, (parent, parent_column) in (_PARENTS | _EXTRA_PARENTS).items():
            if column not in names or parent == table:
                continue
            if table == "canvas_sections" and column == "turn_id":
                continue
            if column == "job_id" and table.startswith("scheduled_"):
                parent = "scheduled_jobs"
            if column == "snapshot_id" and not table.startswith("canvas_export_"):
                continue
            if column == "record_id" and table not in {"llm_request_changes", "trace_model_decisions", "trace_tool_actions", "trace_observations"}:
                continue
            if column == "group_id" and table != "group_memberships":
                continue
            if column == "artifact_id" and table in {"session_attachments", "turn_attachments", "turn_citations"}:
                continue
            if parent in primary:
                containment.append((parent, [(column, parent_column)]))
        for edge in _POLICY["tables"][table].get("containment_foreign_keys", []):
            if edge["parent"] in primary:
                containment.append((edge["parent"], [tuple(pair) for pair in edge["columns"]]))
        edges[table] = containment

    changed = True
    while changed:
        changed = False
        for table, pairs in edges.items():
            for parent, joins in pairs:
                parent_key = " AND ".join(
                    f"parent.{_q(column)} IS json_extract(selected.row_key,'$[{i}]')" for i, column in enumerate(primary[parent])
                )
                join = " AND ".join(f"child.{_q(column)}=parent.{_q(target)}" for column, target in joins)
                predicate = "selected.workspace_id=? AND selected.table_name=?"
                values = (workspace_id, table, workspace_id, parent)
                if "workspace_id" in columns[table]:
                    predicate += " AND (child.workspace_id=? OR child.workspace_id IS NULL)"
                    values += (workspace_id,)
                if table == "artifacts":
                    predicate += " AND " + artifact_filter.format(alias="child.")
                    values += (artifact_keys,)
                result = await db.execute(
                    f"INSERT OR IGNORE INTO space_deletion_rows SELECT ?,?,{key_sql(primary[table], alias='child')} "
                    f"FROM space_deletion_rows selected JOIN {_q(parent)} parent ON {parent_key} "
                    f"JOIN {_q(table)} child ON {join} WHERE {predicate}",
                    values,
                )
                changed |= result.rowcount > 0
        for table, (column, discriminator, targets) in _EXPLICIT_LINKS.items():
            for parent, kind in targets.items():
                if table not in primary or parent not in primary:
                    continue
                result = await db.execute(
                    f"INSERT OR IGNORE INTO space_deletion_rows SELECT ?,?,{key_sql(primary[table])} FROM {_q(table)} "
                    f"WHERE {_q(discriminator)}=? AND {_q(column)} IN ("
                    "SELECT json_extract(row_key,'$[0]') FROM space_deletion_rows WHERE workspace_id=? AND table_name=?)",
                    (workspace_id, table, kind, workspace_id, parent),
                )
                changed |= result.rowcount > 0
    return primary


async def erase_space_domain_rows(
    db: aiosqlite.Connection,
    workspace_id: str,
    primary: dict[str, list[str]],
    *,
    domain: str,
) -> None:
    """Erase a single domain's frozen rows in its writer transaction."""
    await db.execute("PRAGMA defer_foreign_keys=ON")
    selected: list[tuple[str, str]] = []
    for table, keys in primary.items():
        if TABLE_DOMAINS.get(table) != domain:
            continue
        expressions = ",".join(f"json_extract(row_key,'$[{index}]')" for index in range(len(keys)))
        key_columns = ",".join(map(_q, keys))
        predicate = f"({key_columns}) IN (SELECT {expressions} FROM space_deletion_rows WHERE workspace_id=? AND table_name=?)"
        selected.append((table, predicate))

    # Check the final state after all cascade side effects for this domain have run.
    for table, predicate in sorted(selected, key=lambda item: item[0] == "workspaces"):
        await db.execute(f"DELETE FROM {_q(table)} WHERE {predicate}", (workspace_id, table))
    for table, predicate in selected:
        async with db.execute(f"SELECT 1 FROM {_q(table)} WHERE {predicate} LIMIT 1", (workspace_id, table)) as cursor:
            if await cursor.fetchone() is not None:
                raise SpaceGovernanceError("workspace_deletion_incomplete")
