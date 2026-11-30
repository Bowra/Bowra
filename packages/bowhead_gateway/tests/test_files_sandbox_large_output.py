"""Large sandbox files use the existing scoped file upload and download routes."""

import hashlib

import pytest
from bowhead_core.artifact_store import mint_artifact_fetch_token
from bowhead_gateway.routes import files
from test_files_latex_output import _SCOPE, _SECRET
from test_files_latex_output import client_store as client_store


@pytest.mark.integration
async def test_configured_producer_limit_applies_across_formats(client_store, monkeypatch) -> None:
    client, store, _ = client_store
    monkeypatch.setattr(files, "SANDBOX_STREAM_THRESHOLD_BYTES", 16)
    output_limit = 1024 * 1024
    data = b"<!doctype html><p>Example</p>".ljust(output_limit)
    token = mint_artifact_fetch_token(_SECRET, "u_owner", producer_output=_SCOPE, producer_output_max_bytes=output_limit)
    params = {"source": "python_sandbox", "session_id": "s_tex", "created_by_turn": "t_tex", "kind": "deliverable"}

    headers = {"Authorization": f"Bearer {token}"}
    for filename in ("report.html", "sheet.xlsx", "document.docx", "slides.pptx", "data.csv"):
        response = client.post(
            "/api/v1/files/upload", params=params, headers=headers, files={"file": (filename, data + b"\n", "application/octet-stream")}
        )
        assert response.status_code == 413, (filename, response.text)
        assert response.json()["detail"]["error"]["maximum_bytes"] == output_limit
    response = client.post("/api/v1/files/upload", params=params, headers=headers, files={"file": ("report.html", data, "text/html")})
    assert response.status_code == 200, response.text
    artifact = await store.get(response.json()["file_id"])
    assert artifact is not None and artifact.kind == "deliverable" and artifact.size == len(data)
    assert artifact.created_by == "u_owner" and artifact.created_by_turn == "t_tex"
    assert await store.hash_artifact(artifact) == hashlib.sha256(data).hexdigest()
    response = client.get(f"/api/v1/files/{artifact.id}", headers=headers)
    assert response.status_code == 200 and response.content == data

    stale_params = {**params, "created_by_turn": "t_other"}
    response = client.post("/api/v1/files/upload", params=stale_params, headers=headers, files={"file": ("report.html", data, "text/html")})
    assert response.status_code == 403
