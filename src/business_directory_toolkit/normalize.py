"""Turn raw Google Maps results into clean business records."""

import math
import re
import unicodedata
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from typing import Any

import phonenumbers

from .config import City, Tile

_MAX_TITLE = 60
_BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz"
_COMBINING = re.compile(r"[\u0300-\u036f]")
_ATTRIBUTE_GROUPS = {
    "accessibility": "accessibility",
    "payments": "payments",
    "service options": "services",
}


@dataclass(frozen=True)
class Phone:
    e164: str
    kind: str


def normalize_phone(raw: str | None, region: str) -> Phone | None:
    """Convert a local number to E.164, or None if it is unusable or foreign."""
    if not raw or not raw.strip():
        return None
    try:
        number = phonenumbers.parse(raw, region)
    except phonenumbers.NumberParseException:
        return None
    # A foreign number is dropped, not forced into this region, which would
    # publish a different and wrong number.
    if (
        not phonenumbers.is_valid_number(number)
        or phonenumbers.region_code_for_number(number) != region
    ):
        return None
    kinds = {
        phonenumbers.PhoneNumberType.MOBILE: "mobile",
        phonenumbers.PhoneNumberType.FIXED_LINE: "landline",
    }
    return Phone(
        e164=phonenumbers.format_number(number, phonenumbers.PhoneNumberFormat.E164),
        kind=kinds.get(phonenumbers.number_type(number), "unknown"),
    )


def fold(text: str) -> str:
    """Lowercase and strip accents: "Trèsind" becomes "tresind"."""
    return _COMBINING.sub("", unicodedata.normalize("NFKD", text)).lower()


def _hyphenate(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text).strip("-")


def _short_hash(text: str) -> str:
    """32-bit FNV-1a in base 36. Slugs end up in URLs, so this must never change."""
    value = 0x811C9DC5
    for char in text:
        value = ((value ^ ord(char)) * 0x01000193) & 0xFFFFFFFF
    digits = ""
    while value:
        value, digit = divmod(value, 36)
        digits = _BASE36[digit] + digits
    return digits.rjust(6, "0")[-6:]


def to_slug(title: str, place_id: str) -> str:
    """A readable slug with a stable suffix, since chains share one name."""
    readable = _hyphenate(re.sub(r"['’`]", "", fold(title)))[:_MAX_TITLE].rstrip("-")
    return f"{readable or 'business'}-{_short_hash(place_id)}"


def in_city(record: dict[str, Any], city: City) -> bool:
    """Whether a listing belongs to the city.

    The engine's own city name decides. Neighbouring cities often share one
    built-up area, so a box that holds one city also holds part of the next;
    boxes only catch a listing whose name is plainly wrong.
    """
    name = record.get("city")
    if record.get("country_code") != city.country_code or not name:
        return False
    # The engine returns both "Dubai" and "Dubai - United Arab Emirates".
    if name.split(" - ")[0].strip().lower() not in city.city_names:
        return False
    point = _coordinates(record)
    if point is None or not city.bounding_boxes:
        return True
    lat, lng = point
    return any(
        box.min_lat <= lat <= box.max_lat and box.min_lng <= lng <= box.max_lng
        for box in city.bounding_boxes
    )


def _coordinates(record: dict[str, Any]) -> tuple[float, float] | None:
    gps = record.get("gps_coordinates")
    if not gps:
        return None
    lat, lng = gps.get("latitude"), gps.get("longitude")
    return None if lat is None or lng is None else (lat, lng)


def nearest_tile(lat: float, lng: float, tiles: Sequence[Tile]) -> str:
    # A degree of longitude gets shorter away from the equator.
    scale = math.cos(math.radians(lat))
    return min(tiles, key=lambda t: (t.lat - lat) ** 2 + ((t.lng - lng) * scale) ** 2).id


def _area(record: dict[str, Any], city: City) -> str:
    # Coordinates, not the query: over a full crawl, 52% of businesses sat
    # closer to a different tile than the one whose query found them.
    if point := _coordinates(record):
        return nearest_tile(*point, city.tiles)
    tile_id = (record.get("_source") or {}).get("tileId")
    return next((tile.id for tile in city.tiles if tile.id == tile_id), city.id)


def _attributes(extensions: Any) -> dict[str, list[str]]:
    found: dict[str, dict[str, None]] = {}
    for group in extensions if isinstance(extensions, list) else []:
        if not isinstance(group, dict):
            continue
        name = _ATTRIBUTE_GROUPS.get(str(group.get("title")).lower())
        items = group.get("items")
        if not name or not isinstance(items, list):
            continue
        for item in items:
            label = item.get("title") if isinstance(item, dict) else None
            if isinstance(label, str) and label.strip():
                found.setdefault(name, {})[_hyphenate(fold(label))] = None
    return {name: list(labels) for name, labels in found.items()}


def to_business(record: dict[str, Any], city: City) -> dict[str, Any]:
    title = record.get("title") or ""
    types = record.get("types") or ([record["type"]] if record.get("type") else [])
    point = _coordinates(record)
    phone = normalize_phone(record.get("phone"), city.phone_region)
    business: dict[str, Any] = {
        "placeId": record["place_id"],
        "slug": to_slug(title, record["place_id"]),
        "title": title,
        "cityId": city.id,
        "area": _area(record, city),
        # `types` is alphabetical, so only `type` says which one is primary.
        "category": record.get("type") or (types[0] if types else None),
        "types": types,
        "query": (record.get("_source") or {}).get("q"),
        "address": record.get("address"),
        "lat": point[0] if point else None,
        "lng": point[1] if point else None,
        "phoneE164": phone.e164 if phone else None,
        "phoneRaw": record["phone"] if phone else None,
        "phoneType": phone.kind if phone else None,
        "website": record.get("website"),
        "domain": record.get("domain"),
        "rating": record.get("rating"),
        "reviews": record.get("reviews"),
        "openHours": record.get("open_hours"),
        "thumbnail": record.get("thumbnail"),
        "dataId": record.get("data_id"),
        **_attributes(record.get("extensions")),
    }
    return {key: value for key, value in business.items() if value is not None}


@dataclass
class Normalized:
    businesses: list[dict[str, Any]] = field(default_factory=list)
    duplicates: int = 0
    no_place_id: int = 0
    outside_city: int = 0


def to_businesses(records: Iterable[dict[str, Any]], city: City) -> Normalized:
    """Normalise a crawl, counting everything dropped so nothing goes missing quietly."""
    result = Normalized()
    seen: set[str] = set()
    for record in records:
        place_id = record.get("place_id")
        if not place_id:
            result.no_place_id += 1
        elif place_id in seen:
            result.duplicates += 1
        elif not in_city(record, city):
            result.outside_city += 1
        else:
            seen.add(place_id)
            result.businesses.append(to_business(record, city))
    return result
