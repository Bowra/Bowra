"""Normalize sandbox input references at the Core allowlist boundary.

The Skill layer cannot import Core. Accept unambiguous Artifact dictionaries,
bare Artifact IDs, integer aliases, and nested input wrappers here, resolving
through the existing allowlist resolver rather than introducing another ID
parser. Leave unresolved inputs to fail downstream; never guess an Artifact.
"""

from __future__ import annotations

import logging
import re
from typing import Any

from bowhead_core.agents._lead_context import run_ref_allowlist
from bowhead_core.canvas_tools import resolve_simple_data_ref

logger = logging.getLogger(__name__)

#: Two sandbox entries: flat `inputs` is top-level; `skill_invoke` nests it inside `input`.
FLAT_SANDBOX_TOOL = "python_exec"
SKILL_INVOKE_TOOL = "skill_invoke"
SANDBOX_SKILL_NAME = "python_sandbox"

#: Key the normalizer adds to an input spec read from `art_N`; the sandbox Tool removes it and reports the reading.
READ_AS_KEY = "_read_as"

_REAL_ARTIFACT_ID_RE = re.compile(r"^art_[0-9a-f]{12}$")
_LIST_NUMBER_RE = re.compile(r"^(?:art_)?(\d{1,4})$")


def _metric(shape: str) -> None:
    """每救一次记一笔 —— 有计数才判得了「该收紧还是该继续宽容」。"""
    try:
        from bowhead_core import metrics as _m

        _m.inc(
            "bowhead_sandbox_inputs_coerced_total",
            labels={"shape": shape},
            help="沙箱 inputs 被就地纠正的次数（按原始形状分）。",
        )
    except Exception:  # noqa: S110
        logger.debug("sandbox_inputs.metric_unavailable shape=%s", shape)


def _reading(raw: str, ctx: Any, *, simple_shape: str) -> tuple[str, str | None]:
    """Resolve one reference value. Returns `(value, shape)`; shape is None when the value is kept as written."""
    resolved, _kind = resolve_simple_data_ref(raw, ctx)
    if resolved == raw:
        return raw, None
    if raw.startswith("art_"):
        return resolved, "prefixed_simple_int"
    if resolved == f"art_{raw}":
        return resolved, "bare_artifact_hex"
    return resolved, simple_shape


def _coerce_one(name: str, spec: Any, ctx: Any) -> tuple[Any, str | None]:
    """把单个 `inputs[name]` 归一。返 `(spec, 救援形状 | None)`。

    An `art_N` value read as list entry N keeps what the model wrote under `READ_AS_KEY`, so the sandbox
    Tool can say which file it read.
    """
    # ① Bare string/integer value → treat as a reference.
    if isinstance(spec, (str, int)) and not isinstance(spec, bool):
        raw = str(spec).strip()
        if not raw:
            return spec, None
        resolved, shape = _reading(raw, ctx, simple_shape="bare_simple_int")
        out_spec: dict[str, Any] = {"artifact_id": resolved}
        if shape == "prefixed_simple_int":
            out_spec[READ_AS_KEY] = raw
        return out_spec, (shape or "bare_ref")

    if not isinstance(spec, dict):
        return spec, None

    # ② Simple-integer artifact_id → resolve through allowlist.
    aid = spec.get("artifact_id")
    if isinstance(aid, (str, int)) and not isinstance(aid, bool):
        raw = str(aid).strip()
        resolved, shape = _reading(raw, ctx, simple_shape="simple_int_artifact_id")
        if shape:
            out = dict(spec)
            out["artifact_id"] = resolved
            if shape == "prefixed_simple_int":
                out[READ_AS_KEY] = raw
            return out, shape
        if raw != aid:  # Only leading/trailing whitespace or nonstring value
            out = dict(spec)
            out["artifact_id"] = raw
            return out, "artifact_id_normalized"
    return spec, None


def normalize_sandbox_inputs(inputs: Any, ctx: Any) -> tuple[Any, list[str]]:
    """归一整个 `inputs` 映射。返 `(inputs, 救援形状列表)`；非 dict 原样放行。"""
    if not isinstance(inputs, dict) or not inputs:
        return inputs, []
    out: dict[str, Any] = {}
    shapes: list[str] = []
    for name, spec in inputs.items():
        new_spec, shape = _coerce_one(str(name), spec, ctx)
        out[str(name)] = new_spec
        if shape:
            shapes.append(shape)
    return (out, shapes) if shapes else (inputs, [])


