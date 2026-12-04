"""沙箱 `inputs` 入参归一 —— 救意图无歧义的形状，救不了的一律原样放行。

依据：`docs/sprints/sandbox-input-contract-2026-09-04/tech-design.md` §4.3。
116 三十天实测（preview 里看得见 inputs 的 284 次调用）：
对象+简单整数 id 66 次、值是裸规范串 62 次 —— 前者必然 404（沙箱入口没有
`add_chart` 那层解析），后者直接硬失败 `must be object, got str`。
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from bowhead_core.sandbox_inputs_normalize import (
    READ_AS_KEY,
    describe_unavailable_input,
    normalize_sandbox_inputs,
    normalize_sandbox_tool_args,
    salvage_flattened_skill_invoke_args,
    salvage_misnested_sandbox_args,
    unavailable_input_reason,
    usable_data_files,
)

REAL = "art_ebc3a9edc075"


class _Allowlist:
    """最小 ν1.5 allowlist 替身：只认 simple-id 17 → data / 12 → chart。"""

    def __init__(self, mapping=None, kinds=None):
        self._m = mapping or {"17": REAL}
        self._k = kinds or {17: "data"}

    def kind_of(self, simple_id: int):
        return self._k.get(simple_id)

    def resolve(self, aid: str):
        return self._m.get(str(aid))


def _ctx(allowlist=None, **kw):
    return SimpleNamespace(_ν15_allowlist=allowlist, turn_id="t_x", **kw)


# ── L2a: simple integer IDs ──────────────────────────────────────────────────
def test_simple_int_artifact_id_is_resolved() -> None:
    """`{"artifact_id": "17"}` —— 116 实测 66 次。不解析必然 404。"""
    out, shapes = normalize_sandbox_inputs({"rows": {"artifact_id": "17"}}, _ctx(_Allowlist()))
    assert out["rows"]["artifact_id"] == REAL
    assert shapes == ["simple_int_artifact_id"]


def test_canonical_artifact_id_is_untouched() -> None:
    """★ 负对照：已经写对的一个字节都不许动（否则"宽容"会变成"篡改"）。"""
    src = {"rows": {"artifact_id": REAL, "filename": "x.csv"}}
    out, shapes = normalize_sandbox_inputs(src, _ctx(_Allowlist()))
    assert out is src and shapes == []


def test_chart_kind_is_not_resolved_here() -> None:
    """`kind != "data"` 不放行 —— 「画布第 12 张图」是 sec_*，不是文件。

    （chart → 其背后 data artifact 的那一跳是 L2d，另一批做。）
    """
    al = _Allowlist(mapping={"12": "sec_abc"}, kinds={12: "chart"})
    out, shapes = normalize_sandbox_inputs({"rows": {"artifact_id": "12"}}, _ctx(al))
    assert out["rows"]["artifact_id"] == "12"
    assert shapes == []


def test_no_allowlist_leaves_everything_alone() -> None:
    """拿不到 allowlist（Lead 直调 / 老 harness）→ 原样放行，不猜。"""
    out, shapes = normalize_sandbox_inputs({"rows": {"artifact_id": "17"}}, _ctx(None))
    assert out["rows"]["artifact_id"] == "17"
    assert shapes == []


# ── L2a: bare string values ──────────────────────────────────────────────────
def test_bare_canonical_string_becomes_an_object() -> None:
    """`{"d": "art_xxx"}` —— 116 实测 62 次，原先硬失败 `must be object, got str`。"""
    out, shapes = normalize_sandbox_inputs({"d": REAL}, _ctx(_Allowlist()))
    assert out["d"] == {"artifact_id": REAL}
    assert shapes == ["bare_ref"]


def test_bare_simple_int_string_is_both_wrapped_and_resolved() -> None:
    out, shapes = normalize_sandbox_inputs({"d": "17"}, _ctx(_Allowlist()))
    assert out["d"] == {"artifact_id": REAL}
    assert shapes == ["bare_simple_int"]


@pytest.mark.parametrize("bad", [None, [], 3.5, True, ""])
def test_shapes_we_cannot_read_are_passed_through(bad) -> None:
    """★ 救不了的**原样放行**，让下游响亮报错。

    瞎猜会让模型拿到一份别人的数据 —— 比失败更糟。
    """
    src = {"d": bad}
    out, shapes = normalize_sandbox_inputs(src, _ctx(_Allowlist()))
    assert out == src and shapes == []


# ── art_N, bare hex and refusal reasons (sandbox-file-refs-2026-12-04) ──────────
def test_prefixed_list_number_is_read_as_the_list_entry_and_marked() -> None:
    """`art_17`: the list shows id="17" while Tool results say art_...; 62 of 62 such values failed on 116."""
    out, shapes = normalize_sandbox_inputs({"rows": {"artifact_id": "art_17"}}, _ctx(_Allowlist()))
    assert out["rows"] == {"artifact_id": REAL, READ_AS_KEY: "art_17"}
    assert shapes == ["prefixed_simple_int"]
    bare, bare_shapes = normalize_sandbox_inputs({"rows": "art_17"}, _ctx(_Allowlist()))
    assert bare["rows"] == {"artifact_id": REAL, READ_AS_KEY: "art_17"} and bare_shapes == ["prefixed_simple_int"]


@pytest.mark.parametrize("value", ["art_12", "art_99", "art_12345"])
def test_prefixed_number_without_a_data_entry_is_kept_as_written(value: str) -> None:
    al = _Allowlist(mapping={"17": REAL, "12": "sec_abc"}, kinds={17: "data", 12: "chart"})
    out, shapes = normalize_sandbox_inputs({"rows": {"artifact_id": value}}, _ctx(al))
    assert out["rows"] == {"artifact_id": value} and shapes == []


def test_bare_twelve_hex_gets_its_prefix() -> None:
    out, shapes = normalize_sandbox_inputs({"rows": {"artifact_id": REAL.removeprefix("art_")}}, _ctx(None))
    assert out["rows"] == {"artifact_id": REAL} and shapes == ["bare_artifact_hex"]


def test_plain_number_reading_is_not_marked() -> None:
    out, _shapes = normalize_sandbox_inputs({"rows": {"artifact_id": "17"}}, _ctx(_Allowlist()))
    assert READ_AS_KEY not in out["rows"]


def test_add_chart_reads_the_same_forms_through_the_shared_resolver() -> None:
    """One rule for both consumers: add_chart's data ref and sandbox inputs accept the same values."""
    from bowhead_core.canvas_tools import _guard_data_ref, resolve_simple_data_ref

    ctx = _ctx(_Allowlist())
    assert resolve_simple_data_ref("art_17", ctx) == (REAL, "data")
    assert _guard_data_ref("art_17", ctx) == REAL
    assert _guard_data_ref(REAL.removeprefix("art_"), ctx) == REAL


