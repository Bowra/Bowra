"""Comment batches on decks and Word files (office-comments tech design §6–§8): wire, Send, facts."""

import copy
import json

import pytest
from bowhead_core.chart.selected_context import render_selected_contexts
from bowhead_core.document_selection import DocumentComments, resolve_document_selections
from bowhead_core.presentation_deck import deck_inventory
from bowhead_core.presentation_selection import PresentationComments, resolve_presentation_selections
from bowhead_gateway.routes.chat import ChatAttachmentRef, _validate_chat_attachment_refs
from fastapi import HTTPException
from pydantic import ValidationError
from test_document_edit_routes import stores as stores
from test_document_selection import _keep_render, _pdf, _send_kwargs, _word_result
from test_document_selection import _ref as _word_ref
from test_presentation_edit_routes import _agent_deck
from test_presentation_edit_routes import client as client

pytestmark = pytest.mark.integration

SCOPE = {"user_id": "u_owner", "workspace_id": "ws_e", "session_id": "s_e"}


async def _deck_ref(store, deck=None):
    deck = deck or await _agent_deck(store)
    slide = (await deck_inventory(store, deck))["slides"][0]
    element = slide["elements"][0]
    selection = {
        "version": 3,
        "artifactId": deck.id,
        "comments": [
            {
                "n": 1,
                "slideIndex": 1,
                "slideId": slide["slide_id"],
                "anchor": "element",
                "elementKey": element["key"],
                "elementName": "标题",
                "elementKind": element["kind"],
                "note": "  标题改成「2025 年一季度销售复盘」  ",
            },
            {
                "n": 2,
                "slideIndex": 1,
                "slideId": slide["slide_id"],
                "anchor": "slide",
                "point": {"x": 0.9, "y": 0.9},
                "note": "右下角太空，加一句结论",
            },
        ],
    }
    return (
        deck,
        slide,
        {
            "fileId": deck.id,
            "filename": deck.filename,
            "mime": deck.mime,
            "size": deck.size,
            "referenceKind": "result",
            "presentationSelection": selection,
        },
    )


def _comment(**fields):
    return {"n": 1, "slideIndex": 1, "slideId": 256, "anchor": "slide", "point": {"x": 0.5, "y": 0.5}, "note": "改一下", **fields}


def test_the_deck_batch_wire_is_closed_numbered_and_bounded():
    def batch(*comments):
        return {"version": 3, "artifactId": "art_x", "comments": list(comments)}

    ok = PresentationComments.model_validate(batch(_comment(note="  改一下\n第二行  ")))
    assert ok.comments[0].note == "改一下\n第二行"
    element = _comment(anchor="element", elementKey="256:2", elementName="标题", elementKind="text", point=None)
    assert PresentationComments.model_validate(batch(element)).comments[0].element_key == "256:2"
    for bad in (
        batch(_comment(n=2), _comment(n=1)),  # not ascending
        batch(_comment(), _comment()),  # duplicate number
        batch(*[_comment(n=n) for n in range(1, 22)]),  # more than 20
        batch(_comment(anchor="element", point=None)),  # an element without its key, name and kind
        batch(_comment(anchor="element", elementKey="257:2", elementName="标题", elementKind="text")),  # another slide's element
        batch(_comment(point=None)),  # a slide comment without the point
        batch(_comment(point={"x": 0.1234, "y": 0.5})),  # more than 3 decimals
        batch(_comment(note="   ")),
        batch(_comment(note="长" * 501)),
        batch(_comment(note="bell\x07")),
        batch(_comment(extra=1)),
        {**batch(_comment()), "version": "3"},
    ):
        with pytest.raises(ValidationError):
            PresentationComments.model_validate(bad)
    with pytest.raises(ValidationError):  # 20 long notes exceed 16 KB
        PresentationComments.model_validate(batch(*[_comment(n=n, note="长" * 400) for n in range(1, 21)]))


def test_the_word_batch_wire_carries_exactly_the_fields_of_each_anchor():
    def batch(comment):
        return {"version": 3, "artifactId": "art_x", "comments": [{"n": 1, "note": "改", **comment}]}

    for good in (
        {"anchor": "paragraph", "paragraphKey": "document:b2"},
        {"anchor": "quote", "paragraphKey": "document:b2", "quote": "2,905 万元"},
        {"anchor": "table", "tableKey": "document:b4"},
        {"anchor": "page", "page": 2, "point": {"x": 0.5, "y": 0.25}},
    ):
        DocumentComments.model_validate(batch(good))
    for bad in (
        {"anchor": "paragraph"},
        {"anchor": "paragraph", "paragraphKey": "document:b2", "quote": "x"},
        {"anchor": "quote", "paragraphKey": "document:b2"},
        {"anchor": "quote", "paragraphKey": "document:b2", "quote": "   "},
        {"anchor": "table", "tableKey": "document:b4", "paragraphKey": "document:b2"},
        {"anchor": "page"},
        {"anchor": "paragraph", "paragraphKey": "header:b0"},
    ):
        with pytest.raises(ValidationError):
            DocumentComments.model_validate(batch(bad))


