"""bi-hitl-cleanup P2.1 / B2.1 tests — peer prompt rewrite verification.

After B2 deleted ar2 internal preflight from bi_query, the old peer prompt
教学 block in `subagent.py:299-327` teaching how to react to
`error_kind="needs_clarification"` became dead doc — bi_query never produces
that shape anymore.

This test verifies the rewrite (per tech-design §P2.1):
- Old "bi_query 返 needs_clarification" header is gone
- bi_concept_resolve is the disambiguation entry point
- Peer prompt teaches `needs_user_input` bail kind (B7.1 enum) AND
  `domain_mismatch` (distinct from needs_user_input)
- Silent-drop anti-example preserved (still relevant)

⚠ 批 2（compute-agent-optimize，2026-08-20）逮到的事：这些断言原本 grep 的是
`subagent.py` **源码**，而那份 prompt 副本从 2026-07-03 起就不是 live（manifest 启动
即同名覆盖）——P2.1 的几条教学（`kind_hint=` 的调用范式、"silent-drop fake answer"
反例、"判断原则" 这个小标题）**只存在于死副本里，模型从没读到过**，测试却一直全绿：
典型的「为错误的理由绿」（feedback_gate_credibility）。副本随批 2 退役后，断言对象改成
**装配好的 live prompt**，措辞按 compute.md 的实况重锚——教学意图一条不少，但现在钉的是
模型真读得到的串。
"""

from __future__ import annotations

from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
SUBAGENT_PY = REPO_ROOT / "packages" / "bowhead_core" / "src" / "bowhead_core" / "subagent.py"


def _peer_prompt_source() -> str:
    """批 2（2026-08-20）起 compute 的 prompt 只有一份（`prompts/system/compute.md`），
    `subagent.py` 的手抄副本已退役。本文件断言的是「peer prompt 教了什么」——对象因此改成
    **装配好的 prompt**（live manifest 与 fallback 同源读它），比 grep .py 源码更贴近模型真读到的。
    """
    from bowhead_core.agents.prompts.simple_lookup_locale import render_lookup_template
    from bowhead_core.subagent import _build_compute_system_prompt

    return render_lookup_template(_build_compute_system_prompt())


def _datarc_protocol() -> str:
    """The Datarc rules compute reads: the data-analysis Plugin's protocol module, as rendered for its Tools
    (docs/sprints/datarc-plugin-unification-2026-12-07/)."""
    from bowhead_core.agents.agent_runner_adapter import manifest_to_profile
    from bowhead_core.agents.capability_protocols import render_capability_protocols
    from bowhead_core.agents.registry import AgentRegistry
    from bowhead_core.system_plugins import manifest_tool_names

    manifest = AgentRegistry.bootstrap().get("compute")
    block = render_capability_protocols(manifest_tool_names(manifest), only=manifest_to_profile(manifest).plugin_prompt_modules)
    assert block.startswith("# Data query protocol"), "compute no longer receives the Data query protocol"
    return block


def _protocol_section(heading: str) -> str:
    text = _datarc_protocol()
    start = text.index(f"## {heading}\n")
    end = text.find("\n## ", start + 1)
    return text[start:end] if end > 0 else text[start:]


def test_p21_old_needs_clarification_header_removed() -> None:
    """The old `## bi_query 返 needs_clarification — ar2 中间层...` header is
    gone. (Was `subagent.py:299` pre-B2.1.)"""
    src = _peer_prompt_source()
    assert "## bi_query 返 needs_clarification" not in src, "old needs_clarification teaching header still present — P2.1 incomplete"


def test_p21_no_more_dict_shape_reaction_teaching() -> None:
    """Old block taught reaction to `{"ok": false, "error_kind": "needs_clarification",
    "clarification": {...}}` shape. Since B2 砍 ar2, this shape never occurs.
    Peer prompt should NOT teach how to react to it (dead doc).
    """
    src = _peer_prompt_source()
    # The specific old teaching pattern about the literal dict shape
    assert '`{"ok": false, "error_kind": "needs_clarification", "clarification"' not in src


