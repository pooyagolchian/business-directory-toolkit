"""What people search for, from Google autocomplete.

A crawl shows how many cafes a city has, not whether anyone looks for one.
Autocomplete lists suggestions by popularity, so it shows that, and which
neighbourhoods people add to the query.
"""

from collections.abc import Sequence
from typing import Any

from .config import City, Tile


def seed_for(category: str, city: City) -> str:
    return f"{category.lower()} in {city.name.lower()}"


def autocomplete_params(seed: str, gl: str) -> dict[str, str]:
    return {"engine": "google_autocomplete", "q": seed, "gl": gl, "hl": "en"}


def suggestions_from(response: dict[str, Any]) -> list[str]:
    items = response.get("suggestions") or []
    return [item["value"] for item in items if isinstance(item.get("value"), str)]


def match_area(query: str, tiles: Sequence[Tile]) -> str | None:
    """The tile a query names. The longest name wins, so "Dubai Marina" beats "Dubai"."""
    query = query.lower()
    named = [tile for tile in tiles if tile.name.lower() in query]
    return max(named, key=lambda tile: len(tile.name)).id if named else None


def build_demand(category: str, city: City, queries: Sequence[str]) -> dict[str, Any]:
    suggestions: list[dict[str, Any]] = []
    for rank, query in enumerate(queries):
        suggestion: dict[str, Any] = {"query": query, "rank": rank}
        if area := match_area(query, city.tiles):
            suggestion["area"] = area
        suggestions.append(suggestion)
    areas = dict.fromkeys(s["area"] for s in suggestions if "area" in s)
    return {
        "category": category,
        "seed": seed_for(category, city),
        "suggestions": suggestions,
        "areasInDemand": list(areas),
    }
