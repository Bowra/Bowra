"""Remove the Space-owned knowledge graph without deleting shared source files."""

from __future__ import annotations

import json
from pathlib import Path

from bowhead_core._db import execute_and_close
from bowhead_core.sqlite_domain_runtime import connect


async def space_knowledge_files(root: Path, workspace_id: str, team_id: str) -> set[str]:
    async with (
        connect(root / "kb_files.db") as db,
        db.execute(
            "SELECT file_id FROM kb_files WHERE team_id=? AND scope IN ('space','workspace') AND scope_id=?",
            (team_id, workspace_id),
        ) as cursor,
    ):
        return {row[0] for row in await cursor.fetchall()}


async def erase_space_knowledge(root: Path, workspace_id: str, team_id: str, file_ids: set[str]) -> None:
    """Erase rows after the selected file IDs have been made durable and deindexed."""
    ids = json.dumps(sorted(file_ids))
    async with (
        connect(root / "kb_doc_types.db") as db,
        db.execute("SELECT doc_type_id FROM kb_doc_types WHERE workspace_id=?", (workspace_id,)) as cursor,
    ):
        doc_types = json.dumps([row[0] for row in await cursor.fetchall()])
    # Authoritative sources go last so a partial run can still recover their identities.
    for filename, table in (
        ("kb_extracted_records.db", "kb_extracted_records"),
        ("kb_extracted_rows.db", "kb_extracted_rows"),
        ("kb_per_row_jobs.db", "kb_per_row_jobs"),
    ):
        async with connect(root / filename) as db:
            await db.execute("PRAGMA foreign_keys=ON")
            await execute_and_close(db, "PRAGMA main.secure_delete=ON")
            await db.execute(
                f"DELETE FROM {table} WHERE file_id IN (SELECT value FROM json_each(?)) OR doc_type_id IN (SELECT value FROM json_each(?))",  # noqa: S608
                (ids, doc_types),
            )
            if table == "kb_per_row_jobs":
                await db.execute("DELETE FROM kb_workspace_quotas WHERE workspace_id=?", (workspace_id,))
            await db.commit()

    async with connect(root / "kb_matrix.db") as db:
        await db.execute("PRAGMA foreign_keys=ON")
        await execute_and_close(db, "PRAGMA main.secure_delete=ON")
        await db.execute("BEGIN IMMEDIATE")
        for table in ("kb_matrix_cell_events", "kb_matrix_cells", "kb_matrix_runs"):
            await db.execute(
                f"DELETE FROM {table} WHERE matrix_id IN (SELECT matrix_id FROM kb_matrices WHERE workspace_id=? AND team_id=?)",  # noqa: S608
                (workspace_id, team_id),
            )
        for table in ("kb_matrix_cell_events", "kb_matrix_cells"):
            await db.execute(f"DELETE FROM {table} WHERE file_id IN (SELECT value FROM json_each(?))", (ids,))  # noqa: S608
        await db.execute("DELETE FROM kb_matrices WHERE workspace_id=? AND team_id=?", (workspace_id, team_id))
        await db.execute(
            "UPDATE kb_matrices SET template_doc_type_id=NULL WHERE team_id=? AND template_doc_type_id IN (SELECT value FROM json_each(?))",
            (team_id, doc_types),
        )
        if file_ids:
            async with db.execute("SELECT matrix_id,files_json FROM kb_matrices WHERE team_id=?", (team_id,)) as cursor:
                for matrix_id, encoded in await cursor.fetchall():
                    files = json.loads(encoded)
                    kept = [item for item in files if (item.get("file_id") if isinstance(item, dict) else item) not in file_ids]
                    if kept != files:
                        await db.execute(
                            "UPDATE kb_matrices SET files_json=?,structure_seq=structure_seq+1 WHERE matrix_id=?", (json.dumps(kept), matrix_id)
                        )
        await db.commit()

    async with connect(root / "kb_files.db") as db:
        await db.execute("PRAGMA foreign_keys=ON")
        await execute_and_close(db, "PRAGMA main.secure_delete=ON")
        await db.execute("BEGIN IMMEDIATE")
        await db.execute("PRAGMA defer_foreign_keys=ON")
        for table in ("kb_membership_operations", "kb_source_description_jobs"):
            await db.execute(
                f"DELETE FROM {table} WHERE team_id=? AND (workspace_id=? OR file_id IN (SELECT value FROM json_each(?)))",  # noqa: S608
                (team_id, workspace_id, ids),
            )
        await db.execute(
            "DELETE FROM kb_source_descriptions WHERE team_id=? AND (matrix_workspace_id=? OR file_id IN (SELECT value FROM json_each(?)))",
            (team_id, workspace_id, ids),
        )
        await db.execute("DELETE FROM kb_rebuild_jobs WHERE workspace_id=? AND team_id=?", (workspace_id, team_id))
        await db.execute(
            "DELETE FROM kb_source_categories WHERE team_id=? AND scope IN ('space','workspace') AND scope_id=?", (team_id, workspace_id)
        )
        await db.execute(
            "DELETE FROM kb_files WHERE team_id=? AND scope IN ('space','workspace') AND scope_id=? AND file_id IN (SELECT value FROM json_each(?))",
            (team_id, workspace_id, ids),
        )
        await db.execute(
            "DELETE FROM kb_knowledge_base_members WHERE principal_type='space' AND principal_id=? "
            "AND knowledge_base_id IN (SELECT id FROM kb_knowledge_bases WHERE team_id=?)",
            (workspace_id, team_id),
        )
        await db.execute(
            "UPDATE kb_files SET doc_type_id=NULL WHERE team_id=? AND doc_type_id IN (SELECT value FROM json_each(?))",
            (team_id, doc_types),
        )
        await db.execute("DELETE FROM kb_knowledge_bases WHERE team_id=? AND home='space' AND home_id=?", (team_id, workspace_id))
        await db.commit()

    async with connect(root / "kb_team_templates.db") as db:
        await execute_and_close(db, "PRAGMA main.secure_delete=ON")
        await db.execute("DELETE FROM kb_team_templates WHERE team_id=? AND source_workspace_id=?", (team_id, workspace_id))
        await db.commit()

    async with connect(root / "kb_doc_types.db") as db:
        await db.execute("PRAGMA foreign_keys=ON")
        await execute_and_close(db, "PRAGMA main.secure_delete=ON")
        await db.execute("DELETE FROM kb_doc_types WHERE workspace_id=?", (workspace_id,))
        await db.commit()
