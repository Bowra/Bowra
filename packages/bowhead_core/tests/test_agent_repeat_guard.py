"""Repeated identical tool calls (docs/sprints/agent-repeat-guard-2026-11-16/tech-design.md §3.2–§3.5,
changed by docs/sprints/sandbox-workdir-repeat-loops-2026-12-03/tech-design.md §3.7–§3.8)."""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from bowhead_core._ref_allowlist import RefAllowlist
from bowhead_core.agent_coach import register_agent_coach_tools
from bowhead_core.agent_repeat_guard import RepeatChain, artifact_contents, call_key, content_arguments, notice_text, refusal_text, result_digest
from bowhead_core.agent_run_limits import PROGRESS_REFERENCE_KINDS, REPEAT_NOTICE_AT, REPEAT_REFUSE_FROM
from bowhead_core.kb.management_tools import register_management_tools
from bowhead_core.tool_registry import ToolRegistry, ToolSchema, ToolSpec

_SANDBOX_RESULT = {
    "ok": True,
    "exit_code": 0,
    "stdout": "tot 163.43\n",
    "result_json": {
        "stdout": "tot 163.43\nComplete stdout: Data artifact art_cc410762a658 (sandbox-stdout.txt).",
        "duration_ms": 1576,
        "execution": {"id": "bowhead-sandbox-1073600bbb", "settled": True},
        "outputs": [{"name": "sandbox-stdout.txt", "artifact_id": "art_cc410762a658", "size": 171}],
    },
}


def _rerun(**changes: object) -> dict:
    """The same sandbox result from another run: new ids and timing, plus ``changes``."""
    result_json = {
        **_SANDBOX_RESULT["result_json"],
        "stdout": "tot 163.43\nComplete stdout: Data artifact art_5efed4b1c74d (sandbox-stdout.txt).",
        "duration_ms": 1584,
        "execution": {"id": "bowhead-sandbox-563110052b", "settled": True},
        "outputs": [{"name": "sandbox-stdout.txt", "artifact_id": "art_5efed4b1c74d", "size": 171}],
    }
    return {**_SANDBOX_RESULT, "result_json": result_json, **changes}


def _observe(chain: RepeatChain, decision: int, *, tool: str = "python_sandbox", code: str = "print(1)", result: object = None, **kwargs):
    return chain.observe(
        tool,
        {"code": code},
        result=result_digest(_SANDBOX_RESULT if result is None else result),
        failed=kwargs.pop("failed", False),
        decision=decision,
        **kwargs,
    )


def test_call_key_ignores_argument_order_but_not_content() -> None:
    assert call_key("t", {"a": 1, "b": {"y": 2, "x": 1}}) == call_key("t", {"b": {"x": 1, "y": 2}, "a": 1})
    assert call_key("t", {"a": 1}) != call_key("t", {"a": 2})
    assert call_key("t", {"a": 1}) != call_key("u", {"a": 1})
    long_text = "x" * 500
    assert call_key("bi_query", {"text": long_text + "A"}) != call_key("bi_query", {"text": long_text + "B"})


def test_result_digest_ignores_ids_and_timing_but_not_output() -> None:
    assert result_digest(_SANDBOX_RESULT) == result_digest(_rerun())
    assert result_digest(_SANDBOX_RESULT) != result_digest(_rerun(stdout="tot 163.44\n"))
    assert result_digest(_SANDBOX_RESULT) != result_digest(_rerun(exit_code=1))
    changed_size = _rerun()
    changed_size["result_json"]["outputs"] = [{"name": "sandbox-stdout.txt", "artifact_id": "art_x1", "size": 172}]
    assert result_digest(_SANDBOX_RESULT) != result_digest(changed_size)
    assert result_digest({"ok": True}) != result_digest({"ok": True}, "failed")


def test_chain_counts_decisions_and_notices_at_three_and_five() -> None:
    chain = RepeatChain()
    positions = [_observe(chain, decision) for decision in range(6)]
    assert positions == [1, 2, 3, 4, 5, 6]
    assert [notice_text("python_sandbox", p) is not None for p in positions] == [p in REPEAT_NOTICE_AT for p in positions]
    third = notice_text("python_sandbox", 3)
    fifth = notice_text("python_sandbox", 5)
    assert third is not None and "python_sandbox has now run 3 times in this run" in third and "not run" not in third
    assert "input file contents" in third
    assert fifth is not None and f"From the {REPEAT_REFUSE_FROM}th time, the call is not run." in fifth


def test_copies_in_one_decision_count_once() -> None:
    chain = RepeatChain()
    assert _observe(chain, 0) == 1
    assert _observe(chain, 1) == 2
    assert _observe(chain, 1) is None
    assert _observe(chain, 2) == 3


