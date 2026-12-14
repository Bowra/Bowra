"""Skill tool handlers — **不依赖** bowhead_core / bowhead_router.

三个 handler 返回 (async callable, schema_dict)。由 bowhead_core 侧的
skill_bridge.register_skill_tools() 把它们包成 ToolSpec 注册到 ToolRegistry。

这样避免 skill→core→skill 循环依赖。
"""

from __future__ import annotations

import copy
import logging
import os
from collections.abc import Sequence
from dataclasses import dataclass, replace
from pathlib import Path
from typing import TYPE_CHECKING, Any

from bowhead_skill.bundle_files import (
    BUNDLE_FILE_KINDS,
    BundleFileError,
    is_python_cache_path,
    list_bundle_files,
    list_package_files,
    package_file_listing,
    package_miss,
    package_read_result,
    read_package_file,
    resolve_package_path,
)
from bowhead_skill.effective import (
    description_for,
    list_effective_skills,
    user_import_pending,
)
from bowhead_skill.effective import (
    path_under as _path_under,
)
from bowhead_skill.effective import (
    user_enabled as _effective_user_enabled,
)
from bowhead_skill.execution_policy import sandbox_default_timeout_s, sandbox_max_timeout_s, sandbox_output_max_bytes
from bowhead_skill.export_naming import export_filename, report_title_from_sections
from bowhead_skill.index import substitute_args
from bowhead_skill.loader import SkillSpec, decode_skill_markdown
from bowhead_skill.sandbox_call_shape import (
    FLAT_SANDBOX_TOOL,
    INPUT_REFERENCE_RULE,
    sandbox_call_skeleton,
)
from bowhead_skill.sandbox_deliverables import DeliverableEntryError, deliverable_saved_name, parse_deliverable_entries
from bowhead_skill.script_langs import (
    argv0_allowlist,
    entry_extensions,
    invoke_command_enabled,
    multiruntime_enabled,
    sandbox_environment_facts,
    script_execution_mode,
)
from bowhead_skill.skill_resolver import resolve_skill

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable, Collection

    from bowhead_skill.catalog import SkillCatalog
    from bowhead_skill.runtime import SkillRuntime

logger = logging.getLogger(__name__)


# Process streams of Skill scripts are not saved elsewhere. Keep a short beginning and a
# longer end (errors usually end a stream) and state exactly what was omitted.
_STREAM_LIMIT_CHARS = 2000
_STREAM_HEAD_CHARS = 500


def _bounded_stream(text: str) -> str:
    if len(text) <= _STREAM_LIMIT_CHARS:
        return text
    tail = _STREAM_LIMIT_CHARS - _STREAM_HEAD_CHARS
    omitted = text[_STREAM_HEAD_CHARS : len(text) - tail]
    total_lines = text.count("\n") + (0 if text.endswith("\n") else 1)
    marker = (
        f"[... {len(omitted)} of {len(text)} characters ({omitted.count(chr(10))} of {total_lines} lines) omitted; "
        f"showing the first {_STREAM_HEAD_CHARS} and last {tail} characters. The complete stream was not saved; "
        "print less or write large output to a file.]"
    )
    return f"{text[:_STREAM_HEAD_CHARS]}\n{marker}\n{text[-tail:]}"


# ─────────────────────────────────────────────────────────
# Sprint π §K (Layer 1 + Layer 2 metric drain)
# ─────────────────────────────────────────────────────────


def _k_flag_on() -> bool:
    # compute-agent-optimize batch 1 (2026-08-19): default ON. Previously defaulted to "0", and deployment never configured this key,
    # so production INPUTS never included columns/dtypes/sample; models recalled column names from memory (31 KeyErrors on 116 in 30 days =
    # the second-largest sandbox failure category). Previews are capped at 5 rows/20 columns/2KB with PII masking; BOWHEAD_PI_K_ENABLED=0 still disables them.
    return os.environ.get("BOWHEAD_PI_K_ENABLED", "1") == "1"


def _k_workspace_in_allowlist(workspace_id: str | None) -> bool:
    """Empty allowlist → all workspaces. Otherwise membership check."""
    raw = os.environ.get("BOWHEAD_PI_K_ALLOWLIST_WORKSPACES", "").strip()
    if not raw:
        return True
    members = {w.strip() for w in raw.split(",") if w.strip()}
    if not members:
        return True
    return (workspace_id or "") in members


def _k_should_enable(ctx: Any) -> bool:
    """π §K.0 entry gate. Default ON since compute-agent-optimize 批1 (was OFF for 0.11.0 ship)."""
    if not _k_flag_on():
        return False
    ws = getattr(ctx, "workspace_id", None)
    return _k_workspace_in_allowlist(ws)


def _list_references(spec: SkillSpec, *, builtin: bool = False) -> list[str]:
    return [name for name, _size in list_bundle_files(spec.source_dir, "references") if not builtin or not is_python_cache_path(name)]


def _read_package_file(spec: SkillSpec, requested: str, *, prefer_references: bool, builtin: bool = False) -> dict[str, Any]:
    """Read one file of the package by the path the model passed (tech-design §1–§3).

    `ref` keeps its legacy reading under references/ first; `file` starts at the
    Skill root. Either finds a link exactly as SKILL.md writes it.
    """
    files = list_package_files(spec.source_dir, builtin=builtin)
    try:
        path = resolve_package_path(requested, [name for name, _size in files], prefer_references=prefer_references)
        if path is None:
            return package_miss(spec.name, requested, files)
        data, size = read_package_file(spec.source_dir, path)
    except BundleFileError as exc:
        # Only a classified path outcome becomes a miss; a storage error stays an error.
        return package_miss(spec.name, requested, files, reason=exc.code)
    return package_read_result(spec.name, path, data, size=size, ref_requested=prefer_references)


# follow-up② grounding (design D4): return the skill's invocation contract file to the model as **read-only documentation**
# so it constructs command correctly. ⚠ This is not parsed execution (≠ option a); the platform does not use it to invoke scripts, nor is it injection mitigation:
# content has the same trust level as the SKILL.md body (uploaded by a partially trusted author), with the sandbox as the blast radius. Its advantage over option (a)
# is avoiding the attack surface of platform-side template parsing and execution.
_MAX_HINT_BYTES = 16 * 1024
_INVOCATION_HINT_FILES = ("integration/bowhead-tool-contract.json", "agents/openai.yaml")


def _read_invocation_hints(spec: SkillSpec) -> dict[str, str]:
    """读 skill 根的调用契约文件（若存在），带 resolve-under-source_dir + 非符号链 + size cap 守卫."""
    hints: dict[str, str] = {}
    root = spec.source_dir
    for rel in _INVOCATION_HINT_FILES:
        p = root / rel
        try:
            if p.is_symlink() or not p.is_file() or not _path_under(p, root):
                continue
            if p.stat().st_size > _MAX_HINT_BYTES:
                hints[rel] = f"(省略：文件 > {_MAX_HINT_BYTES} 字节)"
                continue
            hints[rel] = p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
    return hints


# _path_under/_user_skill_dir/_is_user_skill_instance/_load_user_skill_spec moved to effective.py with
# the unified view (skill-audit 2026-07); this module uses import aliases at the top.


@dataclass
class SkillToolDef:
    """Tool handler 包 —— bowhead_core 侧自行转 ToolSpec."""

    name: str
    description: str
    input_schema: dict[str, Any]
    handler: Callable[[dict[str, Any], Any], Awaitable[Any]]
    risk_level: str = "low"


_REVISES_LIMIT = 8
_EXTRA_ARGS_IGNORED = "Not passed: the script command line is fixed. Pass values in input instead."
_SCRIPT_IGNORED_WITH_COMMAND = (
    "Not used: a call with command runs that argv as given, so this entry name had no effect. "
    "Without command, script runs the entry with --input and --workdir."
)
_COMMAND_NOT_ENABLED = "Not used: command mode is not enabled here, so script ran with its fixed command line."
_VERSION_REFUSAL_HINTS = {
    "version_target_not_found": "The file to revise was not found among your files.",
    "version_target_out_of_scope": (
        "Only a deliverable produced earlier in this conversation can get a new version; save this output as a new file instead."
    ),
    "version_target_format_changed": "A new version must keep the original file type; save a different type as a new file.",
    "version_target_not_latest": "A newer version of this file exists; revise the latest version.",
}


async def _validated_revises(raw: Any, deliverable_outputs: list[str], ctx: Any) -> dict[str, Any]:
    """File versions (docs/sprints/file-versions-2026-11-10/tech-design.md W1): validate ``input.revises``.

    ``revises`` maps declared deliverable output filenames to the artifact each one revises.
    Every target is checked before the sandbox runs, so a refused version runs nothing; the
    gateway repeats the check when the output is stored. Returns ``{"revises": {...}}`` or an
    ``invalid_args`` refusal naming the reason and, when known, the latest version.
    """

    def refuse(error: str, **extra: Any) -> dict[str, Any]:
        return {"error_kind": "invalid_args", "error": error, **extra}

    if not isinstance(raw, dict):
        return refuse("python_sandbox input.revises must map declared deliverable output filenames to the artifact_id each one revises.")
    if len(raw) > _REVISES_LIMIT:
        return refuse(f"python_sandbox input.revises accepts at most {_REVISES_LIMIT} files.")
    pairs: dict[str, str] = {}
    for name, target in raw.items():
        filename = name.strip() if isinstance(name, str) else ""
        artifact_id = target.strip() if isinstance(target, str) else ""
        if filename not in deliverable_outputs:
            return refuse(f"python_sandbox input.revises key {filename!r} must be one of input.deliverable_outputs (purpose='deliverable').")
        if not artifact_id:
            return refuse(f"python_sandbox input.revises[{filename!r}] must be the artifact_id of the file it revises.")
        pairs[filename] = artifact_id
    if len(set(pairs.values())) != len(pairs):
        return refuse("python_sandbox input.revises cannot name the same file for two outputs.")
    store = getattr(ctx, "artifact_store", None)
    if store is None or not hasattr(store, "check_version_target") or not await store.versions_supported():
        logger.info("python_sandbox.revises_unavailable outputs=%d", len(pairs))
        return {"revises": {}}
    for filename, artifact_id in pairs.items():
        try:
            target = await store.check_version_target(
                artifact_id,
                user_id=getattr(ctx, "user_id", None),
                session_id=getattr(ctx, "session_id", None),
                workspace_id=getattr(ctx, "workspace_id", None) or None,
                mime=None,
            )
        except Exception as exc:  # noqa: BLE001 — the store's VersionTargetRefused carries reason/latest_id
            reason = getattr(exc, "reason", None)
            if reason not in _VERSION_REFUSAL_HINTS:
                logger.warning("python_sandbox.revises_check_failed target=%s", artifact_id, exc_info=True)
                return refuse("The file to revise could not be verified right now; retry the same call.", reason_code="version_target_unverified")
            latest = getattr(exc, "latest_id", None)
            hint = _VERSION_REFUSAL_HINTS[reason] + (f" Latest version: {latest}." if latest else "")
            if reason == "version_target_not_latest" and latest and await _written_by_this_turn(store, latest, ctx):
                # Regression check M3: the run's own earlier save is the latest version; say so, so the run
                # neither re-saves the same content as another version nor overwrites its own edit.
                hint = (
                    f"This run already saved a new version of this file as {latest}. To change that file further, "
                    f"set revises to {latest}. Do not save the same content again."
                )
            return refuse(
                f"input.revises[{filename!r}] = {artifact_id}: {hint}",
                reason_code=reason,
                **({"latest_id": latest} if latest else {}),
            )
        if Path(deliverable_saved_name(filename)).suffix.lower() != Path(str(getattr(target, "filename", "") or "")).suffix.lower():
            return refuse(
                f"input.revises[{filename!r}] = {artifact_id}: {_VERSION_REFUSAL_HINTS['version_target_format_changed']}",
                reason_code="version_target_format_changed",
            )
    return {"revises": pairs}


async def _same_name_revisions(ctx: Any, deliverable_outputs: list[str], revises: dict[str, str]) -> dict[str, str]:
    """In a "revise this file" dispatch, a deliverable with the target's file name is its next version (Regression check N10).

    Coding harnesses identify a file by its path, so a write to the same path is an edit of that file.
    A sandbox call has no path for a file delivered in an earlier Turn, so the file name
    within the dispatch's revision targets stands in for it. Each target maps to its newest live version
    at this moment (the run may already have saved one). Outputs the model mapped itself, other names,
    and targets it already used are left alone; ``_validated_revises`` checks the result like any other.
    """
    # An upload is never versioned; its revised copy is handled by `_upload_copies`.
    uploads = set(_revision_upload_copies(ctx))
    targets = [str(item) for item in getattr(ctx, "revision_target_files", ()) or () if isinstance(item, str) and item and item not in uploads]
    store = getattr(ctx, "artifact_store", None)
    if not targets or store is None or not hasattr(store, "latest_live_version_id"):
        return {}
    used = set(revises.values())
    found: dict[str, str] = {}
    for target_id in targets:
        try:
            target = await store.get(target_id)
            latest_id = await store.latest_live_version_id(target) if target is not None else None
            latest = await store.get(latest_id) if latest_id and latest_id != target_id else target
        except Exception:  # noqa: BLE001 — without the lookup the output is saved as a new file, as before
            logger.warning("python_sandbox.same_name_revision_lookup_failed target=%s", target_id, exc_info=True)
            continue
        if latest is None or latest.id in used:
            continue
        names = {str(getattr(target, "filename", "") or ""), str(getattr(latest, "filename", "") or "")}
        for name in deliverable_outputs:
            if deliverable_saved_name(name) in names and name not in revises and name not in found:
                found[name] = latest.id
                used.add(latest.id)
                break
    return found


