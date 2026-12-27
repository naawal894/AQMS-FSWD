import secrets
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import City, Province, Region, User


@pytest.fixture
def api(monkeypatch):
    monkeypatch.setenv("AQMS_JWT_SECRET", secrets.token_urlsafe(48))
    monkeypatch.delenv("SMTP_HOST", raising=False)
    monkeypatch.delenv("SMTP_FROM", raising=False)
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add_all([Province(id=1, name="Punjab"), Province(id=2, name="Sindh")])
        db.add_all([
            Region(id=1, province_id=1, name="Lahore"),
            Region(id=2, province_id=1, name="Rawalpindi"),
            Region(id=3, province_id=2, name="Karachi"),
        ])
        db.add_all([
            City(id=1, region_id=1, name="Lahore"),
            City(id=2, region_id=2, name="Rawalpindi"),
            City(id=3, region_id=3, name="Karachi"),
        ])
        db.commit()

    def fixture_db():
        with Session(engine) as db:
            yield db

    app.dependency_overrides[get_db] = fixture_db
    try:
        with TestClient(app) as client:
            yield client, engine
    finally:
        app.dependency_overrides.pop(get_db, None)
        engine.dispose()


def register_and_login(client, email):
    password = secrets.token_urlsafe(20)
    registration = client.post("/api/v1/auth/register", json={
        "name": "AQMS API test", "email": email, "password": password,
    })
    assert registration.status_code == 201, registration.text
    assert registration.json()["role"] == "citizen"
    assert "password_hash" not in registration.json()
    response = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return registration.json()["id"], {"Authorization": "Bearer " + response.json()["access_token"]}


def test_public_registration_rejects_administrative_fields(api):
    client, _ = api
    response = client.post("/api/v1/auth/register", json={
        "name": "AQMS API test", "email": "test@example.com",
        "password": secrets.token_urlsafe(20), "role": "super_admin",
    })
    assert response.status_code == 422
    assert client.get("/api/v1/cities").status_code == 401


def test_register_auto_sends_verification_code_when_smtp_configured(api, monkeypatch):
    client, _ = api
    monkeypatch.setenv("SMTP_HOST", "relay.example.com")
    monkeypatch.setenv("SMTP_FROM", "alerts@example.com")
    messages = []
    monkeypatch.setattr("app.api_auth.deliver", lambda *msg: messages.append(msg) or "sent")
    email = "new-citizen@example.com"
    password = secrets.token_urlsafe(20)
    created = client.post("/api/v1/auth/register", json={
        "name": "New Citizen", "email": email, "password": password,
    })
    assert created.status_code == 201, created.text
    assert len(messages) == 1
    assert messages[0][0] == email
    assert messages[0][1] == "Verify your AQMS email"

    duplicate = client.post("/api/v1/auth/register", json={
        "name": "New Citizen", "email": email, "password": password,
    })
    assert duplicate.status_code == 409
    assert len(messages) == 1

    login = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert login.status_code == 200
    headers = {"Authorization": "Bearer " + login.json()["access_token"]}
    code = messages[0][2].strip().splitlines()[-1]
    assert len(code) == 6 and code.isdigit()
    verified = client.post("/api/v1/auth/email/verify", headers=headers, json={"code": code})
    assert verified.status_code == 200
    assert verified.json()["email_verified_at"] is not None


def test_email_challenge_verifies_only_the_requesting_account(api, monkeypatch):
    client, _ = api
    _, owner = register_and_login(client, "mail-owner@example.com")
    _, other = register_and_login(client, "other-owner@example.com")
    monkeypatch.setenv("SMTP_HOST", "relay.example.com")
    monkeypatch.setenv("SMTP_FROM", "alerts@example.com")
    messages = []

    def relay(recipient, subject, body):
        messages.append((recipient, subject, body))
        return "sent"

    monkeypatch.setattr("app.api_auth.deliver", relay)
    assert client.post("/api/v1/auth/email/challenge", headers=owner).status_code == 202
    assert client.post("/api/v1/auth/email/challenge", headers=owner).status_code == 429
    address, _, body = messages[0]
    assert address == "mail-owner@example.com" and len(messages) == 1
    payload = {"code": body.strip().splitlines()[-1]}
    assert client.post("/api/v1/auth/email/verify", headers=other, json=payload).status_code == 422
    verified = client.post("/api/v1/auth/email/verify", headers=owner, json=payload)
    assert verified.status_code == 200
    assert verified.json()["email_verified_at"] is not None
    assert client.post("/api/v1/auth/email/verify", headers=owner, json=payload).status_code == 422


