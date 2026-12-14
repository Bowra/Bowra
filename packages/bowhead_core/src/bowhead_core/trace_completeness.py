"""Host-only evidence checks. No prompt, answer, Tool body, score or training grant leaves this reader."""

from __future__ import annotations

import json
from collections import defaultdict
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

import aiosqlite
from bowhead_router.invocation import canonical_transport_bytes as encode
from bowhead_router.tool_names import to_wire_tool_name

from bowhead_core.audit_actions import AuditAction
from bowhead_core.chat_reference_storage import ReferenceCipher, ReferenceScope, _scope
from bowhead_core.llm_request_record import RETENTION, rebuild_request
from bowhead_core.sqlite_domain_runtime import connect
from bowhead_core.trace_evidence import ACTIONS, DECISIONS, OBSERVATIONS, Item, open_fact, wire_items
from bowhead_core.user_store import UserStore


@dataclass(frozen=True, slots=True)
class SourceAccess:
    """The host caller must check current source permissions and required immutable references."""

    allowed: bool
    answer_gaps: tuple[str, ...] = ()
    trajectory_gaps: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class Check:
    state: Literal["complete", "pending", "incomplete"]
    reasons: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class Attempt:
    record_id: str
    purpose: str | None
    call: str | None
    settlement: str | None
    generation: int | None
    request: Check
    selected: bool
    executor: str | None
    request_digest: str


@dataclass(frozen=True, slots=True)
class Observation:
    record_id: str
    field: str
    ordinal: int
    block: int
    action_id: str | None
    state: str


@dataclass(frozen=True, slots=True)
class TraceReport:
    turn_id: str
    status: str
    answer: Check
    attempts: tuple[Attempt, ...]
    decisions: dict[str, Check]
    actions: dict[str, Check]
    outcomes: dict[str, str]
    observations: tuple[Observation, ...]
    trajectory: Check


def _check(gaps: set[str], pending: bool = False) -> Check:
    return Check("pending" if pending else "incomplete" if gaps else "complete", tuple(sorted(gaps)))


async def _rows(db: aiosqlite.Connection, sql: str, params: tuple) -> list[dict]:
    async with db.execute(sql, params) as cursor:
        cursor.row_factory = aiosqlite.Row
        return [dict(row) for row in await cursor.fetchall()]


async def _authority(
    db: aiosqlite.Connection, scope: ReferenceScope, turn_id: str, authorize: Callable[[ReferenceScope, str], Awaitable[SourceAccess]]
) -> tuple[dict, SourceAccess]:
    try:
        await _scope(db, scope, write=False)
        turns = await _rows(
            db,
            """SELECT status,user_text,final_answer,started_at FROM turns WHERE id=? AND session_id=?
                          AND NOT EXISTS(SELECT 1 FROM account_deletions WHERE user_id=?)""",
            (turn_id, scope.session_id, scope.user_id),
        )
        if turns:
            access = await authorize(scope, turn_id)
            if access.allowed:
                return turns[0], access
    except ValueError:
        pass
    raise PermissionError("trace_unavailable")


async def inspect_turn_trace(
    db_path: Path,
    cipher: ReferenceCipher,
    *,
    scope: ReferenceScope,
    turn_id: str,
    operator: str,
    authorize: Callable[[ReferenceScope, str], Awaitable[SourceAccess]],
) -> TraceReport:
    """Check a single Turn after source authorization. Audit before any diagnostic decryption."""
    if not operator.strip():
        raise PermissionError("trace_operator_required")
    async with connect(db_path) as db:
        turn, access = await _authority(db, scope, turn_id, authorize)
        await db.execute("BEGIN IMMEDIATE")
        try:
            audited = await UserStore(str(db_path)).write_admin_audit_log(
                actor_user_id="system-llm-request-cli",
                team_id=scope.team_id,
                action=AuditAction.LLM_REQUEST_RECORD_VIEWED,
                target_kind="turn",
                target_id=turn_id,
                target_team_id=scope.team_id,
                scope="team",
                payload={"operator": operator, "operation": "trace_completeness"},
                conn=db,
            )
            if not audited:
                raise PermissionError("trace_audit_unavailable")
            await db.commit()
        except BaseException:
            await db.rollback()
            raise
        report, roots = await _inspect(db, cipher, scope, turn_id, turn, access)
        current, permission = await _authority(db, scope, turn_id, authorize)
        if current != turn or permission != access:
            raise PermissionError("trace_unavailable")
        if roots:
            remaining = await _rows(
                db,
                """SELECT id FROM llm_request_records WHERE turn_id=? AND session_id=? AND team_id=?
                                  AND user_id=? AND workspace_id=? AND expires_at>?""",
                (turn_id, scope.session_id, scope.team_id, scope.user_id, scope.workspace_id, datetime.now(UTC).isoformat()),
            )
            if not roots.issubset(row["id"] for row in remaining):
                raise PermissionError("trace_unavailable")
        return report


