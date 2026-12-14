"""Gateway recorder for the diagnostic LLM request record.

`record` is installed as the router's request recorder and runs on the model call
path, so it only appends to a bounded buffer. The shared flush loop writes batches
in short transactions separate from billing. A failed batch is dropped and counted:
this is diagnostics, and a crash may lose buffered records
(docs/design/llm-request-record-tech-design.md). The same loop purges records past
their 14-day retention in small batches so it never holds the writer for long.
"""

from __future__ import annotations

import logging
import os
import time
from collections import deque
from datetime import UTC, datetime

import anyio
from bowhead_core._db import open_shared_ctx
from bowhead_core.chat_reference_storage import ReferenceCipher
from bowhead_core.llm_request_record import (
    prepare_request_records,
    purge_expired_request_records,
    read_request_record_sessions,
    write_prepared_request_records,
    write_tool_stops,
)
from bowhead_core.sqlite_domains import domain_database_path
from bowhead_core.tool_action_trace import ToolActionStop, set_tool_stop_recorder
from bowhead_router.request_record import RequestRecordEntry, set_request_recorder

from bowhead_core import trace_capture, trace_evidence
from bowhead_gateway.buffered_flush import BufferedFlushLoop

_DEFAULT_INTERVAL_S = 10.0
_DEFAULT_MAX_BUFFER = 2_000
_FLUSH_BATCH = 50
_PURGE_INTERVAL_S = 600.0
_PURGE_BATCH = 500
#: Bounds one purge run; a larger backlog continues on the next run.
_PURGE_MAX_BATCHES = 20

log = logging.getLogger(__name__)

_EVIDENCE_BYTES = 16 * 1024 * 1024


def _size(entry: trace_evidence.Entry) -> int:
    return entry.size if isinstance(entry, trace_capture.Fact) else len(entry.canonical_body)


def _lost(entry: trace_evidence.Entry, reason: str) -> None:
    try:
        from bowhead_core.metrics import inc

        for unit, value in (("records", 1), ("bytes", _size(entry))):
            inc(f"bowhead_trace_dropped_{unit}_total", value=float(value), labels={"reason": reason})
    except Exception:
        log.warning("trace.drop_metric_unavailable")