@pytest.mark.parametrize(
    ("value", "reason"),
    [
        ("kbf_0123456789ab", "knowledge_base_file"),
        ("art_5bd45dfd3d40", "not_found_or_not_readable"),
        ("99", "number_not_in_list"),
        ("art_99", "number_not_in_list"),
        ("12", "number_is_chart"),
        ("art_12", "number_is_chart"),
        ("sales.csv", "not_a_file_reference"),
    ],
)
def test_unavailable_input_reason_names_the_form(value: str, reason: str) -> None:
    al = _Allowlist(mapping={"17": REAL, "12": "sec_abc"}, kinds={17: "data", 12: "chart"})
    assert unavailable_input_reason(value, _ctx(al)) == reason


def test_refusal_sentences_name_input_value_and_reason() -> None:
    assert describe_unavailable_input("rows", "art_12", "number_is_chart") == "inputs.rows: entry 12 of this run's list is a chart, not a data file"
    assert describe_unavailable_input("rows", "art_99", "number_not_in_list") == "inputs.rows: 'art_99' is not an entry of this run's data list"
    assert "knowledge-base file id" in describe_unavailable_input("kb", "kbf_x", "knowledge_base_file")
    # A missing file and a file the caller may not read read the same.
    assert describe_unavailable_input("rows", REAL, "not_found_or_not_readable") == f"inputs.rows: no file with id '{REAL}' is available to this run"


