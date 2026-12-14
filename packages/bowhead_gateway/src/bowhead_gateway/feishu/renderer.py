"""Feishu card rendering for Bowhead turn events."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

from bowhead_core.agents._generated.legacy_trace_names import LEGACY_TRACE_NAMES
from bowhead_core.agents._generated.tool_display import TOOL_DISPLAY
from bowhead_core.agents._generated.tool_renames import canonical_tool_name
from bowhead_core.chart.types import capped_series, downsampled_points
from bowhead_core.events import stream_restart_narrative_chars
from bowhead_core.presentation_locale import resolve_presentation_locale

from bowhead_gateway.feishu.client import _content_string
from bowhead_gateway.im.answer_layout import answer_lines
from bowhead_gateway.im.blocks import resolve_markers
from bowhead_gateway.im.error_messages import im_error_message, im_interface_message, normalize_im_locale

# Unescaped pipes are the actual table-column separators.
_UNESCAPED_PIPE_RE = re.compile(r"(?<!\\)\|")
# CommonMark backslash escape = `\` + ASCII punctuation.
_MD_ESCAPE_RE = re.compile(r"\\([!-/:-@\[-`{-~])")

# ⚠ These regexes and split-column / unescape / separator-row criteria are duplicated in **four places**:
#   - `bowhead_core/report_writer_loop.py` (`_TABLE_SEP_RE` / `_UNESCAPED_PIPE_RE` / `_split_row`, canonical)
#   - `bowhead_skill/catalog/canvas-docx/scripts/render_from_canvas.py`
#   - `bowhead_skill/catalog/canvas-pdf/scripts/render_from_canvas.py`
#   - `bowhead_gateway/feishu/renderer.py` (this file)
# Not simply missing extraction: the two Skill scripts execute independently in sandboxes and **cannot import bowhead_core**.
# Update all four when any criterion changes; `report_writer_loop` is authoritative.

MAX_CARD_MARKDOWN_CHARS = 8000
MAX_PROGRESS_TITLE_CHARS = 36
MAX_PROGRESS_BODY_CHARS = 72
MAX_TABLES_PER_CARD = 5
MAX_TABLE_ROWS = 10
MAX_RESULT_TABLE_COLUMNS = 4
MAX_CHARTS_PER_CARD = 3
MAX_CHART_ROWS = 120
_NATIVE_CHART_KINDS = frozenset({"bar", "hbar", "line", "stacked_bar", "area_stacked", "pie", "scatter"})
# Answer-card **request-body** byte cap. Feishu card-message requests cap at 30KB (error 230025); exceeding it
# prevents delivery of the whole card, leaving users nothing. Measure the real request body (card first stringified
# by `client._content_string`, then the entire request JSON-encoded; quote escaping adds about 12%), not raw component bytes.
# Reserve 2KB for outer fields such as uuid. Over budget, replace charts with notes starting at the **last chart** (answer_card).
#
# Measure the whole card, without a separate chart budget: more chart rows (backend no longer limits to 50) can
# exceed the cap alongside long text. A fixed chart budget still overflows with long text,
# while unnecessarily replacing charts that would fit alongside short text.
MAX_CARD_BODY_BYTES = 28_000


@dataclass
class FeishuStepView:
    step_id: str
    title: str
    state: str = "running"
    detail: str = ""
    output: str = ""
    step_type: str = ""
    tool_name: str | None = None
    parent_step_id: str | None = None
    concurrency_group_id: str | None = None


@dataclass
class FeishuTurnCardState:
    title: str = ""
    status: str = "running"
    narrative_stream: str = ""
    narrative_superseded: bool = False
    progress_narrative_start: int | None = None
    progress_step_id: str | None = None
    failure_reason: str = "lead_internal_error"
    final_answer: str = ""
    answer_received: bool = False
    report_changed: bool = False
    inline_artifacts: list[dict[str, Any]] = field(default_factory=list)
    steps: dict[str, FeishuStepView] = field(default_factory=dict)
    locale: object = None

    def step_count(self) -> int:
        return len(self.steps)


def processing_card(*, locale: object = None) -> dict[str, Any]:
    return _card(
        title=im_interface_message("processing_title", locale),
        template="blue",
        elements=[_markdown(im_interface_message("processing_body", locale))],
    )


def onboarding_card(*, title: str, body: str) -> dict[str, Any]:
    return _card(
        title=title,
        template="yellow",
        elements=[_markdown(body)],
    )


def space_selected_card(message: str) -> dict[str, Any]:
    return _card(title=None, template="green", elements=[{"tag": "div", "text": {"tag": "plain_text", "content": message}}])


def binding_required_card(
    *, bind_url: str | None, feishu_email: str | None, directory_emails: tuple[str, ...] = (), team_owned: bool = False, locale: object = None
) -> dict[str, Any]:
    email_line = (
        im_interface_message("binding_email", locale, email=_escape_md(feishu_email))
        if feishu_email
        else im_interface_message("binding_no_email", locale)
    )
    if team_owned:
        email_line = (
            im_interface_message("binding_team_email_ineligible", locale, emails=", ".join(_escape_email(email) for email in directory_emails))
            if directory_emails
            else im_interface_message("binding_team_email_unavailable", locale)
        )
    if bind_url is None:
        title = im_interface_message("binding_link_unavailable_title", locale)
        body = im_interface_message("binding_link_unavailable", locale)
        if team_owned and directory_emails:
            body = f"{email_line}\n\n{body}"
        return error_card(title=title, body=body)
    intro = im_interface_message("binding_manual_intro" if team_owned else "binding_intro", locale)
    body = "\n\n".join([intro, email_line, im_interface_message("binding_scope", locale)])
    return _card(
        title=im_interface_message("binding_title", locale),
        template="yellow",
        elements=[
            _markdown(body),
            {
                "tag": "action",
                "actions": [
                    _url_button(label=im_interface_message("binding_open", locale), url=bind_url),
                ],
            },
            _note(im_interface_message("binding_done", locale)),
        ],
    )


def error_card(*, title: str, body: str) -> dict[str, Any]:
    return _card(
        title=title,
        template="red",
        elements=[_markdown(body)],
    )


def file_fallback_card(filename: str, *, locale: object, web_url: str | None, too_large: bool) -> dict[str, Any]:
    reason = "feishu_file_too_large" if too_large else "feishu_file_unavailable"
    label = im_interface_message("feishu_file_download", locale)
    elements = [
        {"tag": "div", "text": {"tag": "plain_text", "content": _clip(" ".join(filename.split()), 160)}},
        _markdown(im_interface_message(reason, locale)),
    ]
    if web_url:
        elements.append({"tag": "action", "actions": [_url_button(label, web_url)]})
    else:
        elements.append(_note(im_interface_message("feishu_file_open_results", locale)))
    return _card(title=label, template="yellow", elements=elements)


def answer_text(text: str) -> str:
    """Remove literal leading line-break markers from Feishu answer prose."""
    return re.sub(r"\A(?:[ \t]*\r?\n)*(?: {0,3}<newline>[ \t]*(?:\r?\n|\Z)(?:[ \t]*\r?\n)*)+", "", text, flags=re.IGNORECASE)


def answer_card(
    text: str,
    *,
    title: str | None = None,
    artifacts: list[dict[str, Any]] | None = None,
    trust_line: str | None = None,
    lifecycle_line: str | None = None,
    caveat: str | None = None,
    sources_heading: str | None = None,
    sources_lines: list[str] | None = None,
    locale: object = None,
    answer_locale: object = None,
    result_url: str | None = None,
    has_report: bool = False,
) -> dict[str, Any]:
    """The Feishu answer card. The optional title comes from the answer itself.
    The empty-answer fallback follows ``answer_locale``; notes and source headings follow ``locale``.
    ``trust_line`` / ``caveat`` / ``sources_lines`` are populated from the canvas section tree on a report turn and omitted (silent) on a
    casual chat turn. The answer text is run through ``resolve_markers`` so ``[cite:N]`` / ``[num:…]``
    never leak into the card (R-1, §4.4 — the prior #1 Feishu defect)."""
    resolved = resolve_markers(answer_text(text or ""), locale=normalize_im_locale(locale))
    lines, code_lines = answer_lines(resolved)
    heading = (title or "").strip() or None

    def build(charts_as_notes: int, table_limit: int = MAX_TABLES_PER_CARD) -> dict[str, Any]:
        elements: list[dict[str, Any]] = []
        if trust_line:
            elements.append(_note(trust_line))
        if lifecycle_line:
            elements.append(_note(lifecycle_line))
        if caveat:
            elements.append(_note(caveat))
        elements.extend(
            _answer_elements(
                lines or [im_interface_message("completed", answer_locale or locale)],
                code_lines,
                artifacts=artifacts,
                charts_as_notes=charts_as_notes,
                locale=locale,
                table_limit=table_limit,
            )
        )
        if sources_lines:
            elements.append(_hr())
            elements.append(_markdown(f"**{sources_heading or im_interface_message('sources', locale)}**\n" + "\n".join(sources_lines)))
        if result_url:
            label = im_interface_message("view_full_report" if has_report else "open_conversation", locale)
            elements.append({"tag": "action", "actions": [_url_button(label, result_url)]})
        return _card(title=heading, template="green", elements=elements)

    # Keep the text and link while replacing trailing visual content that does not fit.
    for table_limit in range(MAX_TABLES_PER_CARD, -1, -1):
        for charts_as_notes in range(MAX_CHARTS_PER_CARD + 1):
            card = build(charts_as_notes, table_limit)
            if card_request_bytes(card) <= MAX_CARD_BODY_BYTES:
                return card
    return card


def answer_progress(state: FeishuTurnCardState) -> str:
    if state.progress_narrative_start is not None and not state.narrative_superseded:
        narrative = resolve_markers(state.narrative_stream[state.progress_narrative_start :], locale=normalize_im_locale(state.locale))
        if text := _progress_line(narrative, MAX_PROGRESS_BODY_CHARS):
            return text
    if state.progress_narrative_start is None and (step := state.steps.get(state.progress_step_id or "")):
        title = _progress_line(step.title, MAX_PROGRESS_TITLE_CHARS)
        detail = _progress_line(re.sub(r" \+\d+ more$", "", step.detail), MAX_PROGRESS_BODY_CHARS)
        heading = _step_heading(step.state, title)
        return f"{heading}\n{detail}" if detail and detail != title else heading
    return im_interface_message("waiting_step", state.locale)


def _progress_line(text: str, limit: int) -> str:
    line = " ".join(_strip_markdown(text).split())
    if len(line) > limit:
        line = line[: limit - 1].rstrip() + "…"
    return re.sub(r"([\\\[\]*_~`])", r"\\\1", _escape_md(line))


def card_entity(card: dict[str, Any], *, streaming: bool = False) -> dict[str, Any]:
    elements = []
    for element in card["elements"]:
        tag = element["tag"]
        if tag == "div":
            elements.append({"tag": "markdown", "content": element["text"]["content"]})
        elif tag == "note":
            elements.append({"tag": "markdown", "content": " ".join(item["content"] for item in element["elements"])})
        elif tag in {"hr", "markdown", "table", "chart"}:
            elements.append(element)
        elif tag == "action":
            for action in element["actions"]:
                component = {key: value for key, value in action.items() if key not in {"url", "value"}}
                if action.get("url"):
                    component["behaviors"] = [{"type": "open_url", "default_url": action["url"]}]
                elif action.get("value"):
                    component["behaviors"] = [{"type": "callback", "value": action["value"]}]
                elements.append(component)
    if streaming:
        initial_text = next((element["content"] for element in elements if element["tag"] == "markdown"), "")
        elements = [{"tag": "markdown", "element_id": "answer", "content": initial_text}]
    return {
        "schema": "2.0",
        **({"header": card["header"]} if "header" in card else {}),
        "config": {"streaming_mode": streaming, "update_multi": True},
        "body": {"elements": elements},
    }


def card_request_bytes(card: dict[str, Any]) -> int:
    """这张卡作为消息发出去时请求体有多少字节——与 `client.reply_message` 同一种编码。"""
    body = {"msg_type": "interactive", "content": _content_string(card)}
    return len(json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))


