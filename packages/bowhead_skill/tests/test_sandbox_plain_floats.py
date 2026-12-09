"""python_sandbox prints pandas floats as plain decimals (116 test of 2026-12-09).

pandas switched a column to scientific notation once a value exceeded 1e6, and deepseek-flash read
4.136367e+07 as 4.14亿 instead of 4,136万. The scaffold's L7 hook sets a plain-decimal display format
when pandas is first imported.
"""

from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
from pathlib import Path
from typing import Any

_RUNNER = Path(__file__).resolve().parents[1] / "catalog" / "python_sandbox" / "scripts" / "runner.py"


def _load_runner() -> Any:
    spec = importlib.util.spec_from_file_location("_bh_python_sandbox_runner_plain_floats", _RUNNER)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


def _run_user_code(tmp_path: Path, code: str) -> str:
    (tmp_path / "input.json").write_text(json.dumps({"inputs": {}}), encoding="utf-8")
    (tmp_path / "user.py").write_text(_load_runner()._SCAFFOLD + code, encoding="utf-8")
    proc = subprocess.run(  # noqa: S603
        [sys.executable, str(tmp_path / "user.py")], capture_output=True, text=True, check=False, cwd=str(tmp_path), timeout=60
    )
    assert proc.returncode == 0, proc.stderr
    return proc.stdout


def test_a_printed_table_shows_large_amounts_in_plain_decimals(tmp_path: Path) -> None:
    out = _run_user_code(
        tmp_path,
        "import pandas as pd\n"
        "df = pd.DataFrame({'品牌': ['周大福', '阿迪达斯'], '营业额 / 元': [41363665.536068, 15097004.37], '变化率': [0.005121, -0.000131]})\n"
        "print(df)\n"
        "print(df['营业额 / 元'].describe())\n",
    )
    assert "e+0" not in out
    assert "41363665.536068" in out
    assert "15097004.37" in out
    assert "-0.000131" in out


def test_tiny_values_keep_their_exponent_and_missing_values_stay_nan(tmp_path: Path) -> None:
    out = _run_user_code(tmp_path, "import pandas as pd\nprint(pd.Series([3.7e-08, float('nan'), 40.0, -0.0]).to_string())\n")
    assert "3.7e-08" in out
    assert "NaN" in out
    assert out.split("\n")[2].split()[-1] == "40"
    assert out.split("\n")[3].split()[-1] == "0"


def test_a_run_that_never_imports_pandas_does_not_load_it(tmp_path: Path) -> None:
    out = _run_user_code(tmp_path, "import sys\nprint('pandas' in sys.modules)\n")
    assert out.strip() == "False"


def test_written_files_keep_full_precision(tmp_path: Path) -> None:
    _run_user_code(tmp_path, "import pandas as pd\npd.DataFrame({'v': [41363665.536068, 3.7e-08]}).to_csv('out.csv', index=False)\n")
    assert (tmp_path / "out.csv").read_text(encoding="utf-8").split() == ["v", "41363665.536068", "3.7e-08"]
