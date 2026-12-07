"""Opening a process file that cleanup removed (docs/sprints/sandbox-intermediate-files-2026-12-07/detailed-design.md §4.3).

Its owner learns what it was and which file to open instead (410); anyone else gets exactly the not-found
answer of an id that never existed, so the response never reveals that a file existed.
"""

from __future__ import annotations

import aiosqlite
import pytest
from test_files_existence_concealment import _H_OWNER, _H_PEER, _MISSING, _OWNER, env  # noqa: F401

_GONE = "art_cleanedcopy1"
_READS = [
    "/api/v1/files/{id}",
    "/api/v1/files/{id}/preview",
    "/api/v1/files/{id}/usages",
    "/api/v1/files/{id}/representations/details",
]


@pytest.fixture
async def cleaned(env):  # noqa: F811, ANN001, ANN201
    async with aiosqlite.connect(env.store.db_path) as db:
        await db.execute(
            """CREATE TABLE IF NOT EXISTS process_files (artifact_id TEXT PRIMARY KEY, turn_id TEXT NOT NULL, session_id TEXT,
            owner_id TEXT, filename TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL, result_artifact_id TEXT,
            purge_after TEXT NOT NULL, cleaned_at TEXT, held_reason TEXT, checked_at TEXT)"""
        )
        await db.execute(
            "INSERT INTO process_files(artifact_id, turn_id, owner_id, filename, reason, result_artifact_id, purge_after, cleaned_at) "
            "VALUES (?, 't_1', ?, 'draft.csv', 'superseded', ?, '2026-12-06T00:00:00+00:00', '2026-12-06T00:01:00+00:00')",
            (_GONE, _OWNER, env.art.id),
        )
        await db.commit()
    return env


@pytest.mark.parametrize("path", _READS)
async def test_the_owner_learns_the_file_was_cleaned_and_which_file_to_open(cleaned, path: str) -> None:  # noqa: ANN001
    response = cleaned.client.get(path.format(id=_GONE), headers=_H_OWNER)
    assert response.status_code == 410, response.text
    error = response.json()["detail"]["error"]
    assert error == {
        "code": "file_cleaned_up",
        "filename": "draft.csv",
        "cleaned_at": "2026-12-06T00:01:00+00:00",
        "result_artifact_id": cleaned.art.id,
        "result_filename": "rows.csv",
    }


@pytest.mark.parametrize("path", _READS)
async def test_anyone_else_gets_the_answer_of_a_missing_id(cleaned, path: str) -> None:  # noqa: ANN001
    gone = cleaned.client.get(path.format(id=_GONE), headers=_H_PEER)
    missing = cleaned.client.get(path.format(id=_MISSING), headers=_H_PEER)
    assert gone.status_code == missing.status_code == 404
    assert gone.content == missing.content
    assert b"draft.csv" not in gone.content


async def test_without_a_live_result_the_owner_is_told_only_what_was_cleaned(cleaned) -> None:  # noqa: ANN001
    assert await cleaned.store.soft_delete(cleaned.art.id, user_id=_OWNER)
    error = cleaned.client.get(f"/api/v1/files/{_GONE}/preview", headers=_H_OWNER).json()["detail"]["error"]
    assert error == {"code": "file_cleaned_up", "filename": "draft.csv", "cleaned_at": "2026-12-06T00:01:00+00:00"}


async def test_a_file_that_went_another_way_stays_a_plain_not_found(cleaned) -> None:  # noqa: ANN001
    async with aiosqlite.connect(cleaned.store.db_path) as db:
        await db.execute("UPDATE process_files SET held_reason = 'gone' WHERE artifact_id = ?", (_GONE,))
        await db.commit()
    assert cleaned.client.get(f"/api/v1/files/{_GONE}", headers=_H_OWNER).status_code == 404