def turn_status_card(state: FeishuTurnCardState) -> dict[str, Any]:
    template = "green" if state.status == "completed" else "red" if state.status == "failed" else "blue"
    locale = state.locale
    title = state.title or im_interface_message("processing_title", locale)
    if state.status == "completed":
        title = im_interface_message("status_completed_one" if state.step_count() == 1 else "status_completed", locale, count=state.step_count())
    elif state.status == "failed":
        title = im_interface_message("status_failed", locale)
    if state.status == "completed":
        body = im_interface_message("answer_sent" if state.final_answer.strip() else "completed", locale)
    elif state.status == "failed":
        body = im_error_message(state.failure_reason, locale)
    else:
        body = answer_progress(state)
    return _card(title=title, template=template, elements=[_markdown(body)])


def clarification_receipt_card(*, label: str | None, locale: object = None) -> dict[str, Any]:
    receipt = (
        im_interface_message("clarification_choice_continuing", locale, choice=_clip(" ".join(label.split()), 40))
        if label
        else im_interface_message("choice_submitted", locale)
    )
    return _card(title=im_interface_message("processing_title", locale), template="blue", elements=[_markdown(_escape_md(receipt))])


def clarification_card(
    payload: dict[str, Any],
    *,
    allowed_open_id: str,
    locale: object = None,
    native_selector: bool = False,
    web_url: str | None = None,
) -> dict[str, Any]:
    candidates = payload.get("candidates")
    actions: list[dict[str, Any]] = []
    if isinstance(candidates, list):
        for cand in candidates:
            if not isinstance(cand, dict):
                continue
            value = str(cand.get("value") or "")
            label = str(cand.get("label") or value)
            if not value:
                continue
            actions.append(
                _button(
                    label=label,
                    value={
                        "bowhead_action": "clarification_resolve",
                        "request_id": payload.get("request_id"),
                        "turn_id": payload.get("turn_id"),
                        "chosen_value": value,
                        "single_choice": True,
                        "allowed_open_id": allowed_open_id,
                        "locale": resolve_presentation_locale(locale),
                    },
                ),
            )
    title = im_interface_message("channel_clarify_in_web_title", locale)
    web_action = "clarification_answer_web"
    elements: list[dict[str, Any]] = []
    question = payload.get("question")
    if question:
        elements.append(_markdown(_clip(_escape_md(question), 1200)))
    if actions and (len(actions) <= 6 or native_selector):
        select_option = im_interface_message("clarification_select_option", locale)
        title = im_interface_message("clarification_title", locale) if question else select_option
        short_choices = len(actions) <= 3 and all(len(action["text"]["content"]) <= 24 for action in actions)
        if native_selector and not short_choices:
            actions = [_selector(actions, "chosen_value", select_option)]
        elements.append({"tag": "action", "actions": actions})
        if payload.get("allow_custom_answer") is True:
            web_action = "clarification_custom_answer_web"
    elif not web_url:
        elements.append(_note(im_interface_message("continue_web", locale)))
    if web_url:
        elements.append({"tag": "action", "actions": [_url_button(im_interface_message(web_action, locale), web_url)]})
    card = _card(title=title, template="yellow", elements=elements)
    if card_request_bytes(card) > 29_000:
        return clarification_card({}, allowed_open_id=allowed_open_id, locale=locale, web_url=web_url)
    return card