def test_password_reset_uses_verified_email_and_revokes_sessions(api, monkeypatch):
    client, engine = api
    owner_email = "recovery-owner@example.com"
    owner_id, old_headers = register_and_login(client, owner_email)
    other_id, _ = register_and_login(client, "unverified@example.com")
    admin_id, _ = register_and_login(client, "operator@example.com")
    with Session(engine) as db:
        db.get(User, owner_id).email_verified_at = datetime.now(timezone.utc)
        admin = db.get(User, admin_id)
        admin.role = "super_admin"
        admin.email_verified_at = datetime.now(timezone.utc)
        db.commit()

    monkeypatch.setattr("app.api_auth.SessionLocal", sessionmaker(bind=engine))
    monkeypatch.setattr("app.api_auth.is_configured", lambda: True)
    messages = []
    monkeypatch.setattr("app.api_auth.deliver", lambda *message: messages.append(message) or "sent")
    request_code = "/api/v1/auth/password/reset/request"
    confirm = "/api/v1/auth/password/reset/confirm"
    for address in (owner_email, owner_email, "unverified@example.com", "unknown@example.com", "operator@example.com"):
        response = client.post(request_code, json={"email": address})
        assert response.status_code == 202 and response.json() == {"status": "accepted"}
    assert len(messages) == 1 and messages[0][0] == owner_email
    code = messages[0][2].splitlines()[2]
    with Session(engine) as db:
        assert db.get(User, owner_id).password_reset_hash != code
        assert db.get(User, other_id).password_reset_hash is None
        assert db.get(User, admin_id).password_reset_hash is None
    password = secrets.token_urlsafe(20)
    payload = {"email": owner_email, "code": code, "password": password}
    assert client.post(confirm, json={**payload, "email": "unverified@example.com"}).status_code == 422
    assert client.post(confirm, json={**payload, "code": secrets.token_urlsafe(24)}).status_code == 422
    assert client.get("/api/v1/auth/me", headers=old_headers).status_code == 200
    assert client.post(confirm, json=payload).status_code == 204
    assert client.post(confirm, json=payload).status_code == 422
    assert client.get("/api/v1/auth/me", headers=old_headers).status_code == 401
    assert client.post("/api/v1/auth/login", json={"email": owner_email, "password": password}).status_code == 200


def test_password_reset_rejects_expired_codes_and_reissues_after_cooldown(api, monkeypatch):
    client, engine = api
    email = "recovery-expired@example.com"
    owner_id, old_headers = register_and_login(client, email)
    with Session(engine) as db:
        db.get(User, owner_id).email_verified_at = datetime.now(timezone.utc)
        db.commit()
    monkeypatch.setattr("app.api_auth.SessionLocal", sessionmaker(bind=engine))
    monkeypatch.setattr("app.api_auth.is_configured", lambda: True)
    messages = []
    monkeypatch.setattr("app.api_auth.deliver", lambda *message: messages.append(message) or "sent")
    request_code = "/api/v1/auth/password/reset/request"
    confirm = "/api/v1/auth/password/reset/confirm"
    assert client.post(request_code, json={"email": email}).status_code == 202
    with Session(engine) as db:
        db.get(User, owner_id).password_reset_at = datetime.now(timezone.utc) - timedelta(minutes=31)
        db.commit()
    payload = {"email": email, "password": secrets.token_urlsafe(20), "code": messages[0][2].splitlines()[2]}
    assert client.post(confirm, json=payload).status_code == 422
    assert client.get("/api/v1/auth/me", headers=old_headers).status_code == 200
    assert client.post(request_code, json={"email": email}).status_code == 202
    assert len(messages) == 2
    assert client.post(confirm, json=payload).status_code == 422
    assert client.post(confirm, json={**payload, "code": messages[1][2].splitlines()[2]}).status_code == 204


def test_favorites_and_profile_are_owner_scoped(api):
    client, _ = api
    _, first = register_and_login(client, "first@example.com")
    _, second = register_and_login(client, "second@example.com")
    assert client.post("/api/v1/favorites/1", headers=first).status_code == 200
    assert client.delete("/api/v1/favorites/1", headers=second).status_code == 204
    assert len(client.get("/api/v1/favorites", headers=first).json()) == 1
    assert client.get("/api/v1/favorites", headers=second).json() == []
    assert client.patch("/api/v1/auth/me", headers=first, json={
        "name": "Updated", "region_id": 2,
    }).status_code == 422


