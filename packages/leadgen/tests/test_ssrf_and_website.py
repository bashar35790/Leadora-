"""Unit tests for SSRF guard, domain classifier, and WebsiteCheckerService."""
from __future__ import annotations

import pytest

from leadgen.cache import CacheService
from leadgen.models import WebsiteStatus
from leadgen.stages.domain_classifier import DomainClassifierService
from leadgen.stages.safe_http import SafeHttpProbeResult
from leadgen.stages.ssrf_guard import SsrfError, SsrfGuard, is_blocked_ip_address
from leadgen.stages.website_checker import WebsiteCheckerService


class _NoopCache(CacheService):
    def __init__(self):
        super().__init__(redis_url="")

    def get(self, key: str):
        return None

    def set(self, key: str, value, ttl_seconds: int) -> bool:
        return False


def test_ssrf_blocks_private_and_metadata_targets():
    guard = SsrfGuard(resolver=lambda host: ["10.0.0.5"] if host == "internal.example" else ["93.184.216.34"])
    for target in ("http://localhost/admin", "http://127.0.0.1:5000", "http://169.254.169.254/latest/meta-data/", "http://internal.example"):
        with pytest.raises(SsrfError):
            guard.assert_safe_url(target)

    assert is_blocked_ip_address("192.168.1.1") is True
    assert is_blocked_ip_address("::1") is True
    assert is_blocked_ip_address("8.8.8.8") is False
    res = guard.assert_safe_url("https://example.com")
    assert res.addresses == ["93.184.216.34"]


def test_domain_classifier():
    cls = DomainClassifierService()
    assert cls.classify("https://facebook.com/aarongbd").category == "SOCIAL"
    assert cls.classify("https://www.daraz.com.bd/shop/abc").category == "MARKETPLACE"
    assert cls.classify("https://aarong.com").category == "WEBSITE"
    assert cls.classify("not a url").category == "INVALID"


class _FakeHttp:
    def __init__(self, result: SafeHttpProbeResult):
        self._result = result

    def probe(self, target_url: str, *, method: str = "GET") -> SafeHttpProbeResult:
        return self._result


def test_website_checker_statuses():
    cache = _NoopCache()
    # 1. No candidate
    r1 = WebsiteCheckerService(cache=cache).check(business_name="Rongdhonu Boutique", candidate_url=None)
    assert r1.status == WebsiteStatus.NO_WEBSITE_FOUND

    # 2. Social link only
    r2 = WebsiteCheckerService(cache=cache).check(
        business_name="Rongdhonu Boutique",
        candidate_url="https://facebook.com/rongdhonu",
    )
    assert r2.status == WebsiteStatus.NO_WEBSITE_FOUND
    assert r2.reason == "SOCIAL_OR_MARKETPLACE_ONLY"

    # 3. Parked domain
    r3 = WebsiteCheckerService(
        http=_FakeHttp(SafeHttpProbeResult(
            outcome="OK", final_url="https://rongdhonu.com", status=200,
            content_type="text/html", body="<html><title>Buy</title><body>This domain is for sale on GoDaddy</body></html>"
        )),
        cache=cache,
    ).check(business_name="Rongdhonu Boutique", candidate_url="https://rongdhonu.com")
    assert r3.status == WebsiteStatus.NO_WEBSITE_FOUND
    assert r3.reason == "PARKED_DOMAIN"

    # 4. Timeout -> UNKNOWN
    r4 = WebsiteCheckerService(
        http=_FakeHttp(SafeHttpProbeResult(outcome="TIMEOUT", final_url="https://rongdhonu.com", timed_out=True)),
        cache=cache,
    ).check(business_name="Rongdhonu Boutique", candidate_url="https://rongdhonu.com")
    assert r4.status == WebsiteStatus.UNKNOWN

    # 5. Verified branded site -> HAS_WEBSITE
    r5 = WebsiteCheckerService(
        http=_FakeHttp(SafeHttpProbeResult(
            outcome="OK", final_url="https://rongdhonu.com.bd", status=200,
            content_type="text/html", body="<html><title>Rongdhonu Boutique - Official Store</title></html>"
        )),
        cache=cache,
    ).check(business_name="Rongdhonu Boutique", candidate_url="https://rongdhonu.com.bd")
    assert r5.status == WebsiteStatus.HAS_WEBSITE
    assert r5.normalized_domain == "rongdhonu.com.bd"
