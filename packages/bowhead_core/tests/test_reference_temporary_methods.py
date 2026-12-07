"""Explicit method text is task input, without changing the Agent's grants."""

import json
import sqlite3
import zipfile
from dataclasses import replace
from importlib import import_module
from io import BytesIO
from types import SimpleNamespace
from uuid import uuid4

import pytest
import respx
from bowhead_core.artifact_store import ArtifactStore, LocalBackend
from bowhead_core.chat_references import InputDocument
from bowhead_core.skill_instance_store import SkillInstanceStore
from bowhead_core.skill_reference_metadata import build_builtin_skill_metadata
from bowhead_core.skill_upload import MAX_SKILL_SIZE
from bowhead_core.subagent import PROFILES, UNRETURNED_WORK_NOTE
from bowhead_core.uploaded_skill_reference_metadata import build_uploaded_skill_metadata
from bowhead_gateway.routes import skills as skill_routes
from test_reference_http_start import answer_response, enable_lead_writer, payload, rows, settled
from test_reference_http_start import http_start as http_start
from test_reference_http_start import prohibit_unmocked_network as prohibit_unmocked_network
from test_reference_http_start import receiver_case as receiver_case
from test_reference_http_start import start_case as start_case
from test_skill_extension_runtime import tool_response
from test_skill_read_receiver_integration import package

from bowhead_skill import SkillCatalog

pytestmark = [
    pytest.mark.integration,
    pytest.mark.asyncio,
    pytest.mark.parametrize("start_case", ["team"], indirect=True),
]


@pytest.mark.parametrize("receiver_case", ["admission"], indirect=True)
async def test_uploaded_full_size_skill_reaches_ordinary_chat_and_an_explicit_agent(http_start, tmp_path, monkeypatch):
    case = http_start
    enable_lead_writer(case, monkeypatch)
    monkeypatch.setitem(PROFILES, "lead", replace(PROFILES["lead"], tool_whitelist=("skill_read",)))
    monkeypatch.setenv("FEATURE_CHAT_REFERENCE_LEAD_DELEGATION", "0")
    monkeypatch.chdir(tmp_path)
    migration = import_module("bowhead_core.migrations.versions.0229_turn_selected_skills")
    with sqlite3.connect(case.path) as db:
        for statement in migration._DDL:
            db.execute(statement)
    catalog = SkillCatalog(roots=[case.fixture.root])
    instances = SkillInstanceStore(case.path)
    case.app.include_router(skill_routes.router, prefix="/api/v1/skills")
    case.app.state.skill_catalog = catalog
    case.app.state.skill_instance_store = instances
    case.app.state.orchestrator.skill_catalog = catalog
    case.app.state.orchestrator.skill_instance_store = instances
    artifacts = ArtifactStore(str(case.path), LocalBackend(tmp_path / "artifacts"))
    case.app.state.artifact_store = artifacts
    case.app.state.orchestrator.artifact_store = artifacts

    name = "large-bundle"
    method = "Use the uploaded method to check the quarterly totals."
    manifest = f"---\nname: {name}\ndescription: Quarterly checks\n---\n{method}\n".encode()
    sample = b"Reference totals: 17."
    other_entries = {f"references/sample-{index:04d}.txt": sample for index in range(1100)}
    buffer = BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("SKILL.md", manifest)
        for path, data in other_entries.items():
            archive.writestr(path, data)
        archive.writestr("assets/template.bin", b"a" * (MAX_SKILL_SIZE - len(manifest) - len(sample) * len(other_entries)))

    reference_content_type = case.client.headers.pop("Content-Type")
    try:
        uploaded = await case.client.post("/api/v1/skills/upload", files={"file": ("large.zip", buffer.getvalue(), "application/zip")})
    finally:
        case.client.headers["Content-Type"] = reference_content_type
    assert uploaded.status_code == 201, uploaded.text
    assert uploaded.json()["size_bytes"] == MAX_SKILL_SIZE
    assert uploaded.json()["import_status"] is None, uploaded.text
    index = await build_uploaded_skill_metadata(case.path)
    case.app.state.uploaded_skill_reference_metadata = SimpleNamespace(current=lambda: index)
    item = next(item for item in index.items if item.name == name)
    selected = {"kind": "skill", "source_kind": "user", "id": item.id, "version": item.revision}

    ordinary = {
        "workspace_id": case.fixture.scope.workspace_id,
        "message": f"/{name} Check the totals.",
        "selected_skills": [selected],
        "client_submission_id": str(uuid4()),
        "submission_kind": "start",
        "submission_contract_version": "chat-submit.v1",
        "model_control_batch": "a",
        "planning_mode": "off",
    }
    explicit = payload(case, skills=False)
    agent = next(node["resource"] for node in explicit["input_document"]["nodes"] if node.get("resource", {}).get("kind") == "agent")
    for selected_refs in ([], [agent]):
        listing = await case.client.post(
            "/api/v1/chat/references/catalog",
            headers={"Content-Type": "application/json"},
            json={"workspace_id": case.fixture.scope.workspace_id, "trigger": "/", "query": name, "selected_refs": selected_refs},
        )
        assert listing.status_code == 200, listing.text
        (choice,) = [item for group in listing.json()["groups"] for item in group["items"] if item.get("resource") == selected]
        assert choice["availability"] != "unavailable", choice
    explicit["input_document"]["nodes"].append({"type": "reference", "node_id": str(uuid4()), "resource": selected, "label": name, "parameters": {}})
    explicit["message"] = InputDocument.model_validate(explicit["input_document"]).display_text()

    for body, content_type in ((ordinary, "application/json"), (explicit, None)):
        requests = []

        def respond(request, requests=requests):
            model_payload = json.loads(request.content)
            requests.append(model_payload)
            if len(requests) == 1:
                return tool_response("skill_read", {"name": name, "file": "references/sample-1099.txt"}, stream=bool(model_payload.get("stream")))
            return answer_response(request)

        with respx.mock(assert_all_called=False) as mock:
            mock.post(url__regex=r"https://api\..*").mock(side_effect=respond)
            response = await case.client.post("/api/v1/chat/send", json=body, headers={"Content-Type": content_type} if content_type else None)
            assert response.status_code == 200, response.text
            turn_id = response.json()["turn_id"]
            await settled(turn_id)
            turn = await case.fixture.case.store.get_turn(turn_id)
            assert turn.status == "completed", turn.error_kind
            assert method in json.dumps(requests[0])
            assert any(
                sample.decode() in message["content"] for request in requests[1:] for message in request["messages"] if message.get("role") == "tool"
            ), requests[1:]


