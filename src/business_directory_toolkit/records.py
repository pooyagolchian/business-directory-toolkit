"""Where crawl output lives on disk.

data/raw/<run>/<tile>/<query>-p<n>.json   every response, untouched
data/out/raw-records.<city>.json          one record per business
"""

import hashlib
import json
import os
import re
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .plan import Job

MANIFEST = "_run.json"


class RecordsError(Exception):
    """Crawl output that is missing or unreadable, with a message for the user."""


def write_json(path: Path, value: Any, *, indent: int | None = 2) -> None:
    """Write through a temporary file, so a crash cannot leave half a dataset."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f"{path.name}.tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=indent) + "\n", "utf-8")
    os.replace(temporary, path)


def read_json_list(path: Path) -> list[dict[str, Any]]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except ValueError as error:
        raise RecordsError(f"{path} is not valid JSON: {error}") from error
    if not isinstance(value, list) or not all(isinstance(item, dict) for item in value):
        raise RecordsError(f"{path} must be a JSON array of objects.")
    return value


@dataclass(frozen=True)
class Run:
    root: Path

    def page_path(self, job: Job, page: int) -> Path:
        name = re.sub(r"[^A-Za-z0-9_]+", "-", job.q)
        # Dropping letters from other scripts would give two Arabic queries the
        # same file name, and the second would overwrite the first.
        if not job.q.isascii():
            name += hashlib.sha256(job.q.encode()).hexdigest()[:8]
        return self.root / job.tile_id / f"{name}-p{page}.json"

    def save(self, job: Job, page: int, body: dict[str, Any]) -> None:
        write_json(self.page_path(job, page), body, indent=None)


@dataclass(frozen=True)
class DataDir:
    root: Path

    @property
    def raw(self) -> Path:
        return self.root / "raw"

    @property
    def out(self) -> Path:
        return self.root / "out"

    def start_run(self, city_id: str, run_id: str) -> Run:
        run = Run(self.raw / run_id)
        # Written first, so even a crawl that dies early can be traced to its city.
        write_json(run.root / MANIFEST, {"cityId": city_id}, indent=None)
        return run

    def records_path(self, city_id: str, *, partial: bool) -> Path:
        return self.out / f"raw-records.{city_id}{'.partial' if partial else ''}.json"

    def write_records(self, city_id: str, records: list[dict[str, Any]], *, partial: bool) -> Path:
        path = self.records_path(city_id, partial=partial)
        write_json(path, records)
        return path

    def read_records(self, city_id: str) -> tuple[list[dict[str, Any]], Path]:
        for partial in (False, True):
            path = self.records_path(city_id, partial=partial)
            if path.exists():
                return read_json_list(path), path
        raise RecordsError(
            f"No crawl output for {city_id} in {self.out}. Run `bdt crawl` first, or pass "
            "--data-dir if it is somewhere else."
        )

    def read_archive(self, city_id: str) -> list[dict[str, Any]]:
        """Rebuild records from every archived run of a city. Newest run wins."""
        records: dict[str, dict[str, Any]] = {}
        for run in sorted(self.raw.glob("*/"), reverse=True):
            if _city_of(run) != city_id:
                continue
            for record in _archived_records(run, city_id):
                records.setdefault(record["place_id"], record)
        if not records:
            raise RecordsError(f"No archived responses for {city_id} in {self.raw}.")
        return list(records.values())


def _city_of(run: Path) -> str | None:
    try:
        manifest = json.loads((run / MANIFEST).read_text(encoding="utf-8"))
        return str(manifest["cityId"])
    except (OSError, ValueError, KeyError, TypeError):
        return None


def _archived_records(run: Path, city_id: str) -> Iterator[dict[str, Any]]:
    for path in sorted(run.glob("*/*.json")):
        try:
            body = json.loads(path.read_text(encoding="utf-8"))
            results = body.get("local_results") or []
            query = (body.get("search_parameters") or {}).get("q")
        except (ValueError, AttributeError):
            continue  # Cut off mid-write. The other pages are still good.
        source = {"cityId": city_id, "tileId": path.parent.name}
        if query:
            source["q"] = query
        for result in results:
            if result.get("place_id"):
                yield {**result, "_source": source}
