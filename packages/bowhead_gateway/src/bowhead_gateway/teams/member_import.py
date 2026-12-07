"""Read the small, fixed-format Team member import template."""

from __future__ import annotations

import csv
import io
import re
from collections.abc import Iterator
from contextlib import closing, contextmanager
from dataclasses import dataclass, replace
from itertools import chain, islice
from typing import Any
from zipfile import BadZipFile, ZipFile

import openpyxl
from bowhead_core._email_utils import normalize_email
from bowhead_core.space_governance import normalize_space_name
from openpyxl.utils.exceptions import InvalidFileException

MAX_BYTES = 2 * 1024 * 1024
MAX_ROWS = 100
MAX_SOURCE_ROWS = 1000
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
_CHAT_HEADERS = {
    **_HEADERS,
    "邮箱地址": "email",
    "电子邮箱": "email",
    "email address": "email",
    "work email": "email",
    "用户名称": "nickname",
    "姓名": "nickname",
    "display name": "nickname",
    "full name": "nickname",
    "空间配置": "space",
    "空间名称": "space",
    "空间归属": "space",
    "space name": "space",
    "spaces": "space",
    "assigned spaces": "space",
}
_ACCOUNT_HEADERS = {"登录名", "用户名", "login name", "username"}
_FILE_ERRORS = (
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
)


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
    source_space: str
    sheet_name: str | None


@dataclass(frozen=True)
class ImportLayout:
    sheet: str | None
    header_line: int
    columns: dict[str, int]
    compact: bool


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


@contextmanager
def _excel_workbook(data: bytes):
    with ZipFile(io.BytesIO(data)) as archive:
        if sum(item.file_size for item in archive.infolist()) > 16 * MAX_BYTES:
            raise MemberImportError("file_size")
    workbook = openpyxl.load_workbook(io.BytesIO(data), read_only=True, keep_links=False)
    try:
        yield workbook
    finally:
        workbook.close()


def _excel_rows(data: bytes, sheet_name: str | None = None, selected: list[str] | None = None) -> Iterator[tuple[object, ...]]:
    with _excel_workbook(data) as workbook:
        if workbook.worksheets:
            sheet = workbook[sheet_name] if sheet_name else workbook.worksheets[0]
            if selected is not None:
                selected.append(sheet.title)
            sheet.reset_dimensions()
            for row in sheet.iter_rows(max_col=32):
                yield tuple(cell.value if cell.data_type != "f" else "\x00" for cell in row)


def _text(value: object) -> str:
    return "" if value is None else str(value).strip()


def _detect_header(rows, sheet: str | None, header_line: int | None, require_space: bool) -> ImportLayout | None:
    first, stop = (header_line, header_line) if header_line else (1, 20)
    for index, row in enumerate(islice(rows, first - 1, stop), first):
        headers = [_text(cell).casefold() for cell in row[:32]]
        recognized = [(field, col) for col, label in enumerate(headers, 1) if (field := _CHAT_HEADERS.get(label))]
        columns = dict(recognized)
        if "email" in columns and (not require_space or "space" in columns) and len(columns) == len(recognized):
            if any(any(col <= len(data_row) and _text(data_row[col - 1]) for col in columns.values()) for data_row in islice(rows, MAX_SOURCE_ROWS)):
                return ImportLayout(sheet, index, columns, all(label in _CHAT_HEADERS or label in _ACCOUNT_HEADERS for label in headers if label))
            return None
    return None


def detect_import_layouts(
    data: bytes, file_format: str, *, sheet_name: str | None, header_line: int | None, require_space: bool
) -> tuple[list[ImportLayout], list[str]]:
    """Return the best header matches without using cell values to infer membership."""
    try:
        if file_format == "csv":
            layout = _detect_header(_csv_rows(data), None, header_line, require_space)
            return ([layout] if layout else []), []
        with _excel_workbook(data) as workbook:
            sheets = [workbook[sheet_name]] if sheet_name else workbook.worksheets
            layouts = []
            for sheet in sheets:
                sheet.reset_dimensions()
                if layout := _detect_header(sheet.iter_rows(max_col=32, values_only=True), sheet.title, header_line, require_space):
                    layouts.append(layout)
            if not layouts:
                return [], [sheet.title for sheet in sheets]

            # A focused roster is stronger evidence than a broad system export with the same fields.
            def rank(layout):
                return "space" in layout.columns, layout.compact

            best = max(map(rank, layouts))
            return [layout for layout in layouts if rank(layout) == best], [sheet.title for sheet in sheets]
    except MemberImportError:
        raise
    except _FILE_ERRORS as exc:
        raise MemberImportError("file_invalid") from exc


def _import_space(name: str) -> ImportSpace:
    if "\x00" in name or len(name) > 120:
        return ImportSpace(name[:120].replace("\x00", ""), "", "field_length")
    return ImportSpace(name, normalize_space_name(name)[1], None)


def _read_rows(
    rows: Iterator[tuple[object, ...] | list[str]], *, first_data_line: int = 2, max_rows: int = MAX_ROWS, selected: list[str] | None = None
) -> list[ImportRow]:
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
    for line, row in enumerate(rows, first_data_line):
        if line > MAX_SOURCE_ROWS + 1:
            raise MemberImportError("row_limit")
        values = [_text(value) for value in row]
        if not any(values):
            continue
        if len(result) == max_rows:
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
        result.append(
            ImportRow(
                line,
                email[:254],
                nickname,
                space[:120].replace("\x00", ""),
                spaces,
                literal_space,
                error,
                nickname_invalid,
                space,
                selected[0] if selected else None,
            )
        )
    if not result:
        raise MemberImportError("empty")
    return result


