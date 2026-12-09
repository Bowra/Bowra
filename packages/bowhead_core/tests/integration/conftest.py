"""Protect the integration-only collection boundary used by Makefile."""

from pathlib import Path

import pytest

_INTEGRATION_ROOT = Path(__file__).resolve().parent


@pytest.hookimpl(tryfirst=True)
def pytest_collection_modifyitems(items):
    for item in items:
        if item.path.is_relative_to(_INTEGRATION_ROOT) and (
            item.get_closest_marker("integration") is None or item.get_closest_marker("unit") is not None
        ):
            raise pytest.UsageError(f"{item.nodeid}: Core integration-only tests must be marked integration and cannot be marked unit")
