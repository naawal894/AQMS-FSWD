import secrets

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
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


def set_role(engine, user_id, role, *, province=None, region=None):
    with Session(engine) as db:
        user = db.get(User, user_id)
        user.role, user.province_id, user.region_id = role, province, region
        db.commit()
