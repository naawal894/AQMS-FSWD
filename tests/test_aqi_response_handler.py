
import uuid
import pytest

from datetime import datetime, timedelta, timezone

from app.database import SessionLocal, engine
from app.models import Region, City, AQIReading
from app.aqi_response_handler import handle_waqi_response


@pytest.fixture
def test_case():

    db = SessionLocal()

    region = db.query(Region).first()

    city = City(
        name="HandlerTest" + uuid.uuid4().hex[:12],
        region_id=region.id,
        latitude=31.52,
        longitude=74.35
    )

    db.add(city)
    db.commit()
    db.refresh(city)

    try:
        yield db, city

    finally:
        db.rollback()

        db.query(AQIReading).filter_by(
            city_id=city.id
        ).delete()

        db.delete(city)
        db.commit()
        db.close()


def sample_payload(hours_ago=0.2):
    timestamp = (
        datetime.now(timezone.utc)
        - timedelta(hours=hours_ago)
    )

    return {
        "status": "ok",
        "data": {
            "aqi": 145,
            "time": {
                "iso": timestamp.isoformat()
            },
            "iaqi": {
                "pm25": {"v": 90},
                "pm10": {"v": 70}
            }
        }
    }


# TEST 1: Valid observation saves successfully
def test_valid_response(test_case):
    db, city = test_case

    result = handle_waqi_response(
        db, city.name, sample_payload()
    )

    assert result["status"] == "saved"
    assert result["aqi"] == 145
    assert result["is_cached"] is False
    assert result["recorded_at"] is not None


# TEST 2: API failure returns cached observation
def test_api_failure(test_case):
    db, city = test_case

    handle_waqi_response(
        db, city.name, sample_payload()
    )

    result = handle_waqi_response(
        db, city.name, request_failed=True
    )

    assert result["status"] == "cached"
    assert result["aqi"] == 145
    assert result["is_cached"] is True
    assert result["is_stale"] is False


# TEST 3: Invalid response uses cached data
def test_invalid_response(test_case):
    db, city = test_case

    handle_waqi_response(
        db, city.name, sample_payload()
    )

    result = handle_waqi_response(
        db, city.name, {"status": "error"}
    )

    assert result["status"] == "cached"
    assert result["is_cached"] is True


# TEST 4: Duplicate does not create another record
def test_duplicate_response(test_case):
    db, city = test_case
    payload = sample_payload()

    handle_waqi_response(
        db, city.name, payload
    )

    result = handle_waqi_response(
        db, city.name, payload
    )

    count = db.query(AQIReading).filter_by(
        city_id=city.id,
        source="WAQI"
    ).count()

    assert count == 1
    assert result["aqi"] == 145


# TEST 5: No cached data is handled safely
def test_no_cached_data(test_case):
    db, city = test_case

    result = handle_waqi_response(
        db, city.name, request_failed=True
    )

    assert result["status"] == "unavailable"
    assert result["is_cached"] is False
    assert result["aqi"] is None


# TEST 6: Unknown city is rejected
def test_unknown_city(test_case):
    db, city = test_case

    with pytest.raises(
        ValueError, match="City not found"
    ):
        handle_waqi_response(
            db,
            "UnknownHandlerCity",
            request_failed=True
        )
