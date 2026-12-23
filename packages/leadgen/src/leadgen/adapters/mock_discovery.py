"""Mock discovery provider with realistic Bangladeshi OSM/Places/Overture-style datasets."""
from __future__ import annotations

from datetime import datetime, timezone

from ..models import (
    OSM_ATTRIBUTION_TEXT,
    DiscoveredBusiness,
    DiscoverySearchInput,
    DiscoverySearchResult,
)
from ..themes import match_theme_for_category

MOCK_DISCOVERY_SEEDS: tuple[dict, ...] = (
    {
        "externalId": "mock-place-rongdhonu-boutique",
        "osmId": "node/1001001",
        "provider": "OSM",
        "businessName": "Rongdhonu Boutique",
        "category": "Clothing",
        "city": "Dhaka",
        "area": "Dhanmondi",
        "address": "House 27, Road 11, Dhanmondi, Dhaka 1209",
        "lat": 23.7461,
        "lon": 90.3742,
        "websiteUrl": None,
        "facebookUrl": "https://facebook.com/rongdhonuboutique",
        "phone": "+8801712345678",
        "keywords": ["boutique", "panjabi", "saree", "kurti", "women fashion"],
    },
    {
        "externalId": "mock-place-tanvir-fashion-house",
        "osmId": "node/1001002",
        "provider": "OSM",
        "businessName": "Tanvir Fashion House",
        "category": "Clothing",
        "city": "Dhaka",
        "area": "Mirpur",
        "address": "Shop 12, Mirpur 10 Circle, Dhaka 1216",
        "lat": 23.8069,
        "lon": 90.3687,
        "websiteUrl": "https://tanvirfashion.com.bd",
        "facebookUrl": "https://facebook.com/tanvirfashionhouse",
        "phone": "+8801812345670",
        "keywords": ["menswear", "shirt", "pant", "panjabi", "fashion"],
    },
    {
        "externalId": "mock-place-sharee-ghor",
        "osmId": "node/1001003",
        "provider": "OSM",
        "businessName": "Sharee Ghor",
        "category": "Clothing",
        "city": "Dhaka",
        "area": "Uttara",
        "address": "Plot 8, Sector 7, Uttara, Dhaka 1230",
        "lat": 23.8759,
        "lon": 90.3795,
        "websiteUrl": None,
        "facebookUrl": "https://facebook.com/shareeghor",
        "phone": "+8801912345671",
        "keywords": ["sharee", "saree", "jamdani", "silk", "women fashion"],
    },
    {
        "externalId": "mock-place-dhaka-threads",
        "osmId": "node/1001004",
        "provider": "BRAVE_SEARCH",
        "businessName": "Dhaka Threads",
        "category": "Clothing",
        "city": "Dhaka",
        "area": "Mohammadpur",
        "address": "House 45, Road 2, Mohammadpur, Dhaka 1207",
        "lat": 23.7662,
        "lon": 90.3589,
        "websiteUrl": None,
        "facebookUrl": "https://facebook.com/dhakathreads",
        "phone": "+8801512345673",
        "keywords": ["tshirt", "jeans", "streetwear", "menswear"],
    },
    {
        "externalId": "mock-place-nokshi-kotha-boutique",
        "osmId": "node/1001005",
        "provider": "OSM",
        "businessName": "Nokshi Kotha Boutique",
        "category": "Clothing",
        "city": "Dhaka",
        "area": "Lalbagh",
        "address": "Holding 112, Islampur Road, Lalbagh, Dhaka 1211",
        "lat": 23.7197,
        "lon": 90.3881,
        "websiteUrl": None,
        "facebookUrl": "https://facebook.com/nokshikothaboutique",
        "phone": "+8801312345674",
        "keywords": ["boutique", "kurti", "salwar kameez", "handloom"],
    },
    {
        "externalId": "mock-place-meghna-fashion-point",
        "osmId": "node/1001006",
        "provider": "OSM",
        "businessName": "Meghna Fashion Point",
        "category": "Clothing",
        "city": "Chattogram",
        "area": "GEC",
        "address": "Shop 6, GEC Circle, Chattogram 4000",
        "lat": 22.3591,
        "lon": 91.8215,
        "websiteUrl": None,
        "facebookUrl": "https://facebook.com/meghnafashionpoint",
        "phone": "+8801712345686",
        "keywords": ["fashion", "panjabi", "shirt", "kids wear"],
    },
    {
        "externalId": "mock-place-rupkotha-beauty-house",
        "osmId": "node/1002001",
        "provider": "OSM",
        "businessName": "Rupkotha Beauty House",
        "category": "Cosmetics",
        "city": "Dhaka",
        "area": "Dhanmondi",
        "address": "Shop 4, Road 27, Dhanmondi, Dhaka 1209",
        "lat": 23.7512,
        "lon": 90.3721,
        "websiteUrl": None,
        "facebookUrl": "https://facebook.com/rupkothabeautyhouse",
        "phone": "+8801912345688",
        "keywords": ["makeup", "lipstick", "foundation", "beauty"],
    },
    {
        "externalId": "mock-place-herbal-glow-bd",
        "osmId": "node/1002002",
        "provider": "BRAVE_SEARCH",
        "businessName": "Herbal Glow BD",
        "category": "Cosmetics",
        "city": "Dhaka",
        "area": "Bashundhara",
        "address": "Block C, Road 5, Bashundhara R/A, Dhaka 1229",
        "lat": 23.8191,
        "lon": 90.4526,
        "websiteUrl": None,
        "facebookUrl": "https://facebook.com/herbalglowbd",
        "phone": "+8801612345689",
        "keywords": ["herbal", "organic", "skincare", "hair oil"],
    },
    {
        "externalId": "mock-place-lavender-beauty-corner",
        "osmId": "node/1002003",
        "provider": "OSM",
        "businessName": "Lavender Beauty Corner",
        "category": "Cosmetics",
        "city": "Chattogram",
        "area": "Nasirabad",
        "address": "Housing Society, Nasirabad, Chattogram 4000",
        "lat": 22.3652,
        "lon": 91.8197,
        "websiteUrl": None,
        "facebookUrl": "https://facebook.com/lavenderbeautycorner",
        "phone": "+8801312345691",
        "keywords": ["beauty", "makeup", "skincare", "perfume"],
    },
    {
        "externalId": "mock-place-sole-mate-bd",
        "osmId": "node/1003001",
        "provider": "OSM",
        "businessName": "Sole Mate BD",
        "category": "Shoes",
        "city": "Dhaka",
        "area": "Dhanmondi",
        "address": "Road 15, Dhanmondi, Dhaka 1209",
        "lat": 23.7438,
        "lon": 90.3711,
        "websiteUrl": None,
        "facebookUrl": "https://facebook.com/solematebd",
        "phone": "+8801812345694",
        "keywords": ["shoes", "loafers", "formal shoes", "footwear"],
    },
    {
        "externalId": "mock-place-footmark-bangladesh",
        "osmId": "node/1003002",
        "provider": "OSM",
        "businessName": "Footmark Bangladesh",
        "category": "Shoes",
        "city": "Dhaka",
        "area": "Mirpur",
        "address": "Block A, Mirpur 11, Dhaka 1216",
        "lat": 23.8165,
        "lon": 90.3728,
        "websiteUrl": None,
        "facebookUrl": "https://facebook.com/footmarkbangladesh",
        "phone": "+8801912345695",
        "keywords": ["shoes", "sports shoes", "sneakers", "footwear"],
    },
    {
        "externalId": "mock-place-pioneer-footwear-bd",
        "osmId": "node/1003003",
        "provider": "OSM",
        "businessName": "Pioneer Footwear BD",
        "category": "Shoes",
        "city": "Chattogram",
        "area": "Agrabad",
        "address": "Agrabad Access Road, Chattogram 4100",
        "lat": 22.3239,
        "lon": 91.8124,
        "websiteUrl": None,
        "facebookUrl": "https://facebook.com/pioneerfootwearbd",
        "phone": "+8801512345697",
        "keywords": ["footwear", "shoes", "boots", "sneakers"],
    },
)