@pytest.mark.parametrize("receiver_case", ["admission"], indirect=True)
@pytest.mark.parametrize("receiver_kind", ["team", "ordinary_system", "production_system"])
async def test_unconfigured_standalone_method_reaches_the_exact_agent_without_assignment(http_start, receiver_kind):
    case = http_start
    name = "temporary_method"
    method = package(case.fixture.root, name, ordinary=True, executable=True)
    index = build_builtin_skill_metadata(builtin_root=case.fixture.root)
    case.fixture.sources.builtin_index = lambda: index
    case.app.state.builtin_skill_reference_metadata = index
    await case.fixture.sources.prepare(method, scope=case.fixture.scope)
    body = payload(case, skills=False)
    agent = next(node["resource"] for node in body["input_document"]["nodes"] if node["type"] == "reference")
    if receiver_kind in {"ordinary_system", "production_system"}:
        from types import SimpleNamespace

        from bowhead_core.system_agent_reference_metadata import build_system_agent_reference_metadata

        if receiver_kind == "production_system":
            from bowhead_core.agents.registry import AgentRegistry

            case.app.state.orchestrator.subagent_runner._registry = AgentRegistry.bootstrap()
        index_system = await build_system_agent_reference_metadata(case.path, case.app.state.orchestrator.subagent_runner)
        case.app.state.system_agent_reference_metadata = SimpleNamespace(current=lambda: index_system)
        discovered = await case.client.post(
            "/api/v1/chat/references/catalog",
            headers={"Content-Type": "application/json"},
            json={"workspace_id": case.fixture.scope.workspace_id, "trigger": "@"},
        )
        system = [item for group in discovered.json()["groups"] if group["id"] == "system_agents" for item in group["items"]]
        agent = next(item["resource"] for item in system if item["id"] == "system:compute")
        next(node for node in body["input_document"]["nodes"] if node["type"] == "reference")["resource"] = agent
    else:
        with sqlite3.connect(case.path) as db:
            (definition_before,) = db.execute("SELECT definition_json FROM team_subagent_revision WHERE id=?", (agent["version"],)).fetchone()
        if case.fixture.mode == "admission":
            assert "runtime_extensions" not in json.loads(definition_before)
    catalog = await case.client.post(
        "/api/v1/chat/references/catalog",
        headers={"Content-Type": "application/json"},
        json={"workspace_id": case.fixture.scope.workspace_id, "trigger": "/", "query": name, "selected_refs": [agent]},
    )
    assert catalog.status_code == 200, catalog.text
    (item,) = [item for group in catalog.json()["groups"] for item in group["items"] if item.get("resource") == method.model_dump(mode="json")]
    assert item["availability"] == "readonly_extension" and item["reason_code"] is None
    reverse = await case.client.post(
        "/api/v1/chat/references/catalog",
        headers={"Content-Type": "application/json"},
        json={"workspace_id": case.fixture.scope.workspace_id, "trigger": "@", "selected_refs": [item["resource"]]},
    )
    receiver_item = next(i for g in reverse.json()["groups"] for i in g["items"] if i.get("resource") == agent)
    assert receiver_item["availability"] == "baseline"
    body["input_document"]["nodes"].append(
        {"type": "reference", "node_id": str(uuid4()), "resource": item["resource"], "label": item["label"], "parameters": {}}
    )
    body["message"] = InputDocument.model_validate(body["input_document"]).display_text()
    requests = []

    def respond(request):
        requests.append(json.loads(request.content))
        return answer_response(request)

    with respx.mock(assert_all_called=False) as mock:
        mock.post(url__regex=r"https://api\..*").mock(side_effect=respond)
        accepted = await case.client.post("/api/v1/chat/send", json=body)
        assert accepted.status_code == 200, accepted.text
        await settled(accepted.json()["turn_id"])
        duplicate = await case.client.post("/api/v1/chat/send", json=body)
        assert duplicate.status_code == 200 and duplicate.json()["turn_id"] == accepted.json()["turn_id"]
    turn = await case.fixture.case.store.get_turn(accepted.json()["turn_id"])
    assert turn.status == "completed", turn.error_kind
    assert len(requests) == 1
    assert "BASELINE_SOP_" + name in json.dumps(requests)
    assert "fixture script must never run" not in json.dumps(requests)
    (execution,) = rows(case, "turn_agent_execution")
    assert (execution["agent_id"], execution["revision_ref"]) == (agent["id"], agent["version"])
    if receiver_kind == "production_system":
        with sqlite3.connect(case.path) as db:
            (raw,) = db.execute("SELECT descriptor_json FROM system_agent_revision_behavior WHERE revision_id=?", (agent["version"],)).fetchone()
        assert json.loads(raw)["verification_state"] == "blocked"
    if receiver_kind == "team":
        with sqlite3.connect(case.path) as db:
            (definition_after,) = db.execute("SELECT definition_json FROM team_subagent_revision WHERE id=?", (agent["version"],)).fetchone()
        assert definition_after == definition_before