async def _inspect(
    db: aiosqlite.Connection, cipher: ReferenceCipher, scope: ReferenceScope, turn_id: str, turn: dict, access: SourceAccess
) -> tuple[TraceReport, set[str]]:
    now = datetime.now(UTC)
    status = turn["status"]
    running = status not in {"completed", "cancelled", "canceled", "failed", "aborted"}
    answer = set(access.answer_gaps)
    gaps = set(access.trajectory_gaps)
    if status != "completed":
        answer.add("turn_not_completed")
    if not turn["user_text"]:
        answer.add("input_missing")
    starts, timings, events, times = await _events(db, turn_id, turn, answer, gaps)
    params = (turn_id, scope.session_id, scope.team_id, scope.user_id, scope.workspace_id)
    records = await _rows(
        db,
        """SELECT * FROM llm_request_records WHERE turn_id=? AND session_id=? AND team_id=?
                        AND user_id=? AND workspace_id=? ORDER BY created_at,rowid""",
        params,
    )
    receipts = {
        row["id"]: row
        for row in await _rows(
            db,
            """SELECT id,receipt_state,receipt_json,created_at FROM llm_usage_events
              WHERE turn_id=? AND team_id=? AND user_id=? AND workspace_id=? AND receipt_json IS NOT NULL""",
            (turn_id, scope.team_id, scope.user_id, scope.workspace_id),
        )
    }
    expired = {r["id"] for r in records if r["expires_at"] <= now.isoformat()}
    roots = {r["id"]: r for r in records if r["id"] not in expired}
    facts, conflicts = await _facts(db, cipher, scope, turn_id, roots, gaps)
    attempts = {}
    declarations = {}
    accepted = {p["selected_request_id"] for p in timings.values() if p.get("ok") and p.get("selected_request_id")}
    coordination = {record for record, _ in facts[DECISIONS].values()}
    observations = []
    stops = {}
    observed = set()
    for rid, r in roots.items():
        issues = set()
        try:
            header = json.loads(r["chunk_hashes_json"])[0]
            if not isinstance(header, dict) or not isinstance(header.get("call"), (str, type(None))):
                raise ValueError
        except (ValueError, TypeError, KeyError, IndexError):
            header = {}
            issues.add("digest_conflict")
        call = header.get("call")
        purpose = header.get("purpose")
        # Only coordination lacks a logical timing by design.
        if purpose == "coordination" and rid in coordination:
            accepted.add(rid)
        receipt = receipts.pop(r["usage_event_id"], None)
        settlement = receipt["receipt_state"] if receipt else None
        try:
            data = json.loads(receipt["receipt_json"]) if receipt else {}
            if not isinstance(data, dict):
                raise ValueError
        except (ValueError, TypeError):
            data = {}
            issues.add("digest_conflict")
        if data.get("subagent_id") and data["subagent_id"] != r["subagent_id"]:
            issues.add("ambiguous_origin")
        if call in starts and data.get("execution_id") and data["execution_id"] != starts[call].get("agent_execution_id"):
            issues.add("ambiguous_origin")
        if not receipt and r["usage_event_id"] is not None:
            issues.add("receipt_missing")
        if not purpose:
            issues.add("purpose_unknown")
        if rid in conflicts or (receipt and data.get("request_digest") != r["request_digest"]):
            issues.add("digest_conflict")
        if not r["provider"] or not r["model"]:
            issues.add("model_unknown")
        for index, stop in (header["stops"] if isinstance(header.get("stops"), dict) else {}).items():
            if rid in accepted and isinstance(stop, dict) and stop.get("outcome") in {"approval_pending", "intercepted", "denied"}:
                stops[f"{call}.{index}"] = (rid, stop["outcome"])
        try:
            rebuilt = await rebuild_request(db, cipher, r, include_changes=False)
            if rebuilt.omitted_chunks:
                issues.add("request_omitted")
                for (record, field, ordinal, block), (aid, fact) in facts[OBSERVATIONS].items():
                    if record == rid and fact["state"] == "omitted" and fact["item_digest"] in rebuilt.omitted_chunks:
                        observations.append(Observation(rid, field, ordinal, block, aid, "omitted"))
            elif not rebuilt.digest_matches:
                issues.add("digest_conflict")
            body = json.loads(rebuilt.body)
            declarations[rid] = _declared(body)
            for item in wire_items(body):
                observation = _observation(rid, r["subagent_id"], item, facts, stops, issues)
                observations.append(observation)
                if rid in accepted and observation.action_id and observation.state not in ("cleared", "omitted", "ambiguous_origin"):
                    observed.add(observation.action_id)
        except (ValueError, TypeError, KeyError, AttributeError, IndexError):
            issues.add("digest_conflict")
        if settlement == "pending":
            issues.add("settlement_pending")
        if settlement in ("unknown", "usage_missing"):
            issues.add("settlement_unknown")
        attempts[rid] = Attempt(
            rid,
            purpose,
            call,
            settlement,
            data.get("generation"),
            _check(issues, settlement == "pending"),
            rid in accepted,
            r["subagent_id"],
            r["request_digest"],
        )
        if purpose in ("decision", "coordination") or not purpose:
            gaps.update(issues)
    if receipts or expired:
        gaps.add("evidence_expired" if expired or all(_old(d.get("created_at"), now) for d in receipts.values()) else "request_missing")
    decisions, actions, outcomes = _decisions(attempts, facts, starts, timings, times, expired, now, events, stops, running, gaps)
    _actions(events, facts, attempts, declarations, timings, stops, running, actions, outcomes)
    if not decisions:
        gaps.add("decision_missing")
    for result in actions.values():
        gaps.update(result.reasons)
    if set(events) - observed:
        gaps.add("observation_missing")
    pending = running or any(a.settlement == "pending" for a in attempts.values())
    return TraceReport(
        turn_id,
        status,
        _check(answer, running),
        tuple(attempts.values()),
        decisions,
        actions,
        outcomes,
        tuple(observations),
        _check(gaps | answer, pending),
    ), set(roots)


