"""Integration tests for FastAPI REST endpoints (auth, CSRF, RBAC, leads, discovery, exports, settings)."""
from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from dokan_api import queue_client as qc_mod
from dokan_api.deps import get_db
from dokan_api.main import create_app
from dokan_api.security import AUTH_COOKIE_NAME, login_rate_limiter
from leadgen.config import EnvSettings
from leadgen.db import Base, Lead, User, hash_password, new_uuid, seed_db
from leadgen.models import Role, WebsiteStatus


@pytest.fixture()
def test_env(monkeypatch):
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    settings = EnvSettings(
        node_env="test",
        jwt_secret="test-jwt-secret-key-at-least-32-chars",
        use_mock_providers=True,
        redis_url="",
        allowed_origins="http://localhost:3000,http://testserver",
    )

    with SessionLocal() as session:
        seed_db(session, settings)
        session.add(
            User(
                id=new_uuid(),
                email="member@dokanmela.local",
                name="Team Member",
                passwordHash=hash_password("member-password-123"),
                role=Role.MEMBER,
            )
        )
        session.commit()

    enqueued_jobs: list[tuple[str, str, dict]] = []

    def fake_enqueue(queue_name: str, *, job_id: str, payload: dict):
        enqueued_jobs.append((queue_name, job_id, payload))
        return {"jobId": job_id, "status": "QUEUED"}

    monkeypatch.setattr(qc_mod.queue_client, "enqueue", fake_enqueue)
    login_rate_limiter._memory.clear()

    app = create_app(settings)

    def override_db():
        s = SessionLocal()
        try:
            yield s
        finally:
            s.close()

    from leadgen.config import get_settings
    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_settings] = lambda: settings

    return TestClient(app), SessionLocal, enqueued_jobs


def test_health_and_auth_and_csrf(test_env):
    client, _, _ = test_env
    assert client.get("/health").status_code == 200
    assert client.get("/api/v1").status_code == 200

    # Unauthenticated -> 401
    assert client.get("/api/v1/auth/me").status_code == 401

    # CSRF origin rejection
    bad_origin = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@dokanmela.local", "password": "change-me-in-production"},
        headers={"Origin": "https://evil.example"},
    )
    assert bad_origin.status_code == 403

    # Non-JSON Content-Type rejection
    bad_ct = client.post(
        "/api/v1/auth/login",
        content="email=a&password=b",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    assert bad_ct.status_code == 403

    # Valid admin login sets HS256 JWT cookie
    resp = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@dokanmela.local", "password": "change-me-in-production"},
    )
    assert resp.status_code == 200
    assert AUTH_COOKIE_NAME in resp.cookies
    assert resp.json()["data"]["user"]["role"] == "ADMIN"

    me = client.get("/api/v1/auth/me")
    assert me.status_code == 200
    assert me.json()["data"]["user"]["email"] == "admin@dokanmela.local"


def test_rate_limiter_and_rbac(test_env):
    client, _, _ = test_env

    # 5 failed attempts allowed -> 6th returns 429
    for _ in range(5):
        r = client.post(
            "/api/v1/auth/login",
            json={"email": "admin@dokanmela.local", "password": "wrong-password"},
        )
        assert r.status_code == 401
    r6 = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@dokanmela.local", "password": "wrong-password"},
    )
    assert r6.status_code == 429

    # Clear limiter and sign in as MEMBER
    login_rate_limiter._memory.clear()
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "member@dokanmela.local", "password": "member-password-123"},
    )
    assert login.status_code == 200

    # MEMBER cannot access /users or PUT /settings/app
    assert client.get("/api/v1/users").status_code == 403
    assert client.put("/api/v1/settings/app", json={"outreachLanguage": "en"}).status_code == 403
    assert client.get("/api/v1/settings/app").status_code == 200


def test_leads_discovery_exports_and_analytics(test_env):
    client, SessionLocal, enqueued_jobs = test_env
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@dokanmela.local", "password": "change-me-in-production"},
    )
    assert login.status_code == 200

    # Leads list & filter
    leads_resp = client.get("/api/v1/leads", params={"websiteStatus": "NO_WEBSITE_FOUND", "includeUnknown": "false"})
    assert leads_resp.status_code == 200
    leads = leads_resp.json()["data"]["leads"]
    assert len(leads) == 3

    lead_id = leads[0]["id"]
    detail = client.get(f"/api/v1/leads/{lead_id}")
    assert detail.status_code == 200
    assert detail.json()["data"]["lead"]["aiQualification"]["providerName"] == "seed"

    # Update status + note + activity
    patch = client.patch(f"/api/v1/leads/{lead_id}", json={"status": "REVIEWED"})
    assert patch.status_code == 200
    note = client.post(f"/api/v1/leads/{lead_id}/notes", json={"text": "Called merchant"})
    assert note.status_code == 201
    act = client.get(f"/api/v1/leads/{lead_id}/activity")
    assert act.status_code == 200
    actions = [a["action"] for a in act.json()["data"]["activities"]]
    assert "STATUS_UPDATED" in actions and "NOTE_CREATED" in actions

    # Analytics overview
    ana = client.get("/api/v1/analytics/overview")
    assert ana.status_code == 200
    assert ana.json()["data"]["totalLeads"] == 5

    # Discovery job enqueue
    disc = client.post(
        "/api/v1/discovery/search",
        json={"category": "Clothing", "location": "Dhanmondi, Dhaka", "leadLimit": 20},
    )
    assert disc.status_code == 202
    assert any(q == "queue:discovery" for q, _, _ in enqueued_jobs)

    # CSV Export
    csv_resp = client.get("/api/v1/leads/export/csv")
    assert csv_resp.status_code == 200
    assert "Business Name,Category,Location" in csv_resp.text

    # Sheets Export (202)
    sheets_resp = client.post(
        "/api/v1/leads/export/sheets",
        json={"spreadsheetId": "sheet-123456", "leadIds": [lead_id]},
    )
    assert sheets_resp.status_code == 202
    assert any(q == "queue:export" for q, _, _ in enqueued_jobs)