def test_role_scope_is_loaded_from_database(api):
    client, engine = api
    user_id, headers = register_and_login(client, "officer@example.com")
    with Session(engine) as db:
        user = db.get(User, user_id)
        user.role = "regional_officer"
        user.region_id = 1
        db.commit()
    cities = client.get("/api/v1/cities", headers=headers)
    assert cities.status_code == 200, cities.text
    assert [item["city"]["id"] for item in cities.json()] == [1]
    assert cities.json()[0]["freshness"] == "unavailable"
    assert client.get("/api/v1/cities/2/history", headers=headers).status_code == 404
    assert client.post("/api/v1/favorites/1", headers=headers).status_code == 403


def set_role(engine, user_id, role, *, province=None, region=None):
    with Session(engine) as db:
        user = db.get(User, user_id)
        user.role, user.province_id, user.region_id = role, province, region
        db.commit()


def test_incident_and_requisition_role_boundaries(api):
    client, engine = api
    _, citizen = register_and_login(client, "reporter@example.com")
    regional_id, regional = register_and_login(client, "regional@example.com")
    wrong_id, wrong = register_and_login(client, "unrelated@example.com")
    provincial_id, provincial = register_and_login(client, "provincial@example.com")
    admin_id, admin = register_and_login(client, "admin@example.com")
    set_role(engine, regional_id, "regional_officer", region=1)
    set_role(engine, wrong_id, "regional_officer", region=2)
    set_role(engine, provincial_id, "provincial_admin", province=1)
    set_role(engine, admin_id, "super_admin")

    incident = client.post("/api/v1/incidents", headers=citizen, json={
        "city_id": 1, "description": "Smoke observed near the test site",
        "latitude": 31.5, "longitude": 74.3,
    })
    assert incident.status_code == 201, incident.text
    path = f"/api/v1/incidents/{incident.json()['id']}/status"
    detail = path.removesuffix("/status")
    assert client.get(detail, headers=citizen).status_code == 200
    assert client.get(detail, headers=regional).status_code == 200
    assert client.get(detail, headers=wrong).status_code == 404
    assert client.get(detail, headers=provincial).status_code == 200
    assert client.patch(path, headers=wrong, json={"status": "investigating"}).status_code == 404
    assert client.patch(path, headers=provincial, json={"status": "investigating"}).status_code == 403
    assert client.patch(path, headers=regional, json={"status": "resolved"}).status_code == 409
    assert client.patch(path, headers=regional, json={"status": "investigating"}).status_code == 200
    assert client.get("/api/v1/incidents", headers=citizen).json()[0]["status"] == "investigating"

    requisition = client.post("/api/v1/requisitions", headers=regional, json={
        "resource_type": "Inspection team", "quantity": 1,
        "justification": "Investigate the reported smoke",
    })
    assert requisition.status_code == 201, requisition.text
    path = f"/api/v1/requisitions/{requisition.json()['id']}/decision"
    detail = path.removesuffix("/decision")
    decision = {"status": "approved", "reason": "Inspection authorized for test workflow"}
    assert client.get("/api/v1/requisitions", headers=wrong).json() == []
    assert len(client.get("/api/v1/requisitions", headers=provincial).json()) == 1
    assert client.get(detail, headers=wrong).status_code == 404
    assert client.get(detail, headers=provincial).status_code == 200
    assert client.get(detail, headers=citizen).status_code == 403
    assert client.patch(path, headers=regional, json=decision).status_code == 403
    assert client.patch(path, headers=citizen, json=decision).status_code == 403
    # Out-of-scope provincial admin cannot decide
    other_prov_id, other_prov = register_and_login(client, "other-prov@example.com")
    set_role(engine, other_prov_id, "provincial_admin", province=2)
    assert client.patch(path, headers=other_prov, json=decision).status_code == 404
    # In-scope provincial admin can approve
    result = client.patch(path, headers=provincial, json=decision)
    assert result.status_code == 200, result.text
    assert result.json()["reviewed_by"] == provincial_id
    assert client.patch(path, headers=provincial, json=decision).status_code == 409
    assert client.patch(path, headers=admin, json=decision).status_code == 409
    assert client.get("/api/v1/requisitions?status=pending", headers=admin).json() == []
    assert client.get("/api/v1/requisitions?status=approved", headers=admin).json()[0]["id"] == requisition.json()["id"]
    # Super admin can also decide a pending requisition
    req2 = client.post("/api/v1/requisitions", headers=regional, json={
        "resource_type": "Air purifier", "quantity": 2,
        "justification": "Emergency school deployment",
    })
    assert req2.status_code == 201, req2.text
    res2 = client.patch(f"/api/v1/requisitions/{req2.json()['id']}/decision", headers=admin, json=decision)
    assert res2.status_code == 200 and res2.json()["reviewed_by"] == admin_id


