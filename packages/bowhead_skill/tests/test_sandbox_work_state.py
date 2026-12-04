"""An agent's /workdir files stay across its code calls in one Turn.

Design: docs/sprints/sandbox-workdir-repeat-loops-2026-12-03/tech-design.md §3.1–§3.5. Case: on 116
(an observed conversation) a deck build read /workdir/data.json and /workdir/build.js written by its previous call;
every call started empty, so the build failed and the helper looped. 51 of 63 missing files on 116 were
written earlier in the same Turn.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from types import ModuleType, SimpleNamespace
from typing import Any

import pytest
from bowhead_skill.runtime import WORK_STATE_PREFIX, _reap_stale_workdirs, work_state_dir
from bowhead_skill.tools import build_skill_tools

from bowhead_skill import SkillCatalog

_RUNNER_PATH = Path(__file__).resolve().parents[1] / "catalog" / "python_sandbox" / "scripts" / "runner.py"


@pytest.fixture
def runner() -> ModuleType:
    spec = importlib.util.spec_from_file_location("_work_state_runner", _RUNNER_PATH)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class _Calls:
    """Runs main() with the subprocess backend in a fresh working directory per call; uploads are recorded."""

    def __init__(self, runner: ModuleType, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        self.runner, self.tmp_path, self.monkeypatch = runner, tmp_path, monkeypatch
        self.state = tmp_path / f"{WORK_STATE_PREFIX}run"
        self.uploads: list[str] = []
        self.count = 0

        def upload(path, _gateway, *_args, **_kwargs):
            if not Path(path).name.startswith("sandbox-stdout"):
                self.uploads.append(Path(path).name)  # Files the code wrote, not the runner's stdout copy.
            return {"name": Path(path).name, "artifact_id": f"art_{len(self.uploads):012d}", "mime": "text/plain", "size": Path(path).stat().st_size}

        monkeypatch.setattr(runner, "_upload_artifact", upload)
        monkeypatch.setenv("BOWHEAD_SANDBOX_BACKEND", "subprocess")

    def __call__(self, code: str, *, state: bool = True, **controls: Any) -> tuple[dict, list[str]]:
        self.count += 1
        workdir = self.tmp_path / f"bow-skill-python_sandbox-{self.count}"
        payload = {"code": code, **({"_work_state_dir": str(self.state)} if state else {}), **controls}
        (self.tmp_path / f"in{self.count}.json").write_text(json.dumps(payload), encoding="utf-8")
        self.monkeypatch.setattr(sys, "argv", ["runner.py", "--input", str(self.tmp_path / f"in{self.count}.json"), "--workdir", str(workdir)])
        before = len(self.uploads)
        assert self.runner.main() == 0
        return json.loads((workdir / "result.json").read_text(encoding="utf-8")), self.uploads[before:]


@pytest.fixture
def call(runner: ModuleType, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> _Calls:
    return _Calls(runner, tmp_path, monkeypatch)


_WRITE = """
import json, os
json.dump({"pages": 3}, open("data.json", "w"))
open("build.py", "w").write("import json; print(json.load(open('data.json'))['pages'])")
os.makedirs("site/css", exist_ok=True)
open("site/css/style.css", "w").write("body{}")
"""


def test_files_and_folders_from_an_earlier_call_are_at_the_same_paths(call: _Calls) -> None:
    first, saved = call(_WRITE)
    assert first["ok"] is True, first.get("stderr")
    assert sorted(saved) == ["build.py", "data.json"]
    assert "stay in /workdir for your later calls in this Turn" in first["stderr"]

    second, saved = call("import runpy; runpy.run_path('build.py'); print(open('site/css/style.css').read())")
    assert second["ok"] is True, second.get("stderr")
    assert "3" in second["stdout"] and "body{}" in second["stdout"]
    assert saved == [], "Restored files the call did not write are not saved again"
    assert "not_saved" not in second, "Restored nested files are not reported again"


def test_without_a_work_state_every_call_starts_empty(call: _Calls) -> None:
    call(_WRITE, state=False)
    result, _ = call("print(open('data.json').read())", state=False)
    assert result["ok"] is False
    assert "FileNotFoundError" in result["stderr"]
    assert "/workdir holds" not in result["stderr"]


def test_a_rewritten_file_is_saved_and_a_declared_unchanged_file_is_saved(call: _Calls) -> None:
    call(_WRITE)
    _, saved = call("open('data.json', 'w').write('{\"pages\": 4}')")
    assert saved == ["data.json"]
    _, saved = call("print('nothing written')", _output_purpose="deliverable", _deliverable_outputs=["build.py"])
    assert saved == ["build.py"], "A file the call lists as an output is saved even when it did not change"


def test_a_deleted_file_is_gone_in_the_next_call(call: _Calls) -> None:
    call(_WRITE)
    call("import os; os.remove('build.py')")
    result, _ = call("import os; print(sorted(os.listdir('.')))")
    assert "build.py" not in result["stdout"] and "data.json" in result["stdout"]


def test_links_runner_files_and_inputs_never_enter_the_state(call: _Calls) -> None:
    call(
        "import os; os.symlink('/etc/hosts', 'hosts_link'); os.symlink('/etc', 'etc_link'); os.makedirs('inputs', exist_ok=True); open('kept.txt', 'w').write('k')"
    )
    kept = sorted(path.relative_to(call.state).as_posix() for path in call.state.rglob("*"))
    assert kept == ["kept.txt"]
    result, _ = call("import os; print(sorted(os.listdir('.')))")
    assert "hosts_link" not in result["stdout"] and "etc_link" not in result["stdout"]


def test_files_over_the_bounds_are_named_and_not_kept(call: _Calls, runner: ModuleType, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(runner, "_WORK_STATE_MAX_FILES", 2)
    result, _ = call("for name in ('a.txt', 'b.txt', 'c.txt'): open(name, 'w').write(name)")
    assert result["work_state_not_kept"] == ["c.txt"]
    assert "Not kept in /workdir for later calls: c.txt" in result["stderr"]
    assert sorted(path.name for path in call.state.iterdir()) == ["a.txt", "b.txt"]


def test_parallel_calls_keep_each_others_new_files(runner: ModuleType, tmp_path: Path) -> None:
    """Both calls restore the same state; the one keeping last does not delete the other's new file."""
    state = tmp_path / f"{WORK_STATE_PREFIX}run"
    state.mkdir()
    (state / "shared.txt").write_text("0", encoding="utf-8")
    first, second = tmp_path / "a", tmp_path / "b"
    for workdir in (first, second):
        workdir.mkdir()
    restored_first = runner._restore_work_state(state, first, frozenset())
    restored_second = runner._restore_work_state(state, second, frozenset())
    (first / "a.txt").write_text("a", encoding="utf-8")
    time.sleep(0.01)
    (second / "shared.txt").write_text("from b", encoding="utf-8")
    assert runner._keep_work_state(state, first, frozenset(), restored_first) == []
    assert runner._keep_work_state(state, second, frozenset(), restored_second) == []
    assert (state / "a.txt").read_text(encoding="utf-8") == "a"
    assert (state / "shared.txt").read_text(encoding="utf-8") == "from b"


