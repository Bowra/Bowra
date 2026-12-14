"""Turn visibility FR3/FR4: step rows carry facts the interface words in its own language.

docs/sprints/turn-visibility-2026-11-20/tech-design.md §3.3. The text fields stay for older
readers; the facts never carry MIME types, byte counts, enum codes or parser messages as words.
"""

from __future__ import annotations

import pytest
from bowhead_core.attachments_injector import PreparedAttachment
from bowhead_core.subagent import _prettify_input_preview
from bowhead_core.turn_runner import _prep_to_step_done_payload

from bowhead_core import step_facts

pytestmark = pytest.mark.unit


def test_attachment_facts_carry_the_name_size_and_how_much_was_read() -> None:
    assert step_facts.attachment_started("store_sales_2026H1.csv", 14827) == {
        "v": 1,
        "kind": "attachment_read",
        "filename": "store_sales_2026H1.csv",
        "size_bytes": 14827,
    }
    assert step_facts.attachment_started("?", None) == {"v": 1, "kind": "attachment_read"}
    assert step_facts.attachment_done(5017, True) == {"v": 1, "kind": "attachment_read", "chars_read": 5017, "truncated": True}


@pytest.mark.parametrize("truncated", [True, False])
def test_parse_step_done_carries_attachment_facts(truncated: bool) -> None:
    prep = PreparedAttachment(
        artifact_id="a",
        filename="big.csv",
        mime="text/csv",
        size=14827,
        extracted_text="x" * 5017,
        truncated=truncated,
        summary_only=False,
        error=None,
    )
    payload = _prep_to_step_done_payload(prep, card_id="t", step_id="s", duration_ms=3)
    assert payload["facts"] == {"v": 1, "kind": "attachment_read", "chars_read": 5017, "truncated": truncated}
    assert payload["output_preview"].startswith("已解析"), "older readers keep the stored text"


def _image(mime: str) -> PreparedAttachment:
    """A parsed image as the attachment parser returns it (note for the model + bytes)."""
    from bowhead_core.attachments_injector import _ArtShim, _extract_one

    return _extract_one(_ArtShim("a_img", mime, "chart." + mime.split("/")[1], 4), b"\x89PNG")


@pytest.mark.parametrize(
    ("mime", "model_reads_images", "image_input"),
    [
        ("image/png", True, "model_reads"),
        ("image/jpeg", False, "model_without_image_input"),
        ("image/gif", True, "format_unsupported"),
        ("image/webp", None, None),
    ],
)
def test_image_parse_row_carries_what_the_model_gets_never_the_model_note(
    mime: str, model_reads_images: bool | None, image_input: str | None
) -> None:
    # english-run-audit S3: the row showed the parser's Chinese note for the model ("图像附件；若本轮 LLM 支持 vision…").
    prep = _image(mime)
    assert prep.note and prep.image_base64, "the model still gets its note and the image bytes"
    payload = _prep_to_step_done_payload(prep, card_id="t", step_id="s", duration_ms=3, model_reads_images=model_reads_images)
    expected = {"v": 1, "kind": "attachment_read", "content_kind": "image"}
    assert payload["facts"] == ({**expected, "image_input": image_input} if image_input else expected)
    assert prep.note not in payload["output_preview"] and "vision" not in payload["output_preview"]


def test_the_turn_model_image_input_is_the_routers_declared_capability() -> None:
    from types import SimpleNamespace

    from bowhead_core.turn_runner import _lead_reads_images

    calls: list[tuple] = []

    class Router:
        def accepts_images_for(self, *args: object) -> bool:
            calls.append(args)
            return args[2] is not None

    ctx = SimpleNamespace(preferred_provider="openai", preferred_model="gpt-5")
    assert _lead_reads_images(Router(), ctx) is True
    assert calls[0][:2] == ("lead", "lead")
    assert _lead_reads_images(Router(), SimpleNamespace(preferred_provider=None, preferred_model=None)) is False
    assert _lead_reads_images(object(), ctx) is None, "a router that cannot tell leaves the fact out"


