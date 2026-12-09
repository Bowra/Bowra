"""Durable, queryable Agent resource dependency projection.

Definitions and the dependency compiler remain authoritative.  This module
only materializes typed reverse edges and a per-subject completeness marker;
it never grants execution access or reconstructs resource identity from a
display name.
"""

from __future__ import annotations

import dataclasses
import hashlib
import json
import logging
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any, Literal

import aiosqlite

from bowhead_core._db import open_pooled_read_ctx, open_shared_ctx
from bowhead_core.agent_dependency_compiler import AgentDependencyCompilation
from bowhead_core.openapi_tool_source import mcp_entry, openapi_entry, parse_openapi_ops
from bowhead_core.sqlite_domains import domain_database_path

if TYPE_CHECKING:
    from collections.abc import Mapping, Sequence

    from bowhead_core.agent_runtime_extensions import AgentRuntimeExtensions

SubjectKind = Literal[
    "agent_working_copy",
    "agent_revision",
    "system_agent_revision",
]
ResourceKind = Literal["skill", "tool_operation", "connection"]
EvidenceLevel = Literal["exact", "stable_only"]
ProjectionStatus = Literal["complete", "partial"]

RESOURCE_DEPENDENCY_PROJECTION_VERSION = "resource-dependency-v1"
_UNRESOLVED_REVISIONS = frozenset({"", "unresolved", "unknown"})

logger = logging.getLogger(__name__)


class ResourceDependencyProjectionError(RuntimeError):
    """Raised when an existing immutable projection disagrees with truth."""


@dataclass(frozen=True, slots=True)
class ResourceDependencyEdge:
    team_id: str
    subject_kind: SubjectKind
    subject_ref: str
    agent_id: str
    resource_kind: ResourceKind
    resource_ref: str
    resource_parent_ref: str | None
    resource_revision: str | None
    dependency_role: Literal["required", "optional"]
    evidence_level: EvidenceLevel
    subject_fingerprint: str

    @property
    def edge_key(self) -> str:
        return _hash_json(
            {
                "agent_id": self.agent_id,
                "dependency_role": self.dependency_role,
                "evidence_level": self.evidence_level,
                "resource_kind": self.resource_kind,
                "resource_parent_ref": self.resource_parent_ref,
                "resource_ref": self.resource_ref,
                "resource_revision": self.resource_revision,
                "subject_fingerprint": self.subject_fingerprint,
                "subject_kind": self.subject_kind,
                "subject_ref": self.subject_ref,
                "team_id": self.team_id,
            }
        )


@dataclass(frozen=True, slots=True)
class ResourceDependencyProjection:
    team_id: str
    subject_kind: SubjectKind
    subject_ref: str
    agent_id: str
    subject_fingerprint: str
    status: ProjectionStatus
    reason_code: str | None
    compiler_version: str = RESOURCE_DEPENDENCY_PROJECTION_VERSION

    def __post_init__(self) -> None:
        if self.status == "complete" and self.reason_code is not None:
            raise ValueError("complete dependency projection cannot have a reason")
        if self.status == "partial" and not self.reason_code:
            raise ValueError("partial dependency projection requires a reason")


@dataclass(frozen=True, slots=True)
class ResourceDependencyBackfillResult:
    scanned_count: int
    projected_count: int
    complete_count: int
    partial_count: int
    next_cursor: str | None
    # Subjects whose projection could not be written (an immutable conflict); the run moves past them.
    failed_count: int = 0


def edges_from_compilation(
    *,
    team_id: str,
    subject_kind: SubjectKind,
    subject_ref: str,
    agent_id: str,
    subject_fingerprint: str,
    compilation: AgentDependencyCompilation,
) -> tuple[ResourceDependencyProjection, tuple[ResourceDependencyEdge, ...]]:
    """Convert an exact compiler result without parsing stable Tool names."""
    edges: list[ResourceDependencyEdge] = []
    partial_reasons: set[str] = set()
    for skill in compilation.skills:
        revision = skill.grant.revision if skill.available else None
        evidence: EvidenceLevel = "exact" if revision is not None else "stable_only"
        if revision is None:
            partial_reasons.add("skill_revision_unresolved")
        edges.append(
            ResourceDependencyEdge(
                team_id=team_id,
                subject_kind=subject_kind,
                subject_ref=subject_ref,
                agent_id=agent_id,
                resource_kind="skill",
                resource_ref=skill.grant.identity,
                resource_parent_ref=None,
                resource_revision=revision,
                dependency_role="required",
                evidence_level=evidence,
                subject_fingerprint=subject_fingerprint,
            )
        )
    for tool in compilation.tools:
        revision = tool.revision if tool.revision not in _UNRESOLVED_REVISIONS else None
        evidence = "exact" if revision is not None and tool.available else "stable_only"
        if evidence == "stable_only":
            partial_reasons.add("tool_revision_unresolved")
        if tool.source_kind == "team_mcp" and tool.source_id is None:
            partial_reasons.add("tool_source_identity_unresolved")
        edges.append(
            ResourceDependencyEdge(
                team_id=team_id,
                subject_kind=subject_kind,
                subject_ref=subject_ref,
                agent_id=agent_id,
                resource_kind="tool_operation",
                resource_ref=tool.stable_ref,
                resource_parent_ref=tool.source_id,
                resource_revision=revision,
                dependency_role="required",
                evidence_level=evidence,
                subject_fingerprint=subject_fingerprint,
            )
        )
        if tool.connection_ref is not None:
            edges.append(
                ResourceDependencyEdge(
                    team_id=team_id,
                    subject_kind=subject_kind,
                    subject_ref=subject_ref,
                    agent_id=agent_id,
                    resource_kind="connection",
                    resource_ref=tool.connection_ref,
                    resource_parent_ref=tool.source_id,
                    resource_revision=revision,
                    dependency_role="required",
                    evidence_level=evidence,
                    subject_fingerprint=subject_fingerprint,
                )
            )
    policy = getattr(compilation, "runtime_extension_policy", None)
    if policy is not None:
        if "agent_runtime_extension_source_unavailable" in compilation.reason_codes:
            partial_reasons.add("optional_skill_source_unavailable")
        edges.extend(
            _optional_skill_edges(
                team_id=team_id,
                subject_kind=subject_kind,
                subject_ref=subject_ref,
                agent_id=agent_id,
                subject_fingerprint=subject_fingerprint,
                policy=policy,
            )
        )
    status: ProjectionStatus = "partial" if partial_reasons else "complete"
    projection = ResourceDependencyProjection(
        team_id=team_id,
        subject_kind=subject_kind,
        subject_ref=subject_ref,
        agent_id=agent_id,
        subject_fingerprint=subject_fingerprint,
        status=status,
        reason_code=(sorted(partial_reasons)[0] if partial_reasons else None),
        compiler_version=compilation.compiler_version,
    )
    return projection, _dedupe_edges(edges)


