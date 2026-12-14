"""Magnitude words of the product languages, read as number units.

The language directive (`language_directive._MAGNITUDE_WORDS_FACT`) tells the model to write
amounts with the magnitude words of the answer language: English thousand / million / billion,
Chinese 万 / 亿, German Tsd. / Mio. / Mrd., French mille / million / milliard, Spanish mil /
millón / mil millones. The deterministic readers of model-written amounts (citation binding,
number verification, the fabrication and zero-evidence checks, the email quantity check and the
evaluation scorer) read these words through this one table, the same way they read 万 / 亿 and
K / M / B. This is number-format parsing: it reads a unit, it judges nothing about meaning.

Chinese scales stay in each reader's own table, because their CJK boundary rules differ. This
module covers the alphabetic words, which need a letter boundary and a decimal-comma rule:

- English words keep English separators: a comma groups thousands, a point is the decimal mark,
  and a plain space separates two numbers ("Top 5 234 million" is unreadable, not 5,234 million).
- German, French and Spanish words come with a decimal comma (``5,96 Mrd.``); a point or a space
  groups thousands (``1.234,5 Mio.``, ``1 234,5 millions``).
- A comma before one or two digits, or before four or more, can only be a decimal mark, whatever
  the word ("1,5 million" is 1.5 million).
- A single separator followed by exactly three digits means thousands in one convention and
  decimals in the other. With an English word the English reading applies; with a German, French
  or Spanish word the amount is unreadable (``None``), so readers neither bind nor flag it.

``mil`` alone is unreadable: the directive makes it the Spanish thousand, and English prose uses
it as shorthand for million, so readers neither bind nor flag ``12,5 mil`` (``AMBIGUOUS_WORDS``).
``mil millones`` is always 10^9. ``billion`` is the English 10^9; French and Spanish answers write milliard and
mil millones for 10^9.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    from collections.abc import Iterator

# Lowercase word -> (scale, written with a decimal comma).
MAGNITUDE_WORDS: Final[dict[str, tuple[float, bool]]] = {
    # English. `million` is also the French singular.
    "thousand": (1e3, False),
    "million": (1e6, False),
    "billion": (1e9, False),
    "trillion": (1e12, False),
    # German
    "tsd.": (1e3, True),
    "tsd": (1e3, True),
    "tausend": (1e3, True),
    "mio.": (1e6, True),
    "mio": (1e6, True),
    "millionen": (1e6, True),
    "mrd.": (1e9, True),
    "mrd": (1e9, True),
    "milliarde": (1e9, True),
    "milliarden": (1e9, True),
    # French
    "mille": (1e3, True),
    "millions": (1e6, True),
    "milliard": (1e9, True),
    "milliards": (1e9, True),
    # Spanish
    "mil": (1e3, True),
    "millón": (1e6, True),
    "millones": (1e6, True),
    "mil millones": (1e9, True),
}

#: Words matched as a unit, so the number before them is never read bare, but whose amount is
#: unreadable: ``mil`` is the Spanish thousand and the English shorthand for million.
AMBIGUOUS_WORDS: Final[frozenset[str]] = frozenset({"mil"})

#: Separators allowed between a number and its magnitude word (no line breaks).
WORD_GAP: Final = r"[ \t\u00a0\u202f]*"

# A letter right after the word means a longer word ("millionaire").
_LETTER_AFTER: Final = r"(?![A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff])"

#: Regex fragment for one magnitude word, longest first ("mil millones" before "mil").
MAGNITUDE_WORD: Final = (
    "(?i:" + "|".join(re.escape(word).replace(r"\ ", r"[ \u00a0]") for word in sorted(MAGNITUDE_WORDS, key=len, reverse=True)) + ")" + _LETTER_AFTER
)

#: Regex fragment for the number written before a magnitude word: thousands grouped by comma,
#: point or space, then an optional decimal part. Which separator is which is decided by
#: `normalize_written_number`, not here.
AMOUNT_NUMBER: Final = r"\d{1,3}(?:[., \u00a0\u202f]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?"

_SPACE_GROUPED_RE: Final = re.compile(r"(\d{1,3}(?: \d{3})+)(?:[.,](\d+))?")
_ASCII_DIGITS_RE: Final = re.compile(r"[0-9]+")
_WORD_RE: Final = re.compile(MAGNITUDE_WORD)

# Not inside a number or an identifier. A minus is a sign only where it is not a range dash
# (after a digit, CJK, % or a closing parenthesis), as in `number_verifier.MINUS_IF_NOT_RANGE`.
_AMOUNT_RE: Final = re.compile(
    r"(?<![0-9A-Za-z_.,\uff0c])"
    r"(?P<sign>(?<![0-9\u4e00-\u9fff%\uff09)])[-\u2212])?"
    rf"(?P<number>{AMOUNT_NUMBER}){WORD_GAP}(?P<word>{MAGNITUDE_WORD})"
)
_SPACES: Final = " \t\u00a0\u202f"


def _key(word: str) -> str:
    return " ".join(word.split()).lower()


def _entry(word: str) -> tuple[float, bool] | None:
    return MAGNITUDE_WORDS.get(_key(word))


def word_scale(word: str) -> float | None:
    """Scale of one magnitude word as written (any case, inner space or no-break space).

    None for an unknown word and for an ambiguous one (``AMBIGUOUS_WORDS``).
    """
    entry = _entry(word)
    return entry[0] if entry and _key(word) not in AMBIGUOUS_WORDS else None


def normalize_written_number(text: str, *, decimal_comma: bool) -> str | None:
    """The number written before a magnitude word, as a plain decimal string ("5,96" -> "5.96").

    Grouping is removed and the decimal mark becomes a point; written decimal places are kept
    ("5,90" -> "5.90"). None when the number cannot be read safely. ``decimal_comma`` is the
    convention of the word that follows (see the module docstring).
    """
    s = (text or "").strip()
    if " " in s and not decimal_comma:
        # English does not group thousands with a plain space; "Top 5 234 million" is two numbers.
        return None
    s = s.replace("\u00a0", " ").replace("\u202f", " ")
    sign = ""
    if s[:1] in ("-", "\u2212"):
        sign, s = "-", s[1:]
    elif s[:1] == "+":
        s = s[1:]
    if not s:
        return None
    if " " in s:
        # A space groups thousands (French); the part after a comma or point is the decimal part.
        m = _SPACE_GROUPED_RE.fullmatch(s)
        if not m:
            return None
        return sign + m[1].replace(" ", "") + (f".{m[2]}" if m[2] else "")
    dots, commas = s.count("."), s.count(",")
    if not dots and not commas:
        return sign + s if _ASCII_DIGITS_RE.fullmatch(s) else None
    if dots and commas:
        # Both separators: the last one is the decimal mark, the other groups thousands.
        decimal = "." if s.rfind(".") > s.rfind(",") else ","
        group = "," if decimal == "." else "."
        whole, _, fraction = s.rpartition(decimal)
        groups = whole.split(group)
        if not _valid_groups(groups) or not _ASCII_DIGITS_RE.fullmatch(fraction):
            return None
        return sign + "".join(groups) + "." + fraction
    sep = "." if dots else ","
    parts = s.split(sep)
    if not all(_ASCII_DIGITS_RE.fullmatch(p) for p in parts):
        return None
    if len(parts) > 2:
        # A repeated separator groups thousands.
        return sign + "".join(parts) if _valid_groups(parts) else None
    head, tail = parts
    if len(tail) != 3 or len(head) > 3:
        # Only a decimal mark fits: a thousands group has exactly three digits after at most three.
        return f"{sign}{head}.{tail}"
    # One separator before exactly three digits: thousands in one convention, decimals in the other.
    if decimal_comma:
        return None
    return sign + (head + tail if sep == "," else f"{head}.{tail}")


def _valid_groups(groups: list[str]) -> bool:
    return (
        len(groups) >= 2 and 1 <= len(groups[0]) <= 3 and all(len(g) == 3 for g in groups[1:]) and all(_ASCII_DIGITS_RE.fullmatch(g) for g in groups)
    )


def amount_value(number: str, word: str) -> float | None:
    """``number`` written before the magnitude ``word``, scaled; None when unreadable."""
    entry = _entry(word)
    if entry is None or _key(word) in AMBIGUOUS_WORDS:
        return None
    plain = normalize_written_number(number, decimal_comma=entry[1])
    return None if plain is None else float(plain) * entry[0]


@dataclass(frozen=True, slots=True)
class WordAmount:
    """One amount written with a magnitude word, such as ``967 million`` or ``5,96 Mrd.``."""

    start: int  # Start of the sign or the number.
    end: int  # End of the magnitude word.
    number_text: str  # The number as written, sign included.
    word: str  # The magnitude word as written.
    plain_number: str | None  # The number as a plain decimal ("5.96" for "5,96"); None when unreadable.
    scale: float  # The word's scale (1e9 for "Mrd.").

    @property
    def written(self) -> float | None:
        """The number itself (5.96 for "5,96 Mrd."), None when unreadable."""
        return None if self.plain_number is None else float(self.plain_number)

    @property
    def value(self) -> float | None:
        """The amount (5.96e9 for "5,96 Mrd."), None when unreadable."""
        return None if self.plain_number is None else float(self.plain_number) * self.scale


def iter_word_amounts(text: str) -> Iterator[WordAmount]:
    """Every amount in ``text`` written as a number followed by a magnitude word."""
    for m in _AMOUNT_RE.finditer(text or ""):
        entry = _entry(m.group("word"))
        if entry is None:  # pragma: no cover - the regex only admits table words
            continue
        number_text = (m.group("sign") or "") + m.group("number")
        yield WordAmount(
            start=m.start(),
            end=m.end(),
            number_text=number_text,
            word=m.group("word"),
            plain_number=None if _key(m.group("word")) in AMBIGUOUS_WORDS else normalize_written_number(number_text, decimal_comma=entry[1]),
            scale=entry[0],
        )


def magnitude_word_at(text: str, pos: int) -> tuple[str, float] | None:
    """The magnitude word starting at ``pos`` after optional spaces, with its scale, or None."""
    i = pos
    while i < len(text) and text[i] in _SPACES:
        i += 1
    m = _WORD_RE.match(text, i)
    if not m:
        return None
    scale = word_scale(m.group(0))
    return (m.group(0), scale) if scale is not None else None
