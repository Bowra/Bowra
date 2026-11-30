"""Load the requested language's simple-lookup prompt templates."""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Mapping
from functools import cache
from pathlib import Path
from types import MappingProxyType

import yaml

_TEMPLATE_DIR = Path(__file__).parent / "simple-lookup"
_LEGACY_LOCALES = frozenset({"en-US", "zh-CN", "de-DE", "fr-FR"})
_SUPPORTED_LOCALES = _LEGACY_LOCALES | {"es-ES"}
_SLOT = re.compile(r"\[\[lookup:([a-z_]+)\]\]")
_LINE_SLOT = re.compile(r"^[ \t]*\[\[lookup:([a-z_]+)\]\][ \t]*$", re.MULTILINE)
_SOURCE_BINDING = re.compile(r"^<!-- bowhead-lookup-templates:([0-9a-f]{64}) -->\n?", re.MULTILINE)
_REQUIRED_KEYS = frozenset(
    {
        "requested_metrics",
        "requested_artifacts",
        "analysis_depth",
        "lookup_workflow",
        "headline_delivery",
        "detail_delivery",
        "execution_sequence",
        "stop_condition",
        "factual_answer",
        "artifact_exception",
        "lead_scope",
        "lead_example",
    }
)


@cache
def load_lookup_templates(output_language: str = "en-US") -> Mapping[str, str]:
    """Read one complete locale file; unsupported locales use English."""
    locale = output_language if output_language in _SUPPORTED_LOCALES else "en-US"
    path = _TEMPLATE_DIR / f"{locale}.yaml"
    templates = yaml.safe_load(path.read_text(encoding="utf-8"))
    if not isinstance(templates, dict) or set(templates) != _REQUIRED_KEYS:
        raise ValueError(f"Incomplete simple-lookup prompt template: {path.name}")
    if any(not isinstance(value, str) or not value.strip() for value in templates.values()):
        raise ValueError(f"Empty simple-lookup prompt rule: {path.name}")
    if any(_SLOT.search(value) for value in templates.values()):
        raise ValueError(f"Nested simple-lookup prompt rule: {path.name}")
    return MappingProxyType(templates)


def lookup_templates_fingerprint(*, include_spanish: bool = False) -> str:
    """Bind admitted rule bytes into the existing Agent prompt identity."""
    return _lookup_templates_fingerprint(_SUPPORTED_LOCALES if include_spanish else _LEGACY_LOCALES)


def _lookup_templates_fingerprint(locales: frozenset[str]) -> str:
    content = {locale: dict(load_lookup_templates(locale)) for locale in sorted(locales)}
    return hashlib.sha256(json.dumps(content, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def bind_lookup_template_source(template: str, *, include_spanish: bool = True) -> str:
    """Freeze locale dependencies in the prompt without adding persisted fields."""
    if not _SLOT.search(template):
        return template
    unknown = set(_SLOT.findall(template)) - _REQUIRED_KEYS
    if unknown:
        raise ValueError(f"Unknown simple-lookup prompt rules: {', '.join(sorted(unknown))}")
    bindings = _SOURCE_BINDING.findall(template)
    if bindings:
        legacy_fingerprint = lookup_templates_fingerprint(include_spanish=False)
        if bindings == [legacy_fingerprint]:
            return template
        if bindings == [lookup_templates_fingerprint(include_spanish=True)]:
            return template
        raise ValueError("Simple-lookup prompt templates changed; reload the Agent definition")
    fingerprint = lookup_templates_fingerprint(include_spanish=include_spanish)
    return template + f"\n\n<!-- bowhead-lookup-templates:{fingerprint} -->"


def has_bound_lookup_template_source(template: str) -> bool:
    """Recognize compiled owned templates independently of added preludes."""
    return bool(_SOURCE_BINDING.search(template))


def render_lookup_template(template: str, output_language: str = "en-US") -> str:
    """Fill named slots from the locale file before adding user content."""
    if not _SLOT.search(template):
        return template
    binding = _SOURCE_BINDING.search(template)
    if binding:
        legacy = binding.group(1) == lookup_templates_fingerprint(include_spanish=False)
        if not legacy and binding.group(1) != lookup_templates_fingerprint(include_spanish=True):
            raise ValueError("Simple-lookup prompt templates changed; reload the Agent definition")
    suffix = ""
    if binding:
        # The source binding seals the owned scaffold. Manifest append blocks
        # and team-authored instructions after it retain their original bytes.
        suffix = template[binding.end() :]
        template = template[: binding.start()]
    # Historical revisions only sealed the four original locale resources.
    rules = load_lookup_templates("en-US" if binding and legacy and output_language == "es-ES" else output_language)
    # Locale resources own list markers and indentation. Formatter-added
    # indentation around a standalone slot must not create a nested list.
    template = _LINE_SLOT.sub(lambda match: rules[match.group(1)], template)
    return _SLOT.sub(lambda match: rules[match.group(1)], template) + suffix
