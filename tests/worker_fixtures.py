import secrets
from datetime import datetime, timezone

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import aqi_provider_data, forecast_job, ingest_estimates, ingest_waqi, worker
from app.database import Base
from app.models import AlertRule, City, Province, Region, User

@pytest.fixture
def worker_db(monkeypatch):
    engine = create_engine("sqlite://", poolclass=StaticPool)
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine)
    monkeypatch.setattr(worker, "SessionLocal", sessions)
    monkeypatch.setattr(forecast_job, "SessionLocal", sessions)
    monkeypatch.setattr(ingest_waqi, "SessionLocal", sessions)
    monkeypatch.setattr(ingest_estimates, "SessionLocal", sessions)
    monkeypatch.setattr(aqi_provider_data, "SessionLocal", sessions)
    with sessions() as db:
        db.add_all([
            Province(id=1, name="Worker test province"),
            Region(id=1, province_id=1, name="Worker test region"),
            City(id=1, region_id=1, name="Worker test city", waqi_station_id="1"),
            User(id=1, name="Worker test account", email="worker@example.com",
                 password_hash=secrets.token_urlsafe(32), email_verified_at=datetime.now(timezone.utc)),
            AlertRule(id=1, user_id=1, city_id=1, threshold_aqi=100),
        ])
        db.commit()
    yield sessions
    engine.dispose()