async def test_send_admits_a_deck_batch_and_names_the_comments_it_cannot_find(stores):
    store, _ = stores
    deck, slide, ref = await _deck_ref(store)
    admitted = await _validate_chat_attachment_refs(refs=[ChatAttachmentRef.model_validate(ref)], **_send_kwargs(store, ref))
    assert admitted[0]["presentationSelection"]["comments"][0]["note"] == "标题改成「2025 年一季度销售复盘」"

    stale = copy.deepcopy(ref)
    stale["presentationSelection"]["comments"][0]["elementKey"] = f"{slide['slide_id']}:9999"
    with pytest.raises(HTTPException) as failure:
        await _validate_chat_attachment_refs(refs=[ChatAttachmentRef.model_validate(stale)], **_send_kwargs(store, stale))
    assert failure.value.detail == {"error": {"code": "presentation_selection_unavailable", "details": {"artifact_id": deck.id, "comments": [1]}}}


async def test_the_deck_comment_fact_comes_from_the_version_and_names_a_newer_one(stores):
    store, _ = stores
    deck, slide, ref = await _deck_ref(store)
    newer = await _agent_deck(store, turn="t2", target=deck.id, title="2026 年 Q1 季度销售表现")

    facts = await resolve_presentation_selections(store, [ref], **SCOPE)

    assert len(facts) == 1 and facts[0]["artifactId"] == deck.id
    batch = facts[0]["presentationComments"]
    element = slide["elements"][0]
    assert {
        key: batch[key] for key in ("artifactId", "file", "version", "latestVersion", "latestArtifactId", "revisionTarget", "anchorTextOmitted")
    } == {
        "artifactId": deck.id,
        "file": "季度复盘.pptx",
        "version": 1,
        "latestVersion": 2,
        "latestArtifactId": newer.id,
        "revisionTarget": newer.id,
        "anchorTextOmitted": 0,
    }
    first, second = batch["comments"]
    assert first["n"] == 1 and first["slide"] == 1 and first["note"] == "标题改成「2025 年一季度销售复盘」"
    assert (
        first["element"]["key"] == element["key"]
        and first["element"]["shapeId"] == element["shape_id"]
        and first["element"]["name"] == element["name"]
    )
    assert first["element"]["textExcerpt"].startswith("2025 年 Q1")  # from the file, not the browser's label 「标题」
    assert second["anchor"] == "slide" and second["point"] == {"x": 0.9, "y": 0.9} and second["nearElements"]

    block = render_selected_contexts(facts)
    assert block.startswith("The user wrote 2 comments on version 1 of an attached presentation.")
    assert json.loads(block.split("\n", 1)[1]) == batch


async def test_word_comments_check_paragraphs_phrases_tables_and_pages(stores):
    store, _ = stores
    document = await _word_result(store)
    await _keep_render(store, document, _pdf([["Overview", "Sales 2,905"], ["Details page"]]))
    selection = {
        "version": 3,
        "artifactId": document.id,
        "comments": [
            {"n": 1, "anchor": "paragraph", "paragraphKey": "document:b1", "note": "补一句原因"},
            {"n": 2, "anchor": "quote", "paragraphKey": "document:b1", "quote": "2,905   万元", "note": "核对这个数"},
            {"n": 3, "anchor": "table", "tableKey": "document:b3", "note": "加一列占比"},
            {"n": 4, "anchor": "page", "page": 2, "point": {"x": 0.5, "y": 0.1}, "note": "这一页太空"},
        ],
    }
    ref = _word_ref(document, selection)
    assert await _validate_chat_attachment_refs(refs=[ChatAttachmentRef.model_validate(ref)], **_send_kwargs(store, ref))

    batch = (await resolve_document_selections(store, [ref], **SCOPE))[0]["documentComments"]
    paragraph, quote, table, page = batch["comments"]
    assert paragraph["paragraph"]["key"] == "document:b1" and paragraph["paragraph"]["text"] == "一季度销售额 2,905 万元，同比增长 12%。"
    assert quote["quote"] == "2,905   万元" and quote["paragraph"]["section"] == "一、总体情况"
    assert table == {
        "n": 3,
        "anchor": "table",
        "tableKey": "document:b3",
        "size": {"rows": 2, "columns": 2},
        "rows": [["区域", "销售额"], ["华东", "1,200"]],
        "note": "加一列占比",
    }
    assert page["page"] == 2 and page["pageCount"] == 2 and "Details page" in page["text"]
    assert batch["revisionTarget"] == document.id and "latestVersion" not in batch

    # The card names a paragraph by its own words, not its section heading, which the section's paragraphs share.
    from bowhead_core.office_comments import comment_results

    items = (await comment_results(store, "t_none", [{"documentComments": batch}], []))[0]["items"]
    assert [item.get("name") for item in items[:2]] == ["一季度销售额 2,905 万元，同比增长 12%。"] * 2

    stale = copy.deepcopy(ref)
    stale["documentSelection"]["comments"][1]["quote"] = "不在这一段里"
    stale["documentSelection"]["comments"][3]["page"] = 9
    with pytest.raises(HTTPException) as failure:
        await _validate_chat_attachment_refs(refs=[ChatAttachmentRef.model_validate(stale)], **_send_kwargs(store, stale))
    assert failure.value.detail == {"error": {"code": "document_selection_unavailable", "details": {"artifact_id": document.id, "comments": [2, 4]}}}


