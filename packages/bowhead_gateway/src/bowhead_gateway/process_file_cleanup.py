"""One pass of the process-file loop: settle finished Turns, then remove due process files (design §3.3, §4.1).

The gateway runs a pass every minute. Settlement reaches every path that writes a Turn's terminal status
without hooking any of them, and a follow-up (median 3 minutes after the previous Turn on 116) usually
finds the previous Turn already settled. Cleanup runs only while ``FEATURE_PROCESS_FILE_CLEANUP`` is on.
"""

from __future__ import annotations

from typing import Any

import structlog

log = structlog.get_logger(__name__)

#: Turns settled per pass; a backlog (older history on upgrade) drains at this rate.
SETTLE_BATCH = 200
#: Due process files checked per pass.
CLEAN_BATCH = 500


async def process_file_pass(app: Any) -> None:
    store = getattr(app.state, "artifact_store", None)
    if store is None:
        return
    from bowhead_core.process_files import clean_due, cleanup_enabled, settle_due_turns

    try:
        await settle_due_turns(store, limit=SETTLE_BATCH)
    except Exception as exc:  # noqa: BLE001 - the next pass retries
        log.warning("process_files.pass_failed", stage="settle", error_type=type(exc).__name__, error=str(exc))
    if not cleanup_enabled():
        return
    try:
        await clean_due(store, getattr(app.state, "kb_files_store", None), limit=CLEAN_BATCH)
    except Exception as exc:  # noqa: BLE001 - the next pass retries
        log.warning("process_files.pass_failed", stage="clean", error_type=type(exc).__name__, error=str(exc))
