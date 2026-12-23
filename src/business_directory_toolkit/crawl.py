"""Walk the plan, paging only while pages keep finding new businesses."""

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal

from .client import FailureLog, Search, SearchApiError, maps_params
from .plan import Job

FULL_PAGE = 20
MIN_NEW_RATIO = 0.3

Stopped = Literal["budget", "errors", "interrupted"]


@dataclass
class CrawlOutcome:
    records: list[dict[str, Any]] = field(default_factory=list)
    requests_issued: int = 0
    duplicates_skipped: int = 0
    errors: list[str] = field(default_factory=list)
    stopped: Stopped | None = None
    """Why the crawl ended early, or None when it finished the plan."""


def should_fetch_next_page(page: int, max_pages: int, results: int, new: int) -> bool:
    """Whether another page of this query is worth a credit.

    A short page means Google has no more results. A full page of businesses
    already seen means this query has stopped being useful.
    """
    return page < max_pages and results >= FULL_PAGE and new / results >= MIN_NEW_RATIO


def run_crawl(
    jobs: Sequence[Job],
    search: Search,
    *,
    budget: int,
    gl: str,
    city_id: str,
    on_raw: Callable[[Job, int, dict[str, Any]], object] | None = None,
    on_progress: Callable[[int], object] | None = None,
) -> CrawlOutcome:
    outcome = CrawlOutcome()
    failures = FailureLog()
    outcome.errors = failures.messages
    seen: set[str] = set()
    try:
        for job in jobs:
            for page in range(1, job.max_pages + 1):
                if outcome.requests_issued >= budget:
                    outcome.stopped = "budget"
                    return outcome
                # Counted before the call: a request that fails or is
                # interrupted may still have been charged.
                outcome.requests_issued += 1
                try:
                    body = search(maps_params(job, page, gl))
                except SearchApiError as error:
                    if failures.failed(f"{job.tile_id} / {job.q} p{page}", error):
                        outcome.stopped = "errors"
                        return outcome
                    break
                failures.succeeded()
                # Archived before parsing, so a bug below never costs a second crawl.
                if on_raw:
                    on_raw(job, page, body)
                if on_progress:
                    on_progress(outcome.requests_issued)

                results = body.get("local_results") or []
                new = 0
                for result in results:
                    place_id = result.get("place_id")
                    if not place_id:
                        continue
                    if place_id in seen:
                        outcome.duplicates_skipped += 1
                        continue
                    seen.add(place_id)
                    new += 1
                    source = {"cityId": city_id, "tileId": job.tile_id, "q": job.q, "page": page}
                    outcome.records.append({**result, "_source": source})
                if not should_fetch_next_page(page, job.max_pages, len(results), new):
                    break
    except KeyboardInterrupt:
        outcome.stopped = "interrupted"
    return outcome