def test_usable_data_files_lists_both_forms_or_says_where_ids_come_from() -> None:
    class _Choices(_Allowlist):
        def choices_of_kind(self, kind: str):
            return [(17, REAL, "各省营业额")] if kind == "data" else []

    assert usable_data_files(_ctx(_Choices())) == f"Data files of this run: 17 or {REAL} (各省营业额)."
    empty = usable_data_files(_ctx(None))
    assert "no entries yet" in empty and "_ref_artifact_id" in empty


# ── L2b: nested-shape salvage ────────────────────────────────────────────────
def test_nested_input_is_salvaged_not_silently_dropped() -> None:
    """扁平入口收到 skill_invoke 的嵌套形状 —— 原先**静默丢弃**、INPUTS 为空。

    真机形态：提示（2026-09 前）教的是 `skill_invoke 的 input 里`，而拿到的工具是
    扁平 `python_exec`，模型照做就把 code/inputs 塞进顶层 `input`。
    """
    args = {"input": {"code": "print(1)", "inputs": {"rows": {"artifact_id": REAL}}}}
    out, shape = salvage_misnested_sandbox_args(args)
    assert out["code"] == "print(1)"
    assert out["inputs"] == {"rows": {"artifact_id": REAL}}
    assert "input" not in out
    assert shape and shape.startswith("nested_input_")


def test_correct_flat_call_is_byte_identical() -> None:
    """★ 负对照：写对的调用不许被抢救逻辑碰到。"""
    args = {"code": "print(1)", "inputs": {"rows": {"artifact_id": REAL}}}
    out, shape = salvage_misnested_sandbox_args(args)
    assert out is args and shape is None


def test_top_level_wins_over_nested_when_both_present() -> None:
    """顶层已有的键不被覆盖 —— 抢救只补缺，不改写模型明确写在顶层的东西。"""
    args = {"code": "top", "input": {"code": "nested", "inputs": {"a": {"artifact_id": REAL}}}}
    out, _ = salvage_misnested_sandbox_args(args)
    assert out["code"] == "top"
    assert out["inputs"] == {"a": {"artifact_id": REAL}}


def test_salvage_hoists_intent_too() -> None:
    """`intent` 是公开输入字段 ⇒ 也在抢救白名单里。

    白名单漏一个字段，模型嵌错时那个字段就在归一后的 args 里消失——这仓踩过好几次。
    （来源标签本身不依赖这条：它读的是**未归一**的原始 args，两种 holder 都认。）
    """
    args = {"input": {"code": "print(1)", "intent": "各省排名与 z 值", "inputs": {"rows": {"artifact_id": REAL}}}}
    out, shape = salvage_misnested_sandbox_args(args)
    assert out["intent"] == "各省排名与 z 值"
    assert shape and "intent" in shape


def test_unrelated_input_key_is_left_alone() -> None:
    """`input` 里没有 code/inputs ⇒ 不是错嵌的沙箱调用，别动。"""
    args = {"code": "x", "input": {"something_else": 1}}
    out, shape = salvage_misnested_sandbox_args(args)
    assert out is args and shape is None


