"""One pass of the process-file loop (docs/sprints/sandbox-intermediate-files-2026-12-07/detailed-design.md §3.3, §4.1)."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from bowhead_gateway import process_file_cleanup


def _app(**state: object) -> SimpleNamespace:
    return SimpleNamespace(state=SimpleNamespace(**state))


@pytest.fixture
def calls(monkeypatch: pytest.MonkeyPatch) -> list[tuple]:
    seen: list[tuple] = []

    async def settle(store, *, limit):  # type: ignore[no-untyped-def]
        seen.append(("settle", store, limit))

    async def clean(store, kb, *, limit):  # type: ignore[no-untyped-def]
        seen.append(("clean", store, kb, limit))

    monkeypatch.setattr("bowhead_core.process_files.settle_due_turns", settle)
    monkeypatch.setattr("bowhead_core.process_files.clean_due", clean)
    return seen


async def test_a_pass_settles_finished_turns_then_removes_due_files(calls: list[tuple], monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("FEATURE_PROCESS_FILE_CLEANUP", raising=False)
    store, kb = object(), object()
    await process_file_cleanup.process_file_pass(_app(artifact_store=store, kb_files_store=kb))
    assert calls == [("settle", store, process_file_cleanup.SETTLE_BATCH), ("clean", store, kb, process_file_cleanup.CLEAN_BATCH)]


async def test_with_cleanup_off_a_pass_only_settles(calls: list[tuple], monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("FEATURE_PROCESS_FILE_CLEANUP", "off")
    store = object()
    await process_file_cleanup.process_file_pass(_app(artifact_store=store))
    assert calls == [("settle", store, process_file_cleanup.SETTLE_BATCH)]


async def test_a_failed_pass_leaves_the_loop_running(monkeypatch: pytest.MonkeyPatch) -> None:
    async def fail(*args, **kwargs):  # type: ignore[no-untyped-def]
        raise RuntimeError("database is locked")

    monkeypatch.setattr("bowhead_core.process_files.settle_due_turns", fail)
    monkeypatch.setattr("bowhead_core.process_files.clean_due", fail)
    await process_file_cleanup.process_file_pass(_app(artifact_store=object()))
    await process_file_cleanup.process_file_pass(_app())
