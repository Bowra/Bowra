"""Amounts written with the magnitude words of the answer language read like 亿 / 万 and K / M / B.

The language directive tells English, German, French and Spanish answers to write amounts with
their own magnitude words (`967 million`, `5,96 Mrd.`, `967 millions`, `967 millones`). Every
deterministic reader of model-written amounts must read them with the word, as it reads `9.67 亿`
and `967M`; read as the bare 967 they were flagged as unsourced, left without a source chip, or
dropped from the email check. Each test below states the English form next to the 亿 and K/M/B
forms and expects the same result; the existing Chinese cases live in each reader's own tests.
"""

from __future__ import annotations

import pytest
from bowhead_core.analysis_payload import (
    _extract_numbers_with_raw,
    _extract_numbers_with_units,
    build_observed_numbers_from_texts,
    check_fabrication_back_reference,
    is_chat_text_fabricated,
    unsourced_absolute_figure_mentions,
)
from bowhead_core.canvas_composers.answer_decomposer import _AUTOWRAP_PLAIN_RAW, _parse_value_to_float
from bowhead_core.canvas_rewrite import _cited_values, _detect_numeric_drift
from bowhead_core.chart.expression import derive_columns
from bowhead_core.chart.types import ChartColumn
from bowhead_core.citation_marks import bind_to_numbered
from bowhead_core.evalkit.scorers import NoFabricationScorer
from bowhead_core.magnitude_words import amount_value, iter_word_amounts
from bowhead_core.number_verifier import expand_for_unit_scale, unsourced_quantities, verify_numbers_in_text
from bowhead_core.report_writer_loop import _collect_unverified
from bowhead_core.sources_resolver import TurnSourcesRegistry

pytestmark = pytest.mark.unit

REVENUE = 967_123_456.0  # 9.67 亿 = 967 million
PROFIT = 120_456_789.0  # 1.20 亿 = 120 million


# ── The shared table ────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    ("number", "word", "expected"),
    [
        ("967", "million", 967e6),
        ("1.2", "billion", 1.2e9),
        ("1,234", "million", 1.234e9),  # English: a comma groups thousands.
        ("1,5", "million", 1.5e6),  # A comma before one digit can only be a decimal mark.
        ("12", "thousand", 12e3),
        ("5,96", "Mrd.", 5.96e9),  # German decimal comma.
        ("1.234,5", "Mio.", 1.2345e9),
        ("967", "millions", 967e6),
        ("1\u00a0234,5", "millions", 1.2345e9),  # French: a no-break space groups thousands.
        ("967", "millones", 967e6),
        ("9,67", "mil millones", 9.67e9),
        ("-12", "million", -12e6),
    ],
)
def test_amount_value_reads_each_language(number: str, word: str, expected: float) -> None:
    assert amount_value(number, word) == pytest.approx(expected)


@pytest.mark.parametrize(
    ("number", "word"),
    [
        ("1.234", "Mio."),  # Thousands in German, decimals in English: not guessed.
        ("1,234", "Mio."),
        ("5 234", "million"),  # English does not group with a plain space: two numbers.
    ],
)
def test_ambiguous_separators_are_unreadable(number: str, word: str) -> None:
    assert amount_value(number, word) is None


@pytest.mark.parametrize("text", ["the millionaire 5", "v2 million", "1.2.3 million", "5\nmillion"])
def test_word_boundaries_and_line_breaks(text: str) -> None:
    assert [a.value for a in iter_word_amounts(text)] == []


def test_range_dash_is_not_a_minus() -> None:
    assert [a.value for a in iter_word_amounts("1-3 million")] == [3e6]


# ── Citation binding (source chips) ─────────────────────────────────────────


@pytest.mark.parametrize(
    ("written", "expected"),
    [
        ("967 million", 967e6),
        ("9.67 亿", 967e6),
        ("967M", 967e6),
        ("$1.2 billion", 1.2e9),
        ("5,96 Mrd.", 5.96e9),
        ("967 millones", 967e6),
    ],
)
def test_parse_value_reads_words_like_cjk_and_kmb(written: str, expected: float) -> None:
    assert _parse_value_to_float(written) == pytest.approx(expected)


def test_autowrap_takes_the_whole_word_amount() -> None:
    matches = [m.group(1) for m in _AUTOWRAP_PLAIN_RAW.finditer("Revenue was $1.2 billion and 967 million.")]
    assert matches == ["$1.2 billion", "967 million"]