def _revision_upload_copies(ctx: Any) -> dict[str, tuple[str, str]]:
    """This dispatch's uploads to revise: {upload id: (upload file name, revised copy name)}; set by core."""
    raw = getattr(ctx, "revision_upload_copies", None)
    copies: dict[str, tuple[str, str]] = {}
    for upload_id, pair in raw.items() if isinstance(raw, dict) else ():
        if isinstance(upload_id, str) and upload_id and isinstance(pair, (tuple, list)) and len(pair) == 2:
            upload_name, copy_name = str(pair[0] or ""), str(pair[1] or "")
            if upload_name and copy_name:
                copies[upload_id] = (upload_name, copy_name)
    return copies


def _upload_copies(ctx: Any, deliverable_outputs: list[str], revises: dict[str, str], helper_versions: dict[str, str]) -> dict[str, dict[str, str]]:
    """A revised copy of an upload is a new file named like the deck editor's copy that records the upload.

    pptx dogfood 2026-11-25: uploads are never versioned, so a helper that kept the upload's name saved a
    second file with the same name and no link to the upload, and the deck editor, opened on the upload,
    did not find it. In a dispatch revising this person's upload, a deliverable named like the upload (or
    like its copy) is that copy: it is saved as ``<copy name>`` with ``derived_from`` the upload. A later
    save of the same entry in this Turn is the copy's next version (``_same_helper_revisions``) and keeps
    the copy name. An entry the model mapped to another file with ``revises`` is left alone.
    Returns ``{entry: {"filename": copy name, "upload": upload id}}`` for the runner.
    """
    found: dict[str, dict[str, str]] = {}
    for upload_id, (upload_name, copy_name) in _revision_upload_copies(ctx).items():
        for entry in deliverable_outputs:
            if entry in found or (entry in revises and entry not in helper_versions):
                continue
            if deliverable_saved_name(entry) in {upload_name, copy_name}:
                found[entry] = {"filename": copy_name, "upload": upload_id}
                break
    return found


def _same_helper_revisions(ctx: Any, deliverable_outputs: list[str], revises: dict[str, str]) -> dict[str, str]:
    """A helper's rewrite of a deliverable it already saved in this Turn is that file's next version.

    docs/sprints/same-name-results-versions-2026-11-17/tech-design.md §3.2 (owner decision D1): the
    entry (a nested ``path`` or the top-level file name) identifies the file, and only this helper's
    own previous copy counts, so parallel helpers' files of one name stay separate. Entries the model
    or a revision target already mapped, and targets already used, are left alone. Core supplies the
    lookup (``same_helper_previous_copy``); without it nothing changes.
    """
    lookup = getattr(ctx, "same_helper_previous_copy", None)
    if not callable(lookup):
        return {}
    used = set(revises.values())
    found: dict[str, str] = {}
    for entry in deliverable_outputs:
        if entry in revises:
            continue
        try:
            target = lookup(entry)
        except Exception:  # noqa: BLE001 — without the lookup the output is saved as a new file, as before
            logger.warning("python_sandbox.same_helper_lookup_failed entry=%s", entry, exc_info=True)
            continue
        if isinstance(target, str) and target and target not in used:
            found[entry] = target
            used.add(target)
    return found


def _listed_new_files(raw: Any, deliverable_outputs: list[str]) -> set[str]:
    """The declared deliverable entries ``input.new_files`` names, by entry or saved file name; a lone string is one name."""
    names = [raw] if isinstance(raw, str) else raw if isinstance(raw, list) else []
    wanted = {name.strip() for name in names if isinstance(name, str) and name.strip()}
    return {entry for entry in deliverable_outputs if entry in wanted or deliverable_saved_name(entry) in wanted}


async def _unmapped_revision_outputs(
    ctx: Any, deliverable_outputs: list[str], revises: dict[str, str], copies: Collection[str], new_files: Collection[str]
) -> dict[str, Any] | None:
    """In a "revise this file" dispatch, refuse before running an output that would be saved as a separate file.

    116 (1.8.32): helpers saved a revision of 《…-v8.pptx》 as 《…-v9.pptx》 without ``revises`` in 2 of 4 deck
    Turns. A saved file cannot be linked to a version afterwards, so asking after the save would leave two files.
    An output of a target's file type that is not mapped to a version (``revises``, the same name, this helper's
    earlier copy), not an upload's copy and not listed in ``new_files`` is refused, and nothing runs. Targets that
    cannot be versioned, and targets that already have a version from this Turn, do not count. Without the store's
    lookups the call runs as before.
    """
    pending = [entry for entry in deliverable_outputs if entry not in revises and entry not in copies and entry not in new_files]
    uploads = set(_revision_upload_copies(ctx))
    targets = [str(item) for item in getattr(ctx, "revision_target_files", ()) or () if isinstance(item, str) and item and item not in uploads]
    store = getattr(ctx, "artifact_store", None)
    if (
        not pending
        or not targets
        or store is None
        or not all(hasattr(store, name) for name in ("get", "latest_live_version_id", "check_version_target"))
    ):
        return None
    used = set(revises.values())
    open_targets: list[Any] = []
    for target_id in targets:
        try:
            target = await store.get(target_id)
            latest_id = await store.latest_live_version_id(target) if target is not None else None
            latest = await store.get(latest_id) if latest_id and latest_id != target_id else target
            if latest is None or latest.id in used or await _written_by_this_turn(store, latest.id, ctx):
                continue
            await store.check_version_target(
                latest.id,
                user_id=getattr(ctx, "user_id", None),
                session_id=getattr(ctx, "session_id", None),
                workspace_id=getattr(ctx, "workspace_id", None) or None,
                mime=None,
            )
        except Exception as exc:  # noqa: BLE001 — a target that cannot be versioned or looked up does not count
            if getattr(exc, "reason", None) is None:  # a refused version target carries its reason; anything else is logged
                logger.warning("python_sandbox.unmapped_output_lookup_failed target=%s", target_id, exc_info=True)
            continue
        open_targets.append(latest)

    def file_type(name: Any) -> str:
        return Path(str(name or "")).suffix.lower()

    by_type: dict[str, list[Any]] = {}
    for target in open_targets:
        by_type.setdefault(file_type(getattr(target, "filename", "")), []).append(target)
    flagged = [entry for entry in pending if file_type(deliverable_saved_name(entry)) in by_type]
    if not flagged:
        return None
    named = {file_type(deliverable_saved_name(entry)) for entry in flagged}
    files = ", ".join(f"《{getattr(t, 'filename', '')}》 ({t.id})" for t in open_targets if file_type(getattr(t, "filename", "")) in named)
    outputs = ", ".join(f"《{deliverable_saved_name(entry)}》" for entry in flagged)
    first = deliverable_saved_name(flagged[0])
    example = by_type[file_type(first)][0]
    return {
        "error_kind": "invalid_args",
        "reason_code": "revision_output_not_mapped",
        "error": (
            f"Nothing ran. This run revises {files}; {outputs} would be saved as "
            + ("a separate file" if len(flagged) == 1 else "separate files")
            + ", not as that file's next version, and a saved file cannot become a version later. An output is that file's next version when it keeps "
            f'the file\'s name or `revises` maps it to the file, e.g. revises={{"{first}": "{example.id}"}}; '
            "every earlier version stays and nothing is overwritten. To save a separate file instead, list it in "
            "`new_files`. Retry the call with one of these."
        ),
    }


def _record_same_helper_copies(ctx: Any, deliverable_outputs: list[str], saved: list[dict[str, Any]]) -> None:
    """Remember this helper's newest saved copy of each declared deliverable entry for its later calls."""
    record = getattr(ctx, "record_same_helper_copy", None)
    if not callable(record):
        return
    declared = set(deliverable_outputs)
    for item in saved:
        entry = item.get("path") or item.get("name")
        artifact_id = item.get("artifact_id")
        if entry in declared and isinstance(artifact_id, str) and artifact_id and item.get("data_role") is None:
            try:
                record(entry, artifact_id)
            except Exception:  # noqa: BLE001 — a missed record only means the next copy is a new file
                logger.warning("python_sandbox.same_helper_record_failed entry=%s", entry, exc_info=True)


def _same_name_version_facts(
    versions: dict[str, str],
    saved: list[dict[str, Any]],
    helper_versions: dict[str, str] | None = None,
    saved_as_new_file: Collection[str] = (),
) -> dict[str, Any]:
    """State which saved outputs became the next version of a file (only outputs that were saved as versions)."""
    # A nested output is keyed by its declared entry (`path`); a top-level one by its file name.
    saved_by_name = {item.get("path") or item.get("name"): item.get("artifact_id") for item in saved if item.get("path") or item.get("name")}
    helper_versions = helper_versions or {}
    recorded = [
        {"filename": name, "artifact_id": saved_by_name[name], "previous_version": target}
        for name, target in {**versions, **helper_versions}.items()
        if name in saved_by_name and name not in saved_as_new_file
    ]
    if not recorded:
        return {}
    notes = []
    if any(item["filename"] in versions for item in recorded):
        notes.append(
            "Each listed output with the name of a file you were asked to revise was saved as that file's next version, not as a separate file."
        )
    if any(item["filename"] in helper_versions and item["filename"] not in versions for item in recorded):
        notes.append(
            "Each listed output you had already saved earlier in this run, under the same name and folder, was saved as that "
            "file's next version, not as a separate file. Refer to the newest artifact_id."
        )
    return {"recorded_as_new_version": recorded, "_version_note": " ".join(notes)}


_WORK_FILE_CAUSES = {
    "no_purpose": "this call declared no purpose",
    "listed_other_files": "this call listed other files in deliverable_outputs",
}


def _process_file_removal_fact() -> str:
    """The cleanup fact the note adds while process-file cleanup is on (process files design §4.3)."""
    from bowhead_core.process_files import cleanup_enabled

    if not cleanup_enabled():
        return ""
    return " After the Turn ends, older copies and drafts the answer does not show are removed 24 hours later unless something still uses them."


def _undeclared_result_file_note(raw: Any) -> dict[str, str]:
    """State what saving a document without a declaration means: it counts as a result file.

    A call without ``purpose='deliverable'`` saves documents (HTML, PDF, Office files) as result files by their
    extension. 116 an observed conversation (2026-12-07): a helper rewrote one page in place 32 times without declaring it,
    and every copy appeared as a file card while the Turn ran. The answer keeps the newest copy of each file name
    unless the Turn selects its result files (``final_deliverables``); the note states that mechanism and the way
    to declare, and leaves which file is the result to the model (docs/sprints/sandbox-intermediate-files-2026-12-07).
    """
    files = [str(name) for name in raw.get("files") or [] if isinstance(name, str) and name] if isinstance(raw, dict) else []
    if not files:
        return {}
    head = (
        f"{files[0]} was saved without a declaration, so it counts"
        if len(files) == 1
        else (f"{', '.join(files)} were saved without a declaration, so each counts")
    )
    return {
        "result_file_note": (
            f"{head} as a result file: the answer shows the newest copy of each file name unless the Turn declares or "
            "presents its result files. To deliver only the finished file, save it with purpose='deliverable' and list "
            "it in deliverable_outputs; list drafts in work_outputs." + _process_file_removal_fact()
        )
    }


def _undeclared_work_file_note(raw: Any) -> dict[str, str]:
    """State that the user does not receive the work files a call saved without declaring them.

    an observed execution: a requested CSV was saved without ``purpose``, became a work file, and the
    model and the answer called it delivered. A result line looks the same for both kinds of file.
    Replays of that run declared the file in 8/10 with the consequence stated first, against 2/10
    without it (docs/sprints/chat-dogfood-findings-2026-11-23/spike.md §1).
    """
    if not isinstance(raw, dict) or raw.get("reason") not in _WORK_FILE_CAUSES or not isinstance(raw.get("files"), list):
        return {}
    files = [str(name) for name in raw["files"] if isinstance(name, str) and name]
    if not files:
        return {}
    one = len(files) == 1
    it, them, kind = ("it was", "it", "a work file, not as a result file") if one else ("they were", "them", "work files, not as result files")
    return {
        "work_file_note": (
            f"The user does not receive {', '.join(files)}: {_WORK_FILE_CAUSES[raw['reason']]}, so {it} saved as {kind}. "
            f"To give {them} to the user, save {them} with purpose='deliverable' and list {them} in deliverable_outputs."
        )
    }


def _sandbox_work_state_dir(ctx: Any) -> str | None:
    """The calling agent's work-state directory in this Turn, or None without a Turn.

    docs/sprints/sandbox-workdir-repeat-loops-2026-12-03/tech-design.md §3.1: Core supplies the run key
    (``"<turn_id>:<helper>"``, read at call time because parallel helpers can share one tool context).
    """
    run_key = getattr(ctx, "sandbox_work_state_key", None)
    if not callable(run_key):
        return None
    try:
        key = run_key()
    except Exception:  # noqa: BLE001 — without a key the call starts in an empty directory, as before
        logger.warning("python_sandbox.work_state_key_failed", exc_info=True)
        return None
    if not isinstance(key, str) or not key:
        return None
    from bowhead_skill.runtime import work_state_dir

    return str(work_state_dir(key))


