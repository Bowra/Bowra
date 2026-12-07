"""Execute published Agent Skill grants from an exact, call-local package copy.

This preserves existing operation and source-use gates. It does not migrate
legacy `use` grants, open script flags, or restore a reference/approval lease.
"""

from __future__ import annotations

import copy
import json
import logging
import shutil
import tempfile
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from functools import partial
from pathlib import Path
from typing import Any

import anyio
from bowhead_skill.loader import SkillSpec, load_skill
from bowhead_skill.runtime_scope import (
    SkillUnavailableError,
    assigned_skill_operation_denial,
    reference_skill_active,
    skill_operation_denial,
    skill_operation_for_tool,
    skill_script_runtime_denial,
    skill_unavailable,
)

from bowhead_core._db import open_shared_ctx
from bowhead_core.access_control import authoritative_access_store
from bowhead_core.agent_dependency_compiler import ExactSkillGrant, _revision_token, parse_exact_skill_grants, skill_bundle_revision
from bowhead_core.chat_reference_scope import ReferenceRequestScope, read_reference_access_context_in_connection
from bowhead_core.chat_references import SkillResourceRef, _bounded_json
from bowhead_core.skill_instance_store import SkillInstanceStore
from bowhead_core.skill_package_material import SkillPackageMaterialError
from bowhead_core.skill_read_resolution import (
    SOURCE_CHANGED,
    ResolvedSkillPackage,
    SkillReadResolutionError,
    SkillReadSourceProof,
    SkillReadSourceResolver,
    repeat_once_if_source_changed,
)
from bowhead_core.skill_reference_metadata import BuiltinSkillMetadata, BuiltinSkillMetadataIndex, _package_revision
from bowhead_core.user_store import UserStore
from bowhead_skill.catalog import SkillCatalog, builtin_catalog_dir

logger = logging.getLogger(__name__)


def _denied(name: str, tool_name: str, reason: str, cause: str | None = None) -> dict:
    """A denied call with the reason that is actually true; ``source_changed`` only for a real change.

    ``source_changed`` is the one retryable reason, so using it for a check the platform can't make
    sends the model into retries and makes a lasting fault look like a Skill update (every evaluation
    ``skill_read`` from 2026-09-14 to 2026-12-06).
    """
    return skill_unavailable(name, skill_operation_for_tool(tool_name), reason, cause=cause)  # type: ignore[arg-type]


def _check_unavailable(name: str, tool_name: str, check: str) -> dict:
    # The platform can't make one of the gate's checks for this call; the log names which one.
    logger.warning("assigned_skill.check_unavailable check=%s skill=%s tool=%s", check, name, tool_name)
    return _denied(name, tool_name, "check_unavailable")


def _resolution_denial(exc: SkillReadResolutionError, name: str, tool_name: str) -> dict:
    """Map a source-resolution failure to its specific reason.

    A failure without a specific reason is reported as ``source_changed``, the
    only Skill denial marked retryable.
    """
    return _denied(name, tool_name, exc.reason or "source_changed", exc.cause)


def _version_changed(name: str) -> dict:
    # Read by the model (tool result) and the step row. Agents follow the current
    # Skill version, so a mismatch means it was edited while this call loaded it.
    return {
        "ok": False,
        "error_kind": "assigned_skill_version_changed",
        "error": f"Skill '{name}' was edited while this call was loading it. Retry the call to use the new version.",
    }


async def _current_revision(grant: ExactSkillGrant, db_path: Path, scope: ReferenceRequestScope) -> str | None:
    """The revision a published Agent follows for an editable Skill.

    Team Skills follow the latest approved bundle and personal Skills their
    owner's current bundle, so editing a Skill no longer silently disables
    every Agent that uses it. This only selects the version: the resolver
    still checks status, approval, visibility and use, and capture verifies
    every byte against it. None keeps the published revision.
    """
    if grant.kind == "team":
        record = await UserStore(db_path).get_team_skill(scope.team_id, grant.id)
        return _revision_token(record.approved_sha256) if record is not None else None
    record = await SkillInstanceStore(db_path).get_by_id(user_id=scope.user_id, skill_id=grant.id)
    if record is None or not record.source_path:
        return None
    try:
        return await anyio.to_thread.run_sync(skill_bundle_revision, record.source_path)
    except (OSError, ValueError):
        return None


def _scope(ctx: Any) -> ReferenceRequestScope:
    return ReferenceRequestScope(team_id=ctx.team_id, user_id=ctx.user_id, workspace_id=ctx.workspace_id, session_id=ctx.session_id or None)