@pytest.mark.parametrize("receiver_case", ["admission"], indirect=True)
@pytest.mark.parametrize("edited", [False, True])
async def test_system_receiver_reads_the_selected_version_of_its_method(http_start, edited, monkeypatch):
    """A context-only system receiver reads the selected package, not whatever has that name now."""
    from types import SimpleNamespace

    from bowhead_core.system_agent_reference_metadata import build_system_agent_reference_metadata
    from test_skill_extension_runtime import tool_response

    case = http_start
    # The fixture's installed Skills stand in for the built-in catalog, which the orchestrator
    # hands to every Turn context as the Skill tools see it (main.py).
    monkeypatch.setattr("bowhead_core.ordinary_lead_material.builtin_catalog_dir", lambda: case.fixture.root)
    name = "temporary_method"
    method = package(case.fixture.root, name, ordinary=True, executable=True)
    monkeypatch.setattr(case.app.state.orchestrator, "skill_catalog", SkillCatalog(roots=[case.fixture.root]), raising=False)
    index = build_builtin_skill_metadata(builtin_root=case.fixture.root)
    case.fixture.sources.builtin_index = lambda: index
    case.app.state.builtin_skill_reference_metadata = index
    await case.fixture.sources.prepare(method, scope=case.fixture.scope)
    body = payload(case, skills=False)
    system_index = await build_system_agent_reference_metadata(case.path, case.app.state.orchestrator.subagent_runner)
    case.app.state.system_agent_reference_metadata = SimpleNamespace(current=lambda: system_index)
    discovered = await case.client.post(
        "/api/v1/chat/references/catalog",
        headers={"Content-Type": "application/json"},
        json={"workspace_id": case.fixture.scope.workspace_id, "trigger": "@"},
    )
    agent = next(
        item["resource"]
        for group in discovered.json()["groups"]
        if group["id"] == "system_agents"
        for item in group["items"]
        if item["id"] == "system:compute"
    )
    next(node for node in body["input_document"]["nodes"] if node["type"] == "reference")["resource"] = agent
    body["input_document"]["nodes"].append(
        {"type": "reference", "node_id": str(uuid4()), "resource": method.model_dump(mode="json"), "label": "Temporary method", "parameters": {}}
    )
    body["message"] = InputDocument.model_validate(body["input_document"]).display_text()
    requests = []

    def respond(request):
        sent = json.loads(request.content)
        requests.append(sent)
        if len(requests) == 1:
            if edited:
                # The package changes after the selection was admitted, before the receiver reads it.
                (case.fixture.root / name / "references/guide.md").write_text("CHANGED_GUIDE")
            return tool_response("skill_read", {"name": name, "file": "references/guide.md"}, stream=bool(sent.get("stream")))
        return answer_response(request)

    with respx.mock(assert_all_called=False) as mock:
        mock.post(url__regex=r"https://api\..*").mock(side_effect=respond)
        accepted = await case.client.post("/api/v1/chat/send", json=body)
        assert accepted.status_code == 200, accepted.text
        await settled(accepted.json()["turn_id"])
    assert (await case.fixture.case.store.get_turn(accepted.json()["turn_id"])).status == "completed"
    (tool_message,) = [message for message in requests[1]["messages"] if message.get("role") == "tool"]
    if edited:
        assert "selected_skill_changed" in tool_message["content"] and "CHANGED_GUIDE" not in tool_message["content"]
    else:
        assert "BASELINE_GUIDE_" + name in tool_message["content"]