def unavailable_input_reason(value: str, ctx: Any) -> str:
    """Why an input value names no file this run can fetch, for a refusal before the run.

    A missing file and a file the caller may not read share one reason: the files API answers both
    with the same 404 so that a refusal never reveals whether an id exists.
    """
    if value.startswith("kbf_"):
        return "knowledge_base_file"
    if _REAL_ARTIFACT_ID_RE.match(value):
        return "not_found_or_not_readable"
    if _LIST_NUMBER_RE.match(value):
        _resolved, kind = resolve_simple_data_ref(value, ctx)
        return f"number_is_{kind}" if kind else "number_not_in_list"
    return "not_a_file_reference"


def describe_unavailable_input(key: str, value: str, reason: str, *, cleaned: str | None = None) -> str:
    """One sentence naming an unusable input, its value and the reason.

    ``cleaned`` is ``process_files.cleaned_sentence`` for a process file cleanup removed (reason
    ``cleaned_process_file``), which only the file's owner is told.
    """
    if reason == "cleaned_process_file" and cleaned:
        return f"inputs.{key}: {cleaned}"
    number = m.group(1) if (m := _LIST_NUMBER_RE.match(value)) else value
    if reason == "knowledge_base_file":
        return f"inputs.{key}: '{value}' is a knowledge-base file id; inputs take a file's artifact_id"
    if reason == "number_not_in_list":
        return f"inputs.{key}: '{value}' is not an entry of this run's data list"
    if reason.startswith("number_is_"):
        return f"inputs.{key}: entry {number} of this run's list is a {reason.removeprefix('number_is_')}, not a data file"
    if reason == "not_a_file_reference":
        return f"inputs.{key}: '{value}' is not a file reference"
    return f"inputs.{key}: no file with id '{value}' is available to this run"


def usable_data_files(ctx: Any) -> str:
    """The data files this run's list offers, each in both forms, for a refusal that names a bad input."""
    allowlist = run_ref_allowlist(ctx)
    try:
        choices = allowlist.choices_of_kind("data") if allowlist is not None else []
    except Exception:  # noqa: BLE001 — the refusal stands without the list
        choices = []
    if not choices:
        return (
            "This run's data list has no entries yet. A file returned in this round is named by its artifact_id "
            "(bi_query `_ref_artifact_id`, sandbox `output_artifacts[].artifact_id`)."
        )
    rendered = "; ".join(f"{sid} or {real_id}" + (f" ({label})" if label else "") for sid, real_id, label in choices)
    return f"Data files of this run: {rendered}."


def salvage_misnested_sandbox_args(args: dict[str, Any]) -> tuple[dict[str, Any], str | None]:
    """Recover nested sandbox arguments only when flat code or inputs are missing.

    Preserve already-correct calls while supporting the nested Skill invocation shape.
    """
    inner = args.get("input")
    if not isinstance(inner, dict):
        return args, None
    if not any(k in inner for k in ("code", "inputs")):
        return args, None
    out = dict(args)
    rescued: list[str] = []
    # ⚠ This is a **field allowlist**: add every new public input field, or a model's misplaced nesting under `input`
    # silently discards that field from normalized args.
    # `intent` **does not currently take effect through this**: normalization is a handler wrapper running **after**
    # `ToolInvocation` recording and modifying a copy, so source labels read original (still misnested) args;
    # `sources_resolver._sandbox_stated_intent` supports both holders itself. Include here for SSOT
    # parity: future consumers reading normalized args' `intent` will not hit a missing-allowlist-field trap.
    for key in ("code", "inputs", "timeout_sec", "purpose", "deliverable_outputs", "work_outputs", "intent"):
        if key in inner and key not in out:
            out[key] = inner[key]
            rescued.append(key)
    if not rescued:
        return args, None
    out.pop("input", None)
    return out, "nested_input_" + "+".join(sorted(rescued))


