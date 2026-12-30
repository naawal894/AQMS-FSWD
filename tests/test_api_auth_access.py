import secrets
from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session, sessionmaker

from app.models import User

from api_access_fixtures import api, register_and_login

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


def test_account_limit_returns_retry_after(api, monkeypatch):
    client, _ = api
    monkeypatch.setattr("app.api_auth.account_delay", lambda _: 23)
    res = client.post("/api/v1/auth/login", json={"email": "qa@example.org", "password": "invalid"})
    assert res.status_code == 429 and res.headers["retry-after"] == "23"