def _old(sent: str | None, now: datetime) -> bool:
    if not sent:
        return False
    try:
        stamp = datetime.fromisoformat(sent)
        return (stamp if stamp.tzinfo else stamp.replace(tzinfo=UTC)) + RETENTION <= now
    except ValueError:
        return False


def _declared(body: dict) -> set[str]:
    names = set()
    for tool in body.get("tools") or ():
        if isinstance(tool, dict):
            spec = tool.get("function", tool)
            if isinstance(spec, dict) and isinstance(spec.get("name"), str):
                names.add(spec["name"])
    return names


async def _events(db: aiosqlite.Connection, turn_id: str, turn: dict, answer: set[str], gaps: set[str]) -> tuple[dict, dict, dict, dict]:
    starts = {}
    timings = {}
    events: dict[str, dict[str, dict]] = defaultdict(dict)
    final = []
    times = {}
    terminal = None
    for row in await _rows(
        db,
        """SELECT event_type,payload_json,occurred_at,seq FROM turn_events WHERE turn_id=? AND event_type IN
                          ('llm.call_started','llm.call_timing','step_started','step_done','tool_result','final_answer','done')
                          ORDER BY seq""",
        (turn_id,),
    ):
        kind = row["event_type"]
        try:
            p = json.loads(row["payload_json"])
            if not isinstance(p, dict):
                raise ValueError
        except (ValueError, TypeError):
            gaps.add("event_invalid")
            continue
        if kind == "final_answer":
            final.append(p.get("text") or p.get("answer") or p.get("final_answer"))
        elif kind == "done":
            terminal = p
        elif kind.startswith("llm."):
            dest = starts if kind == "llm.call_started" else timings
            call = p.get("trace_call_id")
            if not isinstance(call, str) or not call or call in dest:
                gaps.add("ambiguous_origin")
            else:
                dest[call] = p
                times.setdefault(call, row["occurred_at"])
        elif kind == "tool_result" or p.get("step_type") == "tool_run":
            action = p.get("action_id")
            if not isinstance(action, str) or not action or kind in events[action]:
                gaps.add("ambiguous_origin")
            else:
                events[action][kind] = p
    if not turn["final_answer"] or final != [turn["final_answer"]] or not terminal or terminal.get("status") != "completed":
        answer.add("answer_unverified")
    return starts, timings, events, times


