"""The `bdt` command."""

import argparse
import json
import os
import sys
from collections.abc import Callable, Iterable, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, TypeVar

from . import demand, export, reviews, visibility
from .client import FailureLog, Search, SearchApiClient, SearchApiError
from .config import City, ConfigError, available_cities, load_city, template
from .crawl import run_crawl
from .normalize import to_businesses
from .plan import build_plan
from .records import DataDir, RecordsError, read_json_list, write_json

KEY_VARIABLE = "SEARCH_API_KEY"
DEFAULT_BUDGET = 2_000
INTERRUPTED = 130

T = TypeVar("T")


class CliError(Exception):
    """A problem to report to the user without a traceback."""


def make_search(api_key: str) -> Search:
    return SearchApiClient(api_key).search


def note(message: str) -> None:
    """Progress and advice go to stderr, so `bdt export > file.csv` stays clean."""
    print(message, file=sys.stderr)


def report(title: str, rows: Iterable[tuple[str, object]]) -> None:
    print(f"\n{title}\n{'=' * len(title)}")
    for label, value in rows:
        print(f"{label:<22}{f'{value:,}' if isinstance(value, int) else value}")


def ready_to_spend(args: argparse.Namespace) -> Search | None:
    """The gate in front of every paid command. None means stop without spending."""
    if args.dry_run:
        print("\n--dry-run: nothing was requested and nothing was spent.")
        return None
    if not args.yes:
        raise CliError("Nothing was spent. Add --yes to run this and spend the credits above.")
    api_key = os.environ.get(KEY_VARIABLE, "").strip()
    if not api_key:
        raise CliError(f"{KEY_VARIABLE} is not set. Get a key at https://www.searchapi.io/")
    return make_search(api_key)


def run_requests(
    items: Sequence[T], label: Callable[[T], str], request: Callable[[T], object]
) -> tuple[int, FailureLog]:
    """Run one paid request per item, keeping earlier results if it has to stop."""
    failures = FailureLog()
    code = 0
    try:
        for number, item in enumerate(items, 1):
            progress(number, len(items))
            try:
                request(item)
            except SearchApiError as error:
                if failures.failed(label(item), error):
                    note("\nStopped early: the remaining requests would fail the same way.")
                    code = 1
                    break
            else:
                failures.succeeded()
    except KeyboardInterrupt:
        note("\nInterrupted. Saving what was already fetched.")
        code = INTERRUPTED
    return code, failures


def progress(done: int, total: int) -> None:
    if sys.stderr.isatty():
        print(f"  {done:,}/{total:,}", end="\r", file=sys.stderr, flush=True)


def show_errors(messages: Sequence[str]) -> None:
    for message in messages[:10]:
        note(f"  {message}")
    if len(messages) > 10:
        note(f"  and {len(messages) - 10} more")


# --- commands ---------------------------------------------------------------


def cmd_cities(args: argparse.Namespace) -> int:
    if args.template:
        print(template(), end="")
        return 0
    for city_id in available_cities():
        city = load_city(city_id)
        proof = city.verification or {}
        status = (
            f"crawled {proof['crawledAt']}: {proof['requests']:,} requests, "
            f"{proof['uniqueBusinesses']:,} businesses"
            if proof.get("status") == "verified"
            else "not crawled yet"
        )
        print(
            f"{city.id:<16}{len(city.tiles):>3} tiles {len(city.categories):>3} queries  {status}"
        )
    print("\nTo add a city: bdt cities --template > my-city.json")
    return 0


def cmd_plan(args: argparse.Namespace) -> int:
    city = load_city(args.city)
    plan = build_plan(city.tiles, city.categories)
    if args.json:
        jobs = [vars(job) for job in plan.jobs]
        print(
            json.dumps({"city": city.id, "maxRequests": plan.max_requests, "jobs": jobs}, indent=2)
        )
        return 0
    report(
        f"Crawl plan: {city.name}",
        [
            ("Tiles", len(city.tiles)),
            ("Categories", len(city.categories)),
            ("Requests, at least", plan.initial_requests),
            ("Requests, at most", plan.max_requests),
            ("Businesses, roughly", plan.estimated_businesses),
        ],
    )
    print("\nEach request costs one credit. Paging stops early on thin results, so a real")
    print("crawl lands between the two. The estimate uses Dubai's measured 10.9 per request.")
    return 0