def approval_web_card(*, locale: object, web_url: str | None) -> dict[str, Any]:
    card = error_card(title=im_interface_message("approval_web_title", locale), body=im_interface_message("approval_web_body", locale))
    if web_url:
        card["elements"].append({"tag": "action", "actions": [_url_button(im_interface_message("continue_web", locale), web_url)]})
    return card


def workspace_picker_card(
    workspaces: list[dict[str, Any]],
    *,
    allowed_open_id: str,
    tenant_key: str,
    chat_id: str,
    locale: object = None,
    native_selector: bool = False,
) -> dict[str, Any]:
    actions: list[dict[str, Any]] = []
    for workspace in workspaces[:10]:
        workspace_id = str(workspace.get("workspace_id") or "")
        if not workspace_id:
            continue
        name = str(workspace.get("name") or workspace_id)
        role = str(workspace.get("role") or "member")
        role_label = im_interface_message(f"role_{role}" if role in {"owner", "admin", "member"} else "role_member", locale)
        actions.append(
            _button(
                label=_clip(f"{name} ({role_label})", 24),
                value={
                    "bowhead_action": "workspace_select",
                    "allowed_open_id": allowed_open_id,
                    "tenant_key": tenant_key,
                    "chat_id": chat_id,
                    "workspace_id": workspace_id,
                    "locale": resolve_presentation_locale(locale),
                },
            ),
        )
    elements: list[dict[str, Any]] = [
        _markdown(im_interface_message("space_picker_intro", locale)),
    ]
    if actions:
        selected = im_interface_message("space_picker_selected", locale)
        elements.append({"tag": "action", "actions": [_selector(actions, "workspace_id", selected)] if native_selector else actions})
        elements.append(_note(selected))
    else:
        elements.append(_note(im_interface_message("space_picker_none", locale)))
    return _card(title=im_interface_message("space_picker_title", locale), template="yellow", elements=elements)


