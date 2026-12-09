from __future__ import annotations

import os
import subprocess
from pathlib import Path

import pytest

REPOSITORY_ROOT = Path(__file__).resolve().parents[3]
START_SCRIPT = REPOSITORY_ROOT / "deploy" / "start-app.sh"


def _fake_command(path: Path, name: str) -> Path:
    command = path / name
    command.write_text(
        """#!/bin/sh
printf '%s %s\n' "$(basename "$0")" "$*" >> "$STARTUP_LOG"
case "${FAIL_MATCH:-}" in
  '') ;;
  *) printf '%s' "$*" | grep -F -- "$FAIL_MATCH" >/dev/null && exit 23 ;;
esac
exit 0
""",
        encoding="utf-8",
    )
    command.chmod(0o755)
    return command


def test_startup_requires_database_and_agent_migrations_before_server(tmp_path: Path) -> None:
    log = tmp_path / "startup.log"
    bowhead = _fake_command(tmp_path, "bowhead")
    uvicorn = _fake_command(tmp_path, "uvicorn")
    python = _fake_command(tmp_path, "python")
    environment = os.environ.copy()
    environment.update(
        {
            "STARTUP_LOG": str(log),
            "BOWHEAD_STARTUP_BOWHEAD_BIN": str(bowhead),
            "BOWHEAD_STARTUP_PYTHON_BIN": str(python),
            "BOWHEAD_STARTUP_UVICORN_BIN": str(uvicorn),
            "BOWHEAD_VERSION": "test-build",
            "BOWHEAD_DB_URL": "sqlite+aiosqlite:////data/bowhead.db",
        },
    )

    result = subprocess.run(
        ["/bin/sh", str(START_SCRIPT)],
        check=False,
        capture_output=True,
        env=environment,
        text=True,
    )

    assert result.returncode == 0, result.stderr
    calls = log.read_text(encoding="utf-8").splitlines()
    assert calls == [
        f"python -m bowhead_gateway.installation prepare --db-url sqlite+aiosqlite:////data/bowhead.db --migration-command {bowhead}",
        "bowhead admin ensure-agent-marketplace-cutover --db sqlite+aiosqlite:////data/bowhead.db --source-build test-build --json",
        "bowhead admin ensure-agent-release-baseline --db sqlite+aiosqlite:////data/bowhead.db --source-build test-build --json",
        "uvicorn bowhead_gateway.main:app --host 0.0.0.0 --port 8080 --log-level info --timeout-keep-alive 75",
    ]


@pytest.mark.parametrize(
    "failure",
    [
        "bowhead_gateway.installation prepare",
        "ensure-agent-marketplace-cutover",
        "ensure-agent-release-baseline",
    ],
)
def test_startup_failure_never_starts_server(tmp_path: Path, failure: str) -> None:
    log = tmp_path / "startup.log"
    bowhead = _fake_command(tmp_path, "bowhead")
    uvicorn = _fake_command(tmp_path, "uvicorn")
    python = _fake_command(tmp_path, "python")
    environment = os.environ.copy()
    environment.update(
        {
            "STARTUP_LOG": str(log),
            "FAIL_MATCH": failure,
            "BOWHEAD_STARTUP_BOWHEAD_BIN": str(bowhead),
            "BOWHEAD_STARTUP_PYTHON_BIN": str(python),
            "BOWHEAD_STARTUP_UVICORN_BIN": str(uvicorn),
            "BOWHEAD_DB_URL": "sqlite+aiosqlite:////data/bowhead.db",
        },
    )

    result = subprocess.run(
        ["/bin/sh", str(START_SCRIPT)],
        check=False,
        capture_output=True,
        env=environment,
        text=True,
    )

    assert result.returncode == 23
    assert not any(line.startswith("uvicorn ") for line in log.read_text(encoding="utf-8").splitlines())