async def test_the_card_data_pairs_each_outcome_with_what_the_new_version_shows(stores):
    from bowhead_core.office_comments import comment_results

    store, _ = stores
    deck, slide, ref = await _deck_ref(store)
    facts = await resolve_presentation_selections(store, [ref], **SCOPE)
    newer = await _agent_deck(store, turn="t2", target=deck.id, title="2025 年一季度销售复盘")
    outcomes = [
        {"file": deck.id, "n": 1, "status": "done", "explanation": "标题已改。"},
        {"file": "art_other", "n": 2, "status": "done", "explanation": ""},
    ]

    results = await comment_results(store, "t2", facts, outcomes)

    assert len(results) == 1
    entry = results[0]
    assert (entry["file"], entry["kind"], entry["version"], entry["newArtifactId"], entry["newVersion"]) == (deck.id, "deck", 1, newer.id, 2)
    first, second = entry["items"]
    assert first == {
        "n": 1,
        "anchor": "element",
        "note": "标题改成「2025 年一季度销售复盘」",
        "page": 1,
        "name": slide["elements"][0]["name"],
        "status": "done",
        "explanation": "标题已改。",
        "fact": "changed",
        "newKey": slide["elements"][0]["key"],
        "newPage": 1,
    }
    assert (second["status"], second["fact"], second["newPage"]) == ("unreported", "changed", 1)  # another file's outcome is not this one's

    nothing = await comment_results(store, "t_without_files", facts, [])
    assert "newArtifactId" not in nothing[0] and {item["fact"] for item in nothing[0]["items"]} == {"not_compared"}


async def test_the_anchors_route_reads_any_live_version_with_read_access(stores, client):
    store, _ = stores
    http, access, _ = client
    deck = await _agent_deck(store)
    newer = await _agent_deck(store, turn="t2", target=deck.id, title="2026 年 Q1 季度销售表现")

    older = http.post("/api/v1/sessions/s_e/results/comment-anchors", json={"artifact_id": deck.id})
    assert older.status_code == 200 and older.headers["cache-control"] == "private, no-store"
    body = older.json()
    assert (body["artifact_id"], body["version_no"], body["kind"]) == (deck.id, 1, "deck")
    element = body["slides"][0]["elements"][0]
    assert set(element) == {"key", "shape_id", "name", "kind", "box", "excerpt"} and len(element["box"]) == 4
    assert element["excerpt"] == "2025 年 Q1 季度销售表现"
    assert access["operations"][-1] == "read_history"
    assert (body["filename"], body["mime"], body["size"]) == (deck.filename, deck.mime, deck.size)  # what Send checks
    assert (body["latest"]["artifact_id"], body["latest"]["version_no"], body["latest"]["size"]) == (newer.id, 2, newer.size)
    assert body["latest"]["created_at"] == newer.created_at  # the notice says when the newer version was saved
    assert http.post("/api/v1/sessions/s_e/results/comment-anchors", json={"artifact_id": newer.id}).json()["version_no"] == 2
    assert http.post("/api/v1/sessions/s_e/results/comment-anchors", json={"artifact_id": "art_missing"}).status_code == 404
    access["denied"] = True
    assert http.post("/api/v1/sessions/s_e/results/comment-anchors", json={"artifact_id": deck.id}).status_code == 404


