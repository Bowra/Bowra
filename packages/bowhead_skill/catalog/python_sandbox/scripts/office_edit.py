"""Change text, table cells and chart values in an existing .pptx or .docx, keeping everything else.

    from office_edit import deck_items, deck_edits, doc_items, doc_edits

    for item in deck_items("deck.pptx"):     # every text box, table and chart, slide by slide
        print(item["slide"], item["shape_id"], item["name"], item["kind"], item.get("paragraphs"))
    deck_edits("deck.pptx", "deck.pptx", [
        {"slide": 3, "shape_id": 2, "text": "2025 年一季度总体表现"},                      # paragraph 0
        {"slide": 4, "shape_id": 4, "paragraph": 2, "text": "3 月：复工带动回升至 1,250 万元，环比增长 38.1%。"},
        {"slide": 5, "shape_id": 3, "row": 2, "col": 3, "text": "+12.5%"},
        {"slide": 4, "shape_id": 3, "series": [{"name": "2025 年（万元）", "values": [820, 905, 1250]},
                                               {"name": "2024 年（万元）", "values": [860, 870, 1090]}]},
    ])

    doc = doc_items("report.docx")           # {"refusal": None or why the file cannot be edited, "paragraphs": [...]}
    doc_edits("report.docx", "report.docx", [{"key": "document:b4", "text": "…"}])

These are the in-browser editors' own writers. Only the characters that differ change: every
unchanged character keeps its run (bold, colour, size, font), and a changed or added character
takes the style of the text around it. Parts of the file that no edit touches are copied byte for
byte, and slide and shape ids stay the same.

Decks: an edit names its shape by `slide` (from 1) and `shape_id`, as `deck_items` and
`pptx_fill.describe` print them, or by `key`. `paragraph` (from 0) picks a paragraph of a text box;
it may be left out when the box has one paragraph. `row` and `col` (from 0) pick a table cell. A
chart edit gives every series by name, in order, with one value per category (None for a gap);
categories and series names stay. `\\n` inside a paragraph's text is a line break in that paragraph;
a field (slide number, date) shows as `￼` and must stay where it is.

Word: `key` is a paragraph's key from `doc_items` (table cells included); `\\n` is a line break.

`expect` (the text or chart data the edit assumes) is filled in from the file when left out.
Structure is not changed here: adding or removing slides, shapes, paragraphs, rows or columns,
moving things and changing a chart's type stay python-pptx / python-docx work.

Both edit calls return {"written": bool, "changes": [...], "refused": [...]}. When any edit is
refused, nothing is written and each refusal names its edit and a code: target_missing / not_found
(no such shape, paragraph or cell), target_changed / text_changed (the text differs from
`expect`), not_editable with a reason (picture, smartart, ole, chart_unsupported, covered_by_merge,
multi_paragraph, text_box, tracked_change, …), field_changed (a field token moved or was removed),
series_changed, values_shape, not_a_number, control_character, text_too_long, duplicate_edit.
At most 200 edits per call.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

import bh_document_edit as _docx
import bh_presentation_edit as _pptx

__all__ = ["deck_edits", "deck_items", "doc_edits", "doc_items"]


def _read(path: Any) -> bytes:
    return Path(path).read_bytes()


def _write(path: Any, data: bytes) -> None:
    Path(path).write_bytes(data)


# ── decks ──────────────────────────────────────────────────────────────────


def _deck_inventory(data: bytes) -> dict[str, Any]:
    try:
        return _pptx.build_inventory(data)
    except _pptx.PresentationUnreadable as exc:
        raise ValueError(f"the presentation cannot be read for editing ({exc})") from exc


def deck_items(path: Any) -> list[dict[str, Any]]:
    """Every text box, table and chart of the deck, with its slide number, shape id and content."""
    items: list[dict[str, Any]] = []
    for slide in _deck_inventory(_read(path))["slides"]:
        for element in slide["elements"]:
            item = {
                "slide": slide["index"],
                "shape_id": element["shape_id"],
                "key": element["key"],
                "name": element["name"],
                "kind": element["kind"],
                "editable": element["editable"],
            }
            if element.get("reason"):
                item["reason"] = element["reason"]
            if "paragraphs" in element:
                item["paragraphs"] = [paragraph["text"] for paragraph in element["paragraphs"]]
            if "rows" in element:
                item["rows"] = [[cell["text"] for cell in row] for row in element["rows"]]
            if "chart" in element:
                item["chart"] = element["chart"]
            items.append(item)
    return items


def _deck_request(edit: Any, slides: Sequence[Mapping[str, Any]], elements: Mapping[str, Mapping[str, Any]]) -> dict[str, Any] | str:
    """The engine's edit for one helper edit, or a refusal code."""
    if not isinstance(edit, Mapping):
        return "invalid_edit"
    key = edit.get("key")
    if key is None:
        slide, shape_id = edit.get("slide"), edit.get("shape_id")
        if not isinstance(slide, int) or not isinstance(shape_id, int) or not 1 <= slide <= len(slides):
            return "target_missing"
        key = f"{slides[slide - 1]['slide_id']}:{shape_id}"
    element = elements.get(key)
    if element is None:
        return "target_missing"
    if "series" in edit:
        request: dict[str, Any] = {"kind": "chart", "key": key, "series": edit["series"]}
        request["expect"] = edit["expect"] if "expect" in edit else element.get("chart")
        return request
    if "row" in edit or "col" in edit:
        request = {"kind": "cell", "key": key, "row": edit.get("row"), "col": edit.get("col"), "text": edit.get("text")}
        if "expect" in edit:
            request["expect"] = edit["expect"]
        else:
            try:
                request["expect"] = element["rows"][edit["row"]][edit["col"]]["text"]
            except (KeyError, IndexError, TypeError):
                return "target_missing"
        return request
    paragraphs = element.get("paragraphs")
    number = edit.get("paragraph")
    if number is None and paragraphs is not None and len(paragraphs) == 1:
        number = 0
    request = {"kind": "text", "key": key, "paragraph": number, "text": edit.get("text")}
    if "expect" in edit:
        request["expect"] = edit["expect"]
    else:
        if paragraphs is None or not isinstance(number, int) or not 0 <= number < len(paragraphs):
            return "target_missing"
        request["expect"] = paragraphs[number]["text"]
    return request


