"""City configs. A city is data, not code: one JSON file per city.

Validation is strict because most mistakes here are silent. A misspelt density
would plan zero pages for that tile, and a wrong country code would reject
every listing, in both cases after the credits were spent.
"""

import json
import re
from dataclasses import dataclass
from importlib.resources import files
from importlib.resources.abc import Traversable
from pathlib import Path
from typing import Any

import phonenumbers

DENSITIES = ("dense", "medium", "sparse")
TIERS = ("broad", "standard", "niche")

# Ids become file and folder names, so they must never contain a path separator.
_ID = re.compile(r"[a-z0-9-]+")
_MAX_ZOOM = 21


class ConfigError(ValueError):
    """A city config that cannot be used, with a message meant for the user."""


@dataclass(frozen=True)
class Tile:
    id: str
    name: str
    lat: float
    lng: float
    zoom: int
    density: str


@dataclass(frozen=True)
class Category:
    q: str
    tier: str


@dataclass(frozen=True)
class BoundingBox:
    min_lat: float
    max_lat: float
    min_lng: float
    max_lng: float


@dataclass(frozen=True)
class City:
    id: str
    name: str
    country_code: str
    phone_region: str
    city_names: tuple[str, ...]
    bounding_boxes: tuple[BoundingBox, ...]
    tiles: tuple[Tile, ...]
    categories: tuple[Category, ...]
    verification: dict[str, Any] | None = None


def _bundled() -> Traversable:
    return files(__package__).joinpath("cities")


def template() -> str:
    return _bundled().joinpath("_template.json").read_text(encoding="utf-8")


def available_cities() -> list[str]:
    names = (entry.name for entry in _bundled().iterdir())
    return sorted(n[:-5] for n in names if n.endswith(".json") and not n.startswith("_"))


def load_city(ref: str) -> City:
    """Load a bundled city by id, or any config by the path to its .json file."""
    if ref.endswith(".json"):
        path = Path(ref)
        expected = path.stem
        try:
            text = path.read_text(encoding="utf-8")
        except OSError as error:
            raise ConfigError(f"Cannot read {ref}: {error.strerror or error}.") from error
    else:
        expected = ref
        if ref not in available_cities():
            raise ConfigError(
                f'No bundled city "{ref}". Available: {", ".join(available_cities())}. '
                "For your own city, pass the path to its .json file "
                "(start from `bdt cities --template`)."
            )
        text = _bundled().joinpath(f"{ref}.json").read_text(encoding="utf-8")

    city = parse_city(text, ref)
    # The id names every output file. A copied config that kept its old id
    # would overwrite another city's records.
    if city.id != expected:
        raise ConfigError(f'{ref} declares id "{city.id}"; the file name and the id must match.')
    return city


def parse_city(text: str, source: str) -> City:
    try:
        raw = json.loads(text)
    except json.JSONDecodeError as error:
        raise ConfigError(f"{source}: not valid JSON: {error}") from error
    return _Parser(source).city(raw)


