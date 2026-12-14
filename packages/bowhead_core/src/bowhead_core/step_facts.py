"""Facts a step row shows, worded by the interface in its current language (turn visibility FR3, FR4).

docs/sprints/turn-visibility-2026-11-20/tech-design.md §3.3. Step events keep their text fields
(`input_preview`, `output_preview`) for older readers; a `facts` object beside them carries the
plain facts instead of sentences, so the interface words them in Chinese, English, German or
French and never shows a MIME type, byte count, enum code or parser message. Events without
`facts` (earlier Turns) keep showing their stored text. The image, ``query_value`` and ``query_rows`` facts
come from docs/sprints/english-run-audit-2026-12-11/tech-design.md §S3.

Every facts object is ``{"v": 1, "kind": <kind>, ...}``. Kinds:

- ``attachment_read``: an attachment parsed for the Turn. Started: ``filename``, ``size_bytes``.
  Done: ``chars_read``, ``truncated``; for an image ``content_kind: "image"`` instead, with ``image_input``
  saying what the Turn's model gets: ``model_reads`` (the image is sent and the model's settings declare image
  input), ``model_without_image_input`` (the image is still sent, but the settings do not declare image input), or ``format_unsupported`` (this image format is never sent
  to a model). ``image_input`` is omitted when the router cannot tell. The parser's note stays model-only.
- ``canvas_added`` / ``canvas_not_added``: a Canvas write. ``section_kind`` is the chart or section
  kind (``hbar``, ``image``); ``reason`` is the skip code.
- ``code_outputs``: a sandbox run that succeeded. ``count`` and ``types`` (file extensions in
  saving order) of the files it saved, its stdout record excluded.
- ``result_lookup``: a ``find_results`` call. ``result_kind`` and/or ``name``.
- ``query_value``: a ``bi_query`` batch of one query that returned one row. ``column`` (the first non-empty
  column, a data label), ``value`` (a finite number or text of at most 40 characters), ``unit`` (the measure's
  unit label from the result's ``_units``, data language, when known) and ``ratio: true`` for a float between 0
  and 1, which the interface shows as a percentage. The interface formats the number for its language.
- ``query_rows``: one sub-step of a batched ``bi_query`` (``sub_steps[i].facts``). ``rows`` is the row count.
- ``query_batch``: any other successful ``bi_query`` batch. ``queries``, ``succeeded``, ``failed`` (omitted when
  none failed), and one of ``rows`` (the rows the succeeded queries returned, when more than zero), ``no_data: true``
  (they returned none) or ``empty_row: true`` (one query returned one row without a non-empty cell). A one-query,
  one-row batch whose query failed keeps its stored text (English run audit follow-up).
- ``arguments_retry``: the model's arguments could not be parsed; the call is sent back for repair.
- ``return_sent_back``: a ``subagent_return`` the runtime refused, so the helper revises and returns again.
  ``reason`` is ``return_format_invalid`` or ``clarification_incomplete`` when the refusal names one; the refusal's
  text for the model never reaches the row (English run audit follow-up).
- ``scheduled_job_created``: Lead's ``scheduled_job_create`` saved a task. ``job_id``, ``name``, ``cron``,
  ``tz``, ``next_run_at`` (null for a manual task), ``session_strategy``, ``notify_email_count``, and for a bound
  task ``bound_form`` plus ``bound_name`` when the form stores a skill name. The chat card under the answer is
  built from this snapshot (docs/sprints/scheduled-tasks-optimization-2026-12-07/tech-design.md §2).
"""

from __future__ import annotations

import math
from pathlib import PurePosixPath
from typing import Any

FACTS_VERSION = 1
_MAX_TYPES = 4
_MAX_NAME_CHARS = 80
_MAX_JOB_NAME_CHARS = 60
_STRATEGIES = frozenset({"fresh", "anchor"})
_BOUND_FORMS = frozenset({"personal_skill", "team_skill", "team_subagent"})
_IMAGE_INPUTS = frozenset({"model_reads", "model_without_image_input", "format_unsupported"})
_MAX_VALUE_CHARS = 40
_MAX_UNIT_CHARS = 20
_RETURN_SENT_BACK_REASONS = frozenset({"return_format_invalid", "clarification_incomplete"})


def _facts(kind: str, **fields: Any) -> dict[str, Any]:
    return {"v": FACTS_VERSION, "kind": kind, **{key: value for key, value in fields.items() if value is not None}}


