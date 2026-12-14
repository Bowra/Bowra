"""Native answer card tools shared by ordinary Lead and its finalizer."""

from __future__ import annotations

import re
from decimal import Decimal
from typing import TYPE_CHECKING, Any

from bowhead_router.types import ToolSchema

from bowhead_core.chart.numeric_display import currency_identity
from bowhead_core.report_chrome_text import chrome_lang
from bowhead_core.tool_outcome import invocation_result
from bowhead_core.tool_registry import ToolSpec

if TYPE_CHECKING:
    from collections.abc import Sequence

    from bowhead_core.tool_registry import ToolExecutionContext

TOOL = "show_break_even"
INTERACTIVE_TOOL = "show_interactive_answer"
FIELDS = ("unit_price", "unit_variable_cost", "fixed_costs")
_DECIMAL = re.compile(r"[0-9]+(?:\.[0-9]+)?")
# Restrict prose evidence to explicit currency codes next to amounts or unambiguous currency names.
_AMOUNT_CODE = re.compile(r"(?<![A-Za-z])([A-Z]{3})\s*(?=[0-9])|(?<=[0-9])\s*([A-Z]{3})(?![A-Za-z])")
_CURRENCY_NAMES = {"美元": "USD", "人民币": "CNY", "欧元": "EUR", "英镑": "GBP", "日元": "JPY", "港元": "HKD"}
_SYMBOL = re.compile(r"([$€£¥￥])\s*(?=[0-9])|(?<=[0-9])\s*([$€£¥￥])")
_CODE_SYMBOLS = {"EUR": "€", "GBP": "£", "CNY": "¥", "JPY": "¥", "USD": "$", "CAD": "$", "AUD": "$", "HKD": "$"}
_COPY = {
    "en-US": (
        ("Unit price", "Variable cost per unit", "Fixed costs"),
        "Break-even quantity (units): {units}.",
        "At this price each unit contributes zero or less. Positive fixed costs cannot be recovered.",
        "Enter {fields} to calculate the break-even quantity.",
        "Re-enter {fields} as a nonnegative decimal with at most 15 digits and 6 decimal places.",
        "Enter all three amounts in the same currency.",
    ),
    "zh-CN": (
        ("销售单价", "单位变动成本", "固定成本"),
        "盈亏平衡销量为 {units} 件。",
        "按此单价，每件产品的边际贡献小于或等于零，无法收回正的固定成本。",
        "请填写{fields}以计算盈亏平衡销量。",
        "请重新填写{fields}，使用最多 15 位数字、最多 6 位小数的非负金额。",
        "请把三项金额统一为同一币种后填写。",
    ),
    "de-DE": (
        ("Stückpreis", "Variable Stückkosten", "Fixkosten"),
        "Absatzmenge an der Gewinnschwelle (Stück): {units}.",
        "Der Deckungsbeitrag pro Stück ist null oder negativ. Die positiven Fixkosten werden nicht gedeckt.",
        "Für die Berechnung bitte folgende Werte eingeben: {fields}.",
        "Bitte {fields} erneut als nichtnegative Zahl mit bis zu 15 Ziffern und 6 Nachkommastellen eingeben.",
        "Bitte alle drei Beträge in derselben Währung eingeben.",
    ),
    "fr-FR": (
        ("Prix unitaire", "Coût variable unitaire", "Coûts fixes"),
        "Seuil de rentabilité en unités : {units}.",
        "La marge unitaire est nulle ou négative. Les coûts fixes positifs ne peuvent pas être couverts.",
        "Pour calculer le seuil, renseignez les champs suivants : {fields}.",
        "Corrigez les champs suivants avec un montant positif ou nul de 15 chiffres maximum, dont 6 décimales : {fields}.",
        "Saisissez les trois montants dans la même devise.",
    ),
    "es-ES": (
        ("Precio unitario", "Coste variable por unidad", "Costes fijos"),
        "Cantidad de equilibrio (unidades): {units}.",
        "Con este precio, la contribución por unidad es cero o negativa. No se pueden recuperar costes fijos positivos.",
        "Introduce {fields} para calcular la cantidad de equilibrio.",
        "Vuelve a introducir {fields} como un importe decimal no negativo de hasta 15 dígitos y 6 decimales.",
        "Introduce los tres importes en la misma moneda.",
    ),
}