def test_a_single_queried_value_is_sent_as_facts_for_the_interface_to_format() -> None:
    # english-run-audit S3: the summary read "Revenue: 59.55 亿" in every language.
    result = {"results": [{"ok": True, "sample_rows": [{"brand": "", "Revenue": 5955000000.0}], "_units": {"Revenue": "CNY"}}]}
    assert step_facts.output_facts("bi_query", result, succeeded=True) == {
        "v": 1,
        "kind": "query_value",
        "column": "Revenue",
        "value": 5955000000.0,
        "unit": "CNY",
    }
    ratio = {"results": [{"ok": True, "sample_rows": [{"share": 0.123}]}]}
    assert step_facts.output_facts("bi_query", ratio, succeeded=True) == {
        "v": 1,
        "kind": "query_value",
        "column": "share",
        "value": 0.123,
        "ratio": True,
    }
    text = {"results": [{"ok": True, "sample_rows": [{"品牌": "周大福"}]}]}
    assert step_facts.output_facts("bi_query", text, succeeded=True) == {"v": 1, "kind": "query_value", "column": "品牌", "value": "周大福"}


@pytest.mark.parametrize(
    ("result", "facts"),
    [
        (
            {"results": [{"ok": True, "sample_rows": [{"a": 0, "b": None}]}]},
            {"v": 1, "kind": "query_batch", "queries": 1, "succeeded": 1, "empty_row": True},
        ),
        # A cell the facts cannot carry, or a failed query's cell, keeps the stored text.
        ({"results": [{"ok": True, "sample_rows": [{"a": float("nan")}]}]}, None),
        ({"results": [{"ok": True, "sample_rows": [{"a": True}]}]}, None),
        ({"results": [{"ok": False, "sample_rows": [{"a": 1}]}]}, None),
        (
            {"results": [{"ok": True, "sample_rows": [{"a": 1}, {"a": 2}]}]},
            {"v": 1, "kind": "query_batch", "queries": 1, "succeeded": 1, "rows": 2},
        ),
        (
            {"results": [{"ok": True, "sample_rows": [{"a": 1}]}, {"ok": True, "sample_rows": [{"a": 1}]}]},
            {"v": 1, "kind": "query_batch", "queries": 2, "succeeded": 2, "rows": 2},
        ),
    ],
)
def test_no_query_value_facts_outside_one_finite_cell(result: dict, facts: dict | None) -> None:
    assert step_facts.output_facts("bi_query", result, succeeded=True) == facts


@pytest.mark.parametrize(
    ("result", "facts"),
    [
        # total_rows wins over the budget-capped sample, as in the stored "86 行".
        (
            {"results": [{"ok": True, "total_rows": 80, "sample_rows": [{"a": 1}] * 5}, {"ok": True, "row_count": 6}, {"ok": False, "error": "x"}]},
            {"v": 1, "kind": "query_batch", "queries": 3, "succeeded": 2, "failed": 1, "rows": 86},
        ),
        (
            {"results": [{"ok": True, "sample_rows": []}, {"ok": True, "total_rows": 0}]},
            {"v": 1, "kind": "query_batch", "queries": 2, "succeeded": 2, "no_data": True},
        ),
        (
            {"results": [{"ok": False, "error": "x"}, {"ok": False, "error": "y"}]},
            {"v": 1, "kind": "query_batch", "queries": 2, "succeeded": 0, "failed": 2},
        ),
    ],
)
def test_a_query_batch_summary_is_sent_as_facts(result: dict, facts: dict) -> None:
    """English run audit follow-up: "3 查询 · 2 成功 · 1 出错 · 86 行" was worded on the server, in Chinese or English only."""
    assert step_facts.output_facts("bi_query", result, succeeded=True) == facts


