import secrets
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import aqi_provider_data, forecast_job, ingest_estimates, ingest_waqi, worker
from app.database import Base
from app.models import AQIReading, AlertHistory, AlertRule, City, Forecast, ForecastRun, Province, Region, User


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


def test_alert_claim_is_deduplicated(worker_db, monkeypatch):
    with worker_db() as db:
        now = datetime.now(timezone.utc)
        db.get(City, 1).waqi_station_id = None
        db.add(AQIReading(city_id=1, recorded_at=now - timedelta(minutes=1),
                          fetched_at=now, aqi=150, source=aqi_provider_data.HAWANAMA_SOURCE))
        db.commit()
    emails = []

    def sent(email, city, reading, threshold):
        emails.append((email, reading.id))
        return "sent"

    monkeypatch.setattr(worker, "send_notification", sent)
    worker.process_alerts()
    worker.process_alerts()
    with worker_db() as db:
        attempts = db.scalars(select(AlertHistory)).all()
        assert len(attempts) == 1
        assert attempts[0].sent_at is not None
        assert attempts[0].status == "sent"
    assert len(emails) == 1


def test_alerts_skip_stale_hawanama_and_ignore_waqi(worker_db, monkeypatch):
    with worker_db() as db:
        now = datetime.now(timezone.utc)
        city = db.get(City, 1)
        city.waqi_polled_at = now
        city.waqi_poll_status = "ok"
        db.add_all([
            AQIReading(city_id=1, recorded_at=now - timedelta(hours=4),
                       fetched_at=now, aqi=150, source=aqi_provider_data.HAWANAMA_SOURCE),
            AQIReading(city_id=1, recorded_at=now - timedelta(minutes=1),
                       fetched_at=now, aqi=150, source="WAQI", station_id="1"),
        ])
        db.commit()

    def unexpected_send(*args):
        pytest.fail("A stale Hawanama or WAQI reading triggered an email")

    monkeypatch.setattr(worker, "send_notification", unexpected_send)
    worker.process_alerts()
    with worker_db() as db:
        assert db.scalar(select(func.count(AlertHistory.id))) == 0


def test_publish_evaluates_verified_hourly_history(worker_db):
    latest = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    with worker_db() as db:
        for index in range(240):
            db.add(AQIReading(
                city_id=1, recorded_at=latest - timedelta(hours=239 - index),
                aqi=100 + index % 24, source="WAQI", station_id="1",
            ))
        db.commit()
    forecast_job.publish_forecasts()
    forecast_job.publish_forecasts()
    with worker_db() as db:
        run = db.scalars(select(ForecastRun)).one()
        assert run.evaluation["origins"] == 3
        assert run.evaluation["24"]["mae"] >= 0
        assert run.evaluation["48"]["rmse"] >= 0
        assert db.scalar(select(func.count(Forecast.id)).where(Forecast.run_id == run.id)) == 48


def test_waqi_poll_deduplicates_and_preserves_cache_on_timeout(worker_db, monkeypatch, caplog):
    token = "waqi-test-token"
    monkeypatch.setenv("WAQI_API_TOKEN", token)
    caplog.set_level("INFO", logger="httpx")
    observed = datetime.now(timezone.utc) - timedelta(minutes=10)
    calls = []

    def respond(request):
        calls.append(request.url.path)
        assert request.url.params["token"] == token
        if len(calls) == 3:
            raise httpx.ReadTimeout("simulated timeout", request=request)
        return httpx.Response(200, json={
            "status": "ok", "data": {"idx": 1, "aqi": 123, "time": {"iso": observed.isoformat()}},
        })

    client = httpx.Client
    monkeypatch.setattr(ingest_waqi.httpx, "Client", lambda **kwargs: client(
        transport=httpx.MockTransport(respond), **kwargs,
    ))
    assert ingest_waqi.ingest(city_id=1) == 0
    assert ingest_waqi.ingest(city_id=1) == 0
    assert ingest_waqi.ingest(city_id=1) == 1
    assert calls == ["/feed/@1/"] * 3
    assert token not in caplog.text
    with worker_db() as db:
        row = db.scalars(select(AQIReading)).one()
        assert row.station_id == "1"
        assert row.recorded_at.replace(tzinfo=timezone.utc) == observed
        assert row.fetched_at > row.recorded_at
        assert row.aqi == 123 and row.pm25 is None
        assert db.get(City, 1).waqi_poll_status == "unavailable"


def test_waqi_rejects_other_station(worker_db, monkeypatch):
    monkeypatch.setenv("WAQI_API_TOKEN", "test-token")
    client = httpx.Client
    monkeypatch.setattr(ingest_waqi.httpx, "Client", lambda **kwargs: client(
        transport=httpx.MockTransport(lambda request: httpx.Response(200, json={
            "status": "ok", "data": {"idx": 999, "aqi": 123},
        })), **kwargs,
    ))
    assert ingest_waqi.ingest(city_id=1) == 1
    with worker_db() as db:
        assert db.scalar(select(func.count(AQIReading.id))) == 0
        assert db.get(City, 1).waqi_poll_status == "unavailable"