def stable_edges_from_definition(
    *,
    team_id: str,
    subject_kind: SubjectKind,
    subject_ref: str,
    agent_id: str,
    subject_fingerprint: str,
    definition: Mapping[str, Any],
    team_tool_source_ids: Mapping[str, str] | None = None,
) -> tuple[ResourceDependencyProjection, tuple[ResourceDependencyEdge, ...]]:
    """Recover only identities that are explicit in a persisted definition.

    This powers backfill, legacy system snapshots and working copies.  It deliberately does
    not reverse-parse ``teammcp.*`` names.  A caller may pass an authoritative
    stable-ref to source-id mapping built from the Team Tool registry. Tool edges carry
    ``stable_only`` evidence: a definition does not name the Tool revision it ran with, which
    never hides an Agent that uses a resource, so it does not make the projection partial.
    """
    edges: list[ResourceDependencyEdge] = []
    reasons: set[str] = set()
    # Imported release baselines keep the legacy row's columns: JSON text in tool_refs_json/skills_json.
    definition = _with_legacy_selection_fields(definition)
    raw_tools: object = definition.get("tool_refs")
    if subject_kind == "system_agent_revision":
        raw_tools = [
            *(_string_list(definition.get("tool_whitelist")) or ()),
            *(_string_list(definition.get("team_tool_bundle")) or ()),
        ]
    tools = _string_list(raw_tools)
    if tools is None:
        reasons.add("tool_dependency_shape_unrecoverable")
        tools = ()
    for tool_ref in tools:
        source_id = (team_tool_source_ids or {}).get(tool_ref)
        if tool_ref.startswith("teammcp.") and source_id is None:
            reasons.add("tool_source_identity_unresolved")
        edges.append(
            ResourceDependencyEdge(
                team_id=team_id,
                subject_kind=subject_kind,
                subject_ref=subject_ref,
                agent_id=agent_id,
                resource_kind="tool_operation",
                resource_ref=tool_ref,
                resource_parent_ref=source_id,
                resource_revision=None,
                dependency_role="required",
                evidence_level="stable_only",
                subject_fingerprint=subject_fingerprint,
            )
        )
        if source_id is not None:
            edges.append(
                ResourceDependencyEdge(
                    team_id=team_id,
                    subject_kind=subject_kind,
                    subject_ref=subject_ref,
                    agent_id=agent_id,
                    resource_kind="connection",
                    resource_ref=f"team_tool_source:{source_id}",
                    resource_parent_ref=source_id,
                    resource_revision=None,
                    dependency_role="required",
                    evidence_level="stable_only",
                    subject_fingerprint=subject_fingerprint,
                )
            )

    raw_grants = definition.get("skill_grants")
    if subject_kind == "system_agent_revision":
        allowlist = _string_list(definition.get("skill_invoke_allowlist"))
        if allowlist is None:
            reasons.add("skill_dependency_shape_unrecoverable")
            allowlist = ()
        for name in allowlist:
            edges.append(
                ResourceDependencyEdge(
                    team_id=team_id,
                    subject_kind=subject_kind,
                    subject_ref=subject_ref,
                    agent_id=agent_id,
                    resource_kind="skill",
                    resource_ref=f"builtin:builtin:{name}",
                    resource_parent_ref=None,
                    resource_revision=None,
                    dependency_role="required",
                    evidence_level="stable_only",
                    subject_fingerprint=subject_fingerprint,
                )
            )
    elif raw_grants is None:
        if definition.get("skills"):
            reasons.add("legacy_skill_identity_unrecoverable")
    elif not isinstance(raw_grants, list):
        reasons.add("skill_dependency_shape_unrecoverable")
    else:
        for value in raw_grants:
            parsed = _recover_skill_grant(value)
            if parsed is None:
                reasons.add("skill_dependency_shape_unrecoverable")
                continue
            resource_ref, revision = parsed
            edges.append(
                ResourceDependencyEdge(
                    team_id=team_id,
                    subject_kind=subject_kind,
                    subject_ref=subject_ref,
                    agent_id=agent_id,
                    resource_kind="skill",
                    resource_ref=resource_ref,
                    resource_parent_ref=None,
                    resource_revision=revision,
                    dependency_role="required",
                    evidence_level="exact",
                    subject_fingerprint=subject_fingerprint,
                )
            )

    from bowhead_core.agent_runtime_extensions import AgentRuntimeExtensionError, read_agent_runtime_extensions

    try:
        policy = read_agent_runtime_extensions(definition)
    except AgentRuntimeExtensionError:
        reasons.add("optional_skill_policy_unrecoverable")
    else:
        if policy is not None:
            edges.extend(
                _optional_skill_edges(
                    team_id=team_id,
                    subject_kind=subject_kind,
                    subject_ref=subject_ref,
                    agent_id=agent_id,
                    subject_fingerprint=subject_fingerprint,
                    policy=policy,
                )
            )

    status: ProjectionStatus = "partial" if reasons else "complete"
    projection = ResourceDependencyProjection(
        team_id=team_id,
        subject_kind=subject_kind,
        subject_ref=subject_ref,
        agent_id=agent_id,
        subject_fingerprint=subject_fingerprint,
        status=status,
        reason_code=(sorted(reasons)[0] if reasons else None),
    )
    return projection, _dedupe_edges(edges)


