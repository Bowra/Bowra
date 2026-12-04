import csv
import io

import pytest
from bowhead_gateway.teams.member_import import MAX_BYTES, MAX_ROWS, MemberImportError, build_import_template, read_import_rows
from openpyxl import Workbook, load_workbook

pytestmark = pytest.mark.unit


def test_excel_import_reads_first_sheet_optional_columns_and_source_rows() -> None:
    workbook = Workbook()
    sheet = workbook.active
    assert sheet is not None
    sheet.append(["Space", "Email"])
    sheet.append([None, " First@t.com "])
    sheet.append([None, None])
    sheet.append(["People Space", "second@t.com"])
    sheet.append(["=A4", "third@t.com"])
    workbook.create_sheet().append(["Ignored"])
    output = io.BytesIO()
    workbook.save(output)

    rows = read_import_rows(output.getvalue(), "xlsx")
    assert [(row.line, row.email, row.nickname, [space.key for space in row.spaces], row.error) for row in rows[:2]] == [
        (2, "first@t.com", None, [], None),
        (4, "second@t.com", None, ["people space"], None),
    ]
    assert rows[2].spaces[0].error == "field_length" and rows[2].error is None


@pytest.mark.parametrize("file_format", ["csv", "xlsx"])
@pytest.mark.parametrize(
    ("locale", "headers"),
    [
        ("en-US", ("Email", "Nickname", "Space")),
        ("zh-CN", ("邮箱", "昵称", "空间")),
        ("de-DE", ("E-Mail", "Anzeigename", "Bereich")),
        ("fr-FR", ("Adresse e-mail", "Nom affiché", "Espace")),
        ("es-ES", ("Correo electrónico", "Nombre visible", "Espacio")),
        ("unsupported", ("Email", "Nickname", "Space")),
    ],
)
def test_localized_template_round_trips(file_format: str, locale: str, headers: tuple[str, ...]) -> None:
    template = build_import_template(file_format, locale)
    first = "A" * 100
    second = "B" * 100
    values = ("new@t.com", "New Member", f"{first}; {second}；C")
    if file_format == "csv":
        assert tuple(next(csv.reader(io.StringIO(template.decode("utf-8-sig"))))) == headers
        filled = template + (",".join(values) + "\r\n").encode()
    else:
        workbook = load_workbook(io.BytesIO(template))
        sheet = workbook.active
        assert sheet is not None
        assert tuple(cell.value for cell in sheet[1]) == headers
        assert [sheet.column_dimensions[column].number_format for column in ("A", "B", "C")] == ["@", "@", "@"]
        assert all(sheet.column_dimensions[column].width >= len(header) for column, header in zip("ABC", headers, strict=True))
        sheet.append(values)
        output = io.BytesIO()
        workbook.save(output)
        workbook.close()
        filled = output.getvalue()
    [row] = read_import_rows(filled, file_format)
    assert (row.email, row.nickname) == values[:2]
    assert [space.name for space in row.spaces] == [first, second, "C"]
    assert row.literal_space is None


def test_excel_import_rejects_excessive_expanded_space_text() -> None:
    workbook = Workbook()
    sheet = workbook.active
    assert sheet is not None
    sheet.append(["Email", "Space"])
    space_text = "A;" * 15_000
    for _ in range(MAX_BYTES // len(space_text) + 1):
        sheet.append(["member@t.com", space_text])
    output = io.BytesIO()
    workbook.save(output)
    workbook.close()
    assert output.tell() < MAX_BYTES
    with pytest.raises(MemberImportError, match="space_data_size"):
        read_import_rows(output.getvalue(), "xlsx")


@pytest.mark.parametrize(
    ("source", "file_format", "error"),
    [
        (b"Name\nAlice", "csv", "headers"),
        (b"Email\n", "csv", "empty"),
        (b"Email\n" + b"a@t.com\n" * (MAX_ROWS + 1), "csv", "row_limit"),
        (b"Not an Excel workbook", "xlsx", "file_invalid"),
    ],
)
def test_import_rejects_invalid_files(source: bytes, file_format: str, error: str) -> None:
    with pytest.raises(MemberImportError, match=error):
        read_import_rows(source, file_format)