def attachment_started(filename: str | None, size_bytes: Any) -> dict[str, Any]:
    name = filename.strip() if isinstance(filename, str) and filename.strip() and filename != "?" else None
    size = int(size_bytes) if isinstance(size_bytes, int | float) and size_bytes >= 0 else None
    return _facts("attachment_read", filename=name, size_bytes=size)


def attachment_done(chars_read: int, truncated: bool) -> dict[str, Any]:
    return _facts("attachment_read", chars_read=max(int(chars_read), 0), truncated=bool(truncated))


def attachment_image(image_input: str | None) -> dict[str, Any]:
    """A parsed image: what the Turn's model gets, never the parser's note for the model."""
    return _facts("attachment_read", content_kind="image", image_input=image_input if image_input in _IMAGE_INPUTS else None)


def bi_query_single_value(result: Any) -> tuple[str, Any] | None:
    """The first non-empty cell of a one-query, one-row ``bi_query`` batch, or None.

    The step summary shows this cell (``Revenue: 5.96B``); the text summary for older readers and the
    ``query_value`` facts both read it from here so they name the same column.
    """
    results = result.get("results") if isinstance(result, dict) else None
    if not isinstance(results, list) or len(results) != 1 or not isinstance(results[0], dict):
        return None
    rows = results[0].get("sample_rows")
    if not isinstance(rows, list) or len(rows) != 1 or not isinstance(rows[0], dict):
        return None
    for key, value in rows[0].items():
        if value not in (None, "", 0) and isinstance(value, str | int | float):
            return str(key), value
    return None


def bi_query_result_rows(result: Any) -> int | None:
    """Rows one query of a ``bi_query`` batch returned: ``total_rows``, else the sample's length, else ``row_count``.

    The sample is capped by the tool result budget, which never drops ``total_rows``.
    """
    if not isinstance(result, dict):
        return None
    total = result.get("total_rows")
    if isinstance(total, int | float):
        return int(total)
    sample = result.get("sample_rows")
    if isinstance(sample, list):
        return len(sample)
    count = result.get("row_count")
    if isinstance(count, int | float):
        return int(count)
    return None


def _query_batch(result: dict[str, Any]) -> dict[str, Any] | None:
    """The batch summary's counts (``3 queries · 3 ok · 86 rows``) as facts; mirrors the stored text."""
    results = result.get("results")
    if not isinstance(results, list):
        return None
    succeeded = [item for item in results if isinstance(item, dict) and item.get("ok") is not False]
    counts = [count for count in (bi_query_result_rows(item) for item in succeeded) if count is not None]
    total = sum(counts)
    first = results[0] if results else None
    sample = first.get("sample_rows") if isinstance(first, dict) else None
    one_row = len(results) == 1 and isinstance(sample, list) and len(sample) == 1 and isinstance(sample[0], dict)
    if one_row and bi_query_single_value(result) is not None:
        # The stored text names the cell of a failed query; `query_value` covers the succeeded one.
        return None
    return _facts(
        "query_batch",
        queries=len(results),
        succeeded=len(succeeded),
        failed=(len(results) - len(succeeded)) or None,
        rows=total if not one_row and total > 0 else None,
        no_data=True if not one_row and total <= 0 and counts else None,
        empty_row=True if one_row else None,
    )


def _query_value(result: dict[str, Any]) -> dict[str, Any] | None:
    cell = bi_query_single_value(result)
    first = result["results"][0] if cell is not None else None
    if cell is None or first.get("ok") is False:
        return None
    column, value = cell
    if isinstance(value, bool) or (isinstance(value, float) and not math.isfinite(value)):
        return None
    units = first.get("_units")
    unit = _text(units.get(column), _MAX_UNIT_CHARS) if isinstance(units, dict) else None
    return _facts(
        "query_value",
        column=column[:_MAX_NAME_CHARS],
        value=value[:_MAX_VALUE_CHARS] if isinstance(value, str) else value,
        unit=unit,
        ratio=True if isinstance(value, float) and 0 < abs(value) <= 1 else None,
    )


def query_rows(rows: int) -> dict[str, Any]:
    """One sub-step of a batched ``bi_query``: how many rows that query returned."""
    return _facts("query_rows", rows=max(int(rows), 0))


