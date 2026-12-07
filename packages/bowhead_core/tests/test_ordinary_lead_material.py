"""Retained material through native Skill handlers and real source stores."""

from dataclasses import replace
from types import SimpleNamespace

import pytest
from bowhead_core.artifact_store import ArtifactStore, LocalBackend
from bowhead_core.canvas_store import CanvasStore
from bowhead_core.ordinary_lead_checkpoint import OrdinaryLeadRunState
from bowhead_core.ordinary_lead_material import (
    artifact_evidence,
    canvas_evidence,
    retained_tool_materials,
    revalidate_skills,
    revalidate_tool_materials,
)
from bowhead_core.types import ToolInvocation
from test_assigned_skill_execution import assigned_case as assigned_case
from test_assigned_skill_execution import invoke
from test_assigned_skill_execution import receiver_case as receiver_case
from test_assigned_skill_execution import start_case as start_case

pytestmark = [pytest.mark.integration, pytest.mark.asyncio, pytest.mark.parametrize("start_case", ["team"], indirect=True)]


async def collect(case, monkeypatch):
    ctx = case.ctx
    ctx.session_store = case.base.case.store
    ctx.session_id = "s_ordinary_material"
    await ctx.session_store.ensure_session(session_id=ctx.session_id, workspace_id=ctx.workspace_id, user_id=ctx.user_id)
    await ctx.session_store.record_turn(turn_id=ctx.turn_id, session_id=ctx.session_id, user_text="Inspect synthetic material.")
    ctx.ordinary_lead_state = OrdinaryLeadRunState()
    ctx.ordinary_call_identity = ("sub_material", "read-original")
    monkeypatch.setattr("bowhead_core.ordinary_lead_material.builtin_catalog_dir", lambda: case.base.root)
    return ctx


async def followup_context(ctx, turn_id):
    from copy import copy

    assert await ctx.session_store.mark_completed(
        turn_id=ctx.turn_id, intent="chat", final_answer="Saved original result.", tokens_input=1, tokens_output=1, cost_usd=0
    )
    await ctx.session_store.finalize_turn(session_id=ctx.session_id, current_turn_id=ctx.turn_id, next_turn_id=None)
    later = copy(ctx)
    later.turn_id = turn_id
    await ctx.session_store.record_turn(turn_id=later.turn_id, session_id=ctx.session_id, user_text="Read the saved result.")
    return later


async def remove_by_cleanup(store, artifact_id, *, owner, turn_id, session_id, held_reason=None, recorded_owner=None):
    """Remove a file the way process-file cleanup does (trash, then purge) and record it as cleaned.

    ``recorded_owner`` writes a record that names someone other than the file's owner.
    """
    import aiosqlite
    from bowhead_core.artifact_purge import purge_artifacts
    from bowhead_core.sqlite_domains import domain_database_path

    await store.soft_delete(artifact_id, user_id=owner)
    await purge_artifacts(store.db_path, store.backend, [artifact_id], user_id=None)
    async with aiosqlite.connect(domain_database_path(store.db_path, "content")) as db:
        assert await (await db.execute("SELECT 1 FROM artifacts WHERE id = ?", (artifact_id,))).fetchone() is None
        # These stores are built without migrations; the columns are those of migration 0250_process_files.
        await db.execute(
            "CREATE TABLE IF NOT EXISTS process_files (artifact_id TEXT PRIMARY KEY, turn_id TEXT NOT NULL, session_id TEXT,"
            " owner_id TEXT, filename TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL,"
            " result_artifact_id TEXT, purge_after TEXT NOT NULL, cleaned_at TEXT, held_reason TEXT, checked_at TEXT)"
        )
        await db.execute(
            "INSERT INTO process_files (artifact_id, turn_id, session_id, owner_id, filename, reason, purge_after, cleaned_at, held_reason)"
            " VALUES (?, ?, ?, ?, 'sandbox-stdout.txt', 'run_output', '2026-12-06T00:00:00+00:00', '2026-12-07T00:00:00+00:00', ?)",
            (artifact_id, turn_id, session_id, recorded_owner or owner, held_reason),
        )
        await db.commit()