def _selector(actions: list[dict[str, Any]], option_key: str, placeholder: str) -> dict[str, Any]:
    common = {key: value for key, value in actions[0]["value"].items() if key != option_key}
    return {
        "tag": "select_static",
        "placeholder": {"tag": "plain_text", "content": placeholder[:40]},
        "value": common,
        "options": [{"text": action["text"], "value": action["value"][option_key]} for action in actions],
    }


def retry_skip_ack_card(*, action: str, locale: object = None) -> dict[str, Any]:
    label = im_interface_message("retry_received", locale) if action == "retry_step" else im_interface_message("skip_received", locale)
    return _card(
        title=label,
        template="blue",
        elements=[_markdown(im_interface_message("step_ack", locale))],
    )


def apply_event_to_state(  # noqa: PLR0911, PLR0912
    state: FeishuTurnCardState,
    event_type: str,
    payload: dict[str, Any],
) -> bool:
    if event_type == "step_list_card_created":
        state.status = "running"
        return False
    if event_type == "narrative.delta":
        delta = str(payload.get("delta") or "")
        if not delta:
            return False
        if state.progress_narrative_start is None or state.narrative_superseded:
            state.progress_narrative_start = len(state.narrative_stream)
            state.narrative_superseded = False
        state.narrative_stream += delta
        return True
    if event_type == "llm.stream_restarted":
        withdrawn = stream_restart_narrative_chars(payload)
        if withdrawn <= 0 or not state.narrative_stream:
            return False
        state.narrative_stream = state.narrative_stream[: max(0, len(state.narrative_stream) - withdrawn)]
        if state.progress_narrative_start is None:
            return False
        state.progress_narrative_start = min(state.progress_narrative_start, len(state.narrative_stream))
        return True
    if event_type == "done" or (event_type == "turn_started" and payload.get("clarification_id") is not None):
        # The browser's rule (turn-store-dispatch): the backend supersedes a narrative that a
        # rejected or replaced answer streamed; the answer card carries the final text.
        if payload.get("narrative_superseded") is True and not state.narrative_superseded:
            state.narrative_superseded = True
            return True
        return False
    if event_type == "step_started":
        step_id = str(payload.get("step_id") or "")
        if not step_id:
            return False
        # Code being written streams into the browser's code box; a card has none, so it would show the raw
        # streamed arguments. The run step that follows keeps the card's "run code" row (turn visibility FR5).
        if payload.get("step_type") == "lead_thinking_writing" and payload.get("code_language"):
            return False
        if payload.get("tool_name") == "clarification_ask":
            return False
        is_new_step = step_id not in state.steps
        title = _step_title(payload, state.locale)
        step = state.steps.get(step_id) or FeishuStepView(step_id=step_id, title=title)
        step.title = title
        step.state = "running"
        # Only the user-facing preview is safe for the compact card.
        step.detail = str(payload.get("input_preview") or "")
        step.step_type = str(payload.get("step_type") or "")
        step.tool_name = payload.get("tool_name")
        step.parent_step_id = payload.get("parent_step_id")
        step.concurrency_group_id = payload.get("concurrency_group_id")
        state.steps[step_id] = step
        if is_new_step:
            state.progress_step_id = step_id
            state.progress_narrative_start = None
        return state.progress_narrative_start is None and state.progress_step_id == step_id
    if event_type == "step_done":
        step_id = str(payload.get("step_id") or "")
        step = state.steps.get(step_id)
        if not step:
            return False
        state_value = str(payload.get("state") or "success")
        step.state = "failed" if state_value == "failure" else state_value
        step.output = str(payload.get("output_preview") or payload.get("result_preview") or "")
        error = payload.get("error")
        if isinstance(error, dict):
            step.output = im_error_message(str(error.get("code") or error.get("error_code") or "lead_internal_error"), state.locale)
        return state.progress_narrative_start is None and state.progress_step_id == step_id
    if event_type == "step_list_card_finalized":
        state.status = str(payload.get("state") or "completed")
        return True
    if event_type == "turn.resumed":
        state.final_answer = ""
        state.answer_received = state.report_changed = False
        state.inline_artifacts = []
        return False
    if event_type in {"final_answer", "lead.final.payload"}:
        artifacts = payload.get("inline_artifacts")
        if isinstance(artifacts, list) or event_type == "lead.final.payload":
            state.inline_artifacts = artifacts if isinstance(artifacts, list) else []
        if event_type == "lead.final.payload":
            changes = payload.get("report_changes")
            state.report_changed = isinstance(changes, dict) and bool(changes.get("added") or changes.get("updated"))
            return False
        state.final_answer = str(payload.get("text") or "")
        state.answer_received = True
        state.status = "completed"
        return True
    if event_type in {"turn_failed", "turn_aborted", "error"}:
        state.status = "failed"
        default_code = "user_cancel" if event_type == "turn_aborted" else "lead_internal_error"
        state.failure_reason = str(payload.get("reason") or payload.get("code") or default_code)
        return True
    return False


