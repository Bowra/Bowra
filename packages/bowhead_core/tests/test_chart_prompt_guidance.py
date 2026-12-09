"""Verify that native chart guidance reaches all model-visible entry points."""

from pathlib import Path

import pytest

pytestmark = pytest.mark.unit
_ROOT = Path(__file__).resolve().parents[3]
_SURFACES = {
    "tools": "packages/bowhead_core/src/bowhead_core/canvas_tools.py",
    "compute": "packages/bowhead_core/src/bowhead_core/agents/prompts/system/compute.md",
    "sandbox": "packages/bowhead_skill/catalog/python_sandbox/SKILL.md",
    "analyst": "packages/bowhead_skill/catalog/analyst-sop-compute/SKILL.md",
}


@pytest.fixture(scope="module")
def chart_guidance() -> dict[str, str]:
    return {name: (_ROOT / path).read_text(encoding="utf-8") for name, path in _SURFACES.items()}


@pytest.mark.parametrize("surface", ("tools", "compute", "sandbox"))
def test_advertises_both_percent_storage_shapes(chart_guidance, surface):
    for token in ("percent_fraction", "percent_points"):
        assert token in chart_guidance[surface]


@pytest.mark.parametrize("surface", ("tools", "sandbox"))
def test_explains_why_the_model_declares_the_percent_shape(chart_guidance, surface):
    assert "100" in chart_guidance[surface]
    assert "只有你知道" in chart_guidance[surface]


@pytest.mark.parametrize("surface", ("tools", "sandbox"))
def test_advertises_percent_text_as_an_equivalent_declaration(chart_guidance, surface):
    assert "15.37%" in chart_guidance[surface]


def test_compute_prompt_keeps_scatter_on_add_chart(chart_guidance):
    text = chart_guidance["compute"]
    assert "use `add_chart` with the exact authorized CSV artifact" in text
    assert "Use native scatter for numeric coordinates; generated PNGs lose native source inspection." in text


@pytest.mark.parametrize("surface", ("tools", "sandbox", "analyst"))
def test_advertises_native_scatter_point_labels(chart_guidance, surface):
    text = chart_guidance[surface]
    assert "散点" in text
    assert "add_chart" in text
    assert "标" in text and "名" in text


def test_compute_prompt_avoids_the_statistical_diagnostic_loophole(chart_guidance):
    text = chart_guidance["compute"]
    assert "统计诊断图" not in text
    assert "statistical diagnostic" not in text.lower()
