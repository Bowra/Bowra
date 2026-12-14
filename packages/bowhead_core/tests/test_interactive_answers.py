"""Independent calculations and native receipt checks for the local answer catalog."""

import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from bowhead_core.interactive_answers import InvalidAnswer, InvalidFormula, compile_answer
from bowhead_core.ordinary_lead_continuation import tool_schema_digests

from bowhead_core import answer_cards

pytestmark = pytest.mark.unit
QUESTION = "Vary four guests and three nights at 420 CNY per night with one cleaning fee of 180 CNY."


def rental():
    return json.loads((Path(__file__).parent / "fixtures/interactive-answer.json").read_text())


def surface(args, request=QUESTION):
    return compile_answer(args, "t_example-g1", "en-US", request)[0]["message"]["createSurface"]


def calculate(facts, inputs, metrics, request):
    args = {"facts": facts, "inputs": inputs, "metrics": metrics}
    return surface(args, request)["dataModel"]["state"]


def test_shared_message_contract_and_decimal_compatibility():
    example = rental()
    args = example["arguments"]
    args["inputs"][0][4] = 4
    args["facts"][1][3] = 180.0
    card, text, ignored = compile_answer(args, "t_example-g1", "en-US", QUESTION)
    assert card == example["card"]
    assert "360 CNY/person" in text and "Cleaning once per stay 180 CNY" in text
    assert not ignored
    args["title"] = None
    args["inputs"][0][5:] = [5, 0, False]
    args["inputs"][1] = args["inputs"][1][:5]
    card, text, ignored = compile_answer(args, "t_example-g1", "en-US", QUESTION)
    controls = card["message"]["createSurface"]["components"]
    assert ignored == ["Guests"] and "Slider limits omitted Guests" in text
    assert all("step" not in control for control in controls) and "360 CNY/person" in text


def test_tool_example_compiles_with_the_supplied_price_and_optional_charge() -> None:
    lines = answer_cards.interactive_answer_spec().schema.description.splitlines()
    args = {}
    for line in lines:
        name, _, rows = line.partition(" ")
        if name in {"facts", "inputs", "metrics"}:
            args[name] = json.loads(rows)
    request = "Adjust 3 items at 2 each with optional packing for 5."
    assert surface(args, request)["dataModel"]["state"]["results"] == {"total": "6"}
    args["inputs"][1][3] = True
    assert surface(args, request)["dataModel"]["state"]["results"] == {"total": "11"}


@pytest.mark.parametrize("digest", ["ce7817493bb0c669", "59db2909e3e8fb2d"])
def test_exact_continuation_restores_only_the_admitted_original_tool(digest: str) -> None:
    name = answer_cards.INTERACTIVE_TOOL
    saved = {name: digest}
    current = answer_cards.interactive_answer_spec().schema
    native = answer_cards.break_even_spec().schema
    menu = [native, current]
    restored = answer_cards.resume_interactive_schema(menu, saved)
    assert tool_schema_digests(restored)[name] == saved[name]
    assert restored[0] is native
    assert menu[1] is current and current != restored[1]
    assert answer_cards.resume_interactive_schema([native], saved) == [native]
    assert answer_cards.resume_interactive_schema(menu, tool_schema_digests(menu)) == menu
    assert answer_cards.resume_interactive_schema(menu, None) == menu
    assert answer_cards.resume_interactive_schema(menu, {name: "unrecognized"}) == menu
    changed = answer_cards.interactive_answer_spec().schema
    changed.input_schema["required"].append("facts")
    assert answer_cards.resume_interactive_schema([changed], saved) == [changed]


