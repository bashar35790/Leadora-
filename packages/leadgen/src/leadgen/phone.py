"""Bangladeshi phone number normalization (E.164 +8801XXXXXXXXX) and WhatsApp links."""
from __future__ import annotations

import re

import phonenumbers
from phonenumbers import PhoneNumberFormat, PhoneNumberType

_BENGALI_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
_BD_MOBILE_RE = re.compile(r"^(?:\+?88)?(01[3-9]\d{8})$")


def convert_bengali_digits_to_ascii(value: str) -> str:
    """Convert Bengali numeric glyphs (০-৯) to standard ASCII digits (0-9)."""
    return value.translate(_BENGALI_DIGITS)


def normalize_phone(raw: str | None, region: str = "BD") -> tuple[str | None, bool]:
    """Return (E.164 number or None, is_mobile). Invalid numbers give (None, False).

    Supports Bengali numerals (০-৯), local 01... formats, 8801..., and +8801...
    via ``phonenumbers`` with strict fallback regex for BD mobile operators 013-019.
    """
    if not raw or not isinstance(raw, str) or not raw.strip():
        return None, False

    converted = convert_bengali_digits_to_ascii(raw.strip())
    cleaned = re.sub(r"[\s\-().]", "", converted)

    # Fast-path for BD mobile numbers (013-019 + 8 digits)
    if region.upper() == "BD":
        m = _BD_MOBILE_RE.match(cleaned)
        if m:
            return f"+88{m.group(1)}", True

    try:
        num = phonenumbers.parse(converted, region)
    except phonenumbers.NumberParseException:
        return None, False

    if not phonenumbers.is_valid_number(num):
        return None, False

    e164 = phonenumbers.format_number(num, PhoneNumberFormat.E164)
    is_mobile = phonenumbers.number_type(num) in (
        PhoneNumberType.MOBILE,
        PhoneNumberType.FIXED_LINE_OR_MOBILE,
    )
    return e164, is_mobile


def normalize_bd_phone(raw: str | None) -> str | None:
    """Normalize a Bangladeshi phone number to strict E.164 (+8801XXXXXXXXX), or None."""
    e164, _ = normalize_phone(raw, region="BD")
    if e164 and e164.startswith("+8801") and len(e164) == 14:
        return e164
    return None


def is_valid_bd_phone(raw: str | None) -> bool:
    return normalize_bd_phone(raw) is not None


def wa_link(e164: str | None) -> str | None:
    """Return wa.me link for a normalized E.164 number (digits only, no plus)."""
    if not e164:
        return None
    digits = e164.lstrip("+").strip()
    return f"https://wa.me/{digits}" if digits else None
