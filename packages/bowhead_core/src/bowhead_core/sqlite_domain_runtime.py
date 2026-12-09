"""Reviewed cross-domain SQLite guards and managed connection lifecycle.

Persistent guards call fixed predicates shipped with the application. Attached databases
are read-only. A process-shared authority gate prevents revocation races while allowing
independent domain writers to hold shared leases concurrently.
"""

from __future__ import annotations

import asyncio
import contextlib
import contextvars
import fcntl
import json
import re
import sqlite3
import threading
import time
import weakref
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, unquote, urlencode, urlsplit

import structlog

from bowhead_core import sqlite_lease_wait
from bowhead_core.sqlite_capacity import ConnectionSlot
from bowhead_core.sqlite_diagnostics import (
    _CONTEXT,
    DiagnosticAsyncConnection,
    DiagnosticConnection,
    DiagnosticCursor,
    _kind,
    _operation_context,
    summarize_statement,
)
from bowhead_core.sqlite_domains import DOMAIN_TARGET_FILES, TABLE_DOMAINS
from bowhead_core.sqlite_request_deadline import remaining_ms

_REGISTRY = json.loads(Path(__file__).with_name("sqlite_domain_guards.json").read_text(encoding="utf-8"))
_TRIGGERS: dict[str, dict[str, Any]] = _REGISTRY["triggers"]
_VIEWS: dict[str, dict[str, Any]] = _REGISTRY["views"]
_AUTHORITY: dict[str, dict[str, list[str]]] = _REGISTRY["authority_columns"]
_LOG = structlog.get_logger(__name__)

# The scope checks behind the chunk and change insert triggers of the request diagnostics. ``+r.user_id`` keeps the
# planner off ``idx_llm_request_records_user``: without statistics it chose that index for the turn selector and
# scanned every record of the user (9.7 ms per chunk on 116 with 10,007 records of one user, while the recorder held
# core's and execution's shared leases). The turn selector uses ``idx_llm_request_records_turn``, the record selector
# the primary key; the result is the same.
_REQUEST_SCOPE_BODY = (
    "SELECT EXISTS(SELECT 1 FROM llm_request_records r JOIN turns t ON t.id=r.turn_id "
    "JOIN sessions s ON s.id=t.session_id JOIN workspaces w ON w.id=s.workspace_id "
    "JOIN users u ON u.id=s.user_id WHERE {selector}"
    " AND r.session_id=s.id AND +r.user_id=s.user_id AND r.workspace_id=s.workspace_id AND r.team_id=w.team_id "
    "AND u.status='active' AND s.deleted_at IS NULL "
    "AND NOT EXISTS(SELECT 1 FROM account_deletions d WHERE d.user_id=u.id))"
)
REQUEST_TURN_SCOPE_SQL = _REQUEST_SCOPE_BODY.format(selector="r.turn_id=?")
REQUEST_RECORD_SCOPE_SQL = _REQUEST_SCOPE_BODY.format(selector="r.id=?")


def compile_domain_trigger(name: str, sql: str) -> str:
    """Rewrite only frozen, reviewed cross-domain trigger definitions."""
    spec = _TRIGGERS.get(name)
    if spec is None:
        clean = re.sub(r"'(?:''|[^'])*'|--[^\n]*|/\*.*?\*/", " ", sql, flags=re.S)
        table = re.search(r'\bON\s+["`\[]?([A-Za-z_]\w*)', clean, re.I)
        owner = TABLE_DOMAINS.get(table[1]) if table else None
        if owner and any(word in TABLE_DOMAINS and TABLE_DOMAINS[word] != owner for word in re.findall(r"\b\w+\b", clean)):
            raise ValueError(f"Unreviewed cross-domain trigger: {name}")
        return sql
    if sql.strip().rstrip(";") != spec["source"].strip().rstrip(";"):
        raise ValueError(f"Unreviewed cross-domain trigger definition: {name}")
    return str(spec["compiled"])


def compile_domain_view(name: str, sql: str) -> str:
    """Preserve the three reviewed retention/scope view contracts."""
    spec = _VIEWS.get(name)
    if spec is None:
        raise ValueError(f"Unreviewed cross-domain view: {name}")
    if sql.strip().rstrip(";") != spec["source"].strip().rstrip(";"):
        raise ValueError(f"Unreviewed cross-domain view definition: {name}")
    return str(spec["compiled"])


def domain_authority_triggers(domain: str) -> tuple[str, ...]:
    """Persistent admission fences for every reviewed cross-file authority write.

    Ordinary balance fields are excluded. The generated definitions are part of
    the migration-owned schema, so an unmanaged writer fails closed rather than
    silently bypassing the process-shared lease protocol.
    """
    statements = []
    for table, columns in sorted(_AUTHORITY.get(domain, {}).items()):
        operations = (("insert", "INSERT"), ("delete", "DELETE"))
        update_columns = ",".join(f'"{column}"' for column in columns if column)
        if update_columns:
            operations += (("update", f"UPDATE OF {update_columns}"),)
        for suffix, operation in operations:
            statements.append(
                f'CREATE TRIGGER "trg_domain_authority_{table}_{suffix}" BEFORE {operation} ON "{table}" '
                f"BEGIN SELECT bowhead_domain_authority_v1('{table}'); END"
            )
    return tuple(statements)


def domain_additional_triggers(domain: str) -> tuple[str, ...]:
    """New split-only diagnostic privacy admission; no plaintext payload reads."""
    if domain != "observability":
        return ()
    return (
        "CREATE TRIGGER trg_domain_llm_request_records_scope BEFORE INSERT ON llm_request_records "
        "WHEN bowhead_domain_request_scope_v1(NEW.turn_id,NEW.session_id,NEW.user_id,NEW.workspace_id,NEW.team_id)<>1 "
        "BEGIN SELECT RAISE(ROLLBACK,'request diagnostic source is no longer available'); END",
        "CREATE TRIGGER trg_domain_llm_request_chunks_scope BEFORE INSERT ON llm_request_chunks "
        "WHEN bowhead_domain_request_turn_scope_v1(NEW.turn_id)<>1 "
        "BEGIN SELECT RAISE(ROLLBACK,'request diagnostic source is no longer available'); END",
        "CREATE TRIGGER trg_domain_llm_request_changes_scope BEFORE INSERT ON llm_request_changes "
        "WHEN bowhead_domain_request_record_scope_v1(NEW.record_id)<>1 "
        "BEGIN SELECT RAISE(ROLLBACK,'request diagnostic source is no longer available'); END",
    )