def test_geographic_scope_and_cursor_apply_together(api):
    client, engine = api
    _, citizen = register_and_login(client, "city-reporter@example.com")
    other_id, other = register_and_login(client, "lhr-staff@example.com")
    provincial_id, provincial = register_and_login(client, "sindh-staff@example.com")
    set_role(engine, other_id, "regional_officer", province=1, region=1)
    set_role(engine, provincial_id, "provincial_admin", province=2)
    ids = []
    for city_id in (1, 3, 1, 3):
        response = client.post("/api/v1/incidents", headers=citizen, json={
            "city_id": city_id, "description": "Geographic pagination test",
            "latitude": 31.5, "longitude": 74.3,
        })
        assert response.status_code == 201, response.text
        ids.append(response.json()["id"])
    first = client.get("/api/v1/incidents?limit=1&status=pending", headers=other).json()
    assert [item["id"] for item in first] == [ids[2]]
    second = client.get(f"/api/v1/incidents?before_id={ids[2]}&limit=1", headers=other).json()
    assert [item["id"] for item in second] == [ids[0]]
    summary = client.get("/api/v1/incidents/summary", headers=provincial)
    assert summary.json() == [{"region_id": 3, "status": "pending", "count": 2}]
    assert client.get("/api/v1/cities/1/history", headers=provincial).status_code == 404
    assert client.get("/api/v1/provinces", headers=provincial).json() == [{"id": 2, "name": "Sindh"}]
    assert client.get("/api/v1/provinces", headers=other).json() == [{"id": 1, "name": "Punjab"}]
    assert len(client.get("/api/v1/provinces", headers=citizen).json()) == 2


def test_advisory_alerts_feedback_and_admin_role_contracts(api, monkeypatch):
    from datetime import datetime, timezone
    from app.aqi_provider_data import HAWANAMA_SOURCE
    from app.models import AQIReading

    client, engine = api
    _, citizen = register_and_login(client, "citizen-flow@example.com")
    officer_id, officer = register_and_login(client, "officer-flow@example.com")
    other_officer_id, other_officer = register_and_login(client, "other-officer@example.com")
    admin_id, admin = register_and_login(client, "super-flow@example.com")
    candidate_id, _ = register_and_login(client, "candidate@example.com")

    set_role(engine, officer_id, "regional_officer", province=1, region=1)
    set_role(engine, other_officer_id, "regional_officer", province=1, region=2)
    set_role(engine, admin_id, "super_admin")

    # Dynamic advisory threshold config & generation
    monkeypatch.setenv("AQMS_ADVISORY_MIN_AQI", "220")
    assert client.get("/api/v1/advisories/config", headers=citizen).status_code == 403
    cfg = client.get("/api/v1/advisories/config", headers=officer)
    assert cfg.status_code == 200 and cfg.json()["min_aqi"] == 220.0

    with Session(engine) as db:
        db.add(AQIReading(
            city_id=1, aqi=180, source=HAWANAMA_SOURCE,
            recorded_at=datetime.now(timezone.utc),
        ))
        db.commit()

    below = client.post("/api/v1/advisories/generate", headers=officer, json={"city_id": 1})
    assert below.status_code == 409 and "220" in below.json()["detail"]
    assert client.post("/api/v1/advisories/generate", headers=other_officer, json={"city_id": 1}).status_code == 404

    with Session(engine) as db:
        db.add(AQIReading(
            city_id=1, aqi=220, source=HAWANAMA_SOURCE,
            recorded_at=datetime.now(timezone.utc),
        ))
        db.commit()

    draft = client.post("/api/v1/advisories/generate", headers=officer, json={"city_id": 1})
    assert draft.status_code == 201, draft.text
    assert draft.json()["aqi"] == 220 and draft.json()["review_required"] is True
    assert "PAQI Hawanama" in draft.json()["checklist"][0]

    # Alert rules owner-scoped CRUD
    created_rule = client.post("/api/v1/alerts/rules", headers=citizen, json={
        "city_id": 1, "threshold_aqi": 150, "is_active": True,
    })
    assert created_rule.status_code == 201
    rule_id = created_rule.json()["id"]
    patched_rule = client.patch(f"/api/v1/alerts/rules/{rule_id}", headers=citizen, json={
        "city_id": 1, "threshold_aqi": 175, "is_active": False,
    })
    assert patched_rule.status_code == 200 and patched_rule.json()["threshold_aqi"] == 175
    assert client.get("/api/v1/alerts/history", headers=citizen).json() == []
    assert client.delete(f"/api/v1/alerts/rules/{rule_id}", headers=citizen).status_code == 204
    assert client.get("/api/v1/alerts/rules", headers=citizen).json() == []

    # Citizen feedback & privacy-preserving Super Admin summary
    assert client.post("/api/v1/feedback", headers=citizen, json={"region_id": 1, "rating": 6}).status_code == 422
    assert client.post("/api/v1/feedback", headers=citizen, json={"region_id": 1, "rating": 4, "comment": "Good"}).status_code == 201
    assert client.get("/api/v1/feedback/summary", headers=citizen).status_code == 403
    fb_summary = client.get("/api/v1/feedback/summary", headers=admin)
    assert fb_summary.status_code == 200
    assert fb_summary.json() == [{"region_id": 1, "count": 1, "average_rating": 4.0}]

    # Super Admin role assignment & protection of existing super_admin
    assert client.patch(f"/api/v1/admin/users/{admin_id}/role", headers=admin, json={"role": "citizen"}).status_code == 403
    assigned = client.patch(f"/api/v1/admin/users/{candidate_id}/role", headers=admin, json={
        "role": "regional_officer", "region_id": 2, "province_id": None,
    })
    assert assigned.status_code == 200
    assert assigned.json()["role"] == "regional_officer" and assigned.json()["province_id"] == 1


