"""Unit tests for OSM Overpass area-scoped queries and Brave Search response parser."""
from __future__ import annotations

from leadgen.adapters.brave import build_brave_queries, parse_brave_search_response
from leadgen.adapters.osm import (
    build_overpass_area_query,
    map_overpass_element_to_business,
    resolve_osm_search_areas,
)
from leadgen.models import DiscoverySearchInput


def test_osm_area_scoping_and_mapping():
    assert resolve_osm_search_areas("Mirpur 1, Dhaka") == ["Mirpur 1"]
    dhaka_areas = resolve_osm_search_areas("Dhaka")
    assert "Dhanmondi" in dhaka_areas and "Dhaka" not in dhaka_areas

    ql = build_overpass_area_query("Dhanmondi", ["clothes", "boutique"])
    assert 'area["name"="Dhanmondi"]' in ql
    assert '"^(clothes|boutique)$"' in ql

    elem = {
        "type": "node",
        "id": 98765,
        "lat": 23.746,
        "lon": 90.374,
        "tags": {
            "name": "Deshi Boutique",
            "shop": "boutique",
            "contact:phone": "01711223344",
            "contact:facebook": "@deshiboutique",
        },
    }
    biz = map_overpass_element_to_business(
        elem,
        DiscoverySearchInput(category="Clothing", location="Dhanmondi, Dhaka"),
        "Dhanmondi",
    )
    assert biz is not None
    assert biz.osm_id == "node/98765"
    assert biz.facebook_url == "https://facebook.com/deshiboutique"
    assert biz.phone == "01711223344"


def test_brave_queries_and_parser():
    queries = build_brave_queries("Clothing", "Dhaka", ["panjabi"])
    assert 'site:facebook.com "Clothing" "Dhaka" Bangladesh' in queries[0]

    payload = {
        "web": {
            "results": [
                {
                    "title": "Rongdhonu - Facebook",
                    "url": "https://www.facebook.com/rongdhonubd/",
                    "description": "Visit our shop or see https://rongdhonu.com.bd",
                }
            ]
        }
    }
    items = parse_brave_search_response(payload)
    assert len(items) == 1
    assert items[0].is_facebook is True
    assert any(c["domain"] == "rongdhonu.com.bd" for c in items[0].candidates)