def read_import_rows(
    data: bytes,
    file_format: str,
    *,
    columns: dict[str, int] | None = None,
    header_line: int = 1,
    sheet_name: str | None = None,
    space_columns: list[int] | None = None,
    space_separator: str | None = None,
    inspect: bool = False,
    max_rows: int = MAX_ROWS,
) -> list[ImportRow] | dict[str, Any]:
    selected: list[str] = []
    try:
        with closing(_excel_rows(data, sheet_name, selected) if file_format == "xlsx" else _csv_rows(data)) as rows:
            if inspect:
                remaining = islice(rows, header_line - 1, None)
                header = next(remaining, ())
                count = 0
                for line, row in enumerate(remaining, header_line + 1):
                    if line > MAX_SOURCE_ROWS + 1:
                        raise MemberImportError("row_limit")
                    if any(_text(value) for value in row):
                        count += 1
                return {
                    "columns": [_text(value)[:160] for value in header[:32]],
                    "source_records": count,
                    "batch_size": MAX_ROWS,
                    "source_sheet": selected[0] if selected else None,
                }
            if columns is None:
                if space_columns or space_separator:
                    raise MemberImportError("headers")
                return _read_rows(rows, max_rows=max_rows, selected=selected)
            if space_columns and (
                "space" in columns
                or len(set(space_columns)) != len(space_columns)
                or any(type(index) is not int or not 1 <= index <= 32 for index in space_columns)
                or set(space_columns).intersection(columns.values())
            ):
                raise MemberImportError("headers")
            if (
                "email" not in columns
                or set(columns) - set(_FIELDS)
                or len(set(columns.values())) != len(columns)
                or any(type(index) is not int or not 1 <= index <= 32 for index in columns.values())
                or not 1 <= header_line <= 100
            ):
                raise MemberImportError("headers")

            def mapped_row(row):
                values = [row[index - 1] if index <= len(row) else "" for index in columns.values()]
                if space_columns:
                    values.append(";".join(_text(row[index - 1]) for index in space_columns if index <= len(row)))
                if space_separator:
                    values[space_index] = _text(values[space_index]).replace(space_separator, ";")
                return values

            fields = [*columns, *(["space"] if space_columns else [])]
            if space_separator and "space" not in fields:
                raise MemberImportError("headers")
            space_index = fields.index("space") if "space" in fields else -1
            header = [_TEMPLATE_HEADERS["en-US"][_FIELDS.index(key)] for key in fields]
            mapped = (mapped_row(row) for row in islice(rows, header_line, None))
            return _read_rows(chain([header], mapped), first_data_line=header_line + 1, max_rows=max_rows, selected=selected)
    except MemberImportError:
        raise
    except _FILE_ERRORS as exc:
        raise MemberImportError("file_invalid") from exc


def _csv_rows(data: bytes) -> Iterator[list[str]]:
    yield from csv.reader(io.StringIO(data.decode("utf-8-sig"), newline=""), strict=True)


def map_import_spaces(rows: list[ImportRow], aliases: dict[str, list[str]]) -> list[ImportRow]:
    """Apply explicitly selected destination names without splitting their punctuation."""
    targets: dict[str, tuple[ImportSpace, ...]] = {}
    for label, names in aliases.items():
        if not label.strip():
            raise MemberImportError("space_mapping")
        key = normalize_space_name(label)[1]
        destinations = tuple(_import_space(name.strip()) for name in names if name.strip())
        if len(destinations) != len(names) or any(item.error for item in destinations) or (key in targets and targets[key] != destinations):
            raise MemberImportError("space_mapping")
        targets[key] = destinations

    mapped = []
    for row in rows:
        if row.error or not row.spaces:
            mapped.append(row)
            continue
        literal_key = row.literal_space.key if row.literal_space else ""
        if direct := targets.get(literal_key):
            spaces = direct
        elif any(space.key in targets for space in row.spaces):
            spaces = tuple(item for space in row.spaces for item in targets.get(space.key, (space,)))
        else:
            mapped.append(row)
            continue
        normalized = "; ".join(dict.fromkeys(space.name for space in spaces))
        mapped.append(replace(row, source_space=normalized, spaces=spaces, literal_space=None))
    return mapped


def export_member_batch(groups: list[list[ImportRow]], *, sheet_name: str | None) -> bytes:
    """Write a standard import worksheet and a separate source-row index."""
    from openpyxl.cell import WriteOnlyCell

    workbook = openpyxl.Workbook(write_only=True)
    try:
        members = workbook.create_sheet("Members")
        source = workbook.create_sheet("Source rows")
        members.append(_TEMPLATE_HEADERS["en-US"])
        source.append(("Batch row", "Worksheet", "Source rows"))
        for index, rows in enumerate(groups, 2):
            nicknames = {row.nickname for row in rows if row.nickname and not row.nickname_invalid}
            values = (
                rows[0].email,
                next(iter(nicknames)) if len(nicknames) == 1 and not any(row.nickname_invalid for row in rows) else "",
                "; ".join(dict.fromkeys(row.source_space for row in rows if row.source_space and "\x00" not in row.source_space)),
            )
            # Imported text may start with "=". The generated sheets contain only literal data.
            cells = [WriteOnlyCell(members, value=value) for value in values]
            for cell in cells:
                cell.data_type = "s"
            members.append(cells)
            sheet_cell = WriteOnlyCell(source, value=sheet_name or "")
            sheet_cell.data_type = "s"
            source.append((index, sheet_cell, ", ".join(str(row.line) for row in rows)))
        stream = io.BytesIO()
        workbook.save(stream)
        return stream.getvalue()
    finally:
        workbook.close()
