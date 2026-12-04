"""Read the small, fixed-format Team member import template."""

from __future__ import annotations

import csv
import io
import re
from collections.abc import Iterator
from contextlib import closing
from dataclasses import dataclass
from zipfile import BadZipFile, ZipFile

import openpyxl
from bowhead_core._email_utils import normalize_email
from bowhead_core.space_governance import normalize_space_name
from openpyxl.utils.exceptions import InvalidFileException

MAX_BYTES = 2 * 1024 * 1024
MAX_ROWS = 100
EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$")
_FIELDS = ("email", "nickname", "space")
_TEMPLATE_HEADERS = {
    "en-US": ("Email", "Nickname", "Space"),
    "zh-CN": ("邮箱", "昵称", "空间"),
    "de-DE": ("E-Mail", "Anzeigename", "Bereich"),
    "fr-FR": ("Adresse e-mail", "Nom affiché", "Espace"),
    "es-ES": ("Correo electrónico", "Nombre visible", "Espacio"),
}
_HEADERS = {label.casefold(): key for labels in _TEMPLATE_HEADERS.values() for key, label in zip(_FIELDS, labels, strict=True)}


class MemberImportError(ValueError):
    """An actionable file-level validation error."""


@dataclass(frozen=True)
class ImportSpace:
    name: str
    key: str
    error: str | None


@dataclass(frozen=True)
class ImportRow:
    line: int
    email: str
    nickname: str | None
    space: str
    spaces: tuple[ImportSpace, ...]
    literal_space: ImportSpace | None
    error: str | None
    nickname_invalid: bool


def build_import_template(file_format: str, locale: str) -> bytes:
    headers = _TEMPLATE_HEADERS.get(locale, _TEMPLATE_HEADERS["en-US"])
    if file_format == "csv":
        output = io.StringIO(newline="")
        csv.writer(output).writerow(headers)
        return output.getvalue().encode("utf-8-sig")
    workbook = openpyxl.Workbook()
    try:
        sheet = workbook.active
        assert sheet is not None
        for column, width in (("A", 32), ("B", 24), ("C", 40)):
            dimension = sheet.column_dimensions[column]
            dimension.number_format = "@"
            dimension.width = width
        sheet.append(headers)
        xlsx = io.BytesIO()
        workbook.save(xlsx)
        return xlsx.getvalue()
    finally:
        workbook.close()


def _excel_rows(data: bytes) -> Iterator[tuple[object, ...]]:
    with ZipFile(io.BytesIO(data)) as archive:
        if sum(item.file_size for item in archive.infolist()) > 16 * MAX_BYTES:
            raise MemberImportError("file_size")
    workbook = openpyxl.load_workbook(io.BytesIO(data), read_only=True, keep_links=False)
    try:
        if workbook.worksheets:
            sheet = workbook.worksheets[0]
            sheet.reset_dimensions()
            for row in sheet.iter_rows(max_col=32):
                yield tuple(cell.value if cell.data_type != "f" else "\x00" for cell in row)
    finally:
        workbook.close()


def _text(value: object) -> str:
    return "" if value is None else str(value).strip()


def _import_space(name: str) -> ImportSpace:
    if "\x00" in name or len(name) > 120:
        return ImportSpace(name[:120].replace("\x00", ""), "", "field_length")
    return ImportSpace(name, normalize_space_name(name)[1], None)


def _read_rows(rows: Iterator[tuple[object, ...] | list[str]]) -> list[ImportRow]:
    header = [_text(value).casefold() for value in next(rows, ())]
    columns: dict[str, int] = {}
    for index, label in enumerate(header):
        if label not in _HEADERS:
            if label:
                raise MemberImportError("headers")
            continue
        key = _HEADERS[label]
        if key in columns:
            raise MemberImportError("headers")
        columns[key] = index
    if "email" not in columns:
        raise MemberImportError("headers")

    result = []
    space_bytes = 0
    for line, row in enumerate(rows, 2):
        if line > 1001:
            raise MemberImportError("row_limit")
        values = [_text(value) for value in row]
        if not any(values):
            continue
        if len(result) == MAX_ROWS:
            raise MemberImportError("row_limit")
        cells = {key: values[index] if index < len(values) else "" for key, index in columns.items()}
        email = normalize_email(cells["email"])
        nickname = cells.get("nickname") or None
        space = cells.get("space", "")
        # Shared Excel strings can expand across rows without increasing the workbook's ZIP size.
        space_bytes += len(space.encode("utf-8"))
        if space_bytes > MAX_BYTES:
            raise MemberImportError("space_data_size")
        spaces: tuple[ImportSpace, ...] = ()
        literal_space = None
        if space:
            full_name = _import_space(space)
            names = [name for part in re.split("[;；]", space) if (name := part.strip())] if "\x00" not in space else []
            if names and names != [space]:
                spaces = tuple(_import_space(name) for name in dict.fromkeys(names))
                literal_space = full_name if full_name.key else None
            else:
                spaces = (full_name,)
        nickname_invalid = nickname is not None and ("\x00" in nickname or len(nickname) > 120)
        error = None
        if len(email) > 254 or not EMAIL_RE.fullmatch(email):
            error = "invalid_email"
        elif any(cell for index, cell in enumerate(values) if index not in columns.values()):
            error = "extra_values"
        result.append(ImportRow(line, email[:254], nickname, space[:120].replace("\x00", ""), spaces, literal_space, error, nickname_invalid))
    if not result:
        raise MemberImportError("empty")
    return result


def read_import_rows(data: bytes, file_format: str) -> list[ImportRow]:
    try:
        if file_format == "csv":
            return _read_rows(csv.reader(io.StringIO(data.decode("utf-8-sig"), newline=""), strict=True))
        with closing(_excel_rows(data)) as rows:
            return _read_rows(rows)
    except MemberImportError:
        raise
    except (
        BadZipFile,
        InvalidFileException,
        UnicodeError,
        csv.Error,
        ValueError,
        KeyError,
        OSError,
        SyntaxError,
        RuntimeError,
        NotImplementedError,
    ) as exc:
        raise MemberImportError("file_invalid") from exc