def _name(tool_name: str, arguments: dict) -> str:
    return "python_sandbox" if tool_name == "python_exec" else str(arguments.get("name") or "").strip()


# Call-local exact copies live under the data root because the sandbox runner
# stages Skill scripts only from `.data/{user,team,org,exact}_skills`; a copy in
# the system temporary folder could be read but never run. A copy is removed when
# its call ends; one left by a crashed process is removed after a day.
_EXACT_COPY_ROOT = Path(".data") / "exact_skills"
_EXACT_COPY_PREFIXES = ("bowhead-assigned-skill-", "bowhead-reference-skill-")
_STALE_EXACT_COPY_SECONDS = 24 * 3600


def _exact_copy_directory(prefix: str) -> tempfile.TemporaryDirectory:
    root = _EXACT_COPY_ROOT.resolve()
    root.mkdir(parents=True, exist_ok=True)
    cutoff = time.time() - _STALE_EXACT_COPY_SECONDS
    for entry in root.iterdir():
        try:
            if entry.name.startswith(_EXACT_COPY_PREFIXES) and not entry.is_symlink() and entry.is_dir() and entry.stat().st_mtime < cutoff:
                shutil.rmtree(entry, ignore_errors=True)
        except OSError:
            continue
    return tempfile.TemporaryDirectory(prefix=prefix, dir=root)


def _exact_copy_root(temporary: tempfile.TemporaryDirectory) -> Path:
    # The runner expects `.data/<root>/<folder>/<skill>`, as uploaded Skills are laid out.
    return Path(temporary.name) / "package"


def _load_copy(root: Path, files: dict[str, bytes]) -> SkillSpec:
    # Paths and the full package hash were checked by PreparedSkillPackage.files.
    for relative, content in files.items():
        target = root / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
    return load_skill(root)


@dataclass
class _Material:
    spec: SkillSpec = field(repr=False)
    source_kind: str
    sources: SkillReadSourceResolver = field(repr=False)
    proof: SkillReadSourceProof = field(repr=False)
    grants: tuple[ExactSkillGrant, ...] = field(repr=False)
    turn_id: str
    tool_name: str
    active: bool = True
    reference_authorizer: Callable[[str, dict, Any], Awaitable[None]] | None = field(default=None, repr=False)

    async def authorize_tool(self, tool_name: str, arguments: dict, ctx: Any) -> None:
        allowed_tools = {self.tool_name}
        if self.tool_name == "python_exec":
            allowed_tools.add("skill_invoke")  # The existing flat-to-nested adapter.
        if (
            not self.active
            or ctx.assigned_skill_material is not self
            or ctx.skill_runtime_grants != self.grants
            or _scope(ctx) != self.proof.scope
            or ctx.turn_id != self.turn_id
            or reference_skill_active(ctx) != (self.reference_authorizer is not None)
            or tool_name not in allowed_tools
            or _name(tool_name, arguments) != self.proof.name
        ):
            raise ValueError("assigned_skill_receiver_changed")
        if denial := skill_operation_denial(ctx, tool_name, arguments):
            raise SkillUnavailableError(denial)
        if self.reference_authorizer is None:
            try:
                await self.sources.revalidate(self.proof)
            except SkillReadResolutionError as exc:
                if str(exc) != SOURCE_CHANGED:
                    raise SkillUnavailableError(_resolution_denial(exc, self.proof.name, tool_name)) from None
                await self._check_again(tool_name)
            if getattr(ctx, "reference_helper_skill_scope", None) is not None:
                await ctx.ensure_reference_skill_context()
        else:
            # The reference authorizer rechecks the complete original baseline
            # and optional closure, including exact source identity/current use.
            # Its versioned epoch contract cannot pass a second legacy cache
            # equality check; ordinary assigned calls retain that strict fence.
            # This full-baseline check ends with the live worker fence. No
            # further database await may outlive that lease before dispatch.
            await self.reference_authorizer(tool_name, arguments, ctx)
        # Flags can change while current authority is read. Observe them after
        # the last await, at the actual dispatch boundary.
        if tool_name != "skill_read" and (
            denial := skill_script_runtime_denial(self.proof.name, uploaded=self.source_kind != "builtin", command=bool(arguments.get("command")))
        ):
            raise SkillUnavailableError(denial)

    async def _check_again(self, tool_name: str) -> None:
        """Check this exact source once more under the state that replaced the proof's.

        A proof records the Team policy epoch and the caller's access as they were
        read at capture. Any group or role edit in the Team moves the epoch, so
        every later comparison fails although this Skill and the caller's use of
        it may be unchanged: on 116 (2026-11-23) an Agent's python_sandbox call
        was refused in the second another session added and removed a group
        member. The full resolution runs again for the same resource and version:
        status, approval, visibility and use are read now, and the package must
        still match the captured revision, so the bytes that run are the ones
        checked. Only a passing check replaces the proof; a lasting change fails
        with its own reason.
        """
        try:
            package = await self.sources.prepare_runtime_package(self.proof.resource, scope=self.proof.scope)
        except SkillReadResolutionError as exc:
            raise SkillUnavailableError(_resolution_denial(exc, self.proof.name, tool_name)) from None
        except SkillPackageMaterialError:
            # The package no longer matches the captured revision (or can't be read): it changed.
            raise SkillUnavailableError(_denied(self.proof.name, tool_name, "source_changed")) from None
        current = package.proof
        if (current.name, current.resource, current.scope) != (self.proof.name, self.proof.resource, self.proof.scope):
            raise SkillUnavailableError(_denied(self.proof.name, tool_name, "source_changed"))
        self.proof = current