def cmd_crawl(args: argparse.Namespace) -> int:
    city = load_city(args.city)
    tiles = [t for t in city.tiles if args.only in (None, t.id)]
    if not tiles:
        raise CliError(f'{city.id} has no tile "{args.only}".')
    plan = build_plan(tiles, city.categories)
    report(
        f"Crawl: {city.name}",
        [
            ("Tiles", len(tiles)),
            ("Credits, at least", min(plan.initial_requests, args.budget)),
            ("Credits, at most", min(plan.max_requests, args.budget)),
            ("Budget", args.budget),
        ],
    )
    search = ready_to_spend(args)
    if search is None:
        return 0

    data = DataDir(args.data_dir)
    run = data.start_run(city.id, datetime.now(UTC).strftime("%Y-%m-%dT%H-%M-%S-%fZ"))
    outcome = run_crawl(
        plan.jobs,
        search,
        budget=args.budget,
        gl=city.country_code.lower(),
        city_id=city.id,
        on_raw=run.save,
        on_progress=lambda done: progress(done, min(plan.max_requests, args.budget)),
    )
    report(
        "Done" if outcome.stopped is None else f"Stopped early: {outcome.stopped}",
        [
            ("Requests", outcome.requests_issued),
            ("Businesses", len(outcome.records)),
            ("Duplicates skipped", outcome.duplicates_skipped),
            ("Failed requests", len(outcome.errors)),
            ("Raw responses", str(run.root)),
        ],
    )
    show_errors(outcome.errors)
    if outcome.records:
        partial = outcome.stopped is not None or args.only is not None
        path = data.write_records(city.id, outcome.records, partial=partial)
        print(f"{'Records':<22}{path}")
        if partial:
            note("This crawl did not cover the whole city, so it was saved as a partial file.")
        print(f"\nNext: bdt export --city {args.city} --out {city.id}.csv")
    return {None: 0, "budget": 0, "errors": 1, "interrupted": INTERRUPTED}[outcome.stopped]


def cmd_export(args: argparse.Namespace) -> int:
    city = load_city(args.city)
    data = DataDir(args.data_dir)
    if args.from_archive:
        records, source = data.read_archive(city.id), data.raw
    else:
        records, source = data.read_records(city.id)
    suppressed: frozenset[str] = frozenset()
    if args.suppress:
        suppressed = export.parse_suppressions(args.suppress.read_text(encoding="utf-8"))

    result = to_businesses(records, city)
    chosen = export.select(
        result.businesses, category=args.category, area=args.area, suppressed=suppressed
    )
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        with args.out.open("w", encoding="utf-8", newline="") as file:
            export.write(chosen.kept, args.format, file)
    else:
        export.write(chosen.kept, args.format, sys.stdout)

    note(f"Exported {len(chosen.kept):,} businesses from {source}.")
    note(
        f"Left out: {result.outside_city:,} outside {city.name}, {result.duplicates:,} duplicates, "
        f"{result.no_place_id:,} without an id, {chosen.withheld:,} suppressed."
    )
    return 0


def cmd_demand(args: argparse.Namespace) -> int:
    city = load_city(args.city)
    categories = [category.q for category in city.categories]
    if args.categories:
        lines = args.categories.read_text(encoding="utf-8").splitlines()
        categories = list(dict.fromkeys(line.strip() for line in lines if line.strip()))
    report(
        f"Search demand: {city.name}",
        [("Categories", len(categories)), ("Credits", len(categories))],
    )
    search = ready_to_spend(args)
    if search is None:
        return 0

    results: list[dict[str, Any]] = []

    def ask(category: str) -> None:
        seed = demand.seed_for(category, city)
        reply = search(demand.autocomplete_params(seed, city.country_code.lower()))
        results.append(demand.build_demand(category, city, demand.suggestions_from(reply)))

    code, failures = run_requests(categories, str, ask)
    report(
        "Done",
        [
            ("Categories answered", len(results)),
            ("Naming an area", sum(bool(r["areasInDemand"]) for r in results)),
            ("Failed requests", len(failures.messages)),
        ],
    )
    show_errors(failures.messages)
    save(args, city, "demand", results)
    return code