def test_complete_short_rows_and_grouped_rate_produce_the_same_canonical_card():
    args = {
        "facts": [["speed", "Output rate", "item/machine/hour", 24], ["machines", "Machines", "machine", 6]],
        "inputs": [["range", "hours", "Hours", "hour", 5, 1, 12, 1], ["toggle", "active", "Active", True]],
        "metrics": [["output", "Output", "item", "pick(active,mul(mul(speed,machines),hours),0)"]],
    }
    question = "6 machines produce 24 items each per hour for 5 hours."
    expected = surface(args, question)
    assert expected["dataModel"]["state"]["results"]["output"] == "720"
    args["facts"][0][2] = "item/(machine*hour)"
    args["inputs"] = [row[1:] for row in args["inputs"]]
    assert surface(args, question) == expected
    args["facts"][0][2] = "item/machine*hour"
    with pytest.raises(InvalidAnswer, match=r"facts\[0\].unit"):
        surface(args, question)
    args["facts"][0][2] = "item/machine/hour"
    args["inputs"][0].pop()
    with pytest.raises(InvalidAnswer, match=r"inputs\[0\].*range"):
        surface(args, question)


def test_copy_counts_reject_fractions_without_restricting_rates_or_continuous_units():
    args = {
        "facts": [["rate", "Price", "money/copy", "8.25"]],
        "inputs": [["range", "qty", "Copies", "copy", "75.5", 10, 100, 1]],
        "metrics": [["total", "Total", "money", "mul(rate,qty)"]],
    }
    question = "8.25 per copy for 75.5 or 76 copies."
    with pytest.raises(InvalidAnswer, match=r"inputs\[0\].*nonnegative integers"):
        surface(args, question)
    args["inputs"][0][4] = "76.0"
    assert surface(args, question)["dataModel"]["state"]["results"]["total"] == "627"
    args["inputs"][0][3:5] = ["hour", "75.5"]
    args["facts"][0][2] = "money/hour"
    assert surface(args, question)["dataModel"]["state"]["results"]["total"] == "≈622.88"


