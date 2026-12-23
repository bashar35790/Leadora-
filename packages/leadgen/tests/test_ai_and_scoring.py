"""Unit tests for AI qualification pre-filter, fallback chain, deterministic scoring, and CSV export."""
from __future__ import annotations

from datetime import datetime, timezone

import pytest

from leadgen.adapters.ai.base import AiProviderError, AiProviderErrorKind
from leadgen.adapters.ai.chain import AiProviderChain
from leadgen.adapters.ai.mock_ai import MockAiQualificationProvider
from leadgen.config import EnvSettings
from leadgen.db import Lead, LeadContact, LeadNote, LeadSource
from leadgen.models import (
    ContactType,
    QualificationInput,
    QualificationProviderOutput,
    QualificationSnippet,
    VerificationStatus,
    WebsiteStatus,
)
from leadgen.stages.export import sanitize_csv_cell, serialize_csv_header, serialize_csv_rows
from leadgen.stages.qualify import (
    build_privacy_safe_qualification_input,
    compute_qualification_evidence_hash,
    evaluate_qualification_pre_filter,
)
from leadgen.stages.score import calculate_lead_score


def test_pre_filter_and_privacy_safe_evidence():
    ok, reasons = evaluate_qualification_pre_filter(
        facebook_url="https://facebook.com/shop",
        website_status="NO_WEBSITE_FOUND",
        has_public_phone=True,
    )
    assert ok is True and reasons == []

    ok2, reasons2 = evaluate_qualification_pre_filter(
        facebook_url=None,
        website_status="HAS_WEBSITE",
        has_public_phone=False,
    )
    assert ok2 is False
    assert set(reasons2) == {"MISSING_FACEBOOK_URL", "HAS_WEBSITE", "MISSING_PUBLIC_PHONE"}

    lead = Lead(
        id="l1",
        businessName="Test Boutique",
        normalizedName="test boutique",
        category="Clothing",
        location="Dhanmondi, Dhaka",
        city="Dhaka",
        facebookUrl="https://facebook.com/testboutique",
        normalizedPhone="+8801712345678",
        websiteStatus=WebsiteStatus.NO_WEBSITE_FOUND,
        contacts=[
            LeadContact(
                id="c1",
                leadId="l1",
                type=ContactType.PHONE,
                value="+8801712345678",
                verificationStatus=VerificationStatus.VERIFIED,
                sourceUrl="https://facebook.com/testboutique",
            )
        ],
        sources=[
            LeadSource(
                id="s1",
                leadId="l1",
                provider="OSM",
                sourceUrl="https://facebook.com/testboutique",
                metadata_={"productSnippet": "New Jamdani saree collection! Order via inbox.", "userId": "SECRET_USER_ID"},
            )
        ],
        notes=[LeadNote(id="n1", leadId="l1", userId="u1", text="INTERNAL SECRET NOTE")],
    )
    q_in = build_privacy_safe_qualification_input(lead, "bn")
    dumped = q_in.model_dump_json()
    assert "INTERNAL SECRET NOTE" not in dumped
    assert "SECRET_USER_ID" not in dumped
    assert "Jamdani saree" in dumped

    h1 = compute_qualification_evidence_hash(q_in)
    q_in_en = build_privacy_safe_qualification_input(lead, "en")
    assert compute_qualification_evidence_hash(q_in_en) == h1


def test_ai_chain_fallback_and_bad_request_halt():
    class _QuotaFailProvider:
        name = "P1"
        provider_name = "p1"
        model_name = "m1"

        def qualify(self, input_data: QualificationInput) -> QualificationProviderOutput:
            raise AiProviderError("429", AiProviderErrorKind.QUOTA, provider_name="p1", status_code=429)

    class _BadRequestProvider:
        name = "BAD"
        provider_name = "bad"
        model_name = "m-bad"

        def qualify(self, input_data: QualificationInput) -> QualificationProviderOutput:
            raise AiProviderError("400", AiProviderErrorKind.BAD_REQUEST, provider_name="bad", status_code=400)

    q_in = QualificationInput(
        business_name="Rongdhonu",
        category="Clothing",
        location="Dhanmondi, Dhaka",
        public_snippets=[
            QualificationSnippet(source="FACEBOOK", text="New saree collection, home delivery available", source_url="https://facebook.com/rongdhonu")
        ],
        source_urls=["https://facebook.com/rongdhonu"],
        public_phone="+8801712345678",
        outreach_language="bn",
    )

    # Quota error falls through to MockAiQualificationProvider
    chain = AiProviderChain(
        providers=[_QuotaFailProvider(), MockAiQualificationProvider()],
        quota=None,
        settings=EnvSettings(ai_call_delay_ms=0),
        sleep=lambda _: None,
    )
    res = chain.qualify(q_in)
    assert res.ok is True
    assert res.provider_name == "mock"
    assert res.result is not None and res.result.hasProductShowcase is True

    # Bad request stops immediately without falling through
    chain2 = AiProviderChain(
        providers=[_BadRequestProvider(), MockAiQualificationProvider()],
        quota=None,
        settings=EnvSettings(ai_call_delay_ms=0),
        sleep=lambda _: None,
    )
    res2 = chain2.qualify(q_in)
    assert res2.ok is False
    assert res2.reason == "BAD_REQUEST"
    assert len(res2.attempts) == 1


def test_deterministic_scoring_and_csv_sanitization():
    # Positive flag without snippet yields 0 for that criterion
    b = calculate_lead_score(
        has_active_facebook=True,
        website_status=WebsiteStatus.NO_WEBSITE_FOUND,
        has_public_phone=True,
        has_public_email=False,
        has_product_showcase=True,
        product_evidence_snippet="",
        has_online_ordering=True,
        ordering_evidence_snippet="Cash on delivery",
    )
    assert b.activeFacebookScore == 20
    assert b.noWebsiteScore == 30
    assert b.phoneAvailableScore == 15
    assert b.emailAvailableScore == 0
    assert b.productActivityScore == 0
    assert b.onlineOrderingScore == 10
    assert b.totalScore == 75

    assert sanitize_csv_cell("=CMD()") == "'=CMD()"
    assert sanitize_csv_cell("+8801712345678") == "'+8801712345678"
    header = serialize_csv_header()
    assert "Business Name,Category,Location" in header

    lead = Lead(
        id="l1",
        businessName="=EvilCorp",
        normalizedName="evilcorp",
        category="Clothing",
        location="Dhaka",
        websiteStatus=WebsiteStatus.NO_WEBSITE_FOUND,
        normalizedPhone="+8801712345678",
        totalScore=65,
        createdAt=datetime(2026, 1, 1, tzinfo=timezone.utc),
    )
    csv_out = serialize_csv_rows([lead])
    assert "'=EvilCorp" in csv_out