def _bind(text: str, value: float) -> str:
    reg = TurnSourcesRegistry()
    reg.register_source("tl_a", tool="bi_query", query="q")
    return bind_to_numbered(text, value_to_source={value: "tl_a"}, sources=reg.sources, id_to_index=reg.id_to_index)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Revenue was 967 million CNY in 2025.", "Revenue was 967 million CNY [1] in 2025."),
        ("Revenue was 967 million.", "Revenue was 967 million [1]."),
        ("营收 9.67 亿元。", "营收 9.67 亿元 [1]。"),
        ("Umsatz 5,96 Mrd. € im Jahr", "Umsatz 5,96 Mrd. € [1] im Jahr"),
        ("Ventas de 967 millones de euros", "Ventas de 967 millones [1] de euros"),
    ],
)
def test_word_amounts_bind_like_cjk(text: str, expected: str) -> None:
    value = 5_955_000_000.0 if "Mrd" in text else REVENUE
    assert _bind(text, value) == expected


def test_ambiguous_german_amount_is_not_bound() -> None:
    assert _bind("1.234 Mio. Kunden", 1_234_000_000.0) == "1.234 Mio. Kunden"


# ── Report number verification ──────────────────────────────────────────────


@pytest.mark.parametrize("text", ["Revenue was 967 million.", "营收 9.67亿。", "Revenue was 967M.", "Umsatz 9,67 Mrd. €"])
def test_verifier_accepts_faithful_word_amounts(text: str) -> None:
    authorized = {REVENUE, 9_671_234_567.0}
    assert verify_numbers_in_text(text, authorized) == []


@pytest.mark.parametrize(("text", "raw"), [("Revenue was 812 million.", "812"), ("营收 8.12亿。", "8.12"), ("Revenue was 812M.", "812")])
def test_verifier_flags_unsourced_word_amounts(text: str, raw: str) -> None:
    assert [written for written, _ in verify_numbers_in_text(text, {REVENUE})] == [raw]


def test_report_unverified_list_names_the_word_amount() -> None:
    assert _collect_unverified("Revenue was 967 million and cost 812 million.", {REVENUE}) == ["812 million"]
    assert _collect_unverified("营收 9.67 亿，成本 8.12 亿。", {REVENUE}) == ["8.12亿"]


# ── Email quantity check (send_email) ───────────────────────────────────────


@pytest.mark.parametrize("text", ["Revenue $967 million", "Revenue 967 million", "营收 ¥9.67亿", "Revenue $967M"])
def test_email_check_accepts_word_amounts(text: str) -> None:
    assert unsourced_quantities(text, expand_for_unit_scale({REVENUE})) == []


@pytest.mark.parametrize(("text", "label"), [("Revenue $812 million", "812 million"), ("营收 8.12亿", "8.12亿"), ("Revenue $812M", "812M")])
def test_email_check_flags_word_amounts(text: str, label: str) -> None:
    assert unsourced_quantities(text, expand_for_unit_scale({REVENUE})) == [label]


# ── Fabrication checks (report caveat, Lead narrative) ──────────────────────


@pytest.mark.parametrize("text", ["Revenue was 967 million.", "营收 9.67 亿。", "Revenue was 9,67 Mrd. €"])
def test_extraction_scales_word_amounts(text: str) -> None:
    values = _extract_numbers_with_units(text)
    assert values == [pytest.approx(9.67e9 if "Mrd" in text else 9.67e8)]


def test_decimal_comma_is_not_split() -> None:
    assert [raw for _, raw in _extract_numbers_with_raw("Umsatz 5,96 Mrd. €")] == ["5,96 Mrd."]
    assert _extract_numbers_with_units("1.234 Mio. Kunden") == []


@pytest.mark.parametrize(
    "text",
    ["Revenue was 967 million and profit 120 million.", "营收 9.67 亿，利润 1.20 亿。", "Revenue was 9,67 Mrd. € and 120 Mio. €."],
)
def test_grounded_answer_is_not_fabricated(text: str) -> None:
    assert is_chat_text_fabricated(text, {REVENUE, PROFIT, 9_671_234_567.0}) is False