async def test_observation_cannot_bypass_last_dispatch_authorization(assigned_case, monkeypatch):
    from bowhead_core.ordinary_lead_material import OrdinarySkillObserver

    case = assigned_case
    await collect(case, monkeypatch)
    original = OrdinarySkillObserver.invoking

    async def revoke_after_observation(observer, spec, script, inputs, ctx):
        await original(observer, spec, script, inputs, ctx)
        await case.base.sources.instances.upsert(
            user_id=ctx.user_id, name="method", source_type="user_upload", source_path=str(case.root), enabled=False
        )

    monkeypatch.setattr(OrdinarySkillObserver, "invoking", revoke_after_observation)
    assert (await invoke(case))["error_kind"] == "skill_unavailable"
    assert not case.calls


@pytest.mark.parametrize("tool", ["skill_read", "skill_invoke"])
async def test_registered_skill_gate_retains_its_actual_denial(assigned_case, monkeypatch, tool):
    case = assigned_case
    ctx = await collect(case, monkeypatch)
    ctx.skill_runtime_scope = ctx.skill_runtime_grants = None
    ctx.ordinary_call_identity = ("sub_material", "denied-native")
    await case.base.sources.instances.upsert(user_id=ctx.user_id, name="method", source_type="user_upload", source_path=str(case.root), enabled=False)
    arguments = {"name": "method"} if tool == "skill_read" else {"name": "method", "script": "run.py", "input": {}}
    child = await case.registry.execute(tool, arguments, ctx)
    child.call_id = "denied-native"
    assert child.result["error_kind"] == "resource_revoked"
    assert not case.calls
    helper = ToolInvocation("subagent_spawn", {}, result={"subagent_id": "sub_material"}, nested=[child])
    captured = retained_tool_materials(helper, ctx.ordinary_lead_state)
    assert len(captured) == 1 and captured[0]["kind"] == "rejected"
    child.result = {**child.result, "error_kind": "unclassified_failure"}
    with pytest.raises(ValueError):
        retained_tool_materials(helper, ctx.ordinary_lead_state)


async def test_unclassified_read_failure_cannot_be_retained_as_known_rejection(assigned_case, monkeypatch):
    case = assigned_case
    ctx = await collect(case, monkeypatch)

    def interrupted_read(*args):
        raise OSError("Synthetic unclassified storage failure")

    monkeypatch.setattr("bowhead_skill.tools.read_package_file", interrupted_read)
    child = await case.registry.execute("skill_read", {"name": "method", "file": "scripts/run.py"}, ctx)
    child.call_id = ctx.ordinary_call_identity[1]
    assert child.error
    helper = ToolInvocation("subagent_spawn", {}, result={"subagent_id": "sub_material"}, nested=[child])
    with pytest.raises(ValueError):
        retained_tool_materials(helper, ctx.ordinary_lead_state)
    assert not case.calls


@pytest.mark.parametrize("file", ["profit.json", "references/../profit.json", "references/missing.json", "/profit.json", "scripts/run.py"])
async def test_native_bundle_rejection_retains_exact_call_without_executing(assigned_case, monkeypatch, file):
    case = assigned_case
    ctx = await collect(case, monkeypatch)
    arguments = {"name": "method", "file": file}
    child = await case.registry.execute("skill_read", arguments, ctx)
    child.call_id = ctx.ordinary_call_identity[1]
    helper = ToolInvocation("subagent_spawn", {}, result={"subagent_id": "sub_material"}, nested=[child])
    captured = retained_tool_materials(helper, ctx.ordinary_lead_state)
    assert len(captured) == 1
    assert captured[0]["kind"] == ("skill_read" if file == "scripts/run.py" else "rejected")
    assert not case.calls
    if file != "scripts/run.py":
        # A path outside the package is invalid; a path the package lacks is a miss that lists its files.
        assert child.result["error_kind"] == ("invalid_args" if file.startswith("/") else "skill_file_not_found")
        assert "body" not in child.result
    child.arguments = {**arguments, "file": "references/other.json"}
    with pytest.raises(ValueError):
        retained_tool_materials(helper, ctx.ordinary_lead_state)