def test_intent_coverage_is_counted_for_both_entries(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """`intent` 是 schema-required 但运行时 fail-open ⇒「模型到底填不填」只能靠计数看见。

    看不见就等于没上线：缺填率是决定「要不要升级成硬拒」的唯一依据。
    """
    seen: list[tuple[str, dict[str, str]]] = []

    from bowhead_core import metrics as _m

    monkeypatch.setattr(_m, "inc", lambda name, labels=None, **_kw: seen.append((name, labels or {})))

    ctx = _ctx(_Allowlist())
    normalize_sandbox_tool_args("python_exec", {"code": "c", "intent": "算了个东西"}, ctx)
    normalize_sandbox_tool_args("python_exec", {"code": "c"}, ctx)
    normalize_sandbox_tool_args(
        "skill_invoke",
        {"name": "python_sandbox", "input": {"code": "c", "intent": "算了个东西"}},
        ctx,
    )
    normalize_sandbox_tool_args("skill_invoke", {"name": "python_sandbox", "input": {"code": "c"}}, ctx)

    counted = [labels for name, labels in seen if name == "bowhead_sandbox_intent_declared_total"]
    assert [(c["tool"], c["filled"]) for c in counted] == [
        ("python_exec", "1"),
        ("python_exec", "0"),
        ("skill_invoke", "1"),
        ("skill_invoke", "0"),
    ], counted


def test_intent_counted_after_salvage_not_before(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """填了但嵌错了 ⇒ 不能记成「没填」，否则缺填率读数会把形状问题算成模型不配合。"""
    seen: list[dict[str, str]] = []

    from bowhead_core import metrics as _m

    monkeypatch.setattr(
        _m,
        "inc",
        lambda name, labels=None, **_kw: seen.append(labels or {}) if name == "bowhead_sandbox_intent_declared_total" else None,
    )
    normalize_sandbox_tool_args(
        "python_exec",
        {"input": {"code": "c", "intent": "算了个东西", "inputs": {}}},
        _ctx(_Allowlist()),
    )
    assert [c["filled"] for c in seen] == ["1"], seen


# ── Entry dispatch ──────────────────────────────────────────────────────────
def test_flat_entry_end_to_end() -> None:
    args = {"code": "c", "inputs": {"rows": "17"}}
    out = normalize_sandbox_tool_args("python_exec", args, _ctx(_Allowlist()))
    assert out["inputs"]["rows"] == {"artifact_id": REAL}


def test_skill_invoke_entry_normalizes_the_nested_inputs() -> None:
    args = {"name": "python_sandbox", "script": "runner.py", "input": {"code": "c", "inputs": {"rows": "17"}}}
    out = normalize_sandbox_tool_args("skill_invoke", args, _ctx(_Allowlist()))
    assert out["input"]["inputs"]["rows"] == {"artifact_id": REAL}
    assert out["input"]["code"] == "c"


def test_skill_invoke_fields_beside_input_move_inside_it() -> None:
    """116 the regression case: `inputs` written beside `input` (the flat entry's habit) was dropped,
    the runner said no inputs were declared, and the helper repeated the call until it was refused."""
    args = {"name": "python_sandbox", "script": "runner.py", "input": {"code": "c"}, "inputs": {"rows": "17"}, "purpose": "analysis"}
    out = normalize_sandbox_tool_args("skill_invoke", args, _ctx(_Allowlist()))
    assert out["input"] == {"code": "c", "inputs": {"rows": {"artifact_id": REAL}}, "purpose": "analysis"}
    assert "inputs" not in out and "purpose" not in out
    assert args["inputs"] == {"rows": "17"}  # The recorded call is not mutated.


def test_skill_invoke_without_input_takes_its_fields_from_the_top_level() -> None:
    args = {"name": "python_sandbox", "script": "runner.py", "code": "c", "inputs": {"rows": {"artifact_id": REAL}}}
    out, shape, conflicts = salvage_flattened_skill_invoke_args(args)
    assert out["input"] == {"code": "c", "inputs": {"rows": {"artifact_id": REAL}}}
    assert shape == "flattened_input_code+inputs" and conflicts == ()


def test_correct_skill_invoke_call_is_untouched() -> None:
    args = {"name": "python_sandbox", "script": "runner.py", "input": {"code": "c", "inputs": {"rows": {"artifact_id": REAL}}}}
    out, shape, conflicts = salvage_flattened_skill_invoke_args(args)
    assert out is args and shape is None and conflicts == ()


def test_skill_invoke_field_given_twice_with_different_values_is_named() -> None:
    from bowhead_core.sandbox_inputs_normalize import skill_invoke_field_conflicts

    same = {"name": "python_sandbox", "input": {"code": "c", "inputs": {"a": {"artifact_id": REAL}}}, "inputs": {"a": {"artifact_id": REAL}}}
    out, _, conflicts = salvage_flattened_skill_invoke_args(same)
    assert conflicts == () and "inputs" not in out and out["input"]["inputs"] == {"a": {"artifact_id": REAL}}
    differ = {**same, "inputs": {"b": {"artifact_id": REAL}}}
    message = skill_invoke_field_conflicts("skill_invoke", differ)
    assert message is not None and "`inputs`" in message and "inside `input`" in message
    assert skill_invoke_field_conflicts("python_exec", differ) is None


@pytest.mark.asyncio
async def test_wrapper_refuses_a_conflicting_skill_invoke_call_before_running() -> None:
    from bowhead_core.skill_bridge import _wrap_sandbox_inputs_normalization

    called: list = []

    async def _handler(args, ctx):
        called.append(args)
        return {"ok": True}

    wrapped = _wrap_sandbox_inputs_normalization("skill_invoke", _handler)
    out = await wrapped({"name": "python_sandbox", "input": {"code": "c", "inputs": {"a": "17"}}, "inputs": {"b": "17"}}, _ctx(_Allowlist()))
    assert "error" in out and called == []
    out = await wrapped({"name": "python_sandbox", "input": {"code": "c"}, "inputs": {"a": "17"}}, _ctx(_Allowlist()))
    assert out == {"ok": True} and called[0]["input"]["inputs"] == {"a": {"artifact_id": REAL}}


def test_model_tool_calls_are_settled_before_they_are_recorded() -> None:
    """The agent loop settles the call itself, so the recorded arguments, the retained material hash
    and the runner input are one shape."""
    from bowhead_core.sandbox_inputs_normalize import settle_skill_invoke_calls
    from bowhead_core.subagent import ToolCall

    flattened = ToolCall(
        id="c1", name="skill_invoke", arguments={"name": "python_sandbox", "input": {"code": "c"}, "inputs": {"rows": {"artifact_id": REAL}}}
    )
    conflicting = ToolCall(
        id="c2", name="skill_invoke", arguments={"name": "python_sandbox", "input": {"code": "c", "inputs": {}}, "inputs": {"rows": {}}}
    )
    other = ToolCall(id="c3", name="python_exec", arguments={"code": "c", "inputs": {"rows": {"artifact_id": REAL}}})
    settle_skill_invoke_calls([flattened, conflicting, other])
    assert flattened.arguments == {"name": "python_sandbox", "input": {"code": "c", "inputs": {"rows": {"artifact_id": REAL}}}}
    assert conflicting.arguments["inputs"] == {"rows": {}}  # Left for the wrapper to refuse by name.
    assert other.arguments == {"code": "c", "inputs": {"rows": {"artifact_id": REAL}}}


def test_skill_invoke_name_and_script_inside_input_move_beside_it() -> None:
    """116 the regression case: four of eight calls wrote `name` and `script` inside `input`, and each was
    refused as missing a name although the Skill and the code were both there."""
    args = {"input": {"code": "c", "inputs": {"rows": "17"}, "name": "python_sandbox", "purpose": "analysis", "script": "runner.py"}}
    out, shape, conflicts = salvage_flattened_skill_invoke_args(args)
    assert out == {"name": "python_sandbox", "script": "runner.py", "input": {"code": "c", "inputs": {"rows": "17"}, "purpose": "analysis"}}
    assert shape == "nested_identity_name+script" and conflicts == ()
    assert args["input"]["name"] == "python_sandbox"  # The model's call is not mutated.
    out = normalize_sandbox_tool_args("skill_invoke", args, _ctx(_Allowlist()))
    assert out["name"] == "python_sandbox" and out["input"]["inputs"]["rows"] == {"artifact_id": REAL}


def test_skill_invoke_with_both_misplacements_settles_both_ways() -> None:
    args = {"input": {"name": " python_sandbox "}, "code": "c", "script": "runner.py"}
    out, shape, conflicts = salvage_flattened_skill_invoke_args(args)
    assert out == {"name": "python_sandbox", "script": "runner.py", "input": {"code": "c"}}
    assert shape == "nested_identity_name,flattened_input_code" and conflicts == ()


def test_nested_skill_identity_never_overrides_or_guesses() -> None:
    """Only a call `skill_invoke` would refuse is rewritten, and only for python_sandbox."""
    named = {"name": "python_sandbox", "script": "runner.py", "input": {"code": "c", "name": "python_sandbox"}}
    out, shape, _ = salvage_flattened_skill_invoke_args(named)
    assert out is named and shape is None
    uploaded = {"input": {"name": "Q3 deck", "inputs": {"rows": "17"}}}
    out, shape, _ = salvage_flattened_skill_invoke_args(uploaded)
    assert out is uploaded and shape is None
    other_script = {"script": "runner.py", "input": {"code": "c", "name": "python_sandbox", "script": "main.py"}}
    out, shape, _ = salvage_flattened_skill_invoke_args(other_script)
    assert out == {"name": "python_sandbox", "script": "runner.py", "input": {"code": "c", "script": "main.py"}}
    assert shape == "nested_identity_name"
    same_script = {"script": "runner.py", "input": {"code": "c", "name": "python_sandbox", "script": "runner.py"}}
    out, _, _ = salvage_flattened_skill_invoke_args(same_script)
    assert out["input"] == {"code": "c"}


def test_agent_loop_settles_a_call_with_its_name_inside_input() -> None:
    from bowhead_core.sandbox_inputs_normalize import settle_skill_invoke_calls
    from bowhead_core.subagent import ToolCall

    call = ToolCall(id="c1", name="skill_invoke", arguments={"input": {"code": "c", "name": "python_sandbox", "script": "runner.py"}})
    settle_skill_invoke_calls([call])
    assert call.arguments == {"name": "python_sandbox", "script": "runner.py", "input": {"code": "c"}}


@pytest.mark.asyncio
async def test_wrapper_runs_a_call_with_its_name_inside_input() -> None:
    from bowhead_core.skill_bridge import _wrap_sandbox_inputs_normalization

    called: list = []

    async def _handler(args, ctx):
        called.append(args)
        return {"ok": True}

    wrapped = _wrap_sandbox_inputs_normalization("skill_invoke", _handler)
    out = await wrapped({"input": {"code": "c", "inputs": {"a": "17"}, "name": "python_sandbox"}}, _ctx(_Allowlist()))
    assert out == {"ok": True}
    assert called[0] == {"name": "python_sandbox", "input": {"code": "c", "inputs": {"a": {"artifact_id": REAL}}}}


def test_skill_invoke_for_another_skill_is_untouched() -> None:
    """★ 只管沙箱那个 skill —— 别的 skill 的 input 形状与我们无关。"""
    args = {"name": "canvas-pptx", "input": {"inputs": {"rows": "17"}}}
    out = normalize_sandbox_tool_args("skill_invoke", args, _ctx(_Allowlist()))
    assert out is args


def test_non_sandbox_tool_is_untouched() -> None:
    args = {"data_artifact_id": "17"}
    assert normalize_sandbox_tool_args("add_chart", args, _ctx(_Allowlist())) is args


# ── Wiring: pure-function correctness does not prove handler invocation ──────
#
# This sprint already hit two traps (`_month_coverage_note` unwired with 47 checks still green;
# `_hint_missing_file` effective only for FileNotFoundError). Get handler from **the actual wrapper**
# and assert normalization occurs before entering the sandbox.


def _wrapper_chain(handler, depth: int = 8) -> str:
    """Qualified names of a registered handler and the functions its closures wrap.

    Other wrappers (presentation facts, material records) sit outside the normalization wrapper,
    so the outermost qualname alone cannot prove the wiring.
    """
    names, frontier = [], [handler]
    for _ in range(depth):
        nested = []
        for fn in frontier:
            names.append(getattr(fn, "__qualname__", ""))
            for cell in getattr(fn, "__closure__", None) or ():
                value = cell.cell_contents
                if callable(value) and hasattr(value, "__qualname__"):
                    nested.append(value)
            wrapped = getattr(fn, "__wrapped__", None)
            if wrapped is not None:
                nested.append(wrapped)
        frontier = nested
    return " ".join(names)


@pytest.mark.asyncio
async def test_normalization_is_wired_into_the_registered_flat_tool() -> None:
    """★ 从**真注册路径**取 handler，断言归一发生在进入沙箱之前。

    ⚠ 第一版这条是自己 new 一个包装器再调 —— 删掉 skill_bridge 的接线**照样绿**
    （只有源码扫描那条红）。那就是「只测 helper 没测调用点」，本 sprint 已经栽过。
    现在走 `register_skill_tools`：删接线 → 本条必红。
    """
    from bowhead_core.skill_bridge import build_default_skill_stack, register_skill_tools
    from bowhead_core.tool_registry import build_default_registry

    reg = build_default_registry()
    cat, rt = build_default_skill_stack()
    register_skill_tools(reg, cat, rt)

    spec = reg.get("python_exec")
    assert spec is not None, "扁平沙箱入口没注册（FEATURE_PYTHON_SANDBOX_FLAT_TOOL 关了？）"

    seen: dict = {}

    async def _spy(args, ctx):  # Replace actual sandbox execution; inspect pre-handler shape only
        seen.update(args)
        return {"ok": True}

    # Use closure `__qualname__`, **not** object inequality with the bare handler:
    # `build_skill_tools` creates new closures each call, making identity unequal and passing whether wrapped or not.
    # The first version did exactly that; mutation testing **did not fail** (only the source-scan test failed).
    assert "_wrap_sandbox_inputs_normalization" in _wrapper_chain(spec.handler), (
        f"扁平沙箱入口的 handler 没被包装 —— 归一没接上（chain={_wrapper_chain(spec.handler)}）"
    )

    # Also prove the wrapper actually normalizes (behavior).
    from bowhead_core.skill_bridge import _wrap_sandbox_inputs_normalization

    await _wrap_sandbox_inputs_normalization("python_exec", _spy)(
        {"code": "c", "inputs": {"rows": {"artifact_id": "17"}}},
        _ctx(_Allowlist()),
    )
    assert seen["inputs"]["rows"]["artifact_id"] == REAL

    # skill_invoke must also be wrapped (not just one entry).
    si = reg.get("skill_invoke")
    assert si is not None
    assert "_wrap_sandbox_inputs_normalization" in _wrapper_chain(si.handler), "skill_invoke 入口没被包装"


@pytest.mark.asyncio
async def test_wrapper_never_breaks_a_call_when_normalization_raises() -> None:
    """归一是尽力而为 —— 它自己炸了也不许把正常调用打挂。"""
    from bowhead_core.skill_bridge import _wrap_sandbox_inputs_normalization

    class _Exploding:
        def kind_of(self, _):
            raise RuntimeError("boom")

        def resolve(self, _):
            raise RuntimeError("boom")

    called: dict = {}

    async def _fake_handler(args, ctx):
        called["args"] = args
        return {"ok": True}

    wrapped = _wrap_sandbox_inputs_normalization("python_exec", _fake_handler)
    out = await wrapped({"code": "c", "inputs": {"rows": {"artifact_id": "17"}}}, _ctx(_Exploding()))
    assert out == {"ok": True}
    assert called["args"]["inputs"]["rows"]["artifact_id"] == "17"  # Pass through unchanged


def test_registered_sandbox_tools_are_wrapped() -> None:
    """守卫：两个沙箱入口都必须被包上，别只包一个。"""
    import inspect

    from bowhead_core.skill_bridge import register_skill_tools

    src = inspect.getsource(register_skill_tools)
    assert "_wrap_sandbox_inputs_normalization" in src
    assert "FLAT_SANDBOX_TOOL" in src and "SKILL_INVOKE_TOOL" in src