async def test_comments_move_to_a_newer_version_where_their_place_is_found(stores, client):
    store, _ = stores
    http, access, _ = client
    deck = await _agent_deck(store)
    slide = (await deck_inventory(store, deck))["slides"][0]
    title = slide["elements"][0]
    newer = await _agent_deck(store, turn="t2", target=deck.id, title="2026 年 Q1 季度销售表现")
    body = {
        "artifact_id": deck.id,
        "to_artifact_id": newer.id,
        "comments": [
            {"n": 1, "anchor": "element", "slide_id": slide["slide_id"], "element_key": title["key"]},
            {"n": 2, "anchor": "slide", "slide_id": slide["slide_id"]},
            {"n": 3, "anchor": "element", "slide_id": slide["slide_id"], "element_key": f"{slide['slide_id']}:999"},
            {"n": 4, "anchor": "slide", "slide_id": 99999},
        ],
    }
    url = "/api/v1/sessions/s_e/results/comment-anchors/remap"
    moved = http.post(url, json=body)
    assert moved.status_code == 200 and moved.headers["cache-control"] == "private, no-store"
    assert access["operations"][-1] == "read_history"
    result = moved.json()
    assert (result["artifact_id"], result["version_no"], result["unmatched"]) == (newer.id, 2, [3, 4])
    new_title = (await deck_inventory(store, newer))["slides"][0]["elements"][0]
    assert result["moved"] == [
        {"n": 1, "slide_index": 1, "slide_id": slide["slide_id"], "element_key": new_title["key"]},
        {"n": 2, "slide_index": 1, "slide_id": slide["slide_id"]},
    ]
    other = await _agent_deck(store, turn="t3")
    assert http.post(url, json={**body, "to_artifact_id": other.id}).status_code == 404  # not the same file
    assert http.post(url, json={**body, "comments": [{"n": 1, "anchor": "chart", "slide_id": 1}]}).status_code == 422
    # A Word place on a deck is never found.
    assert http.post(url, json={**body, "comments": [{"n": 1, "anchor": "page", "page": 1}]}).json()["unmatched"] == [1]


async def test_word_comments_move_by_paragraph_and_table_and_a_changed_phrase_stays_behind(stores, client):
    import io

    from docx import Document

    store, _ = stores
    http, _, _ = client
    document = await _word_result(store)
    rewritten = Document()
    rewritten.add_heading("一、总体情况", 1)
    rewritten.add_paragraph("新增的一段说明。")
    rewritten.add_paragraph("一季度销售额 2,905 万元，同比增长 15%。")
    rewritten.add_paragraph("第二段：渠道结构稳定。")
    table = rewritten.add_table(rows=2, cols=2)
    for row, values in enumerate((("区域", "销售额"), ("华东", "1,250"))):
        for column, value in enumerate(values):
            table.cell(row, column).text = value
    buffer = io.BytesIO()
    rewritten.save(buffer)
    newer = await store.put_bytes(
        content=buffer.getvalue(),
        filename=document.filename,
        mime=document.mime,
        created_by="u_owner",
        source="python_sandbox",
        kind="deliverable",
        created_by_turn="t2",
        session_id="s_e",
        workspace_id="ws_e",
        version_of_target=document.id,
    )
    result = http.post(
        "/api/v1/sessions/s_e/results/comment-anchors/remap",
        json={
            "artifact_id": document.id,
            "to_artifact_id": newer.id,
            "comments": [
                {"n": 1, "anchor": "paragraph", "paragraph_key": "document:b1"},
                {"n": 2, "anchor": "quote", "paragraph_key": "document:b1", "quote": "同比增长 12%"},
                {"n": 3, "anchor": "table", "table_key": "document:b3"},
                {"n": 4, "anchor": "page", "page": 2},
                {"n": 5, "anchor": "element", "slide_id": 256, "element_key": "256:2"},
            ],
        },
    ).json()
    assert result["moved"] == [{"n": 1, "paragraph_key": "document:b2"}, {"n": 3, "table_key": "document:b4"}, {"n": 4}]
    assert result["unmatched"] == [2, 5]  # the phrase was rewritten; a deck place is not a Word place


async def test_word_anchors_list_paragraphs_with_their_tables(stores, client):
    store, _ = stores
    http, _, _ = client
    document = await _word_result(store)
    body = http.post("/api/v1/sessions/s_e/results/comment-anchors", json={"artifact_id": document.id}).json()
    assert body["kind"] == "document"
    cell = next(item for item in body["paragraphs"] if item["key"] == "document:b3.r1.c1.b0")
    assert cell["text"] == "1,200" and cell["table"]["key"] == "document:b3"


def test_comment_in_chat_is_offered_for_decks_and_word_files():
    from types import SimpleNamespace

    from bowhead_gateway.results_query_service import _commentable

    deck = SimpleNamespace(mime="application/vnd.openxmlformats-officedocument.presentationml.presentation", filename="季度复盘.pptx")
    word = SimpleNamespace(mime="application/vnd.openxmlformats-officedocument.wordprocessingml.document", filename="Review.docx")
    sheet = SimpleNamespace(mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", filename="data.xlsx")
    assert _commentable(deck) and _commentable(word) and not _commentable(sheet)
