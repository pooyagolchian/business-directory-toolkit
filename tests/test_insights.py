"""Search demand, review themes and AI visibility."""

from typing import Any

import pytest

from business_directory_toolkit.config import City
from business_directory_toolkit.demand import build_demand, match_area
from business_directory_toolkit.reviews import (
    corpus_frequency,
    derive_signals,
    keep_recurring,
    keep_topical,
    strip_identity,
)
from business_directory_toolkit.visibility import (
    citations_from,
    domain_of,
    score,
    select_probes,
    summarise,
)


def test_demand_keeps_googles_order_and_spots_areas(city: City) -> None:
    demand = build_demand("Cafes", city, ["cafes in testville", "cafes in edge end testville"])
    assert demand["seed"] == "cafes in testville"
    assert demand["suggestions"] == [
        {"query": "cafes in testville", "rank": 0},
        {"query": "cafes in edge end testville", "rank": 1, "area": "edge"},
    ]
    assert demand["areasInDemand"] == ["edge"]
    assert match_area("cafes nowhere", city.tiles) is None


def test_review_authors_are_never_kept() -> None:
    raw = {
        "rating": 5,
        "text": "Lovely terrace",
        "user": {"name": "A Person", "link": "https://example.com/person"},
        "review_id": "123",
    }
    assert strip_identity(raw) == {"rating": 5, "text": "Lovely terrace"}
    assert strip_identity({"rating": 5}) is None
    assert strip_identity("nope") is None


def test_themes_need_two_reviews_and_skip_words_everyone_uses() -> None:
    reviews = [
        {"rating": 5, "text": "Great biryani and parking"},
        {"rating": 4, "text": "The biryani was great"},
    ]
    corpus = {"biryani": 3, "great": 90, "parking": 5}
    signals = derive_signals(reviews, corpus)
    assert signals == {"reviewsAnalysed": 2, "averageRating": 4.5, "themes": ["biryani"]}
    assert derive_signals([], corpus)["themes"] == []


def test_corpus_counts_each_word_once_per_review() -> None:
    assert corpus_frequency([{"text": "pizza pizza"}, {"text": "pizza"}]) == {"pizza": 2}


def signal(*themes: str) -> dict[str, Any]:
    return {"reviewsAnalysed": 2, "averageRating": 5.0, "themes": list(themes)}


def test_a_staff_name_does_not_become_a_theme() -> None:
    # "nadia" is one business's employee; "sam" recurs, but across unrelated trades.
    signals = {
        "a": signal("biryani", "nadia", "sam"),
        "b": signal("biryani", "sam"),
        "c": signal("sam"),
    }
    groups = {"a": "restaurants", "b": "restaurants", "c": "dentists"}
    recurring = keep_recurring(signals, 2)
    assert recurring["a"]["themes"] == ["biryani", "sam"]
    topical = keep_topical(recurring, groups, {k: set() for k in groups}, 0.75)
    assert topical["a"]["themes"] == ["biryani"]
    assert topical["c"] == signal()


def test_a_business_may_keep_a_word_from_its_own_name() -> None:
    signals = {"a": signal("sheraton"), "b": signal("sheraton")}
    kept = keep_topical(
        signals, {"a": "hotels", "b": "cafes"}, {"a": {"sheraton"}, "b": set()}, 0.75
    )
    assert kept["a"]["themes"] == ["sheraton"]
    assert kept["b"]["themes"] == []


@pytest.mark.parametrize(
    "response",
    [
        {"reference_links": [{"link": "https://a.test/1"}]},
        {"sources": ["https://a.test/1"]},
        {"ai_overview": {"references": [{"url": "https://a.test/1"}]}},
    ],
)
def test_citations_are_found_in_every_known_shape(response: dict[str, Any]) -> None:
    assert citations_from(response) == ["https://a.test/1"]


@pytest.mark.parametrize("response", [None, [], {"sources": "x"}, {"sources": [1, None]}])
def test_an_unknown_shape_yields_nothing_instead_of_failing(response: Any) -> None:
    assert citations_from(response) == []


def test_domains() -> None:
    assert domain_of("https://www.Example.com/x") == "example.com"
    assert domain_of("not a url") is None
    assert domain_of("http://[bad") is None


def test_scoring_counts_only_the_exact_site() -> None:
    probe = {"query": "cafes in testville", "category": "cafes"}
    urls = ["https://other.test", "https://www.example.com/a", "https://example.com.evil.test"]
    result = score(probe, "perplexity", urls, "example.com")
    assert (result["cited"], result["position"]) == (True, 2)
    assert result["citations"] == ["other.test", "example.com.evil.test"]
    missed = score(probe, "chatgpt", [], "example.com")
    summary = summarise([result, missed])
    assert (summary["probes"], summary["cited"], summary["probesWithNoCitations"]) == (2, 1, 1)
    assert summary["topDomains"][0] == {
        "domain": "example.com.evil.test",
        "citations": 1,
        "share": 0.5,
    }


def test_probes_prefer_a_query_that_names_a_neighbourhood() -> None:
    demand: list[dict[str, Any]] = [
        {"category": "empty", "suggestions": [], "areasInDemand": []},
        {
            "category": "gyms",
            "suggestions": [
                {"query": "gym prices", "rank": 0},
                {"query": "gyms in edge end", "rank": 1, "area": "edge"},
            ],
            "areasInDemand": ["edge"],
        },
        {"category": "bars", "suggestions": [{"query": "bars", "rank": 0}], "areasInDemand": []},
    ]
    assert select_probes(demand, 5) == [
        {"query": "gyms in edge end", "category": "gyms"},
        {"query": "bars", "category": "bars"},
    ]
