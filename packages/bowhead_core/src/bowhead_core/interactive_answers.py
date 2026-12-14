"""Compile compact local calculations to the immutable Bowhead A2UI 1.0 catalog."""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Callable
from decimal import Decimal
from fractions import Fraction
from typing import Any

CATALOG = "urn:bowhead:answers:1"
_ID = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,47}")
_NUMBER = re.compile(r"-?[0-9]+(?:\.[0-9]+)?")
_UNIT = re.compile(r"(?:%|1|[^\W\d]\w*(?:/[^\W\d]\w*){0,3})")
_GROUPED_RATE = re.compile(r"([^\W\d]\w*)/\(([^\W\d]\w*(?:[·*×][^\W\d]\w*){1,2})\)")
_COUNTS = {
    "person",
    "item",
    "unit",
    "night",
    "use",
    "table",
    "ticket",
    "count",
    "copy",
    "copies",
    "人",
    "件",
    "晚",
    "次",
    "桌",
    "张",
    "本",
    "台",
}
_ZH_UNITS = {
    "person": "人",
    "night": "晚",
    "item": "件",
    "unit": "件",
    "table": "桌",
    "use": "次",
    "ticket": "张",
    "day": "天",
    "hour": "小时",
    "CNY": "元",
    "money": "金额",
}
_ARITY = {"add": 2, "sub": 2, "min": 2, "max": 2, "mul": 2, "div": 2, "ceil": 1, "floor": 1, "pick": 3}
# Keep every path through the compiler and browser within the same work budget.
MAX_NODES = 256
MAX_DEPTH = 16
MAX_BITS = 512
_COPY = {
    "en-US": (
        "Calculation",
        "Included",
        "Excluded",
        "Range midpoint example",
        "Unavailable. Check the divisor.",
        "Higher",
        "Lower",
        "Equal",
        "Slider limits omitted",
    ),
    "zh-CN": ("试算", "已选", "未选", "区间中点示例", "暂不可算，请检查除数", "多", "少", "持平", "未使用滑动范围"),
    "de-DE": (
        "Berechnung",
        "Enthalten",
        "Ausgeschlossen",
        "Beispiel mit Intervallmitte",
        "Nicht verfügbar. Divisor prüfen.",
        "Mehr",
        "Weniger",
        "Gleich",
        "Reglergrenzen ausgelassen",
    ),
    "fr-FR": (
        "Calcul",
        "Inclus",
        "Exclu",
        "Exemple au milieu de la plage",
        "Indisponible. Vérifiez le diviseur.",
        "Plus",
        "Moins",
        "Égalité",
        "Limites ignorées",
    ),
    "es-ES": (
        "Cálculo",
        "Incluido",
        "Excluido",
        "Ejemplo en el punto medio",
        "No disponible. Revisa el divisor.",
        "Más",
        "Menos",
        "Igual",
        "Límites omitidos",
    ),
}


class InvalidAnswer(ValueError):
    """Safe explanation for the model to correct or clarify before presenting a result."""

    code = "answer_spec_invalid"


class InvalidFormula(InvalidAnswer):
    code = "answer_formula_invalid"


def _checked[T](path: str, parser: Callable[..., T], *args: Any) -> T:
    """Locate a failed tuple field without echoing model-provided content."""
    try:
        return parser(*args)
    except InvalidAnswer as exc:
        raise type(exc)(f"{path}: {exc}") from exc


def _label(value: Any) -> str:
    if not isinstance(value, str) or not 0 < len(value.strip()) <= 96 or not value.isprintable() or any(ch in value for ch in "<>[]`"):
        raise InvalidAnswer("Use short plain text for each label.")
    return value.strip()


def _number(value: Any, unit: str = "") -> str:
    if type(value) in (int, float) and abs(value) < 10**15:
        value = format(Decimal(str(value)), "f")
    if not isinstance(value, str) or len(value) > 64 or not _NUMBER.fullmatch(value.strip()):
        raise InvalidAnswer("Enter decimal values for the numeric fields.")
    value = value.strip()
    whole, _, part = value.lstrip("-").partition(".")
    whole = whole.lstrip("0") or "0"
    part = part.rstrip("0")
    if len(part) > 6 or len(whole) + len(part) > 15:
        raise InvalidAnswer("Use at most 15 digits and 6 decimal places.")
    normalized = whole + ("." + part if part else "")
    negative = value.startswith("-") and normalized != "0"
    if unit in _COUNTS and (negative or part):
        raise InvalidAnswer("Use nonnegative integers for counts.")
    return ("-" if negative else "") + normalized