async def _written_by_this_turn(store: Any, artifact_id: str, ctx: Any) -> bool:
    turn_id = getattr(ctx, "turn_id", None)
    if not turn_id or not hasattr(store, "get"):
        return False
    try:
        artifact = await store.get(artifact_id)
    except Exception:  # noqa: BLE001 — the generic hint still applies
        return False
    return artifact is not None and getattr(artifact, "created_by_turn", None) == turn_id


async def _fill_input_filenames(input_data: dict[str, Any], ctx: Any) -> None:
    """inputs 里没写 filename 的，宿主侧按 artifact_id 补上真名——模型不用复述.

    2026-08-18 现场：我们的 tool description 明确教模型把
    `"filename": "2025年1-7月onc产品线销售数量中文省份_21b5fc4.csv"` 原样打进 JSON。
    实测这正是流式 tool-args 写崩的位置（`skill_invoke` 报 offset=857，附近是同一串
    文件名被重复吐了一遍还带转义；同一天 `subagent_return` 也有一次 char 2132 的
    JSON 解析失败）。后端自己就知道这个 artifact 叫什么，让模型逐字复述只是白白加长
    payload、多一个出错面。

    只在 filename 缺失时补，不覆盖调用方显式给的值（别人可能有意改名）。查不到就留空，
    由 runner 走原有降级路径——绝不因为补名失败而让整次调用挂掉。
    """
    raw_inputs = input_data.get("inputs")
    if not isinstance(raw_inputs, dict):
        return
    store = getattr(ctx, "artifact_store", None)
    if store is None:
        return
    for spec in raw_inputs.values():
        if not isinstance(spec, dict):
            continue
        aid = spec.get("artifact_id")
        if not aid or spec.get("filename"):
            continue
        try:
            art = await store.get(str(aid))
        except Exception:  # noqa: S112 — Failure to fill filenames must never fail the whole sandbox call.
            continue
        if art is not None and getattr(art, "filename", ""):
            spec["filename"] = art.filename


async def _unavailable_inputs(input_data: dict[str, Any], ctx: Any) -> list[dict[str, str]]:
    """Inputs whose file id this run cannot fetch: no file has the id, or it is not the caller's.

    The runner fetches each input as the caller with the minted artifact-fetch token and gets a bare
    404 in either case, which it can only explain as a misconfigured gateway address. The same owner
    rule is checked here before the run. A failed lookup is not a finding: the run keeps its path.
    Each entry carries the reason (`sandbox_inputs_normalize.unavailable_input_reason`).
    """
    from bowhead_core.sandbox_inputs_normalize import unavailable_input_reason

    raw_inputs = input_data.get("inputs")
    store = getattr(ctx, "artifact_store", None)
    user_id = getattr(ctx, "user_id", None)
    # Without a minted token the runner does not fetch as the caller, so the owner rule does not apply.
    if not isinstance(raw_inputs, dict) or store is None or not user_id or not callable(getattr(ctx, "_mint_artifact_token", None)):
        return []
    unavailable: list[dict[str, str]] = []
    for key, spec in raw_inputs.items():
        aid = spec.get("artifact_id") if isinstance(spec, dict) else None
        if not isinstance(aid, str) or not aid:
            continue
        try:
            art = await store.get(aid, check_created_by=str(user_id), reject_null_owner=True)
        except Exception:  # noqa: S112, BLE001 — a lookup failure must not block the run
            continue
        if art is None:
            unavailable.append({"input": str(key), "artifact_id": aid, "reason": unavailable_input_reason(aid, ctx)})
    if unavailable:
        # A process file cleanup removed is named as such to its owner, with the file to use instead.
        from bowhead_core.process_files import cleaned_for_ctx, cleaned_sentence

        cleaned = await cleaned_for_ctx(ctx, [item["artifact_id"] for item in unavailable if item["reason"] == "not_found_or_not_readable"])
        for item in unavailable:
            if found := cleaned.get(item["artifact_id"]):
                item["reason"] = "cleaned_process_file"
                item["cleaned"] = cleaned_sentence(found)
                if found.result_artifact_id:
                    item["result_artifact_id"] = found.result_artifact_id
    return unavailable


def _unavailable_inputs_refusal(unavailable: list[dict[str, str]], ctx: Any) -> dict[str, Any]:
    """The refusal for inputs the run cannot fetch: each input and why, the reference rule, and the run's data files."""
    from bowhead_core.sandbox_inputs_normalize import describe_unavailable_input, usable_data_files

    named = "; ".join(
        describe_unavailable_input(item["input"], item["artifact_id"], item["reason"], cleaned=item.get("cleaned")) for item in unavailable
    )
    return {
        "error_kind": "invalid_args",
        "error": f"{named}. {INPUT_REFERENCE_RULE} {usable_data_files(ctx)}",
        "unavailable_inputs": unavailable,
    }


def _input_readings(input_data: dict[str, Any]) -> list[dict[str, str]]:
    """Inputs written as `art_N` and read as entry N of this run's data list; the marker leaves the spec."""
    from bowhead_core.sandbox_inputs_normalize import READ_AS_KEY

    raw_inputs = input_data.get("inputs")
    if not isinstance(raw_inputs, dict):
        return []
    readings: list[dict[str, str]] = []
    for key, spec in raw_inputs.items():
        if not isinstance(spec, dict) or READ_AS_KEY not in spec:
            continue
        written = str(spec.pop(READ_AS_KEY))
        reading = {
            "input": str(key),
            "written": written,
            "read_as_entry": written.removeprefix("art_"),
            "artifact_id": str(spec.get("artifact_id") or ""),
        }
        if spec.get("filename"):
            reading["filename"] = str(spec["filename"])
        readings.append(reading)
    return readings


async def _input_newer_versions(input_data: dict[str, Any], ctx: Any) -> list[dict[str, Any]]:
    """File versions (R6): inputs whose file has a newer version, stated as a fact; the input is not replaced."""
    raw_inputs = input_data.get("inputs")
    if not isinstance(raw_inputs, dict):
        return []
    from bowhead_core.artifact_store import newer_version_facts

    pairs = [(key, spec["artifact_id"]) for key, spec in raw_inputs.items() if isinstance(spec, dict) and isinstance(spec.get("artifact_id"), str)]
    newer = await newer_version_facts(getattr(ctx, "artifact_store", None), [artifact_id for _, artifact_id in pairs])
    return [{"input": key, "artifact_id": artifact_id, "newer_version": newer[artifact_id]} for key, artifact_id in pairs if artifact_id in newer]


# followup-context-deck #5 `_resolve_input_artifact_refs` was removed on 2026-09-06
# (sandbox-input-contract L2). Its job, translating simple-int <available_refs> IDs in inputs.artifact_id
# to actual art_id values, now has **one implementation**:
# `bowhead_core.sandbox_inputs_normalize`, wrapped around both sandbox entries by `skill_bridge`
# at registration, before any logic in this file runs.
#
# Why remove it rather than keep it: two implementations on the same path inevitably drift, and the old one **lacked the `kind == "data"`
# guard**. It would resolve a chart simple ref (`"12"` → `sec_abc`) to a non-file ID,
# causing a 404 in the runner. The new implementation copies the `add_chart` guard.


_CANVAS_EXPORT_SKILLS: frozenset[str] = frozenset({"canvas-xlsx", "canvas-pptx", "canvas-pdf", "canvas-docx"})

# Section kinds persisted only during compose; their presence means this turn's report has taken shape.
#
# Why this criterion is needed (Regression check 1.0.74, an observed task): the gate below originally checked only
# whether the canvas had content, but tool-stage chart / code_block sections are persisted **before** compose. Thus
# in a single-turn "create a report + export to Word" request, export ran **6 seconds before** compose (observed: docx
# at 13:45:14, h1/kpi_row/narrative at 13:45:20). Nonempty `rows` ⇒ allowed ⇒ the exported document was
# **only chart data tables, without titles/KPIs/narrative/recommendations**, while the answer still claimed "完整报告已导出".
# The previous version already blocked the empty-canvas case (see the incident below); this is the next form of the same premature export: **content exists,
# but it is not a report**.
_COMPOSED_REPORT_KINDS: frozenset[str] = frozenset({"h1", "narrative", "kpi_row", "section"})


async def _inject_current_canvas_sections(name: str, input_data: dict[str, Any], ctx: Any) -> str | None:
    """canvas-xlsx/pptx/pdf 的 render_from_canvas.py 吃整份 `sections`(ReportSection[])。
    旧契约要求 LLM 把 canvas 全量 JSON(常含 6-10+ chart/table) 逐字塞进 skill_invoke 的
    流式 tool-call 参数——真实故障(an observed task, 2026-07-19): 8-chart canvas 连续两次
    `streamed tool args JSON invalid/truncated`，LLM 放弃，从未产出 .xlsx，用户看到的
    "下载不下来"其实是文件从没生成。

    改为服务端权威灌入：当前 turn 的 canvas 已经通过 add_chart 等落库，直接从
    canvas_store 读 CurrentCanvasContentSet(`list_export_projection`) 覆盖
    input_data["sections"]——LLM 的 tool-call 参数不再需要携带大 payload，从根上消除截断
    风险，也保证导出内容与当前 canvas 一致(不会拿到 LLM 手抄的过期版本)。

    仅在能解出一个非空 canvas 时才覆盖；解不出(无 canvas_store/session，或 canvas 为空
    ——多为单测/eval 场景，未接真 ctx) 时 no-op，保留 LLM 显式传的 `sections`（向后兼容）。

    返回非 None = 必须整个 BLOCK 这次导出(调用方须直接回错，不能再 runtime.run)：
    i18n v1 R4 quarantine 校验与已上线的 job-based export pipeline
    (`canvas_export.py:470-484`) 同款——canvas 里任何 section 被标 quarantined(已知
    数据质量问题，如历史 off-by-N scale 错) 时，那条 export job 会整单拒绝而不是静默
    带着错数字出文件；这里读同一份 projection，必须复刻同一条闸，否则 review 抓到的
    真故障——已知坏数据会绕过闸悄悄烤进每一次未来的 xlsx/pptx/pdf。
    """
    if name not in _CANVAS_EXPORT_SKILLS:
        return None

    # ★★ Structural requirement: **every path that failed to populate sections must converge on the same decision**,
    # instead of independently escaping with `return None`.
    #
    # Incident (116 prod 1.0.74, an observed task): the previous version blocked only `not rows` (an empty canvas content set),
    # but live reproduction hit **another branch**: export ran before the canvas was created,
    # `get_canvas_by_session` returned None, and an earlier return bypassed the block, still producing
    # a 36776B empty `(empty canvas)` .docx registered as a deliverable,
    # while the model claimed "已导出完成". **Fixing one branch is insufficient; unify the exit.**
    #
    # Four early-return paths (missing canvas_store / missing session / nonexistent canvas / empty content set / data-fetch exception)
    # mean the same thing to users: **this export has no content to render**. Continuing inevitably produces an empty file
    # (canvas-pdf/pptx/xlsx/docx main() all fall back to an `(empty canvas)` placeholder).
    injected = False
    canvas_store = getattr(ctx, "canvas_store", None)
    session_id = getattr(ctx, "session_id", "") or ""
    if canvas_store is not None and session_id:
        try:
            canvas = await canvas_store.get_canvas_by_session(session_id)
            if canvas is not None:
                rows = await canvas_store.list_export_projection(canvas.id)
                quarantined = [r for r in rows if getattr(r, "quarantined", False)]
                if quarantined:
                    reasons = [f"  - section {r.id} ({r.kind}): {r.quarantine_reason or 'flagged'}" for r in quarantined[:5]]
                    return (
                        f"export blocked: {len(quarantined)} canvas section(s) are quarantined due to "
                        "known data quality issues (e.g. off-by-N scale errors in earlier output). "
                        "Re-run the analysis to regenerate those sections, or ask an admin to clear "
                        "the quarantine, before exporting.\n" + "\n".join(reasons)
                    )
                if rows and not any(getattr(r, "kind", "") in _COMPOSED_REPORT_KINDS for r in rows):
                    # Content exists, but consists only of tool-stage output (chart / code_block / …) ⇒ compose has not finished.
                    # Export now produces an unfinished document with data tables only, worse than an empty file because it looks finished,
                    # so the model claims "完整报告已导出", and users discover the missing body only after downloading (P1, see above).
                    # Handle like an empty canvas: produce no file, and make the model wait for the report to take shape before exporting.
                    logger.warning(
                        "canvas_export_skill.blocked_precompose name=%s session=%s kinds=%s",
                        name,
                        session_id or "-",
                        sorted({str(getattr(r, "kind", "")) for r in rows})[:6],
                    )
                    return (
                        "export blocked: the report has not been composed yet — the canvas currently "
                        "holds only intermediate artifacts (charts/code), with no title, KPIs or "
                        "narrative. Exporting now would produce a file of bare data tables that looks "
                        "finished but is not. Finish the analysis so the report lands on the canvas, "
                        "then export. Do NOT tell the user the file was generated."
                    )
                if rows:
                    input_data["sections"] = [r.to_report_section() for r in rows]
                    if canvas.title and not input_data.get("title"):
                        input_data["title"] = canvas.title
                    injected = True
        except Exception:
            logger.warning("canvas_export_skill.auto_sections_failed name=%s", name, exc_info=True)

    # Single exit: neither injected nor supplied by the caller → fail loudly rather than produce an empty file.
    # ⚠ Allow explicitly supplied sections (preserve the existing unit-test / eval-harness contract).
    if not injected and not (input_data.get("sections") or []):
        logger.warning("canvas_export_skill.blocked_empty name=%s session=%s", name, session_id or "-")
        return (
            "export blocked: there is no canvas content to export right now (the report may "
            "still be generating, or this session has no canvas yet). Exporting now would "
            "produce an empty file. Wait until the report is on the canvas, then export again. "
            "Do NOT tell the user the file was generated."
        )
    return None