def test_calls_in_between_do_not_reset_but_a_changed_result_or_a_failure_does() -> None:
    chain = RepeatChain()
    for decision in range(0, 8, 2):
        _observe(chain, decision)
        assert _observe(chain, decision + 1, code=f"print('other {decision}')") == 1  # each other call counts on its own
    assert chain.executed("python_sandbox", {"code": "print(1)"}) == 4
    assert _observe(chain, 8) == 5
    assert _observe(chain, 9, result=_rerun(stdout="changed\n")) == 1  # same call, new result
    assert _observe(chain, 10, result=_rerun(stdout="changed\n")) == 2
    assert _observe(chain, 11, failed=True) is None  # a failure resets this call only
    assert chain.executed("python_sandbox", {"code": "print(1)"}) == 0
    assert chain.executed("python_sandbox", {"code": "print('other 0')"}) == 1
    assert _observe(chain, 12) == 1


def test_an_alternating_loop_is_refused_from_the_eighth_time() -> None:
    """the observed deployment an observed task: seven identical runs, one other call, seven more (spike §3)."""
    chain = RepeatChain()
    for decision in range(REPEAT_REFUSE_FROM - 1):
        assert chain.refusal_position("python_sandbox", {"code": "print(1)"}) is None
        _observe(chain, 2 * decision)
        _observe(chain, 2 * decision + 1, code="print('verify')")
    assert chain.refusal_position("python_sandbox", {"code": "print(1)"}) == REPEAT_REFUSE_FROM
    assert chain.refusal_position("python_sandbox", {"code": "print('verify')"}) == REPEAT_REFUSE_FROM


def test_status_polls_and_refused_calls_are_transparent() -> None:
    chain = RepeatChain()
    _observe(chain, 0)
    assert _observe(chain, 1, tool="agent_ci_get", status_poll=True) is None
    assert _observe(chain, 2) == 2
    assert chain.refusal_position("agent_ci_get", {"code": "print(1)"}, status_poll=True) is None
    for decision in range(3, 30):
        assert _observe(chain, decision, tool="agent_ci_get", code="poll", status_poll=True) is None
    assert _observe(chain, 30) == 3


def test_refused_from_the_eighth_and_positions_keep_counting() -> None:
    chain = RepeatChain()
    for decision in range(REPEAT_REFUSE_FROM - 2):
        _observe(chain, decision)
    assert chain.refusal_position("python_sandbox", {"code": "print(1)"}) is None
    _observe(chain, REPEAT_REFUSE_FROM - 2)
    assert chain.executed("python_sandbox", {"code": "print(1)"}) == REPEAT_REFUSE_FROM - 1
    assert chain.refusal_position("python_sandbox", {"code": "print(1)"}) == REPEAT_REFUSE_FROM
    assert chain.refusal_position("python_sandbox", {"code": "print(2)"}) is None
    chain.note_refused("python_sandbox", {"code": "print(1)"}, 20)
    chain.note_refused("python_sandbox", {"code": "print(1)"}, 20)  # a second copy in the same decision
    chain.note_refused("python_sandbox", {"code": "print(2)"}, 20)  # never ran: nothing to count
    assert chain.refusal_position("python_sandbox", {"code": "print(1)"}) == REPEAT_REFUSE_FROM + 1
    text = refusal_text("python_sandbox", REPEAT_REFUSE_FROM + 1, chain.executed("python_sandbox", {"code": "print(1)"}))
    assert text.startswith("not_run: python_sandbox already ran 7 times in this run with exactly the same arguments")
    assert "It was not run again." in text


def test_subagent_return_is_never_refused() -> None:
    chain = RepeatChain()
    for decision in range(REPEAT_REFUSE_FROM + 2):
        chain.observe("subagent_return", {"payload": {}}, result=result_digest({"ok": True}), failed=False, decision=decision)
    assert chain.executed("subagent_return", {"payload": {}}) == REPEAT_REFUSE_FROM + 2
    assert chain.refusal_position("subagent_return", {"payload": {}}) is None


def test_resumed_run_continues_the_chain_from_retained_invocations() -> None:
    invocations = [SimpleNamespace(tool_name="python_sandbox", arguments={"code": "print(1)"}, result=_rerun(), error=None) for _ in range(4)]
    invocations.insert(2, SimpleNamespace(tool_name="read", arguments={"key": "a"}, result={"ok": True}, error=None))
    chain = RepeatChain.from_invocations(invocations, is_failure=lambda inv: inv.error is not None, is_status_poll=lambda name: False)
    assert _observe(chain, 0) == 5


_DATA_SHA = "a" * 64