@pytest.mark.parametrize("change", ["none", "bytes", "disable", "scope", "result", "read_only"])
async def test_native_read_retains_exact_personal_source_and_rechecks_it(assigned_case, monkeypatch, change):
    case = assigned_case
    ctx = await collect(case, monkeypatch)
    arguments = {"name": "method", "args": "audience"}
    ctx._ξ_skill_cache["method|||'audience'"] = {"body": "FOREIGN CACHE"}
    result = await invoke(case, tool="skill_read", args=arguments)
    assert "UPLOADED audience" in result["body"]
    record = ctx.ordinary_lead_state.tool_materials[ctx.ordinary_call_identity]
    assert record["skills"][0]["resource"]["id"] == case.grant.id
    child = ToolInvocation("skill_read", arguments, call_id="read-original", result=result, ended_at="settled")
    helper = ToolInvocation("subagent_spawn", {}, result={"subagent_id": "sub_material"}, nested=[child])
    assert retained_tool_materials(helper, ctx.ordinary_lead_state)[0]["call_id"] == child.call_id
    if change == "bytes":
        (case.root / "asset.bin").write_bytes(b"changed")
    elif change == "disable":
        await case.base.sources.instances.upsert(
            user_id=ctx.user_id, name="method", source_type="user_upload", source_path=str(case.root), enabled=False
        )
    elif change == "scope":
        ctx.workspace_id = "ws_other"
    elif change == "result":
        child.result = {**result, "body": "changed"}
        with pytest.raises(ValueError):
            retained_tool_materials(helper, ctx.ordinary_lead_state)
        return
    elif change == "read_only":
        case.configure(replace(case.grant, permissions=("read",)))
        denied = await invoke(case)
        assert denied.get("ok") is False
        return
    if change == "none":
        await revalidate_skills(ctx, record["skills"])
    else:
        with pytest.raises(ValueError):
            await revalidate_skills(ctx, record["skills"])


async def test_native_read_of_a_windows_line_ending_manifest_is_retained(assigned_case, monkeypatch):
    # The handler reads SKILL.md with universal newlines; the retained record must compare the same text.
    case = assigned_case
    manifest = case.root / "SKILL.md"
    manifest.write_bytes(manifest.read_bytes().replace(b"\n", b"\r\n"))
    ctx = await collect(case, monkeypatch)
    arguments = {"name": "method", "args": "audience"}
    result = await invoke(case, tool="skill_read", args=arguments)
    assert "UPLOADED audience" in result["body"]
    assert "\r" not in result["body"] and "\r" not in result["body_raw"]
    record = ctx.ordinary_lead_state.tool_materials[ctx.ordinary_call_identity]
    await revalidate_skills(ctx, record["skills"])


@pytest.mark.parametrize(
    "tool,change",
    [(tool, change) for tool in ("skill_read", "skill_list") for change in ("upgrade", "disabled", "scope")] + [("skill_read", "pending")],
)
async def test_new_turn_reads_historical_skill_observations_after_upgrade_with_current_authority(assigned_case, monkeypatch, tool, change):
    from bowhead_core.context_dependencies import capture_context_dependencies, validate_context_dependencies

    case = assigned_case
    ctx = await collect(case, monkeypatch)
    if tool == "skill_list":
        ctx.skill_runtime_scope = ctx.skill_runtime_grants = None
    result = await invoke(case, tool=tool, args={"name": "method"} if tool == "skill_read" else {})
    assert result and ctx.ordinary_lead_state.tool_materials
    dependencies = capture_context_dependencies(ctx)
    original = dependencies[0].content
    # Both personal and built-in packages change during an ordinary upgrade.
    (case.root / "asset.bin").write_bytes(b"upgraded personal method")
    (case.base.root / "python_sandbox/scripts/runner.py").write_text("print('upgraded transport')\n")
    with pytest.raises(ValueError):
        await validate_context_dependencies(ctx, dependencies)
    later = await followup_context(ctx, "t_material_followup")
    if change == "disabled":
        await case.base.sources.instances.upsert(
            user_id=ctx.user_id,
            name="method" if tool == "skill_read" else "python_sandbox",
            source_type="user_upload" if tool == "skill_read" else "builtin",
            source_path=str(case.root) if tool == "skill_read" else str(case.base.root / "python_sandbox"),
            enabled=False,
        )
    elif change == "pending":
        await case.base.sources.instances.set_import_status(user_id=ctx.user_id, name="method", import_status="pending", import_report_json="{}")
    elif change == "scope":
        later.workspace_id = "ws_other"
    for read_bytes in (True, False):
        if change == "upgrade":
            await validate_context_dependencies(later, dependencies, read_bytes=read_bytes)
        else:
            with pytest.raises(ValueError):
                await validate_context_dependencies(later, dependencies, read_bytes=read_bytes)
    assert dependencies[0].content == original
    assert not case.calls


