"""Coordinate acknowledged physical cleanup across a Space's stores."""

from __future__ import annotations

import json
from pathlib import Path

from bowhead_core._db import execute_and_close
from bowhead_core.account_deletion import AccountDeletionError
from bowhead_core.account_erasure import key_sql, reviewed_schema
from bowhead_core.artifact_references import canvas_referenced_artifact_ids
from bowhead_core.artifact_views import view_paths
from bowhead_core.space_deletion import STORAGE_RETRY_CODE, check_space_deletion
from bowhead_core.space_erasure import erase_space_domain_rows, freeze_space_rows
from bowhead_core.space_governance import SpaceGovernanceError
from bowhead_core.sqlite_domain_runtime import connect
from bowhead_core.sqlite_domains import domain_database_path
from fastapi import FastAPI

from bowhead_gateway.account_deletion_cleanup import AccountExternalCleanup
from bowhead_gateway.space_knowledge_erasure import erase_space_knowledge, space_knowledge_files

_OBJECT_COLUMNS = (
    ("artifacts", "path"),
    ("artifact_purge_claims", "path"),
    ("artifact_upload_confirmations", "quarantine_path"),
    ("artifact_upload_confirmations", "candidate_path"),
    ("document_canvas_inputs", "path"),
    ("document_draft_files", "path"),
    ("document_input_copies", "path"),
    ("document_revision_inputs", "path"),
)