def cmd_reviews(args: argparse.Namespace) -> int:
    city = load_city(args.city)
    records, _ = DataDir(args.data_dir).read_records(city.id)
    businesses = [
        b
        for b in to_businesses(records, city).businesses
        if b.get("reviews", 0) >= reviews.MIN_REVIEWS
    ]
    businesses.sort(key=lambda b: (-b["reviews"], b["placeId"]))
    targets = businesses[: args.limit]
    report(
        f"Review themes: {city.name}",
        [
            (f"With {reviews.MIN_REVIEWS}+ reviews", len(businesses)),
            ("Most reviewed, taken", len(targets)),
            ("Credits", len(targets)),
        ],
    )
    print("\nReviewer names and review text are never saved.")
    search = ready_to_spend(args)
    if search is None:
        return 0

    texts: dict[str, list[dict[str, Any]]] = {}

    def ask(business: dict[str, Any]) -> None:
        reply = search(reviews.reviews_params(business["placeId"]))
        kept = [reviews.strip_identity(raw) for raw in reply.get("reviews") or []]
        if found := [review for review in kept if review]:
            texts[business["placeId"]] = found

    code, failures = run_requests(targets, lambda b: str(b["title"]), ask)
    corpus = reviews.corpus_frequency(review for found in texts.values() for review in found)
    signals = {place_id: reviews.derive_signals(found, corpus) for place_id, found in texts.items()}
    signals = reviews.keep_topical(
        reviews.keep_recurring(signals, reviews.MIN_BUSINESSES_PER_THEME),
        {b["placeId"]: b.get("query") for b in targets},
        {b["placeId"]: reviews.words(" ".join([b["title"], *b["types"]])) for b in targets},
        reviews.MIN_CONCENTRATION,
    )
    report(
        "Done",
        [
            ("Businesses analysed", len(signals)),
            ("With themes", sum(bool(s["themes"]) for s in signals.values())),
            ("Failed requests", len(failures.messages)),
        ],
    )
    show_errors(failures.messages)
    save(args, city, "review-signals", signals)
    return code


def cmd_visibility(args: argparse.Namespace) -> int:
    city = load_city(args.city)
    site = visibility.domain_of(args.site if "://" in args.site else f"https://{args.site}")
    if not site:
        raise CliError(f'"{args.site}" is not a website address.')
    source = output_path(args, city, "demand")
    if not source.exists():
        raise CliError(
            f"{source} does not exist. Run `bdt demand` first: the questions asked here "
            "come from real searches."
        )
    probes = visibility.select_probes(read_json_list(source), args.queries)
    engines = [*visibility.ENGINES, *([visibility.AI_OVERVIEW] if args.ai_overview else [])]
    # An AI Overview needs a normal search first, to get a token for it.
    credits = len(probes) * (len(visibility.ENGINES) + (2 if args.ai_overview else 0))
    report(
        f"AI visibility: {site}",
        [("Queries", len(probes)), ("Engines", ", ".join(engines)), ("Credits, at most", credits)],
    )
    search = ready_to_spend(args)
    if search is None:
        return 0

    def answer(query: str, engine: str) -> dict[str, Any]:
        if engine != visibility.AI_OVERVIEW:
            return search({"engine": engine, "q": query})
        gl = city.country_code.lower()
        first = search({"engine": "google", "q": query, "gl": gl, "hl": "en"})
        token = (first.get("ai_overview") or {}).get("page_token")
        return search({"engine": engine, "page_token": token}) if token else {}

    results: list[dict[str, Any]] = []

    def ask(item: tuple[dict[str, str], str]) -> None:
        probe, engine = item
        urls = visibility.citations_from(answer(probe["query"], engine))
        results.append(visibility.score(probe, engine, urls, site))

    pairs = [(probe, engine) for probe in probes for engine in engines]
    code, failures = run_requests(pairs, lambda p: f"{p[1]} / {p[0]['query']}", ask)
    summary = visibility.summarise(results)
    report(
        "Done",
        [
            ("Answers checked", summary["probes"]),
            ("Citing your site", f"{summary['cited']} ({summary['citationRate']:.1%})"),
            ("Naming no sources", summary["probesWithNoCitations"]),
            ("Failed requests", len(failures.messages)),
        ],
    )
    if summary["topDomains"]:
        print("\nMost cited instead")
        for row in summary["topDomains"][:10]:
            print(f"  {row['domain']:<34}{row['citations']:>4}  {row['share']:.1%}")
    show_errors(failures.messages)
    if results:
        measured = datetime.now(UTC).isoformat(timespec="seconds")
        body = {"measuredAt": measured, "site": site, "engines": engines}
        save(args, city, "visibility", {**body, "probes": results, "summary": summary})
    return code


def output_path(args: argparse.Namespace, city: City, name: str) -> Path:
    return DataDir(args.data_dir).out / f"{name}.{city.id}.json"


