"""Where a comment's place is in the version a Turn wrote (office-comments tech design §9).

The cases come from the comment-batch spike (2026-12-04): a Python rewrite renumbered 33 of 35 shape
ids, a slide was split into two, and Word paragraphs were inserted before the commented ones.
"""

import pytest
from bowhead_core.office_comments import deck_change, document_change, match_document_paragraphs, normalized_outcomes

pytestmark = pytest.mark.unit


def _text(key, name, text, box=(0.1, 0.1, 0.5, 0.1)):
    return {"key": key, "name": name, "kind": "text", "box": list(box), "paragraphs": [{"text": text}]}


def _deck(*slides):
    return {
        "slides": [
            {"slide_id": slide_id, "index": index, "title": "", "elements": elements} for index, (slide_id, elements) in enumerate(slides, start=1)
        ]
    }


OLD = _deck(
    (256, [_text("256:2", "封面标题", "2025 年第一季度经营回顾")]),
    (258, [_text("258:2", "标题", "一季度总体表现"), _text("258:8", "要点", "要点：春节淡季拉低 1 月销售。")]),
    (263, [_text("263:2", "标题", "客户与会员"), _text("263:3", "会员要点", "会员数 128 万\n复购率 34.2%")]),
)


def test_renumbered_ids_still_find_the_element_by_slide_and_name():
    new = _deck(
        (256, [_text("256:2", "封面标题", "2025 年第一季度经营回顾")]),
        (258, [_text("258:6", "标题", "2025 年一季度总体表现"), _text("258:12", "要点", "要点：春节淡季拉低 1 月销售。")]),
        (263, [_text("263:25", "标题", "客户与会员"), _text("263:26", "会员要点", "会员数 128 万\n复购率 34.2%")]),
    )
    title = {"anchor": "element", "slideId": 258, "elementKey": "258:2"}
    note = {"anchor": "element", "slideId": 258, "elementKey": "258:8"}
    assert deck_change(title, OLD, new) == {"fact": "changed", "newKey": "258:6", "newPage": 2}
    assert deck_change(note, OLD, new) == {"fact": "unchanged", "newKey": "258:12", "newPage": 2}


def test_a_split_slide_is_changed_and_later_pages_move_on():
    new = _deck(
        (256, [_text("256:2", "封面标题", "2025 年第一季度经营回顾")]),
        (258, [_text("258:2", "标题", "一季度总体表现"), _text("258:8", "要点", "要点：春节淡季拉低 1 月销售。")]),
        (263, [_text("263:2", "标题", "客户"), _text("263:3", "会员要点", "会员数 128 万")]),
        (268, [_text("268:2", "标题", "会员"), _text("268:3", "会员要点", "复购率 34.2%")]),
    )
    whole_page = {"anchor": "slide", "slideId": 263}
    assert deck_change(whole_page, OLD, new) == {"fact": "changed", "newPage": 3}
    gone = _deck((256, OLD["slides"][0]["elements"]))
    assert deck_change(whole_page, OLD, gone) == {"fact": "removed"}
    assert deck_change({"anchor": "element", "slideId": 258, "elementKey": "258:8"}, OLD, gone) == {"fact": "removed"}


def _paragraphs(*texts):
    return [{"key": f"document:b{index}", "kind": "body", "text": text} for index, text in enumerate(texts)]


def test_word_paragraphs_are_followed_across_inserted_and_rewritten_paragraphs():
    old = _paragraphs(
        "一、总体情况", "一季度实现销售额 2,905 万元，创季度新高。", "华东、华南两个大区贡献了 64% 的销售额。", "以上事项请在 4 月 20 日前反馈。"
    )
    new = _paragraphs(
        "一、总体情况",
        "一季度实现销售额 2,905 万元。",
        "华东、华南两个大区贡献了 64% 的销售额。二季度补回华北的缺口。",
        "1. 希望总部协调。",
        "2. 培训预算 24 万元。",
        "以上事项请在 4 月 18 日前反馈。",
    )
    mapping = match_document_paragraphs(old, new)
    assert mapping["document:b0"] == "document:b0" and mapping["document:b3"] == "document:b5"
    quote = {"anchor": "quote", "paragraphKey": "document:b1", "quote": "创季度新高"}
    assert document_change(quote, old, new) == {"fact": "changed", "newKey": "document:b1", "quoteKept": False}
    assert document_change({"anchor": "paragraph", "paragraphKey": "document:b0"}, old, new) == {"fact": "unchanged", "newKey": "document:b0"}
    assert document_change({"anchor": "paragraph", "paragraphKey": "document:b3"}, old, new)["newKey"] == "document:b5"
    removed = _paragraphs("一、总体情况")
    assert document_change({"anchor": "paragraph", "paragraphKey": "document:b2"}, old, removed) == {"fact": "removed"}


def test_a_word_table_is_compared_cell_by_cell():
    def cells(*rows):
        return [
            {"key": f"document:b2.r{r}.c{c}.b0", "kind": "cell", "text": text, "table": {"key": "document:b2", "row": r, "col": c}}
            for r, row in enumerate(rows)
            for c, text in enumerate(row)
        ]

    old = _paragraphs("表前") + cells(("区域", "销售额"), ("华东", "1,070"))
    new = _paragraphs("表前") + cells(("区域", "销售额", "目标完成率"), ("华东", "1,070", "—"))
    assert document_change({"anchor": "table", "tableKey": "document:b2"}, old, new) == {"fact": "changed", "newKey": "document:b2"}
    assert document_change({"anchor": "table", "tableKey": "document:b2"}, old, old) == {"fact": "unchanged", "newKey": "document:b2"}


def test_a_page_comment_without_the_new_render_is_compared_only_when_nothing_changed():
    old = _paragraphs("一", "二")
    assert document_change({"anchor": "page", "page": 2}, old, old) == {"fact": "unchanged", "newPage": 2}
    assert document_change({"anchor": "page", "page": 2}, old, _paragraphs("一", "三")) == {"fact": "not_compared"}


def test_outcomes_keep_the_first_well_formed_entry_per_comment():
    assert normalized_outcomes("x") == []
    kept = normalized_outcomes(
        [{"file": " art_a ", "n": 2, "status": "done", "explanation": " 已改\n 标题 "}, {"file": "art_a", "n": 2, "status": "partial"}]
    )
    assert kept == [{"file": "art_a", "n": 2, "status": "done", "explanation": "已改 标题"}]
