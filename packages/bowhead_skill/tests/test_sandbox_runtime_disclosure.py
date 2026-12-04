"""Operator-provided runtimes must not inherit private-image availability claims."""

from pytest import MonkeyPatch

from bowhead_skill import script_langs


def test_operator_provided_runtime_does_not_advertise_private_image_packages(monkeypatch: MonkeyPatch) -> None:
    contract = {**script_langs._raw_spec(), "runtime_environment": "operator-provided"}
    monkeypatch.setattr(script_langs, "_raw_spec", lambda: contract)

    facts = script_langs.sandbox_environment_facts()
    assert "operator-provided" in facts
    assert "not certified" in facts
    assert "pandas" not in facts
    assert "pptxgenjs" not in facts
    assert "Fonts:" not in facts