class LLMRequestRecorder(BufferedFlushLoop[RequestRecordEntry | ToolActionStop]):
    log_name = "llm_request_record"
    requeue_on_failure = False

    def __init__(self, db_path: str, cipher: ReferenceCipher, *, interval_s: float = _DEFAULT_INTERVAL_S, max_buffer: int = _DEFAULT_MAX_BUFFER):
        super().__init__(interval_s=interval_s, max_buffer=max_buffer, flush_batch=_FLUSH_BATCH)
        self._db_path = str(domain_database_path(db_path, "observability"))
        self._cipher = cipher
        self._next_purge_at = 0.0
        self._evidence: deque[trace_evidence.Entry] = deque()
        self._evidence_bytes = 0
        self.capture_enabled = os.environ.get("FEATURE_TRACE_EVIDENCE", "0") == "1"

    def record(self, entry: RequestRecordEntry | ToolActionStop) -> None:
        self._enqueue(entry)
        if self.capture_enabled and isinstance(entry, RequestRecordEntry) and entry.observations:
            self.capture(entry)

    def capture(self, entry: trace_evidence.Entry) -> None:
        # Extra evidence cannot displace request records, even under overload.
        if not self.capture_enabled:
            return
        try:
            size = _size(entry)
            if len(self._evidence) >= self._max_buffer or self._evidence_bytes + size > _EVIDENCE_BYTES:
                _lost(entry, "buffer_full")
                return
            self._evidence.append(entry)
            self._evidence_bytes += size
        except Exception:
            log.warning("trace.enqueue_failed")

    async def _drain(self) -> None:
        # Request IDs are emitted before dependent facts. Leave newly arrived
        # facts until the next drain, when their requests have also been flushed.
        count = len(self._evidence)
        await super()._drain()
        while count:
            batch = [self._evidence.popleft() for _ in range(min(count, _FLUSH_BATCH))]
            count -= len(batch)
            self._evidence_bytes -= sum(map(_size, batch))
            try:
                async with open_shared_ctx(self._db_path) as db:
                    roots = [await trace_evidence.anchor(db, entry) for entry in batch]
                prepared = []
                for entry, root in zip(batch, roots, strict=True):
                    if root is None:
                        _lost(entry, "request_unavailable")
                        continue
                    try:
                        rows = await anyio.to_thread.run_sync(trace_evidence.prepare, entry, root, self._cipher)
                        prepared.append((entry, rows))
                    except Exception:
                        _lost(entry, "prepare_failed")
                if prepared:
                    async with open_shared_ctx(self._db_path) as db:
                        await db.execute("BEGIN IMMEDIATE")
                        try:
                            for entry, rows in prepared:
                                await db.execute("SAVEPOINT trace_fact")
                                try:
                                    await trace_evidence.write(db, rows)
                                except Exception:
                                    await db.execute("ROLLBACK TO trace_fact")
                                    _lost(entry, "write_failed")
                                await db.execute("RELEASE trace_fact")
                            await db.commit()
                        except BaseException:
                            await db.rollback()
                            raise
            except Exception:
                for entry in batch:
                    _lost(entry, "batch_failed")
                log.warning("trace.flush_failed")

    def _on_drop(self, count: int) -> None:
        try:
            from bowhead_core.metrics import inc

            inc(
                "bowhead_llm_request_record_dropped_total",
                value=float(count),
                help="Diagnostic LLM request records dropped (buffer full or write failure).",
            )
        except Exception:  # noqa: S110 — a metric must not break the recorder.
            pass

    async def _before_flush(self) -> None:
        if time.monotonic() < self._next_purge_at:
            return
        self._next_purge_at = time.monotonic() + _PURGE_INTERVAL_S
        try:
            purged = await self.purge_expired()
        except Exception:
            log.warning("llm_request_record.purge_failed", exc_info=True)
            return
        if purged:
            log.info("llm_request_record.purged records=%d", purged)

    async def purge_expired(self, now: datetime | None = None) -> int:
        """Delete expired records batch by batch, one short transaction each."""
        now = now or datetime.now(UTC)
        purged = 0
        for _ in range(_PURGE_MAX_BATCHES):
            async with open_shared_ctx(self._db_path) as db:
                await db.execute("BEGIN IMMEDIATE")
                try:
                    deleted = await purge_expired_request_records(db, now, limit=_PURGE_BATCH)
                    await db.commit()
                except BaseException:
                    await db.rollback()
                    raise
            purged += deleted
            if deleted < _PURGE_BATCH:
                break
        return purged

    async def _write_batch(self, batch: list[RequestRecordEntry | ToolActionStop]) -> int:
        # The request was enqueued before its outcome. Preserve that order across flushes.
        requests = [item for item in batch if isinstance(item, RequestRecordEntry)]
        stops = [item for item in batch if isinstance(item, ToolActionStop)]
        prepared = ()
        if requests:
            async with open_shared_ctx(self._db_path) as db:
                sessions = await read_request_record_sessions(db, requests)
            prepared = await anyio.to_thread.run_sync(prepare_request_records, self._cipher, requests, sessions)
        if not prepared and not stops:
            return 0
        async with open_shared_ctx(self._db_path) as db:
            await db.execute("BEGIN IMMEDIATE")
            try:
                written = await write_prepared_request_records(db, prepared) if prepared else 0
                if stops:
                    written += await write_tool_stops(db, stops)
                await db.commit()
            except BaseException:
                await db.rollback()
                raise
        return written


def start_llm_request_recorder(db_path: str) -> LLMRequestRecorder:
    """Build the recorder, install it on the router, and start its flush loop."""
    recorder = LLMRequestRecorder(db_path, ReferenceCipher(os.environ.get("BOWHEAD_FERNET_KEY", "")))
    set_request_recorder(recorder.record)
    set_tool_stop_recorder(recorder.record)
    trace_capture.install(recorder.capture if recorder.capture_enabled else None)
    recorder.start()
    return recorder


async def stop_llm_request_recorder(recorder: LLMRequestRecorder | None) -> None:
    """Uninstall the recorder, then flush what is buffered and stop."""
    set_request_recorder(None)
    set_tool_stop_recorder(None)
    trace_capture.install(None)
    if recorder is not None:
        await recorder.stop()
