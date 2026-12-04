from __future__ import annotations

import pytest
from bowhead_core.session_lifecycle import (
    SESSION_LIFECYCLE_ERROR_CODES,
    SessionLifecycleError,
)
from bowhead_gateway.session_lifecycle import (
    SESSION_LIFECYCLE_PUBLIC_CODES,
    project_session_lifecycle_error,
)


@pytest.mark.parametrize(
    ("internal_code", "status_code", "public_code"),
    [
        ("session_active_turn", 409, "session_delete_active_turn"),
        ("session_lifecycle_conflict", 409, "session_transitioning"),
        ("session_lifecycle_commit_conflict", 409, "session_transitioning"),
        ("session_lifecycle_precondition_changed", 409, "session_transitioning"),
        ("session_visibility_epoch_changed", 409, "session_transitioning"),
        ("session_generation_not_fenced", 409, "terminal_dependency_recovering"),
        ("terminal_protocol_future_version", 409, "terminal_protocol_future_version"),
        ("terminal_protocol_malformed", 500, "terminal_protocol_malformed"),
        ("session_lifecycle_operation_missing", 500, "terminal_protocol_malformed"),
        ("session_visibility_epoch_missing", 500, "terminal_protocol_malformed"),
        ("session_owner_mismatch", 409, "terminal_protocol_admission_rejected"),
        ("session_not_found", 409, "terminal_protocol_admission_rejected"),
        ("linked_canvas_not_found", 409, "terminal_protocol_admission_rejected"),
        ("canvas_lifecycle_store_missing", 503, "terminal_protocol_writer_not_ready"),
        ("unknown_internal_value", 500, "terminal_protocol_malformed"),
    ],
)
def test_lifecycle_projection_is_finite(
    internal_code: str,
    status_code: int,
    public_code: str,
) -> None:
    projected = project_session_lifecycle_error(SessionLifecycleError(internal_code))

    assert projected.status_code == status_code
    assert projected.code == public_code
    assert projected.code in SESSION_LIFECYCLE_PUBLIC_CODES


def test_every_core_lifecycle_code_has_an_explicit_projection() -> None:
    projected = {code: project_session_lifecycle_error(SessionLifecycleError(code)) for code in SESSION_LIFECYCLE_ERROR_CODES}

    assert projected.keys() == SESSION_LIFECYCLE_ERROR_CODES
    assert all(item.code in SESSION_LIFECYCLE_PUBLIC_CODES for item in projected.values())