def amount(value: Any) -> str | None:
    """Return the canonical amount or None for an unusable or absent field."""
    if isinstance(value, str):
        value = value.strip()
        if len(value) > 64 or not _DECIMAL.fullmatch(value):
            return None
    elif type(value) in (int, float):
        if not 0 <= value < 10**15:
            return None
        number = Decimal(str(value))
        if number and number.adjusted() < -6:
            return None
        value = format(number, "f").lstrip("-")
    else:
        return None
    whole, _, fraction = value.partition(".")
    whole = whole.lstrip("0") or "0"
    fraction = fraction.rstrip("0")
    if len(whole) + len(fraction) > 15 or len(fraction) > 6:
        return None
    return whole + "." + fraction if fraction else whole


def break_even_units(initial: dict[str, str]) -> int | None:
    """Compute with integer millionths. None means no finite threshold."""
    price, cost, fixed = (int(Decimal(initial[key]) * 1_000_000) for key in FIELDS)
    if fixed == 0:
        return 0
    margin = price - cost
    return (fixed + margin - 1) // margin if margin > 0 else None


class BreakEvenReceipt(dict):
    """Only the native handler mints a receipt. Its private scope survives result capping."""

    def __init__(self, ctx: ToolExecutionContext, initial: dict[str, str], ignored: list[str], text: str):
        super().__init__(text=text, answer_card={"kind": "break_even", "version": 1, "initial": initial})
        self.turn_id = ctx.turn_id
        self.generation = ctx.execution_generation
        self.ignored = ignored


class InteractiveAnswerReceipt(dict):
    """Native proof for a compiled surface, scoped to the issuing execution."""

    def __init__(self, ctx: ToolExecutionContext, card: dict, text: str, ignored: list[str]):
        super().__init__(text=text, answer_card=card)
        self.turn_id = ctx.turn_id
        self.generation = ctx.execution_generation
        self.ignored = ignored


def native_receipt(inv: Any, ctx: ToolExecutionContext) -> BreakEvenReceipt | InteractiveAnswerReceipt | None:
    expected = {TOOL: BreakEvenReceipt, INTERACTIVE_TOOL: InteractiveAnswerReceipt}.get(getattr(inv, "tool_name", None))
    if expected is None or inv.error is not None:
        return None
    result = invocation_result(inv)
    if type(result) is expected and result.get("ok") is not False and result.turn_id == ctx.turn_id and result.generation == ctx.execution_generation:
        return result
    return None


def completed_card(invocations: Sequence[Any], ctx: ToolExecutionContext) -> dict | None:
    if _text_only(getattr(ctx, "user_text", "") or getattr(ctx, "_psi_turn_user_text", "")):
        return None
    receipts = [receipt for inv in invocations if (receipt := native_receipt(inv, ctx)) is not None]
    return receipts[0]["answer_card"] if len(receipts) == 1 else None


def mixed_currency(request: str, currency_text: str) -> bool:
    """Ambiguous symbols can agree with a stated code; incompatible identities need new assumptions."""
    codes = {code for word in re.findall(r"\b[A-Za-z]{3}\b", currency_text) if (code := currency_identity(word))}
    for match in _AMOUNT_CODE.finditer(request):
        if code := currency_identity(match[1] or match[2]):
            codes.add(code)
    codes.update(code for name, code in _CURRENCY_NAMES.items() if name in request)
    if len(codes) > 1:
        return True
    symbols = {(match[1] or match[2]).replace("￥", "¥") for match in _SYMBOL.finditer(request)}
    symbols.update(_CODE_SYMBOLS[code] for code in codes if code in _CODE_SYMBOLS)
    return len(symbols) > 1


