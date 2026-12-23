"""Shared Pydantic validation types for the API."""
from __future__ import annotations

import re
from typing import Annotated

from email_validator import EmailNotValidError, validate_email
from pydantic import AfterValidator

# Conservative RFC-5322-style fallback that accepts reserved local domains
# (e.g. ``@dokanmela.local``) used by seeded accounts and local development.
_FALLBACK_EMAIL_RE = re.compile(
    r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+"
    r"@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
    r"(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$"
)


def _validate_email(value: str) -> str:
    """Validate an email address without rejecting reserved names such as ``.local``.

    The platform seeds and tests with ``@dokanmela.local`` accounts, which
    ``EmailStr`` rejects because ``.local`` is a reserved TLD. Deliverability is
    not checked here; only syntax and domain structure are validated.
    """
    candidate = value.strip()
    try:
        return validate_email(
            candidate,
            check_deliverability=False,
            test_environment=True,
        ).normalized
    except EmailNotValidError as exc:
        if candidate and len(candidate) <= 254 and _FALLBACK_EMAIL_RE.match(candidate):
            local, _, domain = candidate.rpartition("@")
            return f"{local}@{domain.lower()}"
        raise ValueError(str(exc)) from exc


EmailAddress = Annotated[str, AfterValidator(_validate_email)]
