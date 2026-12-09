"""add_chart declares presentation_plan briefly; read_chart_plan_guide returns the full contract.

Design: docs/sprints/chart-plan-on-demand-2026-12-09/tech-design.md.
"""

from __future__ import annotations

import json

import jsonschema
from bowhead_core.canvas_tools import _add_chart_schema
from bowhead_core.chart.plan_guide import CHART_PLAN_GUIDE_TOOL, chart_plan_guide_result, chart_plan_guide_spec
from bowhead_core.chart.presentation_plan import evidence_notes_schema, parse_plan_input


def test_add_chart_declares_the_plan_without_its_fields() -> None:
    declaration = _add_chart_schema().input_schema["properties"]["presentation_plan"]
    assert declaration["type"] == "object"
    assert "properties" not in declaration and "oneOf" not in json.dumps(declaration)
    assert CHART_PLAN_GUIDE_TOOL in declaration["description"]
    assert len(json.dumps(declaration)) < 1_000


def test_the_guide_returns_the_validator_schema_and_the_authoring_rules() -> None:
    result = chart_plan_guide_result()
    assert result["ok"] is True
    assert result["schema"] == evidence_notes_schema()
    for rule in ("analytical_views", "metric_basis", "table_trends", "evidence notes", "Fix a rejected plan"):
        assert rule in result["rules"]
    spec = chart_plan_guide_spec()
    assert spec.schema.name == CHART_PLAN_GUIDE_TOOL and spec.annotations.read_only


def test_a_plan_sent_as_object_or_string_still_meets_the_declared_and_full_contract() -> None:
    plan = {"version": 2, "interactions": [{"preset": "time_window", "view_ids": ["trend", "detail"]}]}
    args = {"data_artifact_id": "art_0123456789ab", "title": "Revenue", "presentation_plan": plan}
    jsonschema.validate(args, _add_chart_schema().input_schema)
    jsonschema.validate(plan, evidence_notes_schema())
    assert parse_plan_input(plan) == parse_plan_input(json.dumps(plan))