async def show_break_even(args: dict[str, Any], ctx: ToolExecutionContext) -> dict:
    if not (ctx.answer_card_entry and ctx.artifact_presentation_entry):
        return {"ok": False, "error": "The calculator is unavailable for this turn. Continue with the ordinary answer."}
    language = chrome_lang(ctx.language_context)
    labels, finite, unreachable, missing_prompt, invalid_prompt, currency_prompt = _COPY[language]
    initial = {}
    ignored = []
    for key in FIELDS:
        raw = args.get(key)
        normalized = amount(raw)
        if normalized is not None:
            initial[key] = normalized
        elif raw is not None and not (isinstance(raw, str) and not raw.strip()):
            ignored.append(key)
    currency_arg = args.get("currency")
    currency_text = currency_arg[:80] if isinstance(currency_arg, str) else ""
    currency = currency_identity(currency_text)
    request = getattr(ctx, "user_text", "") or getattr(ctx, "_psi_turn_user_text", "") or ""
    if mixed_currency(request, currency_text):
        return BreakEvenReceipt(ctx, {}, list(FIELDS), currency_prompt)
    if currency:
        initial["currency"] = currency
    sep = "、" if language == "zh-CN" else ", "
    assumptions = sep.join(
        f"{label} {initial[key]}{(' ' + currency) if currency else ''}" for key, label in zip(FIELDS, labels, strict=True) if key in initial
    )
    lines = [assumptions] if assumptions else []
    missing = [label for key, label in zip(FIELDS, labels, strict=True) if key not in initial and key not in ignored]
    if missing:
        lines.append(missing_prompt.format(fields=sep.join(missing)))
    if ignored:
        lines.append(invalid_prompt.format(fields=sep.join(labels[FIELDS.index(key)] for key in ignored)))
    if not missing and not ignored:
        units = break_even_units(initial)
        lines.append(unreachable if units is None else finite.format(units=units))
    return BreakEvenReceipt(ctx, initial, ignored, "\n\n".join(lines))


def break_even_spec() -> ToolSpec:
    return ToolSpec(
        schema=ToolSchema(
            name=TOOL,
            description=(
                "Show an editable break-even calculator for a standalone scenario. Copy only user-supplied amounts. "
                "Omit unknowns. If currencies differ, ask for one currency before using this tool."
            ),
            input_schema={
                "type": "object",
                "properties": {
                    "unit_price": {"type": "string", "description": "Selling price per unit, as a decimal."},
                    "unit_variable_cost": {"type": "string", "description": "Variable cost per unit, as a decimal."},
                    "fixed_costs": {"type": "string", "description": "Total fixed costs, as a decimal."},
                    "currency": {"type": "string", "description": "Currency code when stated, such as CNY."},
                },
                "additionalProperties": False,
            },
        ),
        handler=show_break_even,
        allowed_for_roles=frozenset({"lead"}),
    )


def _text_only(request: str) -> bool:
    return bool(
        re.search(
            r"(?:只(?:要|需|看|给|用|回|回答|返回|输出)(?:我|一个|最后的|最终|纯|个|结果是)*\s*(?:文字|文本|数字|数值|结果|答案)|(?:不要|无需|不用|别|不需要).{0,6}(?:交互|卡片|滑块|滑动条|试算卡))"
            r"|\b(?:(?:just|only) (?:give me |show |return )?(?:the |a )?(?:number|answer|text)|(?:text|number|numeric|answer)[ -]only|no (?:interactive |answer )?(?:card|slider|interaction)|without (?:a )?card|nur (?:die zahl|text)|sin tarjeta|solo (?:el número|texto)|sans carte|uniquement (?:le nombre|du texte))\b",
            request or "",
            re.IGNORECASE,
        )
    )