def test_validation_omits_submitted_secrets(api):
    client, *_ = api
    secret = secrets.token_hex(4)
    response = client.post("/api/v1/auth/register", json={
        "email": "bad@domain", "name": "Citizen", "password": secret,
    })
    assert response.status_code == 422
    assert secret not in response.text
    assert all("input" not in error for error in response.json()["detail"])


def test_six_digit_attempt_limit_and_legacy_codes(api, monkeypatch):
    from hashlib import sha256
    from app import api_auth
    client, engine = api
    uid, headers = register_and_login(client, "attempts@example.org")
    monkeypatch.setattr(api_auth, "is_configured", lambda: True)
    monkeypatch.setattr(api_auth, "deliver", lambda *args: "sent")
    monkeypatch.setattr(api_auth, "randbelow", lambda limit: 7)
    path = "/api/v1/auth/email/"
    assert client.post(path+"challenge", headers=headers).status_code == 202
    for code in ["000008"] * 5 + ["000007"]:
        assert client.post(path+"verify", headers=headers, json={"code": code}).status_code == 422
    with Session(engine) as db:
        user = db.get(User, uid)
        assert user.email_attempts == 5
        legacy = secrets.token_urlsafe(24)
        user.email_challenge_hash = sha256(legacy.encode()).hexdigest()
        user.email_attempts = 0
        db.commit()
    assert client.post(path+"verify", headers=headers, json={"code": legacy}).status_code == 200


def test_operations_scope_and_private_responses(api):
    client, engine = api
    uid, headers = register_and_login(client, "ops@example.org")
    path = "/api/v1/admin/operations"
    assert client.get(path).status_code == 401
    assert client.get(path, headers=headers).status_code == 403
    set_role(engine, uid, "super_admin")
    result = client.get(path, headers=headers)
    assert result.status_code == 200
    assert result.json()["missing"] == result.json()["total"] == 3
    assert result.headers["cache-control"] == "private, no-store"