def _output_artifacts_from_result_json(result_json: Any) -> list[dict[str, Any]]:
    """D5: project the uploaded artifacts (real art_ ids) out of result_json['outputs'].

    The inner runner uploads each output file and records its artifact_id; the tool result
    otherwise only re-exposed bare file paths, so the peer improvised a path as
    data_artifact_id (→ invalid_artifact_id_format) and re-queried bi_query to get a real id.
    """
    rj = result_json if isinstance(result_json, dict) else {}
    outs = rj.get("outputs") if isinstance(rj.get("outputs"), list) else []
    projected: list[dict[str, Any]] = []
    for output in outs:
        if not isinstance(output, dict) or not output.get("artifact_id"):
            continue
        item = {
            "artifact_id": output.get("artifact_id"),
            "name": output.get("name"),
            "mime": output.get("mime"),
            "size": output.get("size"),
        }
        if output.get("data_role") in {"stdout", "structured"}:
            item["data_role"] = output["data_role"]
        # A declared nested file or folder: the entry it came from, and the file count of a folder archive.
        if isinstance(output.get("path"), str) and output["path"]:
            item["path"] = output["path"]
        if isinstance(output.get("files"), int):
            item["files"] = output["files"]
        # A revised copy of an upload: the name the user sees, and the upload it was made from.
        if isinstance(output.get("saved_as"), str) and output["saved_as"]:
            item["saved_as"] = output["saved_as"]
        if isinstance(output.get("derived_from"), str) and output["derived_from"]:
            item["derived_from"] = output["derived_from"]
        projected.append(item)
    return projected


_UPLOAD_COPY_NOTE = (
    "Each output with saved_as was saved under that name as a new file made from the upload in derived_from (or as the next "
    "version of that file when it has no derived_from); the upload is unchanged. The user sees the file as saved_as."
)


def _upload_copy_note(saved: list[dict[str, Any]]) -> dict[str, str]:
    return {"_upload_copy_note": _UPLOAD_COPY_NOTE} if any(item.get("saved_as") for item in saved) else {}


def entry_script_name(script: str, entry_names: Sequence[str]) -> str:
    """The entry that `script` names, also when written as SKILL.md links it.

    Entries are named from `scripts/` (`build.py`, `tools/run.py`). The path from
    the Skill root (`scripts/build.py`, `./scripts/build.py`) names the same
    entry, as `skill_read` accepts it. An exact entry name always wins, and only
    entries under `scripts/` are ever named, so nothing else becomes runnable.
    """
    if script in entry_names:
        return script
    text = script
    while text.startswith("./"):
        text = text[2:]
    bare = text.removeprefix("scripts/")
    return bare if bare != text and bare in entry_names else script


def _spec_origin(catalog: SkillCatalog, name: str, spec: SkillSpec) -> str:
    """audit 行的来源归类：catalog | user | team（skill-team-governance，PRD 验收 9）.

    source_dir 是 resolve 的权威落点（user 腿只落 .data/user_skills/、team 腿只落
    .data/team_skills/），路径即来源——审批 dogfood 按 origin=team 统计调用数/失败率，
    旧 'user_or_team' 合桶不可统计。"""
    if catalog.get(name) is not None:
        return "catalog"
    src = Path(str(getattr(spec, "source_dir", "")))
    if _path_under(src, Path(".data") / "user_skills"):
        return "user"
    if _path_under(src, Path(".data") / "team_skills"):
        return "team"
    return "user_or_team"  # Unusual roots (test stubs, etc.): conservatively group them without mislabeling.


