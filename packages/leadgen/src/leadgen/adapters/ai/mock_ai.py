"""Deterministic offline AI qualification provider for USE_MOCK_PROVIDERS=true."""
from __future__ import annotations

import re
import unicodedata

from ...models import OutreachLanguage, QualificationInput, QualificationProviderOutput
from .base import validate_provider_output

MOCK_AI_PROVIDER_NAME = "mock"
MOCK_AI_MODEL_NAME = "mock"
MAX_MOCK_EVIDENCE_LENGTH = 180

_CATEGORY_CATALOGS: tuple[tuple[tuple[str, ...], tuple[str, ...]], ...] = (
    (("cloth", "fashion", "boutique", "apparel", "garment"), ("Panjabi", "Saree", "Kurti", "Three-piece")),
    (("cosmetic", "beauty", "skin", "makeup", "perfume"), ("Skincare serum", "Makeup kit", "Face wash", "Perfume")),
    (("shoe", "footwear", "sandal", "sneaker", "leather"), ("Sneakers", "Sandals", "Formal shoes", "Loafers")),
    (("food", "restaurant", "bakery", "grocery", "catering"), ("Signature dishes", "Daily groceries", "Snack packs", "Gift hampers")),
    (("electronic", "gadget", "mobile", "computer", "appliance"), ("Mobile accessories", "Smart devices", "Computer accessories", "Warranty support")),
    (("jewel", "gold", "ornament", "accessor"), ("Gold ornaments", "Silver jewellery", "Bridal sets", "Custom designs")),
)

_PRODUCT_CUES: tuple[str, ...] = (
    "Panjabi", "Saree", "Kurti", "Three-piece", "Skincare serum", "Makeup kit",
    "Sneakers", "Sandals", "product", "products", "collection", "catalog",
    "catalogue", "showcase", "new arrival", "shop", "store",
    "পাঞ্জাবি", "শাড়ি", "কুর্তি", "কালেকশন",
)

_ORDERING_CUES: tuple[str, ...] = (
    "order", "ordering", "checkout", "cart", "buy now", "add to cart",
    "purchase", "home delivery", "delivery", "cash on delivery",
    "অর্ডার", "কিনুন", "হোম ডেলিভারি", "ক্যাশ অন ডেলিভারি",
)


def _norm(value: str | None) -> str:
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", value or "")).strip()


def _contains_cue(haystack: str, cue: str) -> bool:
    needle = cue.lower()
    if re.fullmatch(r"[a-z0-9 ]+", needle):
        return bool(re.search(rf"(?:^|[^a-z0-9]){re.escape(needle)}(?:$|[^a-z0-9])", haystack, re.IGNORECASE))
    return needle in haystack.lower()


def _extract_snippet(text: str, cues: tuple[str, ...]) -> str | None:
    norm = _norm(text)
    if not norm:
        return None
    matched_cue = next((c for c in cues if _contains_cue(norm, c)), None)
    if not matched_cue:
        return None
    idx = norm.lower().find(matched_cue.lower())
    start = norm.rfind(" ", 0, idx - 60) + 1 if idx > 60 else 0
    window = norm[start : start + MAX_MOCK_EVIDENCE_LENGTH]
    return f"{window.strip()}…" if len(window) < len(norm) else window.strip()


def _identify_products(category: str, combined_evidence: str | None) -> list[str]:
    lowered = _norm(category).lower()
    catalog: tuple[str, ...] | None = None
    for keys, prods in _CATEGORY_CATALOGS:
        if any(k in lowered for k in keys):
            catalog = prods
            break
    if catalog is None:
        label = _norm(category) or "Retail"
        catalog = (f"{label} products", "Featured collection", "Seasonal offers")
    if not combined_evidence:
        return list(catalog[:4])
    mentioned = [p for p in catalog if _contains_cue(combined_evidence, p)]
    rest = [p for p in catalog if p not in mentioned]
    return (mentioned + rest)[:4]


def _format_list(items: list[str], lang: OutreachLanguage) -> str:
    if not items:
        return "পণ্যসমূহ" if lang == "bn" else "products"
    if len(items) == 1:
        return items[0]
    conj = "এবং" if lang == "bn" else "and"
    return f"{', '.join(items[:-1])} {conj} {items[-1]}"


