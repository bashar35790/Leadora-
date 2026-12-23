"""Unit tests for phone normalization, Bangla NFC normalization, Facebook URLs, and Haversine."""
from __future__ import annotations

from leadgen.phone import is_valid_bd_phone, normalize_bd_phone, normalize_phone, wa_link
from leadgen.text_utils import (
    calculate_string_similarity,
    canonicalize_facebook_url,
    haversine_distance_meters,
    normalize_business_name,
    normalize_domain,
)


def test_bd_phone_normalization():
    assert normalize_bd_phone("01712345678") == "+8801712345678"
    assert normalize_bd_phone("+88 01812-345678") == "+8801812345678"
    assert normalize_bd_phone("8801912345678") == "+8801912345678"
    assert normalize_bd_phone("০১৭১২৩৪৫৬৭৮") == "+8801712345678"
    assert normalize_bd_phone("12345") is None
    assert normalize_bd_phone("") is None
    assert is_valid_bd_phone("01611332211") is True

    e164, is_mobile = normalize_phone("01712345678")
    assert e164 == "+8801712345678"
    assert is_mobile is True
    assert wa_link(e164) == "https://wa.me/8801712345678"


def test_unicode_nfc_bangla_normalization():
    assert normalize_business_name("আড়ং বুটিক! (২০২৬)") == "আড়ং বুটিক 2026"
    assert normalize_business_name("  Rongdhonu   Boutique — BD ") == "rongdhonu boutique bd"
    sim = calculate_string_similarity("আড়ং বুটিক!", "আড়ং বুটিক")
    assert sim == 1.0


def test_facebook_url_canonicalizer():
    assert canonicalize_facebook_url("https://m.facebook.com/RongdhonuBoutique/?ref=bookmarks") == "https://facebook.com/rongdhonuboutique"
    assert canonicalize_facebook_url("fb.com/pages/My-Shop/123456789") == "https://facebook.com/123456789"
    assert canonicalize_facebook_url("https://facebook.com/profile.php?id=10023456") == "https://facebook.com/10023456"
    assert canonicalize_facebook_url("https://facebook.com/login.php") is None
    assert canonicalize_facebook_url("https://google.com/page") is None


def test_domain_and_haversine():
    assert normalize_domain("https://www.TanvirFashion.com.bd/shop?a=1") == "tanvirfashion.com.bd"
    dist = haversine_distance_meters(23.7461, 90.3742, 23.7465, 90.3745)
    assert dist < 100