def build_skill_tools(
    catalog: SkillCatalog,
    runtime: SkillRuntime,
    *,
    authorize_invoke: Callable[[str, Any], Awaitable[dict[str, Any] | None]] | None = None,
    authorize_read: Callable[[SkillSpec, Any], dict[str, Any] | None] | None = None,
    material_observer: Any | None = None,
    resolve_selected: Callable[[Any, str], Awaitable[Any]] | None = None,
) -> list[SkillToolDef]:
    """Build handlers with an optional host-owned final authorization check.

    The registry supplies current resource authorization without a Skill-to-core
    dependency. Standalone callers retain their existing local runtime contract.
    """

    from bowhead_skill.runtime_scope import (
        assigned_skill_active,
        assigned_skill_operation_denial,
        filter_listed_skills,
        read_reference_skill,
        reference_skill_active,
        reference_skill_operation_denial,
        skill_operation_denial,
        skill_script_runtime_denial,
    )

    def _selected(ctx: Any, name: str) -> bool:
        """The user selected this name with `/`: the host resolves its exact source (resolve_selected)."""
        resources = getattr(ctx, "selected_skill_resources", None)
        return resolve_selected is not None and isinstance(resources, dict) and name in resources

    def _is_catalog(name: str, ctx: Any) -> bool:
        if assigned_skill_active(ctx) and getattr(ctx, "assigned_skill_material", None) is not None:
            return ctx.assigned_skill_material.source_kind == "builtin"
        return catalog.get(name) is not None

    async def _import_pending(ctx: Any, spec_name: str) -> bool:
        if assigned_skill_active(ctx) and getattr(ctx, "assigned_skill_material", None) is not None:
            return False  # The exact source gate checked import state.
        if _selected(ctx, spec_name):
            return False  # The selected source was checked when it was resolved.
        return await user_import_pending(ctx, spec_name)

    def _import_pending_error(spec_name: str) -> dict[str, Any]:
        # skill-import batch 1 (tech-design r3 §3.4): reject pending imports in every ordinary turn; personal skills always resolve for
        # their owner, so "owner can read" is an ineffective gate. error_kind provides a stable machine-readable category distinct from disabled;
        # show an ordinary step failure and explicitly say "do not retry" in the message.
        return {
            "error_kind": "skill_import_pending",
            "error": (
                f"skill '{spec_name}' 是待处理的导入：清点发现它引用了这里不存在的工具/文件，尚未修正，"
                "本轮不可读取或执行。请用户到 能力中心 → 技能 查看导入报告并修正后再用；不要重试。"
            ),
        }

    async def _user_enabled(ctx: Any, spec_name: str) -> bool:
        """查 ctx.skill_instance_store，判断当前 user 是否启用此 skill（权威在 effective.py）."""
        if assigned_skill_active(ctx) and getattr(ctx, "assigned_skill_material", None) is not None:
            return True  # Do not substitute a same-name source preference.
        if _selected(ctx, spec_name):
            return True  # A same-name personal preference belongs to another source.
        return await _effective_user_enabled(ctx, catalog, spec_name)

    async def _resolve(name: str, ctx: Any) -> SkillSpec | None:
        """Per-request 归属解析（workflow-solidify §1）：信任根 → ctx-scoped user/team skill.

        store 从 ctx duck-type（skill_instance_store 已在 ctx；team_skill_store S4 接）—
        无需 build_skill_tools 扩签名。结构性多租户隔离，shadow/碰撞不可能。team-skill 是本
        路径独有（routes/skills.py 只管 personal）；与 main 的 grants 模型并存：resolve 负责
        "按 owner 找到 spec"，grants/停用可见性由 effective.skill_visible 负责（_list 经视图）.
        """
        if assigned_skill_active(ctx) and getattr(ctx, "assigned_skill_material", None) is not None:
            return ctx.assigned_skill_material.spec
        if _selected(ctx, name):
            # The source the user selected, at its selected version, or a refusal dict.
            spec = await resolve_selected(ctx, name)
            if not isinstance(spec, SkillSpec):
                return spec
        else:
            spec = await resolve_skill(
                name,
                catalog=catalog,
                user_id=getattr(ctx, "user_id", None),
                team_id=getattr(ctx, "team_id", None),
                user_skill_store=getattr(ctx, "skill_instance_store", None),
                team_skill_store=getattr(ctx, "team_skill_store", None),
                # content-permissions S4: team_skill IDs shared with the user, prefetched for the turn
                # (turn_runner injects them into ctx); default None → visibility alone (fail-safe).
                granted_team_skill_ids=getattr(ctx, "granted_team_skill_ids", None),
            )
        if spec is not None and catalog.get(name) is not None:
            scripts = [path for path in spec.scripts if not is_python_cache_path(path.relative_to(spec.source_dir))]
            if scripts != spec.scripts:
                return replace(spec, scripts=scripts)
        return spec

    async def _list(_args: dict[str, Any], ctx: Any) -> Any:
        if denial := skill_operation_denial(ctx, "skill_list", _args):
            return denial
        if denial := await reference_skill_operation_denial(ctx, "skill_list", _args):
            return denial
        if denial := await assigned_skill_operation_denial(ctx, "skill_list", _args):
            return denial
        # skill-audit 2026-07 unified view: the single source of truth for merging catalog/user/team is
        # effective.list_effective_skills (= the list form of resolve_skill + disabled filtering).
        # Consumers must not merge all three independently; this previously skipped disabled filtering for team skills (listed but not invocable).
        capture = material_observer is not None and material_observer.active(ctx)
        try:
            entries = await list_effective_skills(ctx, catalog, strict=capture)
        except Exception:
            if not capture:
                raise
            entries = await list_effective_skills(ctx, catalog)
            capture = False
        entries = filter_listed_skills(ctx, entries)
        if capture:
            await material_observer.listed(entries, _args, ctx)
        return [
            {
                "name": e.name,
                "description": e.description,
                "version": e.version,
                "scripts": list(e.scripts),
            }
            for e in entries
        ]

    async def _read(args: dict[str, Any], ctx: Any) -> Any:
        if denial := skill_operation_denial(ctx, "skill_read", args):
            return denial
        if denial := await reference_skill_operation_denial(ctx, "skill_read", args):
            return denial
        if denial := await assigned_skill_operation_denial(ctx, "skill_read", args):
            return denial
        if reference_skill_active(ctx):
            return await read_reference_skill(ctx, args)
        name = str(args.get("name") or "").strip()
        spec = await _resolve(name, ctx)  # Per-request ownership resolution (catalog→user→team, §1.2).
        if spec is None:
            return {"error": f"skill '{name}' not found"}
        if isinstance(spec, dict):
            return spec  # A selected Skill that changed after the selection.
        if await _import_pending(ctx, name):
            return _import_pending_error(name)
        if not await _user_enabled(ctx, name):
            return {"error": f"skill '{name}' disabled by user"}
        if authorize_read is not None and (denial := authorize_read(spec, ctx)) is not None:
            return denial

        # Frozen assigned packages retain their original exact file map. Live
        # builtin source excludes generated caches from both digest and reads.
        live_builtin = _is_catalog(name, ctx) and not (assigned_skill_active(ctx) and getattr(ctx, "assigned_skill_material", None) is not None)
        file = str(args.get("file") or "").strip()
        ref = args.get("ref")
        if live_builtin and any(is_python_cache_path(path) for path in (file, str(ref or "")) if path):
            return {
                "error": "builtin_cache_file_unavailable",
                "error_kind": "invalid_args",
                "hint": "Read a source reference or script instead of a generated Python cache file.",
            }
        if material_observer is not None:
            await material_observer.reading(spec, args, ctx)

        # M137 follow-up: `ref` lets the LLM fetch .md files from the references/ subdirectory
        # (keep them outside the SKILL.md body to keep it concise; read subdocuments on demand).
        if file:
            result = _read_package_file(spec, file, prefer_references=False, builtin=live_builtin)
            if "error" in result and material_observer is not None:
                await material_observer.read_rejected(args, result, ctx)
            return result
        if ref is not None and str(ref).strip():
            return _read_package_file(spec, str(ref).strip(), prefer_references=True, builtin=live_builtin)

        body = spec.body_md
        raw_args = args.get("args") or ""
        body = substitute_args(body, raw_args) if isinstance(raw_args, list) else substitute_args(body, str(raw_args))
        # List references/ files so the LLM knows what it can read in depth instead of inventing ref names.
        references_available = _list_references(spec, builtin=live_builtin)
        # M137 follow-up: frontmatter `pipes_output_to: <other-skill-name>` means
        # read that SOP after running this one to complete the pipeline. Expose it to the LLM for chained reading.
        pipes_to = spec.frontmatter.get("pipes_output_to")
        result: dict[str, Any] = {
            "name": spec.name,
            "description": await description_for(ctx, spec, is_catalog=_is_catalog(name, ctx)),
            "version": spec.version,
            "allowed_tools": spec.allowed_tools,
            "scripts": spec.script_names,
            "script_execution": script_execution_mode(
                name=spec.name, has_scripts=bool(spec.scripts), builtin=_is_catalog(name, ctx), knowledge=getattr(spec, "kind", "tool") == "knowledge"
            ),
            "references": references_available,
            "body": body,
            # Every file of the package by its path from the Skill root; any of them is readable with `file`.
            **package_file_listing(list_package_files(spec.source_dir, builtin=live_builtin)),
        }
        # Editing a skill through conversation needs **the full original SKILL.md on disk**: `body` is a display form with frontmatter removed
        # and substitute_args applied. Saving it back loses every frontmatter field except
        # name/description/version/allowed_tools (including title/category/trigger_examples/
        # kind/sandbox_requirements…), because the model can reconstruct frontmatter only from those visible fields.
        # Observed on 116 on 2026-09-02: the agent did construct frontmatter itself and submit it back.
        # Provide this only for **editable user skills** (built-ins cannot be edited; an extra full copy only wastes tokens).
        if not _is_catalog(name, ctx):
            manifest = spec.source_dir / "SKILL.md"
            try:
                if manifest.is_file():
                    result["body_raw"] = decode_skill_markdown(manifest.read_bytes())
                    store = getattr(ctx, "skill_instance_store", None)
                    uid = getattr(ctx, "user_id", None)
                    personal = await store.get(user_id=uid, name=name) if store is not None and uid else None
                    is_personal = getattr(personal, "source_type", None) in {"user_upload", "user_generated"}
                    result["origin"] = "user" if is_personal else "team"
                    result["files"] = {kind: [n for n, _size in list_bundle_files(spec.source_dir, kind)] for kind in BUNDLE_FILE_KINDS}
                    result["edit_hint"] = (
                        "在 body_raw（完整 SKILL.md）上修改，再用 skill_save_generated(body_md=<修改后的原文>, overwrite=true) 保存个人版；只改正文时省略 scripts。"
                        "改其他文件时用 files 逐文件补丁，path 取 package_files 里的路径（任何文件夹或根目录文件都可以）。"
                        if is_personal
                        else "这是团队版。修改前必须在能力中心 → 技能 中使用「复制为我的」复制完整 bundle，再修改个人版并提交团队审批；不要直接调用 skill_save_generated 冒充修改团队版。"
                    )
            except OSError:
                pass
        if pipes_to:
            result["pipes_output_to"] = str(pipes_to)
            result["next_step_hint"] = f'完成本 SOP 的分析后，下一步**必须**调 `skill_read(name="{pipes_to}")` 看输出契约，再调对应工具收尾.'
        # follow-up② adoption/grounding (design D4, LLM-behavior P1): executable user/team skill
        # + flag ON → give the model a command scaffold to fill, a token vocabulary, and the skill's invocation contract (if present),
        # replacing inference about a new parameter with filling the blanks the tool just supplied.
        if (
            spec.scripts
            and invoke_command_enabled()
            and multiruntime_enabled()
            and not _is_catalog(name, ctx)
            and getattr(spec, "kind", "tool") != "knowledge"
        ):
            _scripts = spec.script_names
            _example_entry = next(
                (s for s in _scripts if s.endswith((".py", ".js", ".mjs", ".sh"))),
                "<脚本>",
            )
            result["command_usage"] = (
                "这是可执行的上传 skill。跑它的脚本：按上方 body(SKILL.md) 里**文档化的命令**调 "
                f'`skill_invoke(name="{spec.name}", command=[...argv...], input={{"inputs":{{...}}}})`。'
                "command 是 argv 数组（不是 shell 串），工作目录 = skill 根、脚本路径写相对（如 "
                f'"scripts/{_example_entry}"）。用 {{inputs.<名>}} 引用你在 input.inputs 里声明的工件、'
                "{output_dir} 作输出目录（产物必须写到 {output_dir} 才会被捕获；**不要**用 SKILL.md 里"
                "指向 examples/ 的示例路径或 output/ 相对目录）。"
                ' Each input.inputs entry names one saved file: {"spec": {"artifact_id": "art_..."}}. ' + INPUT_REFERENCE_RULE
            )
            _hints = _read_invocation_hints(spec)
            if _hints:
                result["invocation_hints"] = _hints
        return result

    async def _invoke(args: dict[str, Any], ctx: Any) -> Any:
        if denial := skill_operation_denial(ctx, "skill_invoke", args):
            return denial
        if denial := await reference_skill_operation_denial(ctx, "skill_invoke", args):
            return denial
        if denial := await assigned_skill_operation_denial(ctx, "skill_invoke", args):
            return denial
        # tool_registry inserts _args_parse_error when raw_arguments parsing fails.
        # Report it explicitly so the LLM knows the previous args were invalid and to resend standard JSON, instead of misdiagnosing
        # "skill '' not found".
        if args.get("_args_parse_error"):
            return {
                "error": (
                    f"tool args parse failed: {args['_args_parse_error']}. "
                    "请检查：不要在 JSON 里混 XML tag（如 '<property name>'）"
                    "或 'input' 写成 JSON 字符串. 重发标准 JSON，例如："
                    '{"name":"python_sandbox","script":"runner.py","input":{"code":"...","inputs":{...}}}'
                )
            }
        name = str(args.get("name") or "").strip()
        requested_name = name
        _direct_python_sandbox = name == "python_sandbox" and _is_catalog(name, ctx)
        script = str(args.get("script") or "").strip()
        input_data = args.get("input") or {}
        if not isinstance(input_data, dict):
            return {
                "error": (
                    f'input must be an object like {{"code": "<python>", "inputs": {{...}}, "timeout_sec": 30}}. got: {type(input_data).__name__}'
                )
            }
        # Work on a copy. The caller keeps `args` as the recorded Tool call that later model requests repeat, and
        # the control keys set below include the artifact fetch token and the sandbox executor token.
        input_data = copy.deepcopy(input_data)
        # skill-multiruntime: _skill_dir/_skill_entry are server-injected control keys; strip all LLM-supplied
        # values (matching defensive stripping of _pi_k_/_sandbox_executor_*).
        input_data.pop("_skill_dir", None)
        input_data.pop("_skill_entry", None)
        # follow-up②: command-mode control keys are also server-only; unconditionally strip values supplied directly by the LLM.
        # In particular, _skill_command_enabled is a rollout marker; without stripping, the LLM could put it in input when the flag is OFF
        # to bypass rollout gating (Security P1-2). The sanctioned entry is the top-level `command` parameter below.
        input_data.pop("_skill_command", None)
        input_data.pop("_skill_command_enabled", None)
        input_data.pop("_skill_argv0_allowlist", None)
        # Results Workspace RW-ARTIFACT-001: producers must state delivery intent explicitly;
        # the runner must not infer it from extensions such as MP4/PNG. The LLM may use only the public purpose field;
        # strip all server control keys first, then reconstruct them from validated values.
        input_data.pop("_output_purpose", None)
        input_data.pop("_output_purpose_declared", None)
        input_data.pop("_deliverable_outputs", None)
        input_data.pop("_work_outputs", None)
        input_data.pop("_revises", None)
        input_data.pop("_revises_implicit", None)
        input_data.pop("_derived_copies", None)
        input_data.pop("_work_state_dir", None)
        _output_purpose = "analysis"
        _output_purpose_declared = False
        _deliverable_outputs: list[str] = []
        _work_outputs: list[str] = []
        _revises: dict[str, str] = {}
        _same_name_versions: dict[str, str] = {}
        _helper_versions: dict[str, str] = {}
        _derived_copies: dict[str, dict[str, str]] = {}
        _inputs_newer: list[dict[str, Any]] = []
        _readings: list[dict[str, str]] = []
        if _direct_python_sandbox:
            # Regression check N5: an explicit purpose='analysis' keeps the call's documents out of the result files.
            _output_purpose_declared = "purpose" in input_data
            _raw_output_purpose = str(input_data.pop("purpose", "analysis") or "analysis").strip()
            if _raw_output_purpose not in {"analysis", "deliverable"}:
                return {
                    "error_kind": "invalid_args",
                    "error": (
                        "python_sandbox input.purpose must be 'analysis' or "
                        "'deliverable'. Use deliverable only when the user asked "
                        "for the generated file as a final output."
                    ),
                }
            _output_purpose = _raw_output_purpose
            _raw_deliverable_outputs = input_data.pop("deliverable_outputs", [])
            if _output_purpose == "deliverable":
                if not isinstance(_raw_deliverable_outputs, list):
                    return {
                        "error_kind": "invalid_args",
                        "error": "python_sandbox input.deliverable_outputs must be a list of file or folder paths.",
                    }
                try:
                    _deliverable_outputs = parse_deliverable_entries(_raw_deliverable_outputs)
                except DeliverableEntryError as exc:
                    return {"error_kind": "invalid_args", "error": str(exc)}
                if not _deliverable_outputs:
                    return {
                        "error_kind": "invalid_args",
                        "error": ("python_sandbox purpose='deliverable' requires at least one exact filename in input.deliverable_outputs."),
                    }
            elif _raw_deliverable_outputs:
                return {
                    "error_kind": "invalid_args",
                    "error": ("python_sandbox input.deliverable_outputs requires purpose='deliverable'."),
                }
            # Work files: kept and usable as a later call's input, never shown as a result file.
            _raw_work_outputs = input_data.pop("work_outputs", [])
            if _raw_work_outputs:
                _work_error = {
                    "error_kind": "invalid_args",
                    "error": (
                        "python_sandbox input.work_outputs must list top-level output filenames without paths, "
                        "and none of them may also be in input.deliverable_outputs."
                    ),
                }
                if not isinstance(_raw_work_outputs, list):
                    return _work_error
                for _candidate in _raw_work_outputs:
                    _filename = _candidate.strip() if isinstance(_candidate, str) else ""
                    if (
                        not _filename
                        or len(_filename) > 255
                        or "/" in _filename
                        or "\\" in _filename
                        or Path(_filename).name != _filename
                        or _filename in {deliverable_saved_name(entry) for entry in _deliverable_outputs}
                    ):
                        return _work_error
                    if _filename not in _work_outputs:
                        _work_outputs.append(_filename)
            _raw_revises = input_data.pop("revises", None)
            # Outputs saved as separate files on purpose in a "revise this file" dispatch (`_unmapped_revision_outputs`).
            _raw_new_files = input_data.pop("new_files", None)
            if _raw_revises:
                _revises_or_refusal = await _validated_revises(_raw_revises, _deliverable_outputs, ctx)
                if "error_kind" in _revises_or_refusal:
                    return _revises_or_refusal
                _revises = _revises_or_refusal["revises"]
            if _output_purpose == "deliverable":
                _same_name = await _same_name_revisions(ctx, _deliverable_outputs, _revises)
                if _same_name:
                    _same_name_checked = await _validated_revises(_same_name, _deliverable_outputs, ctx)
                    if "error_kind" in _same_name_checked:
                        # The model did not ask for a version: a refused target (an upload, another type) keeps the new file.
                        logger.info("python_sandbox.same_name_revision_skipped reason=%s", _same_name_checked.get("reason_code"))
                    else:
                        _same_name_versions = _same_name_checked["revises"]
                        _revises = {**_revises, **_same_name_versions}
                # Then this helper's own earlier copy in this Turn (D1). Each target is checked alone: a
                # refused one (another helper versioned it, another type) leaves that output a new file.
                for _entry, _target in _same_helper_revisions(ctx, _deliverable_outputs, _revises).items():
                    _helper_checked = await _validated_revises({_entry: _target}, _deliverable_outputs, ctx)
                    if "error_kind" in _helper_checked:
                        logger.info("python_sandbox.same_helper_revision_skipped reason=%s", _helper_checked.get("reason_code"))
                        continue
                    _helper_versions.update(_helper_checked["revises"])
                _revises = {**_revises, **_helper_versions}
                _derived_copies = _upload_copies(ctx, _deliverable_outputs, _revises, _helper_versions)
                _unmapped = await _unmapped_revision_outputs(
                    ctx, _deliverable_outputs, _revises, _derived_copies, _listed_new_files(_raw_new_files, _deliverable_outputs)
                )
                if _unmapped is not None:
                    return _unmapped
        # follow-up② model-driven command (argv array assembled by the model from commands documented in the skill's SKILL.md).
        _command = args.get("command")
        _orig_skill_name: str | None = None  # D7 attribution: rewrite changes name→python_sandbox.

        # Heuristic: Lead sometimes puts Python code in `script` (schema confusion;
        # script should be only a **filename**, such as 'runner.py'). If multiline code or an import
        # prefix is detected, explicitly report the correct shape to the LLM rather than silently looking up `import pandas...`
        # as a script filename.
        if script and ("\n" in script or script.startswith(("import ", "from ", "def ", "class ", "print("))):
            return {
                "error": (
                    f"script must be a SCRIPT FILE NAME (e.g. 'runner.py'), not python code. "
                    f"Got multi-line code starting with {script[:60]!r}. "
                    f"Correct shape: "
                    '{"name":"python_sandbox","script":"runner.py",'
                    '"input":{"code":"<python>","inputs":{"rows":{"artifact_id":"..."}}}}'
                )
            }

        # chat-polish-r2 Phase 4 (2026-05-26): give a separate, clear error for empty `name`.
        # LLMs occasionally omit name; "skill '' not found" is too cryptic, wasting 1-2
        # tool turns on trial-and-error recovery. Explicit skill_list guidance speeds self-recovery.
        # (2026-07-13 corrected a nonexistent name: the previous guidance named `skill_list_for_role`, which does not exist
        # (the actual name is skill_list); following it hit "not registered" and wasted another turn.)
        if not name:
            return {
                # invalid_args: LLM arg-shape slip — the agent retries autonomously,
                # so the step classifier must NOT surface a temporary-failure / retry-or-skip card
                # for it (prod an observed task self-recovered yet still showed the card).
                "error_kind": "invalid_args",
                "error": ("skill_invoke 需要 'name' 参数. 先用 `skill_list` 看可用 skills, 再传 name='<skill>' + script='<file>' + input={...}."),
            }
        spec = await _resolve(name, ctx)  # Per-request ownership resolution (catalog→user→team, §1.2).
        if spec is None:
            return {"error": f"skill '{name}' not found"}
        if isinstance(spec, dict):
            return spec  # A selected Skill that changed after the selection.
        _origin = _spec_origin(catalog, name, spec)
        if assigned_skill_active(ctx):
            _kind = ctx.assigned_skill_material.source_kind
            _origin = "catalog" if _kind == "builtin" else _kind
        if await _import_pending(ctx, name):
            return _import_pending_error(name)
        if not await _user_enabled(ctx, name):
            return {"error": f"skill '{name}' disabled by user"}
        # excel RC-1 fix: knowledge-kind skills (e.g. xlsx) are reference-only, not executable. Previously
        # their office bundle scripts were included in `available` by rglob; the LLM chose __init__.py to execute
        # → entry_script not found (cascading incomplete output in production). Redirect explicitly: read via skill_read;
        # run code / aggregate / clean tables via python_sandbox. error_kind=invalid_args prevents the step
        # classifier from showing a temporary-failure / retry card (the LLM recovers autonomously).
        if getattr(spec, "kind", "tool") == "knowledge":
            return {
                "error_kind": "invalid_args",
                "error": (
                    f"skill '{name}' 是知识参考 skill（不可执行）。读它用 "
                    f"skill_read(name='{name}')；要跑代码 / 聚合 / 筛选 / 清洗表格，走 "
                    'python_sandbox：skill_invoke name="python_sandbox" script="runner.py" '
                    'input={"code":"<python>","inputs":{"rows":{"artifact_id":"..."}}}。'
                ),
            }
        if _direct_python_sandbox:
            # python_sandbox has helper modules beside runner.py. It is a single
            # authoring capability. Omission defaults safely, but an explicit wrong
            # entrypoint is rejected so trace arguments stay equal to execution.
            if script and script != "runner.py":
                return {
                    "error_kind": "invalid_args",
                    "error": (f"python_sandbox only accepts script='runner.py'; got {script!r}. Put Python source in input.code."),
                }
            script = "runner.py"
        # follow-up②: determine command mode and report sub-gate errors loudly (design D2/D6). Command mode is
        # a **strict sub-gate** of BOWHEAD_SKILL_MULTIRUNTIME, reachable only for uploaded user/team skills with both flags ON.
        # Invalid combinations fail loudly rather than being silently discarded (CTO P2-1 / Backend P2).
        if _command is not None and not isinstance(_command, list):
            return {
                "error_kind": "invalid_args",
                "error": (
                    "command 必须是 argv 数组（string[]），例："
                    '["python3","scripts/run_pipeline.py","--spec","{inputs.spec}","--output","{output_dir}/deck.pptx"]'
                ),
            }
        _cmd_provided = isinstance(_command, list) and len(_command) > 0
        _cmd_mode = False
        if _cmd_provided and invoke_command_enabled():
            if not multiruntime_enabled():
                return skill_script_runtime_denial(name, uploaded=True, command=True)
            if _is_catalog(name, ctx):
                return {
                    "error_kind": "invalid_args",
                    "error": (f"command 模式只用于上传的 user/team skill；'{name}' 是内置 skill（内置脚本走各自路径，不经 command）"),
                }
            _cmd_mode = True

        if _direct_python_sandbox:
            code = input_data.get("code")
            if not isinstance(code, str) or not code.strip():
                return {
                    "error_kind": "invalid_args",
                    "error": (
                        "python_sandbox requires non-empty input.code. "
                        "Use exactly: "
                        '{"name":"python_sandbox","script":"runner.py",'
                        '"input":{"code":"<python>","inputs":{},"timeout_sec":30}}'
                    ),
                }

        if script and not _cmd_mode:
            script = entry_script_name(script, spec.script_names)
        if not script and not _cmd_mode:
            if len(spec.scripts) == 1:
                script = spec.script_names[0]
            else:
                return {
                    "error": "script required",
                    "available": spec.script_names,
                }

        # The server fixes the script command line (`--input <workdir>/input.json --workdir <workdir>`).
        # Model arguments used to follow it, and argparse keeps the last value, so they could replace
        # both paths on the host. They are never passed; the result says so.
        # A supplied value that has no effect is named in the result.
        # With command, the runner runs that argv and the entry name only labels the staged copy;
        # 116 had 4 of 20 calls pass both, one of which lost its output to the argv it chose.
        ignored_arguments: dict[str, str] = {}
        if _cmd_mode and script:
            ignored_arguments["script"] = _SCRIPT_IGNORED_WITH_COMMAND
        elif _cmd_provided and not _cmd_mode:
            ignored_arguments["command"] = _COMMAND_NOT_ENABLED
        if args.get("extra_args") not in (None, "", []):
            ignored_arguments["extra_args"] = _EXTRA_ARGS_IGNORED

        # skill-audit batch C (security review P0-conditional): when the multiruntime flag is OFF, user/team
        # skill execution fails closed. Previously it fell back to unisolated execution on the gateway host (.py directly via
        # create_subprocess_exec, with PYTHONPATH able to import bowhead_core and access DB/secrets);
        # isolation must be guaranteed structurally rather than depend on flag settings. Trusted-root (catalog) skills are unaffected.
        if not multiruntime_enabled() and not _is_catalog(name, ctx):
            # review P3-1: denied execution attempts are exactly what auditing needs to record (the audit line follows runtime.run,
            # so early returns bypass it).
            logger.info(
                "skill_invoke.audit skill=%s origin=%s user=%s workspace=%s ok=denied reason=multiruntime_off",
                name,
                _origin,
                getattr(ctx, "user_id", None),
                getattr(ctx, "workspace_id", None),
            )
            # Uploaded scripts only run in the sandbox: fail closed, never on the gateway host.
            return skill_script_runtime_denial(name, uploaded=True, command=False)

        # skill-multiruntime S1 (D4): rewrite multilingual user/team skill scripts as python_sandbox
        # invocations to run in strongly isolated containers instead of unisolated on the host. Change name+spec before all name=="python_sandbox"
        # injections below and runtime.run's _build_env(spec.name); otherwise sandbox orchestration
        # configuration is missed entirely → gVisor silently falls back to runc (dogfood-0708 F6). Trusted-root skills (catalog matches)
        # are not rewritten and still use the host path.
        _user_reqs: list[str] | None = None
        # The built-in compiler handles executable document input. Always use
        # the isolated runner, independently of uploaded-Skill runtime switches.
        _latex_report = name == "latex-report" and _is_catalog(name, ctx)
        if _latex_report or (multiruntime_enabled() and not _is_catalog(name, ctx)):
            _entry_names = set(spec.script_names)
            # Command mode does not validate a single entry (argv contains the script path; the runner host side guards paths);
            # legacy/shim mode still requires entry ∈ the allowlist and a supported extension.
            if not _cmd_mode:
                if script not in _entry_names:
                    return {
                        "error_kind": "invalid_args",
                        "error": f"script '{script}' 不在 skill '{name}' 的可执行脚本里",
                        "available": sorted(_entry_names),
                    }
                if Path(script).suffix not in entry_extensions():
                    return {
                        "error_kind": "invalid_args",
                        "error": f"script '{script}' 扩展名 {Path(script).suffix} 不被支持",
                    }
            _sandbox_spec = catalog.get("python_sandbox")
            if _sandbox_spec is None:
                return {"error": "python_sandbox skill unavailable (multiruntime)"}
            _orig_skill_name = name  # D7 attribution logging (rewrite changes name→python_sandbox).
            _user_skill_dir = str(spec.source_dir)
            _user_reqs = list(getattr(spec, "sandbox_requirements", []) or [])
            _skill_entry_name = script
            # Switch identity: everything afterward uses python_sandbox (all injections + _build_env take effect).
            name = "python_sandbox"
            spec = _sandbox_spec
            script = "runner.py"
            input_data = {
                **input_data,
                "_skill_dir": _user_skill_dir,
                "_skill_entry": _skill_entry_name,
                "timeout_sec": input_data.get("timeout_sec") or sandbox_default_timeout_s(),
            }
            # The call now runs as python_sandbox, but skill_bridge normalized its inputs while it still
            # carried the uploaded Skill's name, so normalize them here with the same single implementation.
            from bowhead_core.sandbox_inputs_normalize import normalize_sandbox_inputs

            _norm_inputs, _norm_shapes = normalize_sandbox_inputs(input_data.get("inputs"), ctx)
            if _norm_shapes:
                input_data["inputs"] = _norm_inputs
                logger.info("sandbox_inputs.coerced tool=skill_invoke skill=%s shapes=%s", _orig_skill_name, _norm_shapes)
            if _cmd_mode:
                # Server-set marker (rollout authority) + original argv (including {inputs.X}/{output_dir} tokens)
                # + argv[0] allowlist (single source of truth). Token substitution + guards run on the runner host side (resolved paths
                # exist there); pass only the original argv here, without substitution.
                input_data["_skill_command"] = list(_command or [])
                input_data["_skill_command_enabled"] = True
                input_data["_skill_argv0_allowlist"] = sorted(argv0_allowlist())

        # followup-context-deck #5: translate simple-int <available_refs> ids in
        # python_sandbox inputs.artifact_id → real art_ids via the turn's ref
        # allowlist, BEFORE any downstream (preview / fetch / drain). See helper.
        if name == "python_sandbox":
            if _latex_report:
                input_data["_requires_isolated_runtime"] = True
                input_data["_output_purpose"] = "deliverable"
                input_data["_deliverable_outputs"] = ["main.tex", "report.pdf"]
            if _direct_python_sandbox:
                input_data["_output_purpose"] = _output_purpose
                if _output_purpose_declared and _output_purpose == "analysis":
                    input_data["_output_purpose_declared"] = True
                input_data["_deliverable_outputs"] = _deliverable_outputs
                if _work_outputs:
                    input_data["_work_outputs"] = _work_outputs
                if _revises:
                    input_data["_revises"] = _revises
                if _helper_versions:
                    # The model did not ask for these versions: a refused one is saved as a new file (D3).
                    input_data["_revises_implicit"] = sorted(_helper_versions)
                if _derived_copies:
                    input_data["_derived_copies"] = _derived_copies
            # Fill filenames **after** resolving refs to actual IDs (simple-int IDs cannot be looked up).
            await _fill_input_filenames(input_data, ctx)
            _readings = _input_readings(input_data)
            if _unavailable := await _unavailable_inputs(input_data, ctx):
                return _unavailable_inputs_refusal(_unavailable, ctx)
            _inputs_newer = await _input_newer_versions(input_data, ctx)

        # π §K Layer 1 — flag-gated INPUTS schema injection
        k_enabled_for_call = name == "python_sandbox" and _k_should_enable(ctx)
        if k_enabled_for_call:
            # Defense-in-depth (r1 §K.5 open question #4): strip any
            # `_preview_hint` the LLM might have smuggled into args.input.inputs.
            # K Layer 1 doesn't use _preview_hint at all (cache stays in
            # gateway per CTO/Eng P0-3 r2 §K.1) so any incoming value is
            # untrusted.
            raw_inputs = input_data.get("inputs") or {}
            if isinstance(raw_inputs, dict):
                for _nm, _spec in raw_inputs.items():
                    if isinstance(_spec, dict) and "_preview_hint" in _spec:
                        _spec.pop("_preview_hint", None)
            # Pass flag through input.json (env vars with BOWHEAD_ prefix are
            # stripped by SkillRuntime._build_env). Runner main() reads this
            # field and passes to _materialize_inputs.
            input_data["_pi_k_enabled"] = True
            input_data["_pi_k_redact_pii"] = os.environ.get("BOWHEAD_PI_K_PII_REDACT", "1") == "1"
        elif name == "python_sandbox":
            # review batch 1-R1: when the gateway says OFF, pass False **explicitly**. Previously the key was popped, so None made the runner fall back
            # to the environment; SkillRuntime._build_env had already stripped BOWHEAD_*, and the runner's default was already "1",
            # rendering BOWHEAD_PI_K_ENABLED=0 / the workspace allowlist ineffective in production.
            # Explicit False also overrides any LLM-supplied _pi_k_enabled=True (preserving the original defensive intent of pop).
            input_data["_pi_k_enabled"] = False
            input_data.pop("_pi_k_redact_pii", None)
        else:
            # Non-sandbox skills: these two keys have no meaning and must not be supplied by the LLM.
            input_data.pop("_pi_k_enabled", None)
            input_data.pop("_pi_k_redact_pii", None)

        # pptx-from-template M3w.2 (RD-2): thread session_id + turn_id into the
        # runner (via input.json control keys, like _pi_k_* above) so sandbox
        # outputs can be session-pinned + typed at upload — a generated deck
        # becomes kind=deliverable with created_by_turn = the owning turn, which
        # the is_report_worthy keep-signal (turn_has_deliverable) then sees. Set
        # from ctx (NOT trusting any LLM-emitted value). Runner main() reads them.
        # Scoped to python_sandbox only (these keys are meaningless to other
        # skills and would otherwise leak into their echoed input).
        if name == "python_sandbox":
            input_data["_session_id"] = getattr(ctx, "session_id", "") or ""
            input_data["_turn_id"] = getattr(ctx, "turn_id", "") or ""
            # Code runs keep the agent's /workdir files across its calls in this Turn; Skill scripts start empty.
            if not input_data.get("_skill_dir") and (_state_dir := _sandbox_work_state_dir(ctx)) is not None:
                input_data["_work_state_dir"] = _state_dir
            # cca P3 F-B: mint a FRESH artifact-fetch-scoped token (via the gateway-set ctx
            # closure — the signing secret never reaches here) so the runner's host-side
            # artifact GET carries the caller's identity. ctx-sourced, NEVER an LLM value.
            # The runner reads this host-side and strips it before the --network=none mount.
            _mint = getattr(ctx, "_mint_artifact_token", None)
            input_data["_artifact_fetch_token"] = _mint() if callable(_mint) else ""
            input_data["_sandbox_output_max_bytes"] = sandbox_output_max_bytes()
            # pptx-from-template M2 (wheelhouse): thread the skill's declared
            # long-tail deps into the runner via input.json (like _pi_k_* above).
            # Set from the RESOLVED SkillSpec (trusted gateway FS), NOT any
            # LLM-emitted value. Runner main() reads this, regex+lockset-validates
            # each entry, and only then mounts the RO wheelhouse + runs the
            # offline (--no-index --require-hashes) bootstrap. --network=none is
            # never relaxed. python_sandbox only (meaningless to other skills).
            input_data["_sandbox_requirements"] = _user_reqs if _user_reqs is not None else list(spec.sandbox_requirements)
            # Thread the mandatory sandbox-executor URL + shared-secret token to the runner via
            # input.json. MUST go through input.json (not env): the runner
            # subprocess never sees BOWHEAD_* (SkillRuntime._build_env strips that
            # prefix). Read here from the gateway's full env. The runner POSTs the
            # run to the executor, which is the sole Docker owner. Like _artifact_fetch_token, the runner
            # reads these host-side and never copies them into the container-visible
            # input.json → the token never enters the sandbox. python_sandbox only.
            requested_timeout = input_data.get("timeout_sec", sandbox_default_timeout_s())
            if isinstance(requested_timeout, bool) or not isinstance(requested_timeout, int):
                return {"error": "timeout_sec must be an integer number of seconds", "code": "sandbox_timeout_invalid"}
            input_data["timeout_sec"] = max(5, min(requested_timeout, sandbox_max_timeout_s()))
            input_data["_sandbox_executor_url"] = os.environ.get(
                "BOWHEAD_SANDBOX_EXECUTOR_URL",
                "",
            )
            input_data["_sandbox_executor_token"] = os.environ.get(
                "BOWHEAD_SANDBOX_EXECUTOR_TOKEN",
                "",
            )
        else:
            # Defensive: never let an LLM smuggle a deps list into a non-sandbox
            # skill's echoed input (mirrors the _pi_k_enabled strip above).
            input_data.pop("_sandbox_requirements", None)
            # Same defensive strip for the executor control keys — only
            # the python_sandbox runner reads them; never echo them (esp. the
            # shared-secret token) into another (possibly user-uploaded) skill's input.
            input_data.pop("_sandbox_executor_url", None)
            input_data.pop("_sandbox_executor_token", None)
            input_data.pop("_sandbox_output_max_bytes", None)

        _canvas_export_block_reason = await _inject_current_canvas_sections(name, input_data, ctx)
        if _canvas_export_block_reason is not None:
            return {"error": _canvas_export_block_reason}

        if material_observer is not None:
            await material_observer.invoking(spec, script, input_data, ctx)

        # Input hydration and canvas preparation can await. Recheck the original
        # receiver/source after observation, immediately before dispatch.
        if denial := await assigned_skill_operation_denial(ctx, "skill_invoke", args):
            return denial

        if authorize_invoke is not None:
            if denial := await authorize_invoke(requested_name, ctx):
                return denial

        if (
            _orig_skill_name is not None
            and not _latex_report
            and (denial := skill_script_runtime_denial(_orig_skill_name, uploaded=True, command=_cmd_mode))
        ):
            return denial

        result = await runtime.run(spec, entry_script=script, input_data=input_data)
        if material_observer is not None:
            await material_observer.executed(result, ctx)

        # follow-up② D7 attribution (SRE P2): rewrite changes name to python_sandbox, so `runtime.run`
        # logs lose the uploaded skill identity / argv. In command mode, log the original skill name + argv here
        # so command failures can be attributed (otherwise operations sees only skill=python_sandbox).
        if _cmd_mode and _orig_skill_name is not None:
            logger.info(
                "skill_invoke.command skill=%s ok=%s exit=%s argv=%r",
                _orig_skill_name,
                getattr(result, "ok", None),
                getattr(result, "exit_code", None),
                (list(_command)[:12] if isinstance(_command, list) else _command),
            )
        # skill-audit batch C (#12): unified execution audit entry with who/which space/which skill/origin/outcome.
        # Previously only CRUD was audited; execution had no records for abuse detection or later investigation. origin is the pre-rewrite identity.
        logger.info(
            "skill_invoke.audit skill=%s origin=%s user=%s workspace=%s ok=%s exit=%s",
            _orig_skill_name or name,
            _origin,  # catalog|user|team (P1b: origin=team is measurable, PRD acceptance 9).
            getattr(ctx, "user_id", None),
            getattr(ctx, "workspace_id", None),
            getattr(result, "ok", None),
            getattr(result, "exit_code", None),
        )

        # Sprint chat-stream-fix C-1 (2026-05-16): inner script can write
        # `{"ok": false, "exit_code": 1, "error": "..."}` to stdout while the
        # subprocess itself exits 0 (skill wrapper ran fine). Prod trace
        # an observed task seq=25/30: skill_invoke returned outer ok=True but
        # script's own logic failed → the user kept seeing "report 生成中", and the peer
        # ignored the failure. Now propagate inner ok→outer when result_json
        # is structured.
        # skill-multiruntime: the runner nests user skills' structured return values in envelope.skill_result;
        # expose the child script's own return value as external result_json (the envelope only supplies isolation). On non-skill paths, _rj =
        # envelope (no skill_result key), preserving behavior.
        # ⚠ The envelope's ok is the **authoritative** success/failure signal: _mark_input_errors sets envelope.ok=False when input artifact fetching
        # fails (the runner still exits 0 → result.ok stays True). After unpacking skill_result,
        # **check envelope.ok first**, or the child script's exit 0 hides missing inputs and falsely reports success (an observed conversation cases).
        _env = result.result_json
        _work_file_note = (
            _undeclared_work_file_note(_env.pop("undeclared_work_files", None)) if _direct_python_sandbox and isinstance(_env, dict) else {}
        )
        _result_file_note = (
            _undeclared_result_file_note(_env.pop("undeclared_result_files", None)) if _direct_python_sandbox and isinstance(_env, dict) else {}
        )
        _rj = _env
        if isinstance(_env, dict) and isinstance(_env.get("skill_result"), dict):
            _rj = _env["skill_result"]
        _inner_ok = True
        _inner_err: str | None = None
        if isinstance(_env, dict) and _env.get("ok") is False:
            _inner_ok = False
            _inner_err = str(_env.get("error") or "") or "sandbox run failed"
        elif isinstance(_rj, dict) and _rj.get("ok") is False:
            _inner_ok = False
            _inner_err = str(_rj.get("error") or "") or f"script exit_code={_rj.get('exit_code', 1)}"
        outer_ok = bool(result.ok) and _inner_ok
        outer_err = result.error or _inner_err
        # D5: surface the uploaded artifacts (real art_ ids) so the peer can chart sandbox
        # output directly via add_chart(data_artifact_id=...) instead of improvising
        # a file path → invalid_artifact_id_format → bi_query re-fetch.
        # feedback-0713 #4b: python_sandbox outputs/workdir no longer expose ephemeral absolute host
        # paths. Every call creates a new mkdtemp directory; old paths become invalid, and reusing them across calls causes
        # FileNotFoundError (prod an observed task seq5). The python_sandbox runner
        # already uploads every output as an artifact (output_artifacts references are the correct representation);
        # outputs returns only relative filenames. Other skills (consultant-deck, etc.) still have Lead-side host-path
        # consumers, so preserve their absolute paths.
        _is_sandbox = name == "python_sandbox"
        _saved_outputs = _output_artifacts_from_result_json(result.result_json)
        # A same-helper version the gateway refused (a parallel call saved a newer one) was saved as a new file (D3).
        _saved_as_new_file = (
            [str(entry) for entry in _env.get("saved_as_new_file") or () if isinstance(entry, str)]
            if isinstance(_env, dict) and isinstance(_env.get("saved_as_new_file"), list)
            else []
        )
        if _direct_python_sandbox and _output_purpose == "deliverable":
            _record_same_helper_copies(ctx, _deliverable_outputs, _saved_outputs)
        # P2-a (dev 1.0.77 dogfood): the model sees only sandbox `output.docx`, so its answer says
        # "ready for download as output.docx", while the backend registers it using the report title. Users cannot find the file
        # in the download directory by the answer's name. Return the **actual download name** to the model here.
        # Use the same source and function as registration (`export_naming`) to prevent drift.
        _download_name: str | None = None
        if outer_ok and name in _CANVAS_EXPORT_SKILLS:
            _title = report_title_from_sections(input_data.get("sections") or [], input_data.get("title"))
            _exts = {Path(str(p)).suffix.lower() for p in result.outputs}
            _exts = {e for e in _exts if e}
            if len(_exts) == 1:
                _download_name = export_filename(_title, _exts.pop())
        return {
            # First, so the model reads it before the outputs it qualifies (the replay placement).
            **_work_file_note,
            **_result_file_note,
            "ok": outer_ok,
            # Backend-resolved identity, separate from model arguments and script JSON.
            # Exact released resources retain their identity; no aliases or rebinding.
            **(
                {"executed_document_skill": {"name": spec.name, "origin": _origin, "script": script}}
                if spec.name in {"bowra-docx", "bowra-pdf", "bowra-pptx", "bowra-xlsx"}
                else {}
            ),
            "exit_code": result.exit_code,
            **({"ignored_arguments": ignored_arguments} if ignored_arguments else {}),
            **(
                {
                    "download_filename": _download_name,
                    "_note": (
                        f"The user will see this file as {_download_name!r}. Refer to it by that name — never by the sandbox path (output.docx)."
                    ),
                }
                if _download_name
                else {}
            ),
            "stdout": _bounded_stream(result.stdout),
            "stderr": _bounded_stream(result.stderr),
            "result_json": _rj,
            # Sandbox: only what was saved. Staged helpers and unsaved nested files are not outputs
            # (docs/sprints/sandbox-nested-deliverables-2026-11-16/tech-design.md §4.5).
            "outputs": (
                [str(item["name"]) for item in _output_artifacts_from_result_json(result.result_json) if item.get("name")]
                if _is_sandbox
                else [str(p) for p in result.outputs]
            ),
            "output_artifacts": _output_artifacts_from_result_json(result.result_json),
            **({"inputs_with_newer_version": _inputs_newer} if _inputs_newer else {}),
            **({"inputs_read_as_list_entries": _readings} if _readings else {}),
            **_same_name_version_facts(_same_name_versions, _saved_outputs, _helper_versions, _saved_as_new_file),
            **_upload_copy_note(_saved_outputs),
            "workdir": None if _is_sandbox else (str(result.workdir) if result.workdir else None),
            "duration_ms": result.duration_ms,
            **(
                {
                    "execution_policy": {
                        "timeout_sec": input_data["timeout_sec"],
                        "maximum_timeout_sec": sandbox_max_timeout_s(),
                        "maximum_output_bytes": input_data["_sandbox_output_max_bytes"],
                    }
                }
                if _is_sandbox
                else {}
            ),
            "error": outer_err,
        }

    async def _invoke_python_sandbox_flat(args: dict[str, Any], ctx: Any) -> Any:
        """批 5ⓑ：扁平入口 —— 把顶层 code/inputs/timeout_sec 拼回老形状交给同一个 `_invoke`。

        **不新建执行路径**：resolve / 用户启用判定 / 审计日志 / runner / executor / 限额 /
        π-K 预览全部沿用 `_invoke` 那一条，这里只做形状转换。
        存在的理由是**形状本身**：老写法把整段 Python 塞进 `input` 这个子对象里的一个长字符串，
        流式 tool-args 一旦截断或转义出错，整次调用作废（116 30 天 72 次；`_fill_input_filenames`
        的注释里有 offset=857 那次的现场）。顶层字符串少一层嵌套、少一层转义。
        """
        if denial := await reference_skill_operation_denial(ctx, "python_exec", args):
            return denial
        if denial := await assigned_skill_operation_denial(ctx, "python_exec", args):
            return denial
        if args.get("_args_parse_error"):
            return {
                "error_kind": "invalid_args",
                "error": (
                    f"tool args parse failed: {args['_args_parse_error']}. "
                    '重发标准 JSON，例如：{"code":"<python>","inputs":{"rows":{"artifact_id":"art_..."}}}'
                ),
            }
        code = args.get("code")
        if not isinstance(code, str) or not code.strip():
            return {
                "error_kind": "invalid_args",
                "error": 'python_sandbox 需要顶层 "code" 参数（Python 源码字符串）。',
            }
        inner: dict[str, Any] = {"code": code}
        raw_inputs = args.get("inputs")
        if isinstance(raw_inputs, dict):
            inner["inputs"] = raw_inputs
        elif raw_inputs is not None:
            return {
                "error_kind": "invalid_args",
                "error": f'inputs 必须是对象，形如 {{"rows": {{"artifact_id": "art_..."}}}}。got: {type(raw_inputs).__name__}',
            }
        if "purpose" in args:
            inner["purpose"] = args["purpose"]
        if "deliverable_outputs" in args:
            inner["deliverable_outputs"] = args["deliverable_outputs"]
        if "work_outputs" in args:
            inner["work_outputs"] = args["work_outputs"]
        if "revises" in args:
            inner["revises"] = args["revises"]
        if "new_files" in args:
            inner["new_files"] = args["new_files"]
        # `intent` (user-facing source wording) is **deliberately not copied into `inner`**: source labels read the recorded
        # `ToolInvocation.arguments`, which for the flat entry is the top-level `args` here; `intent` is already present.
        # `inner` is a new dict used only by the `_invoke` execution path; copying intent adds only an unread key to the runner payload
        # (the container cannot access it either: python_sandbox container input includes only `inputs`).
        # Accept numeric strings / floats (models often write "60"); reject invalid values **explicitly**, rather than silently falling back to the 30s
        # default and giving users an unexplained timeout (invalid `inputs` types fail loudly; keep this symmetric).
        timeout = args.get("timeout_sec")
        if isinstance(timeout, bool):
            return {"error_kind": "invalid_args", "error": "timeout_sec 必须是数字（秒），不是布尔值。"}
        if timeout is not None:
            try:
                inner["timeout_sec"] = int(float(timeout))
            except (TypeError, ValueError, OverflowError):  # inf/1e400 raises OverflowError.
                return {
                    "error_kind": "invalid_args",
                    "error": f"timeout_sec 必须是数字（秒）。got: {timeout!r}",
                }
        # L1: render and pass down **this entry's** call skeleton for sandbox `INPUTS` KeyError messages.
        # The entry is known here (reaching this handler means the flat entry); no inference needed.
        inner["_call_shape"] = sandbox_call_skeleton(FLAT_SANDBOX_TOOL)
        # Other places in this file also use this literal directly (`name == "python_sandbox"` appears 5 times);
        # stay consistent instead of importing runtime for one constant (which would turn a TYPE_CHECKING-only dependency into a runtime dependency).
        return await _invoke({"name": "python_sandbox", "script": "runner.py", "input": inner}, ctx)

    # follow-up② skill_invoke schema: advertise `command` **only when the flag allows it** (hidden when the flag is OFF,
    # preventing empty model submissions from wasting tokens; SRE P2).
    _invoke_props: dict[str, Any] = {
        "name": {"type": "string", "description": "必填. 要运行的 skill 名, e.g. 'python_sandbox'. 不确定先调 skill_list."},
        "script": {
            "type": "string",
            "description": "要运行的入口脚本：skill_read 返回的 scripts 里的名字（相对 scripts/，保留子目录，如 build.py、tools/run.py），也可以写成从技能根目录算起的路径（如 scripts/build.py）。若只有一个脚本可省略",
        },
        "input": {
            "type": "object",
            "description": (
                "python_sandbox 必须传非空 code。标准形态："
                '{"name":"python_sandbox","script":"runner.py",'
                '"input":{"code":"<python>","inputs":{},"timeout_sec":30,'
                '"purpose":"analysis|deliverable","deliverable_outputs":["final.mp4"]}}。'
                '用户明确要求把生成文件交付/下载时传 purpose="deliverable"，并在 '
                "deliverable_outputs 列出代码实际写出的文件；计算中间文件保持默认 analysis。"
                "deliverable_outputs entries take the same forms as python_exec: a top-level file ('game.html'), "
                "a nested file ('build/report.pdf', saved as report.pdf) or a folder ending in '/' (saved as one zip)."
            ),
        },
    }
    _invoke_desc = (
        "在沙箱里跑 skill 的一个 script。**必传 name**（skill 名）+ script（脚本文件名）。"
        "CPU/内存/墙钟 limits，env 屏蔽敏感变量。"
        "成功时 output_artifacts 是产出文件的 artifact 引用。"
        "Working directory: in python_sandbox code runs, the files an agent wrote under /workdir in this Turn are there "
        "again at the same paths in its later code runs, folders included; /tmp and paths outside /workdir are emptied "
        "after every call. Skill scripts start in an empty directory. Files from other agents, earlier Turns or uploads "
        "arrive only through inputs, by artifact_id."
        # ⚠ This description is **shared by every holder of skill_invoke**, and some have no flat `python_exec`
        # (marketing-analyst, and Team or personal Agents that select skill_invoke alone). Therefore the legacy shape
        # specification must always remain; replacing it with "use python_exec" directs them to a tool they do not have.
        # Express the preference only as a **conditional statement**, letting the model inspect its own available tools.
        # (This commit already encountered the same pitfall with bi_concept_resolve: descriptions shared across peers must not contain
        #  statements true only for one profile.)
        'python_sandbox 固定用 script="runner.py" + input={"code":"<python>"}；不要省略 input.code。'
        "**若你的工具面里有 `python_exec`（`code` 是顶层参数），跑 Python 优先用它**"
        "——那条路少一层嵌套，长代码不易在流式传输时被截断。"
        "用户明确要求生成可下载文件时，python_sandbox 的 input 传 "
        'purpose="deliverable" + deliverable_outputs=["准确文件名"]；'
        "普通计算/中间数据保持默认 analysis。"
        "不要把 compute.py/dirty_table.py/period_growth.py 传给 script。"
        # Skill scripts and python_sandbox code run in the same sandbox image, so the facts apply to both.
        "代码仍可按 SKILL.md 指引 import dirty_table / period_growth helper。 " + sandbox_environment_facts()
    )
    if invoke_command_enabled() and multiruntime_enabled():
        _invoke_props["command"] = {
            "type": "array",
            "items": {"type": "string"},
            "description": (
                "（可选，跑上传/组织 skill 的脚本时用）按 `skill_read` 的 SKILL.md 文档化命令传 "
                "argv 数组（**不是 shell 字符串**）。工作目录 = skill 根，脚本路径写相对（如 "
                "'scripts/run_pipeline.py'）。**两条必须**，否则产物拿不到或内容是示例数据："
                "① 用 {inputs.<名>} 引用你在 input.inputs 里声明的工件（会替换成沙箱真实路径）——"
                "**不要照抄 SKILL.md 里指向 examples/ 的示例路径**（会生成示例 deck 不是用户内容）；"
                "② 输出**必须**写到 {output_dir}（→ 工作目录顶层）——**不要**用 SKILL.md 里的 output/ "
                "相对目录（写进 skill 子目录不会被捕获，静默丢失）。"
                '例：["python3","scripts/run_pipeline.py","--spec","{inputs.spec}","--output","{output_dir}/deck.pptx"]，'
                'with input={"inputs":{"spec":{"artifact_id":"art_..."}}}. '
                f"{INPUT_REFERENCE_RULE} "
                "不传 command → 走向后兼容默认（要求脚本读 --input/--workdir 写 result.json）。"
            ),
        }

    defs = [
        SkillToolDef(
            name="skill_list",
            description=(
                "列出当前用户可用的全部 skill：内置 + 用户/团队自建（仅 name + 简介 + 脚本文件名）。无需参数。system prompt 索引未列出的自建 skill 也在这里返回。"
            ),
            input_schema={"type": "object", "properties": {}},
            handler=_list,
        ),
        SkillToolDef(
            name="skill_read",
            description=(
                "加载指定 skill 的完整 SKILL.md 指引（含 `$ARGUMENTS / $0` 替换）。"
                "当 system prompt 的 skill 索引显示某 skill 可能可用时，调这个拿详细指令再决定是否 invoke。"
                "The result lists every file of the Skill in `package_files`, by path from the Skill root. "
                "Read any of them with `file=<path>`, exactly as SKILL.md links it or as package_files lists it."
            ),
            input_schema={
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "args": {"description": "（可选）$ARGUMENTS / $N 替换实参，string 或 array"},
                    "file": {
                        "type": "string",
                        "description": (
                            "A file of this Skill by its path from the Skill root, as SKILL.md links it or package_files lists it "
                            "(e.g. references/rules.md, assets/theme.json, forms.md). Text returns its content; other files return "
                            "their type and size. Read a script's source before changing it."
                        ),
                    },
                    "ref": {
                        "type": "string",
                        "description": (
                            "(Optional, older form of file) A file under references/; a missing .md suffix is added. "
                            "Returns only that file, not the body. file reads any file of the Skill."
                        ),
                    },
                },
                "required": ["name"],
            },
            handler=_read,
        ),
        SkillToolDef(
            name="skill_invoke",
            description=_invoke_desc,
            input_schema={
                "type": "object",
                "properties": _invoke_props,
                "required": ["name"],
            },
            handler=_invoke,
            risk_level="medium",
        ),
    ]
    defs.append(
        SkillToolDef(
            name="python_exec",
            # Held by compute, the built-in specialists and Agents that select the sandbox. compute's prompt ④ and,
            # for the specialists and Team Agents built from the sandbox Plugin, the sandbox I/O capability module
            # cover INPUTS access and statelessness across calls.
            # Do not repeat those here; state **what is unique to this tool** (its shape and why it exists) and the
            # sandbox's own file facts, which every holder needs (builtin-agent-tool-drift-2026-11-23).
            description=(
                "在隔离沙箱里跑一段 Python。"
                "**`code` 直接放顶层**，不要再包一层 `input={...}`——长代码塞进嵌套对象里的字符串"
                "容易在流式传输时被截断写坏，这正是本工具存在的理由。"
                "数据走 `inputs`（只写 artifact_id），代码里用 `INPUTS['<key>']['path']` 读。"
                "用户明确要求生成可下载文件时，传 `purpose=deliverable` 并在 "
                "`deliverable_outputs` 精确列出代码写出的文件；普通计算保持 analysis。"
                "A downloadable file draws its own charts in the code that writes it (for example inline SVG in HTML) "
                "and does not need add_chart. An HTML deliverable is one self-contained file: the Results preview runs "
                "offline and removes external scripts, styles and fonts, so never load a library from a CDN. For 3D, "
                "inline /opt/bowhead/browser-libs/three/three.min.js in a classic <script> before your own code when "
                "the sandbox has it, and use the global THREE. " + sandbox_environment_facts()
            ),
            input_schema={
                "type": "object",
                "properties": {
                    "code": {
                        "type": "string",
                        "description": "要执行的 Python 源码（顶层字符串，不要再包一层对象）。",
                    },
                    "intent": {
                        "type": "string",
                        "description": (
                            "一句话说明**这次**在算什么，会作为「数据来源」里这条引用的文案直接给用户看，"
                            '所以写给人看、别写代码，用回答的语言写。例：「各省营业额排名与 z 值」/ "Revenue rank by province with z-scores"。'
                            "同一轮里跑多次时**分别写各自算的那件事**，别都写「读取数据」——"
                            "文案相同的两条引用在报告里读起来就是渲重了。"
                        ),
                    },
                    "inputs": {
                        "type": "object",
                        "description": (
                            'Files to load, for example {"rows": {"artifact_id": "art_..."}}. '
                            f"{INPUT_REFERENCE_RULE} "
                            "Tools return ids as bi_query `_ref_artifact_id` and sandbox `output_artifacts[].artifact_id`. "
                            "The host fills in each filename; do not write it."
                        ),
                    },
                    "timeout_sec": {
                        "type": "integer",
                        "minimum": 5,
                        "maximum": sandbox_max_timeout_s(),
                        "description": "Optional execution timeout in seconds. Omit to use the Team default. Explicit values are clamped to the Team maximum and deployment ceiling. A slow execution and an unavailable executor have distinct failure causes.",
                    },
                    "purpose": {
                        "type": "string",
                        "enum": ["analysis", "deliverable"],
                        "description": (
                            "Defaults to analysis. Use deliverable only when the user asked for a downloadable final file. "
                            "With an explicit purpose=analysis, documents the call writes (.html, .pptx, .xlsx and so on) are "
                            "intermediate files and are not shown to the user as result files."
                        ),
                    },
                    "deliverable_outputs": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": (
                            "Required with purpose=deliverable: the files the code wrote for the user. Each entry is a top-level "
                            "file ('game.html'), a nested file ('build/report.pdf', saved as report.pdf) or a folder ending in '/' "
                            "('site/', saved as one site.zip that keeps the folder's layout). Files below the top level that are "
                            "not listed are not saved."
                        ),
                    },
                    "work_outputs": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": (
                            "Optional: top-level output filenames that are work in progress, such as a half-edited .pptx or .xlsx. "
                            "They are saved, returned with an artifact_id that passes them to another agent or a later Turn through inputs, "
                            "and are not shown to the user as result files. Your later code calls in this Turn also find them in /workdir."
                        ),
                    },
                    "revises": {
                        "type": "object",
                        "additionalProperties": {"type": "string"},
                        "description": (
                            "Optional, with purpose=deliverable: when an output is a revised version of a file delivered earlier "
                            "in this conversation, map that output filename to the file's artifact_id, e.g. "
                            '{"report.html": "art_…"}. The output is then recorded as the next version of the same file '
                            "(same file type, latest version only)."
                        ),
                    },
                    "new_files": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": (
                            "Optional, with purpose=deliverable, in a run that revises a delivered file: output filenames to save "
                            "as separate files although they have that file's type. Such an output that keeps neither the file's "
                            "name nor a `revises` entry is refused before the code runs unless it is listed here."
                        ),
                    },
                },
                # Declare `intent` required so the model is **prompted every time**; runtime
                # fails open (omission falls back to inference from comments/output files/code lines; see
                # `sources_resolver._sandbox_stated_intent`). Hard rejection would turn occasional omissions
                # into a wasted round trip, unjustified for one label; monitor omission rates through metrics.
                "required": ["code", "intent"],
            },
            handler=_invoke_python_sandbox_flat,
            risk_level="medium",
        )
    )
    return defs