def save(args: argparse.Namespace, city: City, name: str, value: Any) -> None:
    if not value:
        note("Nothing came back, so no file was written.")
        return
    path = output_path(args, city, name)
    write_json(path, value)
    print(f"\nSaved to {path}")


# --- arguments --------------------------------------------------------------


def positive(text: str) -> int:
    value = int(text)
    if value < 1:
        raise argparse.ArgumentTypeError("must be 1 or more")
    return value


def build_parser() -> argparse.ArgumentParser:
    data_help = "where crawl output is kept (default: ./data)"
    parser = argparse.ArgumentParser(
        prog="bdt",
        description="Crawl every business in a city from Google Maps with SearchApi.",
        epilog="Commands that spend credits do nothing without --yes. Try --dry-run first.",
    )
    parser.add_argument("--data-dir", type=Path, default=Path("data"), help=data_help)
    commands = parser.add_subparsers(dest="command", required=True, metavar="command")

    # SUPPRESS keeps a --data-dir given before the command from being reset here.
    shared = argparse.ArgumentParser(add_help=False)
    shared.add_argument("--data-dir", type=Path, default=argparse.SUPPRESS, help=data_help)
    shared.add_argument(
        "--city", required=True, help="a bundled city id, or a path to a .json file"
    )
    paid = argparse.ArgumentParser(add_help=False)
    gate = paid.add_mutually_exclusive_group()
    gate.add_argument("--dry-run", action="store_true", help="show the cost and stop")
    gate.add_argument("--yes", action="store_true", help="run it and spend the credits")

    def add(
        name: str,
        run: Callable[[argparse.Namespace], int],
        text: str,
        *parents: argparse.ArgumentParser,
    ) -> argparse.ArgumentParser:
        command = commands.add_parser(name, help=text, description=text, parents=list(parents))
        command.set_defaults(run=run)
        return command

    cities = add("cities", cmd_cities, "list the bundled cities (free)")
    cities.add_argument("--template", action="store_true", help="print a config to start from")

    plan = add("plan", cmd_plan, "show what a crawl would request (free)", shared)
    plan.add_argument("--json", action="store_true", help="print every planned request as JSON")

    crawl = add("crawl", cmd_crawl, "crawl a city (spends credits)", shared, paid)
    crawl.add_argument(
        "--budget",
        type=positive,
        default=DEFAULT_BUDGET,
        help=f"never make more requests than this (default: {DEFAULT_BUDGET})",
    )
    crawl.add_argument("--only", metavar="TILE", help="crawl a single tile")

    out = add("export", cmd_export, "write businesses as CSV, JSON or NDJSON (free)", shared)
    out.add_argument("--format", choices=export.FORMATS, default="csv")
    out.add_argument("--out", type=Path, metavar="FILE", help="default: standard output")
    out.add_argument("--category", help="a Google category or a crawled query, such as cafes")
    out.add_argument("--area", metavar="TILE", help="only businesses nearest this tile")
    out.add_argument(
        "--suppress", type=Path, metavar="FILE", help="JSON array of place_ids to omit"
    )
    out.add_argument(
        "--from-archive", action="store_true", help="rebuild from data/raw instead of data/out"
    )

    ask = add("demand", cmd_demand, "measure what people search for (spends credits)", shared, paid)
    ask.add_argument("--categories", type=Path, metavar="FILE", help="one category per line")

    themes = add(
        "reviews", cmd_reviews, "find recurring review themes (spends credits)", shared, paid
    )
    themes.add_argument("--limit", type=positive, default=1_000, help="businesses to read (1000)")

    seen = add(
        "visibility",
        cmd_visibility,
        "check if AI answers cite a site (spends credits)",
        shared,
        paid,
    )
    seen.add_argument("--site", required=True, help="the site to look for, such as example.com")
    seen.add_argument("--queries", type=positive, default=20, help="searches to try (default: 20)")
    seen.add_argument("--ai-overview", action="store_true", help="also check Google AI Overviews")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        code: int = args.run(args)
    except (CliError, ConfigError, RecordsError, ValueError, OSError) as error:
        if isinstance(error, BrokenPipeError):
            raise
        note(f"bdt: {error}")
        return 1
    return code


def entrypoint() -> None:
    try:
        code = main()
        sys.stdout.flush()
    except BrokenPipeError:
        # `bdt export | head` closes the pipe early, which is not a failure.
        os.dup2(os.open(os.devnull, os.O_WRONLY), sys.stdout.fileno())
        code = 0
    except KeyboardInterrupt:
        code = INTERRUPTED
    sys.exit(code)