def _lease_callsite() -> str:
    """The caller of the statement taking a lease: from the async context, else from the frames."""
    context = _CONTEXT.get()
    return (context or _operation_context()).callsite


#: Opens a writer transaction on a domain connection in place of ``BEGIN IMMEDIATE`` (``DomainCursor._run``).
#: It takes the file's writer lock up front and changes no row. ``BEGIN IMMEDIATE`` would also start a
#: snapshot of every read-only attached domain file at once (SQLite 3.46.1 and 3.53.4), before the
#: authorizer takes that domain's lease, so an authority change committed between BEGIN and the first
#: read of that domain would go unseen. Every admitted domain file has ``alembic_version``.
_WRITER_GATE_SQL = "UPDATE main.alembic_version SET version_num=version_num WHERE 0"

#: How long a refused lease may wait inside a transaction (``DomainConnection._may_wait``). Exclusive
#: holds take 2–8 ms on 116 (the longest under 128 ms); the owner chose one second on 2026-11-22.
IN_TRANSACTION_LEASE_WAIT_SECONDS = 1.0

#: Connections of this process that wait for their own domain's exclusive lease while holding other domains'
#: shared leases, as {id: (own domain, held domains)}. ``_closes_cycle`` reads it under the lock.
_EXCLUSIVE_WAITERS: dict[int, tuple[str, frozenset[str]]] = {}
_EXCLUSIVE_WAITERS_LOCK = threading.Lock()


def _closes_cycle(own: str, held: frozenset[str]) -> bool:
    """Whether waiting for ``own``'s exclusive lease while holding ``held`` would close a cycle of waits.

    A waiter is held up by every connection holding its own domain's shared lease. Following those
    waiters, a cycle closes when one of them waits for a domain whose shared lease this connection holds.
    """
    frontier, seen = [own], {own}
    while frontier:
        blocked_on = frontier.pop()
        for waiter_own, waiter_held in _EXCLUSIVE_WAITERS.values():
            if blocked_on not in waiter_held:
                continue
            if waiter_own in held:
                return True
            if waiter_own not in seen:
                seen.add(waiter_own)
                frontier.append(waiter_own)
    return False


def _opens_writer(sql: str) -> bool:
    words = re.findall(r"[a-z]+", sql.lower())
    return words[:1] == ["begin"] and any(word in {"immediate", "exclusive"} for word in words[1:3])


def _busy() -> sqlite3.OperationalError:
    error = sqlite3.OperationalError("database is locked: SQLite authority lease is busy; retry the complete transaction")
    error.sqlite_errorcode = sqlite3.SQLITE_BUSY
    error.sqlite_errorname = "SQLITE_BUSY"
    error.bowhead_authority_busy = True
    return error