def test_banquet_and_poster_boundaries():
    for n, left in [(160, 200), (161, -1600)]:
        state = calculate(
            [
                ["limit", "Budget", "money", 35000],
                ["cost", "Per table", "money/table", 1800],
                ["venue", "Venue", "money", 6000],
                ["capacity", "Seats", "person/table", 10],
            ],
            [["range", "people", "Guests", "person", n]],
            [
                ["tables", "Tables", "table", "ceil(div(people,capacity))"],
                ["left", "Remaining", "money", "sub(sub(limit,venue),mul(tables,cost))", "difference"],
            ],
            "35,000 for 160 to 161 people, venue 6000, tables seat 10 and cost 1800.",
        )
        assert state["results"] == {"tables": str((n + 9) // 10), "left": str(left)}
    for width, expected in [(400, ("5", "60")), (410, ("6", "0"))]:
        state = calculate(
            [["panel", "Poster width", "cm", 60], ["gap", "Gap", "cm", 10]],
            [["range", "wall", "Wall", "cm", width]],
            [
                ["n", "Posters", "1", "floor(div(add(wall,gap),add(panel,gap)))"],
                ["left", "Free width", "cm", "sub(wall,add(mul(n,panel),mul(max(0,sub(n,1)),gap)))"],
            ],
            "60 cm posters, gaps of 10 cm, wall between 400 and 410 cm.",
        )
        assert (state["results"]["n"], state["results"]["left"]) == expected


def test_monthly_cap_and_exact_reuse():
    for n, expected in [(100, "0"), (101, "2"), (229, "258"), (230, "260"), (231, "260")]:
        state = calculate(
            [["limit", "Monthly cap", "money", 260], ["rate", "Rate", "money/use", 2], ["free", "Free uses", "use", 100]],
            [["range", "n", "Uses", "use", n]],
            [["fee", "Due", "money", "min(limit,mul(rate,max(0,sub(n,free))))"]],
            f"First 100 uses free, then 2 per use capped at 260. Try {n}.",
        )
        assert state["results"]["fee"] == expected
    state = calculate(
        None,
        [["range", "base", "Base", "1", 1]],
        [
            ["third", "Third", "1", "div(base,3)"],
            ["roundtrip", "Recovered", "1", "mul(third,3)"],
            ["neg", "Negative", "1", "floor(sub(0,third))"],
            ["ratio", "Percent", "%", "mul(third,100)"],
        ],
        "1 divided into thirds.",
    )
    assert state["results"] == {"third": "≈0.333333", "roundtrip": "1", "neg": "-1", "ratio": "≈33.3"}


def test_price_crossing_and_midpoint():
    facts = [
        ["a", "Price A", "CNY/item", 90],
        ["b", "Price B", "CNY/item", 100],
        ["cost", "Variable cost", "CNY/item", 60],
        ["fixed", "Fixed", "CNY", 12000],
    ]
    metrics = [
        ["pa", "Profit A", "CNY", "sub(mul(sub(a,cost),x),fixed)"],
        ["pb", "Profit B", "CNY", "sub(mul(sub(b,cost),y),fixed)"],
        ["delta", "B minus A", "CNY", "sub(pb,pa)", "difference"],
        ["threshold", "Minimum B", "item", "ceil(div(max(0,add(pa,fixed)),max(0,sub(b,cost))))"],
    ]
    for x, y, gap, threshold in [
        (500, 400, 1000, 375),
        (500, 374, -40, 375),
        (500, 375, 0, 375),
        (533, 400, 10, 400),
        (534, 400, -20, 401),
        (531, 310, -3530, 399),
        (531, 398, -10, 399),
        (531, 399, 30, 399),
    ]:
        state = calculate(
            facts,
            [["range", "x", "A", "item", x], ["range", "y", "B", "item", y]],
            metrics,
            f"Prices 90, 100 CNY, volume {x} and {y}, cost 60 and 12,000.",
        )
        assert state["results"]["delta"] == str(gap)
        assert state["results"]["threshold"] == str(threshold)
    state = calculate(
        facts,
        [["range", key, key, "item", None, 300, 500, 1, "midpoint"] for key in ("x", "y")],
        metrics,
        "90 and 100 CNY, 300-500 items, cost 60 and 12000.",
    )
    assert state["inputs"] == {"x": "400", "y": "400"}


def test_pick_checks_both_branches_and_evaluates_only_the_selected_one():
    args = {
        "inputs": [["toggle", "choose", "Select", False], ["range", "n", "Divisor", "1", 0]],
        "metrics": [["x", "Result", "1", "pick(choose,div(1,n),2)"], ["y", "Double", "1", "mul(x,2)"]],
    }
    assert surface(args, "Try 0")["dataModel"]["state"]["results"] == {"x": "2", "y": "4"}
    args["inputs"][0][-1] = True
    state = surface(args, "Try 0")["dataModel"]["state"]
    assert state["results"] == {"x": "", "y": ""} and state["issues"] == {"x": "zero_divisor", "y": "dependency"}
    args["metrics"][0][-1] = "pick(choose,1,undefined)"
    with pytest.raises(InvalidFormula):
        surface(args, "Try 0")


@pytest.mark.parametrize(
    "expression",
    [
        "add(rate,clean)",
        "unknown(rate)",
        "add(total,1)",
        "add(1,2,3)",
        "div(rate,guests)",
        "mul(rate,nights) trailing",
        "ceil(" * 16 + "clean" + ")" * 16,
    ],
)
def test_reject_invalid_formulas(expression):
    args = rental()["arguments"]
    args["metrics"][0][3] = expression
    with pytest.raises(InvalidFormula):
        surface(args)


@pytest.mark.asyncio
async def test_repair_feedback_locates_bad_fields_without_echoing_arguments():
    ctx = SimpleNamespace(
        turn_id="t_example",
        execution_generation=1,
        answer_card_entry=True,
        artifact_presentation_entry=True,
        interactive_answer_entry=True,
        language_context=None,
        user_text=QUESTION,
    )
    for formula, hint in [
        ("total / guests", "character 7"),
        ("div(total,guests,2)", "exactly 2 arguments"),
        ("div(total,private_value)", "Unknown reference"),
        ("div(total,guests) + private_value", "infix"),
    ]:
        args = rental()["arguments"]
        args["metrics"][1][3] = formula
        result = await answer_cards.show_interactive_answer(args, ctx)
        assert result["error_code"] == "answer_formula_invalid"
        assert hint in result["error"] and "metrics[1].formula" in result["error"]
        assert "private_value" not in result["error"] and "answer_card" not in result
    args = rental()["arguments"]
    args["facts"][1][2] = "CNY/order"
    result = await answer_cards.show_interactive_answer(args, ctx)
    assert "metrics[0].formula" in result["error"] and "one-time charge" in result["error"]
    args["facts"][1][2] = "CNY"
    assert (await answer_cards.show_interactive_answer(args, ctx))["answer_card"] == rental()["card"]


def test_capacity_hint_identifies_the_rate_and_quantity_even_inside_rounding():
    args = {
        "facts": [["seats", "Capacity", "seat/bus", 38]],
        "inputs": [["range", "riders", "Passengers", "person", 132]],
        "metrics": [["buses", "Buses", "bus", "ceil(div(riders,seats))"]],
    }
    request = "132 passengers, 38 seats per bus"
    with pytest.raises(InvalidFormula, match=r"metrics\[0\].*inputs\[0\].*facts\[0\].unit"):
        surface(args, request)
    args["facts"][0][2] = "person/bus"
    assert surface(args, request)["dataModel"]["state"]["results"] == {"buses": "4"}


def test_excessive_intermediate_growth_is_bounded():
    rows = []
    prev = "base"
    for i in range(10):
        rows.append([f"x{i}", "Square", "1", f"mul({prev},{prev})"])
        prev = f"x{i}"
    with pytest.raises(InvalidFormula, match="intermediate"):
        calculate([], [["range", "base", "Number", "1", 2]], rows, "Try 2")


@pytest.mark.parametrize(
    "field,value",
    [
        ("facts", []),
        ("facts", [["rate", "Nightly", "CNY/night", True]]),
        ("facts", [["clean", "Fee", "CNY", 999]]),
        ("inputs", [["range", "size", "People", "person", 0]]),
        ("inputs", [["toggle", "x", "Item", 1]]),
        ("inputs", [["range", "root", "People", "person", 3]]),
        ("metrics", []),
    ],
)
def test_invalid_required_fields(field, value):
    with pytest.raises(InvalidAnswer):
        surface({**rental()["arguments"], field: value})


@pytest.mark.asyncio
async def test_tool_requires_eligible_native_call_and_unique_receipt():
    args = rental()["arguments"]
    ctx = SimpleNamespace(
        turn_id="t_example",
        execution_generation=1,
        answer_card_entry=True,
        artifact_presentation_entry=True,
        interactive_answer_entry=False,
        language_context=None,
        user_text=QUESTION,
    )
    run = answer_cards.show_interactive_answer
    assert (await run(args, ctx))["ok"] is False
    ctx.interactive_answer_entry = True
    result = await run(args, ctx)

    def call(receipt, name=answer_cards.INTERACTIVE_TOOL):
        return SimpleNamespace(tool_name=name, result=receipt, error=None)

    native = call(result)
    assert answer_cards.completed_card([native], ctx) == rental()["card"]
    rejected = await run({**args, "metrics": [["x", "Share", "1", "unknown()"]]}, ctx)
    assert rejected["error_code"] == "answer_formula_invalid"
    assert answer_cards.completed_card([native, native], ctx) is None
    assert answer_cards.completed_card([call(dict(result)), call(result, answer_cards.TOOL)], ctx) is None
    ctx.user_text = QUESTION.replace(" CNY", "")
    assert (await run(args, ctx))["error_code"] == "answer_spec_invalid"
    ctx.user_text = QUESTION + " Number only."
    assert (await run(args, ctx))["ok"] is False and answer_cards.completed_card([native], ctx) is None
    ctx.user_text = QUESTION.replace("180 CNY", "180 USD")
    assert (await run(args, ctx))["error_code"] == "answer_spec_invalid"
    ctx.execution_generation = 2
    assert answer_cards.completed_card([native], ctx) is None
