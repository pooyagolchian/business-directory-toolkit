import socket
from collections.abc import Callable
from typing import Any, NoReturn

import pytest

from business_directory_toolkit.config import City, parse_city

CITY_JSON = """
{
  "id": "testville", "name": "Testville", "countryCode": "GB", "phoneRegion": "GB",
  "cityNames": ["Testville"],
  "boundingBoxes": [{"minLat": 51, "maxLat": 52, "minLng": -1, "maxLng": 1}],
  "tiles": [
    {"id": "centre", "name": "Centre", "lat": 51.5, "lng": 0.0, "zoom": 15, "density": "dense"},
    {"id": "edge", "name": "Edge End", "lat": 51.9, "lng": 0.5, "zoom": 13, "density": "sparse"}
  ],
  "categories": [
    {"q": "cafes", "tier": "broad"},
    {"q": "hotels", "tier": "standard"},
    {"q": "law firms", "tier": "niche"}
  ]
}
"""


@pytest.fixture(autouse=True)
def no_network(monkeypatch: pytest.MonkeyPatch) -> None:
    """A test that opens a socket could spend a credit, so none can."""

    def refuse(*_args: object, **_kwargs: object) -> NoReturn:
        raise AssertionError("tests must not use the network")

    monkeypatch.setattr(socket.socket, "connect", refuse)
    monkeypatch.setattr(socket, "create_connection", refuse)
    monkeypatch.delenv("SEARCH_API_KEY", raising=False)


@pytest.fixture
def city() -> City:
    return parse_city(CITY_JSON, "testville")


@pytest.fixture
def listing() -> Callable[..., dict[str, Any]]:
    def make(place_id: str | None = "place-1", **fields: Any) -> dict[str, Any]:
        record: dict[str, Any] = {
            "title": "Invented Cafe",
            "city": "Testville",
            "country_code": "GB",
            "gps_coordinates": {"latitude": 51.5, "longitude": 0.0},
            "type": "Cafe",
            "types": ["Cafe", "Coffee shop"],
        }
        if place_id is not None:
            record["place_id"] = place_id
        return record | fields

    return make
