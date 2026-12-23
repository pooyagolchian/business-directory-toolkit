"""The crawl plan: which (tile, category) pairs to request, and how deep to page."""

from collections.abc import Sequence
from dataclasses import dataclass

from .config import Category, Tile

# Measured over a full crawl of Dubai: 1,400 requests found 15,246 businesses.
# A single query stream yields about 17.5 new results per request, but a
# business listed under several categories is returned once for each of them.
UNIQUE_PER_REQUEST = 10.9

# Pages per (density, tier). Never above 10: page 11 always comes back empty.
PAGE_CAP: dict[str, dict[str, int]] = {
    "dense": {"broad": 5, "standard": 3, "niche": 1},
    "medium": {"broad": 3, "standard": 2, "niche": 0},
    "sparse": {"broad": 1, "standard": 0, "niche": 0},
}


@dataclass(frozen=True)
class Job:
    tile_id: str
    lat: float
    lng: float
    zoom: int
    q: str
    max_pages: int


@dataclass(frozen=True)
class Plan:
    jobs: tuple[Job, ...]

    @property
    def initial_requests(self) -> int:
        """Requests that will certainly be made: page 1 of every job."""
        return len(self.jobs)

    @property
    def max_requests(self) -> int:
        """Requests if every job ran to its page cap."""
        return sum(job.max_pages for job in self.jobs)

    @property
    def estimated_businesses(self) -> int:
        return round(self.initial_requests * UNIQUE_PER_REQUEST)


def build_plan(tiles: Sequence[Tile], categories: Sequence[Category]) -> Plan:
    """Plan in config order, so the same config always gives the same crawl."""
    jobs = [
        Job(tile.id, tile.lat, tile.lng, tile.zoom, category.q, pages)
        for tile in tiles
        for category in categories
        if (pages := PAGE_CAP[tile.density][category.tier]) > 0
    ]
    return Plan(tuple(jobs))