@pytest.mark.parametrize("text", ["Revenue was 812 million and profit 333 million.", "营收 8.12 亿，利润 3.33 亿。"])
def test_unsourced_answer_is_fabricated(text: str) -> None:
    assert is_chat_text_fabricated(text, {REVENUE, PROFIT}) is True


def test_report_caveat_follows_word_amounts() -> None:
    grounded = {"insights": [{"thesis": "Revenue reached 967 million CNY."}]}
    unsourced = {"insights": [{"thesis": "Revenue reached 812 million CNY."}]}
    assert check_fabrication_back_reference(grounded, {REVENUE}) == []
    caveats = check_fabrication_back_reference(unsourced, {REVENUE})
    assert caveats and "812 million" in caveats[0]


# ── Zero-evidence bounce (amounts with no source in the conversation) ───────


def test_zero_evidence_pool_and_answer_read_words_like_yi() -> None:
    pool = build_observed_numbers_from_texts(["Earlier: revenue 9.67 亿元"])
    assert unsourced_absolute_figure_mentions("Revenue was about 967 million.", pool) == []
    assert unsourced_absolute_figure_mentions("营收约 9.67 亿元。", build_observed_numbers_from_texts(["Revenue 967 million"])) == []
    assert unsourced_absolute_figure_mentions("Revenue was about 812 million yuan.", pool) == [(pytest.approx(812e6), "812 million yuan")]
    assert unsourced_absolute_figure_mentions("营收约 8.12 亿元。", pool) == [(pytest.approx(812e6), "8.12 亿元")]
    assert unsourced_absolute_figure_mentions("Umsatz 5,96 Mrd. €", pool) == [(pytest.approx(5.96e9), "5,96 Mrd. €")]


def test_zero_evidence_counting_word_is_not_money() -> None:
    pool = build_observed_numbers_from_texts(["Earlier: revenue 9.67 亿元"])
    # A word after the amount means it counts something, as 行 does after 万.
    assert unsourced_absolute_figure_mentions("We scanned 12 million rows.", pool) == []
    assert unsourced_absolute_figure_mentions("扫描了 12 万行。", pool) == []


# ── Evaluation, rewrite drift, chart conversion ─────────────────────────────


@pytest.mark.parametrize(("value", "expected"), [("967 million", True), ("9.67亿", True), ("812 million", False)])
def test_eval_stated_value_reads_words(value: str, expected: bool) -> None:
    assert NoFabricationScorer().stated_value_matches(value, [REVENUE]) is expected


def test_rewrite_drift_sees_a_changed_magnitude_word() -> None:
    assert _detect_numeric_drift("Revenue 967 million", "Revenue 967 billion")
    assert _detect_numeric_drift("Revenue 967 million", "Revenue 967 Million") == []
    assert dict(_cited_values("Revenue 967 million CNY [1]")["1"]) == {"967 million CNY": 1}


@pytest.mark.parametrize(("unit", "expected"), [("EUR Mrd.", 5_960_000_000), ("EUR Tsd.", 5_960), ("EUR millones", 5_960_000)])
def test_chart_conversion_reads_unambiguous_words(unit: str, expected: int) -> None:
    rows = [{"amount": 5.96}]
    columns = [ChartColumn("amount", "Amount", "numeric", unit=unit)]
    result, _, _, _ = derive_columns([{"key": "converted", "header": "Converted", "convert_from": "amount", "unit": "EUR"}], rows, columns)
    assert result[0]["converted"] == pytest.approx(expected)


def test_bare_mil_is_unreadable_but_mil_millones_is_read() -> None:
    """`mil` is the Spanish thousand and English shorthand for million: neither bound nor flagged, never read bare."""
    from bowhead_core.magnitude_words import amount_value, iter_word_amounts, word_scale
    from bowhead_core.number_verifier import unsourced_quantities

    assert amount_value("12,5", "mil") is None
    assert word_scale("mil") is None
    assert amount_value("9,67", "mil millones") == pytest.approx(9.67e9)
    (amount,) = list(iter_word_amounts("Ventas: 967 mil euros"))
    assert amount.value is None and amount.word == "mil"
    # Neither the thousand nor the million reading, nor the bare 967, is flagged against the data.
    assert unsourced_quantities("Sales were $967 mil.", authorized=[967e6]) == []
    assert unsourced_quantities("Ventas: 967 mil euros", authorized=[967e3]) == []
    assert unsourced_quantities("Ventas: 967 mil euros", authorized=[1.0]) == []
