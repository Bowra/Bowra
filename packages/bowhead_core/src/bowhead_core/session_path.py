"""Browser paths for conversations shared by the Core and Gateway."""

from urllib.parse import quote


def session_path(session_id: str) -> str:
    return f"/s/{quote(session_id, safe='')}/"
