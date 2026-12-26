from datetime import datetime, timedelta, timezone

import httpx
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app import aqi_provider_data, ingest_estimates, ingest_hawanama
from app.models import AQIReading, City, Region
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
        for city in (lahore, rawalpindi, karachi):
            db.get(Region, city.region_id).name += " Division"
        lahore.latitude, lahore.longitude = 31.5204, 74.3587
        rawalpindi.latitude, rawalpindi.longitude = 33.5651, 73.0169
        karachi.latitude, karachi.longitude = 24.8607, 67.0011
        db.commit()

    now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
    measured = {"id": 21, "slug": "lahore", "state": "Punjab", "country": "Pakistan", "station_count": 8,
                "avg_aqi": 187.2, "avg_pm25": 95.5, "last_update": now.isoformat()}
    hawanama_payload = {"cities": [
        measured,
        {**measured, "id": 30, "slug": "rawalpindi", "country": "India"},
        {**measured, "id": 21, "slug": "rawalpindi"},
        {**measured, "id": 34, "slug": "karachi", "state": "Sindh", "avg_aqi": None},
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


def test_cams_keeps_completed_batches_when_rate_limited(api, monkeypatch):
    _, engine = api
    sessions = sessionmaker(engine)
    for module in (aqi_provider_data, ingest_estimates):
        monkeypatch.setattr(module, "SessionLocal", sessions)
    monkeypatch.setenv("AQMS_MODEL_ESTIMATES", "true")
    monkeypatch.setattr(ingest_estimates, "BATCH_SIZE", 1)
    with sessions.begin() as db:
        for city, coordinates in zip(db.scalars(select(City).order_by(City.id)),
                                     [(31.5204, 74.3587), (33.5651, 73.0169), (24.8607, 67.0011)], strict=True):
            city.latitude, city.longitude = coordinates
    calls = []

    def response(request):
        calls.append(float(request.url.params["latitude"]))
        if len(calls) == 2:
            return httpx.Response(429)
        return httpx.Response(200, json={
            "latitude": 31.5, "longitude": 74.4, "utc_offset_seconds": 0,
            "current": {"time": datetime.now(timezone.utc).isoformat(), "us_aqi": 195},
        })

    assert ingest_estimates.ingest_estimates(transport=httpx.MockTransport(response)) == 2
    assert calls == [31.5204, 33.5651]
    with sessions() as db:
        assert db.scalars(select(AQIReading.city_id)).all() == [1]


def test_catalogue_metadata_and_new_city_follow_geographic_scope(api):
    from test_api_access import set_role

    client, engine = api
    sessions = sessionmaker(engine)
    with sessions.begin() as db:
        db.add(Region(id=4, name="Multan Division", province_id=1))
        db.flush()
        db.add(City(id=4, name="Vehari", region_id=4))
    citizen_id, headers = register_and_login(client, "directory@example.com")
    metadata = client.get("/api/v1/catalogue", headers=headers).json()
    assert metadata["aliases"]["4"] == ["Vihari"]
    assert len(metadata["pending"]) == 7
    assert all(set(row) == {"provider_id", "name", "province", "reason"} for row in metadata["pending"])

    assert client.get("/api/v1/cities/1/pipeline", headers=headers).status_code == 403
    set_role(engine, citizen_id, "regional_officer", region=1)
    assert client.get("/api/v1/cities/1/pipeline", headers=headers).json()["required_hours"] == 240
    assert client.get("/api/v1/cities/4/pipeline", headers=headers).status_code == 404
    assert client.get("/api/v1/catalogue", headers=headers).json() == {"aliases": {}, "pending": []}
    assert client.get("/api/v1/cities/4/history", headers=headers).status_code == 404
    assert client.get("/api/v1/cities/4/forecast", headers=headers).status_code == 404

    set_role(engine, citizen_id, "provincial_admin", province=1)
    assert client.get("/api/v1/catalogue", headers=headers).json() == {"aliases": {"4": ["Vihari"]}, "pending": []}
    assert client.get("/api/v1/cities/4/history", headers=headers).status_code == 200


def test_forecast_endpoint_serves_cams_forecast_run_with_source(api, monkeypatch):
    from app import forecast_job

    client, engine = api
    sessions = sessionmaker(engine)
    monkeypatch.setattr(forecast_job, "SessionLocal", sessions)
    _, headers = register_and_login(client, "cams-forecast@example.com")
    url = "/api/v1/cities/2/forecast"
    missing = client.get(url, headers=headers).json()
    assert missing["status"] == "unavailable"
    assert missing["history_hours"] == 0 and missing["source"] is None
    latest = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    with sessions.begin() as db:
        for index in range(240):
            db.add(AQIReading(
                city_id=2,
                recorded_at=latest - timedelta(hours=239 - index),
                aqi=80 + index % 18,
                source=aqi_provider_data.CAMS_SOURCE,
            ))
    ready = client.get(url, headers=headers).json()
    assert ready["history_hours"] == ready["required_hours"] == 240
    assert "worker" in ready["reason"]
    forecast_job.publish_forecasts()
    response = client.get("/api/v1/cities/2/forecast?hours=24", headers=headers)
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "predicted"
    assert payload["source"] == aqi_provider_data.CAMS_SOURCE
    assert payload["version"] == "ridge-cams-hourly-v1"
    assert len(payload["points"]) > 0