def standalone_request(case, *, ordinary=True, children=()):
    method = package(case.fixture.root, "temporary_method", children, ordinary=ordinary, executable=True)
    index = build_builtin_skill_metadata(builtin_root=case.fixture.root)
    case.fixture.sources.builtin_index = lambda: index
    case.app.state.builtin_skill_reference_metadata = index
    body = payload(case, skills=False)
    body["input_document"]["nodes"].append(
        {"type": "reference", "node_id": str(uuid4()), "resource": method.model_dump(mode="json"), "label": "Temporary method", "parameters": {}}
    )
    body["message"] = InputDocument.model_validate(body["input_document"]).display_text()
    return method, body


@pytest.mark.parametrize("receiver_case", ["admission"], indirect=True)
async def test_temporary_method_without_mention_uses_the_existing_receiver_selection(http_start):
    case = http_start
    method, body = standalone_request(case)
    body["input_document"]["nodes"] = [node for node in body["input_document"]["nodes"] if node.get("resource", {}).get("kind") != "agent"]
    body["message"] = InputDocument.model_validate(body["input_document"]).display_text()
    catalog = await case.client.post(
        "/api/v1/chat/references/catalog",
        headers={"Content-Type": "application/json"},
        json={"workspace_id": case.fixture.scope.workspace_id, "trigger": "/", "query": "temporary_method"},
    )
    item = next(item for group in catalog.json()["groups"] for item in group["items"] if item.get("resource") == method.model_dump(mode="json"))
    assert item["availability"] == "readonly_extension"
    requests = []

    def respond(request):
        requests.append(json.loads(request.content))
        return answer_response(request)

    with respx.mock() as mock:
        mock.post(url__regex=r"https://api\..*").mock(side_effect=respond)
        response = await case.client.post("/api/v1/chat/send", json=body)
        assert response.status_code == 200, response.text
        await settled(response.json()["turn_id"])
    assert (await case.fixture.case.store.get_turn(response.json()["turn_id"])).status == "completed"
    (binding,) = rows(case, "turn_agent_binding")
    assert binding["binding_source"] == "lead"
    assert "BASELINE_SOP_temporary_method" in json.dumps(requests)