async def execute_assigned_skill(handler: Callable[..., Awaitable[Any]], arguments: dict, ctx: Any, *, catalog: SkillCatalog, tool_name: str) -> Any:
    """Capture before dispatch; clean up on success, rejection and cancellation.

    Invocations still use the original handler and sandbox transport. This copy
    is not installed into either catalog and cannot become another call's lease.
    """
    temporary = None
    material = None
    entered_handler = False
    name = ""
    try:
        # Detach client data and the receiver before the first asynchronous read.
        _bounded_json(arguments, max_depth=20, max_bytes=1024 * 1024)
        arguments = json.loads(json.dumps(arguments, ensure_ascii=False, allow_nan=False))
        ctx = copy.copy(ctx)
        grants = ctx.skill_runtime_grants
        name = _name(tool_name, arguments)
        if type(grants) is not tuple or any(type(grant) is not ExactSkillGrant for grant in grants):
            return _check_unavailable(name, tool_name, "grants_malformed")
        if parse_exact_skill_grants([grant.to_canonical_dict() for grant in grants]) != grants:
            return _check_unavailable(name, tool_name, "grants_not_canonical")
        if tool_name not in {"skill_read", "skill_invoke", "python_exec"} or reference_skill_active(ctx):
            return _check_unavailable(name, tool_name, "wrong_entry")
        if denial := skill_operation_denial(ctx, tool_name, arguments):
            return denial
        grant = next((item for item in grants if item.name == name), None)
        permission = "read" if tool_name == "skill_read" else "invoke"
        if grant is None or permission not in grant.permissions or grant.distribution != "reference":
            read_only = grant is not None and permission not in grant.permissions and "read" in grant.permissions
            return _denied(name, tool_name, "not_granted", "read_only" if read_only else None)
        scope = _scope(ctx)
        # An evaluation passes its no-audit view; the gate reads with the real store behind it.
        access_store = authoritative_access_store(ctx.access_control_store)
        if access_store is None:
            return _check_unavailable(name, tool_name, "no_access_store")
        db_path = Path(access_store.db_path)
        instance_path = getattr(getattr(ctx, "skill_instance_store", None), "db_path", db_path)
        if Path(instance_path).resolve() != db_path.resolve():
            return _check_unavailable(name, tool_name, "store_mismatch")

        async def access_factory():
            async with open_shared_ctx(db_path) as db:
                await db.execute("PRAGMA query_only=ON")
                await db.execute("BEGIN")
                try:
                    return await read_reference_access_context_in_connection(db, scope=scope, access_store=access_store)
                finally:
                    await db.rollback()

        root = builtin_catalog_dir()
        index = None
        revision = grant.revision
        if grant.kind == "builtin":
            installed = catalog.get(name)
            if installed is None or grant.id != "builtin:" + name:
                return _denied(name, tool_name, "not_visible")
            relative = installed.source_dir.resolve().relative_to(root.resolve()).as_posix()
            # Builtins ship with the application and no team can edit them, so an
            # Agent follows the installed revision. Pinning the publish-time hash
            # broke every revisioned Agent on any release that touched the
            # package, even a comment. Capture still verifies every byte against
            # this revision, so a mid-call file change is rejected.
            revision = await anyio.to_thread.run_sync(_package_revision, installed.source_dir)
            index = BuiltinSkillMetadataIndex((BuiltinSkillMetadata(name, name, "", revision, None, relative),), "assigned-locator.v1", False)
        else:
            revision = await _current_revision(grant, db_path, scope) or revision
        sources = SkillReadSourceResolver(
            db_path, access_factory=access_factory, builtin_index=lambda: index, builtin_root=root, honor_member_preference=False
        )
        resource = SkillResourceRef(kind="skill", source_kind=grant.kind, id=grant.id, version=revision)
        package = await repeat_once_if_source_changed(lambda: sources.prepare_runtime_package(resource, scope=scope))
        if package.proof.name != name:
            # The granted Skill now resolves under another name: the Agent's configuration no longer names it.
            return _denied(name, tool_name, "not_visible")
        files = package.material.files()
        temporary = await anyio.to_thread.run_sync(_exact_copy_directory, "bowhead-assigned-skill-")
        spec = await anyio.to_thread.run_sync(partial(_load_copy, _exact_copy_root(temporary), files))
        material = _Material(spec, grant.kind, sources, package.proof, grants, ctx.turn_id, tool_name)
        ctx.assigned_skill_material = material
        if denial := await assigned_skill_operation_denial(ctx, tool_name, arguments):
            return denial
        entered_handler = True
        result = await handler(arguments, ctx)
        if tool_name == "skill_read":
            if denial := await assigned_skill_operation_denial(ctx, tool_name, arguments):
                return denial
        return result
    except Exception as exc:
        if entered_handler:
            raise  # Preserve the original handler/unknown-outcome contract.
        if isinstance(exc, SkillReadResolutionError) and str(exc) == "reference_skill_version_changed":
            return _version_changed(name)
        if isinstance(exc, SkillReadResolutionError):
            return _resolution_denial(exc, name, tool_name)
        if isinstance(exc, SkillUnavailableError):
            return exc.result
        if isinstance(exc, SkillPackageMaterialError):
            return _denied(name, tool_name, "source_changed")
        # Unexpected: keep the generic "changed or couldn't be loaded" sentence, and log the cause.
        logger.warning("assigned_skill.unexpected_denial skill=%s tool=%s error=%s", name, tool_name, type(exc).__name__, exc_info=True)
        return _denied(name, tool_name, "source_changed")
    finally:
        if material is not None:
            material.active = False
        if temporary is not None:
            with anyio.CancelScope(shield=True):
                await anyio.to_thread.run_sync(temporary.cleanup)