@pytest.mark.parametrize("change", ["upgrade", "deny", "disabled", "deleted"])
async def test_historical_team_skill_uses_current_authority_after_approved_revision_changes(assigned_case, monkeypatch, change):
    from bowhead_core.context_dependencies import capture_context_dependencies, validate_context_dependencies
    from bowhead_core.skill_upload import bundle_sha256
    from test_assigned_skill_execution import _team_skill_with

    case = assigned_case
    skill = await _team_skill_with(case)
    ctx = await collect(case, monkeypatch)
    result = await invoke(case, tool="skill_read", args={"name": "method"})
    assert result["body"].strip() == "UPLOADED"
    dependencies = capture_context_dependencies(ctx)
    original = dependencies[0].content
    (case.root / "SKILL.md").write_text("---\nname: method\ndescription: revised approved method\n---\nNEW APPROVED TEXT\n")
    assert await case.base.sources.users.restamp_team_skill_bundle(
        ctx.team_id, skill.id, size_bytes=100, description="Revised approved method", risk_report_json=None, approved_sha256=bundle_sha256(case.root)
    )
    with pytest.raises(ValueError):
        await validate_context_dependencies(ctx, dependencies)
    later = await followup_context(ctx, "t_team_skill_followup")
    if change == "deny":
        await case.base.sources.access.create_or_update_resource_grant(
            team_id=ctx.team_id,
            resource_kind="team_skill",
            resource_id=skill.id,
            principal_type="user",
            principal_id=ctx.user_id,
            permission="use",
            effect="deny",
        )
    elif change == "disabled":
        await case.base.sources.users.update_team_skill_meta(ctx.team_id, skill.id, status="disabled")
    elif change == "deleted":
        await case.base.sources.users.delete_team_skill(ctx.team_id, skill.id)
    for read_bytes in (True, False):
        if change == "upgrade":
            await validate_context_dependencies(later, dependencies, read_bytes=read_bytes)
        else:
            with pytest.raises(ValueError):
                await validate_context_dependencies(later, dependencies, read_bytes=read_bytes)
    assert dependencies[0].content == original
    assert not case.calls


