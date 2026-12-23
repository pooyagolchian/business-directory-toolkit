from collections.abc import Callable, Mapping
from typing import Any

import pytest

from business_directory_toolkit.client import SearchApiError
from business_directory_toolkit.crawl import run_crawl, should_fetch_next_page
from business_directory_toolkit.plan import Job

Listing = Callable[..., dict[str, Any]]


def job(q: str = "cafes", max_pages: int = 5) -> Job:
    return Job(tile_id="centre", lat=51.5, lng=0.0, zoom=15, q=q, max_pages=max_pages)


class FakeSearch:
    """Serves pages by (query, page) and records what was asked for."""

    def __init__(self, pages: dict[tuple[str, int], Any]) -> None:
        self.pages = pages
        self.asked: list[tuple[str, int]] = []

    def __call__(self, params: Mapping[str, str]) -> dict[str, Any]:
        key = (params["q"], int(params.get("page", "1")))
        self.asked.append(key)
        page = self.pages.get(key, [])
        if isinstance(page, BaseException):
            raise page
        return {"local_results": page}


def full_page(listing: Listing, prefix: str) -> list[dict[str, Any]]:
    return [listing(f"{prefix}-{i}") for i in range(20)]


@pytest.mark.parametrize(
    ("page", "results", "new", "expected"),
    [
        (1, 20, 20, True),
        (1, 20, 6, True),  # exactly 30% new
        (1, 20, 5, False),  # mostly repeats
        (1, 19, 19, False),  # a short page means Google has no more
        (1, 0, 0, False),
        (5, 20, 20, False),  # at the page cap
    ],
)
def test_next_page_rule(page: int, results: int, new: int, expected: bool) -> None:
    assert should_fetch_next_page(page, 5, results, new) is expected


def test_pages_until_a_short_page_and_stamps_the_source(listing: Listing) -> None:
    search = FakeSearch({("cafes", 1): full_page(listing, "a"), ("cafes", 2): [listing("b")]})
    outcome = run_crawl([job()], search, budget=10, gl="gb", city_id="testville")
    assert search.asked == [("cafes", 1), ("cafes", 2)]
    assert len(outcome.records) == 21
    assert outcome.records[-1]["_source"] == {
        "cityId": "testville",
        "tileId": "centre",
        "q": "cafes",
        "page": 2,
    }
    assert outcome.stopped is None


def test_a_business_found_by_two_queries_is_kept_once(listing: Listing) -> None:
    search = FakeSearch({("cafes", 1): [listing("a")], ("bars", 1): [listing("a"), listing(None)]})
    outcome = run_crawl([job(), job("bars")], search, budget=10, gl="gb", city_id="testville")
    assert [r["place_id"] for r in outcome.records] == ["a"]
    assert outcome.duplicates_skipped == 1


def test_never_goes_over_budget(listing: Listing) -> None:
    search = FakeSearch({("cafes", p): full_page(listing, str(p)) for p in range(1, 6)})
    outcome = run_crawl([job()], search, budget=2, gl="gb", city_id="testville")
    assert outcome.requests_issued == len(search.asked) == 2
    assert outcome.stopped == "budget"


def test_finishing_exactly_on_budget_is_a_complete_crawl(listing: Listing) -> None:
    search = FakeSearch({("cafes", 1): [listing("a")]})
    outcome = run_crawl([job()], search, budget=1, gl="gb", city_id="testville")
    assert outcome.stopped is None


def test_one_failed_request_does_not_end_the_crawl(listing: Listing) -> None:
    search = FakeSearch({("cafes", 1): SearchApiError("HTTP 500"), ("bars", 1): [listing("a")]})
    outcome = run_crawl([job(), job("bars")], search, budget=10, gl="gb", city_id="testville")
    assert len(outcome.records) == 1
    assert len(outcome.errors) == 1
    assert outcome.requests_issued == 2


def test_a_rejected_key_stops_the_crawl_at_once() -> None:
    search = FakeSearch({("cafes", 1): SearchApiError("HTTP 401", fatal=True)})
    outcome = run_crawl([job(), job("bars")], search, budget=10, gl="gb", city_id="testville")
    assert outcome.stopped == "errors"
    assert search.asked == [("cafes", 1)]


def test_repeated_failures_stop_the_crawl() -> None:
    queries = [f"q{i}" for i in range(20)]
    search = FakeSearch({(q, 1): SearchApiError("HTTP 429") for q in queries})
    outcome = run_crawl([job(q) for q in queries], search, budget=99, gl="gb", city_id="testville")
    assert outcome.stopped == "errors"
    assert len(search.asked) == 5


def test_ctrl_c_keeps_what_was_already_paid_for(listing: Listing) -> None:
    search = FakeSearch({("cafes", 1): [listing("a")], ("bars", 1): KeyboardInterrupt()})
    outcome = run_crawl([job(), job("bars")], search, budget=10, gl="gb", city_id="testville")
    assert outcome.stopped == "interrupted"
    assert [r["place_id"] for r in outcome.records] == ["a"]


def test_every_response_is_archived_before_it_is_parsed(listing: Listing) -> None:
    archived: list[tuple[str, int, int]] = []
    search = FakeSearch({("cafes", 1): [listing("a")]})
    run_crawl(
        [job()],
        search,
        budget=10,
        gl="gb",
        city_id="testville",
        on_raw=lambda j, page, body: archived.append((j.q, page, len(body["local_results"]))),
    )
    assert archived == [("cafes", 1, 1)]