class MockDiscoveryProvider:
    name = "MOCK_DISCOVERY"
    manages_quota = False

    def search(self, query: DiscoverySearchInput) -> DiscoverySearchResult:
        cat_lower = query.category.strip().lower()
        loc_lower = query.location.strip().lower()
        kw_lowers = [k.strip().lower() for k in query.keywords if k.strip()]

        def matches(seed: dict) -> bool:
            cat_ok = (
                cat_lower in seed["category"].lower()
                or seed["category"].lower() in cat_lower
                or any(cat_lower in k for k in seed["keywords"])
            )
            loc_ok = (
                not loc_lower
                or loc_lower in seed["city"].lower()
                or loc_lower in seed["area"].lower()
                or loc_lower in seed["address"].lower()
                or "bangladesh" in loc_lower
            )
            return cat_ok and loc_ok

        matched = [s for s in MOCK_DISCOVERY_SEEDS if matches(s)]
        if not matched:
            matched = [s for s in MOCK_DISCOVERY_SEEDS if not loc_lower or loc_lower in s["city"].lower() or "bangladesh" in loc_lower]
        if not matched:
            matched = list(MOCK_DISCOVERY_SEEDS)

        if kw_lowers:
            matched.sort(
                key=lambda s: sum(1 for k in kw_lowers if any(k in sk for sk in s["keywords"])),
                reverse=True,
            )

        limit = max(1, min(query.limit, len(matched)))
        businesses: list[DiscoveredBusiness] = []
        for seed in matched[:limit]:
            theme = match_theme_for_category(seed["category"])
            businesses.append(
                DiscoveredBusiness(
                    provider=seed["provider"],
                    external_id=seed["osmId"] if seed["provider"] == "OSM" else seed["externalId"],
                    osm_id=seed["osmId"] if seed["provider"] == "OSM" else None,
                    business_name=seed["businessName"],
                    category=query.category or seed["category"],
                    location=f"{seed['area']}, {seed['city']}",
                    address=seed["address"],
                    city=seed["city"],
                    latitude=seed["lat"],
                    longitude=seed["lon"],
                    website_url=seed["websiteUrl"],
                    facebook_url=seed["facebookUrl"],
                    phone=seed["phone"],
                    theme=theme,
                    source_url=seed["facebookUrl"],
                    metadata={
                        "provider": seed["provider"],
                        "attribution": OSM_ATTRIBUTION_TEXT if seed["provider"] == "OSM" else None,
                        "productSnippet": f"Active Facebook showcase featuring {', '.join(seed['keywords'][:3])}. Orders accepted via inbox and cash on delivery.",
                    },
                )
            )

        return DiscoverySearchResult(
            provider=self.name,
            businesses=businesses,
            fetched_at=datetime.now(timezone.utc),
            metadata={"provider": self.name, "mock": True, "attribution": OSM_ATTRIBUTION_TEXT},
        )