def _dimensions(unit: str) -> Counter:
    parts = unit.split("/")
    if unit in ("1", "%"):
        return Counter()
    out = Counter([parts[0]])
    out.subtract(parts[1:])
    return out


def _unit(unit: Any) -> str:
    # A/(B*C) has the same dimensions as A/B/C. Do not infer grouping for A/B*C.
    if isinstance(unit, str) and len(unit) <= 34 and (match := _GROUPED_RATE.fullmatch(unit)):
        unit = match[1] + "/" + re.sub(r"[·*×]", "/", match[2])
    if not isinstance(unit, str) or len(unit) > 32 or not _UNIT.fullmatch(unit):
        raise InvalidAnswer("Use a unit name, % or 1. Separate rate denominators with slashes as in A/B/C, without dots or parentheses.")
    return unit


def _single_unit(dimensions: Counter) -> bool:
    return dimensions.total() == 1 and all(power >= 0 for power in dimensions.values())


def _unit_kind(dimensions: Counter) -> str:
    positive = (+dimensions).total()
    negative = (-dimensions).total()
    if not positive and not negative:
        return "a dimensionless number"
    if positive > 1:
        return "a product of units"
    if negative:
        return "a rate"
    return "a single unit"


def _present(value: Fraction, unit: str) -> str:
    places = 1 if unit == "%" else 2 if re.fullmatch(r"(?:[A-Z]{3}|money|元)(?:/.*)?", unit) else 6
    scale = 10**places
    digits, remainder = divmod(abs(value.numerator) * scale, value.denominator)
    digits += int(2 * remainder >= value.denominator)
    text = f"{digits // scale}.{digits % scale:0{places}d}".rstrip("0").rstrip(".")
    return ("≈" if remainder else "") + ("-" if value < 0 else "") + text