def _optional_skill_edges(
    *, team_id: str, subject_kind: SubjectKind, subject_ref: str, agent_id: str, subject_fingerprint: str, policy: AgentRuntimeExtensions
) -> tuple[ResourceDependencyEdge, ...]:
    if not policy.skill_read.enabled:
        return ()
    return tuple(
        ResourceDependencyEdge(
            team_id=team_id,
            subject_kind=subject_kind,
            subject_ref=subject_ref,
            agent_id=agent_id,
            resource_kind="skill",
            resource_ref=f"{item.source_kind}:{item.id}",
            resource_parent_ref=None,
            resource_revision=item.version,
            dependency_role="optional",
            evidence_level="exact" if item.version else "stable_only",
            subject_fingerprint=subject_fingerprint,
        )
        for item in policy.skill_read.resource_allowlist
    )


async def replace_subject_projection_conn(
    db: aiosqlite.Connection,
    *,
    projection: ResourceDependencyProjection,
    edges: Sequence[ResourceDependencyEdge],
    projected_at: str | None = None,
) -> None:
    """Replace a mutable subject or idempotently fill an immutable subject."""
    timestamp = projected_at or datetime.now(UTC).isoformat()
    _validate_edges(projection, edges)
    if projection.subject_kind == "agent_working_copy":
        await db.execute(
            """
            DELETE FROM resource_dependency_edge
            WHERE team_id=? AND subject_kind=? AND subject_ref=?
            """,
            (projection.team_id, projection.subject_kind, projection.subject_ref),
        )
        await db.execute(
            """
            DELETE FROM resource_dependency_subject_projection
            WHERE team_id=? AND subject_kind=? AND subject_ref=?
            """,
            (projection.team_id, projection.subject_kind, projection.subject_ref),
        )
    else:
        existing = await _projection_row(db, projection)
        if existing is not None:
            expected = (
                projection.agent_id,
                projection.subject_fingerprint,
                projection.compiler_version,
            )
            actual = (
                str(existing["agent_id"]),
                str(existing["subject_fingerprint"]),
                str(existing["compiler_version"]),
            )
            if actual != expected:
                raise ResourceDependencyProjectionError("immutable_resource_dependency_projection_conflict")
    await db.execute(
        """
        INSERT OR IGNORE INTO resource_dependency_subject_projection(
          team_id,subject_kind,subject_ref,agent_id,subject_fingerprint,
          status,reason_code,compiler_version,projected_at
        ) VALUES (?,?,?,?,?,?,?,?,?)
        """,
        (
            projection.team_id,
            projection.subject_kind,
            projection.subject_ref,
            projection.agent_id,
            projection.subject_fingerprint,
            projection.status,
            projection.reason_code,
            projection.compiler_version,
            timestamp,
        ),
    )
    for edge in edges:
        await db.execute(
            """
            INSERT OR IGNORE INTO resource_dependency_edge(
              edge_key,team_id,subject_kind,subject_ref,agent_id,resource_kind,
              resource_ref,resource_parent_ref,resource_revision,dependency_role,
              evidence_level,subject_fingerprint,created_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                edge.edge_key,
                edge.team_id,
                edge.subject_kind,
                edge.subject_ref,
                edge.agent_id,
                edge.resource_kind,
                edge.resource_ref,
                edge.resource_parent_ref,
                edge.resource_revision,
                edge.dependency_role,
                edge.evidence_level,
                edge.subject_fingerprint,
                timestamp,
            ),
        )
        await _require_edge_matches(db, edge)
    if projection.subject_kind != "agent_working_copy":
        await db.execute(
            """
            UPDATE resource_dependency_subject_projection
            SET status=?,reason_code=?
            WHERE team_id=? AND subject_kind=? AND subject_ref=?
              AND status='partial'
            """,
            (
                projection.status,
                projection.reason_code,
                projection.team_id,
                projection.subject_kind,
                projection.subject_ref,
            ),
        )


async def refresh_working_copy_projection_conn(
    db: aiosqlite.Connection,
    *,
    team_id: str,
    working_copy_id: str,
) -> None:
    """Re-project a working copy from its current row, inside the caller's write transaction.

    Call it after the row is written or deleted. A deleted working copy leaves no projection; an
    existing one gets the stable identities of its current definition, so the team's usage stays
    complete between start-up repairs (docs/sprints/tools-page-2026-11-27/tech-design.md, slice B).
    """
    await db.execute(
        """
        DELETE FROM resource_dependency_edge
        WHERE team_id=? AND subject_kind='agent_working_copy' AND subject_ref=?
        """,
        (team_id, working_copy_id),
    )
    await db.execute(
        """
        DELETE FROM resource_dependency_subject_projection
        WHERE team_id=? AND subject_kind='agent_working_copy' AND subject_ref=?
        """,
        (team_id, working_copy_id),
    )
    async with db.execute(
        "SELECT subagent_id,definition_json,listing_json FROM team_subagent_working_copy WHERE team_id=? AND id=?",
        (team_id, working_copy_id),
    ) as cursor:
        row = await cursor.fetchone()
    if row is None:
        return
    agent_id, definition_json, listing_json = (row[0], row[1], row[2])
    # Parsed specs are cached per registry state; warm_team_tool_source_maps parses them before the writer lock.
    source_maps = await _team_tool_source_maps(db, team_ids={team_id})
    projection, edges = await _working_copy_projection(
        db,
        team_id=team_id,
        working_copy_id=working_copy_id,
        agent_id=str(agent_id),
        definition_json=definition_json,
        listing_json=listing_json,
        team_tool_source_ids=source_maps.get(team_id),
    )
    await replace_subject_projection_conn(db, projection=projection, edges=edges)


async def warm_team_tool_source_maps(db_path: str, team_id: str) -> None:
    """Parse a team's Tool source registry before a write transaction (best effort).

    The working-copy refresh runs inside the caller's ``BEGIN IMMEDIATE``; with the parsed map cached for
    the current registry state, it only reads one row per source there instead of parsing every spec.
    """
    try:
        async with open_shared_ctx(str(domain_database_path(db_path, "core"))) as db:
            await _team_tool_source_maps(db, team_ids={team_id})
    except Exception:  # noqa: BLE001 -- warming is an optimization; the refresh parses on a miss.
        logger.warning("resource_dependency.warm_source_maps_failed team=%s", team_id, exc_info=True)


async def team_tool_source_map(db_path: str, team_id: str) -> dict[str, str]:
    """Stable operation ref → source id for one team, from the registry (cached per registry state)."""
    async with open_pooled_read_ctx(str(domain_database_path(db_path, "core"))) as db:
        return dict((await _team_tool_source_maps(db, team_ids={team_id})).get(team_id, {}))


async def _working_copy_projection(
    db: aiosqlite.Connection,
    *,
    team_id: str,
    working_copy_id: str,
    agent_id: str,
    definition_json: object,
    listing_json: object,
    team_tool_source_ids: Mapping[str, str] | None,
) -> tuple[ResourceDependencyProjection, tuple[ResourceDependencyEdge, ...]]:
    """Project a draft with the current Tool revisions and the Tools and Skills its Plugins bring."""
    fingerprint = _row_subject_fingerprint({"stored_fingerprint": None, "definition_json": definition_json, "listing_json": listing_json})
    try:
        definition = _decode_definition(definition_json)
    except ResourceDependencyProjectionError:
        return _unreadable_projection(team_id, "agent_working_copy", working_copy_id, agent_id, fingerprint), ()
    expanded, plugin_reasons = await _with_selected_plugins(db, team_id=team_id, definition=definition)
    projection, edges = stable_edges_from_definition(
        team_id=team_id,
        subject_kind="agent_working_copy",
        subject_ref=working_copy_id,
        agent_id=agent_id,
        subject_fingerprint=fingerprint,
        definition=expanded,
        team_tool_source_ids=team_tool_source_ids,
    )
    if plugin_reasons:
        projection = _with_reasons(projection, plugin_reasons)
    return projection, edges


async def _with_selected_plugins(
    db: aiosqlite.Connection,
    *,
    team_id: str,
    definition: Mapping[str, Any],
) -> tuple[Mapping[str, Any], set[str]]:
    """A draft names Plugins, not the Tools they bring. Expand them as a run does, so a Tool source used only
    through a Plugin still lists the draft (the safety check's exact projection records the same Tools)."""
    from bowhead_core.system_plugins import expand_builtin_plugins
    from bowhead_core.team_plugin_store import expand_plugins_conn

    expanded: Mapping[str, Any] = definition
    reasons: set[str] = set()
    if definition.get("capability_ids"):
        try:
            # A disabled Plugin is still selected: its Tools stay usage locations until the draft drops it.
            expanded = await expand_plugins_conn(db, team_id=team_id, definition=expanded, ignore_deleted=True, allow_inactive=True)
        except (KeyError, TypeError, ValueError):
            reasons.add("plugin_dependency_unrecoverable")
    if definition.get("builtin_plugin_ids"):
        try:
            expanded = expand_builtin_plugins(expanded, strict=False)
        except (KeyError, TypeError, ValueError):
            reasons.add("plugin_dependency_unrecoverable")
    return expanded, reasons


def _with_reasons(projection: ResourceDependencyProjection, reasons: set[str]) -> ResourceDependencyProjection:
    combined = set(reasons) | ({projection.reason_code} if projection.reason_code else set())
    return dataclasses.replace(projection, status="partial", reason_code=sorted(combined)[0])


def _unreadable_projection(
    team_id: str,
    subject_kind: SubjectKind,
    subject_ref: str,
    agent_id: str,
    subject_fingerprint: str,
) -> ResourceDependencyProjection:
    """An unreadable definition is recorded once as partial, so usage says "may be incomplete" honestly."""
    return ResourceDependencyProjection(
        team_id=team_id,
        subject_kind=subject_kind,
        subject_ref=subject_ref,
        agent_id=agent_id,
        subject_fingerprint=subject_fingerprint,
        status="partial",
        reason_code="resource_definition_malformed",
    )


class ResourceDependencyBackfillService:
    """Paged preview/stage/verify service; never runs inside a migration."""

    def __init__(self, db_path: str) -> None:
        self.db_path = str(domain_database_path(db_path, "core"))

    async def run_page(
        self,
        *,
        cursor: str | None = None,
        limit: int = 100,
        apply: bool = False,
    ) -> ResourceDependencyBackfillResult:
        if limit < 1 or limit > 500:
            raise ValueError("backfill limit must be between 1 and 500")
        decoded_cursor = _decode_cursor(cursor)
        planned: list[tuple[ResourceDependencyProjection, tuple[ResourceDependencyEdge, ...]]] = []
        relabels: list[ResourceDependencyProjection] = []
        projected = complete = partial = failed = 0
        async with open_shared_ctx(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            # Everything is read and computed before the writer lock; the lock only covers the writes.
            rows = await _subject_page(db, cursor=decoded_cursor, limit=limit + 1)
            page = rows[:limit]
            source_maps = await _team_tool_source_maps(
                db,
                team_ids={str(row["team_id"]) for row in page},
            )
            for row in page:
                need = _needs_projection(row)
                if need is None:
                    continue
                projection, edges = await _project_subject_row(db, row, source_maps)
                db.row_factory = aiosqlite.Row
                if projection.status == "complete":
                    complete += 1
                else:
                    partial += 1
                if need == "relabel":
                    relabels.append(projection)
                else:
                    planned.append((projection, edges))
            if apply and (planned or relabels):
                await db.execute("BEGIN IMMEDIATE")
                try:
                    for projection in relabels:
                        # Same definition and edges; only the status no longer counts the unknown Tool revision.
                        relabelled = await db.execute(
                            """
                            UPDATE resource_dependency_subject_projection SET status=?,reason_code=?
                            WHERE team_id=? AND subject_kind=? AND subject_ref=? AND subject_fingerprint=?
                              AND reason_code='tool_revision_unrecoverable'
                            """,
                            (
                                projection.status,
                                projection.reason_code,
                                projection.team_id,
                                projection.subject_kind,
                                projection.subject_ref,
                                projection.subject_fingerprint,
                            ),
                        )
                        projected += relabelled.rowcount
                    for projection, edges in planned:
                        if projection.subject_kind == "agent_working_copy" and not await _working_copy_unchanged(db, projection):
                            continue  # saved meanwhile; that save already re-projected it
                        await db.execute("SAVEPOINT backfill_subject")
                        try:
                            await replace_subject_projection_conn(db, projection=projection, edges=edges)
                        except (ResourceDependencyProjectionError, aiosqlite.IntegrityError):
                            # One conflicting subject must not stop every later subject on every start.
                            await db.execute("ROLLBACK TO backfill_subject")
                            failed += 1
                            logger.warning(
                                "resource_dependency.backfill_subject_failed kind=%s ref=%s",
                                projection.subject_kind,
                                projection.subject_ref,
                                exc_info=True,
                            )
                        else:
                            projected += 1
                        await db.execute("RELEASE backfill_subject")
                    await db.commit()
                except BaseException:
                    await db.rollback()
                    raise
        next_cursor = None
        if len(rows) > limit and page:
            last = page[-1]
            next_cursor = _encode_cursor(
                str(last["subject_kind"]),
                str(last["subject_ref"]),
            )
        return ResourceDependencyBackfillResult(
            scanned_count=len(page),
            projected_count=projected,
            complete_count=complete,
            partial_count=partial,
            next_cursor=next_cursor,
            failed_count=failed,
        )

    async def verify(self) -> dict[str, int]:
        async with open_shared_ctx(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            rows = await _subject_page(db, cursor=None, limit=1_000_000)
            async with db.execute(
                """
                SELECT status,COUNT(*) AS count
                FROM resource_dependency_subject_projection
                GROUP BY status
                """
            ) as result_cursor:
                status_rows = await result_cursor.fetchall()
        missing_or_stale = sum(
            row["projected_fingerprint"] is None or str(row["projected_fingerprint"]) != _row_subject_fingerprint(row) for row in rows
        )
        counts = {"complete": 0, "partial": 0, "missing_or_stale": missing_or_stale}
        for row in status_rows:
            counts[str(row["status"])] = int(row["count"])
        return counts


async def _subject_page(
    db: aiosqlite.Connection,
    *,
    cursor: tuple[str, str] | None,
    limit: int,
) -> list[aiosqlite.Row]:
    cursor_kind, cursor_ref = cursor or ("", "")
    async with db.execute(
        """
        WITH subjects AS (
          SELECT team_id,'agent_working_copy' AS subject_kind,id AS subject_ref,
                 subagent_id AS agent_id,NULL AS stored_fingerprint,
                 definition_json,listing_json
          FROM team_subagent_working_copy
          UNION ALL
          SELECT team_id,'agent_revision',id,subagent_id,definition_hash,
                 definition_json,listing_json
          FROM team_subagent_revision
          UNION ALL
          SELECT team_id,'system_agent_revision',id,agent_id,definition_hash,
                 definition_json,NULL
          FROM system_agent_effective_revision
        )
        SELECT subjects.*,projection.subject_fingerprint AS projected_fingerprint,
               projection.reason_code AS projected_reason
        FROM subjects
        LEFT JOIN resource_dependency_subject_projection projection
          ON projection.team_id=subjects.team_id
         AND projection.subject_kind=subjects.subject_kind
         AND projection.subject_ref=subjects.subject_ref
        WHERE subjects.subject_kind>?
           OR (subjects.subject_kind=? AND subjects.subject_ref>?)
        ORDER BY subjects.subject_kind,subjects.subject_ref
        LIMIT ?
        """,
        (cursor_kind, cursor_kind, cursor_ref, limit),
    ) as result_cursor:
        return await result_cursor.fetchall()


_SOURCE_MAP_CACHE: dict[tuple[str, str], tuple[tuple[tuple[str, str, str], ...], dict[str, str]]] = {}
_SOURCE_MAP_CACHE_LIMIT = 256


async def _team_tool_source_maps(
    db: aiosqlite.Connection,
    *,
    team_ids: set[str],
) -> dict[str, dict[str, str]]:
    """Build stable operation ref → source id from the authoritative registry.

    Parsing every OpenAPI spec and MCP schema is the expensive part, and the working-copy refresh runs inside
    the caller's writer lock. The parsed map is cached per database and team for the registry's current state
    (each source's id, kind and ``updated_at``, which every spec or schema change bumps).
    """
    if not team_ids:
        return {}
    database = await _database_key(db)
    placeholders = ",".join("?" for _ in team_ids)
    async with db.execute(
        f"SELECT id,team_id,kind,updated_at FROM team_tool_source WHERE team_id IN ({placeholders})",  # noqa: S608 -- placeholders only.
        tuple(sorted(team_ids)),
    ) as cursor:
        stamps = await cursor.fetchall()
    states: dict[str, list[tuple[str, str, str]]] = {team_id: [] for team_id in team_ids}
    for stamp in stamps:
        states.setdefault(str(stamp[1]), []).append((str(stamp[0]), str(stamp[2]), str(stamp[3])))
    result: dict[str, dict[str, str]] = {}
    stale: set[str] = set()
    for team_id in team_ids:
        state = tuple(sorted(states.get(team_id, [])))
        cached = _SOURCE_MAP_CACHE.get((database, team_id))
        if cached is not None and cached[0] == state:
            result[team_id] = cached[1]
        else:
            stale.add(team_id)
    if stale:
        parsed = await _parse_team_tool_source_maps(db, team_ids=stale)
        for team_id in stale:
            result[team_id] = parsed[team_id]
            if len(_SOURCE_MAP_CACHE) >= _SOURCE_MAP_CACHE_LIMIT:
                _SOURCE_MAP_CACHE.pop(next(iter(_SOURCE_MAP_CACHE)))
            _SOURCE_MAP_CACHE[(database, team_id)] = (tuple(sorted(states.get(team_id, []))), parsed[team_id])
    return result


async def _database_key(db: aiosqlite.Connection) -> str:
    async with db.execute("PRAGMA database_list") as cursor:
        for row in await cursor.fetchall():
            if str(row[1]) == "main":
                return str(row[2])
    return ""


async def _parse_team_tool_source_maps(
    db: aiosqlite.Connection,
    *,
    team_ids: set[str],
) -> dict[str, dict[str, str]]:
    placeholders = ",".join("?" for _ in team_ids)
    async with db.execute(
        f"""
        SELECT id,team_id,kind,openapi_spec_json,tools_schema_json
        FROM team_tool_source
        WHERE team_id IN ({placeholders})
        """,  # noqa: S608 -- placeholders are generated from a set's cardinality only.
        tuple(sorted(team_ids)),
    ) as cursor:
        rows = await cursor.fetchall()
    result: dict[str, dict[str, str]] = {team_id: {} for team_id in team_ids}
    for row in rows:
        source_id = str(row[0])
        team_id = str(row[1])
        try:
            if row[2] == "openapi":
                spec = json.loads(str(row[3] or "{}"))
                entries = (openapi_entry(source_id, op) for op in parse_openapi_ops(spec))
            elif row[2] == "mcp":
                tools = json.loads(str(row[4] or "[]"))
                if not isinstance(tools, list):
                    continue
                entries = (mcp_entry(source_id, tool) for tool in tools if isinstance(tool, dict) and tool.get("name"))
            else:
                continue
            for entry in entries:
                result[team_id][entry.advertised_name] = source_id
        except (KeyError, TypeError, ValueError, json.JSONDecodeError):
            # Missing or stale metadata is an honest partial result, never a
            # reason to guess identity from a string prefix.
            continue
    return result


def _needs_projection(row: Mapping[str, Any]) -> Literal["project", "relabel"] | None:
    """Missing or stale subjects, drafts whose projection may no longer match what they use, and
    projections an earlier version marked partial only for an unknown Tool revision."""
    if row["projected_fingerprint"] is None or str(row["projected_fingerprint"]) != _row_subject_fingerprint(row):
        return "project"
    revision_only = row["projected_reason"] == "tool_revision_unrecoverable"
    if row["subject_kind"] != "agent_working_copy":
        # Revisions are immutable: their edges stay, only the status is recomputed.
        return "relabel" if revision_only else None
    if revision_only:
        return "project"
    # A Plugin's Tools can change without the draft changing; drafts that select Plugins are re-projected.
    try:
        definition = json.loads(str(row["definition_json"]))
    except (TypeError, ValueError):
        return None
    return "project" if isinstance(definition, dict) and bool(definition.get("capability_ids") or definition.get("builtin_plugin_ids")) else None


async def project_imported_agent_revision_conn(
    db: aiosqlite.Connection,
    *,
    team_id: str,
    agent_id: str,
    revision_id: str,
    definition_hash: str,
    definition: Mapping[str, Any],
    created_at: str,
) -> None:
    """Persist the known dependencies inside the legacy revision's import transaction."""
    source_maps = await _team_tool_source_maps(db, team_ids={team_id})
    projection, edges = stable_edges_from_definition(
        team_id=team_id,
        subject_kind="agent_revision",
        subject_ref=revision_id,
        agent_id=agent_id,
        subject_fingerprint=definition_hash,
        definition=definition,
        team_tool_source_ids=source_maps[team_id],
    )
    await replace_subject_projection_conn(db, projection=projection, edges=edges, projected_at=created_at)


async def _project_subject_row(
    db: aiosqlite.Connection,
    row: Mapping[str, Any],
    source_maps: Mapping[str, Mapping[str, str]],
) -> tuple[ResourceDependencyProjection, tuple[ResourceDependencyEdge, ...]]:
    team_id = str(row["team_id"])
    subject_kind: SubjectKind = row["subject_kind"]
    subject_ref = str(row["subject_ref"])
    agent_id = str(row["agent_id"])
    if subject_kind == "agent_working_copy":
        return await _working_copy_projection(
            db,
            team_id=team_id,
            working_copy_id=subject_ref,
            agent_id=agent_id,
            definition_json=row["definition_json"],
            listing_json=row["listing_json"],
            team_tool_source_ids=source_maps.get(team_id),
        )
    fingerprint = _row_subject_fingerprint(row)
    try:
        definition = _decode_definition(row["definition_json"])
    except ResourceDependencyProjectionError:
        return _unreadable_projection(team_id, subject_kind, subject_ref, agent_id, fingerprint), ()
    return stable_edges_from_definition(
        team_id=team_id,
        subject_kind=subject_kind,
        subject_ref=subject_ref,
        agent_id=agent_id,
        subject_fingerprint=fingerprint,
        definition=definition,
        team_tool_source_ids=source_maps.get(team_id),
    )


async def _working_copy_unchanged(db: aiosqlite.Connection, projection: ResourceDependencyProjection) -> bool:
    async with db.execute(
        "SELECT definition_json,listing_json FROM team_subagent_working_copy WHERE team_id=? AND id=?",
        (projection.team_id, projection.subject_ref),
    ) as cursor:
        current = await cursor.fetchone()
    if current is None:
        return False
    return (
        _row_subject_fingerprint({"stored_fingerprint": None, "definition_json": current[0], "listing_json": current[1]})
        == projection.subject_fingerprint
    )


def _row_subject_fingerprint(row: Mapping[str, Any]) -> str:
    stored = row["stored_fingerprint"]
    if stored is not None:
        return str(stored)
    try:
        return _hash_json(
            {
                "definition": json.loads(str(row["definition_json"])),
                "listing": json.loads(str(row["listing_json"])),
            }
        )
    except (TypeError, ValueError):
        # Keep the unreadable draft's identity stable across repair runs.
        raw = f"{row['definition_json']}\x00{row['listing_json']}"
        return f"sha256:{hashlib.sha256(raw.encode()).hexdigest()}"


async def _projection_row(
    db: aiosqlite.Connection,
    projection: ResourceDependencyProjection,
) -> aiosqlite.Row | None:
    db.row_factory = aiosqlite.Row
    async with db.execute(
        """
        SELECT * FROM resource_dependency_subject_projection
        WHERE team_id=? AND subject_kind=? AND subject_ref=?
        """,
        (projection.team_id, projection.subject_kind, projection.subject_ref),
    ) as cursor:
        return await cursor.fetchone()


async def _require_edge_matches(
    db: aiosqlite.Connection,
    edge: ResourceDependencyEdge,
) -> None:
    db.row_factory = aiosqlite.Row
    async with db.execute(
        "SELECT * FROM resource_dependency_edge WHERE edge_key=?",
        (edge.edge_key,),
    ) as cursor:
        row = await cursor.fetchone()
    if row is None:
        raise ResourceDependencyProjectionError("resource_dependency_edge_missing")
    expected = (
        edge.team_id,
        edge.subject_kind,
        edge.subject_ref,
        edge.agent_id,
        edge.resource_kind,
        edge.resource_ref,
        edge.resource_parent_ref,
        edge.resource_revision,
        edge.dependency_role,
        edge.evidence_level,
        edge.subject_fingerprint,
    )
    actual = tuple(
        row[key]
        for key in (
            "team_id",
            "subject_kind",
            "subject_ref",
            "agent_id",
            "resource_kind",
            "resource_ref",
            "resource_parent_ref",
            "resource_revision",
            "dependency_role",
            "evidence_level",
            "subject_fingerprint",
        )
    )
    if actual != expected:
        raise ResourceDependencyProjectionError("resource_dependency_edge_conflict")


def _validate_edges(
    projection: ResourceDependencyProjection,
    edges: Sequence[ResourceDependencyEdge],
) -> None:
    expected = (
        projection.team_id,
        projection.subject_kind,
        projection.subject_ref,
        projection.agent_id,
        projection.subject_fingerprint,
    )
    keys: set[str] = set()
    for edge in edges:
        actual = (
            edge.team_id,
            edge.subject_kind,
            edge.subject_ref,
            edge.agent_id,
            edge.subject_fingerprint,
        )
        if actual != expected:
            raise ValueError("resource dependency edge does not match projection")
        if edge.edge_key in keys:
            raise ValueError("duplicate resource dependency edge")
        keys.add(edge.edge_key)


def _dedupe_edges(
    edges: Sequence[ResourceDependencyEdge],
) -> tuple[ResourceDependencyEdge, ...]:
    by_key = {edge.edge_key: edge for edge in edges}
    return tuple(by_key[key] for key in sorted(by_key))


def _recover_skill_grant(value: object) -> tuple[str, str] | None:
    if not isinstance(value, dict):
        return None
    skill_ref = value.get("skill_ref")
    if not isinstance(skill_ref, dict):
        return None
    kind = skill_ref.get("kind")
    skill_id = skill_ref.get("id")
    revision = value.get("revision")
    if (
        kind not in {"builtin", "team", "user"}
        or not isinstance(skill_id, str)
        or not skill_id
        or not isinstance(revision, str)
        or not revision.startswith("sha256:")
    ):
        return None
    return f"{kind}:{skill_id}", revision


def _with_legacy_selection_fields(definition: Mapping[str, Any]) -> Mapping[str, Any]:
    """Read ``tool_refs_json``/``skills_json`` (JSON text or list) when ``tool_refs``/``skills`` are absent."""
    patched: dict[str, Any] | None = None
    for key, legacy_key in (("tool_refs", "tool_refs_json"), ("skills", "skills_json")):
        if key in definition or legacy_key not in definition:
            continue
        value = definition[legacy_key]
        if isinstance(value, str):
            try:
                value = json.loads(value)
            except (TypeError, ValueError, json.JSONDecodeError):
                value = object()  # an unreadable shape is reported as unrecoverable below
        patched = patched if patched is not None else dict(definition)
        patched[key] = value
    return patched if patched is not None else definition


def _string_list(value: object) -> tuple[str, ...] | None:
    if value is None:
        return ()
    if not isinstance(value, list) or not all(isinstance(item, str) and item for item in value):
        return None
    return tuple(sorted(set(value)))


def _decode_definition(value: object) -> dict[str, Any]:
    try:
        decoded = json.loads(str(value))
    except (TypeError, ValueError, json.JSONDecodeError) as exc:
        raise ResourceDependencyProjectionError("resource_definition_malformed") from exc
    if not isinstance(decoded, dict):
        raise ResourceDependencyProjectionError("resource_definition_malformed")
    return decoded


def _hash_json(value: object) -> str:
    payload = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return f"sha256:{hashlib.sha256(payload.encode()).hexdigest()}"


def _encode_cursor(kind: str, ref: str) -> str:
    return json.dumps([kind, ref], separators=(",", ":"))


def _decode_cursor(value: str | None) -> tuple[str, str] | None:
    if value is None:
        return None
    try:
        decoded = json.loads(value)
    except json.JSONDecodeError as exc:
        raise ValueError("invalid backfill cursor") from exc
    if not isinstance(decoded, list) or len(decoded) != 2 or not all(isinstance(item, str) for item in decoded):
        raise ValueError("invalid backfill cursor")
    return decoded[0], decoded[1]


__all__ = [
    "RESOURCE_DEPENDENCY_PROJECTION_VERSION",
    "ResourceDependencyBackfillResult",
    "ResourceDependencyBackfillService",
    "ResourceDependencyEdge",
    "ResourceDependencyProjection",
    "ResourceDependencyProjectionError",
    "edges_from_compilation",
    "project_imported_agent_revision_conn",
    "refresh_working_copy_projection_conn",
    "replace_subject_projection_conn",
    "stable_edges_from_definition",
]