def test_missing_file_hint_states_what_the_working_directory_holds(call: _Calls) -> None:
    call(_WRITE)
    result, _ = call("open('/tmp/df.pkl', 'rb').read()")
    assert "/workdir holds the files your earlier calls in this Turn left there: build.py, data.json, site/css/style.css" in result["stderr"]
    assert "/tmp is emptied after every call" in result["stderr"]
    result, _ = call("open('nope/x.txt').read()")
    assert "nope/x.txt is inside the folder nope/, which does not exist in this call's working directory." in result["error"]


def test_upload_records_carry_the_content_digest(runner: ModuleType, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    path = tmp_path / "data.json"
    path.write_bytes(b'{"pages": 3}')

    class _Response:
        def __enter__(self) -> _Response:
            return self

        def __exit__(self, *_exc: object) -> None:
            return None

        def read(self) -> bytes:
            return json.dumps({"file_id": "art_000000000001", "mime": "application/json", "size": 12}).encode()

    monkeypatch.setattr(runner.urllib.request, "urlopen", lambda *_args, **_kwargs: _Response())
    record = runner._upload_artifact(path, "http://gateway")
    assert record["sha256"] == hashlib.sha256(b'{"pages": 3}').hexdigest()


# ── Tool: the server sets the work-state directory; the model cannot ──


@dataclass
class _FakeResult:
    ok: bool = True
    exit_code: int = 0
    stdout: str = ""
    stderr: str = ""
    result_json: dict = field(default_factory=lambda: {"ok": True})
    outputs: list = field(default_factory=list)
    workdir: Any = None
    duration_ms: int = 0
    error: str | None = None


class _Runtime:
    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []

    async def run(self, spec, *, entry_script, input_data):
        self.calls.append(dict(input_data))
        return _FakeResult()


def _python_exec(tmp_path: Path) -> tuple[Any, _Runtime]:
    skill = tmp_path / "skills" / "python_sandbox"
    (skill / "scripts").mkdir(parents=True)
    (skill / "SKILL.md").write_text("---\nname: python_sandbox\ndescription: d\n---\n\nbody\n", encoding="utf-8")
    (skill / "scripts" / "runner.py").write_text("print('x')\n", encoding="utf-8")
    catalog = SkillCatalog(roots=[tmp_path / "skills"])
    catalog.refresh()
    runtime = _Runtime()
    return next(tool for tool in build_skill_tools(catalog, runtime) if tool.name == "python_exec"), runtime


async def test_code_calls_get_the_agents_work_state_and_a_model_value_is_dropped(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BOWHEAD_SKILL_WORKDIR_ROOT", str(tmp_path / "root"))
    tool, runtime = _python_exec(tmp_path)
    ctx = SimpleNamespace(turn_id="t_deck", session_id="s_1", sandbox_work_state_key=lambda: "t_deck:sub_consultant")
    await tool.handler({"code": "print(1)", "_work_state_dir": "/etc"}, ctx)
    expected = str(work_state_dir("t_deck:sub_consultant"))
    assert runtime.calls[0]["_work_state_dir"] == expected
    assert expected.startswith(str(tmp_path / "root" / WORK_STATE_PREFIX))

    await tool.handler({"code": "print(1)", "_work_state_dir": "/etc"}, SimpleNamespace(turn_id="t_deck", session_id="s_1"))
    assert "_work_state_dir" not in runtime.calls[1], "Without a run key the call starts empty, and a model value never passes"


def test_work_state_dirs_differ_per_agent_and_turn(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BOWHEAD_SKILL_WORKDIR_ROOT", str(tmp_path))
    dirs = {work_state_dir(key) for key in ("t_1:sub_a", "t_1:sub_b", "t_2:sub_a", "t_1:")}
    assert len(dirs) == 4
    assert all(path.parent == tmp_path and path.name.startswith(WORK_STATE_PREFIX) for path in dirs)


def test_reaper_removes_old_work_states_and_keeps_fresh_ones(tmp_path: Path) -> None:
    old = tmp_path / f"{WORK_STATE_PREFIX}old"
    fresh = tmp_path / f"{WORK_STATE_PREFIX}fresh"
    other = tmp_path / "unrelated-old"
    for directory in (old, fresh, other):
        directory.mkdir()
        (directory / "data.json").write_text("{}", encoding="utf-8")
    stale = time.time() - 48 * 3600
    os.utime(old, (stale, stale))
    os.utime(other, (stale, stale))
    assert _reap_stale_workdirs(tmp_path, ttl_hours=24) == 1
    assert not old.exists() and fresh.exists() and other.exists()


def test_skill_script_runs_start_empty_even_with_a_work_state(call: _Calls, tmp_path: Path) -> None:
    call("open('kept.txt', 'w').write('k')")
    skill = tmp_path / "skill_src"
    (skill / "scripts").mkdir(parents=True)
    (skill / "scripts" / "run.py").write_text(
        "import os\nprint(sorted(os.listdir('/workdir' if os.path.isdir('/workdir') else '.')))\n", encoding="utf-8"
    )
    result, _ = call("", _skill_dir=str(skill), _skill_entry="run.py")
    assert "kept.txt" not in (result.get("stdout") or "") + json.dumps(result.get("outputs"))
