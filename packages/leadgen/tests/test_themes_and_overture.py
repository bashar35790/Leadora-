"""Unit tests for Dokan Mela themes and Overture Maps adapter (ported from lead-generation)."""
from __future__ import annotations

from leadgen.adapters.overture import classify_urls, match_category, pick_area, row_to_business
from leadgen.config import DHAKA_AREA_LABELS
from leadgen.themes import THEMES, demo_url, match_theme_for_category


def test_themes_and_demo_url():
    assert "cloth" in THEMES
    assert demo_url("cloth") == "https://cloth-demo.dokanmela.com"
    assert demo_url("unknown-theme") is None
    assert match_theme_for_category("Clothing & Boutique") == "cloth"
    assert match_theme_for_category("Cosmetics & Skincare") == "beauty"


def test_overture_category_and_url_classification():
    matched = match_category("clothing_store", ["retail", "womens_clothing"], [("cloth", "women's clothing store")])
    assert matched == ("cloth", "women's clothing store")

    has_site, site_url, fb_url = classify_urls([
        "https://facebook.com/myshop",
        "https://daraz.com.bd/shop/myshop",
    ])
    assert has_site is False
    assert site_url is None
    assert fb_url == "https://facebook.com/myshop"

    has_site2, site_url2, _ = classify_urls(["https://mybrand.com.bd"])
    assert has_site2 is True
    assert site_url2 == "https://mybrand.com.bd"


def test_overture_row_to_business():
    row = {
        "id": "overture-123",
        "name": "Dhaka Saree Palace",
        "category": "clothing_store",
        "hierarchy": ["retail"],
        "phones": ["+8801711223344"],
        "websites": [],
        "socials": ["https://facebook.com/dhakasareepalace"],
        "addresses": [{"freeform": "Road 27, Dhanmondi", "locality": "Dhaka"}],
        "operating_status": "open",
        "lat": 23.7461,
        "lon": 90.3742,
    }
    biz = row_to_business(row, [("cloth", "clothing store")], area_labels=DHAKA_AREA_LABELS, city="Dhaka")
    assert biz is not None
    assert biz.provider == "OVERTURE"
    assert biz.theme == "cloth"
    assert "Dhanmondi" in biz.location
    assert biz.has_website_listed is False
    assert pick_area(row["addresses"], DHAKA_AREA_LABELS, "Dhaka") == "Dhanmondi"