def _step_title(payload: dict[str, Any], locale: object) -> str:
    """Localize generated tool headers while preserving user-authored step titles."""
    tool_name = str(payload.get("tool_name") or "")
    canonical = canonical_tool_name(LEGACY_TRACE_NAMES.get(tool_name, tool_name))
    header = str(payload.get("header_zh") or "")
    entry = TOOL_DISPLAY.get(canonical)
    if entry is not None:
        writing_headers = {
            "python_sandbox": "写代码 (Python)",
            "bi_query": "写查询 (SQL)",
            "kb_search": "查知识库 (KB)",
            "web_search": "搜网络 (Web)",
        }
        generated_headers = {"", tool_name, entry["display_zh"], f"调用 {entry['display_zh']}"}
        if canonical in writing_headers:
            generated_headers.add(writing_headers[canonical])
        if header in generated_headers:
            language = resolve_presentation_locale(locale).split("-", 1)[0]
            return str(entry.get(f"display_{language}") or entry["display_en"])
    if tool_name.startswith("teammcp."):
        operation = tool_name.rsplit(".", 1)[-1]
        if header in {"", tool_name, f"团队工具 · {operation}", f"调用 团队工具 · {operation}"}:
            return im_interface_message("team_tool", locale, operation=operation)
    return header if header and header != tool_name else im_interface_message("step_title", locale)


def _step_heading(state: str, title: str) -> str:
    if state in {"success", "done"}:
        return f"✓ **{title}**"
    if state in {"failure", "failed"}:
        return f"✕ **{title}**"
    return f"**{title}**"


def _answer_elements(
    lines: list[str],
    code_lines: set[int],
    *,
    artifacts: list[dict[str, Any]] | None = None,
    charts_as_notes: int = 0,
    locale: object = None,
    table_limit: int = MAX_TABLES_PER_CARD,
) -> list[dict[str, Any]]:
    elements: list[dict[str, Any]] = []
    buffer: list[str] = []
    idx = 0
    tables_used = 0
    while idx < len(lines):
        table = _parse_markdown_table(lines, idx, code_lines)
        if table is None:
            if buffer or lines[idx] or idx in code_lines:
                buffer.append(lines[idx])
            idx += 1
            continue
        if buffer:
            if buffer[-1] == "" and idx - 1 not in code_lines:
                buffer.pop()
            elements.append(_markdown_component("\n".join(buffer)))
        buffer = []
        headers, rows, idx = table
        if tables_used < table_limit:
            shown_headers = headers[:MAX_RESULT_TABLE_COLUMNS]
            shown_rows = [[_clip(cell, 160) for cell in row[: len(shown_headers)]] for row in rows[:MAX_TABLE_ROWS]]
            elements.append(_table_component(shown_headers, shown_rows))
            if len(shown_rows) < len(rows) or len(shown_headers) < len(headers):
                elements.append(_table_range_note(len(shown_rows), len(rows), len(shown_headers), len(headers), locale))
        elif tables_used == table_limit:
            elements.append(_note(im_interface_message("tables_in_full_result", locale)))
        tables_used += 1
    if buffer:
        elements.append(_markdown_component("\n".join(buffer)))
    structured_tables = _result_tables(artifacts or [])
    remaining = max(table_limit - tables_used, 0)
    for table in structured_tables[:remaining]:
        elements.extend(_structured_table_components(table, locale))
    if len(structured_tables) > remaining and tables_used <= table_limit:
        elements.append(_note(im_interface_message("tables_in_full_result", locale)))
    chart_elements = _chart_components_from_artifacts(artifacts or [], charts_as_notes=charts_as_notes, locale=locale)
    if chart_elements:
        if elements:
            elements.append(_hr())
        elements.extend(chart_elements)
    return elements or [_markdown_component(im_interface_message("completed", locale))]