def test_p21_new_workflow_references_bi_concept_resolve() -> None:
    """Available dictionary resolution verifies ambiguous terms without guessing."""
    assert "Datarc queries follow the Data query protocol in this prompt" in _peer_prompt_source()
    preamble = _datarc_protocol().split("\n## ", 1)[0]
    assert "report the missing evidence instead of guessing fields or inventing a call" in preamble
    instruction = next(line for line in _protocol_section("Before you query").splitlines() if "ambiguous business terms" in line)
    assert "with `bi_concept_resolve`" in instruction
    assert "Send every ambiguous term of the turn in one call" in instruction
    assert "it does not guess" in instruction


def test_p21_teaches_needs_user_input_bail_kind() -> None:
    """两个 bail kind 必须在 **bail envelope 段**里同时教到并且区分开
    （`needs_user_input`＝ws 有数据但写法歧义，`domain_mismatch`＝ws 根本没这个字段）。
    作用域限定到该段——`domain_mismatch` 在别处也出现，全文 grep 会假绿。"""
    src = _peer_prompt_source()
    header = "## bail envelope"
    block_start = src.find(header)
    assert block_start >= 0, "bail envelope 段不见了"
    next_h2 = src.find("\n## ", block_start + len(header))
    block = src[block_start:next_h2] if next_h2 > 0 else src[block_start:]
    assert "needs_user_input" in block, "bail 段缺 needs_user_input（B7.1）"
    assert "domain_mismatch" in block, "bail 段缺 domain_mismatch"
    assert "clarification_payload" in block, "bail 段缺 clarification_payload forward 教学"


def test_p21_teaches_advisory_hint_not_directive() -> None:
    """The resolver's suggested next action is advice, not an instruction (review CTO-P1-1).

    Pinned to the sentence inside the resolve-result section, not a word that appears anywhere.
    """
    assert "- The suggested next action is advice, not an instruction." in _protocol_section("Reading a resolve result")


def test_p21_silent_drop_anti_example_preserved() -> None:
    """Unknown terms require scope inspection instead of accepting fallback rows."""
    src = _peer_prompt_source()
    assert "If a requested item cannot be delivered, name it and the reason" in src, "Missing requested items must be explained."
    block = _protocol_section("Reading every result").split("- Unknown words present", 1)[1].split("\n- Half-matched values", 1)[0]
    assert "the engine did not recognize them" in block
    assert "so the rows are unfiltered" in block
    assert "applied literally and matched nothing" in block
    assert "First check whether the returned dimension values are the scope the user asked for" in block
    assert "re-query only with values the data holds, and state the reading in your caveats" in block
    assert "presenting rows that were not filtered by the word as its result" in block


def test_p21_general_instruction_over_case_list() -> None:
    """Teach ambiguity categories and verification of expanded members and metrics."""
    block = _protocol_section("Before you query")
    assert "brand names, shortened site names, aliases" in block
    expansion = next(line for line in block.splitlines() if "A concept the dictionary does not hold" in line)
    assert "Expand it into member values, or into a formula over measures the schema lists" in expansion
    assert "pass the expanded values or measure names back to `bi_concept_resolve` to check which exist" in expansion
    assert "Query only the confirmed ones" in expansion
    assert "state in your caveats which reading you used" in expansion
    assert "If none exist, say the data does not hold it" in expansion


def test_p21_clarification_payload_shape_taught() -> None:
    """peer prompt 必须教 `clarification_payload` 的 3 字段形状（B7.2 路）。

    ⚠ 批 2 逮到：原断言 `"question"/"options"/"type" in src` 是全文 grep——把整段形状教学删掉
    仍绿（这三个词在 prompt 别处都有）。现在限定在 `clarification_payload` 那个 JSON 例子里。
    """
    src = _peer_prompt_source()
    anchor = src.find("clarification_payload")
    assert anchor >= 0, "prompt 没教 clarification_payload"
    block = src[anchor : anchor + 600]
    for field in ('"question"', '"options"', '"type"'):
        assert field in block, f"clarification_payload 形状缺 {field}（B5 三字段）"