class SpaceErasureService:
    def __init__(self, app: FastAPI):
        self.users = app.state.user_store
        self.artifacts = app.state.artifact_store
        self.knowledge = AccountExternalCleanup(app)
        self.root = Path(self.users.db_path).parent

    async def __call__(self, workspace_id: str, team_id: str) -> None:
        space = await self.users.get_workspace(workspace_id)
        if space is None:
            # The Core Space row is the final deletion checkpoint.
            return
        if space["team_id"] != team_id or space["status"] != "archived":
            raise SpaceGovernanceError("workspace_not_found" if space["team_id"] != team_id else "workspace_not_archived")
        erase = getattr(self.artifacts.backend, "erase", None)
        if not callable(erase):
            raise SpaceGovernanceError("workspace_deletion_storage_unavailable")
        try:
            await self.knowledge.check_ready()
        except AccountDeletionError as exc:
            code = {
                "account_erasure_secondary_missing": "workspace_deletion_knowledge_database_missing",
                "account_erasure_unreviewed_secondary_schema": "workspace_deletion_knowledge_schema_invalid",
            }.get(exc.code)
            if code is None:
                raise
            raise SpaceGovernanceError(code) from exc
        async with connect(self.users.db_path) as db:
            async with db.execute("SELECT plan_sealed FROM space_deletion_jobs WHERE workspace_id=?", (workspace_id,)) as cursor:
                job = await cursor.fetchone()
            if job is None:
                raise SpaceGovernanceError("workspace_deletion_not_queued")
            if job[0]:
                primary = await reviewed_schema(db)
        if not job[0]:
            file_ids = await space_knowledge_files(self.root, workspace_id, team_id)
            retained = await self._retained_artifacts(workspace_id, file_ids)
            primary = await self._plan(workspace_id, file_ids, retained)
            # Recheck references admitted before the first manifest closed the file fence.
            checked = await self._retained_artifacts(workspace_id, file_ids)
            if checked - retained:
                primary = await self._plan(workspace_id, file_ids, retained | checked)
            async with connect(self.users.db_path) as db:
                await db.execute("BEGIN IMMEDIATE")
                await check_space_deletion(db, team_id=team_id, workspace_id=workspace_id)
                await db.execute("UPDATE space_deletion_jobs SET plan_sealed=1 WHERE workspace_id=?", (workspace_id,))
                await db.commit()
        async with connect(self.users.db_path) as db:
            await check_space_deletion(db, team_id=team_id, workspace_id=workspace_id)
        async with (
            connect(self.users.db_path) as db,
            db.execute("SELECT kind,object_key FROM space_deletion_objects WHERE workspace_id=?", (workspace_id,)) as cursor,
        ):
            objects = await cursor.fetchall()
        file_ids = {key for kind, key in objects if kind == "kb_file"}
        paths = {key for kind, key in objects if kind == "artifact_path"}
        if file_ids:
            await self.knowledge._vectors(file_ids)
        await erase_space_knowledge(self.root, workspace_id, team_id, file_ids)
        for domain in ("observability", "notifications", "execution", "content"):
            async with connect(domain_database_path(self.users.db_path, domain)) as db:
                await db.execute("PRAGMA foreign_keys=ON")
                await execute_and_close(db, "PRAGMA main.secure_delete=ON")
                await db.execute("BEGIN IMMEDIATE")
                await erase_space_domain_rows(db, workspace_id, primary, domain=domain)
                await db.commit()
        for path in paths:
            async with connect(self.artifacts.db_path) as db:
                still_referenced = await self._path_in_use(db, path)
            if not still_referenced:
                try:
                    await erase(path)
                except Exception as exc:
                    raise SpaceGovernanceError(STORAGE_RETRY_CODE) from exc
        async with connect(self.users.db_path) as db:
            await db.execute("PRAGMA foreign_keys=ON")
            await execute_and_close(db, "PRAGMA main.secure_delete=ON")
            await db.execute("BEGIN IMMEDIATE")
            # File ownership is recorded in the durable object list before the knowledge database is erased.
            await db.execute(
                "INSERT OR IGNORE INTO space_deletion_rows (workspace_id,table_name,row_key) "
                "SELECT ?,'resource_grants',json_array(id) FROM resource_grants WHERE team_id=? AND resource_kind='kb_file' "
                "AND resource_id IN (SELECT object_key FROM space_deletion_objects WHERE workspace_id=? AND kind='kb_file')",
                (workspace_id, team_id, workspace_id),
            )
            # OpenAPI can maintain Space memberships until this final Core transaction.
            await db.execute(
                "INSERT OR IGNORE INTO space_deletion_rows (workspace_id,table_name,row_key) "
                "SELECT ?,'workspace_members',json_array(workspace_id,user_id) FROM workspace_members WHERE workspace_id=?",
                (workspace_id, workspace_id),
            )
            await erase_space_domain_rows(db, workspace_id, primary, domain="core")
            await db.execute("DELETE FROM space_deletion_rows WHERE workspace_id=?", (workspace_id,))
            await db.execute("DELETE FROM space_deletion_objects WHERE workspace_id=?", (workspace_id,))
            await db.commit()

    @staticmethod
    async def _path_in_use(db, path: str) -> bool:
        for table, column in _OBJECT_COLUMNS:
            # The purge ledger is a receipt, not a live object owner.
            if table == "artifact_purge_claims":
                continue
            async with db.execute(f"SELECT 1 FROM {table} WHERE {column}=? LIMIT 1", (path,)) as cursor:  # noqa: S608
                if await cursor.fetchone() is not None:
                    return True
        return False

    async def _retained_artifacts(self, workspace_id: str, file_ids: set[str]) -> set[str]:
        async with (
            connect(self.root / "kb_files.db") as db,
            db.execute(
                "SELECT DISTINCT artifact_id FROM kb_files WHERE file_id NOT IN (SELECT value FROM json_each(?))",
                (json.dumps(sorted(file_ids)),),
            ) as cursor,
        ):
            retained = {row[0] for row in await cursor.fetchall()}
        async with connect(self.users.db_path) as db:
            for query in (
                "SELECT sa.artifact_id FROM session_attachments sa JOIN sessions s ON s.id=sa.session_id WHERE s.workspace_id!=?",
                "SELECT ta.artifact_id FROM turn_attachments ta JOIN turns t ON t.id=ta.turn_id "
                "JOIN sessions s ON s.id=t.session_id WHERE s.workspace_id!=?",
                "SELECT tc.artifact_id FROM turn_citations tc JOIN turns t ON t.id=tc.turn_id "
                "JOIN sessions s ON s.id=t.session_id WHERE s.workspace_id!=?",
                "SELECT artifact_id FROM document_artifact_refs WHERE workspace_id!=?",
                "SELECT a.artifact_id FROM canvas_export_snapshot_assets a JOIN canvas_export_snapshots s ON s.id=a.snapshot_id "
                "WHERE s.workspace_id IS NOT ?",
            ):
                async with db.execute(query, (workspace_id,)) as cursor:
                    retained.update(row[0] for row in await cursor.fetchall())
            retained.update(await canvas_referenced_artifact_ids(db, exclude_workspace_id=workspace_id))
        return retained

    async def _plan(self, workspace_id: str, file_ids: set[str], retained: set[str]) -> dict[str, list[str]]:
        async with connect(self.users.db_path) as db:
            await db.execute("BEGIN IMMEDIATE")
            await db.execute("DELETE FROM space_deletion_rows WHERE workspace_id=?", (workspace_id,))
            await db.execute("DELETE FROM space_deletion_objects WHERE workspace_id=?", (workspace_id,))
            await db.executemany("INSERT OR IGNORE INTO space_deletion_objects VALUES (?,'kb_file',?)", [(workspace_id, key) for key in file_ids])
            primary = await freeze_space_rows(db, workspace_id, retained_artifacts=retained)
            for table, column in _OBJECT_COLUMNS:
                await db.execute(
                    f"INSERT OR IGNORE INTO space_deletion_objects "
                    f"SELECT ?,'artifact_path',{column} FROM {table} "
                    f"WHERE {column} IS NOT NULL AND {column}!='' AND {key_sql(primary[table])} IN "
                    "(SELECT row_key FROM space_deletion_rows WHERE workspace_id=? AND table_name=?)",
                    (workspace_id, workspace_id, table),
                )
            async with db.execute(
                "SELECT json_extract(row_key,'$[0]') FROM space_deletion_rows WHERE workspace_id=? AND table_name='artifacts'",
                (workspace_id,),
            ) as cursor:
                for (artifact_id,) in await cursor.fetchall():
                    for path in view_paths(self.artifacts.backend, artifact_id):
                        await db.execute("INSERT OR IGNORE INTO space_deletion_objects VALUES (?,'artifact_path',?)", (workspace_id, path))
            await db.commit()
        return primary