def _result_tables(artifacts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    tables = []
    for artifact in artifacts:
        if not isinstance(artifact, dict):
            continue
        if artifact.get("kind") == "table" and isinstance(data := artifact.get("data"), dict):
            tables.append(data)
        elif artifact.get("kind") == "chart" and isinstance(spec := artifact.get("spec"), dict):
            views = spec.get("views")
            specs = [view.get("spec") for view in views[:6] if isinstance(view, dict)] if isinstance(views, list) and views else [spec]
            tables.extend(
                child
                for child in specs
                if isinstance(child, dict) and isinstance(kind := child.get("kind"), str) and kind != "kpi" and kind not in _NATIVE_CHART_KINDS
            )
    return tables


def _structured_table_components(table: dict[str, Any], locale: object) -> list[dict[str, Any]]:
    columns, rows = table.get("columns"), table.get("rows")
    if not isinstance(columns, list) or not columns or not isinstance(rows, list) or not rows:
        return [_note(im_interface_message("tables_in_full_result", locale))]
    headers, keys, column_defs = [], [], []
    for column in columns[:MAX_RESULT_TABLE_COLUMNS]:
        column = {"key": column} if isinstance(column, str) else column
        if not isinstance(column, dict) or not isinstance(key := column.get("key"), str):
            return [_note(im_interface_message("tables_in_full_result", locale))]
        label = str(column.get("header") or key)
        unit = column.get("unit") or ("%" if column.get("percent_scale") or column.get("format") == "percent" else "")
        headers.append(f"{label} ({unit})" if unit and not label.endswith((f"({unit})", f"（{unit}）", f" {unit}", "%")) else label)
        keys.append(key)
        column_defs.append(column)
    values = []
    for row in rows[:MAX_TABLE_ROWS]:
        if isinstance(row, list):
            row = dict(zip(keys, row, strict=False))
        if not isinstance(row, dict):
            return [_note(im_interface_message("tables_in_full_result", locale))]
        values.append([_table_cell(row.get(key), column) for key, column in zip(keys, column_defs, strict=True)])
    total = table.get("row_count")
    total = max(total, len(rows)) if type(total) is int else len(rows)
    components = []
    if title := table.get("caption") or table.get("title"):
        components.append(_note(resolve_markers(str(title), locale=normalize_im_locale(locale))))
    components.append(_table_component(headers, values))
    if total > len(values) or len(columns) > len(headers):
        components.append(_table_range_note(len(values), total, len(headers), len(columns), locale))
    return components


def _table_range_note(rows: int, total_rows: int, cols: int, total_cols: int, locale: object) -> dict[str, Any]:
    return _note(im_interface_message("result_table_range", locale, rows=rows, total_rows=total_rows, cols=cols, total_cols=total_cols))


def _table_cell(value: Any, column: dict[str, Any]) -> str:
    if isinstance(value, dict):
        value = value.get("delta", value.get("bar"))
    if value is None:
        return "—"
    if column.get("percent_scale") == "fraction" and type(value) in {int, float}:
        value = format(Decimal(str(value)) * 100, "f")
    return _clip(str(value), 160)


def _chart_components_from_artifacts(
    artifacts: list[dict[str, Any]],
    *,
    charts_as_notes: int = 0,
    locale: object = None,
) -> list[dict[str, Any]]:
    """Render card charts and disclose any that do not fit.

    At most MAX_CHARTS_PER_CARD charts fit in one card. charts_as_notes replaces
    trailing charts with web-view guidance when the answer card exceeds its limit.
    """
    drawable: list[tuple[list[dict[str, Any]], dict[str, Any]]] = []
    for artifact in artifacts:
        if not isinstance(artifact, dict) or artifact.get("kind") != "chart":
            continue
        spec = artifact.get("spec")
        if not isinstance(spec, dict):
            continue
        views = spec.get("views")
        specs = (
            [view["spec"] for view in views[:6] if isinstance(view, dict) and isinstance(view.get("spec"), dict) and not view["spec"].get("views")]
            if isinstance(views, list) and views
            else [spec]
        )
        # Each child consumes a chart slot; unsupported tables/KPI consume none.
        for child in specs:
            components = _chart_component_from_bowhead_spec(child, locale=locale)
            if components:
                drawable.append((components, child))
    # Count occupied chart slots, not components: one chart may include an explanatory `_note`.
    groups = drawable[:MAX_CHARTS_PER_CARD]
    overflow = drawable[MAX_CHARTS_PER_CARD:]
    keep = len(groups) - max(0, charts_as_notes)
    charts: list[dict[str, Any]] = []
    for index, (components, spec) in enumerate(groups):
        charts.extend(components if index < keep else [_too_big_for_card_note(spec, locale=locale)])
    if overflow:
        charts.append(_overflow_charts_note([spec for _c, spec in overflow], locale=locale))
    return charts


#: Maximum chart titles named in the overflow note; too many titles inflate the card themselves.
_MAX_NAMED_OVERFLOW_CHARTS = 3
#: Per-title character cap when naming charts. `_note` hard-truncates at 300 chars; **navigation guidance is last**.
#: Without title truncation, three long titles consume the entire Web-view instruction (review: 3×420-char titles
#: removed it). Longest title in the 116 corpus is 60 chars, so normally this does not trigger.
_MAX_OVERFLOW_TITLE_CHARS = 24


def _overflow_charts_note(specs: list[dict[str, Any]], *, locale: object = None) -> dict[str, Any]:
    """一张卡放不下这么多图时，用**一条**提示交代还有哪些，而不是逐张加一条。"""
    titles = [str(s.get("title") or im_interface_message("chart", locale)) for s in specs]

    def _short(x: str) -> str:
        x = " ".join(x.split())  # Newlines would split the note into two lines.
        return x if len(x) <= _MAX_OVERFLOW_TITLE_CHARS else x[: _MAX_OVERFLOW_TITLE_CHARS - 1] + "…"

    named = im_interface_message("list_separator", locale).join(
        im_interface_message("quote_title", locale, title=_short(x)) for x in titles[:_MAX_NAMED_OVERFLOW_CHARTS]
    )
    if len(titles) > _MAX_NAMED_OVERFLOW_CHARTS:
        named += " " + im_interface_message("other_titles", locale)
    return _note(im_interface_message("charts_overflow", locale, count=len(titles), titles=named))


def _too_big_for_card_note(spec: dict[str, Any], *, locale: object = None) -> dict[str, Any]:
    title = _clip(str(spec.get("title") or im_interface_message("chart", locale)), _MAX_OVERFLOW_TITLE_CHARS)
    rows = spec.get("rows")
    have = len(rows) if isinstance(rows, list) else 0
    total = spec.get("row_count")
    total = total if isinstance(total, int) and not isinstance(total, bool) and total > have else have
    return _note(im_interface_message("chart_too_big", locale, title=title, total=total))


def _chart_component_from_bowhead_spec(spec: dict[str, Any], *, locale: object = None) -> list[dict[str, Any]]:
    """Render every row of a chart, or direct the reader to the web view.

    A chart beyond MAX_CHART_ROWS or the card byte limit must not be silently
    truncated. Charts whose source already contains a top-N selection retain the
    same partial-data notice shown in the web interface.
    """
    kind = spec.get("kind")
    if not isinstance(kind, str) or kind not in _NATIVE_CHART_KINDS:
        return []
    rows = spec.get("rows")
    columns = spec.get("columns")
    if not isinstance(rows, list) or not rows:
        return []
    if not isinstance(columns, list) or not columns:
        return []
    dict_rows = [row for row in rows if isinstance(row, dict)]
    if len(dict_rows) > MAX_CHART_ROWS:
        return [_too_big_for_card_note(spec, locale=locale)]
    clean_rows = [{str(k): v for k, v in row.items() if _is_chart_scalar(v)} for row in dict_rows]
    if not clean_rows:
        return []
    chart_spec = _to_feishu_vchart_spec(spec, clean_rows, columns, locale=locale)
    if chart_spec is None:
        return []
    components: list[dict[str, Any]] = [
        {
            "tag": "chart",
            "aspect_ratio": "16:9",
            "color_theme": "brand",
            "preview": True,
            "chart_spec": chart_spec,
        }
    ]
    # When backend caps series (`chart/infer.py`'s `_cap_time_series`), missing rows **are** those omitted series:
    # retaining 15 of 59 provinces reduces rows 708→180. Describing rows as the first 180 items
    # confuses series count with row count. These describe the same reduction; use only the correct one, matching Web chart notes.
    sampled = downsampled_points(spec)
    if sampled is not None:
        pts_shown, pts_total = sampled
        components.append(_note(im_interface_message("chart_sampled", locale, total=pts_total, shown=pts_shown)))
    capped = capped_series(spec)
    if capped is not None:
        shown, stotal = capped
        components.append(_note(im_interface_message("chart_capped", locale, total=stotal, shown=shown)))
        # Yield only when **all row reduction comes from series capping** (`top_n` absent), matching Web chart captions.
        if spec.get("top_n") is None:
            return components
    if sampled is not None:
        return components  # Missing rows are sampled time points, not merely the first N items.
    total = spec.get("row_count")
    if isinstance(total, int) and not isinstance(total, bool) and total > len(dict_rows):
        components.append(_note(im_interface_message("chart_rows", locale, shown=len(dict_rows), total=total)))
    return components


def _to_feishu_vchart_spec(
    spec: dict[str, Any],
    rows: list[dict[str, Any]],
    columns: list[Any],
    *,
    locale: object = None,
) -> dict[str, Any] | None:
    kind = str(spec.get("kind") or "table")
    col_defs = [col for col in columns if isinstance(col, dict)]
    if kind in {"table", "kpi"}:
        return None
    if kind == "pie":
        cat = _first_col_key(col_defs, types={"categorical", "date"})
        val = _first_col_key(col_defs, types={"numeric"})
        if not cat or not val:
            return None
        return _base_vchart(
            chart_type="pie",
            title=str(spec.get("title") or im_interface_message("chart", locale)),
            rows=rows,
            extra={"categoryField": cat, "valueField": val},
        )
    if kind == "scatter":
        nums = _col_keys(col_defs, types={"numeric"})
        if len(nums) < 2:
            return None
        return _base_vchart(
            chart_type="scatter",
            title=str(spec.get("title") or im_interface_message("chart", locale)),
            rows=rows,
            extra={"xField": nums[0], "yField": nums[1]},
        )
    x_key = _first_role_key(col_defs, "x") or _first_col_key(
        col_defs,
        types={"date", "categorical"},
    )
    y_keys = _role_keys(col_defs, "y") or _col_keys(col_defs, types={"numeric"})
    if not x_key or not y_keys:
        return None
    color_key = _first_role_key(col_defs, "color")
    chart_type = "area" if kind == "area_stacked" else "line" if kind == "line" else "bar"
    if len(y_keys) > 1 and not color_key:
        rows, color_key, y_key = _wide_to_long(rows, x_key=x_key, y_keys=y_keys[:4])
    else:
        y_key = y_keys[0]
    extra: dict[str, Any] = {"xField": x_key, "yField": y_key}
    if color_key:
        extra["seriesField"] = color_key
    if kind == "hbar":
        extra["direction"] = "horizontal"
        extra["xField"] = y_key
        extra["yField"] = x_key
    if kind in {"stacked_bar", "area_stacked"} and color_key:
        extra["stack"] = True
    return _base_vchart(
        chart_type=chart_type,
        title=str(spec.get("title") or im_interface_message("chart", locale)),
        rows=rows,
        extra=extra,
    )


def _base_vchart(
    *,
    chart_type: str,
    title: str,
    rows: list[dict[str, Any]],
    extra: dict[str, Any],
) -> dict[str, Any]:
    return {
        "type": chart_type,
        "title": {"visible": True, "text": title[:80]},
        "data": {"values": rows},
        "legends": {"visible": True},
        "tooltip": {"visible": True},
        **extra,
    }


def _wide_to_long(
    rows: list[dict[str, Any]],
    *,
    x_key: str,
    y_keys: list[str],
) -> tuple[list[dict[str, Any]], str, str]:
    out: list[dict[str, Any]] = []
    for row in rows:
        for y_key in y_keys:
            out.append({x_key: row.get(x_key), "series": y_key, "value": row.get(y_key)})
    return out, "series", "value"


def _first_role_key(columns: list[dict[str, Any]], role: str) -> str | None:
    return next((str(col.get("key")) for col in columns if col.get("role") == role and col.get("key")), None)


def _role_keys(columns: list[dict[str, Any]], role: str) -> list[str]:
    return [str(col.get("key")) for col in columns if col.get("role") == role and col.get("key")]


def _first_col_key(columns: list[dict[str, Any]], *, types: set[str]) -> str | None:
    return next(
        (str(col.get("key")) for col in columns if str(col.get("type") or "") in types and col.get("key")),
        None,
    )


def _col_keys(columns: list[dict[str, Any]], *, types: set[str]) -> list[str]:
    return [str(col.get("key")) for col in columns if str(col.get("type") or "") in types and col.get("key")]


def _is_chart_scalar(value: Any) -> bool:
    return value is None or isinstance(value, str | int | float | bool)


def _parse_markdown_table(
    lines: list[str],
    start: int,
    code_lines: set[int] | frozenset[int] = frozenset(),
) -> tuple[list[str], list[list[str]], int] | None:
    if start + 1 >= len(lines) or start in code_lines or start + 1 in code_lines:
        return None
    header = _split_table_row(lines[start])
    separator = _split_table_row(lines[start + 1])
    if len(header) < 2 or len(separator) != len(header):
        return None
    if not all(_is_table_separator(cell) for cell in separator):
        return None
    rows: list[list[str]] = []
    idx = start + 2
    while idx < len(lines) and idx not in code_lines:
        row = _split_table_row(lines[idx])
        if len(row) != len(header):
            break
        rows.append(row)
        idx += 1
    if not rows:
        return None
    return header, rows, idx


def _split_table_row(line: str) -> list[str]:
    """只在**未转义**的竖线处切列。

    裸 `split("|")` 会把单元格内的字面竖线 `\\|` 当分隔符，该行列数 +1；而
    `_parse_markdown_table` 用列数做硬约束 ⇒ `break` ⇒ **该行及其之后的所有行被静默丢掉**
    （出现在表头行则整张表退化成裸文本）。上游 `markdown-pm.ts::_serializeTableCell`
    正是把 `|` 写成 `\\|`，往返越多越容易撞上。
    """
    stripped = line.strip()
    if "|" not in stripped:
        return []
    if stripped.startswith("|"):
        stripped = stripped[1:]
    if stripped.endswith("|") and not stripped.endswith("\\|"):
        stripped = stripped[:-1]
    return [cell.strip() for cell in _UNESCAPED_PIPE_RE.split(stripped)]


def _is_table_separator(cell: str) -> bool:
    """GFM spec：每格**一个或多个**连字符即合法，`|-|-|` / `|:-:|:-:|` 都是表。

    要求 `len >= 3` 会把这类合法表整张判不出来，退化成 `tag:"markdown"` 的裸文本。
    """
    value = cell.strip()
    if value.startswith(":"):
        value = value[1:]
    if value.endswith(":"):
        value = value[:-1]
    return bool(value) and set(value) <= {"-"}


def _table_component(headers: list[str], rows: list[list[str]]) -> dict[str, Any]:
    columns = [
        {
            "name": f"col_{idx}",
            "display_name": _strip_markdown(header)[:80],
            "data_type": "text",
            "horizontal_align": "left",
            "vertical_align": "top",
            "width": "auto",
        }
        for idx, header in enumerate(headers[:50])
    ]
    return {
        "tag": "table",
        "page_size": min(MAX_TABLE_ROWS, max(1, len(rows))),
        "row_height": "middle",
        "header_style": {
            "text_align": "left",
            "text_size": "normal",
            "background_style": "none",
            "text_color": "grey",
            "bold": True,
            "lines": 1,
        },
        "columns": columns,
        "rows": [{f"col_{idx}": _strip_markdown(cell) for idx, cell in enumerate(row[: len(columns)])} for row in rows],
    }


def _card(*, title: str | None, template: str, elements: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "config": {
            "wide_screen_mode": True,
            "update_multi": True,
        },
        **({"header": {"template": template, "title": {"tag": "plain_text", "content": title[:80]}}} if title is not None else {}),
        "elements": elements,
    }


def _markdown(content: str) -> dict[str, Any]:
    return {
        "tag": "div",
        "text": {"tag": "lark_md", "content": _clip(content, MAX_CARD_MARKDOWN_CHARS)},
    }


def _markdown_component(content: str) -> dict[str, Any]:
    return {
        "tag": "markdown",
        "content": _clip(content, MAX_CARD_MARKDOWN_CHARS),
    }


def _note(content: str) -> dict[str, Any]:
    return {
        "tag": "note",
        "elements": [{"tag": "plain_text", "content": content[:300]}],
    }


def _hr() -> dict[str, Any]:
    return {"tag": "hr"}


def _button(label: str, value: dict[str, Any]) -> dict[str, Any]:
    return {
        "tag": "button",
        "text": {"tag": "plain_text", "content": label},
        "type": "default",
        "value": value,
    }


def _url_button(label: str, url: str) -> dict[str, Any]:
    return {
        "tag": "button",
        "text": {"tag": "plain_text", "content": label},
        "type": "primary",
        "url": url,
    }


def _clip(text: str, max_chars: int) -> str:
    if len(text) <= max_chars:
        return text
    return text[: max_chars - 20].rstrip() + "\n…"


def _escape_email(email: str) -> str:
    return re.sub(r"([\\\[\]()*_~`!])", r"\\\1", _escape_md(email.replace("&", "&amp;")))


def _escape_md(text: str) -> str:
    return text.replace("<", "&lt;").replace(">", "&gt;")


def _strip_markdown(text: str) -> str:
    """剥掉内联标记 → 纯文本（表格单元格用；卡片的 table 组件不解析 markdown）。

    末尾反转义：单元格是**渲染终点**，`\\-37.5%` / `1\\. 第一` / `a\\|b` 里的反斜杠
    必须还原，否则原样印给用户。放在最后是因为放前面会让 `\\*` 变回 `*` 再被剥掉。
    """
    stripped = text.replace("**", "").replace("__", "").replace("`", "").strip()
    return _MD_ESCAPE_RE.sub(r"\1", stripped)