async def _facts(
    db: aiosqlite.Connection, cipher: ReferenceCipher, scope: ReferenceScope, turn_id: str, roots: dict, gaps: set[str]
) -> tuple[dict, set[str]]:
    facts: dict[str, dict] = defaultdict(dict)
    conflicts = set()
    for table in (DECISIONS, ACTIONS, OBSERVATIONS):
        for row in await _rows(db, f"SELECT * FROM {table} WHERE turn_id=?", (turn_id,)):
            rid = row["record_id"]
            if rid not in roots or row["expires_at"] != roots[rid]["expires_at"]:
                continue
            try:
                fact = open_fact(cipher, scope, table, row)
            except (ValueError, TypeError, KeyError):
                conflicts.add(rid)
                continue
            if table == OBSERVATIONS:
                facts[table][(rid, row["field"], row["item_ordinal"], row["block_ordinal"])] = (row["action_id"], fact)
            else:
                key = row["trace_call_id"] if table == DECISIONS else row["action_id"]
                facts[table][key] = (rid, fact)
    if conflicts:
        gaps.add("digest_conflict")
    return facts, conflicts


def _actions(
    events: dict,
    facts: dict,
    attempts: dict[str, Attempt],
    declarations: dict,
    timings: dict,
    stops: dict,
    running: bool,
    actions: dict[str, Check],
    outcomes: dict[str, str],
) -> None:
    for aid in dict.fromkeys([*events, *facts[ACTIONS]]):
        issues = set()
        parts = events.get(aid, {})
        event = parts.get("tool_result", {})
        if len(parts) != 3 or not all(
            all(p.get(k) == event.get(k) for k in ("call_id", "action_origin", "trace_call_id", "proposal_index")) for p in parts.values()
        ):
            issues.add("action_incomplete")
        pair = facts[ACTIONS].get(aid)
        if not pair:
            issues.add("action_missing")
        else:
            rid, action = pair
            outcomes[aid] = action["state"]
            call = action["call"]
            if call:
                request = attempts.get(rid)
                if not request or request.request.state != "complete":
                    issues.add("request_unverified")
                elif action["name"] not in declarations.get(rid, set()) and to_wire_tool_name(action["name"]) not in declarations.get(rid, set()):
                    issues.add("tool_declaration_missing")
                decision_pair = facts[DECISIONS].get(call)
                if not decision_pair:
                    issues.add("response_incomplete")
                elif action["origin"] in ("model", "coordination"):
                    item = decision_pair[1]["parts"]["response"]
                    idx = action["proposal_index"]
                    if item["state"] != "complete" or not isinstance(idx, int) or not 0 <= idx < len(item["value"]["tool_calls"]):
                        issues.add("proposal_unavailable")
                    elif item["value"]["tool_calls"][idx]["id"] != action["call_id"]:
                        issues.add("ambiguous_origin")
            if parts.get("step_started", {}).get("step_id") != action["step_id"]:
                issues.add("action_incomplete")
            if action["origin"] != "server" and (
                timings.get(call, {}).get("selected_request_id") != rid or aid != f"{call}.{action['proposal_index']}"
            ):
                issues.add("ambiguous_origin")
            if any(
                event.get(k) != action[v]
                for k, v in (
                    ("action_origin", "origin"),
                    ("trace_call_id", "call"),
                    ("call_id", "call_id"),
                    ("subagent_id", "executor"),
                    ("proposal_index", "proposal_index"),
                )
            ):
                issues.add("ambiguous_origin")
            for name, part in action["parts"].items():
                if part["state"] != "complete":
                    issues.add("evidence_restricted" if part["state"] == "restricted" else name + "_" + part["state"])
        if aid in stops:
            issues.add("digest_conflict")
        actions[aid] = _check(issues, running)