@pytest.mark.parametrize(
    ("tool", "result", "facts"),
    [
        ("add_chart", {"section_id": "sec_1", "kind": "hbar"}, {"v": 1, "kind": "canvas_added", "section_kind": "hbar"}),
        ("add_chart", {"skipped": "invalid_artifact_id_format"}, {"v": 1, "kind": "canvas_not_added", "reason": "invalid_artifact_id_format"}),
        ("add_image", {"section_id": "sec_2"}, {"v": 1, "kind": "canvas_added", "section_kind": "image"}),
    ],
)
def test_canvas_write_facts_name_the_kind_not_a_sentence(tool: str, result: dict, facts: dict) -> None:
    assert step_facts.output_facts(tool, result, succeeded=True) == facts


def test_code_output_facts_skip_stdout_and_read_nested_results() -> None:
    nested = {
        "ok": True,
        "result_json": {"outputs": [{"name": "a.html"}, {"name": "b.html"}, {"name": "c.pptx"}, {"name": "out.txt", "data_role": "stdout"}]},
    }
    assert step_facts.output_facts("python_sandbox", nested, succeeded=True) == {
        "v": 1,
        "kind": "code_outputs",
        "count": 3,
        "types": ["html", "pptx"],
    }
    only_stdout = {"ok": True, "output_artifacts": [{"name": "sandbox-stdout.txt", "data_role": "stdout"}]}
    assert step_facts.output_facts("python_sandbox", only_stdout, succeeded=True) == {"v": 1, "kind": "code_outputs", "count": 0, "types": []}


def test_code_output_facts_read_the_records_beside_the_bare_names() -> None:
    # The sandbox Tool's real shape (an observed execution): top-level `outputs` holds only names, the stdout
    # file among them; `output_artifacts` holds the records that mark it.
    names = ["store_dashboard_2026H1.html", "top10.csv", "sandbox-stdout.txt"]
    result = {
        "ok": True,
        "outputs": names,
        "output_artifacts": [
            {"artifact_id": "art_1", "name": names[0], "mime": "text/html"},
            {"artifact_id": "art_2", "name": names[1], "mime": "text/csv"},
            {"artifact_id": "art_3", "name": names[2], "mime": "text/plain", "data_role": "stdout"},
        ],
    }
    assert step_facts.output_facts("python_sandbox", result, succeeded=True) == {"v": 1, "kind": "code_outputs", "count": 2, "types": ["html", "csv"]}
    # A runner that lists names only still counts them.
    assert step_facts.output_facts("python_sandbox", {"ok": True, "outputs": ["a.xlsx"]}, succeeded=True) == {
        "v": 1,
        "kind": "code_outputs",
        "count": 1,
        "types": ["xlsx"],
    }


@pytest.mark.parametrize(
    ("tool", "result", "succeeded"),
    [
        ("python_sandbox", {"ok": False, "outputs": [{"name": "a.html"}]}, False),
        ("python_sandbox", {"ok": True, "stdout": "1"}, True),
        ("bi_query", {"rows": []}, True),
        ("add_chart", "not a dict", True),
    ],
)
def test_no_output_facts_leaves_the_stored_text(tool: str, result: object, succeeded: bool) -> None:
    assert step_facts.output_facts(tool, result, succeeded=succeeded) is None


@pytest.mark.parametrize(
    ("result", "facts"),
    [
        (
            {
                "ok": False,
                "error_code": "return_format_invalid",
                "error_message": "这一步返回的内容格式不合法，正在重新整理。",
                "error": "args 解析失败",
            },
            {"v": 1, "kind": "return_sent_back", "reason": "return_format_invalid"},
        ),
        (
            {"ok": False, "error_code": "clarification_incomplete", "error": "needs_user_input requires"},
            {"v": 1, "kind": "return_sent_back", "reason": "clarification_incomplete"},
        ),
        # A refusal with only text for the model: the row names the fact, never that text.
        ({"ok": False, "error": "payload must be a JSON object matching AnalysisPayload schema"}, {"v": 1, "kind": "return_sent_back"}),
    ],
)
def test_a_refused_helper_return_is_sent_as_facts(result: dict, facts: dict) -> None:
    """English run audit: the refusal reached the step row in Chinese (or as model-facing text) for every reader."""
    assert step_facts.output_facts("subagent_return", result, succeeded=False) == facts
    assert step_facts.output_facts("subagent_return", {"ok": True}, succeeded=True) is None


