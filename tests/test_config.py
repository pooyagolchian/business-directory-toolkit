import json
from pathlib import Path
from typing import Any

import pytest
from conftest import CITY_JSON

from business_directory_toolkit.config import (
    ConfigError,
    available_cities,
    load_city,
    parse_city,
    template,
)


def test_every_bundled_city_is_valid() -> None:
    assert "dubai" in available_cities()
    assert "_template" not in available_cities()
    for city_id in available_cities():
        assert load_city(city_id).id == city_id


def test_the_template_is_itself_a_valid_config() -> None:
    assert parse_city(template(), "_template").id == "example"


def test_loads_a_config_from_a_path(tmp_path: Path) -> None:
    path = tmp_path / "testville.json"
    path.write_text(CITY_JSON, encoding="utf-8")
    assert load_city(str(path)).name == "Testville"


def test_a_file_name_that_disagrees_with_the_id_is_refused(tmp_path: Path) -> None:
    path = tmp_path / "copied.json"
    path.write_text(CITY_JSON, encoding="utf-8")
    with pytest.raises(ConfigError, match="must match"):
        load_city(str(path))


def test_unknown_city_lists_the_available_ones() -> None:
    with pytest.raises(ConfigError, match="dubai"):
        load_city("atlantis")


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"id": "../../etc"}, "id"),
        ({"countryCode": "gb"}, "countryCode"),
        ({"phoneRegion": "ZZ"}, "phoneRegion"),
        ({"cityNames": []}, "cityNames"),
        ({"boundingBoxes": [{"minLat": 2, "maxLat": 1, "minLng": 0, "maxLng": 1}]}, "minLat"),
        ({"tiles": []}, "tiles"),
        ({"categories": []}, "categories"),
        ({"categories": [{"q": "cafes", "tier": "brod"}]}, "tier"),
        ({"categories": [{"q": "a", "tier": "broad"}, {"q": "a", "tier": "niche"}]}, "duplicate"),
    ],
)
def test_malformed_configs_are_refused(change: dict[str, Any], message: str) -> None:
    with pytest.raises(ConfigError, match=message):
        parse_city(json.dumps(json.loads(CITY_JSON) | change), "testville")


@pytest.mark.parametrize(
    ("change", "message"),
    [
        # A density typo would otherwise drop the whole tile without a word.
        ({"density": "dens"}, "density"),
        # Tile ids become folder names in the raw archive.
        ({"id": "../escape"}, "id"),
        ({"lat": 91}, "lat"),
        ({"lat": True}, "lat"),
        ({"zoom": 15.5}, "zoom"),
    ],
)
def test_malformed_tiles_are_refused(change: dict[str, Any], message: str) -> None:
    raw = json.loads(CITY_JSON)
    raw["tiles"][0] |= change
    with pytest.raises(ConfigError, match=message):
        parse_city(json.dumps(raw), "testville")


def test_duplicate_tile_ids_are_refused() -> None:
    raw = json.loads(CITY_JSON)
    raw["tiles"][1]["id"] = "centre"
    with pytest.raises(ConfigError, match="duplicate tile"):
        parse_city(json.dumps(raw), "testville")