@pytest.mark.parametrize("receiver_case", ["admission"], indirect=True)
async def test_lead_delegation_preserves_ordinary_system_authority_with_temporary_method(http_start, monkeypatch):
    from types import SimpleNamespace

    from bowhead_core.system_agent_reference_metadata import build_system_agent_reference_metadata
    from test_reference_http_start import enable_lead_writer
    from test_skill_extension_runtime import tool_response

    case = http_start
    enable_lead_writer(case, monkeypatch)
    from bowhead_core.agents.registry import AgentRegistry

    case.app.state.orchestrator.subagent_runner._registry = AgentRegistry.bootstrap()
    _, body = standalone_request(case)
    system_index = await build_system_agent_reference_metadata(case.path, case.app.state.orchestrator.subagent_runner)
    case.app.state.system_agent_reference_metadata = SimpleNamespace(current=lambda: system_index)
    catalog = await case.client.post(
        "/api/v1/chat/references/catalog",
        headers={"Content-Type": "application/json"},
        json={"workspace_id": case.fixture.scope.workspace_id, "trigger": "@"},
    )
    system = [item for group in catalog.json()["groups"] if group["id"] == "system_agents" for item in group["items"]]
    agent = next(item for item in system if item["id"] == "system:compute")
    next(node for node in body["input_document"]["nodes"] if node.get("resource", {}).get("kind") == "agent")["resource"] = agent["resource"]
    body["message"] = InputDocument.model_validate(body["input_document"]).display_text()
    requests = []

    def respond(request):
        body_request = json.loads(request.content)
        requests.append(body_request)
        if len(requests) == 1:
            return tool_response(
                "subagent_spawn",
                {"profile": "compute", "task": "Apply the selected method", "delegation_role": "primary", "required_source_urls": []},
                stream=body_request.get("stream", False),
            )
        return answer_response(request)

    with respx.mock(assert_all_called=False) as mock:
        mock.post(url__regex=r"https://api\..*").mock(side_effect=respond)
        response = await case.client.post("/api/v1/chat/send", json=body)
        assert response.status_code == 200, response.text
        await settled(response.json()["turn_id"])
    assert (await case.fixture.case.store.get_turn(response.json()["turn_id"])).status == "completed"
    assert len(requests) >= 2 and "BASELINE_SOP_temporary_method" in json.dumps(requests[1])


@pytest.mark.parametrize("receiver_case", ["admission_extension_wildcard"], indirect=True)
async def test_plain_method_can_use_task_authority_when_an_older_published_selector_also_matches(http_start):
    import yaml
    from bowhead_core.skill_upload import bundle_sha256
    from bowhead_skill.loader import split_skill_markdown

    case = http_start
    path = case.fixture.root / "optional_method" / "SKILL.md"
    header, _ = split_skill_markdown(path.read_text())
    metadata = yaml.safe_load(header)
    del metadata["read_only_entry"]
    path.write_text("---\n" + yaml.safe_dump(metadata) + "---\nPLAIN_METHOD_BODY")
    method = case.fixture.optional.model_copy(update={"version": "sha256:" + bundle_sha256(path.parent)})
    index = build_builtin_skill_metadata(builtin_root=case.fixture.root)
    case.fixture.sources.builtin_index = lambda: index
    case.app.state.builtin_skill_reference_metadata = index
    body = payload(case, skills=False)
    body["input_document"]["nodes"].append(
        {"type": "reference", "node_id": str(uuid4()), "resource": method.model_dump(mode="json"), "label": "Method", "parameters": {}}
    )
    body["message"] = InputDocument.model_validate(body["input_document"]).display_text()
    agent = next(node["resource"] for node in body["input_document"]["nodes"] if node.get("resource", {}).get("kind") == "agent")
    catalog = await case.client.post(
        "/api/v1/chat/references/catalog",
        headers={"Content-Type": "application/json"},
        json={"workspace_id": case.fixture.scope.workspace_id, "trigger": "/", "query": "optional_method", "selected_refs": [agent]},
    )
    item = next(item for group in catalog.json()["groups"] for item in group["items"] if item.get("resource") == method.model_dump(mode="json"))
    assert item["availability"] == "readonly_extension"
    requests = []

    def respond(request):
        requests.append(json.loads(request.content))
        return answer_response(request)

    with respx.mock() as mock:
        mock.post(url__regex=r"https://api\..*").mock(side_effect=respond)
        response = await case.client.post("/api/v1/chat/send", json=body)
        assert response.status_code == 200, response.text
        await settled(response.json()["turn_id"])
    assert (await case.fixture.case.store.get_turn(response.json()["turn_id"])).status == "completed"
    assert "PLAIN_METHOD_BODY" in json.dumps(requests)


