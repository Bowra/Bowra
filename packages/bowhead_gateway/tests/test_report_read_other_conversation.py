"""Reading the report of the user's other conversation (docs/sprints/cross-conversation-results-2026-12-03/tech-design.md §5).

The read goes through that conversation's own boundary, is read only, and its recorded observation is checked
again through the same boundary later, so deleting the conversation makes the recorded read unavailable.
"""

from types import SimpleNamespace

import pytest
from bowhead_core._db import open_shared_ctx
from bowhead_core.agents._lead_context import reset_current_peer_name, set_current_peer_name
from bowhead_core.agents.report_tools import _read_report, _write_report
from bowhead_core.context_dependencies import capture_context_dependencies, validate_context_dependencies
from bowhead_core.ordinary_lead_continuation import OrdinaryContinuationUnavailable
from bowhead_core.report_read_material import validate_report_read
from test_report_read_access import report_case  # noqa: F401 — the fixture is used by name

pytestmark = pytest.mark.integration

UNAVAILABLE = "report_conversation_unavailable"


async def _earlier(ctx, *, session_id="s_earlier", workspace_id=None, user_id=None, title="门店 Top10 报告"):
    """A second conversation with its own report section."""
    sessions, canvases = ctx.session_store, ctx.canvas_store
    space, owner = workspace_id or ctx.workspace_id, user_id or ctx.user_id
    session = await sessions.ensure_session(session_id=session_id, workspace_id=space, user_id=owner, initial_title=title)
    turn = f"t_{session_id}"
    await sessions.record_turn(turn_id=turn, session_id=session.id, user_text="Rank the stores")
    canvas = await canvases.ensure_canvas(session_id=session.id, workspace_id=space, user_id=owner)
    section = await canvases.append_section(
        canvas_id=canvas.id, kind="narrative", payload={"markdown": "Store 15 leads on sales per square metre."}, by_turn_id=turn
    )
    return session, canvas, section


async def _delete(ctx, session_id: str) -> None:
    async with open_shared_ctx(ctx.session_store.db_path) as db:
        await db.execute("UPDATE sessions SET deleted_at='2026-12-03T00:00:00+00:00' WHERE id=?", (session_id,))
        await db.commit()


async def test_another_conversations_report_is_read_only_and_checked_again_later(report_case) -> None:  # noqa: F811
    ctx, _section, _canvas, _request = report_case
    session, canvas, section = await _earlier(ctx)

    result = await _read_report({"conversation": session.id, "include_full": True}, ctx)

    assert result.get("ok"), result
    assert (result["conversation"], result["read_only"]) == ({"id": session.id, "title": "门店 Top10 报告"}, True)
    assert "cannot be changed from here" in result["note"]
    assert [(row["section_id"], row["editable"]) for row in result["outline"]] == [(section.id, False)]
    assert result["sections"][0]["content"] == "Store 15 leads on sales per square metre."
    # The recorded read names that conversation and validates through its boundary.
    record = ctx.context_source_observations.tool_materials[ctx.ordinary_call_identity]
    assert record["observation"]["session_id"] == session.id
    dependencies = capture_context_dependencies(ctx)
    await validate_context_dependencies(ctx, dependencies)
    await validate_report_read(ctx, record)
    # Deleting that conversation makes the recorded read unavailable, as a removed section does.
    await _delete(ctx, session.id)
    with pytest.raises(OrdinaryContinuationUnavailable):
        await validate_context_dependencies(ctx, dependencies)
    assert (await _read_report({"conversation": session.id}, ctx))["error"] == UNAVAILABLE
    assert (await ctx.canvas_store.read_canvas_projection_state(canvas.id))[1][0].rev == section.rev


