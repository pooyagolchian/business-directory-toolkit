"""Filter businesses and write them as CSV, JSON or NDJSON."""

import json
import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, TextIO

FORMATS = ("csv", "json", "ndjson")

COLUMNS = (
    "placeId",
    "title",
    "category",
    "types",
    "query",
    "area",
    "address",
    "phoneE164",
    "phoneRaw",
    "phoneType",
    "website",
    "domain",
    "rating",
    "reviews",
    "lat",
    "lng",
    "accessibility",
    "payments",
    "services",
    "slug",
)

# Spreadsheets run cells that start like this as formulas, and listing titles
# are written by whoever owns the business.
_FORMULA = re.compile(r"[=+\-@\t\r]")
# Digits and phone punctuation cannot call a function, so coordinates and
# international numbers stay as they are.
_PLAIN_NUMBER = re.compile(r"[+-]?[\d\s().-]*\d[\d\s().-]*")


def csv_cell(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, list):
        text = "; ".join(str(item) for item in value)
    elif isinstance(value, float) and value.is_integer():
        text = str(int(value))
    else:
        text = str(value)
    if _FORMULA.match(text) and not _PLAIN_NUMBER.fullmatch(text):
        text = f"'{text}"
    if re.search(r'[",\r\n]', text):
        return '"' + text.replace('"', '""') + '"'
    return text


def write(businesses: Sequence[dict[str, Any]], fmt: str, out: TextIO) -> None:
    if fmt == "json":
        out.write(json.dumps(businesses, ensure_ascii=False, indent=2) + "\n")
    elif fmt == "ndjson":
        for business in businesses:
            out.write(json.dumps(business, ensure_ascii=False) + "\n")
    else:
        # Excel on Windows only reads the file as UTF-8 with this mark at the start.
        out.write("\ufeff" + ",".join(COLUMNS) + "\n")
        for business in businesses:
            out.write(",".join(csv_cell(business.get(column)) for column in COLUMNS) + "\n")


def parse_suppressions(text: str) -> frozenset[str]:
    """Read a JSON array of place_ids to leave out, such as removal requests."""
    try:
        value = json.loads(text)
    except ValueError as error:
        raise ValueError(f"The suppression list is not valid JSON: {error}") from error
    if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
        raise ValueError("The suppression list must be a JSON array of place_id strings.")
    return frozenset(item.strip() for item in value if item.strip())


@dataclass(frozen=True)
class Selection:
    kept: list[dict[str, Any]]
    withheld: int


def select(
    businesses: Sequence[dict[str, Any]],
    *,
    category: str | None = None,
    area: str | None = None,
    suppressed: frozenset[str] = frozenset(),
) -> Selection:
    allowed = [b for b in businesses if b["placeId"] not in suppressed]
    kept = [
        b
        for b in allowed
        if (category is None or category.lower() in _category_names(b))
        and (area is None or b["area"] == area.lower())
    ]
    return Selection(kept, withheld=len(businesses) - len(allowed))


def _category_names(business: dict[str, Any]) -> set[str]:
    names = [business.get("category"), business.get("query"), *business.get("types", [])]
    return {name.lower() for name in names if name}
