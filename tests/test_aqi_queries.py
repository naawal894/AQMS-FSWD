
import pytest
from datetime import datetime, timezone

from app.database import SessionLocal, engine
from app.models import City, AQIReading
from app.aqi_queries import (
    get_city_history,
    get_map_data,
    compare_cities
)


@pytest.fixture
def db():
    assert engine.dialect.name == "postgresql"

    session = SessionLocal()

    try:
        lahore = session.query(City).filter_by(
            name="Lahore"
        ).one()

        islamabad = session.query(City).filter_by(
            name="Islamabad"
        ).one()

        # Synthetic test-only data
        readings = [
            AQIReading(
                city_id=lahore.id,
                recorded_at=datetime(
                    2099, 1, 1, 0,
                    tzinfo=timezone.utc
                ),
                aqi=110,
                source="QA_QUERY_TEST"
            ),
            AQIReading(
                city_id=lahore.id,
                recorded_at=datetime(
                    2099, 1, 1, 1,
                    tzinfo=timezone.utc
                ),
                aqi=145,
                source="QA_QUERY_TEST"
            ),
            AQIReading(
                city_id=islamabad.id,
                recorded_at=datetime(
                    2099, 1, 1, 0,
                    tzinfo=timezone.utc
                ),
                aqi=87,
                source="QA_QUERY_TEST"
            )
        ]

        session.add_all(readings)
        session.flush()

        yield session

    finally:
        session.rollback()
        session.close()


# TEST 1: Lahore historical AQI
def test_city_history(db):
    result = get_city_history(
        db, "Lahore", limit=2
    )

    assert result["city"] == "Lahore"
    assert len(result["history"]) == 2

    # Latest reading should be first
    assert result["history"][0]["aqi"] == 145
    assert result["history"][1]["aqi"] == 110


# TEST 2: Map data
def test_map_data(db):
    result = get_map_data(db)

    assert len(result) >= 8

    lahore = next(
        city for city in result
        if city["city"] == "Lahore"
    )

    assert lahore["latitude"] is not None
    assert lahore["longitude"] is not None
    assert lahore["latest_aqi"] == 145


# TEST 3: Multiple city comparison
def test_compare_cities(db):
    result = compare_cities(
        db,
        ["Lahore", "Islamabad"],
        limit=2
    )

    assert result["cities_compared"] == 2

    comparison = result["comparison"]

    assert comparison[0]["city"] == "Lahore"
    assert comparison[1]["city"] == "Islamabad"

    assert comparison[0]["history"][0]["aqi"] == 145
    assert comparison[1]["history"][0]["aqi"] == 87


# TEST 4: Invalid inputs
def test_invalid_inputs(db):

    with pytest.raises(ValueError):
        get_city_history(
            db, "Unknown City"
        )

    with pytest.raises(ValueError):
        get_city_history(
            db, "Lahore", limit=0
        )

    with pytest.raises(ValueError):
        compare_cities(db, [])

    with pytest.raises(ValueError):
        compare_cities(
            db, ["Lahore"] * 11
        )
