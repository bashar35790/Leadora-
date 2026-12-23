"""Dokan Mela store themes (from https://dokanmela.com/themes) and their demo store URLs."""
from __future__ import annotations

THEMES: dict[str, str] = {
    "base": "Base",
    "beauty": "Beauty",
    "electronics": "Electronics",
    "cloth": "Cloth",
    "fish": "Fish Market",
    "ready-cook-vegetable": "Ready-to-Cook Veg",
    "homemade-cake": "Homemade Cake",
    "general": "Shopifest General",
    "groceries": "Groceries",
    "home-appliances-1": "Appliances 1",
    "home-appliances-2": "Appliances 2",
    "perfume": "Luxe Parfum",
}

_CATEGORY_THEME_KEYWORDS: tuple[tuple[tuple[str, ...], str], ...] = (
    (("cloth", "fashion", "boutique", "saree", "sharee", "apparel", "garment", "kurti", "panjabi"), "cloth"),
    (("cosmetic", "beauty", "skincare", "makeup", "salon"), "beauty"),
    (("perfume", "fragrance", "attar"), "perfume"),
    (("electronic", "gadget", "mobile", "computer", "phone"), "electronics"),
    (("appliance", "kitchen"), "home-appliances-1"),
    (("cake", "bakery", "pastry"), "homemade-cake"),
    (("grocery", "groceries", "supermarket", "mart"), "groceries"),
    (("fish", "seafood"), "fish"),
    (("vegetable", "veg", "produce"), "ready-cook-vegetable"),
)


def demo_url(theme: str | None) -> str | None:
    if theme and theme in THEMES:
        return f"https://{theme}-demo.dokanmela.com"
    return None


def match_theme_for_category(category: str | None) -> str | None:
    """Resolve the best matching Dokan Mela theme slug for a business category."""
    if not category:
        return None
    lowered = category.strip().lower()
    for keywords, slug in _CATEGORY_THEME_KEYWORDS:
        if any(kw in lowered for kw in keywords):
            return slug
    return "general"