async def dispatch_retained_reference_skill(
    handler: Callable[..., Awaitable[Any]],
    arguments: dict,
    ctx: Any,
    *,
    sources: SkillReadSourceResolver,
    package: ResolvedSkillPackage,
    grants: tuple[ExactSkillGrant, ...],
    tool_name: str,
    authorizer: Callable[[str, dict, Any], Awaitable[None]],
) -> Any:
    """Use an already retained package under a live reference worker's authority.

    The caller resolves the original composition; no current filesystem source
    is opened and no source/operation permission is added here.
    """
    temporary = None
    material = None
    entered_handler = False
    try:
        _bounded_json(arguments, max_depth=20, max_bytes=1024 * 1024)
        arguments = json.loads(json.dumps(arguments, ensure_ascii=False, allow_nan=False))
        ctx = copy.copy(ctx)
        if not reference_skill_active(ctx) or ctx.skill_runtime_grants != grants:
            raise ValueError("reference_skill_receiver_changed")
        files = package.material.files()
        temporary = await anyio.to_thread.run_sync(_exact_copy_directory, "bowhead-reference-skill-")
        spec = await anyio.to_thread.run_sync(partial(_load_copy, _exact_copy_root(temporary), files))
        material = _Material(
            spec, package.proof.resource.source_kind, sources, package.proof, grants, ctx.turn_id, tool_name, reference_authorizer=authorizer
        )
        ctx.assigned_skill_material = material
        await material.authorize_tool(tool_name, arguments, ctx)
        entered_handler = True
        return await handler(arguments, ctx)
    except Exception:
        if entered_handler:
            raise
        return {"ok": False, "error_kind": "reference_skill_unavailable", "error": "The exact Skill invocation context is unavailable."}
    finally:
        if material is not None:
            material.active = False
        if temporary is not None:
            with anyio.CancelScope(shield=True):
                await anyio.to_thread.run_sync(temporary.cleanup)
