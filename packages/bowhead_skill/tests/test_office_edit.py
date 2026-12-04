"""`office_edit`: the inline editors' style-keeping writers inside the Python sandbox.

Grounded in the comment-batch spike of 2026-12-04 (docs/sprints/office-comments-2026-12-04/spike.md):
the agent's edits restyled 0–48 % of the characters they kept, collapsed paragraphs into their first
run and renumbered shape ids. The fixtures below hold mixed runs of the same kind.
"""

from __future__ import annotations

import importlib.util
import io
import sys
import zipfile
from pathlib import Path
from types import ModuleType

import pytest
from docx import Document
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE
from pptx.util import Emu, Pt

pytestmark = [pytest.mark.unit]

_ROOT = Path(__file__).resolve().parents[3]
_SCRIPTS = Path(__file__).resolve().parents[1] / "catalog" / "python_sandbox" / "scripts"
if str(_SCRIPTS) not in sys.path:
    sys.path.insert(0, str(_SCRIPTS))


def _load(name: str, path: Path) -> ModuleType:
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


office = _load("office_edit_under_test", _SCRIPTS / "office_edit.py")
NAVY = RGBColor(0x1F, 0x35, 0x66)


def _styled_by_char(paragraph):
    return [(ch, bool(r.font.bold), str(r.font.color.rgb) if r.font.color and r.font.color.type else None) for r in paragraph.runs for ch in r.text]


def _deck(path: Path) -> dict[str, int]:
    prs = Presentation()
    blank = prs.slide_layouts[6]
    first = prs.slides.add_slide(blank)
    box = first.shapes.add_textbox(Emu(457200), Emu(457200), Emu(6000000), Emu(1500000))
    paragraph = box.text_frame.paragraphs[0]
    for text, bold, color in (("3 月", True, None), ("：复工带动回升至 ", False, None), ("1,180", True, NAVY), (" 万元。", False, None)):
        run = paragraph.add_run()
        run.text = text
        run.font.bold = bold
        run.font.size = Pt(14)
        if color is not None:
            run.font.color.rgb = color
    table = first.shapes.add_table(2, 2, Emu(457200), Emu(2500000), Emu(4000000), Emu(800000))
    table.table.cell(1, 1).text = "+14.0%"
    data = CategoryChartData()
    data.categories = ["1 月", "2 月", "3 月"]
    data.add_series("2025", (820, 905, 1180))
    chart = first.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Emu(5000000), Emu(2500000), Emu(3000000), Emu(2000000), data)
    second = prs.slides.add_slide(blank)
    other = second.shapes.add_textbox(Emu(457200), Emu(457200), Emu(6000000), Emu(800000))
    other.text_frame.text = "不动的页"
    prs.save(path)
    return {"box": box.shape_id, "table": table.shape_id, "chart": chart.shape_id}


def test_the_sandbox_copies_of_the_engines_match_the_core_modules():
    sync = _load("sync_sandbox_office_engines_under_test", _ROOT / "scripts" / "sync_sandbox_office_engines.py")
    for core_name, copy_name in sync.COPIES.items():
        assert (_SCRIPTS / copy_name).read_text(encoding="utf-8") == sync.render(core_name), (
            f"{copy_name} is out of date; run scripts/sync_sandbox_office_engines.py"
        )


def test_the_runner_stages_the_helper_and_both_engines(tmp_path):
    runner = _load("runner_for_office_edit", _SCRIPTS / "runner.py")
    runner._stage_sandbox_helpers(tmp_path)
    for name in ("office_edit.py", "bh_presentation_edit.py", "bh_document_edit.py"):
        assert (tmp_path / name).read_bytes() == (_SCRIPTS / name).read_bytes()