@pytest.mark.parametrize("receiver_case", ["admission_unused_invoke"], indirect=True)
async def test_temporary_method_does_not_grant_scripts_and_preserves_the_original_invoke(http_start, monkeypatch):
    from types import SimpleNamespace

    from test_skill_extension_runtime import tool_response

    from bowhead_skill import SkillRuntime

    case = http_start
    _, body = standalone_request(case)
    calls, requests = [], []

    async def run(runtime, spec, **kwargs):
        calls.append(spec.name)
        return SimpleNamespace(
            ok=True, exit_code=0, stdout="CALCULATED 42", stderr="", result_json={"answer": 42}, outputs=[], workdir=None, duration_ms=1, error=None
        )

    monkeypatch.setattr(SkillRuntime, "run", run)

    def respond(request):
        sent = json.loads(request.content)
        requests.append(sent)
        if len(requests) <= 2:
            name = "temporary_method" if len(requests) == 1 else "unused"
            return tool_response("skill_invoke", {"name": name, "script": "runner.py", "input": {}}, stream=sent.get("stream", False))
        return answer_response(request)

    with respx.mock() as mock:
        mock.post(url__regex=r"https://api\..*").mock(side_effect=respond)
        accepted = await case.client.post("/api/v1/chat/send", json=body)
        assert accepted.status_code == 200, accepted.text
        await settled(accepted.json()["turn_id"])
    assert (await case.fixture.case.store.get_turn(accepted.json()["turn_id"])).status == "completed"
    assert calls == ["unused"]
    # A prose ending after successful Tool work gets one runtime note and one more model
    # call (ce9390072); the same prose answer then ends the run.
    assert len(requests) == 4
    assert "reading only" in json.dumps(requests[1])
    assert "CALCULATED 42" in json.dumps(requests[2])
    assert any(UNRETURNED_WORK_NOTE in (message.get("content") or "") for message in requests[3]["messages"])
    assert all(json.loads(row["policy_check_json"])["schema_version"] == 3 for row in rows(case, "chat_reference_extension_checks"))


@pytest.mark.parametrize("receiver_case", ["admission"], indirect=True)
@pytest.mark.parametrize("change", ["revoked", "stale_version", "implicit_dependency", "missing_guard", "wrong_space"])
async def test_temporary_method_cannot_bypass_existing_source_and_admission_fences(http_start, monkeypatch, change):
    from test_reference_http_start import acceptance_counts, deny_skill

    case = http_start
    children = (package(case.fixture.root, "unselected_child"),) if change == "implicit_dependency" else ()
    method, body = standalone_request(case, ordinary=not children, children=children)
    if change == "revoked":
        monkeypatch.setenv("BOWHEAD_RESOURCE_GRANTS_ENFORCE", "0")
        deny_skill(case, "temporary_method")
    elif change == "stale_version":
        body["input_document"]["nodes"][-1]["resource"]["version"] = "sha256:" + "f" * 64
    elif change == "missing_guard":
        with sqlite3.connect(case.path) as db:
            db.execute("DROP TRIGGER trg_reference_method_composition")
    elif change == "wrong_space":
        body["workspace_id"] = "ws_unavailable"
    before = acceptance_counts(case)
    response = await case.client.post("/api/v1/chat/send", json=body)
    assert response.status_code in {403, 404, 409}, response.text
    assert acceptance_counts(case) == before
    assert not rows(case, "chat_reference_model_invocations")