class DomainConnection(DiagnosticConnection):
    """Diagnostic SQLite factory; domain behavior is enabled by guard_connection."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self._domain: str | None = None
        self._domain_closed = False
        self._defer_cursor_close: Callable[[DomainCursor], None] | None = None
        self._core_path: Path | None = None
        self._gates: dict[str, Any] = {}
        self._leases: dict[str, int] = {}
        # When each held lease was first taken and the operation context that took it, for sqlite.lease_held_long.
        self._lease_taken: dict[str, tuple[float, Any]] = {}
        self._external_authorizer: Any = None
        self._profiles: dict[str, dict[str, int]] = {}
        self._preparing: list[str] = []
        self._active_readers: weakref.WeakSet[sqlite3.Cursor] = weakref.WeakSet()
        self._domain_cursors: weakref.WeakSet[sqlite3.Cursor] = weakref.WeakSet()
        self._operation_depth = 0
        self._gate_failed = False
        self._callback_busy: sqlite3.Error | None = None
        self._lost_lease = False
        self._cleanup_events: set[tuple[str, str]] = set()
        self._draining_cleanup = False
        self._mutation_guards = False
        self._space_erasure_manifest = False
        self._query_only = False
        self._unprotected_snapshot = False
        # The lease the last refused acquisition asked for, read only when a statement starts to wait.
        self._lease_blocked: tuple[str, int] | None = None
        # Whether main has the table the writer gate writes to (see ``_WRITER_GATE_SQL``).
        self._writer_gate = False
        # For the open transaction: it took its own file's writer lock at BEGIN, and a BEGIN IMMEDIATE or
        # a script started the attached snapshots before their leases. Both reset when no transaction is open.
        self._writer_begun = False
        self._attached_pinned = False
        # True while a mutation guard asks for the exclusive lease: SQLite runs the guard inside a write to
        # main, after it took this file's writer lock.
        self._guarding_write = False

    def cursor(self, *args: Any, **kwargs: Any) -> sqlite3.Cursor:
        if not args:
            kwargs.setdefault("factory", DomainCursor)
        factory = args[0] if args else kwargs["factory"]
        if self._domain is not None and (not isinstance(factory, type) or not issubclass(factory, DomainCursor)):
            raise sqlite3.ProgrammingError("Split SQLite cursors require DomainCursor")
        cursor = super().cursor(*args, **kwargs)
        self._domain_cursors.add(cursor)
        return cursor

    def set_authorizer(self, authorizer_callback: Any) -> None:
        self._external_authorizer = authorizer_callback
        super().set_authorizer(self._authorize if self._domain else authorizer_callback)
        # SQLite expires prepared statements when its authorizer is replaced. Only
        # at this boundary can cached security profiles be discarded safely.
        self._profiles.clear()

    def _acquire(self, domain: str, mode: int) -> None:
        if mode <= self._leases.get(domain, 0):
            return
        gate = self._gates.get(domain)
        if gate is None:
            assert self._core_path is not None
            gate = self._core_path.with_name(f".sqlite-authority-{domain}.lock").open("a+b")
            self._gates[domain] = gate
        previous = self._leases.get(domain, 0)
        flags = fcntl.LOCK_EX if mode == 2 else fcntl.LOCK_SH
        try:
            # Outside a transaction a refused statement repeats its preparation (``_operation``). Inside
            # one, a lease waits only as ``_may_wait`` allows; competing upgrades and pinned snapshots fail
            # and require rollback of the whole operation.
            try:
                fcntl.flock(gate.fileno(), flags | fcntl.LOCK_NB)
            except BlockingIOError:
                if not (self._may_wait(domain, mode, previous) and self._wait_unless_cycle(gate, flags, domain, mode)):
                    raise
        except BlockingIOError:
            if previous == 1:
                self._lost_lease = True
                try:
                    fcntl.flock(gate.fileno(), fcntl.LOCK_SH | fcntl.LOCK_NB)
                except BlockingIOError:
                    # Do not allow any subsequent SQL to use an unprotected old
                    # snapshot; rollback/close remain available to the caller.
                    self._leases.pop(domain, None)
                    self._lease_taken.pop(domain, None)
                    self._lost_lease = True
            self._lease_blocked = (domain, mode)
            raise _busy() from None
        self._leases[domain] = mode
        if domain not in self._lease_taken:
            # Runs inside SQLite callbacks, so it never raises. The call site is resolved only for a long hold.
            with contextlib.suppress(Exception):
                self._lease_taken[domain] = (time.monotonic(), _CONTEXT.get() or _operation_context())
        if mode == 2:
            # Exclusive holds are rare (authority writes); remember who holds so a waiting read can name it.
            # This runs inside SQLite callbacks (the authorizer and the guard UDF), where an exception would
            # fail the statement, so recording never raises.
            with contextlib.suppress(Exception):
                sqlite_lease_wait.note_exclusive(domain, self.bowhead_connection_id, _lease_callsite())

    def _may_wait(self, domain: str, mode: int, previous: int) -> bool:
        """Whether a refused lease may wait without a stale read.

        - Shared: inside a transaction, the first lease of an attached domain whose snapshot has not started
          (no BEGIN IMMEDIATE or script pinned it; SQLite starts it at the first read, after this lease), on
          a connection that holds no exclusive lease.
        - Exclusive: the connection's own domain, while it holds that file's writer lock (a writer
          transaction, or a mutation guard, which SQLite runs inside the write), so no other connection can
          commit to the file meanwhile. ``_wait_unless_cycle`` refuses a wait that would close a cycle.

        A holder of an exclusive lease waits for no lease, and a shared waiter waits only for such a holder.
        """
        if previous:
            return False
        if mode == 1:
            return self.in_transaction and domain != self._domain and not self._attached_pinned and all(held != 2 for held in self._leases.values())
        return domain == self._domain and (self._guarding_write or (self.in_transaction and self._writer_begun))

    def _wait_unless_cycle(self, gate: Any, flags: int, domain: str, mode: int) -> bool:
        """Wait as ``_wait_for``; refuse at once an exclusive wait that would close a cycle in this process.

        An exclusive waiter that holds other domains' shared leases holds up their writers in turn. Two such
        waiters can wait for each other (an execution write that read content beside a content write that read
        execution). The second one fails at once with the busy error, as before waits existed, and its rollback
        lets the first proceed. A cycle across processes, or through a file's writer lock, ends at the cap.
        """
        held = frozenset(other for other in self._leases if other != domain)
        if mode == 1 or not held:
            return self._wait_for(gate, flags, domain, mode)
        with _EXCLUSIVE_WAITERS_LOCK:
            if _closes_cycle(domain, held):
                return False
            _EXCLUSIVE_WAITERS[id(self)] = (domain, held)
        try:
            return self._wait_for(gate, flags, domain, mode)
        finally:
            with _EXCLUSIVE_WAITERS_LOCK:
                _EXCLUSIVE_WAITERS.pop(id(self), None)

    def _wait_for(self, gate: Any, flags: int, domain: str, mode: int) -> bool:
        """Poll a refused lease for up to ``IN_TRANSACTION_LEASE_WAIT_SECONDS``; report the wait; never raise."""
        started = time.monotonic()
        holder = None
        with contextlib.suppress(Exception):
            holder = sqlite_lease_wait.holder_of(domain)
        sql = self._preparing[-1] if self._preparing else None
        deadline = started + IN_TRANSACTION_LEASE_WAIT_SECONDS
        delay = 0.002
        attempts = 0
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                self._report_lease_wait((started, (domain, mode), holder), attempts, "timed_out", sql)
                return False
            time.sleep(min(delay, remaining))
            delay = min(delay * 2, 0.01)
            attempts += 1
            try:
                fcntl.flock(gate.fileno(), flags | fcntl.LOCK_NB)
            except BlockingIOError:
                continue
            self._report_lease_wait((started, (domain, mode), holder), attempts, "proceeded", sql)
            return True

    def _release(self) -> None:
        released = []
        for domain in list(self._leases):
            if self._leases[domain] == 2:
                # Before unlocking, so the next exclusive holder cannot be forgotten in its place; a failure
                # here must never skip the unlock.
                with contextlib.suppress(Exception):
                    sqlite_lease_wait.clear_exclusive(domain, self.bowhead_connection_id)
            fcntl.flock(self._gates[domain].fileno(), fcntl.LOCK_UN)
            released.append((domain, self._leases[domain], self._lease_taken.get(domain)))
        # After unlocking, so reporting never lengthens the hold, and never in a way that could fail the release.
        for domain, mode, taken in released:
            if taken is not None:
                with contextlib.suppress(Exception):
                    sqlite_lease_wait.record_hold(
                        lease_domain=domain,
                        lease_mode=mode,
                        held_ms=(time.monotonic() - taken[0]) * 1000,
                        context=taken[1],
                        database=self.bowhead_database,
                        connection_id=self.bowhead_connection_id,
                    )
        self._leases.clear()
        self._lease_taken.clear()
        self._lost_lease = False
        self._unprotected_snapshot = False

    def _settle(self) -> None:
        if self._operation_depth or self.in_transaction or self._active_readers:
            return
        self._release()
        if self._cleanup_events and not self._draining_cleanup:
            self._drain_cleanup()

    def _authorize(self, action: int, first: str | None, second: str | None, database: str | None, source: str | None) -> int:
        if self._mutation_guards and self._query_only and action in {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE}:
            return sqlite3.SQLITE_DENY
        required_domain = None
        required = 0
        if action == sqlite3.SQLITE_PRAGMA and second and first in {"table_info", "table_xinfo", "foreign_key_list", "index_list"}:
            owner = TABLE_DOMAINS.get(second.strip('"`[]'))
            if owner and owner != self._domain:
                required_domain, required = owner, 1
        if action in {sqlite3.SQLITE_READ, sqlite3.SQLITE_PRAGMA} and database and database.startswith("domain_"):
            # Any read pins that file's snapshot. Fence before its first read,
            # including reads preceding a later security predicate in the same tx.
            required_domain = database.removeprefix("domain_")
            required = 1
        elif not self._mutation_guards and database == "main" and first in _AUTHORITY.get(self._domain or "", {}):
            columns = _AUTHORITY[self._domain][first]
            if action in {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_DELETE} or action == sqlite3.SQLITE_UPDATE and second in columns:
                required_domain = self._domain
                required = 2
        if required_domain is not None:
            if self._preparing:
                profile = self._profiles.setdefault(self._preparing[-1], {})
                profile[required_domain] = max(required, profile.get(required_domain, 0))
            try:
                self._protect_statement(required_domain, required)
            except sqlite3.OperationalError:
                self._gate_failed = True
                return sqlite3.SQLITE_DENY
        if self._external_authorizer is not None:
            return int(self._external_authorizer(action, first, second, database, source))
        return sqlite3.SQLITE_OK

    def _protect_statement(self, domain: str, mode: int) -> None:
        if self._mutation_guards and self._query_only and mode == 1:
            self._unprotected_snapshot = True
        else:
            self._acquire(domain, mode)

    def _operation(self, function: Any, phase: str, sql: str | None = None) -> Any:
        if self._domain is None:
            return super()._operation(function, phase, sql)
        retry_preparation = (
            phase == "execute"
            and not self.in_transaction
            and not self._active_readers
            and not self._leases
            and not self._lost_lease
            and not self._preparing
        )
        deadline = time.monotonic() + self.bowhead_busy_timeout_ms / 1000
        if not self.in_transaction:
            self._writer_begun = False
            self._attached_pinned = False
        self._operation_depth += 1
        if sql is not None:
            self._preparing.append(sql)
        try:

            def guarded() -> Any:
                # Set only once the statement starts to wait, so a statement that never waits does no more work.
                wait: tuple[float, tuple[str, int] | None, sqlite_lease_wait.LeaseHolder | None] | None = None
                attempts = 0
                while True:
                    preparing = True
                    # Each attempt names only the lease it was refused, never one an earlier statement was refused.
                    self._lease_blocked = None
                    try:
                        if self._lost_lease and phase != "rollback":
                            raise _busy()
                        for domain, mode in self._profiles.get(sql or "", {}).items():
                            # Cached SQLite statements skip the authorizer.
                            self._protect_statement(domain, mode)
                        preparing = False
                        try:
                            result = function()
                        except sqlite3.DatabaseError:
                            if self._callback_busy is not None:
                                error, self._callback_busy = self._callback_busy, None
                                raise error from None
                            if self._gate_failed:
                                self._gate_failed = False
                                preparing = True
                                raise _busy() from None
                            raise
                        if wait is not None:
                            self._report_lease_wait(wait, attempts, "proceeded", sql)
                        return result
                    except sqlite3.OperationalError:
                        delay = min(0.01, deadline - time.monotonic())
                        if not retry_preparation or not preparing or delay <= 0:
                            if wait is not None:
                                timed_out = retry_preparation and preparing and delay <= 0
                                self._report_lease_wait(wait, attempts, "timed_out" if timed_out else "failed", sql)
                            raise
                        if wait is None:
                            blocked = self._lease_blocked
                            wait = (time.monotonic(), blocked, sqlite_lease_wait.holder_of(blocked[0]) if blocked else None)
                        attempts += 1
                        # Only preparation can restart; release every lease before waiting.
                        self._release()
                        time.sleep(delay)

            result = super()._operation(guarded, phase, sql)
            if self._mutation_guards and sql is not None and (phase == "script" or _kind(sql) == "pragma"):
                # Read SQLite's actual flag, including parenthesized and quoted
                # PRAGMA spellings; a read snapshot can never become a writer.
                cursor = sqlite3.Connection.execute(self, "PRAGMA query_only")
                query_only = bool(cursor.fetchone()[0])
                cursor.close()
                if not query_only and self._unprotected_snapshot:
                    self._lost_lease = True
                    raise _busy()
                self._query_only = query_only
            if phase == "rollback" and not self.in_transaction:
                self._cleanup_events.clear()
            return result
        finally:
            if sql is not None:
                self._preparing.pop()
            self._operation_depth -= 1
            self._settle()

    def _report_lease_wait(
        self,
        wait: tuple[float, tuple[str, int] | None, sqlite_lease_wait.LeaseHolder | None],
        attempts: int,
        outcome: str,
        sql: str | None,
    ) -> None:
        """Hand one waited statement to ``sqlite_lease_wait``; never raises."""
        try:
            started, blocked, holder = wait
            context = _CONTEXT.get() or _operation_context()
            try:
                summary = summarize_statement(sql)
            except Exception:
                summary = None
            sqlite_lease_wait.record_wait(
                lease_domain=blocked[0] if blocked else "unavailable",
                lease_mode=blocked[1] if blocked else 0,
                waited_ms=(time.monotonic() - started) * 1000,
                attempts=attempts,
                outcome=outcome,
                fields={
                    "database": self.bowhead_database,
                    "connection_id": self.bowhead_connection_id,
                    "busy_timeout_ms": self.bowhead_busy_timeout_ms,
                    "operation": _kind(sql or ""),
                    "sql_fingerprint": summary.fingerprint if summary else None,
                    "tables": summary.tables if summary else (),
                    "callsite": context.callsite,
                    **dict(context.request_ids),
                },
                holder=holder,
                holder_seen_at=started,
            )
        except Exception:  # noqa: S110 -- Recording a wait must never replace the statement's own result or error.
            pass

    def _request_scope(self, turn_id: str, session_id: str, user_id: str, workspace_id: str, team_id: str) -> int:
        if self._domain != "observability":
            raise sqlite3.OperationalError("Unknown SQLite request diagnostic authority")
        return int(
            self._scalar(
                """SELECT EXISTS(SELECT 1 FROM turns t JOIN sessions s ON s.id=t.session_id
            JOIN workspaces w ON w.id=s.workspace_id JOIN users u ON u.id=s.user_id
            WHERE t.id=? AND s.id=? AND s.user_id=? AND s.workspace_id=? AND w.team_id=?
              AND u.status='active' AND s.deleted_at IS NULL
              AND NOT EXISTS(SELECT 1 FROM account_deletions d WHERE d.user_id=u.id))""",
                (turn_id, session_id, user_id, workspace_id, team_id),
            )
        )

    def _request_child_scope(self, key: str, *, record: bool) -> int:
        if self._domain != "observability":
            raise sqlite3.OperationalError("Unknown SQLite request diagnostic authority")
        return int(self._scalar(REQUEST_RECORD_SCOPE_SQL if record else REQUEST_TURN_SCOPE_SQL, (key,)))

    def _authority(self, table: str) -> int:
        if table not in _AUTHORITY.get(self._domain or "", {}):
            raise sqlite3.OperationalError("Unknown SQLite domain authority")
        try:
            assert self._domain is not None
            self._guarding_write = True
            self._acquire(self._domain, 2)
        except sqlite3.Error as error:
            self._callback_busy = error
            raise
        finally:
            self._guarding_write = False
        return 1

    def _mutation(self, table: str, operation: str) -> int:
        if operation not in {"insert", "update", "delete"}:
            raise sqlite3.OperationalError("Unknown SQLite protected mutation")
        return self._authority(table)

    def _scalar(self, sql: str, values: Any) -> Any:
        try:
            with self.execute(sql, values) as cursor:
                row = cursor.fetchone()
                return row[0] if row else None
        except sqlite3.Error as error:
            # sqlite3 replaces exceptions crossing a Python UDF boundary with a
            # generic SQLITE_ERROR. Carry contention back to the outer operation
            # so callers receive the original BUSY/LOCKED code and diagnostic ID.
            code = getattr(error, "sqlite_errorcode", 0)
            if code & 0xFF in {sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED}:
                self._callback_busy = error
            raise

    def _predicate(self, name: str, *values: Any) -> int:
        spec = _TRIGGERS.get(name)
        if spec is None or spec.get("cleanup") or spec["domain"] != self._domain or len(values) != len(spec["refs"]):
            raise sqlite3.OperationalError("Unknown SQLite domain guard")
        return int(self._scalar(spec["predicate"], values))

    def _space_erasure_allowed(self, table: str, row_key: str) -> int:
        return int(
            self._scalar(
                "SELECT EXISTS(SELECT 1 FROM space_deletion_rows r "
                "JOIN space_deletion_jobs j ON j.workspace_id=r.workspace_id "
                "JOIN workspaces w ON w.id=j.workspace_id AND w.team_id=j.team_id "
                "WHERE r.table_name=? AND r.row_key=? AND j.state='running' AND w.status='archived')",
                (table, row_key),
            )
        )

    def _space_artifact_fenced(self, artifact_id: str) -> int:
        if not self._space_erasure_manifest:
            return 0
        return int(
            self._scalar(
                "SELECT EXISTS(SELECT 1 FROM space_deletion_rows WHERE table_name='artifacts' AND row_key=json_array(?))",
                (artifact_id,),
            )
        )

    def _file_retention_unavailable(self, artifact_id: str) -> int:
        if self._domain not in {"files", "execution", "core"}:
            raise sqlite3.OperationalError("Invalid file retention reference domain")
        if self._space_artifact_fenced(artifact_id):
            return 1
        return int(
            self._scalar(
                """SELECT EXISTS(SELECT 1 FROM file_retention_state r
            JOIN artifacts a ON a.id=r.artifact_id WHERE r.artifact_id=? AND a.deleted_at=r.trashed_at)
            OR EXISTS(SELECT 1 FROM artifact_purge_claims WHERE artifact_id=?)""",
                (artifact_id, artifact_id),
            )
        )

    def _file_retention_lineage_unavailable(self, root: str) -> int:
        # File pins resolve the newest live member even after its first version was pruned.
        if self._scalar(
            """SELECT EXISTS(SELECT 1 FROM artifacts a WHERE (a.id=? OR a.lineage_id=?)
            AND a.deleted_at IS NULL AND a.status='ready' AND NOT bowhead_space_artifact_fenced_v1(a.id) AND NOT EXISTS(
                SELECT 1 FROM artifact_purge_claims p WHERE p.artifact_id=a.id))""",
            (root, root),
        ):
            return 0
        return self._file_retention_unavailable(root) or int(
            self._scalar(
                """SELECT EXISTS(SELECT 1 FROM artifacts a
            JOIN file_retention_state r ON a.id=r.artifact_id WHERE a.lineage_id=? AND r.trashed_at=a.deleted_at)""",
                (root,),
            )
        )

    def _workspace_team(self, workspace_id: str) -> str | None:
        return self._scalar("SELECT team_id FROM workspaces WHERE id=?", (workspace_id,))

    def _retention_days(self, team_id: str, version: int) -> int | None:
        return self._scalar("SELECT MIN(days) FROM team_reference_retention_policies WHERE team_id=? AND version>=?", (team_id, version))

    def _enqueue_cleanup(self, name: str, key: str) -> int:
        if name not in _TRIGGERS or not _TRIGGERS[name].get("cleanup") or self._domain != "execution":
            raise sqlite3.OperationalError("Unknown SQLite domain cleanup")
        self._cleanup_events.add((name, key))
        return 0

    def _drain_cleanup(self) -> None:
        """Ordinary cross-file cleanup runs after the source writer is released.

        A crash can leave tolerated orphan rows; privacy erasure independently
        enumerates and verifies every target. No distributed atomicity is claimed.
        Final source state also filters events undone by ROLLBACK TO SAVEPOINT.
        """
        events, self._cleanup_events = self._cleanup_events, set()
        self._draining_cleanup = True
        try:
            for name, key in events:
                target = "core" if name == "trg_memory_turn_requests_turn_delete" else "observability"
                try:
                    self._cleanup_event(name, key, target)
                except Exception as error:
                    # Continue independent ordinary cleanup after a failed target.
                    # Neither row keys nor raw exception messages enter diagnostics.
                    with contextlib.suppress(Exception):
                        contextvars.Context().run(
                            _LOG.warning,
                            "sqlite.domain_cleanup_deferred",
                            target=target,
                            exception_type=type(error).__name__,
                            diagnostic_id=getattr(error, "bowhead_diagnostic_id", None),
                        )
        finally:
            self._draining_cleanup = False
            self._settle()

    def _cleanup_event(self, name: str, key: str, target: str) -> None:
        session = name == "trg_llm_request_session_delete"
        sql = "SELECT deleted_at FROM sessions WHERE id=?" if session else "SELECT 1 FROM turns WHERE id=?"
        with self.execute(sql, (key,)) as cursor:
            row = cursor.fetchone()
        if (session and (row is None or row[0] is None)) or (not session and row is not None):
            return
        assert self._core_path is not None
        path = self._core_path.with_name(DOMAIN_TARGET_FILES[target])
        other = connect_unattached(path.as_uri() + "?mode=rw", factory=DomainConnection, uri=True)
        try:
            guard_connection(other, self._core_path, target)
            if target == "core":
                other.execute("DELETE FROM memory_turn_requests WHERE turn_id=?", (key,)).close()
            elif session:
                other.execute("BEGIN IMMEDIATE").close()
                # A previous source-delete crash can leave request rows after the
                # execution Turn is gone. Preserve their ownership evidence until
                # every associated chunk has been deleted in this same obs tx.
                with other.execute("SELECT DISTINCT turn_id FROM llm_request_records WHERE session_id=?", (key,)) as records:
                    turn_ids = {row[0] for row in records.fetchall()}
                with self.execute("SELECT id FROM turns WHERE session_id=?", (key,)) as turns:
                    turn_ids.update(row[0] for row in turns.fetchall())
                other.execute("DELETE FROM llm_request_records WHERE session_id=?", (key,)).close()
                other.executemany("DELETE FROM llm_request_chunks WHERE turn_id=?", [(turn_id,) for turn_id in turn_ids]).close()
            else:
                other.execute("DELETE FROM llm_request_records WHERE turn_id=?", (key,)).close()
                other.execute("DELETE FROM llm_request_chunks WHERE turn_id=?", (key,)).close()
            other.commit()
        finally:
            other.close()

    def __enter__(self) -> DomainConnection:
        return self

    def __exit__(self, exception_type: Any, _exception: Any, _traceback: Any) -> bool:
        if exception_type is None:
            try:
                self.commit()
            except BaseException:
                self.rollback()
                raise
        else:
            self.rollback()
        return False

    def _close_native(self) -> None:
        for cursor in list(self._domain_cursors):
            if not getattr(cursor, "_domain_closed", False):
                cursor.close()
        super()._close_native()
        self._domain_closed = True
        self._defer_cursor_close = None
        self._release()
        for gate in self._gates.values():
            gate.close()
        self._gates.clear()


class DomainCursor(DiagnosticCursor):
    """Keep authority leases until autocommit read cursors finish or close."""

    def _run(self, function: Any, phase: str, sql: str | None = None) -> Any:
        connection = self.connection
        if not isinstance(connection, DomainConnection) or connection._domain is None:
            return super()._run(function, phase, sql)
        connection._operation_depth += 1
        try:
            if phase == "begin" and sql is not None and not connection.in_transaction and _opens_writer(sql):
                return self._begin_writer(function, sql)
            result = super()._run(function, phase, sql)
            if phase == "script" and connection.in_transaction:
                # A script may have opened BEGIN IMMEDIATE itself, which pins the attached snapshots.
                connection._attached_pinned = True
            if phase in {"execute", "execute_many", "script"} and self.description is not None:
                connection._active_readers.add(self)
            if phase == "fetch" and (result is None or result == []):
                connection._active_readers.discard(self)
            return result
        finally:
            connection._operation_depth -= 1
            connection._settle()

    def _begin_writer(self, function: Any, sql: str) -> Any:
        """Open a writer transaction: ``BEGIN`` and the writer gate, or the statement itself without a gate.

        Diagnostics still see the caller's statement, so the transaction is reported as immediate. A gate
        that fails (its writer wait ran out) rolls the empty transaction back, as a failed BEGIN IMMEDIATE
        leaves none open.
        """
        connection = self.connection
        assert isinstance(connection, DomainConnection)
        if not connection._writer_gate:
            result = super()._run(function, "begin", sql)
            connection._writer_begun = True
            connection._attached_pinned = True
            return result
        super()._run(lambda: sqlite3.Cursor.execute(self, "BEGIN"), "begin", sql)
        try:
            result = super()._run(lambda: sqlite3.Cursor.execute(self, _WRITER_GATE_SQL), "execute", _WRITER_GATE_SQL)
        except BaseException:
            if connection.in_transaction:
                with contextlib.suppress(sqlite3.Error):
                    super()._run(lambda: sqlite3.Cursor.execute(self, "ROLLBACK"), "rollback", "ROLLBACK")
            raise
        connection._writer_begun = True
        return result

    def __next__(self) -> Any:
        try:
            return super().__next__()
        except StopIteration:
            connection = self.connection
            if isinstance(connection, DomainConnection):
                connection._active_readers.discard(self)
                connection._settle()
            raise

    def fetchall(self) -> list[Any]:
        result = super().fetchall()
        connection = self.connection
        if isinstance(connection, DomainConnection):
            connection._active_readers.discard(self)
            connection._settle()
        return result

    def close(self) -> None:
        # Deferred cleanup can run after an earlier worker job closed the connection.
        if getattr(self, "_domain_closed", False):
            return
        super().close()
        self._domain_closed = True
        connection = self.connection
        if isinstance(connection, DomainConnection):
            connection._active_readers.discard(self)
            connection._settle()

    def __del__(self) -> None:
        # Native weakref callbacks run before SQLite resets the abandoned statement.
        # Finish it first; collection must never release an observable old snapshot.
        try:
            connection = self.connection
            if (
                getattr(self, "_domain_closed", False)
                or not isinstance(connection, DomainConnection)
                or connection._domain is None
                or connection._domain_closed
            ):
                return
            if connection._defer_cursor_close is None:
                self.close()
            else:
                # A GC cycle may already have removed the original weakrefs.
                # Retain the reader fence until its worker finishes native close.
                connection._active_readers.add(self)
                connection._domain_cursors.add(self)
                connection._defer_cursor_close(self)
        except Exception:  # noqa: S110 -- Finalization cannot raise; failed close retains its fences.
            pass

    def __enter__(self) -> DomainCursor:
        return self

    def __exit__(self, *_args: Any) -> None:
        self.close()


class DomainAsyncConnection(DiagnosticAsyncConnection):
    """Return abandoned cursors to their owning SQLite worker before releasing leases."""

    open_slot: ConnectionSlot

    def __await__(self):
        if self._thread.ident is not None:
            raise RuntimeError("A SQLite worker can only start once")
        return self._start().__await__()

    async def _start(self) -> DomainAsyncConnection:
        await self.open_slot.acquire_async()
        try:
            self._thread.start()
            return await self._connect()
        except BaseException:
            self.open_slot.release()
            raise

    async def _connect(self) -> DomainAsyncConnection:
        await super()._connect()
        self.open_slot.track("borrowed")
        loop = asyncio.get_running_loop()
        if isinstance(self._conn, DomainConnection):
            self._conn._defer_cursor_close = lambda cursor: self._defer_close(loop, cursor)
        return self

    async def close(self) -> None:
        self.open_slot.track("closing")
        await super().close()

    def _defer_close(self, loop: asyncio.AbstractEventLoop, cursor: DomainCursor) -> None:
        cleanup = self._close_abandoned_cursor(cursor)
        try:
            asyncio.run_coroutine_threadsafe(cleanup, loop)
        except BaseException:
            cleanup.close()
            raise

    async def _close_abandoned_cursor(self, cursor: DomainCursor) -> None:
        if self._connection is None or getattr(self._conn, "_domain_closed", False):
            return
        try:
            await self._execute(cursor.close)
        except Exception as error:
            # Shutdown or a failed close leaves the lease with the connection.
            with contextlib.suppress(Exception):
                contextvars.Context().run(
                    _LOG.warning,
                    "sqlite.cursor_cleanup_deferred",
                    exception_type=type(error).__name__,
                    diagnostic_id=getattr(error, "bowhead_diagnostic_id", None),
                )


def guard_connection(connection: DomainConnection, core_path: Path, domain: str) -> None:
    """Initialize an admitted split connection on its SQLite worker thread.

    The migration coordinator calls this explicitly after all target files exist;
    ordinary factories admit the layout only through the ready-state registry.
    """
    if connection._domain is not None:
        if connection._domain != domain or connection._core_path != core_path.resolve():
            raise ValueError("SQLite domain connection is already initialized")
        return
    if domain not in DOMAIN_TARGET_FILES:
        raise ValueError("Unknown SQLite domain")
    if connection.in_transaction:
        raise sqlite3.ProgrammingError("SQLite domain initialization requires an idle connection")
    core_path = core_path.resolve()
    with connection.execute("PRAGMA database_list") as cursor:
        actual = next(Path(row[2]).resolve() for row in cursor.fetchall() if row[1] == "main")
    if actual != core_path.with_name(DOMAIN_TARGET_FILES[domain]):
        raise ValueError("SQLite connection does not match the admitted domain path")
    # URI mode=ro is an independent SQLite write prohibition, not merely a convention.
    for other, filename in DOMAIN_TARGET_FILES.items():
        if other == domain or other not in {"core", "execution", "content", "notifications", "observability"}:
            continue
        path = core_path.with_name(filename)
        if not path.is_file():
            raise FileNotFoundError(f"Required SQLite domain file is absent: {filename}")
        connection.execute(f'ATTACH DATABASE ? AS "domain_{other}"', (path.as_uri() + "?mode=ro",)).close()
    connection._core_path = core_path
    connection._domain = domain
    with connection.execute("SELECT 1 FROM main.sqlite_schema WHERE type='trigger' AND name GLOB 'trg_domain_mutation_*' LIMIT 1") as cursor:
        connection._mutation_guards = cursor.fetchone() is not None
    with connection.execute("SELECT 1 FROM main.sqlite_schema WHERE type='table' AND name='alembic_version'") as cursor:
        connection._writer_gate = cursor.fetchone() is not None
    if domain not in {"core", "execution", "content"}:
        # These domains have no authority triggers of their own. Resolve the
        # protocol before enabling the authorizer or fixing any read snapshot.
        with connection.execute(
            "SELECT 1 FROM domain_core.sqlite_schema WHERE type='trigger' AND name GLOB 'trg_domain_mutation_*' LIMIT 1"
        ) as cursor:
            connection._mutation_guards = cursor.fetchone() is not None
    connection.create_function("bowhead_domain_request_scope_v1", 5, connection._request_scope)
    connection.create_function("bowhead_domain_request_turn_scope_v1", 1, lambda key: connection._request_child_scope(key, record=False))
    connection.create_function("bowhead_domain_request_record_scope_v1", 1, lambda key: connection._request_child_scope(key, record=True))
    connection.create_function("bowhead_domain_authority_v1", 1, connection._authority)
    connection.create_function("bowhead_domain_mutation_v2", 2, connection._mutation)
    connection.create_function("bowhead_domain_predicate_v1", -1, connection._predicate)
    core_schema = "main" if domain == "core" else "domain_core"
    with connection.execute(f"SELECT 1 FROM {core_schema}.sqlite_schema WHERE type='table' AND name='space_deletion_rows'") as cursor:
        connection._space_erasure_manifest = cursor.fetchone() is not None
    connection.create_function("bowhead_space_erasure_allowed_v1", 2, connection._space_erasure_allowed)
    connection.create_function("bowhead_space_artifact_fenced_v1", 1, connection._space_artifact_fenced)
    connection.create_function("bowhead_file_retention_unavailable_v1", 1, connection._file_retention_unavailable)
    connection.create_function("bowhead_file_retention_lineage_unavailable_v1", 1, connection._file_retention_lineage_unavailable)
    connection.create_function("bowhead_workspace_team_v1", 1, connection._workspace_team)
    connection.create_function("bowhead_retention_days_v1", 2, connection._retention_days)
    connection.create_function("bowhead_domain_cleanup_v1", 2, connection._enqueue_cleanup)
    connection.set_authorizer(connection._external_authorizer)


def _connection_connector(database: str | Path, kwargs: dict[str, Any], slot: ConnectionSlot) -> tuple[Path, Callable[[], sqlite3.Connection]]:
    """Resolve admission once; opening itself runs on the caller or async worker."""
    from bowhead_core import sqlite_domains

    value = str(database)
    if value.startswith("file:"):
        uri = urlsplit(value)
        if uri.netloc not in {"", "localhost"}:
            raise ValueError("SQLite file URIs require a local path")
        path = Path(unquote(uri.path))
    else:
        path = Path(value)
    active = sqlite_domains.domain_layout_active(path)
    factory = kwargs.pop("factory", DomainConnection if active else DiagnosticConnection)
    if active:
        kwargs["uri"] = True
        parameters = parse_qsl(uri.query, keep_blank_values=True) if value.startswith("file:") else []
        modes = [mode for key, mode in parameters if key == "mode"]
        if len(modes) > 1 or modes and modes[0] not in {"ro", "rw"}:
            raise ValueError("Admitted SQLite domain URIs require mode=ro or mode=rw")
        if not modes:
            parameters.append(("mode", "rw"))
        # OPEN_READWRITE without OPEN_CREATE closes the ready-state/open race;
        # a deleted domain can never be replaced by an empty live business DB.
        value = path.resolve().as_uri() + "?" + urlencode(parameters)

    def connector() -> sqlite3.Connection:
        connection = _open_reserved(slot, value, factory=factory, **kwargs)
        if active:
            if not isinstance(connection, DomainConnection):
                connection.close()
                raise TypeError("Split SQLite connections require DomainConnection")
            domain = next((domain for domain, filename in DOMAIN_TARGET_FILES.items() if filename == path.name), None)
            if domain is None:
                connection.close()
                raise ValueError("Unregistered SQLite domain file")
            try:
                guard_connection(connection, path.with_name(DOMAIN_TARGET_FILES["core"]), domain)
            except BaseException:
                connection.close()
                raise
        return connection

    return path, connector


def _open_reserved(slot: ConnectionSlot, database: str | Path, *, factory: type[DiagnosticConnection], **kwargs: Any) -> DiagnosticConnection:
    try:
        connection = sqlite3.connect(database, factory=factory, **kwargs)
    except BaseException:
        slot.release()
        raise
    if not isinstance(connection, DiagnosticConnection):
        connection.close()
        slot.release()
        raise TypeError("Managed SQLite connections require DiagnosticConnection")
    connection._slot = slot
    return connection


def connect_unattached(database: str | Path, *, factory: type[DiagnosticConnection] = DiagnosticConnection, **kwargs: Any) -> DiagnosticConnection:
    """Open an explicitly standalone database, preserving its caller's URI policy."""
    slot = ConnectionSlot()
    slot.acquire()
    return _open_reserved(slot, database, factory=factory, **kwargs)


