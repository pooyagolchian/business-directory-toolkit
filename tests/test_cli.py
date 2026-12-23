import csv
import json
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

import pytest
from conftest import CITY_JSON

from business_directory_toolkit import cli

Listing = Callable[..., dict[str, Any]]
Reply = Callable[[Mapping[str, str]], dict[str, Any]]


@pytest.fixture
def city_file(tmp_path: Path) -> str:
    path = tmp_path / "testville.json"
    path.write_text(CITY_JSON, encoding="utf-8")
    return str(path)


@pytest.fixture
def run(
    tmp_path: Path, city_file: str, monkeypatch: pytest.MonkeyPatch
) -> Callable[..., tuple[int, list[dict[str, str]]]]:
    """Run a command against a fake SearchApi, returning its exit code and requests."""

    def go(*args: str, reply: Reply | None = None) -> tuple[int, list[dict[str, str]]]:
        sent: list[dict[str, str]] = []

        def search(params: Mapping[str, str]) -> dict[str, Any]:
            sent.append(dict(params))
            return reply(params) if reply else {}

        monkeypatch.setattr(cli, "make_search", lambda _key: search)
        code = cli.main(["--data-dir", str(tmp_path / "data"), *args, "--city", city_file])
        return code, sent

    return go


Run = Callable[..., tuple[int, list[dict[str, str]]]]


@pytest.mark.parametrize(
    "command", [["crawl"], ["demand"], ["reviews"], ["visibility", "--site", "example.com"]]
)
def test_nothing_is_spent_without_yes(
    run: Run,
    command: list[str],
    listing: Listing,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.setenv("SEARCH_API_KEY", "k")
    out = tmp_path / "data" / "out"
    out.mkdir(parents=True)
    (out / "raw-records.testville.json").write_text(json.dumps([listing(reviews=50)]))
    demand = [{"category": "cafes", "suggestions": [{"query": "cafes", "rank": 0}]}]
    (out / "demand.testville.json").write_text(json.dumps(demand))

    assert run(*command, "--dry-run") == (0, [])
    assert "Credits" in capsys.readouterr().out
    assert run(*command) == (1, [])
    assert "--yes" in capsys.readouterr().err


def test_yes_without_a_key_is_explained(run: Run, capsys: pytest.CaptureFixture[str]) -> None:
    assert run("crawl", "--yes") == (1, [])
    assert "SEARCH_API_KEY" in capsys.readouterr().err


def test_crawl_then_export(
    run: Run, listing: Listing, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SEARCH_API_KEY", "k")
    code, sent = run(
        "crawl", "--yes", reply=lambda p: {"local_results": [listing(p["q"], title=p["q"])]}
    )
    assert code == 0
    assert len(sent) == 4
    assert {p["gl"] for p in sent} == {"gb"}

    records = json.loads((tmp_path / "data/out/raw-records.testville.json").read_text("utf-8"))
    assert {r["_source"]["cityId"] for r in records} == {"testville"}

    target = tmp_path / "out.csv"
    assert run("export", "--out", str(target))[0] == 0
    with target.open(encoding="utf-8-sig", newline="") as file:
        assert [r["title"] for r in csv.DictReader(file)] == ["cafes", "hotels", "law firms"]

    rebuilt = tmp_path / "rebuilt.json"
    code, _ = run("export", "--from-archive", "--format", "json", "--out", str(rebuilt))
    assert code == 0
    assert len(json.loads(rebuilt.read_text("utf-8"))) == 3


def test_a_one_tile_crawl_is_saved_as_partial(
    run: Run, listing: Listing, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SEARCH_API_KEY", "k")
    code, sent = run(
        "crawl", "--yes", "--only", "edge", reply=lambda _p: {"local_results": [listing()]}
    )
    assert (code, len(sent)) == (0, 1)
    assert not (tmp_path / "data/out/raw-records.testville.json").exists()
    assert (tmp_path / "data/out/raw-records.testville.partial.json").exists()


@pytest.mark.parametrize("budget", ["0", "-5", "lots"])
def test_a_budget_must_be_a_positive_number(run: Run, budget: str) -> None:
    with pytest.raises(SystemExit) as caught:
        run("crawl", "--dry-run", "--budget", budget)
    assert caught.value.code == 2


def test_demand_reviews_and_visibility_write_their_files(
    run: Run, listing: Listing, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SEARCH_API_KEY", "k")
    out = tmp_path / "data" / "out"
    out.mkdir(parents=True)
    (out / "raw-records.testville.json").write_text(json.dumps([listing("a", reviews=50)]))

    def reply(params: Mapping[str, str]) -> dict[str, Any]:
        match params["engine"]:
            case "google_autocomplete":
                return {"suggestions": [{"value": f"{params['q']} edge end"}]}
            case "google_maps_reviews":
                return {"reviews": [{"rating": 4, "text": "Nice", "user": {"name": "A Person"}}]}
            case "google":
                return {"ai_overview": {"page_token": "t"}}
            case _:
                return {"references": [{"link": "https://example.com/cafes"}]}

    assert run("demand", "--yes", reply=reply)[0] == 0
    assert run("reviews", "--yes", reply=reply)[0] == 0
    code, sent = run("visibility", "--yes", "--ai-overview", "--site", "example.com", reply=reply)
    assert code == 0
    assert len(sent) == 3 * 5
    assert {p["gl"] for p in sent if p["engine"] == "google"} == {"gb"}

    assert len(json.loads((out / "demand.testville.json").read_text("utf-8"))) == 3
    signals = (out / "review-signals.testville.json").read_text("utf-8")
    assert json.loads(signals)["a"]["reviewsAnalysed"] == 1
    assert "A Person" not in signals
    visibility = json.loads((out / "visibility.testville.json").read_text("utf-8"))
    assert visibility["summary"]["citationRate"] == 1


def test_plan_and_cities_cost_nothing(run: Run, capsys: pytest.CaptureFixture[str]) -> None:
    assert run("plan") == (0, [])
    assert "Testville" in capsys.readouterr().out
    assert cli.main(["cities"]) == 0
    assert "dubai" in capsys.readouterr().out
    assert cli.main(["cities", "--template"]) == 0
    assert json.loads(capsys.readouterr().out)["id"] == "example"


def test_an_unknown_city_is_an_error_not_a_traceback(capsys: pytest.CaptureFixture[str]) -> None:
    assert cli.main(["plan", "--city", "atlantis"]) == 1
    assert "atlantis" in capsys.readouterr().err