async def test_a_section_of_another_conversation_cannot_be_written_from_here(report_case) -> None:  # noqa: F811
    ctx, _section, _canvas, _request = report_case
    _session, canvas, section = await _earlier(ctx)
    token = set_current_peer_name("compute")
    try:
        ctx.ordinary_call_identity = ("sub_writer", "write")
        written = await _write_report({"kind": "narrative", "content": "Rewritten.", "section_id": section.id, "expected_rev": section.rev}, ctx)
    finally:
        reset_current_peer_name(token)
    assert not written.get("ok") and written.get("error"), written
    (after,) = (await ctx.canvas_store.read_canvas_projection_state(canvas.id))[1]
    assert (after.rev, after.payload["markdown"]) == (section.rev, "Store 15 leads on sales per square metre.")


async def test_a_conversation_outside_the_boundary_gets_one_answer(report_case) -> None:  # noqa: F811
    ctx, _section, _canvas, _request = report_case
    users = _request.app.state.user_store
    other_user = await users.create_user(team_id=ctx.team_id, email="someone@example.com")
    other_space = await users.create_local_workspace(team_id=ctx.team_id, name="Other", creator_user_id=ctx.user_id)
    theirs, _, _ = await _earlier(ctx, session_id="s_theirs", user_id=other_user.id)
    elsewhere, _, _ = await _earlier(ctx, session_id="s_other_space", workspace_id=other_space)
    deleted, _, _ = await _earlier(ctx, session_id="s_deleted")
    await _delete(ctx, deleted.id)

    answers = [await _read_report({"conversation": target}, ctx) for target in (theirs.id, elsewhere.id, deleted.id, "s_unknown")]
    assert {(answer["ok"], answer["error"], answer["message"]) for answer in answers} == {(False, UNAVAILABLE, answers[0]["message"])}
    assert "find_results with scope my_conversations" in answers[0]["message"]


@pytest.mark.parametrize("conversation", [3, "x" * 65])
async def test_a_malformed_conversation_is_refused(report_case, conversation) -> None:  # noqa: F811
    ctx, _section, _canvas, _request = report_case
    answer = await _read_report({"conversation": conversation}, ctx)
    assert (answer["ok"], answer["error"]) == (False, "invalid_report_selection") and "find_results" in answer["message"]


async def test_an_empty_or_current_conversation_reads_this_report(report_case) -> None:  # noqa: F811
    ctx, section, _canvas, _request = report_case
    for conversation in (None, "", "  ", ctx.session_id):
        answer = await _read_report({} if conversation is None else {"conversation": conversation}, ctx)
        assert answer.get("ok") and "read_only" not in answer and [row["section_id"] for row in answer["outline"]] == [section.id]


async def test_a_run_without_the_reader_never_reads_another_conversation(report_case) -> None:  # noqa: F811
    ctx, _section, _canvas, _request = report_case
    session, _, _ = await _earlier(ctx)
    helper = SimpleNamespace(**{**vars(ctx), "report_read_access": None, "role": "compute"})
    answer = await _read_report({"conversation": session.id}, helper)
    assert (answer["ok"], answer["error"]) == (False, "report_reader_unavailable")
    # This conversation still reads through the snapshot path.
    assert (await _read_report({}, helper)).get("ok")


async def test_the_step_keeps_the_fixed_summary_of_a_read_and_shows_no_conversation_id(report_case) -> None:  # noqa: F811
    from bowhead_core.subagent import _prettify_input_preview
    from bowhead_gateway.source_access_projection import project_event_payloads_for_viewer, project_live_event_payload_for_viewer

    ctx, _section, _canvas, request = report_case
    assert _prettify_input_preview("read_report", {"conversation": "s_earlier", "include_full": True}) == ""
    for summary, kept in (("已读取另一个会话的报告", True), ("Read report", True), ("Store 15 leads on sales per square metre.", False)):
        done = {"tool_name": "read_report", "ok": True, "output_preview": summary, "result_preview": '{"ok": true, "report_read": true}'}
        live = await project_live_event_payload_for_viewer(request, ctx.turn_id, "step_done", done)
        (replay,) = await project_event_payloads_for_viewer(request, ctx.turn_id, [("step_done", done)])
        assert live == replay and live["result_preview"] == ""
        assert live["output_preview"] == (summary if kept else "")
