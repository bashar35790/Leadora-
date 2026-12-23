"""Safe HTTP probe enforcing SSRF checks on every hop, 5s timeout, max 3 redirects, and 2MB cap."""
from __future__ import annotations

import time
from dataclasses import dataclass
from urllib.parse import urljoin

import httpx

from .ssrf_guard import SsrfGuard

DEFAULT_TIMEOUT_S = 5.0
DEFAULT_MAX_REDIRECTS = 3
DEFAULT_MAX_BYTES = 2 * 1024 * 1024


@dataclass
class SafeHttpProbeResult:
    outcome: str  # OK | TIMEOUT | NETWORK_ERROR | TOO_MANY_REDIRECTS | HTTP_ERROR
    final_url: str
    status: int | None = None
    content_type: str | None = None
    body: str | None = None
    redirects: int = 0
    timed_out: bool = False
    duration_ms: int = 0
    error: str | None = None


class SafeHttpService:
    def __init__(
        self,
        *,
        guard: SsrfGuard | None = None,
        http_client: httpx.Client | None = None,
        timeout_s: float = DEFAULT_TIMEOUT_S,
        max_redirects: int = DEFAULT_MAX_REDIRECTS,
        max_bytes: int = DEFAULT_MAX_BYTES,
    ) -> None:
        self.guard = guard or SsrfGuard()
        self._client = http_client or httpx.Client(
            timeout=timeout_s,
            follow_redirects=False,
            headers={"User-Agent": "DokanMela-LeadFinder/1.0 (Website Verifier)"},
        )
        self.timeout_s = timeout_s
        self.max_redirects = max_redirects
        self.max_bytes = max_bytes

    def probe(self, target_url: str, *, method: str = "GET") -> SafeHttpProbeResult:
        started = time.monotonic()
        validated = self.guard.assert_safe_url(target_url)
        current_url = validated.url
        redirects = 0

        while True:
            try:
                with self._client.stream(method, current_url) as resp:
                    if 300 <= resp.status_code < 400 and resp.headers.get("location"):
                        if redirects >= self.max_redirects:
                            return SafeHttpProbeResult(
                                outcome="TOO_MANY_REDIRECTS",
                                final_url=current_url,
                                status=resp.status_code,
                                redirects=redirects,
                                duration_ms=int((time.monotonic() - started) * 1000),
                                error=f"Exceeded max redirects ({self.max_redirects})",
                            )
                        next_url = urljoin(current_url, resp.headers["location"])
                        current_url = self.guard.assert_safe_url(next_url).url
                        redirects += 1
                        continue

                    chunks: list[bytes] = []
                    total = 0
                    for chunk in resp.iter_bytes():
                        remaining = self.max_bytes - total
                        if remaining <= 0:
                            break
                        chunks.append(chunk[:remaining])
                        total += len(chunk[:remaining])
                        if total >= self.max_bytes:
                            break

                    raw_bytes = b"".join(chunks)
                    encoding = resp.encoding or "utf-8"
                    body = raw_bytes.decode(encoding, errors="replace")
                    return SafeHttpProbeResult(
                        outcome="OK" if 200 <= resp.status_code < 400 else "HTTP_ERROR",
                        final_url=current_url,
                        status=resp.status_code,
                        content_type=resp.headers.get("content-type"),
                        body=body,
                        redirects=redirects,
                        duration_ms=int((time.monotonic() - started) * 1000),
                    )
            except httpx.TimeoutException as exc:
                return SafeHttpProbeResult(
                    outcome="TIMEOUT",
                    final_url=current_url,
                    redirects=redirects,
                    timed_out=True,
                    duration_ms=int((time.monotonic() - started) * 1000),
                    error=str(exc),
                )
            except httpx.HTTPError as exc:
                return SafeHttpProbeResult(
                    outcome="NETWORK_ERROR",
                    final_url=current_url,
                    redirects=redirects,
                    duration_ms=int((time.monotonic() - started) * 1000),
                    error=str(exc),
                )
