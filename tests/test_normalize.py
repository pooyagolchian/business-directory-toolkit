from collections.abc import Callable
from typing import Any

import pytest

from business_directory_toolkit.config import City
from business_directory_toolkit.normalize import (
    in_city,
    nearest_tile,
    normalize_phone,
    to_businesses,
    to_slug,
)

Listing = Callable[..., dict[str, Any]]


def test_phone_numbers_become_e164() -> None:
    phone = normalize_phone("020 7946 0958", "GB")
    assert phone is not None
    assert (phone.e164, phone.kind) == ("+442079460958", "landline")
    mobile = normalize_phone("050 123 4567", "AE")
    assert mobile is not None
    assert (mobile.e164, mobile.kind) == ("+971501234567", "mobile")


@pytest.mark.parametrize("raw", [None, "", "  ", "call us", "+44 20 7946 0958"])
def test_unusable_or_foreign_numbers_are_dropped(raw: str | None) -> None:
    assert normalize_phone(raw, "AE") is None


def test_slugs_are_readable_and_stable() -> None:
    assert to_slug("Trèsind O'lio مطعم - Dubai", "abc").startswith("tresind-olio-dubai-")
    assert to_slug("مطعم", "abc").startswith("business-")
    assert to_slug("Same", "a") != to_slug("Same", "b")
    assert len(to_slug("x" * 200, "abc")) == 60 + 7


def test_city_filter(city: City, listing: Listing) -> None:
    assert in_city(listing(), city)
    assert in_city(listing(city="Testville - United Kingdom"), city)
    assert in_city(listing(gps_coordinates=None), city)
    assert not in_city(listing(city="Othertown"), city)
    assert not in_city(listing(city=None), city)
    assert not in_city(listing(country_code="FR"), city)
    assert not in_city(listing(gps_coordinates={"latitude": 40.0, "longitude": 0.0}), city)


def test_area_comes_from_coordinates_not_from_the_query(city: City, listing: Listing) -> None:
    assert nearest_tile(51.88, 0.45, city.tiles) == "edge"
    record = listing(
        gps_coordinates={"latitude": 51.88, "longitude": 0.45}, _source={"tileId": "centre"}
    )
    assert to_businesses([record], city).businesses[0]["area"] == "edge"


def test_without_coordinates_the_area_is_the_tile_that_found_it(
    city: City, listing: Listing
) -> None:
    record = listing(gps_coordinates=None, _source={"tileId": "edge"})
    assert to_businesses([record], city).businesses[0]["area"] == "edge"


def test_normalising_reports_what_it_dropped(city: City, listing: Listing) -> None:
    result = to_businesses(
        [listing("a"), listing("a"), listing(None), listing("b", city="Othertown")], city
    )
    assert [b["placeId"] for b in result.businesses] == ["a"]
    assert (result.duplicates, result.no_place_id, result.outside_city) == (1, 1, 1)


def test_attributes_are_grouped(city: City, listing: Listing) -> None:
    extensions = [
        {"title": "Accessibility", "items": [{"title": "Wheelchair accessible entrance"}]},
        {"title": "Payments", "items": [{"title": "Credit cards"}, {"title": "Credit cards"}]},
        {"title": "Atmosphere", "items": [{"title": "Cosy"}]},
        "unexpected",
    ]
    business = to_businesses([listing(extensions=extensions)], city).businesses[0]
    assert business["accessibility"] == ["wheelchair-accessible-entrance"]
    assert business["payments"] == ["credit-cards"]
    assert "services" not in business