@pytest.mark.parametrize("receiver_case", ["admission"], indirect=True)
@pytest.mark.parametrize("routing", ["complete", "truncated", "invalid", "unavailable", "length_complete"])
async def test_automatic_selection_uses_the_same_production_descriptor_eligibility(http_start, routing):
    from types import SimpleNamespace

    import httpx2
    from bowhead_core.agents.registry import AgentRegistry
    from bowhead_core.system_agent_reference_metadata import build_system_agent_reference_metadata

    case = http_start
    from bowhead_router import AgentBinding

    case.app.state.orchestrator.router.bind(AgentBinding(agent_type="lead", primary=("primary", "large")))
    case.app.state.orchestrator.router.bind(AgentBinding(agent_type="compute", primary=("primary", "large")))
    _, body = standalone_request(case)
    body["input_document"]["nodes"] = [n for n in body["input_document"]["nodes"] if n.get("resource", {}).get("kind") != "agent"]
    body["message"] = InputDocument.model_validate(body["input_document"]).display_text()
    registry = AgentRegistry.bootstrap()
    case.app.state.orchestrator.multi_agent_registry = registry
    case.app.state.orchestrator.subagent_runner._registry = registry
    system_index = await build_system_agent_reference_metadata(case.path, case.app.state.orchestrator.subagent_runner)
    case.app.state.system_agent_reference_metadata = SimpleNamespace(current=lambda: system_index)
    catalog = await case.client.post(
        "/api/v1/chat/references/catalog",
        headers={"Content-Type": "application/json"},
        json={"workspace_id": case.fixture.scope.workspace_id, "trigger": "@"},
    )
    agent = next(item for group in catalog.json()["groups"] for item in group["items"] if item.get("id") == "system:compute")
    requests = []

    def respond(request):
        sent = json.loads(request.content)
        requests.append(sent)
        if len(requests) == 1:
            if routing == "unavailable":
                return httpx2.Response(400, json={"error": {"message": "Synthetic upstream rejection", "type": "invalid_request_error"}})
            choices = json.loads(sent["messages"][-1]["content"])["candidates"]
            selected = next(item["candidate_index"] for item in choices if item["name"] == agent["label"])
            return httpx2.Response(
                200,
                json={
                    "choices": [
                        {
                            "message": {
                                "role": "assistant",
                                "content": "not-json"
                                if routing == "invalid"
                                else '{"candidate_index":'
                                if routing == "truncated"
                                else json.dumps({"candidate_index": selected}),
                            },
                            "finish_reason": "length" if routing in {"truncated", "length_complete"} else "stop",
                        }
                    ],
                    "usage": {"prompt_tokens": 20, "completion_tokens": 5},
                },
            )
        return answer_response(request)

    from test_reference_http_start import acceptance_counts

    before = acceptance_counts(case)
    with respx.mock() as mock:
        mock.post(url__regex=r"https://api\..*").mock(side_effect=respond)
        accepted = await case.client.post("/api/v1/chat/send", json=body)
        if routing not in {"complete", "length_complete"}:
            assert accepted.status_code == 409, accepted.text
            assert accepted.json()["detail"]["error"] == {"code": "reference_receiver_selection_failed", "admission": "not_started"}
            assert acceptance_counts(case) == before
            assert len(requests) == 1
            return
        assert accepted.status_code == 200, accepted.text
        await settled(accepted.json()["turn_id"])
    turn = await case.fixture.case.store.get_turn(accepted.json()["turn_id"])
    assert turn.status == "completed", turn.error_kind
    assert len(requests) >= 2 and "BASELINE_SOP_temporary_method" in json.dumps(requests[1])
    assert len(rows(case, "chat_reference_model_invocations")) == 1
    (binding,) = rows(case, "turn_agent_binding")
    assert binding["binding_source"] == "lead" and binding["requested_agent_id"] == "system:compute"


@pytest.mark.parametrize("receiver_case", ["admission_unused_invoke"], indirect=True)
async def test_temporary_method_cannot_hide_a_missing_original_baseline_package(http_start):
    import shutil

    from test_reference_http_start import acceptance_counts

    case = http_start
    method, body = standalone_request(case)
    agent = next(n["resource"] for n in body["input_document"]["nodes"] if n.get("resource", {}).get("kind") == "agent")
    shutil.rmtree(case.fixture.root / "unused")
    index = build_builtin_skill_metadata(builtin_root=case.fixture.root)
    case.fixture.sources.builtin_index = lambda: index
    case.app.state.builtin_skill_reference_metadata = index
    catalog = await case.client.post(
        "/api/v1/chat/references/catalog",
        headers={"Content-Type": "application/json"},
        json={"workspace_id": case.fixture.scope.workspace_id, "trigger": "/", "query": "temporary_method", "selected_refs": [agent]},
    )
    item = next(item for group in catalog.json()["groups"] for item in group["items"] if item.get("resource") == method.model_dump(mode="json"))
    assert item["availability"] == "unavailable"
    before = acceptance_counts(case)
    denied = await case.client.post("/api/v1/chat/send", json=body)
    assert denied.status_code == 409
    assert acceptance_counts(case) == before
    assert not rows(case, "chat_reference_model_invocations")


@pytest.mark.parametrize("receiver_case", ["admission"], indirect=True)
async def test_production_system_method_keeps_its_descriptor_and_original_question_resume(http_start, monkeypatch):
    from types import SimpleNamespace

    from bowhead_core.agents.registry import AgentRegistry
    from bowhead_core.system_agent_reference_metadata import build_system_agent_reference_metadata
    from test_reference_http_start import test_lead_delegation_http_question_resumes_the_original_execution as original_question_flow

    case = http_start
    _, body = standalone_request(case)
    case.app.state.orchestrator.subagent_runner._registry = AgentRegistry.bootstrap()
    index = await build_system_agent_reference_metadata(case.path, case.app.state.orchestrator.subagent_runner)
    case.app.state.system_agent_reference_metadata = SimpleNamespace(current=lambda: index)
    catalog = await case.client.post(
        "/api/v1/chat/references/catalog",
        headers={"Content-Type": "application/json"},
        json={"workspace_id": case.fixture.scope.workspace_id, "trigger": "@"},
    )
    resource = next(item["resource"] for group in catalog.json()["groups"] for item in group["items"] if item.get("id") == "system:compute")
    next(n for n in body["input_document"]["nodes"] if n.get("resource", {}).get("kind") == "agent")["resource"] = resource
    body["message"] = InputDocument.model_validate(body["input_document"]).display_text()
    await original_question_flow(
        case, monkeypatch, decision="answered", skills=True, source_kind="system", selected_payload=body, selected_profile="compute"
    )
    with sqlite3.connect(case.path) as db:
        (raw,) = db.execute("SELECT descriptor_json FROM system_agent_revision_behavior WHERE revision_id=?", (resource["version"],)).fetchone()
    assert json.loads(raw)["verification_state"] == "blocked"