#: Runner fields that `skill_invoke` nests under `input`. A model used to the flat entry sometimes writes them
#: beside `input` instead; `skill_invoke` reads only `input`, so those values used to vanish (116
#: the regression case: `inputs` beside `input`, then "no inputs declared" five times in a row).
SKILL_INVOKE_INPUT_FIELDS = ("code", "inputs", "timeout_sec", "purpose", "deliverable_outputs", "work_outputs", "revises", "new_files", "intent")


#: Fields that `skill_invoke` reads beside `input`. A model sometimes writes them inside it instead (116
#: the regression case: `name` and `script` inside `input` on four of eight calls, each refused as missing a name).
SKILL_INVOKE_IDENTITY_FIELDS = ("name", "script")


def _blank(value: Any) -> bool:
    """The way `skill_invoke` reads `name` and `script`: missing, None and whitespace are all empty."""
    return not str(value or "").strip()


def _lift_nested_sandbox_identity(args: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    """Move `name`/`script` written inside `input` beside it, for python_sandbox only.

    Acts only when the call has no top-level name, which `skill_invoke` always refuses, and `input.name`
    is exactly python_sandbox: an uploaded Skill may take an input called `name`, so no other value is
    read as the Skill. A field already set beside `input` is kept; an equal copy inside is dropped and a
    different one stays where it is, which the runner ignores as it does for any correctly named call.
    """
    inner = args.get("input")
    if not isinstance(inner, dict) or not _blank(args.get("name")):
        return args, []
    inner_name = inner.get("name")
    if not isinstance(inner_name, str) or inner_name.strip() != SANDBOX_SKILL_NAME:
        return args, []
    out = dict(args)
    rest = dict(inner)
    lifted: list[str] = []
    for key in SKILL_INVOKE_IDENTITY_FIELDS:
        if key not in rest:
            continue
        if _blank(out.get(key)):
            value = rest.pop(key)
            out[key] = value.strip() if isinstance(value, str) else value
            lifted.append(key)
        elif str(rest[key]).strip() == str(out[key]).strip():
            rest.pop(key)
    out["input"] = rest
    return out, lifted


def _move_runner_fields_inside(args: dict[str, Any]) -> tuple[dict[str, Any], list[str], tuple[str, ...]]:
    """Move python_sandbox runner fields given beside `input` into it: ``(args, moved, conflicts)``."""
    if args.get("name") != SANDBOX_SKILL_NAME:
        return args, [], ()
    inner = args.get("input")
    if inner is None:
        inner = {}
    if not isinstance(inner, dict):
        return args, [], ()
    misplaced = [key for key in SKILL_INVOKE_INPUT_FIELDS if key in args]
    if not misplaced:
        return args, [], ()
    conflicts = tuple(key for key in misplaced if key in inner and inner[key] != args[key])
    settled = [key for key in misplaced if key not in conflicts]
    if not settled:
        return args, [], conflicts
    moved = [key for key in settled if key not in inner]
    out = {key: value for key, value in args.items() if key not in settled}
    out["input"] = {**inner, **{key: args[key] for key in moved}}
    return out, moved, conflicts


def salvage_flattened_skill_invoke_args(args: dict[str, Any]) -> tuple[dict[str, Any], str | None, tuple[str, ...]]:
    """Put each field of a python_sandbox `skill_invoke` call on its side of `input`.

    `name`/`script` written inside `input` move beside it; runner fields written beside `input` move
    into it. Returns ``(args, shape, conflicts)``. A runner field given in both places with different
    values is a conflict: it is left in place and reported, never guessed. Equal duplicates collapse.
    """
    args, lifted = _lift_nested_sandbox_identity(args)
    args, moved, conflicts = _move_runner_fields_inside(args)
    shapes = []
    if lifted:
        shapes.append("nested_identity_" + "+".join(lifted))
    if moved:
        shapes.append("flattened_input_" + "+".join(sorted(moved)))
    return args, (",".join(shapes) or None), conflicts


def settle_skill_invoke_calls(tool_calls: Any) -> None:
    """Put misplaced python_sandbox fields on their side of `input` on the model's tool calls, in place.

    Runs where tool names are canonicalized, before the call is recorded, shown in history or
    executed, so the recorded arguments, the retained question-card material and the runner all
    see the same call. A conflicting field stays where it is; the sandbox wrapper refuses it by name.
    """
    for call in tool_calls or ():
        if getattr(call, "name", None) != SKILL_INVOKE_TOOL or not isinstance(getattr(call, "arguments", None), dict):
            continue
        settled, shape, _conflicts = salvage_flattened_skill_invoke_args(call.arguments)
        if settled is not call.arguments:
            call.arguments = settled
        if shape:
            _metric(shape)
            logger.info("sandbox_inputs.salvaged tool=%s shape=%s", SKILL_INVOKE_TOOL, shape)


def skill_invoke_field_conflicts(tool_name: str, args: Any) -> str | None:
    """A model-facing error when a skill_invoke call gives one runner field two different values."""
    if tool_name != SKILL_INVOKE_TOOL or not isinstance(args, dict):
        return None
    _, _, conflicts = salvage_flattened_skill_invoke_args(args)
    if not conflicts:
        return None
    names = ", ".join(f"`{key}`" for key in conflicts)
    return (
        f"skill_invoke python_sandbox: {names} is given both beside `input` and inside it, with different values. "
        "Send it once, inside `input` next to `code`."
    )


def _count_intent_coverage(tool_name: str, args: dict[str, Any]) -> None:
    """`intent` 填了没 —— 逐次调用记一笔。

    schema 里 `intent` 是 required 但运行时 fail-open（没填就退回从代码里猜），所以
    「模型到底填不填」这件事**只能靠计数看见**，看不见就等于没上线。缺填率高到不能接受
    再考虑升级成硬拒——那要拿这个数去决定，不是拍脑袋。
    """
    holder = args.get("input") if tool_name == SKILL_INVOKE_TOOL else args
    stated = holder.get("intent") if isinstance(holder, dict) else None
    filled = isinstance(stated, str) and bool(stated.strip())
    try:
        from bowhead_core import metrics as _m

        _m.inc(
            "bowhead_sandbox_intent_declared_total",
            labels={"tool": tool_name, "filled": "1" if filled else "0"},
            help="沙箱调用是否带了 `intent`（用户面来源文案的一等来源）。",
        )
    except Exception:  # noqa: S110
        pass
    if not filled:
        logger.info("sandbox_inputs.intent_missing tool=%s", tool_name)


def normalize_sandbox_tool_args(tool_name: str, args: Any, ctx: Any) -> Any:
    """两个沙箱入口的统一入口。非沙箱工具 / 形状不认识 → 原样返回。"""
    if not isinstance(args, dict):
        return args
    if tool_name == FLAT_SANDBOX_TOOL:
        args, shape = salvage_misnested_sandbox_args(args)
        if shape:
            _metric(shape)
            logger.info("sandbox_inputs.salvaged tool=%s shape=%s", tool_name, shape)
        new_inputs, shapes = normalize_sandbox_inputs(args.get("inputs"), ctx)
        if shapes:
            args = dict(args)
            args["inputs"] = new_inputs
            for s in shapes:
                _metric(s)
            logger.info("sandbox_inputs.coerced tool=%s shapes=%s", tool_name, shapes)
        # Record **after** salvage: misnested `intent` under `input` just moved to top-level;
        # recording first would miscount supplied-but-misnested as absent.
        _count_intent_coverage(tool_name, args)
        return args
    if tool_name == SKILL_INVOKE_TOOL:
        # Salvage first: a call with its name inside `input` names python_sandbox only after it.
        args, shape, _conflicts = salvage_flattened_skill_invoke_args(args)
        if shape:
            _metric(shape)
            logger.info("sandbox_inputs.salvaged tool=%s shape=%s", tool_name, shape)
        if args.get("name") != SANDBOX_SKILL_NAME:
            return args
        inner = args.get("input")
        if not isinstance(inner, dict):
            return args
        _count_intent_coverage(tool_name, args)
        new_inputs, shapes = normalize_sandbox_inputs(inner.get("inputs"), ctx)
        if not shapes:
            return args
        args = dict(args)
        args["input"] = {**inner, "inputs": new_inputs}
        for s in shapes:
            _metric(s)
        logger.info("sandbox_inputs.coerced tool=%s shapes=%s", tool_name, shapes)
        return args
    return args
