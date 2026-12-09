"""The add_chart presentation plan contract, read on demand.

``add_chart`` declares ``presentation_plan`` in one paragraph. A run that has ``add_chart`` also
gets ``read_chart_plan_guide``, which returns the plan's full schema (the object the validator is
built from) and its authoring rules. Only a run that reads the guide carries the contract.

Design: docs/sprints/chart-plan-on-demand-2026-12-09/tech-design.md.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Any

CHART_PLAN_GUIDE_TOOL = "read_chart_plan_guide"
PLAN_GUIDE_POINTER = f"{CHART_PLAN_GUIDE_TOOL} returns the plan's fields and rules."

_RULES_PATH = Path(__file__).with_name("plan_guide_rules.md")

_DECLARATION = (
    "Optional presentation plan for this chart's views: methodology notes copied from Artifacts, observed point or "
    "time-interval annotations, shared numeric axes, linked focus, date windows, guided reading, Table trends, and "
    "prepared interval or series ranges. Ordinary charts need no plan. Its fields are not listed here: "
    f"{PLAN_GUIDE_POINTER}"
)


def presentation_plan_declaration() -> dict[str, Any]:
    """The ``presentation_plan`` argument as ``add_chart`` declares it; the host validator enforces the full contract."""
    return {"type": "object", "description": _DECLARATION}


@lru_cache(maxsize=1)
def plan_guide_rules() -> str:
    return _RULES_PATH.read_text(encoding="utf-8").strip()


def chart_plan_guide_result() -> dict[str, Any]:
    from bowhead_core.chart.presentation_plan import evidence_notes_schema

    return {"ok": True, "schema": evidence_notes_schema(), "rules": plan_guide_rules()}


async def read_chart_plan_guide(arguments: dict[str, Any], ctx: Any) -> dict[str, Any]:
    """Return the plan contract. Reading it runs nothing."""
    return chart_plan_guide_result()


def chart_plan_guide_spec() -> Any:
    """The run-local Tool; the runner adds it to runs that have ``add_chart``."""
    from bowhead_core.terminal_effect_contract import TOOL_EFFECT_READ_ONLY
    from bowhead_core.tool_registry import ToolSchema, ToolSpec
    from bowhead_core.types import ToolAnnotations

    return ToolSpec(
        schema=ToolSchema(
            name=CHART_PLAN_GUIDE_TOOL,
            description="Returns the fields and rules of add_chart's presentation_plan. Reading it runs nothing.",
            input_schema={"type": "object", "properties": {}, "additionalProperties": False},
        ),
        handler=read_chart_plan_guide,
        annotations=ToolAnnotations(read_only=True, destructive=False, idempotent=True, open_world=False),
        effect_spec=TOOL_EFFECT_READ_ONLY,
    )


__all__ = [
    "CHART_PLAN_GUIDE_TOOL",
    "PLAN_GUIDE_POINTER",
    "chart_plan_guide_result",
    "chart_plan_guide_spec",
    "plan_guide_rules",
    "presentation_plan_declaration",
    "read_chart_plan_guide",
]
