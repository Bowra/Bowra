"""Output language, terminology and Tool-call rules appended to the end of Agent prompts.

Shared output-language constraints for Agent and session-title prompts.

- The block is appended after the prompt body, so the body's prompt cache is unaffected.
- The block is written in English for every answer language; it names the target language explicitly.
- The glossary subset is selected per Agent type instead of injecting the whole table.

Output language versus data_language:
- output_language: the prose the model writes for the user.
- data_language: the spelling of entities in Datarc / BI Tool arguments.
- Proper names from the data (hospitals, products) keep their data_language spelling and are not translated in prose.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    from bowhead_core.language_context import LanguageContext
    from bowhead_core.product_terms import (
        ProductTermsCatalog,
    )

# Language display names (help the LLM clearly understand the requested language in prompts)
_LANGUAGE_LABELS: Final[dict[str, dict[str, str]]] = {
    "zh-CN": {"zh": "中文（简体）", "en": "Simplified Chinese"},
    "en-US": {"zh": "英语（美式）", "en": "American English"},
    "de-DE": {"zh": "德语", "en": "German"},
    "fr-FR": {"zh": "法语", "en": "French"},
    "es-ES": {"zh": "西班牙语", "en": "Spanish"},
}

# Model-written display text (english-run-audit 2026-12-11): these strings are identical for every
# Turn and language, so they add no per-request variation to the cached prompt tail.
_DISPLAYED_FIELDS_FACT: Final = (
    "- Users see these Tool arguments as written: the `intent` of a code run (the step name and its source "
    "label), chart titles and subtitles, the names of delivered files, and question-card text (questions, options "
    "and `fallback_text`, the card heading). They are written in the same language as the answer. Values copied "
    "from tool results, such as names, labels and category values, keep the data's spelling."
)
_MAGNITUDE_WORDS_FACT: Final = (
    "- Amounts are written with the magnitude words of the answer language: English thousand / million / billion; "
    "Chinese 万 (10^4) / 亿 (10^8); German Tsd. / Mio. / Mrd.; French mille / million / milliard; Spanish mil / "
    "millón / mil millones. The words change, the amount does not: 9.67 亿 = 967 million = 967 Mio. = 967 millions "
    "= 967 millones. An amount scaled in code keeps the word of the factor it was divided by: ÷10^8 gives 亿, "
    "÷10^6 million, ÷10^9 billion. Another language's word on that figure changes the amount (9.67 亿 is 967 "
    "million, not 9.67 billion), so code divides by the factors of the answer language's words, and later returns "
    "and answers keep each figure with its word."
)
_PERIOD_WORDING_FACT: Final = (
    '- Periods in display text are worded in the answer language, for example "Jan–Dec 2025" in English and '
    '"2025年1-12月" in Chinese. A period phrase inside a tool result, such as the query parser\'s, is tool data; '
    "display text states that period in the answer language instead of copying the phrase."
)


def build_language_directive(
    ctx: LanguageContext | None,
    agent: str,
    *,
    catalog: ProductTermsCatalog | None = None,
    include_tool_constraint: bool = True,
) -> str:
    """Build the output-language, terminology and Tool-call block appended to a prompt.

    Args:
        ctx: The Turn's LanguageContext. None returns an empty string (older call paths).
        agent: Agent name ("lead" / "analyst" / "compute"); selects the glossary subset.
        catalog: Product terms catalog. None skips the glossary.
        include_tool_constraint: Whether to include the rule that Tool-call entities use data_language.
            Only Agents that call Datarc (lead / analyst) need it; plain text generation such as
            session titles does not.

    Returns:
        A block that starts with two newlines and has no trailing newline; an empty string when ctx is None.
    """
    if ctx is None:
        return ""

    output_label = _label(ctx.output_language)
    data_label = _label(ctx.data_language)

    parts: list[str] = []
    parts.append("\n\n## Output language and terminology")
    if agent == "lead":
        parts.append(
            "- If the current user request explicitly names an answer language, use that language for all visible prose "
            "and pass it on every Agent dispatch. Language examples in application instructions are not user requests. "
            f"Otherwise use the resolved output_language={ctx.output_language}."
        )
    else:
        parts.append(
            f"- Answer the user in **{output_label}** (output_language={ctx.output_language}).",
        )
    parts.append(
        f"- The database content is in **{data_label}** (data_language={ctx.data_language}). When the answer "
        "quotes database values (names of organizations, products, departments, people or items), keep them "
        "**as written, untranslated**.",
    )
    # Facts about which model-written fields users see, stated once here rather than per Tool.
    # Tool names are deliberately not named: this block is shared by Agents with different Tools.
    parts.append(_DISPLAYED_FIELDS_FACT)
    parts.append(
        f"- Numbers, dates and currency follow {ctx.output_language} conventions; do not convert currencies or units of measure by hand in prose.",
    )
    parts.append(_MAGNITUDE_WORDS_FACT)
    parts.append(_PERIOD_WORDING_FACT)
    parts.append(
        f"- A week in time groupings starts on **{ctx.week_start_day}**.",
    )

    # Inject glossary subset.
    if catalog is not None:
        glossary_section = catalog.render_prompt_section(
            agent,
            output_language=ctx.output_language,
        )
        if glossary_section:
            parts.append(
                "- Use product terms exactly as in this table (stable key on the left, the term in the answer language on the right):",
            )
            # Indent the glossary table for easier visual parsing by the LLM.
            indented = "\n".join("  " + line for line in glossary_section.split("\n"))
            parts.append(indented)

    # Tool-call constraints (only for datarc-calling agents such as lead / analyst)
    if include_tool_constraint:
        parts.append("")  # Blank line for visual separation
        parts.append("## Tool-call rules (BI queries)")
        parts.append(
            f"- In Datarc / BI Tool arguments, entities (organizations, products, departments, people) MUST use the "
            f"data_language={ctx.data_language} spelling.",
        )
        parts.append(
            '- Example: the user asks "sales for Beijing Tongren Hospital" and data_language=zh-CN '
            '→ the Tool call passes hospital_name="北京同仁医院" '
            '(not "Beijing Tongren Hospital").',
        )
        parts.append(
            f"- If an entity's spelling in data_language={ctx.data_language} is uncertain, verify it with an available "
            "Tool that supports entity lookup before querying. If no such Tool is available, state the uncertainty instead of guessing.",
        )
        parts.append(
            # Separate source columns for different languages can return different entity
            # values. Preserve the requested identifiers while choosing the appropriate
            # configured column; translating a label is not equivalent to selecting that column.
            "- If the data source provides separate language variants of a column, select the configured column "
            f"matching output_language={ctx.output_language} and preserve its original values. This selects a data source; "
            "it does not translate returned values. Inspect column labels with an available schema Tool when needed. "
            "If that capability is unavailable, state the missing schema information instead of inventing columns.",
        )
        parts.append(
            "- Prose for the user still keeps entities in their data_language spelling; do not translate them again.",
        )

    # citation-audit M3-3 (§4.5 i18n inline-numbers v1 retirement): this previously taught
    # lead/analyst/compute to write KPI numbers as `[num:VALUE:UNIT_TYPE]`
    # (rendering chose scale to prevent model-selected off-by-10000 scaling). Removed with the subsystem:
    # marker syntax is retired; scale safety now uses plain-prose numbers plus backend [N] binding to tool truth.
    # If customers later need KPI locale/scale safety, use a structured replacement (separate kpis[] value
    # fields + structured numeric formatting at egress), without reviving marker syntax.

    return "\n".join(parts)


def language_name_in_english(language: str) -> str:
    """English display name of a supported language code, for English model-facing text; unknown codes pass through."""
    return _LANGUAGE_LABELS.get(language, {}).get("en", language)


def _label(language: str) -> str:
    """Language name for the model, in English like the rest of the block."""
    return language_name_in_english(language)