def test_deck_edits_change_only_the_differing_characters_and_keep_ids_and_untouched_parts(tmp_path):
    src, dst = tmp_path / "in.pptx", tmp_path / "out.pptx"
    ids = _deck(src)
    items = office.deck_items(src)
    box = next(item for item in items if item["shape_id"] == ids["box"])
    assert box["slide"] == 1 and box["paragraphs"] == ["3 月：复工带动回升至 1,180 万元。"]

    result = office.deck_edits(
        src,
        dst,
        [
            {"slide": 1, "shape_id": ids["box"], "text": "3 月：复工带动回升至 1,250 万元，环比增长 38.1%。"},
            {"slide": 1, "shape_id": ids["table"], "row": 1, "col": 1, "text": "+12.5%"},
            {"slide": 1, "shape_id": ids["chart"], "series": [{"name": "2025", "values": [820, 905, 1250]}]},
        ],
    )

    assert result["written"] and not result["refused"]
    out = Presentation(dst)
    shape = next(s for s in out.slides[0].shapes if s.shape_id == ids["box"])
    chars = _styled_by_char(shape.text_frame.paragraphs[0])
    text = "".join(ch for ch, _, _ in chars)
    assert text == "3 月：复工带动回升至 1,250 万元，环比增长 38.1%。"
    styled = {i: (bold, color) for i, (_, bold, color) in enumerate(chars)}
    assert all(styled[i] == (True, None) for i in range(3))  # "3 月" stays bold
    number = text.index("1,250")
    assert all(styled[i] == (True, "1F3566") for i in range(number, number + 5))  # the number keeps bold navy
    assert all(styled[i] == (False, None) for i in range(text.index("，环比"), len(text)))  # added text takes its neighbour's style
    assert next(s for s in out.slides[0].shapes if s.shape_id == ids["table"]).table.cell(1, 1).text == "+12.5%"
    assert list(next(s for s in out.slides[0].shapes if s.shape_id == ids["chart"]).chart.plots[0].series[0].values) == [820, 905, 1250]
    assert [[s.shape_id for s in slide.shapes] for slide in out.slides] == [[s.shape_id for s in slide.shapes] for slide in Presentation(src).slides]
    with zipfile.ZipFile(src) as before, zipfile.ZipFile(dst) as after:
        assert after.read("ppt/slides/slide2.xml") == before.read("ppt/slides/slide2.xml")


def test_a_refused_edit_writes_nothing_and_names_the_edit(tmp_path):
    src, dst = tmp_path / "in.pptx", tmp_path / "out.pptx"
    ids = _deck(src)

    missing = office.deck_edits(src, dst, [{"slide": 1, "shape_id": 999, "text": "x"}])
    changed = office.deck_edits(src, dst, [{"slide": 1, "shape_id": ids["box"], "expect": "不是现在的文字", "text": "x"}])

    assert missing == {
        "written": False,
        "changes": [],
        "refused": [{"index": 0, "edit": {"slide": 1, "shape_id": 999, "text": "x"}, "code": "target_missing"}],
    }
    assert not changed["written"] and changed["refused"][0]["code"] == "target_changed"
    assert not dst.exists()


def test_doc_edits_keep_a_bold_amount_and_list_keys(tmp_path):
    src, dst = tmp_path / "in.docx", tmp_path / "out.docx"
    document = Document()
    paragraph = document.add_paragraph()
    paragraph.add_run("新店店长培训需要增加预算约 ")
    paragraph.add_run("24 万元").bold = True
    paragraph.add_run("；三是线上平台佣金谈判需要法务提前介入。")
    document.save(src)

    items = office.doc_items(src)
    key = next(item["key"] for item in items["paragraphs"] if "24 万元" in item["text"])
    result = office.doc_edits(src, dst, [{"key": key, "text": "新店店长培训需要增加预算约 24 万元。"}])

    assert items["refusal"] is None and result["written"]
    runs = [(run.text, bool(run.bold)) for run in Document(io.BytesIO(dst.read_bytes())).paragraphs[0].runs if run.text]
    assert ("24 万元", True) in runs
    assert "".join(text for text, _ in runs) == "新店店长培训需要增加预算约 24 万元。"