def _observation(rid: str, executor: str | None, item: Item, facts: dict, stops: dict, issues: set[str]) -> Observation:
    aid, fact = facts[OBSERVATIONS].get((rid, *item.key), (None, {}))
    state = fact.get("state", "observation_missing")
    if not fact or not aid:
        issues.add("observation_missing" if not fact else "ambiguous_origin")
    elif fact["item_digest"] != item.digest or fact["executor"] != executor:
        issues.add("digest_conflict")
    elif aid in facts[ACTIONS]:
        actual = facts[ACTIONS][aid][1]
        if actual["executor"] != executor or actual["call_id"] != item.call_id:
            issues.add("ambiguous_origin")
        elif state == "observed":
            result = actual["parts"]["result"]
            if result["state"] == "complete":
                try:
                    state = "original" if encode(json.loads(item.content)) == encode(result["value"]) else "transformed"
                except (ValueError, TypeError):
                    state = "transformed"
    elif aid not in stops:
        issues.add("action_missing")
    return Observation(rid, *item.key, aid, state)


def _decisions(
    attempts: dict[str, Attempt],
    facts: dict,
    starts: dict,
    timings: dict,
    times: dict,
    expired: set[str],
    now: datetime,
    events: dict,
    stops: dict,
    running: bool,
    gaps: set[str],
) -> tuple[dict[str, Check], dict[str, Check], dict[str, str]]:
    decisions = {}
    actions = {}
    outcomes = {}
    for attempt in attempts.values():
        if attempt.purpose in ("decision", "coordination") and attempt.call not in timings and attempt.call not in facts[DECISIONS]:
            gaps.add("decision_missing")
    for call, (rid, fact) in facts[DECISIONS].items():
        if attempts[rid].purpose == "coordination":
            starts[call] = {"subagent_id": fact["executor"], "agent_execution_id": fact["execution"], "agent_revision_id": fact["revision"]}
            timings[call] = {"selected_request_id": rid, "ok": True, "tool_call_count": fact["proposals"]}
    for call in dict.fromkeys([*starts, *timings, *facts[DECISIONS]]):
        issues = set()
        start = starts.get(call, {})
        timing = timings.get(call, {})
        rid = timing.get("selected_request_id")
        attempt = attempts.get(rid)
        if not start or not timing or not timing.get("ok"):
            issues.add("response_incomplete")
        if not rid:
            issues.add("selection_unknown")
        elif not attempt:
            issues.add("evidence_expired" if rid in expired or _old(times.get(call), now) else "request_missing")
        else:
            issues.update(attempt.request.reasons)
            if attempt.call != call or attempt.purpose not in ("decision", "coordination") or attempt.executor != start.get("subagent_id"):
                issues.add("ambiguous_origin")
            if attempt.settlement not in ("completed", None, "pending"):
                issues.add("settlement_unknown")
        pair = facts[DECISIONS].get(call)
        if not pair:
            issues.add("response_incomplete")
        else:
            record, decision = pair
            if record != rid or decision["call"] != call or decision["executor"] != start.get("subagent_id"):
                issues.add("ambiguous_origin")
            if decision["state"] != "complete":
                issues.add("evidence_restricted" if decision["state"] == "restricted" else "response_incomplete")
            part = decision["parts"]["response"]
            if part["state"] != "complete":
                issues.add("evidence_restricted" if part["state"] == "restricted" else "response_incomplete")
            elif decision["proposals"] != timing.get("tool_call_count") or len(part["value"]["tool_calls"]) != decision["proposals"]:
                issues.add("digest_conflict")
            if decision["execution"] != start.get("agent_execution_id") or decision["revision"] != start.get("agent_revision_id"):
                issues.add("digest_conflict")
        if not start.get("agent_execution_id") or not start.get("agent_revision_id"):
            issues.add("execution_unknown")
        decisions[call] = _check(issues, running or "settlement_pending" in issues)
        gaps.update(issues)
        proposal_count = timing.get("tool_call_count") or 0
        if type(proposal_count) is not int or proposal_count < 0 or proposal_count > len(events) + len(stops) + 1:
            gaps.add("action_missing")
            continue
        for i in range(proposal_count):
            aid = f"{call}.{i}"
            if aid in stops and stops[aid][0] == rid:
                outcomes[aid] = stops[aid][1]
                actions[aid] = _check(set() if attempt and attempt.request.state == "complete" else {"request_missing"}, running)
            elif aid not in events:
                actions[aid] = _check({"action_missing"}, running)
    return decisions, actions, outcomes