class MockAiQualificationProvider:
    name = MOCK_AI_PROVIDER_NAME
    provider_name = MOCK_AI_PROVIDER_NAME
    model_name = MOCK_AI_MODEL_NAME

    def qualify(self, input_data: QualificationInput) -> QualificationProviderOutput:
        lang = input_data.outreach_language
        surfaces = [
            (_norm(s.text), _norm(s.source_url) or None)
            for s in input_data.public_snippets
            if _norm(s.text)
        ]

        product_match = next(
            ((sn, url) for txt, url in surfaces if (sn := _extract_snippet(txt, _PRODUCT_CUES))),
            None,
        )
        ordering_match = next(
            ((sn, url) for txt, url in surfaces if (sn := _extract_snippet(txt, _ORDERING_CUES))),
            None,
        )

        combined = " ".join(txt for txt, _ in surfaces) or None
        products = _identify_products(input_data.category, combined)
        has_prod = product_match is not None
        has_ord = ordering_match is not None

        bname = _norm(input_data.business_name) or "This business"
        cat = _norm(input_data.category) or "retail"
        loc = _norm(input_data.location) or "Bangladesh"

        summary = (
            f"{bname} is a {cat} business in {loc}. "
            + (
                f"Public evidence highlights {_format_list(products[:3], 'en')}."
                if has_prod
                else "Public evidence does not clearly show a product catalog yet."
            )
        )
        prod_text = _format_list(products[:3], lang)
        if lang == "bn":
            fit_pitch = (
                f"দোকানমেলা {bname}-কে একটি প্রস্তুত অনলাইন স্টোরফ্রন্ট দেয়, যেখানে "
                f"{prod_text} সহজে দেখানো ও অর্ডার নেওয়া যায় এবং {loc}-এর বেশি গ্রাহকের কাছে পৌঁছানো যায়।"
            )
        else:
            fit_pitch = (
                f"DokanMela gives {bname} a ready-made online storefront to showcase "
                f"{prod_text}, take orders over Facebook and phone, and reach more customers in {loc}."
            )

        phone = _norm(input_data.public_phone)
        email = _norm(input_data.public_email)
        fb_url = next((u for u in input_data.source_urls if re.search(r"facebook\.com|fb\.com", u, re.IGNORECASE)), "")

        if phone:
            outreach = (
                f"{phone} নম্বরে হোয়াটসঅ্যাপ করে {bname}-কে দোকানমেলার অনলাইন স্টোরফ্রন্ট ও অর্ডার ব্যবস্থাপনার একটি সংক্ষিপ্ত ডেমো দিন।"
                if lang == "bn"
                else f"Send a WhatsApp message to {phone} introducing DokanMela's online storefront and offer a short demo."
            )
        elif email:
            outreach = (
                f"{email} ঠিকানায় {bname}-কে দোকানমেলার স্টোরফ্রন্ট ও ডেমোর প্রস্তাব পাঠান।"
                if lang == "bn"
                else f"Email {email} with a short introduction to DokanMela's storefront and a demo offer."
            )
        elif fb_url:
            outreach = (
                f"ফেসবুকে {fb_url} পাতায় {bname}-কে দোকানমেলার অনলাইন স্টোরফ্রন্ট সম্পর্কে বার্তা পাঠান।"
                if lang == "bn"
                else f"Message {bname} at {fb_url} on Facebook to introduce DokanMela's storefront."
            )
        else:
            outreach = (
                f"{bname}-কে দোকানমেলার স্টোরফ্রন্ট ও অর্ডার সুবিধা সম্পর্কে জানান।"
                if lang == "bn"
                else f"Introduce DokanMela's storefront and ordering features to {bname}."
            )

        draft = {
            "businessSummary": summary,
            "identifiedProducts": products,
            "hasProductShowcase": has_prod,
            "productEvidenceSnippet": product_match[0] if product_match else None,
            "productEvidenceUrl": product_match[1] if product_match else None,
            "hasOnlineOrdering": has_ord,
            "orderingEvidenceSnippet": ordering_match[0] if ordering_match else None,
            "orderingEvidenceUrl": ordering_match[1] if ordering_match else None,
            "dokanMelaFitPitch": fit_pitch,
            "recommendedOutreach": outreach,
            "outreachLanguage": lang,
        }
        return validate_provider_output(
            draft,
            input_data,
            MOCK_AI_PROVIDER_NAME,
            MOCK_AI_MODEL_NAME,
            {"mock": True, "provider": MOCK_AI_PROVIDER_NAME, "model": MOCK_AI_MODEL_NAME},
        )
