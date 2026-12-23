"""Whether AI answer engines cite a site, and who they cite instead."""

from collections import Counter
from collections.abc import Sequence
from typing import Any
from urllib.parse import urlsplit

ENGINES = ("chatgpt", "perplexity", "google_ai_mode")
AI_OVERVIEW = "google_ai_overview"

# Each engine names its sources differently, and the shapes change without notice.
_SOURCE_KEYS = ("reference_links", "references", "sources", "links")
_WRAPPER_KEYS = ("ai_overview", "answer", "result")
_TOP_DOMAINS = 20


def citations_from(response: Any) -> list[str]:
    """Every cited URL, in order.

    Never raises: the response is already paid for, and a changed shape shows
    up in the report as probes with no sources.
    """
    if not isinstance(response, dict):
        return []
    scopes = [response, *(response.get(key) for key in _WRAPPER_KEYS)]
    urls: dict[str, None] = {}
    for scope in scopes:
        if not isinstance(scope, dict):
            continue
        for key in _SOURCE_KEYS:
            entries = scope.get(key)
            for entry in entries if isinstance(entries, list) else []:
                url = (entry.get("link") or entry.get("url")) if isinstance(entry, dict) else entry
                if isinstance(url, str) and url.strip():
                    urls[url] = None
    return list(urls)


def domain_of(url: str) -> str | None:
    try:
        host = urlsplit(url.strip()).hostname
    except ValueError:
        return None
    return host.removeprefix("www.") if host else None


def select_probes(demand: Sequence[dict[str, Any]], limit: int) -> list[dict[str, str]]:
    """Ask what people really search for, starting where local intent is strongest."""
    ranked = sorted(
        (d for d in demand if d["suggestions"]),
        key=lambda d: (-len(d.get("areasInDemand") or []), -len(d["suggestions"]), d["category"]),
    )
    probes = []
    for item in ranked[:limit]:
        by_rank = sorted(item["suggestions"], key=lambda s: s["rank"])
        # "gyms in dubai marina" is a query a directory can win. "gym prices" is not.
        best = next((s for s in by_rank if s.get("area")), by_rank[0])
        probes.append({"query": best["query"], "category": item["category"]})
    return probes


def score(probe: dict[str, str], engine: str, urls: Sequence[str], site: str) -> dict[str, Any]:
    domains = [domain_of(url) for url in urls]
    # Exact match only: a parent domain or a lookalike is not this site.
    position = domains.index(site) + 1 if site in domains else None
    others = dict.fromkeys(domain for domain in domains if domain and domain != site)
    return {
        **probe,
        "engine": engine,
        "cited": position is not None,
        "position": position,
        "citations": list(others),
    }


def summarise(results: Sequence[dict[str, Any]]) -> dict[str, Any]:
    by_engine: dict[str, dict[str, int]] = {}
    domains: Counter[str] = Counter()
    for result in results:
        bucket = by_engine.setdefault(result["engine"], {"probes": 0, "cited": 0})
        bucket["probes"] += 1
        bucket["cited"] += result["cited"]
        domains.update(result["citations"])
    cited = sum(bucket["cited"] for bucket in by_engine.values())
    top = sorted(domains.items(), key=lambda item: (-item[1], item[0]))[:_TOP_DOMAINS]
    return {
        "probes": len(results),
        "cited": cited,
        "citationRate": cited / len(results) if results else 0,
        "probesWithNoCitations": sum(not r["citations"] and not r["cited"] for r in results),
        "byEngine": by_engine,
        "topDomains": [
            {"domain": domain, "citations": count, "share": count / domains.total()}
            for domain, count in top
        ],
    }
