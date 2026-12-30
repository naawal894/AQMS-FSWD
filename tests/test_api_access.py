from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.models import User

from api_access_fixtures import api, register_and_login, set_role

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