def deck_edits(src: Any, dst: Any, edits: Sequence[Any]) -> dict[str, Any]:
    """Apply text, cell and chart edits to the deck at `src` and write it to `dst` (which may be `src`)."""
    data = _read(src)
    inventory = _deck_inventory(data)
    elements = {element["key"]: element for slide in inventory["slides"] for element in slide["elements"]}
    requests: list[dict[str, Any]] = []
    refused: list[dict[str, Any]] = []
    for index, edit in enumerate(edits):
        request = _deck_request(edit, inventory["slides"], elements)
        if isinstance(request, str):
            refused.append({"index": index, "edit": edit, "code": request})
        else:
            requests.append(request)
    if refused:
        return {"written": False, "changes": [], "refused": refused}
    try:
        output, result = _pptx.apply_edits(data, requests)
    except _pptx.EditRefused as exc:
        return {"written": False, "changes": [], "refused": _named(exc.refusals, edits)}
    except _pptx.PresentationUnreadable as exc:
        raise ValueError(f"the edited presentation did not pass its checks ({exc}); nothing was written") from exc
    _write(dst, output)
    return {"written": True, "changes": result["changes"], "refused": []}


# ── Word ───────────────────────────────────────────────────────────────────


def _doc_inventory(data: bytes) -> dict[str, Any]:
    try:
        return _docx.build_inventory(data)
    except _docx.DocumentUnreadable as exc:
        raise ValueError(f"the document cannot be read for editing ({exc})") from exc


def doc_items(path: Any) -> dict[str, Any]:
    """The document's paragraphs (table cells included) with their keys, and whether the file refuses edits."""
    inventory = _doc_inventory(_read(path))
    paragraphs = []
    for paragraph in inventory["paragraphs"]:
        item = {key: paragraph[key] for key in ("key", "kind", "text", "editable") if key in paragraph}
        for key in ("heading_level", "table", "reason"):
            if paragraph.get(key) is not None:
                item[key] = paragraph[key]
        paragraphs.append(item)
    return {"refusal": (inventory.get("document") or {}).get("refusal"), "paragraphs": paragraphs}


def doc_edits(src: Any, dst: Any, edits: Sequence[Any]) -> dict[str, Any]:
    """Replace the text of Word paragraphs named by `key`; write the result to `dst` (which may be `src`)."""
    data = _read(src)
    texts = {paragraph["key"]: paragraph["text"] for paragraph in _doc_inventory(data)["paragraphs"]}
    requests: list[dict[str, Any]] = []
    refused: list[dict[str, Any]] = []
    for index, edit in enumerate(edits):
        if not isinstance(edit, Mapping) or not isinstance(edit.get("key"), str):
            refused.append({"index": index, "edit": edit, "code": "invalid_edit"})
            continue
        if "expect" not in edit and edit["key"] not in texts:
            refused.append({"index": index, "edit": edit, "code": "not_found"})
            continue
        requests.append({"key": edit["key"], "expect": edit.get("expect", texts.get(edit["key"])), "text": edit.get("text")})
    if refused:
        return {"written": False, "changes": [], "refused": refused}
    try:
        output, result = _docx.apply_edits(data, requests)
    except _docx.EditRefused as exc:
        return {"written": False, "changes": [], "refused": _named(exc.refusals, edits)}
    except _docx.DocumentUnreadable as exc:
        raise ValueError(f"the edited document did not pass its checks ({exc}); nothing was written") from exc
    _write(dst, output)
    return {"written": True, "changes": result["changes"], "refused": []}


def _named(refusals: Sequence[Mapping[str, Any]], edits: Sequence[Any]) -> list[dict[str, Any]]:
    """The engine's refusals with the helper edit each one belongs to."""
    named = []
    for refusal in refusals:
        item = dict(refusal)
        index = refusal.get("index")
        if isinstance(index, int) and 0 <= index < len(edits):
            item["edit"] = edits[index]
        named.append(item)
    return named
