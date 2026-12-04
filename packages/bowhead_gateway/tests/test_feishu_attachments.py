"""Scope and document-delivery checks for Feishu result files."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from bowhead_gateway.feishu import attachments, renderer
from bowhead_gateway.feishu.config import FeishuAppConfig
from bowhead_gateway.feishu.connections import FeishuConnection


def test_fallback_without_a_bowhead_address_names_the_file_and_points_to_results() -> None:
    card = renderer.file_fallback_card("proposal.docx", locale="en-US", web_url=None, too_large=True)
    elements = card["elements"]

    assert elements[0]["text"]["content"] == "proposal.docx"
    assert "download the file from Results" in str(elements[-1])
    assert all(element["tag"] != "action" for element in elements)


@pytest.mark.asyncio
@pytest.mark.parametrize("revoked_after_upload", [False, True])
async def test_published_document_uses_exact_bytes_and_rechecks_team_binding(monkeypatch, revoked_after_upload) -> None:
    binding = SimpleNamespace(bowhead_user_id="u1", created_at="binding-1")
    session = SimpleNamespace(user_id="u1", workspace_id="ws1", deleted_at=None)
    turn = SimpleNamespace(session_id="s1", status="completed", execution_generation=2)
    artifact = SimpleNamespace(
        id="art_doc",
        created_by="u1",
        workspace_id="ws1",
        kind="deliverable",
        producer_kind="template_document_v1",
        filename="proposal.docx",
        mime="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        size=5,
    )
    own_link = SimpleNamespace(
        turn_id="t1",
        session_id="s1",
        tenant_key="tenant-1",
        sender_open_id="ou1",
        source_message_id="om_source",
        meta={"chat_type": "group", "binding_version": "binding-1"},
    )
    document = SimpleNamespace(path=":memory:", get=AsyncMock(), read_file=AsyncMock(return_value=(b"exact", artifact.mime)))
    store = SimpleNamespace(get_binding=AsyncMock(return_value=binding), remember_result_file=AsyncMock())
    connection = FeishuConnection(
        id="connection-1",
        team_id="team1",
        config=FeishuAppConfig(enabled=True),
        revision=7,
        event_verified=True,
        card_verified=True,
        api_verified=True,
        public_base="https://bowhead.example",
    )
    state = SimpleNamespace(
        orchestrator=SimpleNamespace(
            session_store=SimpleNamespace(get_session=AsyncMock(return_value=session), get_turn=AsyncMock(return_value=turn))
        ),
        user_store=object(),
        feishu_channel=SimpleNamespace(connections=SimpleNamespace(get=AsyncMock(return_value=connection))),
        artifact_store=SimpleNamespace(get_result_artifact_for_scope=AsyncMock(return_value=artifact)),
        document_service=SimpleNamespace(delivery=document),
    )
    access = AsyncMock()
    monkeypatch.setattr(attachments, "build_access_context", access)
    identity = AsyncMock(return_value=("doc_job", artifact.filename))
    monkeypatch.setattr(attachments, "published_file_identity", identity)

    async def upload(**_kwargs):
        if revoked_after_upload:
            store.get_binding.return_value = SimpleNamespace(bowhead_user_id="u1", created_at="binding-2")
        return "file_doc"

    client = SimpleNamespace(upload_file=AsyncMock(side_effect=upload), reply_message=AsyncMock())
    published = {"inline_artifacts": [{"kind": "file", "id": "art_doc"}]}
    bridge = SimpleNamespace(
        app=SimpleNamespace(state=state),
        store=store,
        client=client,
        team_id="team1",
        config=SimpleNamespace(group_public_answers_enabled=True),
        app_config_resolver=connection,
        _stored_final_payload=AsyncMock(return_value=published),
    )

    # The committed resumed output supersedes any artifact hint held by the live card.
    await attachments.deliver_result_files(bridge, own_link, [{"kind": "file", "id": "art_earlier"}], locale="en-US")

    bridge._stored_final_payload.assert_awaited_once_with("t1", 2)
    identity.assert_any_await(":memory:", artifact_id="art_doc", user_id="u1")
    assert document.read_file.await_args.kwargs["preview"] is False
    client.upload_file.assert_awaited_once_with(filename=artifact.filename, content=b"exact", mime=artifact.mime, tenant_key="tenant-1")
    if revoked_after_upload:
        client.reply_message.assert_not_awaited()
        store.remember_result_file.assert_not_awaited()
    else:
        assert client.reply_message.await_args.kwargs["message_id"] == "om_source"
        assert client.reply_message.await_args.kwargs["msg_type"] == "file"
        assert store.remember_result_file.await_args.kwargs["outcome"] == "sent"
