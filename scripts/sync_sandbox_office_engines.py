"""Copy the inline editors' engines into the Python sandbox's helper scripts.

The deck and Word editors write text through ``bowhead_core.presentation_edit`` and
``bowhead_core.document_edit``: unchanged characters keep their runs, untouched parts of the file
stay byte for byte, and shape ids stay. The sandbox cannot import ``bowhead_core``, so the runner
stages generated copies of the two modules next to ``office_edit.py`` and ``pptx_fill.py``
(office-comments tech design §5). The copies are generated, never edited by hand:

    uv run --no-sync python scripts/sync_sandbox_office_engines.py          # rewrite the copies
    uv run --no-sync python scripts/sync_sandbox_office_engines.py --check  # fail when they drift

``packages/bowhead_skill/tests/test_office_edit.py`` runs the same check.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CORE = ROOT / "packages" / "bowhead_core" / "src" / "bowhead_core"
SCRIPTS = ROOT / "packages" / "bowhead_skill" / "catalog" / "python_sandbox" / "scripts"

#: core module → sandbox copy.
COPIES = {"presentation_edit.py": "bh_presentation_edit.py", "document_edit.py": "bh_document_edit.py"}

_CORE_IMPORT = "from lxml import etree\n\nfrom bowhead_core.presentation_edit import FIELD_TOKEN\n"
_SANDBOX_IMPORT = "from bh_presentation_edit import FIELD_TOKEN\nfrom lxml import etree\n"


def render(core_name: str) -> str:
    """The sandbox copy of one core module."""
    source = (CORE / core_name).read_text(encoding="utf-8")
    if core_name == "document_edit.py":
        if source.count(_CORE_IMPORT) != 1:
            raise SystemExit("document_edit.py no longer imports FIELD_TOKEN the way this script rewrites it; update _CORE_IMPORT.")
        source = source.replace(_CORE_IMPORT, _SANDBOX_IMPORT)
    header = (
        f"# Generated from packages/bowhead_core/src/bowhead_core/{core_name} by scripts/sync_sandbox_office_engines.py.\n"
        "# Do not edit: change the core module and run the script. In the sandbox, is_presentation and\n"
        "# is_word_document are unavailable (they need bowhead_core); everything else runs as in the editor.\n"
    )
    return header + source


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="fail when a copy differs from its core module")
    args = parser.parse_args()
    stale = []
    for core_name, copy_name in COPIES.items():
        expected = render(core_name)
        target = SCRIPTS / copy_name
        current = target.read_text(encoding="utf-8") if target.is_file() else None
        if current == expected:
            continue
        if args.check:
            stale.append(copy_name)
        else:
            target.write_text(expected, encoding="utf-8")
            sys.stdout.write(f"wrote {target.relative_to(ROOT)}\n")
    if stale:
        sys.stderr.write(f"Out of date: {', '.join(stale)}. Run scripts/sync_sandbox_office_engines.py.\n")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
