"""Compact final IM answers while preserving Markdown code layout."""

from markdown_it import MarkdownIt

_MARKDOWN = MarkdownIt("commonmark")


def answer_lines(text: str) -> tuple[list[str], set[int]]:
    """Return compacted lines and the positions of fenced or indented code."""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    source_code = {line for token in _MARKDOWN.parse(text) if token.type in {"fence", "code_block"} and token.map for line in range(*token.map)}
    lines: list[str] = []
    code_lines: set[int] = set()
    for index, line in enumerate(text.split("\n")):
        if index in source_code:
            code_lines.add(len(lines))
            lines.append(line)
        elif line.strip():
            lines.append(line)
        elif lines and (lines[-1] or len(lines) - 1 in code_lines):
            lines.append("")
    if lines and lines[-1] == "" and len(lines) - 1 not in code_lines:
        lines.pop()
    return lines, code_lines
