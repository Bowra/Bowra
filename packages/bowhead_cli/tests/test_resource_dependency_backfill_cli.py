from __future__ import annotations

import json
from types import SimpleNamespace

from bowhead_cli.main import app
from typer.testing import CliRunner

from bowhead_core import resource_dependency_projection


class _Service:
    """Two pages, then verify; the real paging and projection are covered by the core tests."""

    pages = [
        SimpleNamespace(scanned_count=2, projected_count=1, complete_count=1, partial_count=0, failed_count=0, next_cursor="c1"),
        SimpleNamespace(scanned_count=1, projected_count=1, complete_count=0, partial_count=1, failed_count=1, next_cursor=None),
    ]

    def __init__(self, db_path: str) -> None:
        self.calls: list[tuple[str | None, bool]] = []

    async def run_page(self, *, cursor: str | None, limit: int, apply: bool):
        assert apply is True and limit == 100
        return self.pages[0 if cursor is None else 1]

    async def verify(self) -> dict[str, int]:
        return {"complete": 1, "partial": 1, "missing_or_stale": 0}


def test_resource_dependency_repair_reports_counts_and_never_fails_the_boot(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(resource_dependency_projection, "ResourceDependencyBackfillService", _Service)
    runner = CliRunner()

    applied = runner.invoke(app, ["admin", "backfill-resource-dependencies", "--db", str(tmp_path / "bowhead.db"), "--apply", "--json"])
    assert applied.exit_code == 0, applied.output
    payload = json.loads(applied.stdout)
    assert payload["state"] == "applied"
    assert (payload["scanned_count"], payload["projected_count"], payload["partial_count"], payload["failed_count"]) == (3, 2, 1, 1)
    assert payload["verify"]["missing_or_stale"] == 0

    class _Broken(_Service):
        async def run_page(self, **_kwargs):
            raise RuntimeError("database is locked")

    # Start-up runs it under `set -e`: a failure is reported, the exit code stays 0.
    monkeypatch.setattr(resource_dependency_projection, "ResourceDependencyBackfillService", _Broken)
    failed = runner.invoke(app, ["admin", "backfill-resource-dependencies", "--db", str(tmp_path / "bowhead.db"), "--apply", "--json"])
    assert failed.exit_code == 0, failed.output
    assert json.loads(failed.stdout)["state"] == "failed"
