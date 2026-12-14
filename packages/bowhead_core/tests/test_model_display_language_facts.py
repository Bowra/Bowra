"""Model-written display text follows the answer language (english-run-audit 2026-12-11).

On 116 (1.8.70) English Turns showed Chinese code-step intents, Chinese question-card
headings, "9.67 亿元" in English answers and "2025年1-12月" in chart subtitles. The model is
now told, once in the shared language directive and in the `fallback_text` schema, which of
its outputs users see and in which language.
"""

from __future__ import annotations

from pathlib import Path

import bowhead_core.agents.prompts as prompts_package
import pytest
from bowhead_core.agents.clarification_tool import _clarification_ask_schema
from bowhead_core.language_context import LanguageContext
from bowhead_core.language_directive import build_language_directive


def _context(output_language: str) -> LanguageContext:
    return LanguageContext(ui_language=output_language, output_language=output_language, data_language="zh-CN")


def _fact_lines(directive: str) -> list[str]:
    markers = ("- Users see these Tool arguments", "- Amounts are written", "- Periods in display text")
    return [line for line in directive.splitlines() if line.startswith(markers)]


@pytest.mark.parametrize("agent", ["lead", "compute", "analyst"])
@pytest.mark.parametrize("output_language", ["en-US", "zh-CN"])
def test_directive_states_which_model_outputs_users_see(agent: str, output_language: str) -> None:
    directive = build_language_directive(_context(output_language), agent)

    displayed, magnitudes, periods = _fact_lines(directive)
    for field in ("`intent`", "chart titles and subtitles", "delivered files", "question-card text", "`fallback_text`"):
        assert field in displayed
    assert "same language as the answer" in displayed
    assert "keep the data's spelling" in displayed
    for word in ("million", "billion", "万", "亿", "Mio.", "Mrd.", "milliard", "mil millones"):
        assert word in magnitudes
    assert "÷10^8 gives 亿" in magnitudes and "967 million, not 9.67 billion" in magnitudes
    assert "Jan–Dec 2025" in periods and "tool data" in periods


def test_facts_are_identical_for_every_answer_language() -> None:
    """The facts carry no per-language bytes, so they add no variation to the cached prompt tail."""
    facts = {language: _fact_lines(build_language_directive(_context(language), "compute")) for language in ("en-US", "zh-CN", "de-DE")}

    assert facts["en-US"] == facts["zh-CN"] == facts["de-DE"]


def test_directive_names_no_tool() -> None:
    """The block is shared by Agents with different Tools; naming one an Agent lacks wastes a round."""
    directive = build_language_directive(_context("en-US"), "lead")

    for tool in ("python_exec", "python_sandbox", "add_chart", "clarification_ask"):
        assert tool not in directive


def test_fallback_text_schema_says_it_is_the_card_heading_in_the_answer_language() -> None:
    schema = _clarification_ask_schema()
    description = schema.input_schema["properties"]["fallback_text"]["description"]

    assert "heading" in description
    assert "same language as the answer" in description
    assert "card heading or prompt shown to the user" in schema.description


def test_compute_prose_number_example_does_not_fix_a_language() -> None:
    compute = (Path(prompts_package.__file__).resolve().parent / "system" / "compute.md").read_text(encoding="utf-8")

    assert '"GMV 520 million CNY"' in compute and '"GMV 5.2 亿元"' in compute