def test_history_cache_authorizes_before_read_and_falls_back(api, monkeypatch):
    from app import operations
    from app.models import AQIReading
    from redis import ConnectionError
    client, engine = api
    uid, headers = register_and_login(client, "history-cache@example.org")
    with Session(engine) as db:
        db.add(AQIReading(city_id=1, aqi=84, source="OPEN_METEO_CAMS", recorded_at=datetime.now(timezone.utc)))
        db.commit()
    values = {}

    class Store:
        def get(self, key):
            return values.get(key)

        def set(self, key, value, ex):
            values[key] = value.decode()
            return True

        def pipeline(self):
            raise ConnectionError()

    store = Store()
    monkeypatch.setattr(operations, "record", lambda *_: None)
    monkeypatch.setattr(operations, "_retry_at", 0)
    monkeypatch.setattr(operations, "client", lambda: store)
    path = "/api/v1/cities/1/history?series=estimated"
    first = client.get(path, headers=headers)
    assert first.headers["x-aqms-cache"] == "MISS"
    hit = client.get(path, headers=headers)
    assert hit.headers["x-aqms-cache"] == "HIT"
    assert hit.json() == first.json()
    values["history-version"] = "2"
    assert client.get(path, headers=headers).headers["x-aqms-cache"] == "MISS"
    monkeypatch.setattr(store, "get", lambda key: store.pipeline())
    assert client.get(path, headers=headers).headers["x-aqms-cache"] == "BYPASS"
    set_role(engine, uid, "regional_officer", region=2, province=1)
    assert client.get(path, headers=headers).status_code == 404


def test_account_limit_returns_retry_after(api, monkeypatch):
    client, _ = api
    monkeypatch.setattr("app.api_auth.account_delay", lambda _: 23)
    res = client.post("/api/v1/auth/login", json={"email": "qa@example.org", "password": "invalid"})
    assert res.status_code == 429 and res.headers["retry-after"] == "23"


def test_role_application_workflow(api):
    client, engine = api
    applicant1_id, applicant1 = register_and_login(client, "apply-regional@example.org")
    applicant2_id, applicant2 = register_and_login(client, "apply-provincial@example.org")
    admin_id, admin = register_and_login(client, "apply-admin@example.org")
    set_role(engine, admin_id, "super_admin")

    # Cannot apply for super_admin
    bad = client.post("/api/v1/role-applications", headers=applicant1, json={
        "requested_role": "super_admin", "reason": "Want operator privileges",
    })
    assert bad.status_code == 422

    # Valid regional_officer application
    created = client.post("/api/v1/role-applications", headers=applicant1, json={
        "requested_role": "regional_officer", "region_id": 1,
        "reason": "Assigned environmental monitoring officer for Lahore Division",
    })
    assert created.status_code == 201, created.text
    app1_id = created.json()["id"]
    assert created.json()["province_id"] == 1
    assert created.json()["status"] == "pending"

    # Duplicate pending application blocked
    dup = client.post("/api/v1/role-applications", headers=applicant1, json={
        "requested_role": "provincial_admin", "province_id": 1,
        "reason": "Submitting a second pending application",
    })
    assert dup.status_code == 409

    # Valid provincial_admin application
    created2 = client.post("/api/v1/role-applications", headers=applicant2, json={
        "requested_role": "provincial_admin", "province_id": 2,
        "reason": "Provincial air-quality coordinator for Sindh",
    })
    assert created2.status_code == 201, created2.text
    app2_id = created2.json()["id"]

    # Citizens see only their own applications; super_admin sees both
    assert [r["id"] for r in client.get("/api/v1/role-applications", headers=applicant1).json()] == [app1_id]
    assert len(client.get("/api/v1/role-applications", headers=admin).json()) == 2

    # Non-admin cannot decide
    assert client.patch(
        f"/api/v1/role-applications/{app1_id}/decision", headers=applicant2,
        json={"status": "approved", "reason": "Unauthorized self-approval attempt"},
    ).status_code == 403

    # Approve applicant1 -> promoted to regional_officer in region 1
    approved = client.patch(
        f"/api/v1/role-applications/{app1_id}/decision", headers=admin,
        json={"status": "approved", "reason": "Verified regional credentials"},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"
    assert client.get("/api/v1/auth/me", headers=applicant1).json()["role"] == "regional_officer"
    assert client.get("/api/v1/auth/me", headers=applicant1).json()["region_id"] == 1

    # Already-decided application cannot be decided again
    assert client.patch(
        f"/api/v1/role-applications/{app1_id}/decision", headers=admin,
        json={"status": "denied", "reason": "Attempted reversal after approval"},
    ).status_code == 409

    # Staff cannot submit role applications
    assert client.post("/api/v1/role-applications", headers=applicant1, json={
        "requested_role": "provincial_admin", "province_id": 1,
        "reason": "Already staff member trying to apply again",
    }).status_code == 403

    # Deny applicant2 -> stays citizen
    denied = client.patch(
        f"/api/v1/role-applications/{app2_id}/decision", headers=admin,
        json={"status": "denied", "reason": "Missing verification details"},
    )
    assert denied.status_code == 200, denied.text
    assert client.get("/api/v1/auth/me", headers=applicant2).json()["role"] == "citizen"
