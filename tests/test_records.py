import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from business_directory_toolkit.plan import Job
from business_directory_toolkit.records import DataDir, RecordsError

Listing = Callable[..., dict[str, Any]]


def job(q: str) -> Job:
    return Job(tile_id="centre", lat=0.0, lng=0.0, zoom=15, q=q, max_pages=1)


def test_a_partial_crawl_never_replaces_a_full_one(tmp_path: Path, listing: Listing) -> None:
    data = DataDir(tmp_path)
    full = data.write_records("testville", [listing("a"), listing("b")], partial=False)
    part = data.write_records("testville", [listing("a")], partial=True)
    assert full.name == "raw-records.testville.json"
    assert part != full
    records, path = data.read_records("testville")
    assert (len(records), path) == (2, full)


def test_a_partial_crawl_is_read_when_it_is_all_there_is(tmp_path: Path, listing: Listing) -> None:
    data = DataDir(tmp_path)
    part = data.write_records("testville", [listing("a")], partial=True)
    assert data.read_records("testville")[1] == part


def test_missing_and_broken_files_are_explained(tmp_path: Path) -> None:
    data = DataDir(tmp_path)
    with pytest.raises(RecordsError, match="bdt crawl"):
        data.read_records("testville")
    data.out.mkdir(parents=True)
    (data.out / "raw-records.testville.json").write_text("{", encoding="utf-8")
    with pytest.raises(RecordsError, match="not valid JSON"):
        data.read_records("testville")


def test_queries_in_other_scripts_get_their_own_archive_file(tmp_path: Path) -> None:
    run = DataDir(tmp_path).start_run("testville", "run-1")
    paths = {run.page_path(job(q), 1) for q in ("مطاعم", "صيدليات", "law firms")}
    assert len(paths) == 3
    assert run.page_path(job("law firms"), 2).name == "law-firms-p2.json"


def test_records_can_be_rebuilt_from_the_archive(tmp_path: Path, listing: Listing) -> None:
    data = DataDir(tmp_path)
    old = data.start_run("testville", "2026-01-01")
    old.save(job("cafes"), 1, {"local_results": [listing("a", title="Old name")]})
    new = data.start_run("testville", "2026-02-01")
    new.save(job("cafes"), 1, {"local_results": [listing("a", title="New name"), listing("b")]})
    data.start_run("elsewhere", "2026-03-01").save(
        job("cafes"), 1, {"local_results": [listing("c")]}
    )
    (new.root / "centre" / "cut-off-p1.json").write_text('{"local_res', encoding="utf-8")

    records = data.read_archive("testville")
    assert {r["place_id"]: r["title"] for r in records} == {"a": "New name", "b": "Invented Cafe"}
    assert records[0]["_source"]["tileId"] == "centre"
    manifest = json.loads((new.root / "_run.json").read_text(encoding="utf-8"))
    assert manifest == {"cityId": "testville"}