async def show_interactive_answer(args: dict[str, Any], ctx: ToolExecutionContext) -> dict:
    from bowhead_core.interactive_answers import InvalidAnswer, compile_answer

    if not (ctx.answer_card_entry and ctx.artifact_presentation_entry and getattr(ctx, "interactive_answer_entry", False)):
        return {"ok": False, "error": "This turn does not offer interactive calculations. Continue with the ordinary answer."}
    request = getattr(ctx, "user_text", "") or getattr(ctx, "_psi_turn_user_text", "") or ""
    if _text_only(request):
        return {"ok": False, "error": "The user requested plain text. Answer directly in the requested format."}
    try:
        if not isinstance(args, dict):
            raise InvalidAnswer("Use an object with inputs and metrics.")
        card, text, ignored = compile_answer(args, f"{ctx.turn_id}-g{ctx.execution_generation}", chrome_lang(ctx.language_context), request)
        surface = card["message"]["createSurface"]
        units = [x["unit"] for x in surface["components"] if "unit" in x]
        units.extend(fact[2] for fact in surface["dataModel"]["plan"]["facts"])
        if mixed_currency(request, " ".join(units)):
            raise InvalidAnswer("Ask for amounts in one currency before calculating.")
        # A symbol alone cannot establish which dollar, pound or yen the user means.
        stated = {code for word, code in _CURRENCY_NAMES.items() if word in request}
        stated.update(re.findall(r"(?<![A-Za-z])[A-Z]{3}(?![A-Za-z])", request))
        codes = {unit.split("/")[0] for unit in units if unit.split("/")[0].isupper() and currency_identity(unit.split("/")[0])}
        if codes - stated:
            raise InvalidAnswer("An unstated currency code was used. Keep the original currency wording across all units or use money if unnamed.")
        return InteractiveAnswerReceipt(ctx, card, text, ignored)
    except InvalidAnswer as exc:
        return {"ok": False, "error_code": exc.code, "error": f"{exc} Keep only requested results. Correct the rows or clarify. No card was created."}


def _initial_interactive_schema() -> ToolSchema:
    """Retain the exact description and input shape for already paused Lead turns."""

    def rows(description: str) -> dict:
        return {
            "type": "array",
            "items": {"type": "array", "items": {"anyOf": [{"type": "string"}, {"type": "boolean"}, {"type": "number"}]}},
            "description": description,
        }

    return ToolSchema(
        name=INTERACTIVE_TOOL,
        description=(
            "For a self-contained calculation the user wants to vary or select, compose one local answer. "
            "Use show_break_even for a single break-even scenario. Answer one-off or text-only questions directly. "
            "Never guess missing values, convert currencies or fetch data here. Clarify missing facts first. "
            "Use short labels in the answer language, unique ASCII identifiers, decimal strings, consistent units "
            "(person, item, CNY/item for stated CNY, money if currency unknown, 1 for ratios). Name every fixed amount."
        ),
        input_schema={
            "type": "object",
            "properties": {
                "title": {"type": "string"},
                "facts": rows("[id,label,unit,value] fixed quantities stated in the question. Label the charging basis."),
                "inputs": rows(
                    "Only values to change. ['range',id,label,unit,initial,min,max,step] or ['toggle',id,label,boolean]. "
                    "Honor given bounds and steps. If only a range is known append 'midpoint' as ninth item."
                ),
                "metrics": rows(
                    "[id,label,unit,formula] in reading order. Reference facts, inputs and earlier metrics. "
                    "Nest add/sub/mul/div/min/max(a,b), ceil/floor(x), pick(toggle,yes,no). "
                    "Use explicit 100 for % output. Append 'difference' for a signed gap. No code."
                ),
            },
            "required": ["inputs", "metrics"],
            "additionalProperties": False,
        },
    )