def test_backfill_cams_history_stores_past_only_and_skips_sufficient(worker_db, monkeypatch):
    monkeypatch.setenv("AQMS_MODEL_ESTIMATES", "true")
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    with worker_db() as db:
        city = db.get(City, 1)
        city.latitude, city.longitude = 31.5204, 74.3587
        db.commit()
    times = [(now - timedelta(hours=3)).isoformat(), (now - timedelta(hours=2)).isoformat(),
             (now - timedelta(hours=1)).isoformat(), (now + timedelta(hours=2)).isoformat()]
    calls = []

    def respond(request):
        calls.append(dict(request.url.params))
        return httpx.Response(200, json={
            "latitude": 31.5, "longitude": 74.4, "utc_offset_seconds": 0,
            "hourly": {"time": times, "us_aqi": [110, 115, 120, 999]},
        })

    assert ingest_estimates.backfill_cams_history(past_days=14, min_hours=2, transport=httpx.MockTransport(respond)) == 0
    assert len(calls) == 1 and calls[0]["past_days"] == "14"
    with worker_db() as db:
        stored = db.scalars(select(AQIReading).where(AQIReading.source == aqi_provider_data.CAMS_SOURCE)).all()
        assert len(stored) == 3
        assert all(row.aqi != 999 for row in stored)
    # City now has 3 rows >= min_hours=2, so no HTTP request should fire.
    assert ingest_estimates.backfill_cams_history(past_days=14, min_hours=2, transport=httpx.MockTransport(respond)) == 0
    assert len(calls) == 1


def test_backfill_repairs_gaps_even_when_total_row_count_is_sufficient(worker_db, monkeypatch):
    monkeypatch.setenv("AQMS_MODEL_ESTIMATES", "true")
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    with worker_db.begin() as db:
        city = db.get(City, 1)
        city.latitude, city.longitude = 31.5204, 74.3587
        for hour in (0, 1, 3, 4):
            db.add(AQIReading(city_id=1, source=aqi_provider_data.CAMS_SOURCE,
                              recorded_at=now - timedelta(hours=hour), aqi=80))
    calls = []
    def respond(request):
        calls.append(request.url)
        return httpx.Response(200, json={
            "latitude": 31.5, "longitude": 74.4, "utc_offset_seconds": 0,
            "hourly": {"time": [(now - timedelta(hours=2)).isoformat()], "us_aqi": [82]},
        })
    for _ in range(2):
        assert ingest_estimates.backfill_cams_history(min_hours=4, transport=httpx.MockTransport(respond)) == 0
    assert len(calls) == 1


def test_publish_forecasts_uses_cams_fallback_and_prefers_waqi(worker_db):
    latest = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    with worker_db() as db:
        db.add(City(id=2, region_id=1, name="CAMS only city", waqi_station_id=None))
        for index in range(240):
            ts = latest - timedelta(hours=239 - index)
            db.add(AQIReading(city_id=2, recorded_at=ts, aqi=90 + index % 20, source=aqi_provider_data.CAMS_SOURCE))
            db.add(AQIReading(city_id=1, recorded_at=ts, aqi=140 + index % 20, source=aqi_provider_data.CAMS_SOURCE))
            db.add(AQIReading(city_id=1, recorded_at=ts, aqi=100 + index % 24, source="WAQI", station_id="1"))
        db.commit()
    forecast_job.publish_forecasts()
    with worker_db() as db:
        runs = {run.city_id: run for run in db.scalars(select(ForecastRun)).all()}
        assert runs[1].evaluation["source"] == "WAQI"
        assert runs[1].version == "ridge-verified-hourly-v1"
        assert runs[2].evaluation["source"] == aqi_provider_data.CAMS_SOURCE
        assert runs[2].version == "ridge-cams-hourly-v1"
        assert db.scalar(select(func.count(Forecast.id)).where(Forecast.run_id == runs[2].id)) == 48


def test_forecast_cycle_survives_outage_without_sending_alerts(monkeypatch):
    calls = []

    def outage():
        raise RuntimeError("offline")

    monkeypatch.setattr(worker, "ingest_hawanama", outage)
    for name in ("backfill_cams_history", "ingest_estimates", "ingest", "publish_forecasts", "process_alerts"):
        monkeypatch.setattr(worker, name, lambda name=name: calls.append(name))
    worker.run_cycle(alerts=False)
    assert calls == ["backfill_cams_history", "ingest_estimates", "ingest", "publish_forecasts"]


def test_rolling_cams_holdouts_use_separate_measurements(worker_db):
    latest = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    with worker_db.begin() as db:
        for i in range(336):
            stamp = latest - timedelta(hours=i)
            db.add(AQIReading(city_id=1, source=aqi_provider_data.CAMS_SOURCE,
                              recorded_at=stamp, aqi=120))
            if i < 72:
                db.add(AQIReading(city_id=1, source=aqi_provider_data.HAWANAMA_SOURCE,
                                  recorded_at=stamp, aqi=100))
    forecast_job.publish_forecasts()
    with worker_db() as db:
        run = db.scalars(select(ForecastRun)).one()
        assert run.evaluation["origins"] == 5
        assert run.evaluation["48"]["measured_check"] == {
            "source": "PAQI_HAWANAMA", "samples": 72, "mae": 20.0}
