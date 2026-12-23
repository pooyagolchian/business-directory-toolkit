import pytest

from business_directory_toolkit.config import City, load_city
from business_directory_toolkit.plan import build_plan


def test_page_depth_follows_density_and_tier(city: City) -> None:
    plan = build_plan(city.tiles, city.categories)
    assert [(j.tile_id, j.q, j.max_pages) for j in plan.jobs] == [
        ("centre", "cafes", 5),
        ("centre", "hotels", 3),
        ("centre", "law firms", 1),
        ("edge", "cafes", 1),
    ]
    assert plan.initial_requests == 4
    assert plan.max_requests == 10


# Request counts from the original TypeScript planner. A change here changes
# what a crawl costs, so it has to be deliberate.
@pytest.mark.parametrize(
    ("city_id", "initial", "worst"),
    [
        ("abu-dhabi", 760, 1920),
        ("ajman", 680, 1720),
        ("dubai", 1250, 3170),
        ("fujairah", 113, 288),
        ("ras-al-khaimah", 257, 600),
        ("sharjah", 790, 1990),
        ("umm-al-quwain", 147, 364),
    ],
)
def test_bundled_city_costs(city_id: str, initial: int, worst: int) -> None:
    city = load_city(city_id)
    plan = build_plan(city.tiles, city.categories)
    assert (plan.initial_requests, plan.max_requests) == (initial, worst)