class _Parser:
    def __init__(self, source: str) -> None:
        self.source = source

    def fail(self, message: str) -> ConfigError:
        return ConfigError(f"{self.source}: {message}")

    def record(self, value: Any, where: str) -> dict[str, Any]:
        if not isinstance(value, dict):
            raise self.fail(f"{where} must be an object")
        return value

    def items(self, value: Any, where: str, *, allow_empty: bool = False) -> list[Any]:
        if not isinstance(value, list) or not (value or allow_empty):
            raise self.fail(f"{where} must be {'an' if allow_empty else 'a non-empty'} array")
        return value

    def text(self, value: Any, where: str) -> str:
        if not isinstance(value, str) or not value.strip():
            raise self.fail(f"{where} must be a non-empty string; got {value!r}")
        return value

    def identifier(self, value: Any, where: str) -> str:
        text = self.text(value, where)
        if not _ID.fullmatch(text):
            raise self.fail(f"{where} may only use a-z, 0-9 and -; got {value!r}")
        return text

    def coordinate(self, value: Any, where: str, limit: int) -> float:
        # bool is an int in Python, and `true` is never a latitude.
        if isinstance(value, bool) or not isinstance(value, int | float):
            raise self.fail(f"{where} must be a number; got {value!r}")
        if not -limit <= value <= limit:
            raise self.fail(f"{where} is {value}, outside +/-{limit}")
        return value

    def choice(self, value: Any, where: str, allowed: tuple[str, ...]) -> str:
        if value not in allowed:
            raise self.fail(f"{where} is {value!r}; expected one of {', '.join(allowed)}")
        return str(value)

    def city(self, value: Any) -> City:
        raw = self.record(value, "the config")
        country = raw.get("countryCode")
        if not isinstance(country, str) or not re.fullmatch(r"[A-Z]{2}", country):
            raise self.fail(f'countryCode must be a two-letter code like "PT"; got {country!r}')
        region = raw.get("phoneRegion")
        if region not in phonenumbers.SUPPORTED_REGIONS:
            raise self.fail(f"phoneRegion {region!r} is not a region phonenumbers recognises")

        names = self.items(raw.get("cityNames"), "cityNames")
        boxes = self.items(raw.get("boundingBoxes"), "boundingBoxes", allow_empty=True)
        verification = raw.get("verification")
        return City(
            id=self.identifier(raw.get("id"), "id"),
            name=self.text(raw.get("name"), "name"),
            country_code=country,
            phone_region=region,
            city_names=tuple(self.text(n, "every cityNames entry").lower() for n in names),
            bounding_boxes=tuple(self.box(b, i) for i, b in enumerate(boxes, 1)),
            tiles=self.tiles(raw.get("tiles")),
            categories=self.categories(raw.get("categories")),
            verification=(
                None if verification is None else self.record(verification, "verification")
            ),
        )

    def box(self, value: Any, number: int) -> BoundingBox:
        where = f"bounding box {number}"
        raw = self.record(value, where)
        box = BoundingBox(
            min_lat=self.coordinate(raw.get("minLat"), f"{where} minLat", 90),
            max_lat=self.coordinate(raw.get("maxLat"), f"{where} maxLat", 90),
            min_lng=self.coordinate(raw.get("minLng"), f"{where} minLng", 180),
            max_lng=self.coordinate(raw.get("maxLng"), f"{where} maxLng", 180),
        )
        # An inverted box matches nothing, which looks like a city with no businesses.
        if box.min_lat >= box.max_lat:
            raise self.fail(f"{where} has minLat at or above maxLat")
        if box.min_lng >= box.max_lng:
            raise self.fail(f"{where} has minLng at or above maxLng")
        return box

    def tiles(self, value: Any) -> tuple[Tile, ...]:
        tiles: dict[str, Tile] = {}
        for number, item in enumerate(self.items(value, "tiles"), 1):
            raw = self.record(item, f"tile {number}")
            tile_id = self.identifier(raw.get("id"), f"tile {number} id")
            where = f'tile "{tile_id}"'
            if tile_id in tiles:
                raise self.fail(f'duplicate tile id "{tile_id}"')
            zoom = raw.get("zoom")
            if isinstance(zoom, bool) or not isinstance(zoom, int) or not 0 <= zoom <= _MAX_ZOOM:
                raise self.fail(f"{where} zoom must be a whole number from 0 to {_MAX_ZOOM}")
            tiles[tile_id] = Tile(
                id=tile_id,
                name=self.text(raw.get("name"), f"{where} name"),
                lat=self.coordinate(raw.get("lat"), f"{where} lat", 90),
                lng=self.coordinate(raw.get("lng"), f"{where} lng", 180),
                zoom=zoom,
                density=self.choice(raw.get("density"), f"{where} density", DENSITIES),
            )
        return tuple(tiles.values())

    def categories(self, value: Any) -> tuple[Category, ...]:
        categories: dict[str, Category] = {}
        for number, item in enumerate(self.items(value, "categories"), 1):
            raw = self.record(item, f"category {number}")
            q = self.text(raw.get("q"), f"category {number} q")
            # A repeated query pays for every tile twice and finds nothing new.
            if q in categories:
                raise self.fail(f'duplicate category "{q}"')
            tier = self.choice(raw.get("tier"), f'category "{q}" tier', TIERS)
            categories[q] = Category(q=q, tier=tier)
        return tuple(categories.values())
