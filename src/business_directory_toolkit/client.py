"""The SearchApi client. Every successful call spends a credit."""

import http.client
import json
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Mapping
from typing import Any
from urllib.parse import urlencode

from .plan import Job

ENDPOINT = "https://www.searchapi.io/api/v1/search"

Search = Callable[[Mapping[str, str]], dict[str, Any]]
Transport = Callable[[str, Mapping[str, str], float], tuple[int, bytes]]

# This many failures in a row means the account or the service is the problem,
# such as no credits left, and the remaining requests would fail the same way.
MAX_FAILURES_IN_A_ROW = 5


class SearchApiError(Exception):
    """A request that failed. `fatal` means every other request will fail too."""

    def __init__(self, message: str, *, fatal: bool = False) -> None:
        super().__init__(message)
        self.fatal = fatal


class FailureLog:
    """Records failed requests and decides when to stop trying."""

    def __init__(self) -> None:
        self.messages: list[str] = []
        self._in_a_row = 0

    def succeeded(self) -> None:
        self._in_a_row = 0

    def failed(self, label: str, error: SearchApiError) -> bool:
        """Record a failure. True when the run should stop."""
        self.messages.append(f"{label}: {error}")
        self._in_a_row += 1
        return error.fatal or self._in_a_row >= MAX_FAILURES_IN_A_ROW


def maps_params(job: Job, page: int, gl: str) -> dict[str, str]:
    params = {
        "engine": "google_maps",
        "q": job.q,
        "ll": f"@{job.lat},{job.lng},{job.zoom}z",
        "hl": "en",
        # The city's own country. Searching from elsewhere returns the wrong
        # businesses and costs the same credit.
        "gl": gl,
    }
    if page > 1:
        params["page"] = str(page)
    return params


class _NoRedirects(urllib.request.HTTPRedirectHandler):
    # urllib would resend the Authorization header to wherever it was sent.
    def redirect_request(self, *_args: Any, **_kwargs: Any) -> None:
        return None


_opener = urllib.request.build_opener(_NoRedirects)


def _https_get(url: str, headers: Mapping[str, str], timeout: float) -> tuple[int, bytes]:
    request = urllib.request.Request(url, headers=dict(headers))  # noqa: S310 - fixed https host
    try:
        with _opener.open(request, timeout=timeout) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        with error:
            return error.code, error.read()


class SearchApiClient:
    def __init__(
        self,
        api_key: str,
        *,
        max_retries: int = 3,
        # Generous, because giving up on a slow search and retrying can pay twice.
        timeout: float = 90.0,
        transport: Transport = _https_get,
        sleep: Callable[[float], object] = time.sleep,
    ) -> None:
        # A header, never a query parameter, so the key cannot reach a log or an error.
        self._headers = {"Authorization": f"Bearer {api_key}", "Accept": "application/json"}
        self._max_retries = max_retries
        self._timeout = timeout
        self._transport = transport
        self._sleep = sleep

    def search(self, params: Mapping[str, str]) -> dict[str, Any]:
        url = f"{ENDPOINT}?{urlencode(params)}"
        problem = ""
        for attempt in range(self._max_retries + 1):
            if attempt:
                self._sleep(2.0 ** (attempt - 1))
            try:
                status, body = self._transport(url, self._headers, self._timeout)
            except (OSError, http.client.HTTPException) as error:
                problem = str(error) or type(error).__name__
                continue
            if status == 200:
                return _json_object(body)
            problem = _describe(status, body)
            if status != 429 and status < 500:
                raise SearchApiError(problem, fatal=status in (401, 403))
        raise SearchApiError(f"{problem} (after {self._max_retries + 1} attempts)")


def _json_object(body: bytes) -> dict[str, Any]:
    try:
        value = json.loads(body)
    except ValueError as error:
        raise SearchApiError("the reply was not valid JSON") from error
    if not isinstance(value, dict):
        raise SearchApiError("the reply was not a JSON object")
    return value


def _describe(status: int, body: bytes) -> str:
    try:
        message = json.loads(body)["error"]
    except (ValueError, KeyError, TypeError):
        return f"HTTP {status}"
    return f"HTTP {status}: {str(message)[:200]}"
