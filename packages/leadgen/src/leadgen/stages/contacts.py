"""Public contact extraction (phone, email, WhatsApp) and mandatory source attribution logging."""
from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import LeadContact, new_uuid
from ..models import ContactType, VerificationStatus
from ..phone import convert_bengali_digits_to_ascii, normalize_bd_phone

_EMAIL_RE = re.compile(r"[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+", re.IGNORECASE)
_PHONE_RE = re.compile(r"(?:\+?88[\s\-.]?)?0?1[3-9](?:[\s\-.]?\d){8}")
_WA_LINK_RE = re.compile(r"(?:https?://)?(?:wa\.me|api\.whatsapp\.com/send\?phone=)/?(\+?\d{10,15})", re.IGNORECASE)

_PLACEHOLDER_EMAIL_DOMAINS = frozenset({
    "example.com", "example.org", "example.net", "test.com", "domain.com",
    "email.com", "yoursite.com", "sentry.io", "wixpress.com",
})


@dataclass
class ExtractedContact:
    type: ContactType
    value: str
    source_url: str
    extracted_at: datetime


class ContactExtractorService:
    def extract(
        self,
        *,
        source_url: str,
        text: str = "",
        phone_hint: str | None = None,
        email_hint: str | None = None,
        now: datetime | None = None,
    ) -> list[ExtractedContact]:
        src = (source_url or "").strip()
        if not src:
            raise ValueError("source_url is mandatory for extracted contacts")

        dt = now or datetime.now(timezone.utc)
        contacts: list[ExtractedContact] = []
        seen: set[tuple[ContactType, str]] = set()

        def add(ctype: ContactType, value: str | None) -> None:
            if not value:
                return
            key = (ctype, value)
            if key not in seen:
                seen.add(key)
                contacts.append(ExtractedContact(type=ctype, value=value, source_url=src, extracted_at=dt))

        if phone_hint:
            add(ContactType.PHONE, normalize_bd_phone(phone_hint))

        converted_text = convert_bengali_digits_to_ascii(text or "")

        for m in _WA_LINK_RE.finditer(converted_text):
            norm_wa = normalize_bd_phone(m.group(1))
            if norm_wa:
                add(ContactType.WHATSAPP, norm_wa)

        for m in _PHONE_RE.finditer(converted_text):
            norm_ph = normalize_bd_phone(m.group(0))
            if norm_ph:
                add(ContactType.PHONE, norm_ph)

        for raw_email in [email_hint or "", *_EMAIL_RE.findall(converted_text)]:
            cleaned = raw_email.strip().lower()
            if not cleaned or "@" not in cleaned:
                continue
            domain = cleaned.split("@", 1)[1]
            if domain in _PLACEHOLDER_EMAIL_DOMAINS or domain.endswith((".png", ".jpg", ".jpeg", ".webp", ".svg")):
                continue
            add(ContactType.EMAIL, cleaned)

        return contacts


class ContactVerificationService:
    def __init__(self, session: Session) -> None:
        self.session = session

    def record_contacts(
        self,
        *,
        lead_id: str,
        contacts: list[ExtractedContact],
        verification_status: VerificationStatus = VerificationStatus.UNVERIFIED,
    ) -> list[LeadContact]:
        saved: list[LeadContact] = []
        for item in contacts:
            if not item.source_url or not item.source_url.strip():
                raise ValueError("LeadContact requires a non-empty sourceUrl")
            existing = self.session.scalar(
                select(LeadContact).where(
                    LeadContact.leadId == lead_id,
                    LeadContact.type == item.type,
                    LeadContact.value == item.value,
                )
            )
            if existing is not None:
                saved.append(existing)
                continue
            row = LeadContact(
                id=new_uuid(),
                leadId=lead_id,
                type=item.type,
                value=item.value,
                verificationStatus=verification_status,
                sourceUrl=item.source_url.strip(),
                extractedAt=item.extracted_at,
            )
            self.session.add(row)
            saved.append(row)
        self.session.flush()
        return saved