def _apply(op: str, values: list[Fraction]) -> Fraction:
    a = values[0]
    if op == "ceil":
        return Fraction(-(-a.numerator // a.denominator))
    if op == "floor":
        return Fraction(a.numerator // a.denominator)
    b = values[1]
    if op == "add":
        return a + b
    if op == "sub":
        return a - b
    if op == "mul":
        return a * b
    if op == "div":
        return a / b
    return min(a, b) if op == "min" else max(a, b)


class _MissingDependency(Exception):
    """A previous result is unavailable, even if this operation itself is valid."""


def _evaluate(tree: Any, values: dict) -> Fraction:
    if isinstance(tree, str):
        if tree not in values:
            return Fraction(tree)
        if values[tree] is None:
            raise _MissingDependency
        return values[tree]
    op, *args = tree
    if op == "pick":
        return _evaluate(args[1] if values[args[0]] else args[2], values)
    result = _apply(op, [_evaluate(x, values) for x in args])
    if max(result.numerator.bit_length(), result.denominator.bit_length()) > MAX_BITS:
        raise InvalidFormula("Simplify the calculation to reduce intermediate values.")
    return result


class _Graph:
    def __init__(self):
        self.units: dict[str, Counter | None] = {}
        self.paths: dict[str, str] = {}
        self.nodes = 0
        self.used: set[str] = set()

    def _unit_hint(self, tree: Any, expected: Counter) -> str:
        """Explain a unit equation without prescribing a change to the user's assumptions."""
        while isinstance(tree, list) and tree[0] in ("ceil", "floor"):
            tree = tree[1]
        if isinstance(tree, list) and tree[0] in ("mul", "div") and all(isinstance(x, str) and x in self.paths for x in tree[1:]):
            op, left, right = tree
            a, b = self.paths[left], self.paths[right]
            if op == "div":
                numerator = self.units[left]
                if numerator and numerator != expected and _single_unit(numerator) and _single_unit(expected):
                    return (
                        f"Keep {a} in the user's unit. For a capacity, write {b}.unit as A/B with a slash, "
                        f"using the exact unit of {a} for A and this metric's unit for B."
                    )
                return f"The divisor {b}.unit must be {a}.unit divided by this result's unit (A divided by A/B gives B)."
            if b.startswith("facts["):
                a, b = b, a
            return f"Check {a}.unit. It must be this result's unit divided by {b}.unit (A/B times B gives A)."
        return "For a rate A/B, multiplying by B gives A and dividing A by the rate gives B. Reference fixed amounts by id."

    def compile(self, source: Any, unit: str) -> Any:
        if not isinstance(source, str):
            raise InvalidFormula("Use a formula string with nested calls such as add(mul(rate,qty),fee).")
        if len(source) > 2048:
            raise InvalidFormula("Provide a shorter formula for each metric.")
        pos = 0

        def skip_space():
            nonlocal pos
            while pos < len(source) and source[pos].isspace():
                pos += 1

        def syntax_error(hint: str) -> InvalidFormula:
            if pos < len(source) and source[pos] in "+-*/×÷−":
                hint = "Replace infix arithmetic with add(a,b), sub(a,b), mul(a,b) or div(a,b). Nest calls for longer expressions."
            return InvalidFormula(f"At character {pos + 1}: {hint}")

        def take(token: str, name: str):
            nonlocal pos
            skip_space()
            if not source.startswith(token, pos):
                count = _ARITY[name]
                hint = f"Expected '{token}'. {name} takes exactly {count} {'argument' if count == 1 else 'arguments'}."
                if count == 2 and token == ")" and source.startswith(",", pos):
                    hint += f" Nest binary calls as {name}({name}(a,b),c)."
                raise syntax_error(hint)
            pos += len(token)

        def parse(depth: int) -> tuple[Any, Counter | None]:
            nonlocal pos
            self.nodes += 1
            if depth > MAX_DEPTH or self.nodes > MAX_NODES:
                raise InvalidFormula("Simplify the nested calculations.")
            skip_space()
            start = pos
            if m := _NUMBER.match(source, pos):
                pos = m.end()
                try:
                    return _number(m[0]), Counter()
                except InvalidAnswer as exc:
                    raise InvalidFormula(str(exc)) from exc
            match = _ID.match(source, pos)
            if not match:
                raise syntax_error("Expected a decimal, declared reference or nested function call.")
            name = match[0]
            pos = match.end()
            skip_space()
            if not source.startswith("(", pos):
                if name not in self.units:
                    raise InvalidFormula(f"Unknown reference at character {start + 1}. Use a fact, input or earlier metric id.")
                self.used.add(name)
                return name, self.units[name]
            if name not in _ARITY:
                raise InvalidFormula(f"Unknown function at character {start + 1}. Choose from {', '.join(_ARITY)}.")
            pos += 1
            args = []
            dims = []
            for i in range(_ARITY[name]):
                if i:
                    take(",", name)
                node, dim = parse(depth + 1)
                if dim is None and not (name == "pick" and i == 0):
                    raise InvalidFormula("A toggle is valid only as the condition in pick.")
                args.append(node)
                dims.append(dim)
            take(")", name)
            if name == "pick" and dims[0] is not None:
                raise InvalidFormula("Use a toggle as the condition in pick.")
            result = dims[-1].copy()
            if name in ("mul", "div"):
                result = dims[0].copy()
                if name == "mul":
                    result.update(dims[1])
                else:
                    result.subtract(dims[1])
            elif len(args) >= 2 and args[-2] != "0":
                if args[-1] != "0" and dims[-1] != dims[-2]:
                    raise InvalidFormula(
                        f"{name} at character {start + 1} needs matching units. The operands have "
                        f"{_unit_kind(dims[-2])} and {_unit_kind(dims[-1])}. "
                        "Use fact ids instead of raw amounts. For quantity B use rate A/B. "
                        "A one-time charge has unit A alone. Put the charging scope in the label."
                    )
                result = dims[-2]
            return [name, *args], result

        graph, dimension = parse(1)
        skip_space()
        if pos != len(source):
            raise syntax_error("Remove trailing text or unmatched parentheses.")
        if dimension is None:
            raise InvalidFormula("Use pick(toggle,amount,0) for a numeric result.")
        expected = _dimensions(unit)
        if graph != "0" and dimension != expected:
            raise InvalidFormula(
                f"The computed result has {_unit_kind(dimension)} and the declared result has {_unit_kind(expected)}. "
                f"{self._unit_hint(graph, expected)} Match spelling and singular/plural exactly."
            )
        return graph


def _bounds(row: list, unit: str) -> tuple[str, dict]:
    midpoint = len(row) == 9 and row[8] == "midpoint"
    if len(row) == 9 and not midpoint:
        raise InvalidAnswer("Only use midpoint for an example starting value.")
    try:
        if len(row) < 8:
            raise InvalidAnswer("Incomplete range.")
        low, high, step = (_number(x, unit) for x in row[5:8])
        a, b, s = map(Fraction, (low, high, step))
        if a >= b or s <= 0 or s > b - a or (b - a) % s:
            raise InvalidAnswer("Check the slider bounds and step.")
        limits = {"min": low, "max": high, "step": step}
        if midpoint:
            limits["origin"] = "midpoint"
            start = a + ((b - a) // (2 * s)) * s
            return _number(_present(start, "1"), unit), limits
    except InvalidAnswer:
        if midpoint:
            raise InvalidAnswer("Supply valid bounds and step to use a range midpoint.") from None
        limits = {}
    value = _number(row[4], unit)
    if limits and (not a <= Fraction(value) <= b or (Fraction(value) - a) % s):
        limits = {}
    return value, limits


def _input_row(row: list) -> list:
    """Restore an omitted tag only for the two unambiguous, complete input shapes."""
    if not row or row[0] in ("range", "toggle"):
        return row
    if len(row) == 3 and isinstance(row[2], bool):
        return ["toggle", *row]
    if len(row) == 7 and all(type(v) in (int, float) or (isinstance(v, str) and len(v) <= 64 and _NUMBER.fullmatch(v.strip())) for v in row[3:]):
        return ["range", *row]
    return row


def _rows(args: dict, name: str, optional: bool = False) -> list:
    rows = args.get(name)
    if optional and rows in (None, "", []):
        return []
    if not isinstance(rows, list) or not 1 <= len(rows) <= 24:
        raise InvalidAnswer(f"Supply 1 to 24 rows for {name}.")
    for index, row in enumerate(rows):
        if not isinstance(row, list):
            raise InvalidAnswer(f"{name}[{index}] must be an ordered array.")
    return rows


def _stated_amounts(request: str) -> set[Decimal]:
    """Reject invented amounts. This lexical check cannot establish their business meaning."""
    text = re.sub(r"(?<=[0-9])[,，](?=[0-9]{3}(?![0-9]))", "", request)
    text = re.sub(r"(?<=[0-9])\s*[-–—]\s*(?=[0-9])", " ", text)
    amounts = set()
    for match in re.finditer(r"(-?[0-9]+(?:\.[0-9]+)?)(万|千|[kK]\b)?", text):
        if len(match[1]) <= 32:
            amounts.add(Decimal(match[1]) * ({"万": 10000, "千": 1000, "k": 1000, "K": 1000}.get(match[2], 1)))
    for i, word in enumerate(("zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten")):
        if re.search(rf"\b{word}\b", text, re.IGNORECASE):
            amounts.add(Decimal(i))
    for match in re.finditer(r"(?<![零一二三四五六七八九十百千万])([零一二两三四五六七八九十])(?=[个名人晚件天份张杯桌次台本元])", text):
        amounts.add(Decimal("零一二三四五六七八九十".index(match[1].replace("两", "二"))))
    return amounts


def compile_answer(args: dict, surface_id: str, language: str, request: str) -> tuple[dict, str, list[str]]:
    """Produce the card and its independently readable initial answer from one evaluation."""
    copy = _COPY[language]
    try:
        title = _label(args.get("title"))
    except InvalidAnswer:
        title = copy[0]
    graph = _Graph()
    seen = {"root", "__proto__", "constructor", "prototype"}
    values: dict[str, Any] = {}
    facts = []
    controls = []
    metrics = []
    outputs = []
    assumptions = []
    ignored = []
    state: dict[str, dict] = {"inputs": {}, "results": {}, "issues": {}}
    amounts = _stated_amounts(request)

    def identifier(key: Any) -> str:
        if not isinstance(key, str) or not _ID.fullmatch(key) or key in seen:
            raise InvalidAnswer("Give each fact, input and metric a distinct identifier.")
        seen.add(key)
        return key

    def measure(value: str, unit: str) -> str:
        if unit in ("1", "money"):
            return value
        if unit == "%":
            return value + "%"
        if language == "zh-CN":
            unit = "/".join(_ZH_UNITS.get(part, part) for part in unit.split("/"))
        return f"{value} {unit}"

    for index, row in enumerate(_rows(args, "facts", True)):
        path = f"facts[{index}]"
        if len(row) != 4:
            raise InvalidAnswer(f"{path} must be [id,label,unit,value].")
        key = _checked(f"{path}.id", identifier, row[0])
        label = _checked(f"{path}.label", _label, row[1])
        unit = _checked(f"{path}.unit", _unit, row[2])
        value = _checked(f"{path}.value", _number, row[3], unit)
        if Decimal(value) not in amounts:
            raise InvalidAnswer(f"{path}.value is missing from the question. Clarify the missing fact.")
        graph.units[key] = _dimensions(unit)
        graph.paths[key] = path
        values[key] = Fraction(value)
        facts.append([key, label, unit, value])
        assumptions.append(f"{label} {measure(value, unit)}")

    for index, raw in enumerate(_rows(args, "inputs")):
        row = _input_row(raw)
        path = f"inputs[{index}]"
        if len(row) == 4 and row[0] == "toggle" and isinstance(row[3], bool):
            key = _checked(f"{path}.id", identifier, row[1])
            label = _checked(f"{path}.label", _label, row[2])
            control = {"id": key, "label": label, "component": "Toggle"}
            current = row[3]
            values[key] = current
            graph.units[key] = None
            description = copy[1 if current else 2]
        elif 5 <= len(row) <= 9 and row[0] == "range":
            key = _checked(f"{path}.id", identifier, row[1])
            label = _checked(f"{path}.label", _label, row[2])
            unit = _checked(f"{path}.unit", _unit, row[3])
            current, limits = _checked(f"{path}.range", _bounds, row, unit)
            if limits.get("origin"):
                if not {Decimal(limits["min"]), Decimal(limits["max"])} <= amounts:
                    raise InvalidAnswer(f"{path} needs the range endpoints from the question.")
            elif Decimal(current) not in amounts:
                raise InvalidAnswer(f"{path}.initial is missing. Ask for it or mark a supplied range midpoint.")
            control = {"id": key, "label": label, "unit": unit, "component": "Adjust", **limits}
            if not limits and len(row) > 5:
                ignored.append(label)
            graph.units[key] = _dimensions(unit)
            values[key] = Fraction(current)
            description = measure(current, unit)
            if limits.get("origin"):
                description += f" ({copy[3]})"
        else:
            raise InvalidAnswer(
                f'{path} needs a literal first tag. Use ["range",id,label,unit,initial,min,max,step] '
                'or ["toggle",id,label,true/false] with a JSON boolean.'
            )
        graph.paths[key] = path
        state["inputs"][key] = current
        assumptions.append(f"{label} {description}")
        controls.append({**control, "value": {"@path": f"/state/inputs/{key}"}})

    for index, row in enumerate(_rows(args, "metrics")):
        path = f"metrics[{index}]"
        if len(row) not in (4, 5):
            raise InvalidAnswer(f"{path} must be [id,label,unit,formula] with an optional trailing 'difference'.")
        key = _checked(f"{path}.id", identifier, row[0])
        label = _checked(f"{path}.label", _label, row[1])
        unit = _checked(f"{path}.unit", _unit, row[2])
        tree = _checked(f"{path}.formula", graph.compile, row[3], unit)
        graph.units[key] = _dimensions(unit)
        graph.paths[key] = path
        difference = len(row) == 5 and row[4] == "difference"
        metrics.append([key, tree, *(["difference"] if difference else [])])
        try:
            value = _checked(f"{path}.formula", _evaluate, tree, values)
            values[key] = value
            result = _present(value, unit)
            description = measure(result, unit)
            if difference:
                description = copy[5 if value > 0 else 6 if value < 0 else 7] + " " + description.replace("-", "")
        except (ZeroDivisionError, _MissingDependency) as error:
            values[key] = None
            result = ""
            state["issues"][key] = "zero_divisor" if isinstance(error, ZeroDivisionError) else "dependency"
            description = copy[4]
        state["results"][key] = result
        outputs.append(f"{label} {description}")
        controls.append({"id": key, "component": "Metric", "label": label, "unit": unit, "value": {"@path": f"/state/results/{key}"}})
    for key, path in graph.paths.items():
        if key not in graph.used and key not in state["results"]:
            raise InvalidFormula(f"{path} is unused. Reference its id in a formula or omit it if unnecessary.")
    root = {"id": "root", "component": "Column", "title": title, "children": [x["id"] for x in controls]}
    surface = {
        "surfaceId": surface_id,
        "catalogId": CATALOG,
        "sendDataModel": False,
        "components": [root, *controls],
        "dataModel": {"plan": {"facts": facts, "metrics": metrics}, "state": state},
    }
    card = {"kind": "a2ui", "version": 1, "language": language, "message": {"version": "1.0", "createSurface": surface}}
    sep, stop = ("，", "。") if language == "zh-CN" else (", ", ".")
    basis = {"en-US": "Starting values", "zh-CN": "初始条件", "de-DE": "Ausgangswerte", "fr-FR": "Valeurs initiales", "es-ES": "Valores iniciales"}
    text = sep.join(outputs) + stop + "\n\n" + basis[language] + " · " + sep.join(assumptions) + stop
    if ignored:
        text += "\n\n" + copy[8] + " " + sep.join(ignored) + stop
    return card, text, ignored