def test_result_lookup_facts_name_the_kind_and_search() -> None:
    assert step_facts.input_facts("find_results", {"kind": "data_file"}) == {"v": 1, "kind": "result_lookup", "result_kind": "data_file"}
    assert step_facts.input_facts("find_results", {"name": " sales ", "kind": "nonsense"}) == {"v": 1, "kind": "result_lookup", "name": "sales"}
    assert _prettify_input_preview("find_results", {"kind": "data_file"}) == "", "the enum code is never a label"
    assert _prettify_input_preview("find_results", {"kind": "data_file", "name": "sales"}) == "sales"


@pytest.mark.parametrize("tool", ["template_document_submit", "python_sandbox", "bi_query"])
def test_a_parse_hint_is_never_a_label(tool: str) -> None:
    args = {"_args_parse_error": "streamed tool args 解析失败：Expecting value。参数不是合法 JSON"}
    assert _prettify_input_preview(tool, args) == ""
    assert step_facts.input_facts(tool, args) == {"v": 1, "kind": "arguments_retry"}


def test_a_listing_cursor_is_never_a_label() -> None:
    assert _prettify_input_preview("kb_list_sources", {"limit": 50, "cursor": "gAAAAABq-qbtpAT5o-RLYPH0kZBm5Hy"}) == ""


def test_other_tools_carry_no_input_facts() -> None:
    assert step_facts.input_facts("bi_query", {"queries": ["2025年 营业额"]}) is None
    assert step_facts.input_facts("python_sandbox", {"code": "print(1)", "intent": "x"}) is None


def _created(**overrides: object) -> dict:
    result: dict = {
        "ok": True,
        "job_id": "sj_1",
        "name": "月度经营复盘",
        "cron": "0 9 1 * *",
        "tz": "Asia/Shanghai",
        "next_run_at": "2027-01-01T01:00:00+00:00",
        "session_strategy": "fresh",
        "notify_email_count": 1,
        "bound_form": None,
        "bound_name": None,
        "human_schedule": "每月 1 日 09:00",
        "message": "已创建",
    }
    result.update(overrides)
    return result


def test_created_scheduled_task_facts_are_the_card_snapshot() -> None:
    assert step_facts.output_facts("scheduled_job_create", _created(), succeeded=True) == {
        "v": 1,
        "kind": "scheduled_job_created",
        "job_id": "sj_1",
        "name": "月度经营复盘",
        "cron": "0 9 1 * *",
        "tz": "Asia/Shanghai",
        "next_run_at": "2027-01-01T01:00:00+00:00",
        "session_strategy": "fresh",
        "notify_email_count": 1,
    }


def test_manual_and_bound_scheduled_task_facts() -> None:
    manual = step_facts.output_facts("scheduled_job_create", _created(cron="@manual", next_run_at=None), succeeded=True)
    assert manual is not None and "next_run_at" not in manual
    skill = step_facts.output_facts("scheduled_job_create", _created(bound_form="team_skill", bound_name="季度复盘"), succeeded=True)
    assert skill is not None and (skill["bound_form"], skill["bound_name"]) == ("team_skill", "季度复盘")
    agent = step_facts.output_facts("scheduled_job_create", _created(bound_form="team_subagent", bound_name="tsa_1"), succeeded=True)
    assert agent is not None and agent["bound_form"] == "team_subagent" and "bound_name" not in agent


@pytest.mark.parametrize(
    ("result", "succeeded"),
    [
        (_created(), False),
        (_created(ok=False), True),
        ({"ok": False, "error_code": "ws_access_denied", "error": "no"}, True),
        (_created(job_id=""), True),
        (_created(cron="0 9 1 *"), True),
    ],
)
def test_no_card_facts_without_a_saved_task(result: dict, succeeded: bool) -> None:
    assert step_facts.output_facts("scheduled_job_create", result, succeeded=succeeded) is None