@pytest.mark.parametrize(
    "change",
    [
        "none",
        "script_failure",
        "wrapper_failure",
        "unknown_executor",
        "cleanup",
        "input_bytes",
        "deleted_output",
        "cleaned_output",
        "cleaned_gone",
        "cleaned_other_owner",
        "output_bytes",
        "subprocess",
        "disabled",
        "skill_upgrade",
    ],
)
async def test_sandbox_requires_actual_input_and_settled_executor_output(assigned_case, monkeypatch, change):
    case = assigned_case
    ctx = await collect(case, monkeypatch)
    ctx.skill_runtime_scope = ctx.skill_runtime_grants = None
    ctx.ordinary_call_identity = ("sub_material", "sandbox-original")
    store = ArtifactStore(ctx.session_store.db_path, LocalBackend(case.base.root.parent / "artifacts"))
    await store.initialize()
    ctx.artifact_store = store
    source = await store.put_bytes(
        content=b"synthetic input",
        filename="input.txt",
        mime="text/plain",
        source="python_sandbox",
        created_by=ctx.user_id,
        created_by_turn=ctx.turn_id,
        workspace_id=ctx.workspace_id,
    )
    original = await artifact_evidence(ctx, source.id, output=False)
    output_ids = []

    async def run(spec, *, entry_script, input_data):
        assert spec.name == "python_sandbox" and entry_script == "runner.py"
        assert input_data["inputs"]["source"]["artifact_id"] == source.id
        output = await store.put_bytes(
            content=b"42\n",
            filename="stdout.txt",
            mime="text/plain",
            source="python_sandbox",
            created_by=ctx.user_id,
            created_by_turn=ctx.turn_id,
            workspace_id=ctx.workspace_id,
        )
        output_ids.append(output.id)
        envelope = {
            "ok": True,
            "execution": {
                "contract": "sandbox-execution.v1",
                "id": "bowhead-sandbox-" + "a" * 24,
                "image_id": "sha256:" + "b" * 64,
                "runtime": "runsc",
                "network": "none",
                "settled": True,
            },
            "input_artifacts": [{"key": "source", **{field: original[field] for field in ("artifact_id", "size", "sha256")}}],
            "outputs": [{"artifact_id": output.id, "name": output.filename, "mime": output.mime, "size": output.size, "data_role": "stdout"}],
        }
        if change in {"unknown_executor", "disabled"}:
            envelope.pop("execution")
        elif change == "cleanup":
            envelope["execution"]["settled"] = False
        elif change == "input_bytes":
            envelope["input_artifacts"][0]["sha256"] = "c" * 64
        elif change == "script_failure":
            envelope.update(ok=False, exit_code=1, error="KeyError: missing column", stderr="KeyError: missing column")
        return SimpleNamespace(
            ok=change != "wrapper_failure",
            exit_code=1 if change == "wrapper_failure" else 0,
            stdout="42",
            stderr="Runner failed" if change == "wrapper_failure" else "",
            result_json=envelope,
            outputs=[],
            workdir=None,
            duration_ms=1,
            error="Runner failed" if change == "wrapper_failure" else None,
        )

    monkeypatch.setattr(case.runtime, "run", run)
    if change == "disabled":
        monkeypatch.setenv("FEATURE_CHAT_MULTI_HELPER_QUESTION", "0")
    monkeypatch.setenv("BOWHEAD_SANDBOX_BACKEND", "subprocess" if change == "subprocess" else "executor")
    result = await invoke(case, tool="python_exec", args={"code": "print(42)", "inputs": {"source": {"artifact_id": source.id}}})
    assert result["ok"] is (change not in {"script_failure", "wrapper_failure"})
    assert len(output_ids) == 1
    record = ctx.ordinary_lead_state.tool_materials.get(ctx.ordinary_call_identity)
    if change in {"subprocess", "disabled", "script_failure", "wrapper_failure", "unknown_executor", "cleanup", "input_bytes"}:
        assert record is None
        if change == "script_failure":
            assert result["result_json"]["error"] == "KeyError: missing column"
        return
    assert record is not None and len(record["artifacts"]) == 2
    output = await store.get(output_ids[0])
    assert output.producer_kind == "python_sandbox_stdout_v1"
    if change in {"cleaned_output", "cleaned_gone", "cleaned_other_owner"}:
        # The next day process-file cleanup removes the run's printed output: trash, then purge (§4.1).
        from bowhead_core.context_dependencies import capture_context_dependencies, validate_context_dependencies

        dependencies = capture_context_dependencies(ctx)
        later = await followup_context(ctx, "t_sandbox_followup")
        await remove_by_cleanup(
            store,
            output.id,
            owner=ctx.user_id,
            recorded_owner="u_someone_else" if change == "cleaned_other_owner" else None,
            turn_id=ctx.turn_id,
            session_id=ctx.session_id,
            held_reason="gone" if change == "cleaned_gone" else None,
        )
        if change == "cleaned_output":
            # The saved conversation keeps what the run printed; only a file the owner lost another way refuses it.
            await validate_context_dependencies(later, dependencies)
            await revalidate_tool_materials(ctx, [record])
        else:
            with pytest.raises(ValueError):
                await validate_context_dependencies(later, dependencies)
        return
    if change == "deleted_output":
        await store.soft_delete(output.id, user_id=ctx.user_id)
    elif change == "output_bytes":
        from pathlib import Path

        Path(output.path).write_bytes(b"43\n")
    elif change == "skill_upgrade":
        from bowhead_core.context_dependencies import capture_context_dependencies, validate_context_dependencies

        dependencies = capture_context_dependencies(ctx)
        original_body = dependencies[0].content
        (case.base.root / "python_sandbox/scripts/runner.py").write_text("print('upgraded transport')\n")
        with pytest.raises(ValueError):
            await revalidate_tool_materials(ctx, [record])
        later = await followup_context(ctx, "t_sandbox_followup")
        await validate_context_dependencies(later, dependencies)
        assert dependencies[0].content == original_body
        await store.soft_delete(output.id, user_id=ctx.user_id)
        with pytest.raises(ValueError):
            await validate_context_dependencies(later, dependencies)
        assert len(output_ids) == 1
        return
    if change == "none":
        from bowhead_core import artifact_store as artifact_store_module

        borrowed = []
        borrow = artifact_store_module.open_shared_ctx
        monkeypatch.setattr(artifact_store_module, "open_shared_ctx", lambda *args, **kwargs: borrowed.append(1) or borrow(*args, **kwargs))
        await revalidate_tool_materials(ctx, [record])
        # The input and the output are looked up on one store connection, not one each.
        assert len(borrowed) == 1
    else:
        with pytest.raises(ValueError):
            await revalidate_tool_materials(ctx, [record])