def connect_sync(database: str | Path, **kwargs: Any) -> sqlite3.Connection:
    """Open a sync business connection with the same admission and guards as async."""
    slot = ConnectionSlot()
    _path, connector = _connection_connector(database, kwargs, slot)
    slot.acquire()
    return connector()


def connect(database: str | Path, *, iter_chunk_size: int = 64, **kwargs: Any) -> DiagnosticAsyncConnection:
    """Async factory with legacy compatibility and ready-state domain admission."""
    slot = ConnectionSlot()
    left = remaining_ms()
    if left is not None:
        # Inside a request write the writer wait ends with its 30-second deadline.
        kwargs["timeout"] = min(float(kwargs.get("timeout", 5.0)), left / 1000)
    path, connector = _connection_connector(database, kwargs, slot)
    connection = DomainAsyncConnection(connector, iter_chunk_size, database=path.name if path.name in DOMAIN_TARGET_FILES.values() else "unavailable")
    connection.open_slot = slot
    return connection


def release_domain_snapshots(connection: sqlite3.Connection) -> None:
    """Finish idle read cursors before an explicitly sequential domain followup.

    Callers must have consumed or intentionally discarded all query results. This
    changes neither the borrowed connection's callbacks nor its diagnostic context.
    """
    if not isinstance(connection, DomainConnection) or connection._domain is None:
        return
    if connection.in_transaction:
        raise sqlite3.ProgrammingError("SQLite domain snapshots cannot be released inside a transaction")
    for cursor in list(connection._domain_cursors):
        cursor.close()
    if connection._active_readers:
        raise sqlite3.ProgrammingError("SQLite domain connection still has a read cursor")
    connection._settle()


def reset_domain_connection(connection: sqlite3.Connection) -> None:
    """Verify idle domain state after the pool has closed every borrowed cursor."""
    if not isinstance(connection, DomainConnection) or connection._domain is None:
        return
    release_domain_snapshots(connection)
    connection._cleanup_events.clear()
    connection._gate_failed = False
    connection._callback_busy = None
    connection.set_authorizer(None)
    connection._release()
