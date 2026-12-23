"""What reviewers keep mentioning about a business, without storing any review.

Reviews are read in memory and thrown away. Only a count, a mean rating and a
few recurring words are kept: reviewers are private people, and the text is
theirs.
"""

import math
import re
from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from .normalize import fold

MIN_REVIEWS = 10
MIN_BUSINESSES_PER_THEME = 5
MIN_CONCENTRATION = 0.75

_MAX_THEMES = 6
_MIN_WORD = 4
_MIN_MENTIONS = 2
_COMMON_WORDS = frozenset(
    """about after again also back been before being came come does even from gave give have here
    into just like made make more most much only over some take than that their them then there they
    this time took very well went were what when which will with would your""".split()
)

Signals = dict[str, Any]


def reviews_params(place_id: str) -> dict[str, str]:
    return {"engine": "google_maps_reviews", "place_id": place_id, "hl": "en"}


def strip_identity(raw: Any) -> dict[str, Any] | None:
    """Keep the rating and the words. Built up from nothing, so a new field cannot leak in."""
    if not isinstance(raw, dict):
        return None
    rating, text = raw.get("rating"), raw.get("text")
    if not isinstance(rating, int | float) or not isinstance(text, str) or not text.strip():
        return None
    return {"rating": rating, "text": text}


def words(text: str) -> set[str]:
    return set(re.split(r"[\W_]+", fold(text))) - {""}


def _terms(text: str) -> set[str]:
    return {w for w in words(text) if len(w) >= _MIN_WORD and w not in _COMMON_WORDS}


def corpus_frequency(reviews: Iterable[Mapping[str, Any]]) -> dict[str, int]:
    """How many reviews mention each word, across every business."""
    return dict(Counter(term for review in reviews for term in _terms(review["text"])))


def derive_signals(reviews: Sequence[Mapping[str, Any]], corpus: Mapping[str, int]) -> Signals:
    """Find the words that are common here and uncommon everywhere else."""
    if not reviews:
        return {"reviewsAnalysed": 0, "averageRating": 0, "themes": []}
    mentions = Counter(term for review in reviews for term in _terms(review["text"]))
    # "Good" and the city's own name are in half of all reviews and say nothing.
    ceiling = max(corpus.values(), default=1) * 0.5
    scored = [
        (-count / (1 + corpus.get(term, count)), term)
        for term, count in mentions.items()
        if count >= _MIN_MENTIONS and corpus.get(term, count) <= ceiling
    ]
    average = sum(review["rating"] for review in reviews) / len(reviews)
    return {
        "reviewsAnalysed": len(reviews),
        "averageRating": math.floor(average * 100 + 0.5) / 100,
        "themes": [term for _, term in sorted(scored)[:_MAX_THEMES]],
    }


def keep_recurring(signals: Mapping[str, Signals], min_businesses: int) -> dict[str, Signals]:
    """Drop words that belong to a few businesses only.

    Reviewers thank staff by name, and a name is exactly what scores as
    "common here, rare elsewhere". A real theme turns up at many businesses.
    """
    counts = Counter(term for signal in signals.values() for term in set(signal["themes"]))
    return {
        place_id: {**signal, "themes": [t for t in signal["themes"] if counts[t] >= min_businesses]}
        for place_id, signal in signals.items()
    }


def keep_topical(
    signals: Mapping[str, Signals],
    groups: Mapping[str, str | None],
    vocabulary: Mapping[str, set[str]],
    min_concentration: float,
) -> dict[str, Signals]:
    """Drop words that are not about a kind of business.

    A common first name recurs too, but across unrelated trades, while
    "biryani" stays with restaurants. A business may always keep a word from
    its own name or categories. Anything that cannot be judged is dropped.
    """
    spread: dict[str, Counter[str | None]] = {}
    for place_id, signal in signals.items():
        for term in set(signal["themes"]):
            spread.setdefault(term, Counter())[groups.get(place_id)] += 1

    def concentration(term: str) -> float:
        known = [count for group, count in spread[term].items() if group]
        return max(known, default=0) / spread[term].total()

    return {
        place_id: {
            **signal,
            "themes": [
                term
                for term in signal["themes"]
                if term in vocabulary.get(place_id, set())
                or concentration(term) >= min_concentration
            ],
        }
        for place_id, signal in signals.items()
    }
