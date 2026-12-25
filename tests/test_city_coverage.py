from datetime import datetime, timedelta, timezone

import httpx
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app import aqi_provider_data, ingest_estimates, ingest_hawanama
from app.models import AQIReading, City
from test_api_access import api, register_and_login


def test_provider_inputs_are_stored_separately_and_recover_after_an_outage(api, monkeypatch):
    client, engine = api
    sessions = sessionmaker(engine)
    for module in (aqi_provider_data, ingest_hawanama, ingest_estimates):
        monkeypatch.setattr(module, "SessionLocal", sessions)
    monkeypatch.setenv("AQMS_HAWANAMA", "true")
    monkeypatch.setenv("AQMS_MODEL_ESTIMATES", "true")
    with sessions() as db:
        lahore, rawalpindi, karachi = db.scalars(select(City).order_by(City.id)).all()
        lahore.latitude, lahore.longitude = 31.5204, 74.3587
        rawalpindi.latitude, rawalpindi.longitude = 33.5651, 73.0169
        karachi.latitude, karachi.longitude = 24.8607, 67.0011
        db.commit()

    now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
    measured = {"slug": "lahore", "state": "Punjab", "country": "Pakistan", "station_count": 8,
                "avg_aqi": 187.2, "avg_pm25": 95.5, "last_update": now.isoformat()}
    hawanama_payload = {"cities": [
        measured,
        {**measured, "slug": "rawalpindi", "country": "India"},
        {**measured, "slug": "karachi", "state": "Sindh", "avg_aqi": None},
    ]}

    def from_hawanama(request):
        assert request.url.path == "/api/v1/cities"
        return httpx.Response(200, json=hawanama_payload)

    def from_cams(request):
        assert request.url.params["domains"] == "cams_global"
        return httpx.Response(200, json=[
            {"latitude": 31.5, "longitude": 74.4, "utc_offset_seconds": 0,
             "current": {"time": now.isoformat(), "us_aqi": 195}},
            {"latitude": 33.6, "longitude": 73.0, "utc_offset_seconds": 0, "location_id": 1,
             "current": {"time": now.isoformat(), "us_aqi": 124}},
            {"latitude": 24.9, "longitude": 67.0, "utc_offset_seconds": 0, "location_id": 2,
             "current": {"time": (now + timedelta(hours=1)).isoformat(), "us_aqi": 90}},
        ])

    for _ in range(2):
        assert ingest_hawanama.ingest_hawanama(transport=httpx.MockTransport(from_hawanama)) == 2
        assert ingest_estimates.ingest_estimates(transport=httpx.MockTransport(from_cams)) == 1
    with sessions() as db:
        assert len(db.scalars(select(AQIReading)).all()) == 3

    _, headers = register_and_login(client, "providers@example.com")

    def snapshots():
        return {row["city"]["name"]: row for row in client.get("/api/v1/cities", headers=headers).json()}

    cities = snapshots()
    assert cities["Lahore"]["display_kind"] == "station"
    assert cities["Lahore"]["observation"]["source"] == aqi_provider_data.HAWANAMA_SOURCE
    assert cities["Lahore"]["observation"]["pm25"] == 95.5
    assert cities["Rawalpindi"]["display_kind"] == "estimate"
    assert cities["Rawalpindi"]["observation"] is None
    assert cities["Karachi"]["display_kind"] == "unavailable"

    outage = httpx.MockTransport(lambda _: httpx.Response(503))
    assert ingest_hawanama.ingest_hawanama(transport=outage) == 3
    with sessions() as db:
        row = db.scalar(select(AQIReading).where(AQIReading.source == aqi_provider_data.HAWANAMA_SOURCE))
        row.recorded_at = now - timedelta(hours=4)
        db.commit()
    cities = snapshots()
    assert cities["Lahore"]["display_kind"] == "estimate"
    assert cities["Lahore"]["observation"]["aqi"] == 187.2
    history = "/api/v1/cities/1/history"
    assert client.get(history, headers=headers).json() == []
    assert client.get(history + "?series=hawanama", headers=headers).json()[0]["source"] == aqi_provider_data.HAWANAMA_SOURCE
    assert client.get(history + "?series=estimated", headers=headers).json()[0]["source"] == aqi_provider_data.CAMS_SOURCE
    assert client.get("/api/v1/cities/1/forecast", headers=headers).json()["status"] == "unavailable"

    assert ingest_hawanama.ingest_hawanama(transport=httpx.MockTransport(from_hawanama)) == 2
    assert snapshots()["Lahore"]["display_kind"] == "station"
