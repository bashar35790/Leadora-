"""Unit/integration tests for worker Discovery, Qualification, and Export processors."""
from __future__ import annotations

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from dokan_worker.processors.discovery import DiscoveryProcessor
from dokan_worker.processors.export import ExportProcessor
from dokan_worker.processors.qualification import QualificationProcessor
from leadgen.config import EnvSettings
from leadgen.db import Base, ExportHistory, Lead, SearchJob, User, hash_password, new_uuid
from leadgen.models import JobStatus, QualificationStatus, Role, WebsiteStatus
from leadgen.stages.website_checker import WebsiteCheckerService


@pytest.fixture()
def worker_db():
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    with SessionLocal() as s:
        u = User(
            id=new_uuid(),
            email="worker@dokanmela.local",
            name="Worker Tester",
            passwordHash=hash_password("secret-1234"),
            role=Role.ADMIN,
        )
        s.add(u)
        s.commit()
        user_id = u.id
    return SessionLocal, user_id


def test_discovery_and_export_processors(worker_db):
    SessionLocal, user_id = worker_db
    settings = EnvSettings(use_mock_providers=True, redis_url="", ai_call_delay_ms=0)

    with SessionLocal() as session:
        job = SearchJob(
            id=new_uuid(),
            category="Clothing",
            location="Dhaka",
            keywords=["boutique"],
            leadLimit=5,
            createdById=user_id,
        )
        session.add(job)
        session.commit()
        job_id = job.id

    class _NoNetWebsiteChecker(WebsiteCheckerService):
        def check(self, *, business_name: str, candidate_url=None, candidate_urls=None, now=None, refresh=False):
            from datetime import datetime, timezone
            from leadgen.stages.website_checker import WebsiteCheckResult

            if candidate_url:
                return WebsiteCheckResult(
                    business_name=business_name,
                    status=WebsiteStatus.HAS_WEBSITE,
                    reason="VERIFIED_BRANDED_SITE",
                    website_url=candidate_url,
                    normalized_domain="tanvirfashion.com.bd",
                    checked_at=datetime.now(timezone.utc),
                    evidence_snippet="Official store",
                    evidence_url=candidate_url,
                )
            return WebsiteCheckResult(
                business_name=business_name,
                status=WebsiteStatus.NO_WEBSITE_FOUND,
                reason="NO_CANDIDATE",
                website_url=None,
                normalized_domain=None,
                checked_at=datetime.now(timezone.utc),
                evidence_snippet="No candidate website",
                evidence_url=None,
            )

    with SessionLocal() as session:
        res = DiscoveryProcessor(
            session,
            settings=settings,
            website_checker=_NoNetWebsiteChecker(),
        ).process({"searchJobId": job_id})
        assert res["status"] == JobStatus.COMPLETED.value
        assert res["totalFound"] > 0
        assert res["qualifiedCount"] > 0

        leads = list(session.scalars(select(Lead).where(Lead.createdById == user_id)).all())
        assert len(leads) == res["totalFound"]
        lead_ids = [l.id for l in leads]

        history = ExportHistory(
            id=new_uuid(),
            spreadsheetId="mock-sheet-id",
            sheetName="Leads",
            totalExported=0,
            createdById=user_id,
        )
        session.add(history)
        session.commit()
        history_id = history.id

    with SessionLocal() as session:
        exp = ExportProcessor(session, settings=settings).process(
            {"exportHistoryId": history_id, "leadIds": lead_ids}
        )
        assert exp["totalExported"] == len(lead_ids)


def test_qualification_processor_prefilter_failure(worker_db):
    SessionLocal, user_id = worker_db
    settings = EnvSettings(use_mock_providers=True, redis_url="", ai_call_delay_ms=0)

    with SessionLocal() as session:
        lead = Lead(
            id=new_uuid(),
            businessName="No FB Shop",
            normalizedName="no fb shop",
            category="Clothing",
            location="Dhaka",
            createdById=user_id,
            websiteStatus=WebsiteStatus.NO_WEBSITE_FOUND,
            facebookUrl=None,
        )
        session.add(lead)
        session.commit()
        lead_id = lead.id

    with SessionLocal() as session:
        out = QualificationProcessor(session, settings=settings).process({"leadId": lead_id})
        assert out["qualificationStatus"] == QualificationStatus.FAILED.value
        assert out["skipped"] is True
