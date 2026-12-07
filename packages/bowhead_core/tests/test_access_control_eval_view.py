"""An Agent evaluation's access-store view: every read of the real store, no writes."""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from bowhead_core.access_control import AccessControlStore, EvalAccessControlStore, authoritative_access_store


def test_every_store_member_is_classified_once() -> None:
    # A new AccessControlStore member fails here until it is classified, instead of failing
    # silently in every evaluation (the narrow view before 2026-12-06 exposed one read).
    members = {name for name in vars(AccessControlStore) if not name.startswith("_")} | {"db_path"}
    sets = (EvalAccessControlStore.READS, EvalAccessControlStore.SKIPPED_AUDIT_WRITES, EvalAccessControlStore.REFUSED)
    assert set().union(*sets) == members
    assert sum(len(group) for group in sets) == len(members)


async def test_the_view_reads_skips_audit_and_refuses_writes(tmp_path) -> None:
    store = AccessControlStore(tmp_path / "bowhead.db")
    await store.initialize()
    view = EvalAccessControlStore(store)
    assert view.db_path == store.db_path
    assert await view.get_policy_epoch("t1") == await store.get_policy_epoch("t1")
    access = {"team_id": "t1", "user_id": "u1", "workspace_id": "w1"}
    assert await view.explain_decisions(access, "skill", ["a"], "use") == await store.explain_decisions(access, "skill", ["a"], "use")

    called: list[str] = []

    async def _audit(*_args, **_kwargs) -> None:
        called.append("audit")

    store.record_runtime_denied = _audit  # type: ignore[method-assign]
    await view.record_runtime_denied(access, resource_kind="skill", resource_id="a", permission="use", reason="not_in_allowlist")
    assert called == []
    for name in EvalAccessControlStore.REFUSED:
        with pytest.raises(AttributeError):
            getattr(view, name)


def test_only_an_evaluation_view_of_the_real_store_is_unwrapped(tmp_path) -> None:
    store = AccessControlStore(tmp_path / "bowhead.db")
    assert authoritative_access_store(store) is store
    assert authoritative_access_store(EvalAccessControlStore(store)) is store
    forged = SimpleNamespace(db_path=store.db_path)
    assert authoritative_access_store(forged) is None
    assert authoritative_access_store(EvalAccessControlStore(forged)) is None
    assert authoritative_access_store(None) is None