@pytest.mark.parametrize("degraded", [False, True])
async def test_native_list_only_retains_complete_source_observations(assigned_case, monkeypatch, degraded):
    case = assigned_case
    ctx = await collect(case, monkeypatch)
    ctx.skill_runtime_scope = ctx.skill_runtime_grants = None
    ctx.ordinary_call_identity = ("sub_material", "list-original")
    if degraded:

        async def unavailable(**kwargs):
            raise RuntimeError("Synthetic unavailable inventory")

        monkeypatch.setattr(case.base.sources.instances, "list_for_user", unavailable)
    result = await invoke(case, tool="skill_list", args={})
    assert isinstance(result, list) and result
    record = ctx.ordinary_lead_state.tool_materials.get(ctx.ordinary_call_identity)
    if degraded:
        assert record is None
    else:
        assert len(record["skills"]) == len(result)
        await revalidate_skills(ctx, record["skills"])


@pytest.mark.parametrize("change", ["none", "reorder", "delete", "delete_restore", "owner", "other_canvas", "oversized_unicode"])
async def test_canvas_freezes_full_ledger_and_owned_projection(assigned_case, monkeypatch, change):
    ctx = await collect(assigned_case, monkeypatch)
    store = CanvasStore(ctx.session_store.db_path)
    await store.initialize()
    ctx.canvas_store = store
    canvas = await store.ensure_canvas(session_id=ctx.session_id, workspace_id=ctx.workspace_id, user_id=ctx.user_id)
    first = await store.append_section(canvas_id=canvas.id, kind="markdown", payload={"text": "First synthetic result"}, by_turn_id=ctx.turn_id)
    second = await store.append_section(canvas_id=canvas.id, kind="markdown", payload={"text": "Second synthetic result"}, by_turn_id=ctx.turn_id)
    saved = await canvas_evidence(ctx)
    if change == "reorder":
        await store.reorder_sections(canvas_id=canvas.id, ordered_ids=[second.id, first.id], by_turn_id="t_competing")
    elif change in {"delete", "delete_restore"}:
        await store.delete_section(canvas_id=canvas.id, section_id=second.id, by_turn_id="t_competing")
        if change == "delete_restore":
            await store.append_section(canvas_id=canvas.id, kind="markdown", payload=second.payload, by_turn_id="t_competing")
    elif change == "owner":
        ctx.user_id = "u_other"
    elif change == "other_canvas":
        other = await store.ensure_canvas(session_id="s_other", workspace_id=ctx.workspace_id, user_id=ctx.user_id)
        await store.append_section(canvas_id=other.id, kind="markdown", payload={"text": "Elsewhere"}, by_turn_id=ctx.turn_id)
    elif change == "oversized_unicode":
        await store.append_section(
            canvas_id=canvas.id, kind="markdown", payload={"text": "\N{CJK UNIFIED IDEOGRAPH-6570}" * 800_000}, by_turn_id=ctx.turn_id
        )
    if change in {"owner", "other_canvas", "oversized_unicode"}:
        with pytest.raises(ValueError):
            await canvas_evidence(ctx)
    else:
        assert (await canvas_evidence(ctx) == saved) is (change == "none")