def _weight_example_schema() -> ToolSchema:
    """Reconstruct the weight example for paused runs that saved its exact menu."""
    schema = _initial_interactive_schema()
    schema.description = (
        "Compose an adjustable calculation or choices only with all facts supplied. Otherwise clarify. "
        "Answer one-off and text-only requests directly. Single break-even: show_break_even.\n"
        "Example of exact rows and unit cancellation:\n"
        'facts [["rate","Weight per box","kg/box","2"],["base","Base","kg","5"]]\n'
        'inputs [["range","qty","Boxes","box","3","1","10","1"],["toggle","useBase","Include base",false]]\n'
        'metrics [["total","Total","kg","add(mul(rate,qty),pick(useBase,base,0))"]]\n'
        "Start inputs with range or toggle. Use unique ASCII ids, localized labels and identical unit spelling. "
        "Unit prices need A/B, two denominators A/B/C (slashes only), per-person result A/person. "
        "Flat fees and caps are totals A, never A/order or A/month. "
        "Never invent currency codes. Use ids instead of amounts. Nest calls only: add(a,b) sub(a,b) mul(a,b) div(a,b) "
        "min(a,b) max(a,b) ceil(x) floor(x) pick(toggle,yes,no). No infix operators."
    )
    fields = schema.input_schema["properties"]
    fields["facts"]["description"] = "[id,label,unit,value] for every fixed quantity. Decimal strings. Use money for unnamed currency, 1 for ratios."
    fields["inputs"]["description"] = (
        '["range",id,label,unit,initial,min,max,step] or ["toggle",id,label,boolean]. Honor bounds and step. '
        "Append 'midpoint' only for a range without a starting value."
    )
    fields["metrics"]["description"] = (
        "[id,label,unit,formula] for requested numbers only. Use earlier ids. Scale % by 100. Append 'difference' for a signed gap."
    )
    return schema


def interactive_answer_spec() -> ToolSpec:
    schema = _initial_interactive_schema()
    schema.description = (
        "Only for requested adjustments or choices with ALL values known. If missing, ask first. "
        "Never call for one-off, number-only or no-card requests. Single break-even: show_break_even.\n"
        'facts [["price","Unit price","money/item","2"],["fee","Packing","money","5"]]\n'
        'inputs [["range","qty","Quantity","item","3","1","10","1"],["toggle","useFee","Include packing",false]]\n'
        'metrics [["total","Total","money","add(mul(price,qty),pick(useFee,fee,0))"]]\n'
        "Unique ASCII ids. Use the answer language for all labels. "
        "Cancel identical singular units: person/bus, USD/hour, A/B/C times B times C. "
        "Flat fees A. Per-person A/person. Ratios and multiples use 1. Use ids, not amounts. "
        "Nest only add(a,b) sub(a,b) mul(a,b) div(a,b) min(a,b) max(a,b) ceil(x) floor(x) pick(toggle,yes,no)."
    )
    fields = schema.input_schema["properties"]
    fields["facts"]["description"] = "[id,label,unit,value] for every constant. Decimal strings. Preserve currency, money if unnamed."
    fields["inputs"]["description"] = (
        '["range",id,label,unit,initial,min,max,step] or ["toggle",id,label,boolean]. '
        "Honor requested inputs, initial, bounds and step. Append 'midpoint' only for unspecified initial."
    )
    fields["metrics"]["description"] = (
        "[id,label,unit,formula] for requested numbers only. Use earlier ids. Scale % by 100. Append 'difference' for a signed gap."
    )
    return ToolSpec(
        schema=schema,
        handler=show_interactive_answer,
        allowed_for_roles=frozenset({"lead"}),
    )


def resume_interactive_schema(schemas: list[ToolSchema], saved: dict[str, str] | None) -> list[ToolSchema]:
    """Restore only known guidance for an admitted tool. The full menu hash is still checked."""
    from bowhead_core.ordinary_lead_continuation import tool_schema_digests

    if not saved or INTERACTIVE_TOOL not in saved:
        return schemas
    current = interactive_answer_spec().schema
    if current not in schemas or saved[INTERACTIVE_TOOL] == tool_schema_digests([current])[INTERACTIVE_TOOL]:
        return schemas
    for build in (_initial_interactive_schema, _weight_example_schema):
        previous = build()
        if saved[INTERACTIVE_TOOL] == tool_schema_digests([previous])[INTERACTIVE_TOOL]:
            return [previous if schema == current else schema for schema in schemas]
    return schemas
