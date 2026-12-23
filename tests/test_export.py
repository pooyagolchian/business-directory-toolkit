import csv
import io
import json

import pytest

from business_directory_toolkit.export import csv_cell, parse_suppressions, select, write

ROWS = [
    {"placeId": "a", "title": "A, Ltd", "category": "Cafe", "types": ["Cafe"], "area": "centre"},
    {
        "placeId": "b",
        "title": "مقهى",
        "category": "Hotel",
        "types": ["Hotel", "Spa"],
        "area": "edge",
    },
]


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (None, ""),
        (4.0, "4"),
        (-0.1276, "-0.1276"),
        ("+44 20 7946 0958", "+44 20 7946 0958"),
        (["a", "b"], "a; b"),
        ('say "hi"', '"say ""hi"""'),
        # Owners write their own titles, so a formula must arrive as text.
        ('=HYPERLINK("http://x")', '"\'=HYPERLINK(""http://x"")"'),
        ("@SUM(A1)", "'@SUM(A1)"),
    ],
)
def test_csv_cells(value: object, expected: str) -> None:
    assert csv_cell(value) == expected


def test_csv_opens_in_excel_with_its_columns_aligned() -> None:
    out = io.StringIO()
    write(ROWS, "csv", out)
    text = out.getvalue()
    assert text.startswith("\ufeff")
    rows = list(csv.DictReader(io.StringIO(text.removeprefix("\ufeff"))))
    assert [r["title"] for r in rows] == ["A, Ltd", "مقهى"]


def test_json_and_ndjson_hold_the_same_rows() -> None:
    as_json, as_ndjson = io.StringIO(), io.StringIO()
    write(ROWS, "json", as_json)
    write(ROWS, "ndjson", as_ndjson)
    assert json.loads(as_json.getvalue()) == ROWS
    assert [json.loads(line) for line in as_ndjson.getvalue().splitlines()] == ROWS


def test_filters() -> None:
    assert [r["placeId"] for r in select(ROWS, category="spa").kept] == ["b"]
    assert [r["placeId"] for r in select(ROWS, area="CENTRE").kept] == ["a"]
    chosen = select(ROWS, suppressed=frozenset({"a"}))
    assert ([r["placeId"] for r in chosen.kept], chosen.withheld) == (["b"], 1)


@pytest.mark.parametrize("text", ["{}", "[1]", "nope"])
def test_a_malformed_suppression_list_stops_the_export(text: str) -> None:
    with pytest.raises(ValueError, match=r"[Ss]uppression"):
        parse_suppressions(text)
