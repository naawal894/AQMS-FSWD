import secrets

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app import seed_admin
from app.api_auth import authenticate
from app.database import Base
from app.models import AuditEvent, City, Province, Region, User


@pytest.fixture
def admin_db(monkeypatch):
    monkeypatch.setenv("AQMS_JWT_SECRET", secrets.token_urlsafe(48))
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add(Province(id=1, name="Punjab"))
        db.add(Region(id=1, province_id=1, name="Lahore Division"))
        db.add(City(id=1, region_id=1, name="Lahore"))
        db.commit()
    try:
        yield engine
    finally:
        engine.dispose()


def test_seed_admin_creates_and_is_idempotent(admin_db):
    password = secrets.token_urlsafe(18)
    with Session(admin_db) as db:
        first = seed_admin.seed_admin_account(
            db, email="Admin@Example.com", password=password, name="Root Operator"
        )
        assert first["status"] == "created"
        assert first["email"] == "admin@example.com"

        second = seed_admin.seed_admin_account(
            db, email="admin@example.com", password=password, name="Root Operator"
        )
        assert second["status"] == "exists"
        assert second["user_id"] == first["user_id"]

        user = db.get(User, first["user_id"])
        assert user.role == "super_admin"
        assert user.email_verified_at is not None
        assert user.province_id is None and user.region_id is None
        token = authenticate(db, "admin@example.com", password)
        assert token.access_token
        events = db.scalars(select(AuditEvent).where(AuditEvent.target_id == user.id)).all()
        assert len(events) == 1 and events[0].action == "admin.seeded"


def test_seed_admin_preserves_existing_super_admin_unless_allowed(admin_db):
    p1 = secrets.token_urlsafe(18)
    p2 = secrets.token_urlsafe(18)
    with Session(admin_db) as db:
        first = seed_admin.seed_admin_account(db, email="first-admin@example.com", password=p1)
        skipped = seed_admin.seed_admin_account(db, email="second-admin@example.com", password=p2)
        assert skipped["status"] == "skipped_existing_admin"
        assert skipped["user_id"] == first["user_id"]

        added = seed_admin.seed_admin_account(
            db, email="second-admin@example.com", password=p2, allow_multiple=True
        )
        assert added["status"] == "created"
        assert added["email"] == "second-admin@example.com"


def test_seed_admin_promotes_scoped_user_and_rotates_password(admin_db):
    old_pw = secrets.token_urlsafe(18)
    new_pw = secrets.token_urlsafe(18)
    with Session(admin_db) as db:
        officer = User(
            name="Officer Account",
            email="promote@example.com",
            password_hash=seed_admin.passwords.hash(old_pw),
            role="regional_officer",
            province_id=1,
            region_id=1,
        )
        db.add(officer)
        db.commit()

        promoted = seed_admin.seed_admin_account(
            db, email="promote@example.com", password=new_pw, name="Promoted Admin", update_existing=True
        )
        assert promoted["status"] == "promoted"
        db.refresh(officer)
        assert officer.role == "super_admin"
        assert officer.province_id is None and officer.region_id is None
        assert officer.name == "Promoted Admin"
        assert authenticate(db, "promote@example.com", new_pw).access_token


def test_seed_admin_rejects_short_password_and_maps_stations(admin_db):
    with Session(admin_db) as db:
        with pytest.raises(ValueError, match="12-128"):
            seed_admin.seed_admin_account(db, email="bad@example.com", password="short")

        mapped = seed_admin.seed_station_mappings(db, "Lahore:11765")
        assert mapped == [("Lahore", "11765")]
        assert db.get(City, 1).waqi_station_id == "11765"


def test_cli_skip_if_unconfigured(monkeypatch, admin_db):
    monkeypatch.delenv("AQMS_ADMIN_EMAIL", raising=False)
    monkeypatch.delenv("AQMS_ADMIN_PASSWORD", raising=False)
    monkeypatch.setattr(seed_admin, "SessionLocal", lambda: Session(admin_db))
    assert seed_admin.main(["--skip-if-unconfigured"]) == 0
