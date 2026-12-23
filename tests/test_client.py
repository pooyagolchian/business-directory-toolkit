import json
from collections.abc import Mapping
from urllib.parse import parse_qs, urlsplit

import pytest

from business_directory_toolkit.client import SearchApiClient, SearchApiError, maps_params
from business_directory_toolkit.plan import Job

JOB = Job(tile_id="centre", lat=51.5, lng=-0.1, zoom=15, q="cafes & bars", max_pages=5)


class FakeTransport:
    def __init__(self, *replies: tuple[int, bytes] | Exception) -> None:
        self.replies = list(replies)
        self.calls: list[tuple[str, Mapping[str, str]]] = []

    def __call__(self, url: str, headers: Mapping[str, str], timeout: float) -> tuple[int, bytes]:
        self.calls.append((url, headers))
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply


def make(transport: FakeTransport, slept: list[float] | None = None) -> SearchApiClient:
    record = slept if slept is not None else []
    return SearchApiClient("secret-key", transport=transport, sleep=record.append)


def test_maps_params_ask_from_the_citys_own_country() -> None:
    assert maps_params(JOB, page=1, gl="gb") == {
        "engine": "google_maps",
        "q": "cafes & bars",
        "ll": "@51.5,-0.1,15z",
        "hl": "en",
        "gl": "gb",
    }
    assert maps_params(JOB, page=3, gl="gb")["page"] == "3"


def test_the_key_is_sent_in_a_header_and_never_in_the_url() -> None:
    transport = FakeTransport((200, b'{"local_results": []}'))
    make(transport).search({"engine": "google_maps", "q": "cafes & bars"})
    url, headers = transport.calls[0]
    assert headers["Authorization"] == "Bearer secret-key"
    assert "secret-key" not in url
    assert parse_qs(urlsplit(url).query)["q"] == ["cafes & bars"]


def test_rate_limits_server_errors_and_dropped_connections_are_retried() -> None:
    slept: list[float] = []
    transport = FakeTransport((429, b""), (503, b""), OSError("reset"), (200, b'{"ok": 1}'))
    assert make(transport, slept).search({"q": "x"}) == {"ok": 1}
    assert slept == [1.0, 2.0, 4.0]


def test_a_bad_key_fails_at_once_and_is_fatal() -> None:
    transport = FakeTransport((401, json.dumps({"error": "Invalid API key"}).encode()))
    with pytest.raises(SearchApiError, match="Invalid API key") as caught:
        make(transport).search({"q": "x"})
    assert caught.value.fatal
    assert len(transport.calls) == 1


def test_a_bad_request_is_not_retried_and_is_not_fatal() -> None:
    transport = FakeTransport((400, b"nope"))
    with pytest.raises(SearchApiError) as caught:
        make(transport).search({"q": "x"})
    assert not caught.value.fatal
    assert len(transport.calls) == 1


def test_gives_up_after_the_last_retry() -> None:
    transport = FakeTransport(*[(429, b'{"error": "No credits left"}')] * 4)
    with pytest.raises(SearchApiError, match="No credits left"):
        make(transport).search({"q": "x"})
    assert len(transport.calls) == 4


def test_a_reply_that_is_not_a_json_object_is_an_error() -> None:
    with pytest.raises(SearchApiError, match="JSON"):
        make(FakeTransport((200, b"<html>"))).search({"q": "x"})