@pytest.mark.parametrize(
    "reference", ["identifiers", "newline", "chinese", "url", "unknown_newline", "unknown_chinese", "unknown_field", "other_space", "legacy"]
)
async def test_canvas_artifact_tokens_preserve_identifiers_and_real_authority(assigned_case, monkeypatch, reference):
    from bowhead_core.ordinary_lead_continuation import OrdinaryContinuationUnavailable

    ctx = await collect(assigned_case, monkeypatch)
    artifacts = ArtifactStore(ctx.session_store.db_path, LocalBackend(assigned_case.base.root / "canvas-token-artifacts"))
    await artifacts.initialize()
    ctx.artifact_store = artifacts
    ctx.canvas_store = CanvasStore(ctx.session_store.db_path)
    await ctx.canvas_store.initialize()
    canvas = await ctx.canvas_store.ensure_canvas(session_id=ctx.session_id, workspace_id=ctx.workspace_id, user_id=ctx.user_id)
    artifact = await artifacts.put_bytes(
        content=b"Observed native output.",
        filename="output.txt",
        mime="text/plain",
        source="python_sandbox",
        created_by=ctx.user_id,
        workspace_id="ws_other" if reference == "other_space" else ctx.workspace_id,
        session_id=ctx.session_id,
        created_by_turn=ctx.turn_id,
    )
    identity = "art_000000000000" if reference.startswith("unknown") else artifact.id
    text = {
        "newline": "\n" + identity,
        "unknown_newline": "\n" + identity,
        "chinese": "\N{CJK UNIFIED IDEOGRAPH-8BFB}\N{CJK UNIFIED IDEOGRAPH-53D6}" + identity + "\N{IDEOGRAPHIC FULL STOP}",
        "unknown_chinese": "\N{CJK UNIFIED IDEOGRAPH-8BFB}\N{CJK UNIFIED IDEOGRAPH-53D6}" + identity,
        "url": f"[Output](http://example.test/api/v1/files/{identity})",
    }.get(reference, "")
    payload = {
        "code": "per_slide_chart_counts = [0, 1, 2]\nnative_chart_shapes_total = 8\n" + text,
        "stdout_preview": "per_slide_chart_counts",
        "sql": "native_chart_shapes_total",
        "artifact_id": identity if reference == "unknown_field" else artifact.id,
    }
    await ctx.canvas_store.append_section(canvas_id=canvas.id, kind="code_block", payload=payload, by_turn_id=ctx.turn_id)
    contract = "ordinary-lead-loop.v14" if reference == "legacy" else "ordinary-lead-loop.v15"
    if reference.startswith("unknown") or reference in {"other_space", "legacy"}:
        with pytest.raises(OrdinaryContinuationUnavailable):
            await canvas_evidence(ctx, contract=contract)
    else:
        saved = await canvas_evidence(ctx, contract=contract)
        assert [item["artifact_id"] for item in saved["artifacts"]] == [artifact.id]
        assert await canvas_evidence(ctx, contract=contract) == saved