def input_facts(tool_name: str, args: Any) -> dict[str, Any] | None:
    """Facts for a Tool call's step row when it starts; None leaves the stored text alone."""
    if not isinstance(args, dict):
        return None
    if "_args_parse_error" in args:
        # The router puts its repair hint for the model here; it is never a label.
        return _facts("arguments_retry")
    if tool_name == "find_results":
        from bowhead_core.result_lookup import KINDS

        kind = args.get("kind")
        name = args.get("name")
        return _facts(
            "result_lookup",
            result_kind=kind if isinstance(kind, str) and kind in KINDS else None,
            name=name.strip()[:_MAX_NAME_CHARS] if isinstance(name, str) and name.strip() else None,
        )
    return None


def _saved_outputs(result: dict[str, Any]) -> list[dict[str, Any]] | None:
    """The saved files as records. The sandbox Tool lists them twice: `output_artifacts` holds the
    records (with `data_role` on the stdout record) and its top-level `outputs` only the bare names, so
    the records are read first. The runner's own `result_json.outputs` holds records too."""
    nested = result.get("result_json")
    for holder, key in ((result, "output_artifacts"), (nested, "output_artifacts"), (nested, "outputs"), (result, "outputs")):
        items = holder.get(key) if isinstance(holder, dict) else None
        if isinstance(items, list):
            return [
                item if isinstance(item, dict) else {"name": item} for item in items if isinstance(item, dict) or (isinstance(item, str) and item)
            ]
    return None


def output_facts(tool_name: str, result: Any, *, succeeded: bool) -> dict[str, Any] | None:
    """Facts for a Tool call's step row when it finishes; None leaves the stored text alone."""
    if tool_name == "subagent_return" and isinstance(result, dict) and result.get("ok") is False:
        code = result.get("error_code")
        return _facts("return_sent_back", reason=code if code in _RETURN_SENT_BACK_REASONS else None)
    if not succeeded or not isinstance(result, dict):
        return None
    from bowhead_core.tool_category import is_canvas_add_tool

    if is_canvas_add_tool(tool_name):
        kind = result.get("kind") or tool_name.removeprefix("canvas_add_").removeprefix("add_")
        if result.get("skipped"):
            return _facts("canvas_not_added", reason=str(result["skipped"]))
        return _facts("canvas_added", section_kind=str(kind)) if kind else None
    if tool_name == "scheduled_job_create":
        return _scheduled_job_created(result)
    if tool_name == "bi_query":
        return _query_value(result) or _query_batch(result)
    if tool_name == "python_sandbox":
        outputs = _saved_outputs(result)
        if outputs is None:
            return None
        types: list[str] = []
        count = 0
        for item in outputs:
            if item.get("data_role") == "stdout":
                continue
            count += 1
            suffix = PurePosixPath(str(item.get("name") or item.get("filename") or "")).suffix.lower().lstrip(".")
            if suffix and suffix not in types and len(types) < _MAX_TYPES:
                types.append(suffix)
        return _facts("code_outputs", count=count, types=types)
    return None


def _text(value: Any, limit: int) -> str | None:
    return value.strip()[:limit] if isinstance(value, str) and value.strip() else None


def _scheduled_job_created(result: dict[str, Any]) -> dict[str, Any] | None:
    """The saved task as the chat card shows it; None unless the result is a complete success."""
    if result.get("ok") is not True:
        return None
    job_id, name, cron, tz = (_text(result.get(key), 200) for key in ("job_id", "name", "cron", "tz"))
    if not (job_id and name and cron and tz):
        return None
    if cron != "@manual" and len(cron.split()) != 5:
        return None
    strategy = result.get("session_strategy")
    count = result.get("notify_email_count")
    form = result.get("bound_form")
    bound_form = form if isinstance(form, str) and form in _BOUND_FORMS else None
    return _facts(
        "scheduled_job_created",
        job_id=job_id,
        name=name[:_MAX_JOB_NAME_CHARS],
        cron=cron,
        tz=tz,
        next_run_at=_text(result.get("next_run_at"), 64),
        session_strategy=strategy if strategy in _STRATEGIES else "fresh",
        notify_email_count=count if type(count) is int and count >= 0 else 0,
        bound_form=bound_form,
        bound_name=_text(result.get("bound_name"), _MAX_NAME_CHARS) if bound_form in {"personal_skill", "team_skill"} else None,
    )