def _copy_run(input_id: str, output_id: str) -> dict:
    """One an observed conversation "prepare data" run: the previous copy in, an identical copy out."""
    return {
        "ok": True,
        "result_json": {
            "input_artifacts": [{"key": "data", "artifact_id": input_id, "size": 120, "sha256": _DATA_SHA}],
            "outputs": [{"name": "data.json", "artifact_id": output_id, "size": 120, "sha256": _DATA_SHA}],
        },
    }


def test_input_files_are_compared_by_content() -> None:
    """Each run declared the previous run's identical copy as input: new ids, same content (spike §2)."""
    chain = RepeatChain()
    ids = [f"art_{index:012x}" for index in range(1, REPEAT_REFUSE_FROM + 2)]
    for decision in range(REPEAT_REFUSE_FROM - 1):
        arguments = {"code": "copy()", "inputs": {"data": {"artifact_id": ids[decision]}}}
        result = _copy_run(ids[decision], ids[decision + 1])
        chain.learn_contents(result)
        assert chain.observe("python_sandbox", arguments, result=result_digest(result), failed=False, decision=decision) == decision + 1
    # The next copy's input id was reported as an output of the last run, so it is known before execution.
    next_arguments = {"code": "copy()", "inputs": {"data": {"artifact_id": ids[REPEAT_REFUSE_FROM - 1]}}}
    assert chain.refusal_position("python_sandbox", next_arguments) == REPEAT_REFUSE_FROM
    unknown = {"code": "copy()", "inputs": {"data": {"artifact_id": "art_ffffffffffff"}}}
    assert chain.refusal_position("python_sandbox", unknown) is None


def test_content_digests_are_read_only_from_well_formed_reports() -> None:
    result = {
        "outputs": [
            {"artifact_id": "art_0123456789ab", "sha256": "b" * 64},
            {"artifact_id": "art_0123456789ac", "sha256": "not-a-digest"},
            {"artifact_id": "file-1", "sha256": "c" * 64},
        ],
        "nested": [[{"artifact_id": "art_0123456789ad", "sha256": "d" * 64}]],
    }
    assert artifact_contents(result) == {"art_0123456789ab": "b" * 64, "art_0123456789ad": "d" * 64}
    contents = artifact_contents(result)
    assert content_arguments({"a": ["art_0123456789ab", "art_0123456789ab-x"], "b": 1}, contents) == {
        "a": [f"sha256:{'b' * 64}", "art_0123456789ab-x"],
        "b": 1,
    }
    assert call_key("t", {"f": "art_0123456789ab"}, contents) == call_key("t", {"f": "art_0123456789ff"}, {"art_0123456789ff": "b" * 64})
    chain = RepeatChain()
    chain.learn_contents(result)
    chain.learn_contents({"artifact_id": "art_0123456789ab", "sha256": "e" * 64})  # an artifact keeps its first digest
    assert chain.contents["art_0123456789ab"] == "b" * 64


def test_declared_status_polls_are_exactly_the_built_in_operation_reads() -> None:
    registry = ToolRegistry()
    register_agent_coach_tools(registry)
    register_management_tools(registry)

    async def handler(_args, _ctx):  # pragma: no cover - never called
        return {}

    registry.register(ToolSpec(schema=ToolSchema(name="teammcp.job_status", description="Job status", input_schema={}), handler=handler))
    polls = {name for name in registry._specs if registry.is_status_poll(name)}
    assert polls == {"agent_ci_get", "agent_operation_get", "agent_skill_operation_get", "agent_plugin_operation_get", "kb_operation_status"}
    assert not registry.is_status_poll("teammcp.job_status")
    assert not registry.is_status_poll("not_registered")


class _Store:
    async def list_for_session(self, *args, **kwargs):
        return []


@pytest.mark.asyncio
async def test_progress_counts_only_chart_image_and_design_references() -> None:
    allowlist = RefAllowlist()
    invocations = []
    for index in range(5):
        invocations.append(SimpleNamespace(tool_name="python_sandbox", call_id=f"call_{index}", arguments={"code": "print(1)"}, result={"ok": True}))
        await allowlist.refresh_from_stores(
            canvas_store=None, artifact_store=_Store(), session_id="s_x", user_id="u_x", canvas_id=None, tool_invocations=invocations
        )
    allowlist.add("code", "sec_code_1")
    allowlist.add("data", "art_1")
    assert allowlist.reference_count() == 7
    assert allowlist.reference_count(PROGRESS_REFERENCE_KINDS) == 0
    allowlist.add("chart", "sec_chart_1")
    assert allowlist.reference_count(PROGRESS_REFERENCE_KINDS) == 1