@pytest.mark.parametrize("receiver_case", ["admission"], indirect=True)
@pytest.mark.parametrize("automatic", [False, True], ids=["explicit", "automatic"])
@pytest.mark.parametrize("window", [1000000, 5000], ids=["fits", "insufficient-context"])
async def test_uploaded_method_uses_the_target_context_budget_and_persists_capacity_failure(http_start, automatic, window):
    from bowhead_core.chat_references import SkillResourceRef
    from bowhead_core.skill_instance_store import SkillInstanceStore
    from bowhead_core.skill_upload import bundle_sha256

    case = http_start
    root = case.fixture.root / "html_method"
    root.mkdir()
    method_text = "Synthetic HTML method: " + "\u4e2d\u6587\u62a5\u544a\u6392\u7248\u65b9\u6cd5\u3002" * 420
    (root / "SKILL.md").write_text("---\nname: html_method\ndescription: Synthetic HTML method\n---\n" + method_text)
    record = await SkillInstanceStore(case.path).upsert(
        user_id=case.fixture.scope.user_id, name="html_method", source_type="user_upload", source_path=str(root)
    )
    method = SkillResourceRef(kind="skill", source_kind="user", id=record.id, version="sha256:" + bundle_sha256(root))
    from types import SimpleNamespace

    from bowhead_core.uploaded_skill_reference_metadata import build_uploaded_skill_metadata

    index = await build_uploaded_skill_metadata(case.path)
    case.app.state.uploaded_skill_reference_metadata = SimpleNamespace(current=lambda: index)
    body = payload(case, skills=False)
    if automatic:
        body["input_document"]["nodes"] = [node for node in body["input_document"]["nodes"] if node.get("resource", {}).get("kind") != "agent"]
    body["input_document"]["nodes"].append(
        {"type": "reference", "node_id": str(uuid4()), "resource": method.model_dump(mode="json"), "label": "HTML method", "parameters": {}}
    )
    body["message"] = InputDocument.model_validate(body["input_document"]).display_text()
    case.app.state.orchestrator.router.set_context_windows({("primary", "large"): window})
    requests = []

    def respond(request):
        requests.append(json.loads(request.content))
        return answer_response(request)

    with respx.mock(assert_all_called=False) as mock:
        mock.post(url__regex=r"https://api\..*").mock(side_effect=respond)
        accepted = await case.client.post("/api/v1/chat/send", json=body)
        assert accepted.status_code == 200, accepted.text
        turn_id = accepted.json()["turn_id"]
        await settled(turn_id)
    turn = await case.fixture.case.store.get_turn(turn_id)
    events = await case.app.state.turn_log_store.list_events(turn_id)
    if window == 1000000:
        assert turn.status == "completed", turn.error_kind
        assert len(requests) == 1
        projected = [
            json.JSONDecoder().raw_decode(message["content"].split("\n", 1)[1])[0]
            for request in requests
            for message in request["messages"]
            if isinstance(message.get("content"), str) and message["content"].startswith("Required selected method data")
        ]
        assert any(file["text"] == method_text for document in projected for skill in document["skills"] for file in skill["files"])
    else:
        assert turn.status == "failed" and turn.error_kind == "llm_failed"
        assert requests == []
        failed = [event for event in events if event.event_type == "turn_failed"]
        assert len(failed) == 1
        assert failed[0].payload["reason"] == "llm_context_overflow"
        from bowhead_core.published_diagnostics import chat_recovery_action

        assert chat_recovery_action(failed[0].payload["reason"]) == "edit_and_resend"
        assert "attempts=0" in failed[0].payload["diagnostics"]["safe_detail"]
